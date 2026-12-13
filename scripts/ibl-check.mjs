// Real-browser check of image-based lighting (M4, `EnvironmentLight`, the GF_IBL variant).
//
// A 5 × 5 grid of generated spheres (roughness across, metallic down), `brdf: "ggx"`, lit only by an
// EnvironmentLight of a two-colour gradient sky (radiance mix(bottom, top, 0.5 + 0.5 y), no other
// light), rendered in headless Chromium with `hdr: true` and `outputTransform: "aces-fit-srgb"`:
//   engine:    the GPU precompute (sky capture, GGX prefilter, SH9, BRDF LUT) and gf_ibl;
//   reference: the same split-sum on the CPU (src/3d/Render3D/Light/IblReference.js): the source
//              cube and its box mips, the filtered-importance-sampled prefilter with the same
//              Hammersley points and seamless trilinear lookups, the SH9 projection of the same
//              32² level, the BRDF LUT, half-float storage, then the ACES fit + sRGB of
//              OutputTransform.js. It is evaluated at the rasterised normals (a G-buffer pass of
//              the same meshes) and the analytic sphere positions.
// Tolerance (NEXT-STAGES §4.6): ≤ 0.05 mean absolute RGB error (0–255) over the frame and ≤ 0.05% of
// pixels with a channel off by more than 3 levels. The same chart lit from the gradient as equirect
// HDR data (the panorama source) must match the sky-source chart within the same tolerance.
// Also reported: the GPU BRDF LUT against the CPU one, the prefiltered cube against the ideal GGX
// integral (the bias of filtered importance sampling), precompute time and
// memory, and the per-frame cost (GPU timer queries where exposed, otherwise readPixels-synchronised
// wall time).
//
// Unchanged: legacy materials (with an EnvironmentLight in the scene) and ggx materials without one
// are rendered by this tree and by the base revision (IBL_BASE, default 8e8a16e, `git archive`) and
// must be identical.
//
//   node scripts/ibl-check.mjs   (needs Playwright; skips with exit code 0 without it)
import { createServer } from "node:http";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
    BuildBrdfLut, SampleBrdfLut, CubeFaceDirection, DirectionToCube, Hammersley, ImportanceSampleGGX, PrefilterGGX,
    PrefilterSampleLod, IblMipRoughness, IblRoughnessLod, ProjectCubeSH9, SH9DiffuseCoefficients, SH9Diffuse,
    IBL_LUT_SIZE, IBL_PREFILTER_SAMPLES, IBL_SH_SIZE,
} from "../src/3d/Render3D/Light/IblReference.js";
import { BrdfAlpha, BrdfF0, BrdfDiffuseColor } from "../src/3d/Render3D/Material/Brdf.js";
import { ApplyOutputTransform } from "../src/3d/Render3D/Grading/OutputTransform.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOLERANCE = { meanRgb: 0.05, above3Percent: 0.05, threshold: 3 };
const WIDTH = 800, HEIGHT = 800, VIEW_HEIGHT = 11, RADIUS = 0.8, CAMERA_Z = 10;
const ROUGHNESS = [0.1, 0.325, 0.55, 0.775, 1];
const METALLIC = [0, 0.25, 0.5, 0.75, 1];
const ALBEDO = [0.9, 0.55, 0.25];
/** The environment: radiance mix(BOTTOM, TOP, 0.5 + 0.5 y). */
const TOP = [0.9, 1.0, 1.2], BOTTOM = [0.25, 0.18, 0.12];
const SIZE = 128, LEVELS = 6;
const cellX = column => (column - 2) * 2;
const cellY = row => (2 - row) * 2;
const environment = d => { const t = 0.5 + 0.5 * d[1]; return [0, 1, 2].map(c => BOTTOM[c] + (TOP[c] - BOTTOM[c]) * t); };

