// Real-browser checks of #181: clustered forward lighting (`clusteredLighting`,
// Light/ClusteredLights.js) and the physical falloff of point / spot lights, with the night-road
// fixture (test/fixtures/night-road.mjs) and a lamp field built here.
//
//   node scripts/clustered-lighting-check.mjs [--base <engine dir with src/>] [--size 1280x720] [--frames 20] [--out dir] [--sections 1,2,3,4,5]
//
// 1. Off = identical: with --base (e.g. a `git archive` of master), frames drawn without
//    `clusteredLighting` (and with `clusteredLighting: false`) are byte-identical to the base
//    engine's: LDR; HDR ACES + bloom + FXAA; 16 lamps (SC2-09 per-object selection); local shadows,
//    contact shadows and volumetric fog with local lights; a ggx material with a physical-falloff
//    light (drawn legacy when off).
// 2. Clustered vs brute force: the same frame with the default grid (16 × 9 × 24) and with a
//    1 × 1 × 1 grid (every light in one cluster: every fragment loops over every light). Gate:
//    ≤ 0.002 mean absolute RGB error (0–1) and ≤ 0.05% of pixels off by more than 3 levels, for
//    16 lamps, 256 lamps (lamp field), ggx + physical falloff, local shadows + volumetric fog.
// 3. Clustered vs the legacy path within its limits (4 lamps + 2 headlights, every light reaches
//    every mesh's 4 + 2 slots): the same lighting, different code (≤ 1 level, ≤ 0.05% > 1).
// 4. Light count scaling: a 120 × 120 m lamp field (400 ground tiles, 400 boxes) with 16 / 64 /
//    256 / 1024 point lights: median / p95 frame time (Render + a 1-pixel readback), clustered
//    vs legacy ("auto" per-object selection, 4 + 2 per mesh), the cluster build's CPU time and its
//    light lists. SwiftShader (software): the milliseconds rank the variants, not GPU timings.
// 5. Physical falloff vs analytic: a white Lambert plane under one point light (`falloff:
//    "physical"`, range 100) seen from above, output transform "none": the radiance below the light
//    at heights 1 m and 2 m (exposure × 4 for the second) has the ratio 4 ± 1%; along the plane,
//    each sample matches intensity · cos θ / r² (window included) within 2% + 1 level; and the
//    legacy falloff still gives (1 − d / range)².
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
const FRAMES = Number(option("frames", 20));
const BASE = option("base", null) ? resolve(option("base")) : null;
const OUT = option("out", null);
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
    console.log("clustered-lighting-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as current from "/src/3d/index.js";
import { NightRoad, ROAD } from "/test/fixtures/night-road.mjs";
const engines = { current };
if (location.search.includes("base")) engines.base = await import("/base/src/3d/index.js");
const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

/** A lamp field: 20 × 20 ground tiles of 6 m, a box on each, n point lights on a jittered grid. */
function LampField(E, { lights = 256, falloff = "legacy", ggx = false } = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.01, 0.012, 0.025, 1];
    scene.Add(new E.AmbientLight({ color: [0.5, 0.6, 1], intensity: 0.03 }));
    const tile = E.PrimitiveMesh.Plane(6, 6, { subdivisions: 2 }), cube = E.PrimitiveMesh.Cube(1);
    const ground = new E.StandardMaterial({ albedoColor: [0.5, 0.5, 0.52, 1], roughness: 0.6, ...(ggx ? { brdf: "ggx" } : {}) });
    const box = new E.StandardMaterial({ albedoColor: [0.7, 0.62, 0.55, 1], roughness: 0.5, ...(ggx ? { brdf: "ggx" } : {}) });
    const meshes = [];
    for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) {
        const x = -57 + i * 6, z = -57 + j * 6;
        meshes.push(scene.Add(new E.Mesh({ geometry: tile, material: ground, transform: new E.Transform3D({ position: [x, 0, z] }) })));
        meshes.push(scene.Add(new E.Mesh({ geometry: cube, material: box, transform: new E.Transform3D({ position: [x + 1.3, 0.8, z - 1.1], scale: [1.4, 1.6, 1.4] }) })));
    }
    // Deterministic jittered grid of lights, colours around the hue circle.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const side = Math.ceil(Math.sqrt(lights)), step = 114 / side;
    const lamps = [];
    for (let k = 0; k < lights; k++) {
        const i = k % side, j = Math.floor(k / side);
        const hue = random() * 6, c = [Math.abs(hue - 3) - 1, 2 - Math.abs(hue - 2), 2 - Math.abs(hue - 4)].map(v => Math.min(Math.max(v, 0), 1) * 0.8 + 0.2);
        const range = Math.max(step * 1.4, 5);
        lamps.push(scene.Add(new E.PointLight({ position: [-57 + (i + random()) * step, 1 + random() * 2.5, -57 + (j + random()) * step], color: c,
            intensity: falloff === "physical" ? 6 : 1.6, range, falloff })));
    }
    const camera = new E.PerspectiveCamera({ fov: 60, near: 0.1, far: 400, position: [0, 38, 70], target: [0, 0, -5] });
    return { scene, camera, meshes, lamps };
}

