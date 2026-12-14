// Real-browser checks of G5 (shadow filters) and G4 (cascaded shadow maps) on WebGL3DRenderer:
// `DirectionalLight({ shadowFilter, shadowRadius, shadowLightAngle, shadowCascades,
// shadowCascadeSplit, shadowCascadeBlend, shadowCascadeFit })`.
//
//   node scripts/shadow-check.mjs [--base <dir with src/>] [--size 1280x720] [--frames 12] [--out dir] [--sections 1,2,3,4,5,6]
//
// 1. Defaults = identical: a scene without the new options, with every option at its default and
//    (with --base, e.g. a `git archive` of master) the same scene drawn by the base engine must be
//    byte-identical (SHA-256 of the pixels). Scenes: "yard" (LDR and HDR + ACES), "valley"; with
//    --base also the valley with 4 cascades of the default "sphere" fit (unchanged by #84).
// 2. PCSS penumbra: three thin bars at 0.5, 1 and 2 m over the ground, top-down orthographic view;
//    the 10–90% width of each shadow edge must grow linearly with the bar height (width / height
//    within ±10% of the mean), as the G5 acceptance asks.
// 3. Acne and peter-panning: floating planes at 0°, 45°, 75° and 85° to the light (they can only
//    shadow themselves): share of pixels darker by > 3 levels than with shadows off; and the lit gap
//    between a cube's base and its shadow on the ground (px and mm).
// 4. Cascades on the 200 m valley: no seams (mean |luminance step| between the two image rows that
//    straddle each split plane against the same statistic 3–8 rows away), the on-screen density
//    (screen pixels per shadow texel, ≤ 2 asked) per distance from 0.5 to 200 m and just past every
//    split, a still frame drawn twice (shimmer with a still camera and sun) and the texture memory.
//    shadowCascadeFit "sphere" (from the camera's near plane) and "visible" (#84: the split range
//    fitted to the view depth the visible meshes cover, each cascade to its slice's visible part);
//    the density gate covers the view depths where there is a surface to shade (from the nearest
//    one the visible bounds allow). Moving camera: the camera walks 1.6 m (32 steps) and turns
//    (12 steps of 0.25°): per step, whether any cascade's texel size or split changed and whether
//    each cascade's texel grid stayed fixed in the world (the sub-texel position of a world point).
// 5. Cost: median CPU-observed frame time (Render + a 1-pixel readPixels to wait for the GPU) of the
//    valley per filter and per cascade count. Headless Chromium uses SwiftShader (a software
//    rasterizer): the milliseconds rank the options, they are not GPU timings.
//
// Playwright is not a dependency of the engine: the script skips (exit 0) without it.
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { extname, join, normalize, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const [WIDTH, HEIGHT] = option("size", "1280x720").split("x").map(Number);
const FRAMES = Number(option("frames", 12));
const OUT = option("out", null);
const BASE = option("base", null) ? resolve(option("base")) : null;
const SECTIONS = new Set(option("sections", "1,2,3,4,5").split(",").map(Number));

async function playwright() {
    const candidates = [process.env.PLAYWRIGHT_MODULE, "playwright"].filter(Boolean);
    try { candidates.push(join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "playwright")); } catch { /* no npm */ }
    for (const candidate of candidates) {
        try {
            const isPath = /[\\/]/.test(candidate);
            const module = await import(isPath ? pathToFileURL(createRequire(import.meta.url).resolve(candidate)).href : candidate);
            return module.chromium ?? module.default.chromium;
        } catch { /* next */ }
    }
    return null;
}
const chromium = await playwright();
if (!chromium) {
    console.log("shadow-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
const engines = { head: await import("/src/3d/index.js") };
try { engines.base = await import("/base/src/3d/index.js"); } catch { /* no --base */ }

/** Test scenes; \`light\` adds DirectionalLight options. */
function build(E, kind, light = {}) {
    const scene = new E.Scene3D();
    const T = (position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
    const M = color => new E.StandardMaterial({ albedoColor: color, roughness: 0.9 });
    const cube = E.PrimitiveMesh.Cube(1);
    if (kind === "yard") {
        scene.backgroundColor = [0.7, 0.8, 0.92, 1];
        scene.Add(new E.DirectionalLight({ direction: [-0.5, -1, -0.3], intensity: 1.8, castShadow: true, shadowDistance: 20, ...light }));
        scene.Add(new E.AmbientLight({ intensity: 0.35 }));
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(30, 30), material: M([0.55, 0.6, 0.5, 1]), transform: T([0, -0.5, 0]) }));
        const colors = [[0.9, 0.2, 0.2, 1], [0.2, 0.7, 0.3, 1], [0.2, 0.4, 0.9, 1], [0.95, 0.85, 0.3, 1]];
        for (let i = 0; i < 8; i++) scene.Add(new E.Mesh({ geometry: i % 2 ? E.PrimitiveMesh.Sphere(0.6) : cube, material: M(colors[i % 4]),
            transform: T([(i % 4) * 2 - 3, 0.1, Math.floor(i / 4) * 2 - 1]) }));
        return { scene, camera: new E.PerspectiveCamera({ position: [6, 5, 9], target: [0, 0.5, 0], fov: 50, near: 0.1, far: 100 }) };
    }
    if (kind === "valley") {
        // 200 m of open valley: posts every 12 m, rocks, a ridge; low side sun so shadows run long.
        scene.backgroundColor = [0.62, 0.74, 0.9, 1];
        scene.Add(new E.DirectionalLight({ direction: [-0.75, -0.55, 0.2], intensity: 1.8, castShadow: true, shadowDistance: 200, shadowMapSize: 2048, ...light }));
        scene.Add(new E.AmbientLight({ intensity: 0.3 }));
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(600, 600), material: M([0.45, 0.52, 0.36, 1]), transform: T([0, 0, -150]) }));
        const post = M([0.42, 0.33, 0.25, 1]), rock = M([0.5, 0.5, 0.52, 1]);
        for (let z = 0; z >= -210; z -= 12) for (let x = -66; x <= 66; x += 12) {
            scene.Add(new E.Mesh({ geometry: cube, material: post, transform: T([x + (z % 24 ? 6 : 0), 3, z], [0.4, 6, 0.4]) }));
        }
        for (let i = 0; i < 40; i++) {
            const x = Math.sin(i * 12.9898) * 60, z = -((i * 37) % 200) - 4, s = 1 + (i % 4);
            scene.Add(new E.Mesh({ geometry: cube, material: rock, transform: T([x, s * 0.4, z], [s, s * 0.8, s * 1.3], [0, i, 0]) }));
        }
        scene.Add(new E.Mesh({ geometry: cube, material: rock, transform: T([40, 6, -120], [12, 12, 160]) }));
        for (let i = 0; i < 4; i++) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.5), material: M([0.85, 0.3, 0.2, 1]), transform: T([-1.5 + i, 0.5, 2 - i * 2]) }));
        return { scene, camera: new E.PerspectiveCamera({ position: [0, 3, 8], target: [0, 1.2, -40], fov: 60, near: 0.1, far: 400 }) };
    }
    if (kind === "rods") {
        // Top-down, orthographic: screen x = world x, screen up = world -z. Light along +x, down.
        scene.backgroundColor = [0, 0, 0, 1];
        scene.Add(new E.DirectionalLight({ direction: [0.6, -1, 0], intensity: 1.6, castShadow: true, shadowDistance: 16, shadowMapSize: 2048, shadowStrength: 1, ...light }));
        scene.Add(new E.AmbientLight({ intensity: 0.25 }));
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(40, 40), material: M([0.7, 0.7, 0.7, 1]), transform: T([0, 0, 0]) }));
        for (const [height, z] of [[0.5, -3], [1, 0], [2, 3]]) {
            scene.Add(new E.Mesh({ geometry: cube, material: M([0.2, 0.3, 0.8, 1]), transform: T([0, height + 0.02, z], [1, 0.04, 2]) }));
        }
        // A cube resting on the ground (peter-panning: its shadow must start at its base).
        scene.Add(new E.Mesh({ geometry: cube, material: M([0.85, 0.1, 0.1, 1]), transform: T([-4, 0.5, 0]) }));
        return { scene, camera: new E.OrthographicCamera({ position: [0, 30, 0], target: [0, 0, 0], up: [0, 0, -1], viewHeight: 10, near: 1, far: 60 }) };
    }
    if (kind === "acne") {
        // Floating planes at 0, 45, 75 and 85 degrees to the light: each can only shadow itself.
        scene.backgroundColor = [0, 0, 0, 1];
        scene.Add(new E.DirectionalLight({ direction: [0, -1, -0.5], intensity: 1.6, castShadow: true, shadowDistance: 20, ...light }));
        scene.Add(new E.AmbientLight({ intensity: 0.2 }));
        const tilt = Math.atan2(0.5, 1);
        [0, 45, 75, 85].forEach((angle, i) => scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(4, 4), material: M([0.75, 0.75, 0.75, 1]),
            transform: T([(i - 1.5) * 6, 1 + i * 0.5, 0], [1, 1, 1], [tilt - angle * Math.PI / 180, 0, 0]) })));
        return { scene, camera: new E.PerspectiveCamera({ position: [0, 16, -9], target: [0, 1, 0], fov: 55, near: 0.1, far: 100 }) };
    }
    throw new Error(kind);
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