let chromium;
try {
    ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
    console.log("ibl-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
const ROUGHNESS = ${JSON.stringify(ROUGHNESS)}, METALLIC = ${JSON.stringify(METALLIC)}, ALBEDO = ${JSON.stringify(ALBEDO)};
const TOP = ${JSON.stringify(TOP)}, BOTTOM = ${JSON.stringify(BOTTOM)}, RADIUS = ${RADIUS}, CAMERA_Z = ${CAMERA_Z};
const SIZE = ${SIZE}, LEVELS = ${LEVELS};
const cellX = ${cellX.toString()}, cellY = ${cellY.toString()};
const engines = {};
const engine = root => engines[root] ??= import(root + "/src/3d/index.js");

// The gradient as a "shader" sky (the sky source) and as equirect float data (the panorama source).
const GRADIENT = "uniform vec3 uTop;\\nuniform vec3 uBottom;\\nvec3 gfSky(vec3 d) { return mix(uBottom, uTop, 0.5 + 0.5 * d.y); }";
function gradientData(width, height) {
    const data = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        const t = 0.5 + 0.5 * Math.cos((y + 0.5) / height * Math.PI);
        for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) data[(y * width + x) * 4 + c] = c < 3 ? BOTTOM[c] + (TOP[c] - BOTTOM[c]) * t : 1;
    }
    return { width, height, data };
}

// The G-buffer pass: one normal component as 16 bits (r: high byte, g: low byte), alpha 1 on the spheres.
const GBUFFER = \`#version 300 es
precision highp float;
#include <gf_fragment>
uniform vec4 uAxis;
void main() {
    float v = dot(normalize(vNormal), uAxis.xyz) * 0.5 + 0.5;
    float q = floor(clamp(v, 0.0, 1.0) * 65535.0 + 0.5);
    float hi = floor(q / 256.0);
    outColor = vec4(hi / 255.0, (q - hi * 256.0) / 255.0, 0.0, 1.0);
}\`;

// mode: "ggx" or "legacy" materials, or "gbuffer" (axis 0: x, 1: y); env: "sky", "data" or null.
window.renderChart = async ({ root = "", mode, env = null, hdr, outputTransform, width, height, viewHeight, frames = 1, gpu = false, axis = 0, intensity = 1, albedo = ALBEDO }) => {
    const E = await engine(root);
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const options = { hdr, antialias: false, assets: null, autoResize: false, clearColor: [0, 0, 0, mode === "gbuffer" ? 0 : 1] };
    if (outputTransform) options.outputTransform = outputTransform;
    const renderer = new E.WebGL3DRenderer(canvas, options);
    const profiler = gpu ? renderer.EnableProfiling({ gpu: true }) : null;
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, mode === "gbuffer" ? 0 : 1];
    let light = null;
    if (env) {
        const source = env === "sky"
            ? new E.Sky({ type: "shader", params: { source: GRADIENT, uniforms: { uTop: TOP, uBottom: BOTTOM } } })
            : gradientData(512, 256);
        light = scene.Add(new E.EnvironmentLight({ source, intensity, size: SIZE, levels: LEVELS }));
    }
    const asset = mode === "gbuffer" ? new E.ShaderAsset({
        format: E.ShaderAsset.FORMAT, version: E.ShaderAsset.VERSION, name: "G-buffer", domain: "surface",
        properties: [{ name: "uAxis", type: "vec4", default: [1, 0, 0, 0] }], glsl: { fragment: GBUFFER },
    }) : null;
    const sphere = E.PrimitiveMesh.Sphere(RADIUS, { widthSegments: 64, heightSegments: 32 });
    METALLIC.forEach((metallic, row) => ROUGHNESS.forEach((roughness, column) => {
        const material = mode === "gbuffer"
            ? new E.ShaderMaterial({ shader: asset, properties: { uAxis: axis === 0 ? [1, 0, 0, 0] : [0, 1, 0, 0] } })
            : new E.StandardMaterial(mode === "ggx" ? { albedoColor: [...albedo, 1], roughness, metallic, brdf: "ggx" } : { albedoColor: [...albedo, 1], roughness, metallic });
        scene.Add(new E.Mesh({ geometry: sphere, material, transform: new E.Transform3D({ position: [cellX(column), cellY(row), 0] }) }));
    }));
    const camera = new E.OrthographicCamera({ position: [0, 0, CAMERA_Z], target: [0, 0, 0], viewHeight, near: 0.1, far: 50 });
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4), probe = new Uint8Array(4);
    const bakeStart = performance.now();
    renderer.Render(scene, camera);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const firstFrame = performance.now() - bakeStart;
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
        hdrActive: renderer.hdrActive, pixels: Array.from(pixels), times, firstFrame, glError: gl.getError(),
        bake: light?.bake ? { ...light.bake } : null, stats: { ...renderer.stats, passes: undefined },
        variants: Object.keys(renderer.variantShaders.standard ?? {}).map(Number),
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
        gpu: snapshot ? { supported: snapshot.gpu.supported, passes: snapshot.gpu.passes } : null,
    };
    renderer.Dispose();
    return result;
};

// The baked textures read back: the BRDF LUT and two levels of the specular cube (all faces), plus
// the ledger's view of them.
window.readBake = async () => {
    const E = await engine("");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const renderer = new E.WebGL3DRenderer(canvas, { hdr: true, assets: null, autoResize: false });
    const profiler = renderer.EnableProfiling({ ledger: true });
    const scene = new E.Scene3D();
    const light = scene.Add(new E.EnvironmentLight({ source: new E.Sky({ type: "shader", params: { source: GRADIENT, uniforms: { uTop: TOP, uBottom: BOTTOM } } }), size: SIZE, levels: LEVELS }));
    const before = profiler.Snapshot().ledger.textures.bytes;
    renderer.BakeEnvironment(light, scene);
    const ledger = profiler.Snapshot().ledger;
    const state = renderer.environmentLighting;
    const gl = renderer.gl;
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    const read = (target, texture, level, size) => {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, target, texture, level);
        const out = new Float32Array(size * size * 4);
        gl.readPixels(0, 0, size, size, gl.RGBA, gl.FLOAT, out);
        return Array.from(out);
    };
    const lut = read(gl.TEXTURE_2D, state.brdfLut, 0, state.lutSize);
    const levels = {};
    for (const level of [1, 3, 5]) levels[level] = [0, 1, 2, 3, 4, 5].map(face => read(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, state.specular, level, SIZE >> level));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(framebuffer);
    const describe = { specular: profiler.ledger.Describe(state.specular), lut: profiler.ledger.Describe(state.brdfLut) };
    const result = { lut, lutSize: state.lutSize, levels, irradiance: state.irradiance && Array.from(state.irradiance), bake: { ...light.bake },
        ledgerTargets: ledger.targets, textureBytesAdded: ledger.textures.bytes - before, describe, glError: gl.getError() };
    renderer.Dispose();
    return result;
};
window.ready = true;
</script>`;