function makeWorld(E, scene) {
    if (scene.field) return LampField(E, scene.field);
    const world = NightRoad(E, scene.road ?? {});
    for (const [i, lamp] of world.lamps.entries()) {
        if (scene.shadows && i % 3 === 0) { lamp.castShadow = true; lamp.shadowMapSize = 256; lamp.contactShadows = i === 0; }
        if (scene.physical) { lamp.falloff = "physical"; lamp.intensity = 18; }
    }
    if (scene.shadows) for (const light of world.headlights) light.castShadow = true;
    if (scene.ggx) for (const mesh of world.meshes) mesh.material.brdf = "ggx";
    return world;
}

function setup(engine, scene, options) {
    const E = engines[engine];
    if (!E) throw new Error("no " + engine + " engine");
    const canvas = document.createElement("canvas");
    canvas.width = window.size[0]; canvas.height = window.size[1];
    canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, aa: "fxaa", ...options });
    const world = makeWorld(E, scene);
    world.camera.aspect = canvas.width / canvas.height;
    return { E, renderer, world, gl: renderer.gl };
}
function read(gl) {
    const [width, height] = window.size;
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
}
function release({ E, renderer, gl }) { renderer.Dispose(); E.WebGL3DRenderer.ReleaseContext(gl); }

/** One frame (two for TAA / volumetric history): the canvas pixels and stats. */
window.frame = ({ engine = "current", scene = {}, options = {}, frames = 1 }) => {
    const run = setup(engine, scene, options);
    const warnings = [];
    const warn = console.warn;
    console.warn = (...a) => { warnings.push(a.join(" ")); };
    for (let f = 0; f < frames; f++) run.renderer.Render(run.world.scene, run.world.camera);
    console.warn = warn;
    const pixels = read(run.gl);
    const result = { pixels: encode(pixels), stats: JSON.parse(JSON.stringify(run.renderer.stats)), warnings, error: run.gl.getError(),
        renderer: run.gl.getParameter(run.gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? run.gl.RENDERER) };
    release(run);
    return result;
};

/** Median / p95 ms of Render + a 1-pixel readback (waits for the GPU), lights bobbing so nothing is cached. */
window.time = ({ engine = "current", scene = {}, options = {}, frames }) => {
    const run = setup(engine, scene, options);
    const { world, renderer, gl } = run;
    const pixel = new Uint8Array(4);
    const samples = [], builds = [];
    const base = world.lamps.map(l => l.position[1]);
    for (let f = 0; f < frames + 3; f++) {
        world.lamps.forEach((l, i) => { l.position = [l.position[0], base[i] + 0.05 * Math.sin(f + i), l.position[2]]; });
        const start = performance.now();
        renderer.Render(world.scene, world.camera);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (f >= 3) { samples.push(performance.now() - start); if (renderer.stats.clusteredLighting) builds.push(renderer.stats.clusteredLighting.ms); }
    }
    const stats = JSON.parse(JSON.stringify(renderer.stats));
    release(run);
    const stat = list => { if (!list.length) return null; list.sort((a, b) => a - b); return { median: list[list.length >> 1], p95: list[Math.floor(list.length * 0.95)] }; };
    return { frame: stat(samples), build: stat(builds), clustered: stats.clusteredLighting ?? null, lights: stats.lights ?? null, drawCalls: stats.drawCalls };
};

