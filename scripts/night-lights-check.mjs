// Real-browser checks of SC2-09: per-object light selection on WebGL2 (`lightSelection`,
// Light/LightAssignment.js), with the night-road fixture (test/fixtures/night-road.mjs).
//
//   node scripts/night-lights-check.mjs [--base <engine dir with src/>] [--size 1280x720] [--frames 30] [--out dir] [--sections 1,2,3,4,5]
//
// 1. Identity: a scene within the limits (4 lamps + 2 headlights) draws byte-identical frames with
//    `lightSelection` "auto" and "scene" (LDR, and HDR ACES + bloom + FXAA); with --base (e.g. a
//    `git archive` of master) the same scene drawn by the base engine (given `aa: "fxaa"`
//    explicitly) must match too, and so must the 16-lamp scene in "scene" mode.
// 2. Acceptance scene: 2 headlights + 16 lamps along a road (HDR ACES + bloom + FXAA): how many
//    lights each drawn mesh received, and how many meshes the lamps beyond the scene's first 4 now
//    light (mean luminance of the road per segment, "auto" against "scene").
// 3. Flicker: (a) camera dolly with the car parked: set changes per frame (must be 0); (b) the car
//    drives the road at 15 m/s (0.25 m per 60 Hz frame), chase camera. Every frame is drawn three
//    times: with last frame's assignment frozen, with last frame's sets but current weights
//    (`frozen: "sets"`) and normally; the largest per-pixel difference (0–1 of the display output)
//    of normal vs "sets" is the pop the set changes add (acceptance on the 10 m street: ≤ 0.02),
//    normal vs frozen everything the assignment changed in that frame. Quick returns: a mesh going
//    back to a set it left within 10 frames (A → B → A). The dense street (lamps every 4 m, ~8
//    reach the car) is a reported stress case, also with 0.025 m steps and with hard switching.
// 4. CPU cost of the assignment: 500 meshes × 64 point lights (LightAssigner alone, per frame), and
//    the same inside the renderer (`stats.lights.ms`).
// 5. Frame cost: median / p95 of Render + a 1-pixel readPixels (waits for the GPU) of the acceptance
//    scene: "auto", "scene", and the base engine. Headless Chromium uses SwiftShader (a software
//    rasterizer): the milliseconds rank the variants, they are not GPU timings.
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
const FRAMES = Number(option("frames", 30));
const BASE = option("base", null) ? resolve(option("base")) : null;
const OUT = option("out", null);
const SECTIONS = new Set(option("sections", "1,2,3,4,5").split(",").map(Number));
const POP_LIMIT = 0.02;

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
    console.log("night-lights-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as current from "/src/3d/index.js";
import { NightRoad, MoveCar, ROAD } from "/test/fixtures/night-road.mjs";
const engines = { current };
if (location.search.includes("base")) engines.base = await import("/base/src/3d/index.js");
const HDR = { hdr: true, outputTransform: "aces-fit-srgb", bloom: true };
const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

function setup(engine, scene, options) {
    const E = engines[engine];
    if (!E) throw new Error("no " + engine + " engine");
    const canvas = document.createElement("canvas");
    canvas.width = window.size[0]; canvas.height = window.size[1];
    canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
    // #113: FXAA is the default; the base engine is given it explicitly.
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, aa: "fxaa", ...options });
    const world = NightRoad(E, scene);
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
/** Largest and 99.9th-percentile per-pixel channel difference (0–1). */
function difference(a, b) {
    const histogram = new Uint32Array(256);
    let at = -1, top = -1;
    for (let p = 0; p < a.length; p += 4) {
        const d = Math.max(Math.abs(a[p] - b[p]), Math.abs(a[p + 1] - b[p + 1]), Math.abs(a[p + 2] - b[p + 2]));
        histogram[d]++;
        if (d > top) { top = d; at = p / 4; }
    }
    let over = 0; for (let d = 6; d < 256; d++) over += histogram[d];
    let max = 0; for (let d = 255; d >= 0; d--) if (histogram[d]) { max = d; break; }
    const total = a.length / 4; let seen = 0, p999 = 0;
    for (let d = 255; d >= 0; d--) { seen += histogram[d]; if (seen > total * 0.001) { p999 = d; break; } }
    return { max: max / 255, p999: p999 / 255, over, at: [at % window.size[0], Math.floor(at / window.size[0])] };
}

