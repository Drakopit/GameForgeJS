// Real-browser check of the microfacet BRDF (M2, `brdf: "ggx"`) on a material chart.
//
// A 5 × 5 grid of generated spheres (roughness across, metallic down) with one albedo, under a key
// light, ambient and hemisphere light, is rendered in headless Chromium with `hdr: true` and
// `outputTransform: "aces-fit-srgb"`:
//   engine:     StandardMaterial({ brdf: "ggx" }) through the GF_PBR variant and the H3 resolve;
//   reference:  a hand-written ShaderMaterial (no engine include) with Mesh Studio's surface terms
//               (F0 = mix(0.04, albedo, metallic), Schlick power 5, diffuse = albedo x (1 - metallic),
//               ambient = env x albedo x (1 - metallic)) and the GGX D / Smith height-correlated V
//               lobe for the key light (Mesh Studio's environment specular is IBL, M4), tone mapped
//               in the material with the same ACES fit and the sRGB OETF, on the default LDR path.
// The frames must match within NEXT-STAGES §4.6: ≤ 0.05 mean absolute RGB error (0–255) and ≤ 0.05%
// of pixels with a channel off by more than 3 levels. Interior sphere pixels are also checked
// against the CPU reference (src/3d/Render3D/Material/Brdf.js + OutputTransform.js) with analytic
// sphere normals (tessellation shows up as a small error there).
//
// Legacy unchanged: the same grid with legacy materials (no `brdf`) is rendered by this tree and by
// the base revision (BRDF_BASE, default d6863ab, extracted with `git archive`) and must be identical.
// GPU cost: the RenderProfiler `color` pass with EXT_disjoint_timer_query_webgl2 when available,
// otherwise wall time per frame (readPixels-synchronised, an upper bound on software GL).
//
//   node scripts/brdf-chart-check.mjs   (needs Playwright; skips with exit code 0 without it)
import { createServer } from "node:http";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { BrdfDirect, BrdfAmbient } from "../src/3d/Render3D/Material/Brdf.js";
import { ApplyOutputTransform } from "../src/3d/Render3D/Grading/OutputTransform.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOLERANCE = { meanRgb: 0.05, above3Percent: 0.05, threshold: 3 };
/** Analytic normals vs the 64 × 32 tessellation: small mean, a few pixels at the sharpest highlights. */
const CPU_TOLERANCE = { meanLevels: 0.25, above3Percent: 0.5 };
const WIDTH = 800, HEIGHT = 800, VIEW_HEIGHT = 11, RADIUS = 0.8, CAMERA_Z = 10;
const ROUGHNESS = [0.1, 0.325, 0.55, 0.775, 1];
const METALLIC = [0, 0.25, 0.5, 0.75, 1];
const ALBEDO = [0.9, 0.55, 0.25];
/** Mesh Studio's lamp colour; intensities in the engine's light units. */
const LIGHTS = {
    key: { direction: [-0.45, -0.6, -0.66], color: [1, 0.78, 0.57], intensity: 2.4 },
    ambient: { color: [1, 1, 1], intensity: 0.25 },
    hemisphere: { sky: [0.55, 0.65, 0.8], ground: [0.25, 0.2, 0.15], intensity: 0.35 },
};
const cellX = column => (column - 2) * 2;
const cellY = row => (2 - row) * 2;