/** Renders \`repeat\` frames; returns the last frame's pixels (base64, bottom-up), stats and cascade info. */
window.frame = ({ engine = "head", kind, light, options = {}, width, height, repeat = 1 }) => {
    const E = engines[engine];
    if (!E) throw new Error("engine " + engine + " not loaded");
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    // #113: FXAA is the default; a base engine from before it (canvas MSAA by default) is given it explicitly.
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...(engine === "base" ? { aa: "fxaa" } : {}), ...options });
    const { scene, camera } = build(E, kind, light);
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4), frames = [];
    for (let i = 0; i < repeat; i++) {
        renderer.Render(scene, camera);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        frames.push(encode(pixels));
    }
    const cascades = renderer.shadowCascades ? JSON.parse(JSON.stringify(renderer.shadowCascades)) : null;
    // The view depth the visible meshes' bounds cover (what "visible" fits to), for every fit.
    let depthRange = null;
    if (renderer.renderQueue?.DepthRange) {
        const drawn = renderer.renderQueue.Build(scene.GetRenderableObjects(), camera);
        const start = performance.now();
        const range = renderer.renderQueue.DepthRange(drawn, camera, camera.near, 200);
        depthRange = { near: range.near, far: range.far, count: range.count, meshes: drawn.length, ms: performance.now() - start };
    }
    const result = { frames, stats: { ...renderer.stats }, cascades, depthRange, targets: Object.fromEntries(renderer.renderTargets ?? []),
        camera: { view: Array.from(camera.viewMatrix), projection: Array.from(camera.projectionMatrix), fov: camera.fov, position: camera.position },
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), error: gl.getError() };
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
};

