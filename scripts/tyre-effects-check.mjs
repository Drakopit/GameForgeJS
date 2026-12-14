// Real-browser checks of SC2-11: tyre smoke and sparks bound to the wheels' slip
// (test/support/tyre-scene.mjs: 4 soft smoke emitters, 2 HDR stretched spark emitters colliding
// with the ground, every `rate` bound to its wheel's `slip` by a PropertyBinding).
//
//   node scripts/tyre-effects-check.mjs [--size 1280x720] [--frames 20] [--baseline <engine dir>] [--out dir] [--sections 1,2,3]
//
// 1. Opt-in: the drive scene without the effects (car, ground, the same 9 s scripted drive) and a
//    particle scene without the new fields draw the same pixels with this engine as with
//    `--baseline` (a checkout of the engine before SC2-11, e.g. `git archive origin/master src`; its
//    renderer is given `aa: "fxaa"` explicitly), LDR and HDR + bloom + FXAA (SHA-256 printed).
// 2. Reference frame mid-handbrake slide (HDR ACES, bloom, FXAA): HDR pixels > 1 (only the
//    sparks are brighter than 1 in this scene), how much bloom changes the frame with sparks at
//    `emissive` 8 and at 1, and the smoke's edge: the largest luminance step between vertical
//    neighbours inside the smoke, `soft` 0.6 against `soft` 0 (G17: no hard edge where the puffs
//    cut the ground). PNGs with `--out`.
// 3. Cost: median CPU-observed frame time (Render + a 1-pixel readPixels to wait for the GPU) of
//    that frame with and without the 6 emitters. Headless Chromium uses SwiftShader (a software
//    rasterizer): the milliseconds rank the passes, they are not GPU timings.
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
const SECTIONS = new Set(option("sections", "1,2,3").split(",").map(Number));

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
    console.log("tyre-effects-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as current from "/src/3d/index.js";
import { tyreScene, drive } from "/test/support/tyre-scene.mjs";
const engines = { current };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");
const DT = 1 / 60;

/** The tyre scene driven for \`seconds\` (fake renderer while driving), then its scene and a camera behind the car. */
function driven(E, { effects, seconds, extra = {} }) {
    const level = new E.Level3D();
    level.physics = new E.PhysicsWorld3D();
    level.context = { services: { get: () => null }, assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    const source = tyreScene({ effects, visuals: true });
    for (const node of source.nodes) if (node.components.ParticleEmitter) Object.assign(node.components.ParticleEmitter, extra[node.name.split(" ")[0]] ?? {});
    const built = level.BuildFromScene(source);
    level.renderer = { Render() {}, Dispose() {} };
    for (const entity of level.entities) level.StartEntity(entity);
    const car = built.vehicles.Find("car").vehicle;
    const frames = Math.round(seconds / DT);
    for (let i = 0; i < frames; i++) { drive(car, i * DT); level.OnUpdate(DT); level.OnFixedUpdate(DT); level.OnDrawn(); }
    const m = built.transforms.get("car").GetMatrix();
    const at = [m[12], m[13], m[14]];
    level.scene.backgroundColor = [0.03, 0.035, 0.05, 1];
    level.scene.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.3], intensity: 0.7 }));
    level.scene.Add(new E.AmbientLight({ intensity: 0.25 }));
    const camera = new E.PerspectiveCamera({ position: [at[0] + 6.5, 2.6, at[2] - 7], target: [at[0], 0.6, at[2]], fov: 50, near: 0.1, far: 400 });
    const alive = built.systems.emitters.map(emitter => emitter.count);
    return { scene: level.scene, camera, alive };
}

/** A particle scene without any SC2-11 field (fountain falling on a lit ground). */
function fountain(E) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.5, 0.58, 0.7, 1];
    scene.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.5], intensity: 0.9 }));
    scene.Add(new E.AmbientLight({ intensity: 0.3 }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(40, 40), material: new E.StandardMaterial({ albedoColor: [0.35, 0.33, 0.3, 1], roughness: 1 }) }));
    const emitter = E.Particles3D(scene, { rate: 90, maxParticles: 400, lifetime: [0.5, 1.5], speed: [2, 6], spread: 50, gravity: [0, -9.81, 0], seed: 5, blend: "additive" }, { target: [0, 0.2, 0] });
    emitter.OnStart();
    emitter.Seek(2);
    return { scene, camera: new E.PerspectiveCamera({ position: [0, 2.5, 7], target: [0, 1, 0], fov: 50, near: 0.1, far: 200 }) };
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

