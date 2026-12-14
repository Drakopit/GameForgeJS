// Real-browser check of SC2-10, wet asphalt: `wetness` / `puddleMask` on `brdf: "ggx"` StandardMaterials
// (gf_wet, the GF_WET variant), lit by the M4 image-based light and, for puddles, the planar reflection.
//
//   node scripts/wet-check.mjs [--base <engine dir with src/>] [--size 1280x720] [--frames 30] [--out dir] [--sections 1,2,3,4]
//
// 1. Identity: a road scene whose asphalt has `wetness: 0` with every new field set (`wetResponse`,
//    `puddleMask`, `puddleScale`) draws the same frame (sha256) as without them; with --base (e.g. a
//    `git archive` of master, given `aa: "fxaa"` explicitly) the base engine draws it too. Also: the
//    GF_WET program without IBL (planar reflection through Schlick Fresnel) compiles and draws.
// 2. Material chart vs CPU reference (Brdf.js + IblReference.js + WetSurface.js): 5 × 5 spheres,
//    roughness across, wet states down (dry, wetness 0.5, wetness 1, half puddle, full puddle: the
//    puddle rows are mirror balls of the IBL sky), lit only by an EnvironmentLight of a gradient
//    sky, HDR + ACES fit. Tolerance as ibl-check (NEXT-STAGES §4.6): ≤ 0.05 mean absolute RGB
//    (0–255) and ≤ 0.05% of pixels with a channel off by more than 3 levels.
// 3. Road frames: dry, wet (0.6), puddles (0.6 + mask), puddles + planar reflection, under a shader
//    sky (IBL + sun). Reported on the puddle pixels and on the dry road (from an unlit mask view):
//    mean colour, how far puddles move from the wet road and towards the sky they mirror, and what
//    the planar reflection adds there (objects in the puddles); PNGs with --out.
// 4. Frame cost: median / p95 of Render + a 1-pixel readPixels (waits for the GPU), each state and
//    the base engine dry. Headless Chromium uses SwiftShader (a software rasterizer): the
//    milliseconds rank the variants, they are not GPU timings.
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
import {
    BuildBrdfLut, SampleBrdfLut, IblRoughnessLod, ProjectCubeSH9, SH9DiffuseCoefficients, SH9Diffuse, IBL_LUT_SIZE, IBL_SH_SIZE,
} from "../src/3d/Render3D/Light/IblReference.js";
import { BrdfF0, BrdfDiffuseColor } from "../src/3d/Render3D/Material/Brdf.js";
import { WetSurface } from "../src/3d/Render3D/Material/WetSurface.js";
import { ApplyOutputTransform } from "../src/3d/Render3D/Grading/OutputTransform.js";
import { half, sourceCube, sampleCube, prefilterCube } from "./lib/split-sum.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const [WIDTH, HEIGHT] = option("size", "1280x720").split("x").map(Number);
const FRAMES = Number(option("frames", 30));
const BASE = option("base", null) ? resolve(option("base")) : null;
const OUT = option("out", null);
const SECTIONS = new Set(option("sections", "1,2,3,4").split(",").map(Number));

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
    console.log("wet-check: skipped (Playwright is not installed).");
    process.exit(0);
}