/**
 * G4 stability: renders the valley along a camera path ({ position, target } per step); per step
 * the splits, texel sizes and each cascade's sub-texel position of a fixed world point.
 */
window.track = ({ kind, light, width, height, path, point }) => {
    const E = engines.head;
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false });
    const { scene, camera } = build(E, kind, light);
    const size = light.shadowMapSize ?? 2048, steps = [];
    for (const pose of path) {
        camera.position = pose.position; camera.target = pose.target;
        renderer.Render(scene, camera);
        const info = renderer.shadowCascades;
        const fraction = [];
        for (let c = 0; c < info.count; c++) {
            const m = renderer.cascadeMatrices.viewProjection[c];
            for (let row = 0; row < 2; row++) {
                const t = ((m[row] * point[0] + m[4 + row] * point[1] + m[8 + row] * point[2] + m[12 + row]) * 0.5 + 0.5) * size;
                fraction.push(t - Math.floor(t));
            }
        }
        steps.push({ splits: [...info.splits], texel: info.texelWorld.slice(0, info.count), fraction });
    }
    const context = renderer.gl;
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(context);
    return steps;
};

/** Median ms of a frame (Render + a 1-pixel readback that waits for the GPU) after a warm-up. */
window.time = ({ kind, light, width, height, frames = 12 }) => {
    const E = engines.head;
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false });
    const { scene, camera } = build(E, kind, light);
    const gl = renderer.gl, pixel = new Uint8Array(4);
    const once = () => { renderer.Render(scene, camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); };
    for (let i = 0; i < 3; i++) once();
    const samples = [];
    for (let i = 0; i < frames; i++) { const start = performance.now(); once(); samples.push(performance.now() - start); }
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    samples.sort((a, b) => a - b);
    return { median: samples[samples.length >> 1], p90: samples[Math.floor(samples.length * 0.9)] };
};
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json" };
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
    const based = path.startsWith("/base/");
    if (based && !BASE) { response.writeHead(404); response.end(); return; }
    const root = based ? BASE : ROOT;
    const file = normalize(join(root, based ? path.slice(5) : path));
    if (!file.startsWith(root)) { response.writeHead(403); response.end(); return; }
    try {
        const body = await readFile(file);
        response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
        response.end(body);
    } catch {
        response.writeHead(404); response.end();
    }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));

const bytes = base64 => new Uint8Array(Buffer.from(base64, "base64"));
const sha = data => createHash("sha256").update(data).digest("hex");
const lum = (p, i) => 0.2126 * p[i * 4] + 0.7152 * p[i * 4 + 1] + 0.0722 * p[i * 4 + 2];