/** One frame: the canvas pixels, stats, and per drawn mesh its light counts. */
window.frame = ({ engine = "current", scene = {}, options = {}, carX = null }) => {
    const run = setup(engine, scene, options);
    if (carX !== null) MoveCar(run.world, carX);
    run.renderer.Render(run.world.scene, run.world.camera);
    const pixels = read(run.gl);
    const counts = [];
    if (run.renderer.lightAssigner) for (const mesh of run.world.meshes) {
        const a = run.renderer.lightAssigner.Get(mesh);
        if (a) counts.push({ name: mesh.name, points: a.pointCount, spots: a.spotCount, weights: Array.from(a.pointWeights).slice(0, a.pointCount) });
    }
    const result = { pixels: encode(pixels), stats: JSON.parse(JSON.stringify(run.renderer.stats)), counts,
        renderer: run.gl.getParameter(run.gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? run.gl.RENDERER), error: run.gl.getError() };
    release(run);
    return result;
};

/** Mean output luminance (0–255) of each road segment's projected centre patch, for a camera above the road. */
window.roadLight = ({ engine = "current", scene = {}, options = {} }) => {
    const run = setup(engine, scene, options);
    const { world, renderer } = run;
    world.camera.position = [80, 70, 0.01]; world.camera.target = [80, 0, 0]; world.camera.fov = 100;
    renderer.Render(world.scene, world.camera);
    const pixels = read(run.gl);
    const [width, height] = window.size, cam = world.camera;
    const out = [];
    for (let i = 0; i < 16; i++) {
        const w = [ROAD.start + (i + 0.5) * ROAD.segment, 0, 0];
        const v = cam.viewMatrix, p = cam.projectionMatrix;
        const view = [0, 1, 2, 3].map(r => v[r] * w[0] + v[4 + r] * w[1] + v[8 + r] * w[2] + v[12 + r]);
        const clip = [0, 1, 3].map(r => p[r] * view[0] + p[4 + r] * view[1] + p[8 + r] * view[2] + p[12 + r] * view[3]);
        const x = Math.round((clip[0] / clip[2] * 0.5 + 0.5) * width), y = Math.round((clip[1] / clip[2] * 0.5 + 0.5) * height);
        let sum = 0, n = 0;
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
            const q = ((y + dy) * width + x + dx) * 4;
            if (q < 0 || q >= pixels.length) continue;
            sum += 0.2126 * pixels[q] + 0.7152 * pixels[q + 1] + 0.0722 * pixels[q + 2]; n++;
        }
        out.push(n ? sum / n : 0);
    }
    const result = { segments: out, pixels: encode(pixels) };
    release(run);
    return result;
};

/** Camera dolly with the car parked: set changes per frame. */
window.dolly = ({ frames }) => {
    const run = setup("current", {}, HDR);
    const { world, renderer } = run;
    let changes = 0;
    for (let f = 0; f < frames; f++) {
        world.camera.position = [10 + f * 4, 6, 14]; world.camera.target = [22 + f * 4, 0, 0];
        renderer.Render(world.scene, world.camera);
        changes += renderer.stats.lights.changes;
    }
    release(run);
    return { changes };
};

/**
 * The car drives from x0 to x1 in steps of dx. Each frame is drawn three times: with last frame's
 * assignment frozen (sets and weights), with last frame's sets but the current weights
 * (frozen: "sets"), and normally. Normal − "sets" is the pop the set changes add (switching);
 * normal − frozen is everything the assignment changed in one frame (switching + weight drift).
 * Also counts set changes, and quick returns (A → B → A within 10 frames) per mesh.
 */
