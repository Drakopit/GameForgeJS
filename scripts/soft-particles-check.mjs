// Real-browser checks of G17 (SC1-26): soft particles, HDR emission and stretched quads
// (`soft`, `emissive`, `renderMode: "stretched"` on ParticleEmitter / ParticleRenderer3D).
//
//   node scripts/soft-particles-check.mjs [--size 1280x720] [--frames 20] [--baseline <engine dir>] [--out dir] [--sections 1,2,3,4,5]
//
// 1. Defaults = identical: emitters without the new fields, and with them at their defaults, draw
//    byte-identical frames (LDR, HDR, HDR + bloom + FXAA). With `--baseline` (a checkout of the
//    engine before G17, e.g. `git archive origin/master src`) the same scenes drawn by that engine
//    must match too (SHA-256 of the pixels printed).
// 2. Edge step: a camera-facing quad standing in the ground, hard (`soft: 0`) and soft. The largest
//    luminance step between vertically adjacent pixels (0–255, Rec. 709 of the output) inside the
//    quad, across the line where it meets the ground; the ground alone is the floor.
// 3. Stretched: one particle moving sideways is `size + speed × stretch` long and `size` wide on screen.
// 4. HDR emission + bloom reference frame: additive stretched sparks with `emissive` 1 and 6, HDR
//    (ACES) with bloom: pixels > 1 in the HDR scene target, how much bloom changed the frame; the
//    LDR frame of the same sparks (emissive clamps at 1 per channel, nothing blooms without bloom).
// 5. Cost: median CPU-observed frame time (Render + a 1-pixel readPixels to wait for the GPU) of a
//    smoke scene with soft off and on, LDR and HDR, and whether the frame made the G16 scene copy.
//    Headless Chromium uses SwiftShader (a software rasterizer): the milliseconds rank the passes,
//    they are not GPU timings.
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
const BASELINE = option("baseline", null) ? resolve(option("baseline")) : null;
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
    console.log("soft-particles-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as G17 from "/src/3d/index.js";
const engines = { current: G17 };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");

const T = (E, position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
const constant = (value) => [[0, value], [1, value]];

/**
 * Scenes. "fountain": lit ground and stones with three emitters (additive soft fountain, alpha
 * circles, ground-aligned squares) for the identity frames. "edge": one square quad standing in the
 * ground. "streak": one particle moving sideways. "sparks": additive stretched sparks over a dark
 * arena. "smoke": four alpha smoke columns over the ground (the cost scene).
 * extra: ParticleEmitter fields added to every emitter.
 */
function build(E, kind, extra = {}) {
    const scene = new E.Scene3D();
    const emitters = [];
    const emit = (settings, at, time) => {
        const emitter = E.Particles3D(scene, { seed: 7 + emitters.length, ...settings, ...extra }, { target: at });
        emitter.OnStart();
        emitter.Seek(time);
        emitters.push(emitter);
    };
    const ground = (color, size = 100) => scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(size, size), material: new E.StandardMaterial({ albedoColor: color, roughness: 1 }), transform: T(E, [0, 0, 0]) }));
    if (kind === "edge" || kind === "streak") {
        scene.backgroundColor = [0.55, 0.62, 0.72, 1];
        scene.Add(new E.DirectionalLight({ direction: [-0.3, -1, -0.4], intensity: 0.8 }));
        scene.Add(new E.AmbientLight({ intensity: 0.35 }));
        if (kind === "edge") {
            ground([0.32, 0.3, 0.27, 1]);
            if (!extra.none) emit({ rate: 0, burst: 1, maxParticles: 1, lifetime: [100, 100], speed: [0, 0], gravity: [0, 0, 0], sprite: "square", blend: "alpha",
                colorOverLife: constant([0.95, 0.55, 0.2, 0.7]), sizeOverLife: constant(2.4) }, [0, 0, 0], 0.5);
            return { scene, emitters, camera: new E.PerspectiveCamera({ position: [0, 3, 6], target: [0, 0.3, 0], fov: 45, near: 0.1, far: 200 }) };
        }
        emit({ rate: 0, burst: 1, maxParticles: 1, lifetime: [100, 100], speed: [4, 4], spread: 0, direction: [1, 0, 0], gravity: [0, 0, 0], sprite: "square", blend: "alpha",
            colorOverLife: constant([1, 0.9, 0.3, 1]), sizeOverLife: constant(0.2) }, [-0.4, 1, 0], 0);
        return { scene, emitters, camera: new E.PerspectiveCamera({ position: [0, 1, 6], target: [0, 1, 0], fov: 45, near: 0.1, far: 200 }) };
    }
    if (kind === "sparks") {
        scene.backgroundColor = [0.01, 0.012, 0.02, 1];
        scene.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.5], intensity: 0.4 }));
        scene.Add(new E.AmbientLight({ intensity: 0.1 }));
        ground([0.16, 0.15, 0.17, 1], 30);
        emit({ rate: 160, maxParticles: 300, lifetime: [0.4, 0.9], speed: [3, 6], shape: "cone", shapeSize: [0.1, 0.1, 0.1], spread: 40, gravity: [0, -9, 0], blend: "additive",
            sprite: "soft", colorOverLife: [[0, [1, 0.75, 0.35, 1]], [1, [1, 0.3, 0.05, 0]]], sizeOverLife: [[0, 0.09], [1, 0.03]] }, [0, 0.05, 0], 1.2);
        return { scene, emitters, camera: new E.PerspectiveCamera({ position: [-1.6, 1.6, 4.2], target: [0, 1, 0], fov: 50, near: 0.1, far: 100 }) };
    }
    scene.backgroundColor = [0.6, 0.68, 0.78, 1];
    scene.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.5], intensity: 0.9, castShadow: true, shadowDistance: 20 }));
    scene.Add(new E.AmbientLight({ intensity: 0.25 }));
    ground([0.35, 0.33, 0.28, 1]);
    for (let i = 0; i < 5; i++) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ albedoColor: [0.45, 0.43, 0.42, 1] }),
        transform: T(E, [Math.cos(i * 1.3) * 3, 0.5, Math.sin(i * 1.3) * 3 - 1], [0.8, 1 + (i % 3) * 0.6, 0.8], [0, i * 0.6, 0]) }));
    if (kind === "smoke") {
        // copyProbe: a tiny transparent mesh that reads uSceneDepth, so the frame makes the G16 copy
        // without soft particles (the copy's own cost).
        if (extra.copyProbe) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(0.01, 0.01), transform: T(E, [0, 0.5, 2]), material: new E.ShaderMaterial({ shader: {
            format: "gameforge.shader", version: 1, name: "probe", domain: "unlit", properties: [], render: { transparent: true, depthWrite: false },
            glsl: { fragment: "#version 300 es\\nprecision highp float;\\nuniform sampler2D uSceneDepth;\\nout vec4 outColor;\\nvoid main() { outColor = vec4(texture(uSceneDepth, vec2(0.5)).r, 0.0, 0.0, 0.0); }" } } }) }));
        for (let i = 0; i < 4; i++) emit({ rate: 50, maxParticles: 200, lifetime: [2.5, 4], speed: [0.3, 0.7], shape: "sphere", shapeSize: [0.4, 0.4, 0.4], spread: 20, gravity: [0, 0.15, 0],
            blend: "alpha", sprite: "soft", colorOverLife: [[0, [0.5, 0.48, 0.45, 0.5]], [1, [0.7, 0.7, 0.7, 0]]], sizeOverLife: [[0, 0.6], [1, 1.6]] }, [(i - 1.5) * 1.6, 0.1, 0], 4);
        return { scene, emitters, camera: new E.PerspectiveCamera({ position: [0, 2.2, 7], target: [0, 1, 0], fov: 50, near: 0.1, far: 200 }) };
    }
    emit({ rate: 60, maxParticles: 200, speed: [2, 3.5], spread: 25, gravity: [0, -3, 0], blend: "additive" }, [-1.2, 0.2, 0.5], 1.5);
    emit({ rate: 25, maxParticles: 100, lifetime: [1.5, 2.5], speed: [0.4, 1], shape: "box", shapeSize: [1.5, 0.2, 1.5], blend: "alpha", sprite: "circle",
        colorOverLife: [[0, [0.3, 0.6, 1, 0.8]], [1, [0.8, 0.9, 1, 0]]], sizeOverLife: [[0, 0.3], [1, 0.1]], rotation: [0, 90], spin: [-30, 30] }, [1.2, 0.5, 0], 2);
    emit({ rate: 4, maxParticles: 10, lifetime: [1.2, 1.2], speed: [0, 0], gravity: [0, 0, 0], align: "ground", blend: "additive", sprite: "square",
        colorOverLife: [[0, [1, 0.5, 0.2, 0.6]], [1, [1, 0.2, 0.1, 0]]], sizeOverLife: [[0, 0.4], [1, 1.4]] }, [0, 0.03, 1.5], 1);
    return { scene, emitters, camera: new E.PerspectiveCamera({ position: [0.5, 2.4, 6.5], target: [0, 0.8, 0], fov: 50, near: 0.1, far: 200 }) };
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