window.frame = ({ engine = "current", kind, effects = true, seconds = 0, extra = {}, width, height, options = {}, readHdr = false }) => {
    const E = engines[engine];
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...(engine === "baseline" ? { aa: "fxaa" } : {}), ...options });
    const { scene, camera, alive = null } = kind === "fountain" ? fountain(E) : driven(E, { effects, seconds, extra });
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
    const result = { pixels: encode(pixels), hdr, alive, sceneCopy: renderer.renderTargets.has("sceneCopy"),
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), error: gl.getError() };
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
};

window.time = ({ effects, seconds, width, height, options = {}, frames = 20 }) => {
    const E = engines.current;
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const { scene, camera } = driven(E, { effects, seconds });
    camera.aspect = width / height;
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

/** Pixels where two frames differ by more than 2 levels in a channel (the effects' footprint). */
function footprint(a, b) {
    const mask = new Uint8Array(a.length / 4);
    for (let p = 0; p < mask.length; p++) for (let c = 0; c < 3; c++) if (Math.abs(a[p * 4 + c] - b[p * 4 + c]) > 2) { mask[p] = 1; break; }
    return mask;
}

/**
 * Largest |ΔL| between vertical neighbours both inside the mask, and the 99.9th percentile; pairs
 * across an edge of the scene itself (a step over 4 levels in `scene`, the frame without effects) are left out.
 */
function step(pixels, mask, width, scene) {
    const steps = [];
    for (let p = 0; p + width < mask.length; p++) {
        if (!mask[p] || !mask[p + width] || Math.abs(luma(scene, p + width) - luma(scene, p)) > 4) continue;
        steps.push(Math.abs(luma(pixels, p + width) - luma(pixels, p)));
    }
    steps.sort((x, y) => x - y);
    return { max: steps[steps.length - 1] ?? 0, p999: steps[Math.floor(steps.length * 0.999)] ?? 0, count: steps.length };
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
    const save = async (name, pixels) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, WIDTH, HEIGHT)); } };
    const HDR = { hdr: true, outputTransform: "aces-fit-srgb" };
    const BLOOM = { ...HDR, bloom: { threshold: 1, knee: 0.5, intensity: 0.4, radius: 1, levels: 6 }, aa: "fxaa" };
    const SLIDE = 8.6;

    console.log(`tyre-effects-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. opt-in: scenes without the new options${BASELINE ? ` = the engine at ${BASELINE} (aa "fxaa" explicit there)` : " (no --baseline: hashes only)"}`);
        for (const [name, options] of [["LDR", {}], ["HDR + bloom + FXAA", BLOOM]]) {
            for (const [label, scene] of [["drive without effects (9 s)", { kind: "drive", effects: false, seconds: 9 }], ["fountain", { kind: "fountain" }]]) {
                const now = await frame({ ...scene, options });
                if (name === "LDR" && label === "fountain") console.log(`  ${now.renderer} (UNMASKED_RENDERER_WEBGL)`);
                const mine = sha(bytes(now.pixels));
                if (BASELINE) {
                    const before = sha(bytes((await frame({ engine: "baseline", ...scene, options })).pixels));
                    gate(`${name}, ${label}`, mine === before, `sha256 ${mine.slice(0, 16)} vs ${before.slice(0, 16)}`);
                } else console.log(`  ${name}, ${label}: sha256 ${mine.slice(0, 16)}`);
            }
        }
    }

    if (SECTIONS.has(2)) {
        console.log(`2. reference frame at ${SLIDE} s (handbrake slide), HDR ACES + bloom (threshold 1) + FXAA`);
        const plain = await frame({ kind: "drive", effects: false, seconds: SLIDE, options: HDR });
        const lit = await frame({ kind: "drive", seconds: SLIDE, options: HDR, readHdr: true });
        const bloomed = await frame({ kind: "drive", seconds: SLIDE, options: BLOOM });
        const dim = await frame({ kind: "drive", seconds: SLIDE, options: HDR, extra: { Sparks: { emissive: 1 } } });
        const dimBloomed = await frame({ kind: "drive", seconds: SLIDE, options: BLOOM, extra: { Sparks: { emissive: 1 } } });
        console.log(`    alive per emitter (smoke fl, fr, rl, sparks rl, smoke rr, sparks rr): ${lit.alive.join(", ")}`);
        const values = floats(lit.hdr);
        let above = 0, max = 0;
        for (let p = 0; p < WIDTH * HEIGHT; p++) { const m = Math.max(values[p * 4], values[p * 4 + 1], values[p * 4 + 2]); max = Math.max(max, m); if (m > 1) above++; }
        const bloomGain = compare(bytes(bloomed.pixels), bytes(lit.pixels)), dimGain = compare(bytes(dimBloomed.pixels), bytes(dim.pixels));
        console.log(`    HDR scene target: ${above} pixels > 1 (max ${max.toFixed(2)}); bloom changes the frame by mean ${bloomGain.meanRgb.toFixed(3)} (${bloomGain.above3Percent.toFixed(2)}% of pixels > 3 levels); with sparks at emissive 1: ${dimGain.meanRgb.toFixed(3)} (${dimGain.above3Percent.toFixed(2)}%)`);
        gate("sparks above 1.0 feed the bloom", above > 50 && bloomGain.meanRgb > dimGain.meanRgb * 2, `${above} HDR pixels > 1; bloom change ${dimGain.meanRgb.toFixed(3)} → ${bloomGain.meanRgb.toFixed(3)}`);
        // Smoke edge: the smoke only (sparks drawn at size 0), soft 0.6 against soft 0, where the
        // two differ (the puffs' cuts with the ground and the car) and 3 px around, off the scene's own edges.
        const noSparks = { sizeOverLife: [[0, 0], [1, 0]] };
        const softFrame = await frame({ kind: "drive", seconds: SLIDE, options: HDR, extra: { Sparks: noSparks } });
        const hardFrame = await frame({ kind: "drive", seconds: SLIDE, options: HDR, extra: { Sparks: noSparks, Smoke: { soft: 0 } } });
        const cut = footprint(bytes(softFrame.pixels), bytes(hardFrame.pixels)), mask = new Uint8Array(cut.length);
        for (let p = 0; p < cut.length; p++) if (cut[p]) for (let dy = -3; dy <= 3; dy++) { const q = p + dy * WIDTH; if (q >= 0 && q < cut.length) mask[q] = 1; }
        const scene = bytes(plain.pixels);
        const soft = step(bytes(softFrame.pixels), mask, WIDTH, scene), hard = step(bytes(hardFrame.pixels), mask, WIDTH, scene);
        console.log(`    where soft changes the smoke (${soft.count} vertical px pairs): max |ΔL| (0–255) between vertical neighbours soft 0 ${hard.max.toFixed(2)} (99.9th pct ${hard.p999.toFixed(2)}), soft 0.6 ${soft.max.toFixed(2)} (99.9th pct ${soft.p999.toFixed(2)}); scene copy ${softFrame.sceneCopy}`);
        gate("smoke without a hard edge (soft 0.6 vs 0)", soft.p999 < hard.p999 / 2 && softFrame.sceneCopy, `99.9th pct step ${hard.p999.toFixed(2)} → ${soft.p999.toFixed(2)}`);
        await save("tyres-slide-hdr-bloom", bytes(bloomed.pixels));
        await save("tyres-slide-hdr", bytes(lit.pixels));
        await save("tyres-slide-sparks-e1-bloom", bytes(dimBloomed.pixels));
        await save("tyres-slide-smoke-soft", bytes(softFrame.pixels));
        await save("tyres-slide-smoke-hard", bytes(hardFrame.pixels));
        await save("tyres-slide-no-effects", bytes(plain.pixels));
        for (const [name, f] of [["plain", plain], ["lit", lit], ["bloomed", bloomed]]) if (f.error) gate(`${name} GL error`, false, f.error);
    }

    if (SECTIONS.has(3)) {
        console.log(`3. cost per frame at ${SLIDE} s, median of ${FRAMES} (SwiftShader, software: relative only)`);
        for (const [name, options] of [["LDR", {}], ["HDR + bloom + FXAA", BLOOM]]) {
            const time = effects => page.evaluate(o => window.time(o), { effects, seconds: SLIDE, width: WIDTH, height: HEIGHT, frames: FRAMES, options });
            const without = await time(false), withEffects = await time(true);
            console.log(`  ${name}: without effects ${without.median.toFixed(2)} ms (p90 ${without.p90.toFixed(2)}); 4 smoke + 2 sparks ${withEffects.median.toFixed(2)} ms (p90 ${withEffects.p90.toFixed(2)}); Δ ${(withEffects.median - without.median).toFixed(2)} ms`);
        }
    }

    if (errors.length) { failed = true; console.log("page errors:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "tyre-effects-check: FAIL" : "tyre-effects-check: PASS");
process.exit(failed ? 1 : 0);