const baseRevision = process.env.IBL_BASE ?? "8e8a16e";
let baseRoot = null;
try {
    baseRoot = await mkdtemp(join(tmpdir(), "ibl-base-"));
    execFileSync("sh", ["-c", `git -C "$0" archive "$1" src | tar -x -C "$2"`, ROOT, baseRevision, baseRoot], { stdio: ["ignore", "ignore", "pipe"] });
} catch (error) {
    console.log(`unchanged vs ${baseRevision}: base not available (${String(error.message).split("\n")[0]}), skipped`);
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
const within = result => result.meanRgb <= TOLERANCE.meanRgb && result.above3Percent <= TOLERANCE.above3Percent;
const format = result => `mean=${result.meanRgb.toFixed(4)} above3=${result.above3Percent.toFixed(4)}% max=${result.maxChannel}`;

// ---- The CPU split-sum, step for step with the GPU precompute -------------------------------------

/** Rounds to the nearest IEEE half (RGBA16F / RG16F storage). */
function half(value) {
    if (value === 0 || !Number.isFinite(value)) return value;
    const a = Math.abs(value);
    if (a < 2 ** -14) return Math.sign(value) * Math.round(a * 2 ** 24) / 2 ** 24;
    const e = Math.floor(Math.log2(a));
    const step = 2 ** (e - 10);
    return Math.sign(value) * Math.round(a / step) * step;
}

/** A cube mip chain: levels[l][face] = Float64Array(size_l² x 3). */
function sourceCube(size, radiance) {
    const level0 = [];
    for (let face = 0; face < 6; face++) {
        const texels = new Float64Array(size * size * 3);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const value = radiance(CubeFaceDirection(face, (x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1));
            for (let c = 0; c < 3; c++) texels[(y * size + x) * 3 + c] = half(value[c]);
        }
        level0.push(texels);
    }
    const levels = [level0];
    for (let s = size >> 1; s >= 1; s >>= 1) {
        const previous = levels.at(-1), next = [];
        for (let face = 0; face < 6; face++) {
            const from = previous[face], texels = new Float64Array(s * s * 3);
            for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) for (let c = 0; c < 3; c++) {
                const at = (dx, dy) => from[((2 * y + dy) * 2 * s + 2 * x + dx) * 3 + c];
                texels[(y * s + x) * 3 + c] = half((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4);
            }
            next.push(texels);
        }
        levels.push(next);
    }
    return levels;
}

/** Texel (x, y) of a face of a level, reaching into the neighbouring face past the edges (seamless). */
function texel(level, size, face, x, y, out) {
    if (x < 0 || y < 0 || x >= size || y >= size) {
        const direction = CubeFaceDirection(face, (x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
        const hit = DirectionToCube(direction);
        face = hit.face;
        x = Math.min(size - 1, Math.max(0, Math.floor(hit.s * size)));
        y = Math.min(size - 1, Math.max(0, Math.floor(hit.t * size)));
    }
    const texels = level[face], i = (y * size + x) * 3;
    out[0] = texels[i]; out[1] = texels[i + 1]; out[2] = texels[i + 2];
    return out;
}

const TAP = [0, 0, 0];
function bilinear(level, size, face, s, t, out) {
    const fx = s * size - 0.5, fy = t * size - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    out[0] = out[1] = out[2] = 0;
    for (const [dx, dy, w] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
        if (!w) continue;
        texel(level, size, face, x0 + dx, y0 + dy, TAP);
        out[0] += TAP[0] * w; out[1] += TAP[1] * w; out[2] += TAP[2] * w;
    }
    return out;
}

/** textureLod on a cube chain (LINEAR_MIPMAP_LINEAR, lod clamped to the chain). */
const LO = [0, 0, 0], HI = [0, 0, 0];
function sampleCube(levels, size0, direction, lod, out = [0, 0, 0]) {
    const { face, s, t } = DirectionToCube(direction);
    const l = Math.min(Math.max(lod, 0), levels.length - 1), l0 = Math.floor(l), l1 = Math.min(l0 + 1, levels.length - 1), f = l - l0;
    bilinear(levels[l0], size0 >> l0, face, s, t, LO);
    if (f > 0) bilinear(levels[l1], size0 >> l1, face, s, t, HI);
    for (let c = 0; c < 3; c++) out[c] = f > 0 ? LO[c] * (1 - f) + HI[c] * f : LO[c];
    return out;
}

/** The prefiltered specular cube as IBL_PREFILTER_FRAGMENT computes it. */
function prefilterCube(source, sourceSize, size, levels) {
    const out = [], maxLod = source.length - 1, baseLod = Math.log2(sourceSize / size), value = [0, 0, 0];
    for (let level = 0; level < levels; level++) {
        const s = size >> level, roughness = IblMipRoughness(level, levels), alpha = BrdfAlpha(roughness), faces = [];
        const samples = [];
        if (roughness > 0) for (let i = 0; i < IBL_PREFILTER_SAMPLES; i++) samples.push(Hammersley(i, IBL_PREFILTER_SAMPLES));
        for (let face = 0; face < 6; face++) {
            const texels = new Float64Array(s * s * 3);
            for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
                const N = CubeFaceDirection(face, (x + 0.5) / s * 2 - 1, (y + 0.5) / s * 2 - 1);
                const sum = [0, 0, 0];
                if (roughness <= 0) {
                    sampleCube(source, sourceSize, N, baseLod, sum);
                } else {
                    let weight = 0;
                    for (const xi of samples) {
                        const H = ImportanceSampleGGX(xi, N, alpha);
                        const VoH = N[0] * H[0] + N[1] * H[1] + N[2] * H[2];
                        const L = [2 * VoH * H[0] - N[0], 2 * VoH * H[1] - N[1], 2 * VoH * H[2] - N[2]];
                        const NoL = N[0] * L[0] + N[1] * L[1] + N[2] * L[2];
                        if (NoL <= 0) continue;
                        const lod = Math.min(PrefilterSampleLod(Math.min(Math.max(VoH, 0), 1), alpha, sourceSize), maxLod);
                        sampleCube(source, sourceSize, L, lod, value);
                        sum[0] += value[0] * NoL; sum[1] += value[1] * NoL; sum[2] += value[2] * NoL;
                        weight += NoL;
                    }
                    for (let c = 0; c < 3; c++) sum[c] /= Math.max(weight, 1e-4);
                }
                for (let c = 0; c < 3; c++) texels[(y * s + x) * 3 + c] = half(sum[c]);
            }
            faces.push(texels);
        }
        out.push(faces);
    }
    return out;
}

/** The CPU image: gf_ibl at the G-buffer normals, analytic sphere positions, ACES fit + sRGB. */
function cpuImage(normalX, normalY, ibl) {
    const { specular, lut, irradiance } = ibl;
    const scale = HEIGHT / VIEW_HEIGHT, image = new Uint8Array(WIDTH * HEIGHT * 4), prefiltered = [0, 0, 0];
    const decode = (pixels, i) => (pixels[i] * 256 + pixels[i + 1]) / 65535 * 2 - 1;
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
        const i = (y * WIDTH + x) * 4;
        image[i + 3] = 255;
        if (normalX[i + 3] !== 255) continue;
        const nx = decode(normalX, i), ny = decode(normalY, i);
        const N = [nx, ny, Math.sqrt(Math.max(1 - nx * nx - ny * ny, 0))];
        const wx = (x + 0.5 - WIDTH / 2) / scale, wy = (y + 0.5 - HEIGHT / 2) / scale;
        const column = Math.round(wx / 2 + 2), row = Math.round(2 - wy / 2);
        const dx = wx - cellX(column), dy = wy - cellY(row);
        const P = [wx, wy, Math.sqrt(Math.max(RADIUS * RADIUS - dx * dx - dy * dy, 0))];
        const vl = Math.hypot(-P[0], -P[1], CAMERA_Z - P[2]);
        const V = [-P[0] / vl, -P[1] / vl, (CAMERA_Z - P[2]) / vl];
        const roughness = ROUGHNESS[column], metallic = METALLIC[row];
        const NoV0 = N[0] * V[0] + N[1] * V[1] + N[2] * V[2], NoV = Math.min(Math.max(NoV0, 1e-4), 1);
        const R = [2 * NoV0 * N[0] - V[0], 2 * NoV0 * N[1] - V[1], 2 * NoV0 * N[2] - V[2]];
        sampleCube(specular, SIZE, R, IblRoughnessLod(roughness, LEVELS), prefiltered);
        const [a, b] = SampleBrdfLut(lut, IBL_LUT_SIZE, NoV, roughness);
        const f0 = BrdfF0(ALBEDO, metallic), diffuseColor = BrdfDiffuseColor(ALBEDO, metallic), diffuse = SH9Diffuse(irradiance, N);
        for (let c = 0; c < 3; c++) {
            const radiance = half(diffuseColor[c] * diffuse[c] + prefiltered[c] * (f0[c] * a + b));
            image[i + c] = Math.round(ApplyOutputTransform(radiance, "aces-fit-srgb", 1) * 255);
        }
    }
    return image;
}

const median = values => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

let failed = false;
const fail = message => { failed = true; console.log(`  FAIL: ${message}`); };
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

    // CPU precompute (the reference's own bake).
    let start = performance.now();
    const source = sourceCube(SIZE, environment);
    const shLevel = Math.log2(SIZE / IBL_SH_SIZE);
    const irradiance = SH9DiffuseCoefficients(ProjectCubeSH9(source[shLevel].map(face => {
        const rgba = new Float32Array(face.length / 3 * 4);
        for (let i = 0; i < face.length / 3; i++) rgba.set([face[i * 3], face[i * 3 + 1], face[i * 3 + 2], 1], i * 4);
        return rgba;
    }), IBL_SH_SIZE));
    const specular = prefilterCube(source, SIZE, SIZE, LEVELS);
    const lut = BuildBrdfLut().map(half);
    console.log(`CPU reference precompute: ${(performance.now() - start).toFixed(0)} ms`);

    // The GPU bake read back: LUT, prefiltered levels, SH, ledger.
    const baked = await page.evaluate(() => window.readBake());
    let lutError = 0;
    for (let y = 0; y < baked.lutSize; y++) for (let x = 0; x < baked.lutSize; x++) for (let c = 0; c < 2; c++) {
        lutError = Math.max(lutError, Math.abs(baked.lut[(y * baked.lutSize + x) * 4 + c] - lut[(y * IBL_LUT_SIZE + x) * 2 + c]));
    }
    console.log(`BRDF LUT (RG16F ${baked.lutSize}², GPU) vs CPU: max |Δ| = ${lutError.toExponential(2)} ${lutError <= 2e-3 ? "PASS" : "FAIL"}`);
    if (lutError > 2e-3) fail("LUT");
    for (const [level, faces] of Object.entries(baked.levels)) {
        let max = 0, ideal = 0;
        const s = SIZE >> level;
        faces.forEach((texels, face) => {
            for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) for (let c = 0; c < 3; c++) {
                max = Math.max(max, Math.abs(texels[(y * s + x) * 4 + c] - specular[level][face][(y * s + x) * 3 + c]));
            }
            // Ideal GGX integral at a few texels: the bias of filtered importance sampling (informational).
            for (const [x, y] of [[0, 0], [s >> 1, s >> 1], [s - 1, s >> 2]]) {
                const N = CubeFaceDirection(face, (x + 0.5) / s * 2 - 1, (y + 0.5) / s * 2 - 1);
                const exact = PrefilterGGX(environment, N, IblMipRoughness(Number(level), LEVELS), 4096);
                for (let c = 0; c < 3; c++) ideal = Math.max(ideal, Math.abs(texels[(y * s + x) * 4 + c] - exact[c]) / exact[c]);
            }
        });
        const pass = max <= 4e-3;
        if (!pass) fail(`prefiltered level ${level}`);
        console.log(`prefiltered mip ${level} (roughness ${IblMipRoughness(Number(level), LEVELS).toFixed(1)}, ${s}²) GPU vs CPU: max |Δ| = ${max.toExponential(2)} ${pass ? "PASS" : "FAIL"}; vs ideal GGX integral: ≤ ${(ideal * 100).toFixed(2)}%`);
    }
    const shError = Math.max(...baked.irradiance.map((value, i) => Math.abs(value - irradiance[i])));
    console.log(`SH9 irradiance GPU read-back vs CPU: max |Δ| = ${shError.toExponential(2)} ${shError <= 2e-3 ? "PASS" : "FAIL"}`);
    if (shError > 2e-3) fail("SH9");
    const targets = baked.ledgerTargets ?? {};
    const memory = (targets.iblSpecular?.bytes ?? 0) + (targets.iblBrdfLut?.bytes ?? 0);
    const ledgerPass = targets.iblSpecular?.bytes === baked.bake.bytes - targets.iblBrdfLut?.bytes && baked.textureBytesAdded === memory
        && baked.describe.specular?.internalFormat === "RGBA16F" && baked.describe.specular?.levels === LEVELS && baked.describe.lut?.internalFormat === "RG16F";
    if (!ledgerPass) fail("ledger");
    console.log(`ledger: iblSpecular ${targets.iblSpecular?.bytes} B (RGBA16F cube ${SIZE}², ${LEVELS} mips) + iblBrdfLut ${targets.iblBrdfLut?.bytes} B (RG16F ${IBL_LUT_SIZE}²) = ${memory} B (${(memory / 1048576).toFixed(2)} MiB); texture bytes added ${baked.textureBytesAdded} ${ledgerPass ? "PASS" : "FAIL"}`);
    if (baked.glError) fail(`glError ${baked.glError} after the bake`);

    // The chart: engine vs CPU split-sum.
    const engine = await render({ ...chart, mode: "ggx", env: "sky" });
    const normalX = (await render({ hdr: false, mode: "gbuffer", axis: 0 })).pixels;
    const normalY = (await render({ hdr: false, mode: "gbuffer", axis: 1 })).pixels;
    start = performance.now();
    const reference = cpuImage(normalX, normalY, { specular, lut, irradiance });
    const result = compare(engine.pixels, reference);
    const pass = engine.hdrActive && engine.bake?.state === "ready" && engine.variants.some(flags => flags & 128) && within(result);
    if (!pass) fail("chart vs CPU");
    console.log(`IBL chart (sky source) vs CPU split-sum  ${format(result)} ${pass ? "PASS" : "FAIL"}`);

    const data = await render({ ...chart, mode: "ggx", env: "data" });
    const dataResult = compare(data.pixels, engine.pixels);
    const dataPass = data.bake?.state === "ready" && within(dataResult);
    if (!dataPass) fail("equirect data source");
    console.log(`IBL chart (equirect HDR data source, 512×256 → ${data.bake?.sourceSize}² cube) vs sky source  ${format(dataResult)} ${dataPass ? "PASS" : "FAIL"}`);
    const dataCpu = compare(data.pixels, reference);
    console.log(`IBL chart (equirect HDR data source) vs CPU split-sum (informational)  ${format(dataCpu)}`);

    const legacyEnv = await render({ ...chart, mode: "legacy", env: "sky" });
    const noEnv = await render({ ...chart, mode: "ggx" });
    const changed = compare(engine.pixels, noEnv.pixels);
    if (changed.meanRgb < 1) fail("the IBL chart looks like the chart without an environment");
    console.log(`IBL vs no environment (informational)  mean=${changed.meanRgb.toFixed(3)} above3=${changed.above3Percent.toFixed(2)}%`);

    if (baseRoot) {
        for (const [label, options, head] of [
            ["legacy materials with an EnvironmentLight", { ...chart, mode: "legacy" }, legacyEnv],
            ["ggx materials, no environment", { ...chart, mode: "ggx" }, noEnv],
            ["ggx materials, no environment, LDR default", { hdr: false, mode: "ggx" }, null],
            ["legacy materials, LDR default", { hdr: false, mode: "legacy" }, null],
        ]) {
            const mine = head ?? await render(options);
            const base = await render({ ...options, root: "/base" });
            const same = compare(mine.pixels, base.pixels);
            if (same.maxChannel !== 0) fail(label);
            console.log(`${label} vs ${baseRevision}  max=${same.maxChannel} mean=${same.meanRgb.toFixed(4)} ${same.maxChannel === 0 ? "IDENTICAL" : "FAIL"}`);
        }
    }

    // Costs: the precompute (first bake, includes compiling the two programs) and per frame.
    console.log(`precompute: ${engine.bake.ms.toFixed(1)} ms (sky source, ${SIZE}² x ${LEVELS} mips, LUT ${IBL_LUT_SIZE}², SH from 32²; first frame incl. compile ${engine.firstFrame.toFixed(0)} ms), ` +
        `${data.bake.ms.toFixed(1)} ms (equirect 512×256 data); each in a new renderer, so the LUT is included`);
    const timed = {};
    for (const [key, env] of [["noEnv", null], ["ibl", "sky"]]) timed[key] = await render({ ...chart, mode: "ggx", env, frames: 31, gpu: true });
    const gpu = timed.ibl.gpu;
    if (gpu?.supported && gpu.passes) {
        console.log(`GPU color pass: ggx ${timed.noEnv.gpu.passes.color?.toFixed?.(3)} ms, ggx + IBL ${gpu.passes.color?.toFixed?.(3)} ms`);
    } else {
        console.log(`GPU timer: unavailable (EXT_disjoint_timer_query_webgl2 not exposed by ${engine.renderer}); ` +
            `wall time per ${WIDTH}x${HEIGHT} frame (median of 30): ggx ${median(timed.noEnv.times).toFixed(2)} ms, ggx + IBL ${median(timed.ibl.times).toFixed(2)} ms`);
    }
    console.log(`  ${engine.renderer}`);
    for (const item of [engine, data, legacyEnv, noEnv]) if (item.glError) fail(`glError ${item.glError}`);
    if (errors.length) { failed = true; console.log("page errors:", errors); }
} finally {
    await browser.close();
    server.close();
    if (baseRoot) await rm(baseRoot, { recursive: true, force: true });
}
console.log(failed ? "ibl-check: FAIL" : `ibl-check: PASS (tolerance ≤ ${TOLERANCE.meanRgb} mean RGB, ≤ ${TOLERANCE.above3Percent}% pixels above ${TOLERANCE.threshold} levels)`);
process.exit(failed ? 1 : 0);