/** Canvas pixel (bottom-up) of a view-space point. */
function project(camera, view, width, height) {
    const p = camera.projectionMatrix, x = view[0], y = view[1], z = view[2];
    const cx = p[0] * x + p[4] * y + p[8] * z + p[12], cy = p[1] * x + p[5] * y + p[9] * z + p[13], cw = p[3] * x + p[7] * y + p[11] * z + p[15];
    return [(cx / cw * 0.5 + 0.5) * width, (cy / cw * 0.5 + 0.5) * height];
}
const toView = (camera, w) => { const v = camera.viewMatrix; return [0, 1, 2].map(r => v[r] * w[0] + v[4 + r] * w[1] + v[8 + r] * w[2] + v[12 + r]); };

/** Renders one frame; the canvas pixels (base64, bottom-up rows), the HDR target with readHdr, and the edge window for "edge". */
window.frame = ({ engine = "current", kind, extra = {}, width, height, options = {}, readHdr = false }) => {
    const E = engines[engine];
    if (!E) throw new Error("no " + engine + " engine");
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    // #113: FXAA is the default; a baseline engine from before it (canvas MSAA by default) is given it explicitly.
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...(engine === "baseline" ? { aa: "fxaa" } : {}), ...options });
    const { scene, camera } = build(E, kind, extra);
    camera.aspect = width / height;
    renderer.Render(scene, camera);
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let hdr = null;
    if (readHdr && renderer.sceneHdrTarget) {
        const floats = new Float32Array(width * height * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, renderer.sceneHdrTarget.framebuffer);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, floats);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        hdr = encode(new Uint8Array(floats.buffer));
    }
    let edge = null;
    if (kind === "edge") {
        // The quad (half size 1.2) faces the camera around the origin; it meets the ground on the
        // horizontal line through the origin's projection.
        const centre = toView(camera, [0, 0, 0]);
        const [cx, line] = project(camera, centre, width, height);
        const [right] = project(camera, [centre[0] + 1.2, centre[1], centre[2]], width, height);
        const [, top] = project(camera, [centre[0], centre[1] + 1.2, centre[2]], width, height);
        const half = (right - cx) * 0.8;
        edge = { x0: Math.ceil(cx - half), x1: Math.floor(cx + half), y0: Math.max(1, Math.floor(line) - 20), y1: Math.floor(top) - 6, line };
    }
    const result = { pixels: encode(pixels), hdr, window: edge, hdrActive: renderer.hdrActive, sceneCopy: renderer.renderTargets.has("sceneCopy"), stats: { ...renderer.stats },
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), error: gl.getError() };
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
};