window.drive = ({ scene = {}, x0, x1, dx, fade = null, savePop = false }) => {
    const run = setup("current", scene, HDR);
    const { world, renderer } = run;
    if (fade !== null) renderer.lightAssigner.fade = fade;
    const history = new Map();
    let worst = { max: 0, p999: 0, x: null, overTotal: 0, overMax: 0 }, drift = { max: 0, p999: 0, x: null }, changes = 0, returns = 0, frames = 0, worstPixels = null;
    const sets = () => {
        for (const mesh of world.meshes) {
            const a = renderer.lightAssigner.Get(mesh);
            if (!a) continue;
            const key = a.points.slice(0, a.pointCount).map(l => world.lamps.indexOf(l)).sort((p, q) => p - q).join(",") + "|" + a.spots.slice(0, a.spotCount).map(l => world.headlights.indexOf(l)).sort().join(",");
            const seen = history.get(mesh) ?? [];
            if (seen.at(-1)?.key !== key) {
                if (seen.length) changes++;
                if (seen.at(-2)?.key === key && frames - seen.at(-2).frame <= 10) returns++;
                seen.push({ key, frame: frames });
                history.set(mesh, seen);
            }
        }
    };
    MoveCar(world, x0);
    renderer.Render(world.scene, world.camera);
    sets();
    for (let x = x0 + dx; x <= x1; x += dx) {
        MoveCar(world, x);
        renderer.lightAssigner.frozen = true;
        renderer.Render(world.scene, world.camera);
        const previous = read(run.gl);
        renderer.lightAssigner.frozen = "sets";
        renderer.Render(world.scene, world.camera);
        const before = read(run.gl);
        renderer.lightAssigner.frozen = false;
        renderer.Render(world.scene, world.camera);
        const after = read(run.gl);
        frames++;
        sets();
        const d = difference(before, after), all = difference(previous, after);
        if (d.max > worst.max) { worst = { ...d, x, overTotal: worst.overTotal, overMax: worst.overMax }; if (savePop) worstPixels = [encode(before), encode(after)]; }
        worst.p999 = Math.max(worst.p999, d.p999);
        worst.overTotal += d.over; worst.overMax = Math.max(worst.overMax, d.over);
        if (all.max > drift.max) drift = { ...all, x, p999: Math.max(drift.p999, all.p999) };
        drift.p999 = Math.max(drift.p999, all.p999);
    }
    release(run);
    return { worst, drift, changes, returns, frames, worstPixels };
};

/** 500 meshes × 64 point lights: the assigner alone, and inside the renderer. */
window.assignCost = ({ frames }) => {
    const E = engines.current;
    const lights = Array.from({ length: 64 }, (_, i) => new E.PointLight({ position: [(i % 8) * 12, 5, Math.floor(i / 8) * 12], range: 14 }));
    const meshes = Array.from({ length: 500 }, (_, i) => ({ x: (i % 25) * 4, z: Math.floor(i / 25) * 4 }));
    const assigner = new E.LightAssigner();
    const samples = [];
    for (let f = 0; f < frames + 5; f++) {
        // A slow wobble so the sets keep being re-evaluated (not cached across frames).
        for (const l of lights) l.position[1] = 5 + Math.sin(f * 0.1);
        assigner.BeginFrame(lights, []);
        const start = performance.now();
        for (const m of meshes) assigner.Assign(m, m.x, 0.5, m.z, 1);
        if (f >= 5) samples.push(performance.now() - start);
    }
    // Inside the renderer: 500 cubes, 64 lamps, a top-down camera that sees all of them.
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 360;
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false });
    const scene = new E.Scene3D();
    scene.Add(new E.AmbientLight({ intensity: 0.05 }));
    for (const l of lights) scene.Add(l);
    const cube = E.PrimitiveMesh.Cube(1), material = new E.StandardMaterial();
    for (const m of meshes) scene.Add(new E.Mesh({ geometry: cube, material, transform: new E.Transform3D({ position: [m.x, 0.5, m.z] }) }));
    const camera = new E.PerspectiveCamera({ position: [48, 140, 40.01], target: [48, 0, 40], fov: 60, far: 400 });
    camera.aspect = 640 / 360;
    const inside = [], render = [];
    for (let f = 0; f < frames + 3; f++) {
        for (const l of lights) l.position[1] = 5 + Math.sin(f * 0.1);
        const start = performance.now();
        renderer.Render(scene, camera);
        if (f >= 3) { inside.push(renderer.stats.lights.ms); render.push(performance.now() - start); }
    }
    const objects = renderer.stats.lights.objects;
    renderer.Dispose(); E.WebGL3DRenderer.ReleaseContext(renderer.gl);
    const stat = list => { list.sort((a, b) => a - b); return { median: list[list.length >> 1], p95: list[Math.floor(list.length * 0.95)] }; };
    return { assigner: stat(samples), renderer: stat(inside), render: stat(render), objects };
};