let chromium;
try {
    ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
    console.log("brdf-chart-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
const ROUGHNESS = ${JSON.stringify(ROUGHNESS)}, METALLIC = ${JSON.stringify(METALLIC)}, ALBEDO = ${JSON.stringify(ALBEDO)};
const LIGHTS = ${JSON.stringify(LIGHTS)}, RADIUS = ${RADIUS}, CAMERA_Z = ${CAMERA_Z};
const cellX = ${cellX.toString()}, cellY = ${cellY.toString()};

// Independent of gf_brdf / gf_pbr: only gf_fragment (varyings, view direction) is included.
const REFERENCE = \`#version 300 es
precision highp float;
#include <gf_fragment>
uniform vec4 uBase, uParams, uKeyDirection, uKeyColor, uAmbient, uSky, uGround;
const float PI = 3.14159265359;
void main() {
    vec3 n = normalize(vNormal), v = gfViewDirection(), l = normalize(-uKeyDirection.xyz);
    vec3 base = uBase.rgb;
    float metal = uParams.y;
    float r = clamp(uParams.x, 0.045, 1.0), a = r * r, a2 = a * a;
    float nl = clamp(dot(n, l), 0.0, 1.0), nv = max(dot(n, v), 1e-4);
    vec3 h = normalize(l + v);
    float nh = clamp(dot(n, h), 0.0, 1.0), vh = clamp(dot(v, h), 0.0, 1.0);
    vec3 f0 = mix(vec3(0.04), base, metal);
    vec3 fresnel = f0 + (vec3(1.0) - f0) * pow(1.0 - vh, 5.0);
    float q = nh * nh * (a2 - 1.0) + 1.0;
    float d = a2 / (PI * q * q);
    float vis = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-7);
    vec3 env = uAmbient.rgb + mix(uGround.rgb, uSky.rgb, n.y * 0.5 + 0.5) * uSky.a;
    vec3 diffuse = env * base * (1.0 - metal);
    vec3 direct = nl > 0.0 ? (base * (1.0 - metal) + PI * d * vis * fresnel) * nl * uKeyColor.rgb : vec3(0.0);
    vec3 radiance = diffuse + direct;
    vec3 filmic = clamp((radiance * (2.51 * radiance + vec3(0.03))) / (radiance * (2.43 * radiance + vec3(0.59)) + vec3(0.14)), 0.0, 1.0);
    outColor = vec4(mix(filmic * 12.92, 1.055 * pow(filmic, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), filmic)), 1.0);
}\`;

const engines = {};
const engine = root => engines[root] ??= import(root + "/src/3d/index.js");

// M3: the chart as a generated glTF (one metallic-roughness material per cell, known factors),
// imported with the given ModelMeshFactory options.
async function gltfChart(root, E, sphere, options) {
    const [{ ModelLoader }, { ModelMeshFactory }, { AssetManager }, { BuildPbrChartGltf }] = await Promise.all([
        import(root + "/src/3d/Assets/ModelLoader.js"), import(root + "/src/3d/Model/ModelMeshFactory.js"),
        import(root + "/src/core/Assets/AssetManager.js"), import("/test/fixtures/pbr-chart-gltf.mjs"),
    ]);
    const cells = [];
    METALLIC.forEach((metallic, row) => ROUGHNESS.forEach((roughness, column) => cells.push({
        translation: [cellX(column), cellY(row), 0], baseColorFactor: [...ALBEDO, 1], metallicFactor: metallic, roughnessFactor: roughness,
    })));
    const { gltf, buffer } = BuildPbrChartGltf(sphere, cells);
    const assets = new AssetManager();
    assets.models.chart = await ModelLoader.Parse(gltf, [buffer]);
    return ModelMeshFactory.FromAsset("chart", options);
}

// mode: "ggx" (engine GF_PBR), "legacy" (no brdf), "reference" (the hand-written material),
// "gltf-pbr" / "gltf-default" (the generated glTF imported with materials: "pbr" / the defaults).
window.renderChart = async ({ root = "", mode, hdr, outputTransform, width, height, viewHeight, frames = 1, gpu = false }) => {
    const E = await engine(root);
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const options = { hdr, antialias: false, assets: null, autoResize: false, clearColor: [0, 0, 0, 1] };
    if (outputTransform) options.outputTransform = outputTransform;
    const renderer = new E.WebGL3DRenderer(canvas, options);
    const profiler = gpu ? renderer.EnableProfiling({ gpu: true }) : null;
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    const key = LIGHTS.key, keyColor = key.color.map(c => c * key.intensity);
    if (mode !== "reference") {
        scene.Add(new E.DirectionalLight({ direction: key.direction, color: key.color, intensity: key.intensity, castShadow: false }));
        scene.Add(new E.AmbientLight({ color: LIGHTS.ambient.color, intensity: LIGHTS.ambient.intensity }));
        scene.Add(new E.HemisphereLight({ skyColor: LIGHTS.hemisphere.sky, groundColor: LIGHTS.hemisphere.ground, intensity: LIGHTS.hemisphere.intensity }));
    }
    const asset = mode === "reference" ? new E.ShaderAsset({
        format: E.ShaderAsset.FORMAT, version: E.ShaderAsset.VERSION, name: "BRDF reference", domain: "surface",
        properties: ["uBase", "uParams", "uKeyDirection", "uKeyColor", "uAmbient", "uSky", "uGround"].map(name => ({ name, type: "vec4", default: [0, 0, 0, 0] })),
        glsl: { fragment: REFERENCE },
    }) : null;
    const sphere = E.PrimitiveMesh.Sphere(RADIUS, { widthSegments: 64, heightSegments: 32 });
    if (mode.startsWith("gltf")) {
        (await gltfChart(root, E, sphere, mode === "gltf-pbr" ? { materials: "pbr" } : {})).AddTo(scene);
    } else METALLIC.forEach((metallic, row) => ROUGHNESS.forEach((roughness, column) => {
        const material = mode === "reference"
            ? new E.ShaderMaterial({ shader: asset, properties: {
                uBase: [...ALBEDO, 1], uParams: [roughness, metallic, 0, 0], uKeyDirection: [...key.direction, 0], uKeyColor: [...keyColor, 0],
                uAmbient: [...LIGHTS.ambient.color.map(c => c * LIGHTS.ambient.intensity), 0],
                uSky: [...LIGHTS.hemisphere.sky, LIGHTS.hemisphere.intensity], uGround: [...LIGHTS.hemisphere.ground, 0],
            } })
            : new E.StandardMaterial(mode === "ggx"
                ? { albedoColor: [...ALBEDO, 1], roughness, metallic, brdf: "ggx" }
                : { albedoColor: [...ALBEDO, 1], roughness, metallic });
        scene.Add(new E.Mesh({ geometry: sphere, material, transform: new E.Transform3D({ position: [cellX(column), cellY(row), 0] }) }));
    }));
    const camera = new E.OrthographicCamera({ position: [0, 0, CAMERA_Z], target: [0, 0, 0], viewHeight, near: 0.1, far: 50 });
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4), probe = new Uint8Array(4);
    renderer.Render(scene, camera);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    // Timing: further frames, each synchronised by a one-pixel read.
    const times = [];
    for (let i = 1; i < frames; i++) {
        const start = performance.now();
        renderer.Render(scene, camera);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
        times.push(performance.now() - start);
    }
    const snapshot = profiler?.Snapshot();
    const result = {
        hdrActive: renderer.hdrActive, pixels: Array.from(pixels), times,
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
        gpu: snapshot ? { supported: snapshot.gpu.supported, passes: snapshot.gpu.passes } : null,
    };
    renderer.Dispose();
    return result;
};
// Every GF_PBR combination the lit program can take compiles and links: instanced, alpha test,
// vertex colours, SurfaceMaterial, and the ORM / emissive / normal maps.
window.compileVariants = async () => {
    const E = await engine("");
    const canvas = document.createElement("canvas");
    canvas.width = 64; canvas.height = 64;
    const renderer = new E.WebGL3DRenderer(canvas, { hdr: true, outputTransform: "aces-fit-srgb", assets: null, autoResize: false });
    const scene = new E.Scene3D();
    scene.Add(new E.DirectionalLight({ castShadow: true }));
    scene.Add(new E.PointLight({ position: [1, 2, 1] }));
    scene.Add(new E.SpotLight({ position: [-1, 3, 1], direction: [0, -1, 0] }));
    const pixel = document.createElement("canvas");
    pixel.width = pixel.height = 2;
    pixel.getContext("2d").fillRect(0, 0, 2, 2);
    const map = colorSpace => new E.Texture(pixel, { colorSpace });
    const cube = E.PrimitiveMesh.Cube(1);
    const colored = new E.Geometry3D({ positions: cube.positions, normals: cube.normals, uvs: cube.uvs, indices: cube.indices, colors: new Float32Array(cube.vertexCount * 4).fill(1) });
    const materials = [
        new E.StandardMaterial({ brdf: "ggx" }),
        new E.StandardMaterial({ brdf: "ggx", alphaTest: 0.5, vertexColors: true }),
        new E.StandardMaterial({ brdf: "ggx", albedoMap: map("srgb"), normalMap: map("linear"), ormMap: map("linear"), emissiveMap: map("srgb"), ormOcclusion: false }),
        new E.SurfaceMaterial({ preset: "metal", brdf: "ggx" }),
    ];
    materials.forEach((material, i) => scene.Add(new E.Mesh({ geometry: i === 1 ? colored : cube, material, transform: new E.Transform3D({ position: [i * 1.5, 0, 0] }) })));
    const swarm = new E.InstancedMesh({ geometry: cube, material: new E.StandardMaterial({ brdf: "ggx", alphaTest: 0.2 }), capacity: 2 });
    swarm.Add(new E.Transform3D({ position: [0, 0, 2] }).GetMatrix());
    scene.Add(swarm);
    renderer.Render(scene, new E.OrthographicCamera({ position: [6, 5, 6], target: [2, 0, 0], viewHeight: 8, far: 40 }));
    const keys = Object.keys(renderer.variantShaders.standard ?? {}).map(Number).filter(flags => flags & 64);
    const error = renderer.gl.getError();
    renderer.Dispose();
    return { pbrVariants: keys, glError: error };
};
window.ready = true;
</script>`;

// The base revision, served under /base/ for the legacy comparison.
const baseRevision = process.env.BRDF_BASE ?? "d6863ab";
let baseRoot = null;
try {
    baseRoot = await mkdtemp(join(tmpdir(), "brdf-base-"));
    execFileSync("sh", ["-c", `git -C "$0" archive "$1" src | tar -x -C "$2"`, ROOT, baseRevision, baseRoot], { stdio: ["ignore", "ignore", "pipe"] });
} catch (error) {
    console.log(`legacy vs ${baseRevision}: base not available (${String(error.message).split("\n")[0]}), skipped`);
    if (baseRoot) await rm(baseRoot, { recursive: true, force: true });
    baseRoot = null;
}

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json" };
const server = createServer(async (request, response) => {
    let path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
    let root = ROOT;
    if (path.startsWith("/base/")) {
        if (!baseRoot) { response.writeHead(404); response.end(); return; }
        root = baseRoot; path = path.slice("/base".length);
    }
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) { response.writeHead(403); response.end(); return; }
    try {
        const body = await readFile(file);
        response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
        response.end(body);
    } catch {
        response.writeHead(404); response.end();
    }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/`;

/** #52 difference(): mean absolute RGB (0–255) and share of pixels with a channel off by more than 3. */
function compare(a, b) {
    let sum = 0, above = 0, max = 0;
    const count = a.length / 4;
    for (let i = 0; i < a.length; i += 4) {
        let pixel = 0;
        for (let c = 0; c < 3; c++) { const d = Math.abs(a[i + c] - b[i + c]); sum += d; pixel = Math.max(pixel, d); }
        if (pixel > TOLERANCE.threshold) above++;
        max = Math.max(max, pixel);
    }
    return { meanRgb: sum / (count * 3), above3Percent: above / count * 100, maxChannel: max };
}

/** Interior pixels of each sphere against the CPU reference with the analytic normal (levels). */
function cpuReference(pixels) {
    const scale = HEIGHT / VIEW_HEIGHT;
    const key = LIGHTS.key, L = normalizeVector(key.direction.map(v => -v)), light = key.color.map(c => c * key.intensity);
    const ambient = LIGHTS.ambient.color.map(c => c * LIGHTS.ambient.intensity);
    let sum = 0, count = 0, max = 0, above = 0;
    METALLIC.forEach((metallic, row) => ROUGHNESS.forEach((roughness, column) => {
        const cx = WIDTH / 2 + cellX(column) * scale, cy = HEIGHT / 2 + cellY(row) * scale, r = RADIUS * scale * 0.85;
        for (let y = Math.ceil(cy - r); y <= cy + r; y += 2) for (let x = Math.ceil(cx - r); x <= cx + r; x += 2) {
            const dx = (x + 0.5 - cx) / scale, dy = (y + 0.5 - cy) / scale;
            const z2 = RADIUS * RADIUS - dx * dx - dy * dy;
            if (dx * dx + dy * dy > (RADIUS * 0.85) ** 2) continue;
            const N = [dx / RADIUS, dy / RADIUS, Math.sqrt(z2) / RADIUS];
            const P = [cellX(column) + dx, cellY(row) + dy, Math.sqrt(z2)];
            const V = normalizeVector([-P[0], -P[1], CAMERA_Z - P[2]]);
            const hemi = LIGHTS.hemisphere.ground.map((g, c) => (g + (LIGHTS.hemisphere.sky[c] - g) * (N[1] * 0.5 + 0.5)) * LIGHTS.hemisphere.intensity);
            const irradiance = ambient.map((a, c) => a + hemi[c]);
            const direct = BrdfDirect(N, V, L, light, ALBEDO, roughness, metallic);
            const radiance = BrdfAmbient(irradiance, ALBEDO, metallic, 1).map((a, c) => a + direct[c]);
            const i = (y * WIDTH + x) * 4;
            let worst = 0;
            for (let c = 0; c < 3; c++) {
                const expected = Math.round(ApplyOutputTransform(radiance[c], "aces-fit-srgb", 1) * 255);
                const d = Math.abs(pixels[i + c] - expected);
                sum += d; count++; worst = Math.max(worst, d);
            }
            max = Math.max(max, worst);
            if (worst > TOLERANCE.threshold) above++;
        }
    }));
    return { meanLevels: sum / count, maxLevels: max, above3Percent: above / (count / 3) * 100, samples: count / 3 };
}
function normalizeVector(v) { const l = Math.hypot(...v); return v.map(x => x / l); }

const median = values => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

let failed = false;
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
        const text = message.text();
        if ((message.type() === "error" && !text.includes("GPU stall due to ReadPixels")) || text.startsWith("Render3D")) errors.push(text);
    });
    await page.goto(url);
    await page.waitForFunction(() => window.ready === true);
    const render = options => page.evaluate(o => window.renderChart(o), { width: WIDTH, height: HEIGHT, viewHeight: VIEW_HEIGHT, ...options });
    const chart = { hdr: true, outputTransform: "aces-fit-srgb" };

    const compiled = await page.evaluate(() => window.compileVariants());
    const compiledPass = compiled.pbrVariants.length >= 3 && compiled.glError === 0;
    if (!compiledPass) failed = true;
    console.log(`GF_PBR variants compiled: flags ${compiled.pbrVariants.join(", ")} glError=${compiled.glError} ${compiledPass ? "PASS" : "FAIL"}`);

    const engine = await render({ ...chart, mode: "ggx" });
    const reference = await render({ hdr: false, mode: "reference" });
    const result = compare(engine.pixels, reference.pixels);
    const pass = engine.hdrActive && result.meanRgb <= TOLERANCE.meanRgb && result.above3Percent <= TOLERANCE.above3Percent;
    if (!pass) failed = true;
    console.log(`ggx chart vs reference expression  hdrActive=${engine.hdrActive} mean=${result.meanRgb.toFixed(4)} above3=${result.above3Percent.toFixed(4)}% max=${result.maxChannel} ${pass ? "PASS" : "FAIL"}`);

    const cpu = cpuReference(engine.pixels);
    const cpuPass = cpu.meanLevels <= CPU_TOLERANCE.meanLevels && cpu.above3Percent <= CPU_TOLERANCE.above3Percent;
    if (!cpuPass) failed = true;
    console.log(`ggx chart vs CPU reference (Brdf.js, analytic normals, ${cpu.samples} px)  mean=${cpu.meanLevels.toFixed(3)} levels above3=${cpu.above3Percent.toFixed(3)}% max=${cpu.maxLevels} ${cpuPass ? "PASS" : "FAIL"}`);

    // The ggx chart must differ from the legacy one (the variant is really in use).
    const legacy = await render({ ...chart, mode: "legacy" });
    const changed = compare(engine.pixels, legacy.pixels);
    console.log(`ggx vs legacy (informational)  mean=${changed.meanRgb.toFixed(3)} above3=${changed.above3Percent.toFixed(2)}%`);
    if (changed.meanRgb < 0.5) { failed = true; console.log("  FAIL: the ggx chart looks like the legacy one"); }

    // M3: the generated glTF imported with materials: "pbr" renders the ggx chart.
    const imported = await render({ ...chart, mode: "gltf-pbr" });
    const gltfResult = compare(imported.pixels, engine.pixels);
    const gltfPass = gltfResult.meanRgb <= TOLERANCE.meanRgb && gltfResult.above3Percent <= TOLERANCE.above3Percent;
    if (!gltfPass) failed = true;
    console.log(`glTF materials: "pbr" vs ggx chart  mean=${gltfResult.meanRgb.toFixed(4)} above3=${gltfResult.above3Percent.toFixed(4)}% max=${gltfResult.maxChannel} ${gltfPass ? "PASS" : "FAIL"}`);

    if (baseRoot) {
        // The default glTF import is unchanged.
        const head = await render({ ...chart, mode: "gltf-default" });
        const base = await render({ ...chart, mode: "gltf-default", root: "/base" });
        const same = compare(head.pixels, base.pixels);
        if (same.maxChannel !== 0) failed = true;
        console.log(`glTF default import vs ${baseRevision}  max=${same.maxChannel} mean=${same.meanRgb.toFixed(4)} ${same.maxChannel === 0 ? "IDENTICAL" : "FAIL"}`);
        for (const options of [chart, { hdr: false }]) {
            const head = options === chart ? legacy : await render({ ...options, mode: "legacy" });
            const base = await render({ ...options, mode: "legacy", root: "/base" });
            const same = compare(head.pixels, base.pixels);
            const identical = same.maxChannel === 0;
            if (!identical) failed = true;
            console.log(`legacy materials vs ${baseRevision} (${options.hdr ? "hdr + aces-fit-srgb" : "LDR default"})  max=${same.maxChannel} mean=${same.meanRgb.toFixed(4)} ${identical ? "IDENTICAL" : "FAIL"}`);
        }
    }

    // GPU cost of the colour pass, legacy vs ggx.
    const timed = {};
    for (const mode of ["legacy", "ggx"]) timed[mode] = await render({ ...chart, mode, frames: 31, gpu: true });
    const gpu = timed.ggx.gpu;
    if (gpu?.supported && gpu.passes) {
        console.log(`GPU color pass: legacy ${timed.legacy.gpu.passes.color?.toFixed?.(3)} ms, ggx ${gpu.passes.color?.toFixed?.(3)} ms`);
    } else {
        console.log(`GPU timer: unavailable (EXT_disjoint_timer_query_webgl2 not exposed by ${engine.renderer}); ` +
            `wall time per ${WIDTH}x${HEIGHT} frame (median of 30): legacy ${median(timed.legacy.times).toFixed(2)} ms, ggx ${median(timed.ggx.times).toFixed(2)} ms`);
    }
    console.log(`  ${engine.renderer}`);
    if (errors.length) { failed = true; console.log("page errors:", errors); }
} finally {
    await browser.close();
    server.close();
    if (baseRoot) await rm(baseRoot, { recursive: true, force: true });
}
console.log(failed ? "brdf-chart-check: FAIL" : `brdf-chart-check: PASS (tolerance ≤ ${TOLERANCE.meanRgb} mean RGB, ≤ ${TOLERANCE.above3Percent}% pixels above ${TOLERANCE.threshold} levels)`);
process.exit(failed ? 1 : 0);