/**
 * Physical falloff: a white Lambert plane (roughness 1: no specular) under one point light at
 * (0, h, 0), orthographic top-down camera over x, z in [-4, 4]; transform "none" (linear, clamped).
 * Returns the output (0–1, red channel) at the given plane points.
 */
window.falloff = ({ height, exposure, falloff = "physical", intensity = 0.8, range = 100, points }) => {
    const E = engines.current;
    const canvas = document.createElement("canvas");
    canvas.width = 512; canvas.height = 512;
    canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, aa: "none", hdr: true, exposure, outputTransform: "none", clusteredLighting: true });
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(8, 8, { subdivisions: 1 }), material: new E.StandardMaterial({ albedoColor: [1, 1, 1, 1], roughness: 1 }) }));
    scene.Add(new E.AmbientLight({ intensity: 0 }));
    scene.Add(new E.PointLight({ position: [0, height, 0], color: [1, 1, 1], intensity, range, falloff }));
    const camera = new E.OrthographicCamera({ position: [0, 10, 0.0001], target: [0, 0, 0], viewHeight: 8, near: 0.1, far: 50 });
    camera.aspect = 1;
    renderer.Render(scene, camera);
    const gl = renderer.gl, out = [];
    const pixel = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const [x, z] of points) {
        // Top-down, +x right, −z up on screen (camera at +y looking down, up = −z).
        const view = camera.viewMatrix, projection = camera.projectionMatrix;
        const vx = view[0] * x + view[8] * z + view[12], vy = view[1] * x + view[9] * z + view[13];
        const px = Math.floor((projection[0] * vx + projection[12]) * 0.5 * 512 + 256), py = Math.floor((projection[5] * vy + projection[13]) * 0.5 * 512 + 256);
        gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        out.push(pixel[0] / 255);
    }
    renderer.Dispose(); E.WebGL3DRenderer.ReleaseContext(gl);
    return out;
};
window.engines = Object.keys(engines);
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json" };
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
    const [base, rest] = path.startsWith("/base/") ? [BASE, path.slice("/base".length)] : [ROOT, path];
    if (!base) { response.writeHead(404); response.end(); return; }
    const file = normalize(join(base, rest));
    if (!file.startsWith(base)) { response.writeHead(403); response.end(); return; }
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
/** Mean absolute RGB error (0–1), share of pixels with a channel off by more than `levels`, largest difference (levels). */
function compare(a, b, levels = 3) {
    let sum = 0, over = 0, max = 0;
    const pixels = a.length / 4;
    for (let p = 0; p < a.length; p += 4) {
        const d0 = Math.abs(a[p] - b[p]), d1 = Math.abs(a[p + 1] - b[p + 1]), d2 = Math.abs(a[p + 2] - b[p + 2]);
        sum += d0 + d1 + d2;
        const d = Math.max(d0, d1, d2);
        if (d > levels) over++;
        if (d > max) max = d;
    }
    return { mean: sum / (pixels * 3) / 255, overPercent: over / pixels * 100, max };
}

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