/** Minimal PNG writer (RGBA8, rows flipped from GL's bottom-up order). */
function png(pixels, width, height) {
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) { raw[y * (width * 4 + 1)] = 0; Buffer.from(pixels.buffer, pixels.byteOffset + (height - 1 - y) * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1); }
    const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = buffer => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const DEFAULTS = { shadowFilter: "pcf3x3", shadowRadius: 1.5, shadowLightAngle: 0.02, shadowCascades: 1, shadowCascadeSplit: 0.75, shadowCascadeBlend: 0.1, shadowCascadeFit: "sphere" };
let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error" || message.type() === "warning") errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready === true);
    const frame = async options => {
        const result = await page.evaluate(o => window.frame(o), { width: WIDTH, height: HEIGHT, ...options });
        if (result.error) gate(`${options.kind} ${JSON.stringify(options.light ?? {})}: no GL error`, false, `getError ${result.error}`);
        return { ...result, pixels: bytes(result.frames.at(-1)) };
    };
    const save = async (name, pixels, width = WIDTH, height = HEIGHT) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, width, height)); } };

    console.log(`shadow-check ${WIDTH}×${HEIGHT}${BASE ? ` (base engine: ${BASE})` : ""}`);
    if (SECTIONS.has(1)) {
        console.log("1. defaults = identical frames");
        for (const [kind, options] of [["yard", {}], ["yard", { hdr: true, outputTransform: "aces-fit-srgb" }], ["valley", {}], ["acne", {}]]) {
            const plain = await frame({ kind, options });
            if (kind === "yard" && !options.hdr) console.log(`  ${plain.renderer} (UNMASKED_RENDERER_WEBGL; SwiftShader is a software rasterizer)`);
            const reference = sha(plain.pixels);
            const label = `${kind}${options.hdr ? " hdr+aces" : ""}`;
            const explicit = await frame({ kind, options, light: DEFAULTS });
            gate(`${label}: every new option at its default`, sha(explicit.pixels) === reference, `sha256 ${reference.slice(0, 16)} vs ${sha(explicit.pixels).slice(0, 16)}`);
            if (BASE) {
                const base = await frame({ engine: "base", kind, options });
                gate(`${label}: base engine, same scene`, sha(base.pixels) === reference, `sha256 ${sha(base.pixels).slice(0, 16)} vs ${reference.slice(0, 16)}`);
            }
        }
        if (BASE) {
            // Cascades with the default fit ("sphere") are drawn as before #84.
            for (const light of [{ shadowCascades: 4 }, { shadowCascades: 3, shadowFilter: "pcss" }]) {
                const head = await frame({ kind: "valley", light: { ...light, shadowCascadeFit: "sphere" } });
                const base = await frame({ engine: "base", kind: "valley", light });
                gate(`valley ${JSON.stringify(light)}: base engine, same scene`, sha(base.pixels) === sha(head.pixels), `sha256 ${sha(base.pixels).slice(0, 16)} vs ${sha(head.pixels).slice(0, 16)}`);
            }
        }
    }

    // Image helpers for the top-down "rods" view (bottom-up rows; screen x = world x, up = -z).
    const aspect = WIDTH / HEIGHT, view = 10;
    const pxPerMetre = HEIGHT / view;
    const column = x => Math.round((x / (view * aspect / 2) * 0.5 + 0.5) * WIDTH - 0.5);
    const row = z => Math.round((-z / (view / 2) * 0.5 + 0.5) * HEIGHT - 0.5);
    /** Mean luminance profile along x over the rows of [z0, z1]. */
    const profile = (pixels, z0, z1, x0, x1) => {
        const rows = []; for (let r = row(z1); r <= row(z0); r++) rows.push(r);
        const out = [];
        for (let c = column(x0); c <= column(x1); c++) out.push(rows.reduce((sum, r) => sum + lum(pixels, r * WIDTH + c), 0) / rows.length);
        return out;
    };
    /** 10–90% width (in metres) of the dark-to-lit edge of a profile (shadow on the left). */
    const edgeWidth = values => {
        const dark = Math.min(...values.slice(0, 10)), lit = Math.max(...values.slice(-10));
        const at = level => { const target = dark + (lit - dark) * level; for (let i = 1; i < values.length; i++) if (values[i] >= target) return i - 1 + (target - values[i - 1]) / Math.max(values[i] - values[i - 1], 1e-9); return NaN; };
        return (at(0.9) - at(0.1)) / pxPerMetre;
    };

    if (SECTIONS.has(2)) {
        console.log("2. PCSS: penumbra width against blocker height (rods, 3 heights)");
        for (const light of [{ shadowFilter: "pcss", shadowLightAngle: 0.1 }, { shadowFilter: "pcss", shadowLightAngle: 0.2 }, { shadowFilter: "poisson" }, {}]) {
            const result = await frame({ kind: "rods", light });
            await save(`rods-${light.shadowFilter ?? "pcf3x3"}${light.shadowLightAngle ?? ""}`, result.pixels);
            const widths = [[0.5, -3], [1, 0], [2, 3]].map(([height, z]) => {
                // The bar's far shadow edge on the ground: x = 0.5 + 0.6 h (light (0.6, -1, 0)).
                // The bar (x < 0.5) is in view from above: the profile starts just beyond it. Its top
                // face, 4 cm above `height`, is the blocker the shadow map holds.
                const edge = 0.5 + 0.6 * (height + 0.04);
                return { height: height + 0.04, width: edgeWidth(profile(result.pixels, z - 0.6, z + 0.6, Math.max(0.53, edge - 0.6), edge + 0.6)) };
            });
            const ratios = widths.map(w => w.width / w.height), mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
            const spread = Math.max(...ratios.map(r => Math.abs(r / mean - 1)));
            const label = `${light.shadowFilter ?? "pcf3x3"}${light.shadowLightAngle ? ` angle ${light.shadowLightAngle}` : ""}`;
            const detail = widths.map(w => `h ${w.height} m: ${(w.width * 1000).toFixed(1)} mm`).join(", ")
                + `; width/h ${ratios.map(r => r.toFixed(4)).join(" / ")}, max deviation ${(spread * 100).toFixed(1)}%`;
            if (light.shadowFilter === "pcss") {
                // Expected (geometry): 10–90% of a disk penumbra of diameter 2 tan(a/2) d, d = h |L| / |L.y|.
                gate(`${label}: width grows linearly with the blocker distance (±10%)`, spread <= 0.10, detail);
            } else console.log(`  info ${label}: ${detail}`);
        }
    }

    if (SECTIONS.has(3)) {
        console.log("3. acne and peter-panning");
        const off = await frame({ kind: "acne", light: { castShadow: false } });
        await save("acne-off", off.pixels);
        const mask = new Uint8Array(WIDTH * HEIGHT);
        for (let p = 0; p < mask.length; p++) mask[p] = off.pixels[p * 4] + off.pixels[p * 4 + 1] + off.pixels[p * 4 + 2] > 0 ? 1 : 0;
        // Plane i spans the screen columns around its x; split the mask in four by column.
        const quarter = p => Math.min(3, Math.floor((p % WIDTH) / (WIDTH / 4)));
        for (const light of [{}, { shadowFilter: "poisson" }, { shadowFilter: "pcss" }, { shadowCascades: 3, shadowDistance: 40 }, { shadowCascades: 3, shadowDistance: 40, shadowFilter: "pcss" }]) {
            const on = await frame({ kind: "acne", light });
            await save(`acne-${light.shadowFilter ?? "pcf3x3"}-${light.shadowCascades ?? 1}`, on.pixels);
            const dark = [0, 0, 0, 0], total = [0, 0, 0, 0];
            for (let p = 0; p < mask.length; p++) {
                if (!mask[p]) continue;
                // The camera looks back along -z towards +z: screen columns run from +x to -x.
                const q = 3 - quarter(p);
                total[q]++;
                if (lum(off.pixels, p) - lum(on.pixels, p) > 3) dark[q]++;
            }
            const shares = total.map((t, i) => dark[i] / Math.max(1, t) * 100);
            const detail = `self-shadowed pixels at 0°/45°/75°/85° to the light: ${shares.map(s => s.toFixed(2) + "%").join(" / ")}`;
            // The default (the original 3x3 PCF, constant bias) is reported, not gated: it is unchanged.
            if (!light.shadowFilter && !light.shadowCascades) console.log(`  info acne default (unchanged): ${detail}`);
            else gate(`acne ${JSON.stringify(light)}`, shares[0] <= 0.5 && shares[1] <= 0.5 && shares[2] <= 0.5, `${detail} (gate ≤ 0.5% up to 75°)`);
        }
        for (const light of [{}, { shadowFilter: "poisson" }, { shadowFilter: "pcss" }, { shadowFilter: "pcss", shadowLightAngle: 0.2 }, { shadowCascades: 3, shadowDistance: 40 }]) {
            const result = await frame({ kind: "rods", light });
            // Row z = 0 (and its neighbours): from the cube's right base edge (x = -3.5) to the right.
            const values = profile(result.pixels, -0.3, 0.3, -3.5, -2.2);
            const lit = Math.max(...profile(result.pixels, -0.3, 0.3, 6, 7)), shade = Math.min(...values);
            let start = 0;
            while (start < values.length && Math.abs(values[start] - values[start + 1]) > 1 && values[start] > shade + 0.5 * (lit - shade)) start++; // skip the cube's edge pixels
            let gap = 0;
            for (let i = start; i < values.length && values[i] > shade + 0.5 * (lit - shade); i++) gap++;
            gate(`peter-panning ${JSON.stringify(light)}`, gap <= 3, `${gap} px (${(gap / pxPerMetre * 1000).toFixed(0)} mm) of ground brighter than half-shadow next to the cube's base`);
        }
    }

    if (SECTIONS.has(4)) {
        console.log("4. cascades on the 200 m valley");
        const rowsOfDepth = result => {
            // View depth of the ground (y = 0) under each image row (camera without roll).
            const v = result.camera.view, p = result.camera.projection, depth = [];
            for (let r = 0; r < HEIGHT; r++) {
                const ndcY = (r + 0.5) / HEIGHT * 2 - 1;
                // View-space ray (0, y/p5, -1): world direction = transpose(view rotation) * ray.
                const ray = [0, ndcY / p[5], -1];
                const dirY = v[4] * ray[0] + v[5] * ray[1] + v[6] * ray[2];
                const height = result.camera.position[1];
                depth.push(dirY < 0 ? height / -dirY : Infinity);
            }
            return depth;
        };
        const VISIBLE = { shadowCascades: 4, shadowCascadeFit: "visible" };
        const configs = [
            // "density" rows are gated (≤ 2 px/texel); the default split (λ 0.75) is reported: its
            // first cascade stays too long for the visible fit to reach 2 px/texel (#84).
            [{ shadowCascades: 4 }, "sphere"], [{ shadowCascades: 4, shadowCascadeSplit: 0.95 }, "sphere"],
            [{ ...VISIBLE }, "report"], [{ ...VISIBLE, shadowCascadeSplit: 0.9 }, "density"], [{ ...VISIBLE, shadowCascadeSplit: 0.95 }, "density"], [{ ...VISIBLE, shadowCascadeSplit: 1 }, "density"],
            [{ shadowCascades: 4, shadowFilter: "poisson" }, ""], [{ shadowCascades: 4, shadowFilter: "pcss" }, ""], [{ shadowCascades: 4, shadowCascadeBlend: 0 }, ""],
            [{ ...VISIBLE, shadowCascadeSplit: 0.95, shadowFilter: "poisson" }, ""], [{ ...VISIBLE, shadowCascadeSplit: 0.95, shadowFilter: "pcss" }, ""], [{ ...VISIBLE, shadowCascadeSplit: 0.95, shadowCascadeBlend: 0 }, ""],
        ];
        for (const [light, role] of configs) {
            const result = await frame({ kind: "valley", light, repeat: 2 });
            await save(`valley-${light.shadowCascadeFit ?? "sphere"}${light.shadowCascadeSplit ?? 0.75}-${light.shadowFilter ?? "pcf3x3"}-blend${light.shadowCascadeBlend ?? 0.1}`, result.pixels);
            const info = result.cascades, depth = rowsOfDepth(result);
            const label = JSON.stringify(light);
            // Seams: |L(row above) - L(row below)| at the rows straddling each split, against (a) the
            // same statistic 3–8 rows away and (b) the same row of the same view drawn with the splits
            // elsewhere (another split lambda): (b) cancels scene content that happens to lie on that
            // row (e.g. a post's shadow running across the screen) and is the gate.
            const stepAt = (pixels, r) => { let sum = 0; for (let c = 0; c < WIDTH; c++) sum += Math.abs(lum(pixels, (r + 1) * WIDTH + c) - lum(pixels, r * WIDTH + c)); return sum / WIDTH; };
            const rowOf = split => depth.findIndex((d, i) => i + 1 < HEIGHT && d < split && depth[i + 1] >= split);
            const rows = info.splits.slice(1, -1).map(rowOf);
            const lambda = light.shadowCascadeSplit ?? 0.75;
            const others = [];
            const without = async r => {
                for (const other of [lambda - 0.1, lambda + 0.05, lambda - 0.2, lambda - 0.3, lambda - 0.45, lambda - 0.6]) {
                    if (other < 0 || other > 1) continue;
                    let candidate = others.find(o => o.lambda === other);
                    if (!candidate) {
                        const drawn = await frame({ kind: "valley", light: { ...light, shadowCascadeSplit: other } });
                        candidate = { lambda: other, pixels: drawn.pixels, rows: drawn.cascades.splits.slice(1, -1).map(rowOf) };
                        others.push(candidate);
                    }
                    if (candidate.rows.every(a => Math.abs(a - r) >= 10)) return candidate;
                }
                return null;
            };
            const seams = [];
            for (const [index, r] of rows.entries()) {
                if (r < 8) continue;
                const control = [3, 4, 5, 6, 7, 8].flatMap(o => [stepAt(result.pixels, r - o), stepAt(result.pixels, r + o)]).filter(Number.isFinite);
                const moved = await without(r);
                seams.push({ split: info.splits[index + 1], row: r, step: stepAt(result.pixels, r), control: control.reduce((a, b) => a + b, 0) / control.length,
                    without: moved ? stepAt(moved.pixels, r) : NaN, lambda: moved?.lambda });
            }
            // Near the horizon no other lambda moves a split 10 rows away: there (b) falls back to (a).
            const worst = seams.reduce((m, s) => Math.max(m, s.step - (Number.isFinite(s.without) ? s.without : s.control)), -Infinity);
            const detail = seams.map(s => `${s.split.toFixed(1)} m (row ${s.row}): ${s.step.toFixed(2)} vs ${s.control.toFixed(2)} nearby, `
                + (Number.isFinite(s.without) ? `${s.without.toFixed(2)} without the split (λ ${s.lambda.toFixed(2)})` : "no λ moves it 10 rows")).join("; ");
            if (light.shadowCascadeBlend === 0) console.log(`  info seams without blending ${label}: ${detail}`);
            else gate(`no seams ${label}`, seams.length > 0 && worst <= 1, `mean |ΔL| across each split (levels): ${detail}`);
            // Shimmer with a still camera and sun: the second frame equals the first.
            const still = sha(bytes(result.frames[0])) === sha(bytes(result.frames[1]));
            gate(`still frame ${label}`, still, still ? "frame-to-frame difference 0" : "frames differ");
            if (role) {
                // Density: screen pixels per shadow texel at a view depth d (the cascade that holds it),
                // from 0.5 to 200 m and just past every split (where each cascade is coarsest).
                const fov = result.camera.fov * Math.PI / 180;
                const range = result.depthRange;
                const nearestGround = Math.min(...depth);
                const at = d => {
                    const c = info.splits.findIndex((s, i) => i > 0 && d <= s) - 1;
                    if (c < 0) return { d, c, density: NaN };
                    return { d, c, density: info.texelWorld[c] / (2 * d * Math.tan(fov / 2) / HEIGHT) };
                };
                const distances = [0.5, 1, 2, 3, 4, 5, 7.5, 10, 15, 20, 30, 50, 75, 100, 150, 199.9];
                const curve = distances.map(at);
                const peaks = info.splits.slice(0, -1).map(s => at(s * 1.0001));
                const shaded = [...curve, ...peaks].filter(p => p.d >= range.near && Number.isFinite(p.density));
                const max = Math.max(...shaded.map(p => p.density));
                const text = p => `${p.d < 10 ? p.d.toFixed(2) : p.d.toFixed(1)} m: ${Number.isFinite(p.density) ? `c${p.c} ${p.density.toFixed(2)}` : "before c0"}${p.d < range.near ? " (no surface)" : ""}`;
                console.log(`  info ${label}: fit ${info.fit}; nearest surface ${range.near.toFixed(2)} m (bounds clipped to the view; ground under the bottom row ${nearestGround.toFixed(2)} m), farthest ${range.far.toFixed(1)} m; DepthRange ${range.ms.toFixed(2)} ms over ${range.meshes} meshes`);
                console.log(`  info splits ${info.splits.map(s => s.toFixed(2)).join(" / ")} m; radius ${info.radius.slice(0, info.count).map(r => r.toFixed(2)).join(" / ")} m; texel ${info.texelWorld.slice(0, info.count).map(t => (t * 100).toFixed(2)).join(" / ")} cm`);
                console.log(`  info screen px per shadow texel (fov ${result.camera.fov}°, ${HEIGHT} rows): ${curve.map(text).join(", ")}`);
                console.log(`  info just past each split: ${peaks.map(text).join(", ")}`);
                if (role === "density") gate(`density ${label} ≤ 2 px/texel wherever there is a surface (${range.near.toFixed(2)}–200 m)`, max <= 2, `max ${max.toFixed(2)}`);
                else console.log(`  info density max from the nearest surface: ${max.toFixed(2)} px/texel`);
                if (role === "sphere" && light.shadowCascadeSplit === undefined) console.log(`  info memory: ${info.count} × ${info.size}² DEPTH_COMPONENT24 = ${(info.bytes / 1048576).toFixed(1)} MiB (ledger target: ${JSON.stringify(result.targets.shadowCascades ?? null)})`);
            }
        }
        // Moving camera: walk forward and sideways (translation), then turn (rotation).
        const walk = Array.from({ length: 33 }, (_, i) => ({ position: [i * 0.0173, 3, 8 - i * 0.05], target: [i * 0.0173, 1.2, -40 - i * 0.05] }));
        const turn = Array.from({ length: 13 }, (_, i) => { const yaw = i * 0.25 * Math.PI / 180; return { position: [0, 3, 8], target: [Math.sin(yaw) * 48, 1.2, 8 - Math.cos(yaw) * 48] }; });
        for (const light of [{ shadowCascades: 4 }, { ...VISIBLE, shadowCascadeSplit: 0.95 }]) {
            for (const [name, path] of [["walk 1.6 m", walk], ["turn 3°", turn]]) {
                const steps = await page.evaluate(o => window.track(o), { kind: "valley", light, width: WIDTH, height: HEIGHT, path, point: [3.21, 0.5, -17.7] });
                let resized = 0, resplit = 0, slipped = 0;
                for (let i = 1; i < steps.length; i++) {
                    const a = steps[i - 1], b = steps[i];
                    if (b.texel.some((t, c) => t !== a.texel[c])) resized++;
                    if (b.splits.some((s, c) => s !== a.splits[c])) resplit++;
                    // Same texel size: the world point keeps its sub-texel position (grid fixed in the world).
                    for (let c = 0; c < b.texel.length; c++) if (b.texel[c] === a.texel[c]) {
                        if (Math.abs(b.fraction[c * 2] - a.fraction[c * 2]) > 1e-3 || Math.abs(b.fraction[c * 2 + 1] - a.fraction[c * 2 + 1]) > 1e-3) slipped++;
                    }
                }
                const detail = `${steps.length - 1} steps: texel size changed in ${resized}, splits moved in ${resplit}, grid slipped (same texel size, sub-texel offset changed) ${slipped}`;
                // "sphere": nothing but the grid's position may change. "visible": the fit steps (a
                // whole-cascade resize, not sub-texel shimmer) when the nearest surface or the view
                // direction changes enough; between steps the grid must stay fixed in the world.
                const sphere = light.shadowCascadeFit !== "visible";
                gate(`moving camera ${JSON.stringify(light)} ${name}`, slipped === 0 && (!sphere || (resized === 0 && resplit === 0)), detail);
            }
        }
        for (const count of [1, 2, 3, 4]) {
            const result = await frame({ kind: "valley", light: { shadowCascades: count } });
            const size = 2048, bytes = result.cascades?.bytes || size * size * 4;
            console.log(`  info memory ${count} cascade(s) of 2048²: ${(bytes / 1048576).toFixed(1)} MiB; shadow casters drawn ${result.stats.shadowCasters}, culled ${result.stats.shadowCulled}`);
        }
    }

    if (SECTIONS.has(5)) {
        console.log(`5. cost (valley, ${WIDTH}×${HEIGHT}, median of ${FRAMES} frames, SwiftShader software rasterizer)`);
        const cases = [["no shadow", { castShadow: false }], ["pcf3x3 (default)", {}], ["poisson", { shadowFilter: "poisson" }], ["pcss", { shadowFilter: "pcss" }],
            ["2 cascades", { shadowCascades: 2 }], ["3 cascades", { shadowCascades: 3 }], ["4 cascades", { shadowCascades: 4 }],
            ["4 cascades poisson", { shadowCascades: 4, shadowFilter: "poisson" }], ["4 cascades pcss", { shadowCascades: 4, shadowFilter: "pcss" }],
            ["4 cascades visible", { shadowCascades: 4, shadowCascadeFit: "visible", shadowCascadeSplit: 0.95 }],
            ["4 visible pcss", { shadowCascades: 4, shadowCascadeFit: "visible", shadowCascadeSplit: 0.95, shadowFilter: "pcss" }]];
        let reference = null;
        for (const [name, light] of cases) {
            const t = await page.evaluate(o => window.time(o), { kind: "valley", light, width: WIDTH, height: HEIGHT, frames: FRAMES });
            reference ??= t.median;
            console.log(`  ${name.padEnd(20)} median ${t.median.toFixed(1)} ms  p90 ${t.p90.toFixed(1)} ms  (${t.median - reference >= 0 ? "+" : ""}${(t.median - reference).toFixed(1)} vs no shadow)`);
        }
    }
    const unexpected = errors.filter(message => !/GPU stall|GL_CLOSE_PATH|Automatic fallback/.test(message) && (BASE || !/404/.test(message)));
    gate("no page errors or warnings", unexpected.length === 0, unexpected.slice(0, 5).join(" | ") || "none");
} finally {
    await browser.close();
    server.close();
}
process.exit(failed ? 1 : 0);