/** Median / p95 ms of Render + a 1-pixel readback (waits for the GPU) while the car drives. */
window.time = ({ engine = "current", options = {}, frames }) => {
    const run = setup(engine, {}, { ...HDR, ...options });
    const { world, renderer, gl } = run;
    const pixel = new Uint8Array(4);
    const samples = [];
    for (let f = 0; f < frames + 5; f++) {
        MoveCar(world, 20 + f * 0.25);
        const start = performance.now();
        renderer.Render(world.scene, world.camera);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (f >= 5) samples.push(performance.now() - start);
    }
    release(run);
    samples.sort((a, b) => a - b);
    return { median: samples[samples.length >> 1], p95: samples[Math.floor(samples.length * 0.95)] };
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

    console.log(`night-lights-check ${WIDTH}×${HEIGHT}${BASE ? ` (base engine: ${BASE})` : ""}`);
    if (SECTIONS.has(1)) {
        console.log("1. identity within the limits (4 lamps + 2 headlights)");
        for (const [name, options] of [["LDR", {}], ["HDR ACES + bloom + FXAA", HDR]]) {
            const scene = { lamps: 4, headlights: 2 };
            const auto = await call("frame", { scene, options });
            if (name === "LDR") console.log(`  ${auto.renderer} (UNMASKED_RENDERER_WEBGL)`);
            const reference = sha(bytes(auto.pixels));
            const mode = sha(bytes((await call("frame", { scene, options: { ...options, lightSelection: "scene" } })).pixels));
            gate(`${name}: "auto" = "scene"`, mode === reference && !auto.stats.lights, `sha256 ${reference.slice(0, 16)} vs ${mode.slice(0, 16)}; stats.lights ${JSON.stringify(auto.stats.lights)}`);
            if (BASE) {
                const base = sha(bytes((await call("frame", { engine: "base", scene, options })).pixels));
                gate(`${name}: = base engine`, base === reference, `sha256 ${reference.slice(0, 16)} vs ${base.slice(0, 16)}`);
                const sixteen = sha(bytes((await call("frame", { scene: {}, options: { ...options, lightSelection: "scene" } })).pixels));
                const sixteenBase = sha(bytes((await call("frame", { engine: "base", scene: {}, options })).pixels));
                gate(`${name}: 16 lamps, "scene" = base engine`, sixteen === sixteenBase, `sha256 ${sixteen.slice(0, 16)} vs ${sixteenBase.slice(0, 16)}`);
            }
        }
    }
    if (SECTIONS.has(2)) {
        console.log("2. acceptance scene: 2 headlights + 16 lamps (HDR ACES + bloom + FXAA)");
        const auto = await call("frame", { options: HDR });
        await save("night-auto", bytes(auto.pixels));
        await save("night-scene-mode", bytes((await call("frame", { options: { ...HDR, lightSelection: "scene" } })).pixels));
        const histogram = {};
        for (const c of auto.counts) histogram[`${c.points}p+${c.spots}s`] = (histogram[`${c.points}p+${c.spots}s`] ?? 0) + 1;
        console.log(`  stats.lights ${JSON.stringify(auto.stats.lights)}`);
        console.log(`  drawn meshes by lights received: ${JSON.stringify(histogram)}`);
        const faded = auto.counts.filter(c => c.weights.some(w => w < 1)).length;
        console.log(`  meshes with a faded light (weight < 1): ${faded}`);
        gate("each mesh ≤ 4 point + 2 spot, the car gets both headlights", auto.stats.lights.maxPoints <= 4 && auto.stats.lights.maxSpots <= 2 && auto.counts.find(c => c.name === "car")?.spots === 2,
            `max ${auto.stats.lights.maxPoints}p + ${auto.stats.lights.maxSpots}s; car ${JSON.stringify(auto.counts.find(c => c.name === "car"))}`);
        const top = await call("roadLight", { options: HDR });
        const old = await call("roadLight", { options: { ...HDR, lightSelection: "scene" } });
        await save("road-top-auto", bytes(top.pixels));
        await save("road-top-scene-mode", bytes(old.pixels));
        const fmt = list => list.map(v => v.toFixed(0)).join(" ");
        console.log(`  road luminance per 10 m segment (0–255), "auto":  ${fmt(top.segments)}`);
        console.log(`  road luminance per 10 m segment (0–255), "scene": ${fmt(old.segments)}`);
        const lit = top.segments.filter(v => v > 100).length, litOld = old.segments.filter(v => v > 100).length;
        gate("every road segment is lit by its lamps (\"scene\" lit only the first ones)", lit === 16, `${lit}/16 segments > 100 vs ${litOld}/16 with "scene"`);
    }
    if (SECTIONS.has(3)) {
        console.log("3. flicker");
        const dolly = await call("dolly", { frames: 40 });
        gate("camera dolly (40 frames, 4 m each): set changes", dolly.changes === 0, `${dolly.changes}`);
        // The acceptance street is gated. The dense street (stress: ~8 lamps reach the car, always
        // over its 4 slots) is reported: there a light enters a set at weight 0 only in the limit of
        // small steps, so its pop is the weight's change over one frame (it shrinks with the step:
        // 0.025 m steps), against hard switching (fade off) whose pop does not shrink.
        for (const [name, scene, fade, dx, x1] of [["10 m street", {}, null, 0.25, 150], ["dense street (lamps every 4 m)", { spacing: 4 }, null, 0.25, 60],
            ["dense street, 1.5 m/s (0.025 m steps)", { spacing: 4 }, null, 0.025, 30], ["dense street, hard switching (fade off)", { spacing: 4 }, 1e-9, 0.25, 60]]) {
            const run = await call("drive", { scene, x0: 6, x1, dx, fade, savePop: fade !== null });
            const detail = `switching pop max ${run.worst.max.toFixed(4)} (p99.9 ${run.worst.p999.toFixed(4)})${run.worst.x !== null ? ` at x ${run.worst.x.toFixed(2)}` : ""}, pixels > 0.02: ${run.worst.overTotal} in all (≤ ${run.worst.overMax} per frame); `
                + `whole assignment change per frame max ${run.drift.max.toFixed(4)} (p99.9 ${run.drift.p999.toFixed(4)}); ${run.frames} frames, ${run.changes} set changes, ${run.returns} quick A→B→A returns`;
            if (!scene.spacing) gate(`drive 15 m/s, ${name}: pop ≤ ${POP_LIMIT}, no quick returns`, run.worst.max <= POP_LIMIT && run.returns === 0, detail);
            else console.log(`  (stress) ${name}${dx === 0.25 ? ", 15 m/s" : ""}: ${detail}`);
            if (run.worstPixels) { await save("pop-hard-before", bytes(run.worstPixels[0])); await save("pop-hard-after", bytes(run.worstPixels[1])); }
        }
    }
    if (SECTIONS.has(4)) {
        console.log("4. CPU cost of the assignment (500 meshes × 64 point lights)");
        const cost = await call("assignCost", { frames: FRAMES });
        console.log(`  LightAssigner alone: median ${cost.assigner.median.toFixed(3)} ms, p95 ${cost.assigner.p95.toFixed(3)} ms per frame`);
        console.log(`  inside Render (${cost.objects} meshes drawn): stats.lights.ms median ${cost.renderer.median.toFixed(3)}, p95 ${cost.renderer.p95.toFixed(3)}; whole Render median ${cost.render.median.toFixed(2)} ms`);
    }
    if (SECTIONS.has(5)) {
        console.log("5. frame cost, acceptance scene while driving (SwiftShader: software rasterizer)");
        const rows = [["auto", "current", {}], ["scene (first 4 + 2)", "current", { lightSelection: "scene" }]];
        if (BASE) rows.push(["base engine", "base", {}]);
        const results = [];
        for (const [name, engine, options] of rows) {
            const r = await call("time", { engine, options, frames: FRAMES });
            results.push(r);
            console.log(`  ${name.padEnd(22)} median ${r.median.toFixed(2)} ms, p95 ${r.p95.toFixed(2)} ms`);
        }
        const reference = results.at(-1);
        console.log(`  Δ auto vs ${BASE ? "base" : "scene"}: median ${(results[0].median - reference.median).toFixed(2)} ms, p95 ${(results[0].p95 - reference.p95).toFixed(2)} ms`);
    }
    const unexpected = errors.filter(message => !/GPU stall|GL_CLOSE_PATH|Automatic fallback/.test(message));
    if (unexpected.length) { failed = true; console.log(`  page errors:\n    ${unexpected.join("\n    ")}`); }
} finally {
    await browser.close();
    server.close();
}
process.exit(failed ? 1 : 0);