// ---- The chart (section 2) ---------------------------------------------------------------------
const TOLERANCE = { meanRgb: 0.05, above3Percent: 0.05, threshold: 3 };
const CHART = 800, VIEW_HEIGHT = 11, RADIUS = 0.8, CAMERA_Z = 10, SIZE = 128, LEVELS = 6;
const ROUGHNESS = [0.1, 0.325, 0.55, 0.775, 1];
const ALBEDO = [0.9, 0.55, 0.25], METALLIC = 0.2;
/** Rows: wetness and the puddle mask value (0..255, a 1×1 linear mask; null: no mask). */
const STATES = [
    { label: "dry", wetness: 0, mask: null },
    { label: "wetness 0.5", wetness: 0.5, mask: null },
    { label: "wetness 1", wetness: 1, mask: null },
    { label: "half puddle (w 0.6, mask 121)", wetness: 0.6, mask: 121 },
    { label: "puddle (w 0.6, mask 255)", wetness: 0.6, mask: 255 },
];
const TOP = [0.9, 1.0, 1.2], BOTTOM = [0.25, 0.18, 0.12];
const CAMERA = Object.freeze({ fov: 50, position: [0, 1.7, 6], target: [0, 0.4, -20] });
/** The road's sky (the page's gfSky in JavaScript) and its uniforms. */
const SKY_TOP = [0.06, 0.1, 0.22], SKY_HORIZON = [0.3, 0.36, 0.46], SKY_GROUND = [0.08, 0.075, 0.07];
function roadSky([x, y, z]) {
    const sstep = (a, b, v) => { const t = Math.min(Math.max((v - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
    const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    if (y < 0) return mix(SKY_HORIZON.map(v => v * 0.5), SKY_GROUND, sstep(0, -0.2, y));
    let sky = mix(SKY_HORIZON, SKY_TOP, sstep(0, 0.5, y));
    const a = Math.atan2(x, -z);
    const gaps = sstep(0.62, 0.9, (0.5 + 0.5 * Math.sin(a * 11 + 1.3)) * (0.5 + 0.5 * Math.sin(y * 23 + a * 3)) * 1.6);
    sky = mix(sky, [0.95, 0.93, 0.9], gaps * sstep(0.02, 0.1, y));
    const g = [0.3, 0.12, -1], gl = Math.hypot(...g), glow = Math.max((x * g[0] + y * g[1] + z * g[2]) / gl, 0) ** 40;
    return sky.map((v, i) => v + [1.6, 1.3, 0.9][i] * glow);
}
/** The camera ray through a pixel (GL rows, bottom-up), unit length. */
function cameraRay(x, y, width, height) {
    const f = CAMERA.target.map((v, i) => v - CAMERA.position[i]), fl = Math.hypot(...f);
    const F = f.map(v => v / fl), r = [-F[2], 0, F[0]], rl = Math.hypot(...r), R = r.map(v => v / rl);
    const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
    const t = Math.tan(CAMERA.fov * Math.PI / 360), sx = ((x + 0.5) / width * 2 - 1) * t * width / height, sy = ((y + 0.5) / height * 2 - 1) * t;
    const d = [0, 1, 2].map(i => F[i] + sx * R[i] + sy * U[i]), dl = Math.hypot(...d);
    return d.map(v => v / dl);
}
const cellX = column => (column - 2) * 2;
const cellY = row => (2 - row) * 2;
const gradient = d => { const t = 0.5 + 0.5 * d[1]; return [0, 1, 2].map(c => BOTTOM[c] + (TOP[c] - BOTTOM[c]) * t); };

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
const ROUGHNESS = ${JSON.stringify(ROUGHNESS)}, STATES = ${JSON.stringify(STATES)}, ALBEDO = ${JSON.stringify(ALBEDO)}, METALLIC = ${METALLIC};
const TOP = ${JSON.stringify(TOP)}, BOTTOM = ${JSON.stringify(BOTTOM)}, RADIUS = ${RADIUS}, CAMERA_Z = ${CAMERA_Z}, SIZE = ${SIZE}, LEVELS = ${LEVELS};
const cellX = ${cellX.toString()}, cellY = ${cellY.toString()};
const engines = {};
const engine = root => engines[root] ??= import(root + "/src/3d/index.js");

function canvasOf(width, height, paint) {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    paint(canvas.getContext("2d"), width, height);
    return canvas;
}
const flat = value => canvasOf(1, 1, (c) => { c.fillStyle = "rgb(" + value + "," + value + "," + value + ")"; c.fillRect(0, 0, 1, 1); });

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
const GRADIENT = "uniform vec3 uTop;\\nuniform vec3 uBottom;\\nvec3 gfSky(vec3 d) { return mix(uBottom, uTop, 0.5 + 0.5 * d.y); }";

window.renderChart = async ({ mode, axis = 0 }) => {
    const E = await engine("");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = ${CHART};
    const renderer = new E.WebGL3DRenderer(canvas, { hdr: mode !== "gbuffer", outputTransform: "aces-fit-srgb", antialias: false, aa: null, assets: null, autoResize: false, clearColor: [0, 0, 0, mode === "gbuffer" ? 0 : 1] });
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, mode === "gbuffer" ? 0 : 1];
    if (mode !== "gbuffer") scene.Add(new E.EnvironmentLight({ source: new E.Sky({ type: "shader", params: { source: GRADIENT, uniforms: { uTop: TOP, uBottom: BOTTOM } } }), size: SIZE, levels: LEVELS }));
    const asset = mode === "gbuffer" ? new E.ShaderAsset({
        format: E.ShaderAsset.FORMAT, version: E.ShaderAsset.VERSION, name: "G-buffer", domain: "surface",
        properties: [{ name: "uAxis", type: "vec4", default: [1, 0, 0, 0] }], glsl: { fragment: GBUFFER },
    }) : null;
    const sphere = E.PrimitiveMesh.Sphere(RADIUS, { widthSegments: 64, heightSegments: 32 });
    const masks = {};
    STATES.forEach((state, row) => ROUGHNESS.forEach((roughness, column) => {
        const puddleMask = state.mask === null ? null : (masks[state.mask] ??= E.Texture.FromImage(flat(state.mask), { colorSpace: "linear" }));
        const material = mode === "gbuffer"
            ? new E.ShaderMaterial({ shader: asset, properties: { uAxis: axis === 0 ? [1, 0, 0, 0] : [0, 1, 0, 0] } })
            : new E.StandardMaterial({ albedoColor: [...ALBEDO, 1], roughness, metallic: METALLIC, brdf: "ggx", wetness: state.wetness, puddleMask });
        scene.Add(new E.Mesh({ geometry: sphere, material, transform: new E.Transform3D({ position: [cellX(column), cellY(row), 0] }) }));
    }));
    const camera = new E.OrthographicCamera({ position: [0, 0, CAMERA_Z], target: [0, 0, 0], viewHeight: ${VIEW_HEIGHT}, near: 0.1, far: 50 });
    const gl = renderer.gl;
    renderer.Render(scene, camera);
    const pixels = new Uint8Array(${CHART} * ${CHART} * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, ${CHART}, ${CHART}, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const result = { pixels: Array.from(pixels), glError: gl.getError(), variants: Object.keys(renderer.variantShaders.standard ?? {}).map(Number) };
    renderer.Dispose();
    return result;
};

// ---- The road (sections 1, 3, 4) ----
const SKY = \`uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
vec3 gfSky(vec3 d) {
    if (d.y < 0.0) return mix(uHorizon * 0.5, uGround, smoothstep(0.0, -0.2, d.y));
    vec3 sky = mix(uHorizon, uTop, smoothstep(0.0, 0.5, d.y));
    // Bright gaps in a rain-cloud cover, and a pale glow low in front of the camera (-z).
    float a = atan(d.x, -d.z);
    float gaps = smoothstep(0.62, 0.9, (0.5 + 0.5 * sin(a * 11.0 + 1.3)) * (0.5 + 0.5 * sin(d.y * 23.0 + a * 3.0)) * 1.6);
    sky = mix(sky, vec3(0.95, 0.93, 0.9), gaps * smoothstep(0.02, 0.1, d.y));
    return sky + vec3(1.6, 1.3, 0.9) * pow(max(dot(d, normalize(vec3(0.3, 0.12, -1.0))), 0.0), 40.0);
}\`;
const SUN = [-0.55, -0.6, -0.45];
const CAMERA = ${JSON.stringify(CAMERA)};
const textureSets = new Map();
function textures(E) {
    if (textureSets.has(E)) return textureSets.get(E);
    // Asphalt: grey value noise; puddles: soft blobs (1 = deepest) scattered over the road.
    const asphalt = E.Texture.FromImage(canvasOf(256, 256, (c, w, h) => {
        const data = c.createImageData(w, h);
        let seed = 7;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < w * h; i++) { const v = 90 + random() * 60; data.data.set([v, v, v * 1.03, 255], i * 4); }
        c.putImageData(data, 0, 0);
    }), { colorSpace: "srgb" });
    const puddles = E.Texture.FromImage(canvasOf(256, 512, (c, w, h) => {
        c.fillStyle = "black"; c.fillRect(0, 0, w, h);
        let seed = 11;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < 44; i++) {
            const x = random() * w, y = random() * h, r = 16 + random() * 40;
            const g = c.createRadialGradient(x, y, 0, x, y, r);
            g.addColorStop(0, "white"); g.addColorStop(0.55, "white"); g.addColorStop(1, "black");
            c.fillStyle = g;
            c.beginPath(); c.ellipse(x, y, r * (0.8 + random() * 0.8), r, random() * 3, 0, Math.PI * 2); c.fill();
        }
    }), { colorSpace: "linear" });
    textureSets.set(E, { asphalt, puddles });
    return textureSets.get(E);
}

// state: "dry" | "zero" (wetness 0 with every new field) | "wet" | "puddles" | "planar" (puddles + planar reflection) | "mask" (unlit mask view)
window.renderRoad = async ({ root = "", state, width, height, frames = 1, base = false, ibl = true }) => {
    const E = await engine(root);
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const mask = state === "mask";
    const renderer = new E.WebGL3DRenderer(canvas, mask
        ? { hdr: false, aa: null, antialias: false, assets: null, autoResize: false }
        : { hdr: true, outputTransform: "aces-fit-srgb", assets: null, autoResize: false, ...(base ? { aa: "fxaa" } : {}) });
    const scene = new E.Scene3D();
    const { asphalt, puddles } = textures(E);
    if (!mask) {
        const sky = new E.Sky({ type: "shader", params: { source: SKY, uniforms: { uTop: ${JSON.stringify(SKY_TOP)}, uHorizon: ${JSON.stringify(SKY_HORIZON)}, uGround: ${JSON.stringify(SKY_GROUND)} } } });
        scene.sky = sky;
        if (ibl) scene.Add(new E.EnvironmentLight({ source: sky, size: SIZE, levels: LEVELS }));
        scene.Add(new E.DirectionalLight({ direction: SUN, color: [1, 0.92, 0.8], intensity: 1.3, castShadow: true, shadowDistance: 40 }));
    } else scene.backgroundColor = [0, 0, 1, 1];
    if (state === "planar") scene.planarReflection = { height: 0 };
    const wet = { dry: {}, zero: { wetness: 0, wetResponse: 0.8, puddleMask: puddles, puddleScale: [1, 1] }, wet: { wetness: 0.6 },
        puddles: { wetness: 0.6, puddleMask: puddles }, planar: { wetness: 0.6, puddleMask: puddles } }[state] ?? {};
    const road = mask
        ? new E.UnlitMaterial({ color: [1, 0, 0, 1], albedoMap: puddles })
        : new E.StandardMaterial({ brdf: "ggx", albedoMap: asphalt, uvScale: [4, 15], roughness: 0.85, ...wet });
    scene.Add(new E.Mesh({ name: "road", geometry: E.PrimitiveMesh.Plane(16, 60, { subdivisions: 4 }), material: road, transform: new E.Transform3D({ position: [0, 0, -22] }) }));
    const cube = E.PrimitiveMesh.Cube(1), ball = E.PrimitiveMesh.Sphere(1, { widthSegments: 32, heightSegments: 16 });
    const paint = color => mask ? new E.UnlitMaterial({ color: [0, 1, 0, 1] }) : new E.StandardMaterial({ brdf: "ggx", albedoColor: color, roughness: 0.4 });
    for (const [geometry, color, position, scale] of [
        [cube, [0.75, 0.08, 0.06, 1], [2.2, 0.75, -9], [1.5, 1.5, 1.5]],
        [cube, [0.9, 0.9, 0.88, 1], [-3.2, 2.5, -17], [0.6, 5, 0.6]],
        [ball, [0.1, 0.25, 0.8, 1], [0.6, 1, -24], [1, 1, 1]],
        [cube, [0.95, 0.75, 0.1, 1], [-1.6, 0.4, -5], [0.8, 0.8, 0.8]],
    ]) scene.Add(new E.Mesh({ geometry, material: paint(color), transform: new E.Transform3D({ position, scale }) }));
    const camera = new E.PerspectiveCamera({ ...CAMERA, aspect: width / height, near: 0.1, far: 200 });
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4), probe = new Uint8Array(4);
    renderer.Render(scene, camera);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const times = [];
    for (let i = 1; i < frames; i++) {
        const start = performance.now();
        renderer.Render(scene, camera);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
        times.push(performance.now() - start);
    }
    const result = { pixels: Array.from(pixels), times, glError: gl.getError(), variants: Object.keys(renderer.variantShaders.standard ?? {}).map(Number),
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) };
    renderer.Dispose();
    return result;
};
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json" };
const server = createServer(async (request, response) => {
    let path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
    let root = ROOT;
    if (path.startsWith("/base/")) {
        if (!BASE) { response.writeHead(404); response.end(); return; }
        root = BASE; path = path.slice("/base".length);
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
await new Promise(done => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;

const sha = pixels => createHash("sha256").update(Uint8Array.from(pixels)).digest("hex");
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
const stats = values => { const s = [...values].sort((a, b) => a - b); return { median: s[Math.floor(s.length / 2)], p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] }; };

/** The CPU chart: gf_ibl at the G-buffer normals with each cell's wet surface (WetSurface.js), ACES fit + sRGB. */
function cpuChart(normalX, normalY, { specular, lut, irradiance }) {
    const scale = CHART / VIEW_HEIGHT, image = new Uint8Array(CHART * CHART * 4), prefiltered = [0, 0, 0];
    const decode = (pixels, i) => (pixels[i] * 256 + pixels[i + 1]) / 65535 * 2 - 1;
    const cells = STATES.map(state => ROUGHNESS.map(roughness => WetSurface({
        albedo: ALBEDO, roughness, metallic: METALLIC, wetness: state.wetness, mask: state.mask === null ? null : state.mask / 255,
    })));
    for (let y = 0; y < CHART; y++) for (let x = 0; x < CHART; x++) {
        const i = (y * CHART + x) * 4;
        image[i + 3] = 255;
        if (normalX[i + 3] !== 255) continue;
        const nx = decode(normalX, i), ny = decode(normalY, i);
        const N = [nx, ny, Math.sqrt(Math.max(1 - nx * nx - ny * ny, 0))];
        const wx = (x + 0.5 - CHART / 2) / scale, wy = (y + 0.5 - CHART / 2) / scale;
        const column = Math.round(wx / 2 + 2), row = Math.round(2 - wy / 2);
        const dx = wx - cellX(column), dy = wy - cellY(row);
        const P = [wx, wy, Math.sqrt(Math.max(RADIUS * RADIUS - dx * dx - dy * dy, 0))];
        const vl = Math.hypot(-P[0], -P[1], CAMERA_Z - P[2]);
        const V = [-P[0] / vl, -P[1] / vl, (CAMERA_Z - P[2]) / vl];
        const { albedo, roughness, metallic } = cells[row][column];
        const NoV0 = N[0] * V[0] + N[1] * V[1] + N[2] * V[2], NoV = Math.min(Math.max(NoV0, 1e-4), 1);
        const R = [2 * NoV0 * N[0] - V[0], 2 * NoV0 * N[1] - V[1], 2 * NoV0 * N[2] - V[2]];
        sampleCube(specular, SIZE, R, IblRoughnessLod(roughness, LEVELS), prefiltered);
        const [a, b] = SampleBrdfLut(lut, IBL_LUT_SIZE, NoV, roughness);
        const f0 = BrdfF0(albedo, metallic), diffuseColor = BrdfDiffuseColor(albedo, metallic), diffuse = SH9Diffuse(irradiance, N);
        for (let c = 0; c < 3; c++) {
            const radiance = half(diffuseColor[c] * diffuse[c] + prefiltered[c] * (f0[c] * a + b));
            image[i + c] = Math.round(ApplyOutputTransform(radiance, "aces-fit-srgb", 1) * 255);
        }
    }
    return image;
}

/** Minimal PNG writer (RGBA8, rows flipped from GL's bottom-up order). */
function png(pixels, width, height) {
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) Buffer.from(Uint8Array.from(pixels.slice((height - 1 - y) * width * 4, (height - y) * width * 4))).copy(raw, y * (width * 4 + 1) + 1);
    const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = buffer => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header.set([8, 6, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const save = async (name, pixels, width = WIDTH, height = HEIGHT) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, width, height)); } };

let failed = false;
const gate = (label, pass, detail = "") => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`); };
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
    const road = options => page.evaluate(o => window.renderRoad(o), { width: WIDTH, height: HEIGHT, ...options });
    console.log(`wet-check ${WIDTH}×${HEIGHT}${BASE ? ` (base engine: ${BASE})` : ""}`);

    if (SECTIONS.has(1)) {
        console.log("1. identity: wetness 0 = the dry frame");
        const dry = await road({ state: "dry" });
        console.log(`  ${dry.renderer}`);
        const zero = await road({ state: "zero" });
        gate("wetness 0 with wetResponse, puddleMask and puddleScale = without them", sha(zero.pixels) === sha(dry.pixels), `sha256 ${sha(zero.pixels).slice(0, 16)} vs ${sha(dry.pixels).slice(0, 16)}`);
        gate("no GF_WET program (variant flag 256) compiled at wetness 0", !zero.variants.some(flags => flags & 256), `standard variants ${zero.variants.join(",")}`);
        // The GF_WET program without an EnvironmentLight (no GF_IBL: Schlick Fresnel for the planar term) compiles and draws.
        const plain = await road({ state: "planar", ibl: false, width: 320, height: 180 });
        gate("puddles without IBL (GF_PBR + GF_WET, planar reflection) compile and draw", !plain.glError && plain.variants.some(flags => (flags & 256) && !(flags & 128)), `standard variants ${plain.variants.join(",")}`);
        if (BASE) {
            const base = await road({ root: "/base", state: "dry", base: true });
            gate("dry road = base engine (aa: \"fxaa\" given explicitly)", sha(base.pixels) === sha(dry.pixels), `sha256 ${sha(base.pixels).slice(0, 16)} vs ${sha(dry.pixels).slice(0, 16)}`);
        }
    }

    if (SECTIONS.has(2)) {
        console.log("2. material chart vs CPU reference (Brdf.js + IblReference.js + WetSurface.js)");
        let start = performance.now();
        const source = sourceCube(SIZE, gradient);
        const shLevel = Math.log2(SIZE / IBL_SH_SIZE);
        const irradiance = SH9DiffuseCoefficients(ProjectCubeSH9(source[shLevel].map(face => {
            const rgba = new Float32Array(face.length / 3 * 4);
            for (let i = 0; i < face.length / 3; i++) rgba.set([face[i * 3], face[i * 3 + 1], face[i * 3 + 2], 1], i * 4);
            return rgba;
        }), IBL_SH_SIZE));
        const specular = prefilterCube(source, SIZE, SIZE, LEVELS);
        const lut = BuildBrdfLut().map(half);
        console.log(`  CPU precompute ${(performance.now() - start).toFixed(0)} ms`);
        const chart = await page.evaluate(() => window.renderChart({ mode: "ggx" }));
        const normalX = (await page.evaluate(() => window.renderChart({ mode: "gbuffer", axis: 0 }))).pixels;
        const normalY = (await page.evaluate(() => window.renderChart({ mode: "gbuffer", axis: 1 }))).pixels;
        start = performance.now();
        const reference = cpuChart(normalX, normalY, { specular, lut, irradiance });
        const all = compare(chart.pixels, reference);
        gate("chart (5 wet states × 5 roughness) vs CPU", within(all) && chart.variants.some(flags => flags & 256), format(all));
        // Per row: the wet states one by one.
        const rowBand = row => {
            const y0 = Math.floor((cellY(row) - 1) * CHART / VIEW_HEIGHT + CHART / 2), y1 = Math.ceil((cellY(row) + 1) * CHART / VIEW_HEIGHT + CHART / 2);
            const pick = pixels => pixels.slice(Math.max(0, y0) * CHART * 4, Math.min(CHART, y1) * CHART * 4);
            return compare(pick(chart.pixels), pick(Array.from(reference)));
        };
        STATES.forEach((state, row) => console.log(`    row ${row} ${state.label.padEnd(32)} ${format(rowBand(row))}`));
        // The puddle balls mirror the IBL sky: their rim is the sky's horizon, their top the sky's zenith colour.
        await save("chart-engine", chart.pixels, CHART, CHART);
        await save("chart-cpu", Array.from(reference), CHART, CHART);
        if (chart.glError) gate("chart: no GL error", false, String(chart.glError));
    }

    let frames = null;
    if (SECTIONS.has(3) || SECTIONS.has(4)) {
        frames = {};
        for (const state of ["dry", "wet", "puddles", "planar"]) frames[state] = await road({ state, frames: SECTIONS.has(4) ? FRAMES + 1 : 1 });
        frames.mask = await road({ state: "mask" });
        if (BASE && SECTIONS.has(4)) frames.base = await road({ root: "/base", state: "dry", base: true, frames: FRAMES + 1 });
    }

    if (SECTIONS.has(3)) {
        console.log("3. road frames: dry, wet 0.6, puddles, puddles + planar reflection");
        const m = frames.mask.pixels, n = WIDTH * HEIGHT;
        const puddle = [], dryRoad = [];
        for (let p = 0; p < n; p++) {
            const r = m[p * 4], g = m[p * 4 + 1], b = m[p * 4 + 2];
            if (g < 40 && b < 40 && r > 160) puddle.push(p);
            else if (r < 30 && g < 30 && b < 30) dryRoad.push(p);
        }
        const mean = (pixels, set) => { const s = [0, 0, 0]; for (const p of set) for (let c = 0; c < 3; c++) s[c] += pixels[p * 4 + c]; return s.map(v => v / Math.max(set.length, 1)); };
        const spread = (pixels, set) => { let s = 0, s2 = 0; for (const p of set) { const l = 0.2126 * pixels[p * 4] + 0.7152 * pixels[p * 4 + 1] + 0.0722 * pixels[p * 4 + 2]; s += l; s2 += l * l; } const k = Math.max(set.length, 1); return Math.sqrt(Math.max(s2 / k - (s / k) ** 2, 0)); };
        const diff = (a, b, set, over = 8) => { let sum = 0, count = 0; for (const p of set) { let d = 0; for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a[p * 4 + c] - b[p * 4 + c])); sum += d; if (d > over) count++; } return { mean: sum / Math.max(set.length, 1), over: count }; };
        const fmt = v => `[${v.map(x => x.toFixed(1)).join(", ")}]`;
        console.log(`  pixels: puddle ${puddle.length} (${(puddle.length / n * 100).toFixed(1)}%), dry road ${dryRoad.length} (${(dryRoad.length / n * 100).toFixed(1)}%)`);
        for (const state of ["dry", "wet", "puddles", "planar"]) {
            const pixels = frames[state].pixels;
            console.log(`  ${state.padEnd(8)} puddle area mean RGB ${fmt(mean(pixels, puddle))} luminance σ ${spread(pixels, puddle).toFixed(1)} | dry road mean ${fmt(mean(pixels, dryRoad))}`);
            await save(`road-${state}`, pixels);
        }
        await save("road-mask", m);
        const wetDarker = mean(frames.wet.pixels, dryRoad).reduce((a, b) => a + b) < mean(frames.dry.pixels, dryRoad).reduce((a, b) => a + b);
        gate("wet road darker than dry (outside puddles)", wetDarker);
        const shift = diff(frames.puddles.pixels, frames.wet.pixels, puddle);
        // The sky a flat mirror shows at each puddle pixel (camera ray with y flipped), against the
        // pixel's luminance: a mirror follows it (high correlation), the wet film does not.
        const luminance = (pixels, p) => 0.2126 * pixels[p * 4] + 0.7152 * pixels[p * 4 + 1] + 0.0722 * pixels[p * 4 + 2];
        const skyMirror = puddle.map(p => { const d = cameraRay(p % WIDTH, Math.floor(p / WIDTH), WIDTH, HEIGHT); const c = roadSky([d[0], -d[1], d[2]]); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; });
        const correlation = pixels => {
            const values = puddle.map(p => luminance(pixels, p)), n2 = values.length;
            const ma = values.reduce((a, b) => a + b) / n2, mb = skyMirror.reduce((a, b) => a + b) / n2;
            let ab = 0, aa = 0, bb = 0;
            for (let i = 0; i < n2; i++) { const da = values[i] - ma, db = skyMirror[i] - mb; ab += da * db; aa += da * da; bb += db * db; }
            return ab / Math.sqrt(aa * bb);
        };
        const mirrorCorrelation = correlation(frames.puddles.pixels), wetCorrelation = correlation(frames.wet.pixels);
        gate("puddles mirror the IBL sky: luminance follows the sky in the mirror direction", shift.mean > 5 && mirrorCorrelation > 0.8 && mirrorCorrelation > wetCorrelation + 0.3,
            `correlation ${mirrorCorrelation.toFixed(3)} (wet film without puddles ${wetCorrelation.toFixed(3)}); mean |Δ| vs wet ${shift.mean.toFixed(1)} levels, ${shift.over} px > 8`);
        const outside = diff(frames.puddles.pixels, frames.wet.pixels, dryRoad, 2);
        gate("outside the puddles the wet road is unchanged by the mask", outside.over <= dryRoad.length * 0.002, `${outside.over} px > 2 levels, mean ${outside.mean.toFixed(3)}`);
        const planar = diff(frames.planar.pixels, frames.puddles.pixels, puddle);
        gate("planar reflection adds the scene's objects to the puddles", planar.over > 200, `mean |Δ| ${planar.mean.toFixed(2)} levels, ${planar.over} puddle px > 8 levels`);
        const planarOutside = diff(frames.planar.pixels, frames.puddles.pixels, dryRoad, 2);
        console.log(`    planar vs no planar on the dry road: ${planarOutside.over} px > 2 levels (mean ${planarOutside.mean.toFixed(3)})`);
        for (const state of ["dry", "wet", "puddles", "planar", "mask"]) if (frames[state].glError) gate(`${state}: no GL error`, false, String(frames[state].glError));
    }

    if (SECTIONS.has(4)) {
        console.log(`4. frame cost (${WIDTH}×${HEIGHT}, ${FRAMES} frames, Render + 1-px readPixels; SwiftShader = software, ranks only)`);
        const dry = stats(frames.dry.times);
        for (const state of ["dry", "wet", "puddles", "planar", ...(frames.base ? ["base"] : [])]) {
            const s = stats(frames[state].times);
            console.log(`  ${(state === "base" ? "base dry" : state).padEnd(8)} median ${s.median.toFixed(2)} ms  p95 ${s.p95.toFixed(2)} ms  (${state === "dry" ? "reference" : `${(s.median - dry.median >= 0 ? "+" : "")}${(s.median - dry.median).toFixed(2)} ms vs dry`})`);
        }
    }
    if (errors.length) { failed = true; console.log("page errors:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "wet-check: FAIL" : "wet-check: PASS");
process.exit(failed ? 1 : 0);