/** Median ms of a frame (Render + a 1-pixel readback that waits for the GPU) after a warm-up. */
window.time = ({ kind, extra = {}, width, height, options = {}, frames = 20 }) => {
    const E = engines.current;
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const { scene, camera } = build(E, kind, extra);
    camera.aspect = width / height;
    const gl = renderer.gl, pixel = new Uint8Array(4);
    const once = () => { renderer.Render(scene, camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); };
    for (let i = 0; i < 3; i++) once();
    const samples = [];
    for (let i = 0; i < frames; i++) { const start = performance.now(); once(); samples.push(performance.now() - start); }
    const sceneCopy = renderer.renderTargets.has("sceneCopy");
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    samples.sort((a, b) => a - b);
    return { median: samples[samples.length >> 1], p90: samples[Math.floor(samples.length * 0.9)], sceneCopy };
};
window.engines = Object.keys(engines);
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json" };
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
    const [base, rest] = path.startsWith("/baseline/") ? [BASELINE, path.slice("/baseline".length)] : [ROOT, path];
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
const floats = base64 => { const b = Buffer.from(base64, "base64"); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
const sha = data => createHash("sha256").update(data).digest("hex");
const luma = (pixels, p) => 0.2126 * pixels[p * 4] + 0.7152 * pixels[p * 4 + 1] + 0.0722 * pixels[p * 4 + 2];

/** Largest |L(x, y+1) − L(x, y)| inside the window (and where it is), and the largest step of one channel. */
function verticalStep(pixels, width, w) {
    let max = 0, at = null, channel = 0;
    for (let y = w.y0; y < w.y1; y++) for (let x = w.x0; x <= w.x1; x++) {
        const a = y * width + x, b = a + width;
        const step = Math.abs(luma(pixels, b) - luma(pixels, a));
        if (step > max) { max = step; at = [x, y]; }
        for (let c = 0; c < 3; c++) channel = Math.max(channel, Math.abs(pixels[b * 4 + c] - pixels[a * 4 + c]));
    }
    return { max, at, channel };
}
/** Bounding box of the pixels that differ from the corner pixel by more than 24 levels. */
function box(pixels, width, height) {
    const ref = [pixels[0], pixels[1], pixels[2]];
    let x0 = width, x1 = -1, y0 = height, y1 = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4;
        if (Math.abs(pixels[p] - ref[0]) + Math.abs(pixels[p + 1] - ref[1]) + Math.abs(pixels[p + 2] - ref[2]) > 24) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    return { width: x1 - x0 + 1, height: y1 - y0 + 1 };
}
/** Mean absolute RGB difference (0–255) and share of pixels off by more than 3 levels. */
function compare(a, b) {
    let sum = 0, above = 0;
    for (let p = 0; p < a.length / 4; p++) {
        let pixel = 0;
        for (let c = 0; c < 3; c++) { const d = Math.abs(a[p * 4 + c] - b[p * 4 + c]); sum += d; pixel = Math.max(pixel, d); }
        if (pixel > 3) above++;
    }
    return { meanRgb: sum / (a.length / 4 * 3), above3Percent: above / (a.length / 4) * 100 };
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
    await page.goto(`http://127.0.0.1:${server.address().port}/${BASELINE ? "?baseline" : ""}`);
    await page.waitForFunction(() => window.ready === true);
    const engines = await page.evaluate(() => window.engines);
    if (BASELINE && !engines.includes("baseline")) throw new Error(`--baseline ${BASELINE}: src/3d/index.js did not load`);
    const frame = options => page.evaluate(o => window.frame(o), { width: WIDTH, height: HEIGHT, ...options });
    const save = async (name, pixels, width = WIDTH, height = HEIGHT) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, width, height)); } };

    console.log(`soft-particles-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. defaults = identical frames${BASELINE ? ` (and = the engine at ${BASELINE})` : ""}`);
        const defaults = { renderMode: "billboard", stretch: 0.1, soft: 0, emissive: 1 };
        for (const [name, options] of [["LDR", {}], ["HDR ACES", { hdr: true, outputTransform: "aces-fit-srgb" }], ["HDR + bloom + FXAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }]]) {
            const plain = await frame({ kind: "fountain", options });
            if (!name.includes("HDR")) console.log(`  ${plain.renderer} (UNMASKED_RENDERER_WEBGL)`);
            const reference = sha(bytes(plain.pixels));
            const explicit = sha(bytes((await frame({ kind: "fountain", options, extra: defaults })).pixels));
            gate(`${name}: fields at their defaults`, explicit === reference && !plain.sceneCopy, `sha256 ${reference.slice(0, 16)} vs ${explicit.slice(0, 16)}; scene copy ${plain.sceneCopy}`);
            if (BASELINE) {
                const before = sha(bytes((await frame({ engine: "baseline", kind: "fountain", options })).pixels));
                gate(`${name}: = baseline engine`, before === reference, `sha256 ${reference.slice(0, 16)} vs ${before.slice(0, 16)}`);
            }
            await save(`fountain-${name.replace(/\W+/g, "-").toLowerCase()}`, bytes(plain.pixels));
        }
    }

    if (SECTIONS.has(2)) {
        console.log("2. edge step where a quad meets the ground (max |ΔL| between vertical neighbours, 0–255)");
        const floor = await frame({ kind: "edge", extra: { none: true } });
        const hard = await frame({ kind: "edge" });
        const w = hard.window;
        const groundStep = verticalStep(bytes(floor.pixels), WIDTH, w).max;
        const hardStep = verticalStep(bytes(hard.pixels), WIDTH, w);
        console.log(`    window x ${w.x0}..${w.x1}, y ${w.y0}..${w.y1} (bottom-up; the quad meets the ground at y ≈ ${w.line.toFixed(1)})`);
        console.log(`    ground alone: ${groundStep.toFixed(2)}; hard (soft 0): ${hardStep.max.toFixed(2)} at y ${hardStep.at?.[1]} (one channel ${hardStep.channel}); scene copy ${hard.sceneCopy}`);
        await save("edge-hard", bytes(hard.pixels));
        const results = {};
        for (const soft of [0.5, 1, 2, 4]) {
            const softFrame = await frame({ kind: "edge", extra: { soft } });
            const step = verticalStep(bytes(softFrame.pixels), WIDTH, w);
            results[soft] = step;
            console.log(`    soft ${soft}: ${step.max.toFixed(2)} at y ${step.at?.[1]} (one channel ${step.channel}); scene copy ${softFrame.sceneCopy}`);
            await save(`edge-soft-${soft}`, bytes(softFrame.pixels));
            const hdrFrame = soft === 1 ? await frame({ kind: "edge", extra: { soft }, options: { hdr: true, outputTransform: "aces-fit-srgb", aa: "msaa" } }) : null;
            if (hdrFrame) { const h = verticalStep(bytes(hdrFrame.pixels), WIDTH, w); console.log(`    soft ${soft}, HDR ACES + msaa: ${h.max.toFixed(2)} (one channel ${h.channel}); scene copy ${hdrFrame.sceneCopy}`); }
        }
        gate("hard edge is a step", hardStep.max > 20, `${hardStep.max.toFixed(2)} levels`);
        gate("soft 4: no hard edge (≤ 1 level/px of luminance and of every channel)", results[4].max <= groundStep + 1 && results[4].channel <= 1, `${results[4].max.toFixed(2)} (one channel ${results[4].channel}) vs ground ${groundStep.toFixed(2)}`);
        gate("soft 0.5, 1, 2: the step falls as the fade widens", results[0.5].max < hardStep.max / 4 && results[1].max < results[0.5].max && results[2].max < results[1].max,
            `${[0.5, 1, 2].map(soft => results[soft].max.toFixed(2)).join(", ")}`);
    }

    if (SECTIONS.has(3)) {
        console.log("3. stretched: one particle, size 0.2, 4 units/s sideways, stretch 0.25 (expected 1.2 × 0.2)");
        const billboard = box(bytes((await frame({ kind: "streak" })).pixels), WIDTH, HEIGHT);
        const streak = await frame({ kind: "streak", extra: { renderMode: "stretched", stretch: 0.25 } });
        const stretched = box(bytes(streak.pixels), WIDTH, HEIGHT);
        const ratio = stretched.width / stretched.height;
        console.log(`    billboard ${billboard.width}×${billboard.height} px; stretched ${stretched.width}×${stretched.height} px (ratio ${ratio.toFixed(2)})`);
        gate("length / width = (0.2 + 4 × 0.25) / 0.2 = 6 (±10%)", Math.abs(ratio - 6) <= 0.6 && Math.abs(stretched.height - billboard.height) <= 2, `ratio ${ratio.toFixed(2)}`);
        await save("streak", bytes(streak.pixels));
    }

    if (SECTIONS.has(4)) {
        console.log("4. HDR emission + bloom (additive stretched sparks, ACES sRGB, bloom threshold 1, intensity 0.4)");
        const hdr = { hdr: true, outputTransform: "aces-fit-srgb" };
        const bloom = { threshold: 1, knee: 0.5, intensity: 0.4, radius: 1, levels: 6 };
        const sparks = { renderMode: "stretched", stretch: 0.04 }, results4 = {};
        for (const emissive of [1, 6]) {
            const off = await frame({ kind: "sparks", extra: { ...sparks, emissive }, options: hdr, readHdr: true });
            const on = await frame({ kind: "sparks", extra: { ...sparks, emissive }, options: { ...hdr, bloom } });
            const values = floats(off.hdr);
            let above = 0, max = 0;
            for (let p = 0; p < WIDTH * HEIGHT; p++) { const m = Math.max(values[p * 4], values[p * 4 + 1], values[p * 4 + 2]); max = Math.max(max, m); if (m > 1) above++; }
            const change = compare(bytes(on.pixels), bytes(off.pixels));
            console.log(`    emissive ${emissive}: HDR pixels > 1: ${above}, max ${max.toFixed(2)}; bloom changed the frame by mean ${change.meanRgb.toFixed(3)}, ${change.above3Percent.toFixed(2)}% of pixels > 3 levels`);
            results4[emissive] = { above, max, change };
            await save(`sparks-hdr-e${emissive}-bloom`, bytes(on.pixels));
            await save(`sparks-hdr-e${emissive}`, bytes(off.pixels));
            if (emissive === 6) {
                const ldr = bytes((await frame({ kind: "sparks", extra: { ...sparks, emissive } })).pixels);
                let clamped = 0;
                for (let p = 0; p < WIDTH * HEIGHT; p++) if (ldr[p * 4] === 255) clamped++;
                console.log(`    emissive 6, LDR: ${clamped} pixels with red at 255 (clamped; no bloom without bloom)`);
                await save("sparks-ldr-e6", ldr);
            }
        }
        gate("emissive 6 puts sparks above 1 and bloom picks them up", results4[6].above > results4[1].above * 2 && results4[6].change.meanRgb > results4[1].change.meanRgb * 2,
            `pixels > 1: ${results4[1].above} → ${results4[6].above}; bloom mean change ${results4[1].change.meanRgb.toFixed(3)} → ${results4[6].change.meanRgb.toFixed(3)}`);
    }

    if (SECTIONS.has(5)) {
        console.log(`5. cost per frame, smoke scene (4 × 200 alpha particles), median of ${FRAMES} (SwiftShader, software: relative only)`);
        for (const [name, options] of [["LDR", {}], ["HDR ACES", { hdr: true, outputTransform: "aces-fit-srgb" }]]) {
            const time = extra => page.evaluate(o => window.time(o), { kind: "smoke", width: WIDTH, height: HEIGHT, frames: FRAMES, options, extra });
            const base = await time({});
            const copy = await time({ copyProbe: true });
            const soft = await time({ soft: 0.5 });
            console.log(`  ${name}: soft off ${base.median.toFixed(2)} ms (p90 ${base.p90.toFixed(2)}, copy ${base.sceneCopy}); soft 0.5 ${soft.median.toFixed(2)} ms (p90 ${soft.p90.toFixed(2)}, copy ${soft.sceneCopy}); Δ ${(soft.median - base.median).toFixed(2)} ms`);
            console.log(`    of which the scene copy alone (soft off + a 1-px mesh reading uSceneDepth): ${copy.median.toFixed(2)} ms, Δ ${(copy.median - base.median).toFixed(2)} ms (copy ${copy.sceneCopy})`);
        }
    }

    if (errors.length) { failed = true; console.log("page errors:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "soft-particles-check: FAIL" : "soft-particles-check: PASS");
process.exit(failed ? 1 : 0);