let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/${BASE ? "?base" : ""}`);
    await page.waitForFunction(() => window.ready === true);
    await page.evaluate(size => { window.size = size; }, [WIDTH, HEIGHT]);
    const engines = await page.evaluate(() => window.engines);
    if (BASE && !engines.includes("base")) throw new Error(`--base ${BASE}: src/3d/index.js did not load`);
    const call = (name, options) => page.evaluate(([n, o]) => window[n](o), [name, options]);
    const save = async (name, pixels) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, WIDTH, HEIGHT)); } };
    const HDR = { hdr: true, outputTransform: "aces-fit-srgb", bloom: true };
    const SHADOWED = { ...HDR, contactShadows: { localLights: true }, volumetric: { density: 0.006, color: [0.04, 0.05, 0.08], lightScattering: 1.5, localLights: true, steps: 24 } };
    const CLUSTERED = { clusteredLighting: true };
    const BRUTE = { clusteredLighting: { gridX: 1, gridY: 1, gridZ: 1 } };

    console.log(`clustered-lighting-check ${WIDTH}×${HEIGHT}${BASE ? ` (base engine: ${BASE})` : ""}`);
    if (SECTIONS.has(1)) {
        console.log("1. off = identical frames");
        const configs = [
            ["LDR, 4 lamps + 2 headlights", { road: { lamps: 4 } }, {}],
            ["HDR ACES + bloom + FXAA, 16 lamps (per-object)", {}, HDR],
            ["HDR, local + contact shadows, volumetric local lights", { shadows: true }, SHADOWED],
            ["HDR, ggx + falloff \"physical\" lights (legacy when off)", { ggx: true, physical: true }, HDR],
        ];
        for (const [name, scene, options] of configs) {
            const off = await call("frame", { scene, options, frames: 2 });
            if (name.startsWith("LDR")) console.log(`  ${off.renderer} (UNMASKED_RENDERER_WEBGL)`);
            const reference = sha(bytes(off.pixels));
            const explicit = sha(bytes((await call("frame", { scene, options: { ...options, clusteredLighting: false }, frames: 2 })).pixels));
            gate(`${name}: clusteredLighting false = left out`, explicit === reference && off.stats.clusteredLighting === undefined, `sha256 ${reference.slice(0, 16)} vs ${explicit.slice(0, 16)}`);
            if (BASE) {
                const base = sha(bytes((await call("frame", { engine: "base", scene, options, frames: 2 })).pixels));
                gate(`${name}: = base engine`, base === reference, `sha256 ${reference.slice(0, 16)} vs ${base.slice(0, 16)}`);
            }
            if (scene.physical) gate("physical falloff without clustering warns once", off.warnings.filter(w => w.includes("physical")).length === 1, JSON.stringify(off.warnings));
        }
    }
    if (SECTIONS.has(2)) {
        console.log("2. clustered (16 × 9 × 24) vs brute force (1 × 1 × 1: every light in every fragment's loop)");
        const configs = [
            ["night road, 16 lamps + 2 headlights, HDR", {}, HDR],
            ["lamp field, 256 lights, HDR", { field: { lights: 256 } }, HDR],
            ["lamp field, 256 lights, ggx + physical falloff", { field: { lights: 256, ggx: true, falloff: "physical" } }, HDR],
            ["night road, local + contact shadows, volumetric local lights", { shadows: true }, SHADOWED],
        ];
        for (const [name, scene, options] of configs) {
            const clustered = await call("frame", { scene, options: { ...options, ...CLUSTERED }, frames: 2 });
            const brute = await call("frame", { scene, options: { ...options, ...BRUTE }, frames: 2 });
            const a = bytes(clustered.pixels), b = bytes(brute.pixels);
            await save(`clustered-${name.split(",")[0].replace(/\W+/g, "-")}-${Object.keys(scene).join("-") || "road"}`, a);
            const c = compare(a, b, 3);
            const s = clustered.stats.clusteredLighting;
            gate(`${name}: error`, c.mean <= 0.002 && c.overPercent <= 0.05,
                `mean ${c.mean.toFixed(5)}, > 3 levels ${c.overPercent.toFixed(4)}%, max ${c.max} levels; grid: ${s.lights} lights, ${s.used}/${s.clusters} clusters lit, ${s.indices} entries, ≤ ${s.maxPerCluster} per cluster (mean ${s.meanPerUsed.toFixed(1)}), build ${s.ms.toFixed(2)} ms, ${s.builds} build(s); GL error ${clustered.error}`);
            if (clustered.warnings.length) console.log(`    warnings: ${clustered.warnings.join(" | ")}`);
        }
    }
    if (SECTIONS.has(3)) {
        console.log("3. clustered vs legacy within 4 point + 2 spot lights");
        for (const [name, options] of [["LDR", {}], ["HDR ACES + bloom", HDR], ["HDR, ggx", { ...HDR, ggx: true }]]) {
            const scene = { road: { lamps: 4 }, ggx: Boolean(options.ggx) };
            const opts = { ...options }; delete opts.ggx;
            const legacy = bytes((await call("frame", { scene, options: opts })).pixels);
            const clustered = bytes((await call("frame", { scene, options: { ...opts, ...CLUSTERED } })).pixels);
            const c = compare(legacy, clustered, 1);
            gate(`${name}: same lighting`, c.max <= 1 && c.overPercent <= 0.05, `mean ${c.mean.toFixed(6)}, max ${c.max} level(s), > 1 level ${c.overPercent.toFixed(4)}%`);
        }
    }
    if (SECTIONS.has(4)) {
        console.log("4. light count scaling, lamp field (400 tiles + 400 boxes), HDR ACES + bloom (SwiftShader: relative)");
        console.log("   lights | legacy (per-object 4 + 2) median / p95 | clustered median / p95 | cluster build median | entries | max / mean per lit cluster");
        for (const lights of [16, 64, 256, 1024]) {
            const scene = { field: { lights } };
            const legacy = await call("time", { scene, options: HDR, frames: FRAMES });
            const clustered = await call("time", { scene, options: { ...HDR, ...CLUSTERED }, frames: FRAMES });
            const s = clustered.clustered;
            console.log(`   ${String(lights).padStart(6)} | ${legacy.frame.median.toFixed(1).padStart(7)} / ${legacy.frame.p95.toFixed(1).padStart(7)} ms | ${clustered.frame.median.toFixed(1).padStart(7)} / ${clustered.frame.p95.toFixed(1).padStart(7)} ms | ${clustered.build.median.toFixed(2).padStart(6)} ms | ${String(s.indices).padStart(6)} | ${s.maxPerCluster} / ${s.meanPerUsed.toFixed(1)}`);
        }
    }
    if (SECTIONS.has(5)) {
        console.log("5. physical falloff vs analytic");
        const below = [[0, 0]];
        const near = (await call("falloff", { height: 1, exposure: 1, points: below }))[0];
        const far = (await call("falloff", { height: 2, exposure: 4, points: below }))[0];
        const ratio = near / (far / 4);
        gate("light at 1 m and 2 m above the plane: ratio 4 ± 1%", Math.abs(ratio - 4) <= 0.04, `${near.toFixed(4)} / (${far.toFixed(4)} / 4) = ${ratio.toFixed(4)}`);
        // Along the plane under a light at 1.5 m: intensity · cos θ / r², window(r) (range 100: ≈ 1).
        const h = 1.5, intensity = 0.8, points = [[0, 0], [0.5, 0], [1, 0], [1.5, 0], [2, 0], [2.5, 0], [3, 0], [0, 1], [0, -2]];
        const values = await call("falloff", { height: h, exposure: 2, points, intensity });
        let worst = 0;
        const rows = points.map(([x, z], i) => {
            const r2 = x * x + z * z + h * h, r = Math.sqrt(r2), q = r2 / 1e4, window = (1 - q * q) ** 2;
            const expected = Math.min(intensity * (h / r) / r2 * window * 2, 1);
            const error = Math.abs(values[i] - expected);
            worst = Math.max(worst, error - (0.02 * expected + 1 / 255));
            return `${Math.hypot(x, z).toFixed(1)} m ${values[i].toFixed(3)}/${expected.toFixed(3)}`;
        });
        gate("along the plane: I · cos θ / r² within 2% + 1 level", worst <= 0, rows.join(", "));
        const legacy = await call("falloff", { height: h, exposure: 1, falloff: "legacy", intensity: 1, range: 6, points });
        let worstLegacy = 0;
        points.forEach(([x, z], i) => {
            const r = Math.hypot(x, z, h), d = Math.hypot(x, z) / r, a = Math.max(1 - r / 6, 0);
            worstLegacy = Math.max(worstLegacy, Math.abs(legacy[i] - Math.min(a * a * (h / r), 1)) - 1.5 / 255);
        });
        gate("legacy falloff (1 − d / range)² · cos θ unchanged", worstLegacy <= 0, legacy.map(v => v.toFixed(3)).join(" "));
    }
    const unexpected = errors.filter(message => !/GPU stall|GL_CLOSE_PATH|Automatic fallback/.test(message));
    if (unexpected.length) { failed = true; console.log(`  page errors:\n    ${unexpected.join("\n    ")}`); }
} finally {
    await browser.close();
    server.close();
}
process.exit(failed ? 1 : 0);
