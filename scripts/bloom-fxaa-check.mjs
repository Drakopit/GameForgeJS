// Real-browser checks of H5 bloom and H6 anti-aliasing (`bloom`, `aa` on WebGL3DRenderer).
//
//   node scripts/bloom-fxaa-check.mjs [--size 1280x720] [--frames 20] [--ssaa 3] [--out dir] [--sections 1,2,3,4,5]
//
// 1. Off = identical: a frame without the options (FXAA, the default since #113), with
//    `bloom: false`, `bloom: { enabled: false }` and with `aa: "fxaa"` must be byte-identical, and
//    `aa: "msaa"` on an antialiased canvas without post / HDR byte-identical to `aa: null` (the
//    pre-H6 canvas multisampling) (SHA-256 of the pixels printed).
// 2. Bloom parity: a scene with emissive motes (HDR container mode, and LDR with a threshold
//    below 1) against a CPU reference of the same chain (Post/Bloom.js) computed from the
//    bloom-off frame: ≤ 0.01 mean absolute RGB (0–255) and ≤ 0.01% of pixels off by > 3 levels.
// 3. AA with `post` / HDR (the H6 fix): with `aa: "msaa"`, a post frame and an HDR frame match
//    the antialiased canvas frame (`aa: null`) within the same parity; with `aa: null` (pre-H6) they do not.
// 4. FXAA edge quality: `aa: "none"`, `"fxaa"` and `"msaa"` against an N×N supersampled
//    reference (box filter of a frame drawn at N times the size): mean error and share of pixels
//    off by > 3 levels on edge pixels (3×3 neighbourhood range of the reference ≥ 16 levels).
// 5. Cost: median CPU-observed frame time (Render + a 1-pixel readPixels to wait for the GPU) with
//    bloom and FXAA on and off. Headless Chromium uses SwiftShader (a software rasterizer): the
//    milliseconds rank the passes, they are not GPU timings.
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
const SSAA = Number(option("ssaa", 3));
const OUT = option("out", null);
const SECTIONS = new Set(option("sections", "1,2,3,4,5").split(",").map(Number));
const TOLERANCE = { meanRgb: 0.01, above3Percent: 0.01, threshold: 3 };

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
    console.log("bloom-fxaa-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as E from "/src/3d/index.js";
const POST = { format: E.ShaderAsset.FORMAT, version: E.ShaderAsset.VERSION, domain: "post",
    glsl: { fragment: "#version 300 es\\nprecision highp float;\\nin vec2 vUv;\\nuniform sampler2D uSceneColor;\\nout vec4 outColor;\\nvoid main() { outColor = texture(uSceneColor, vUv); }" } };

/** "motes": dark arena, lit stones and 21 emissive motes (HDR > 1). "edges": high-contrast silhouettes for AA. */
function build(kind) {
    const scene = new E.Scene3D();
    const T = (position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
    if (kind === "motes") {
        scene.backgroundColor = [0.01, 0.012, 0.02, 1];
        scene.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.5], intensity: 0.6, castShadow: true, shadowDistance: 20 }));
        scene.Add(new E.AmbientLight({ intensity: 0.12 }));
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(30, 30), material: new E.StandardMaterial({ albedoColor: [0.18, 0.17, 0.2, 1], roughness: 0.9 }), transform: T([0, -0.5, 0]) }));
        for (let i = 0; i < 6; i++) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ albedoColor: [0.35, 0.33, 0.38, 1] }),
            transform: T([Math.cos(i) * 3.2, 0.3, Math.sin(i) * 3.2 - 1], [0.7, 1.6 + (i % 3) * 0.5, 0.7], [0, i * 0.7, 0]) }));
        const ember = new E.StandardMaterial({ albedoColor: [0.1, 0.05, 0.02, 1], emissiveColor: [1, 0.35, 0.08], emissiveIntensity: 6 });
        const blue = new E.StandardMaterial({ albedoColor: [0.02, 0.05, 0.1, 1], emissiveColor: [0.2, 0.55, 1], emissiveIntensity: 5 });
        const sphere = E.PrimitiveMesh.Sphere(1);
        for (let i = 0; i < 21; i++) {
            const a = i * 2.399963, orbit = 0.7 + (i * 0.37) % 2.65, lift = (i * 0.417) % 1;
            scene.Add(new E.Mesh({ geometry: sphere, material: i % 4 === 0 ? ember : blue, castShadow: false, transform: T([Math.cos(a) * orbit, 0.11 + lift * 1.55, Math.sin(a) * orbit], [0.07, 0.07, 0.07]) }));
        }
        return { scene, camera: new E.PerspectiveCamera({ position: [-2.1, 2.0, 4.6], target: [0, 0.9, 0], fov: 50, near: 0.1, far: 100 }) };
    }
    scene.backgroundColor = [0.92, 0.94, 0.97, 1];
    // Lit values stay ≤ 1, so an HDR frame and an LDR frame resolve their samples alike.
    scene.Add(new E.DirectionalLight({ direction: [-0.5, -1, -0.3], intensity: 0.9 }));
    scene.Add(new E.AmbientLight({ intensity: 0.2 }));
    const dark = new E.StandardMaterial({ albedoColor: [0.06, 0.06, 0.08, 1], roughness: 1 }), red = new E.StandardMaterial({ albedoColor: [0.85, 0.1, 0.08, 1], roughness: 1 });
    for (let i = 0; i < 9; i++) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: i % 2 ? red : dark,
        transform: T([(i - 4) * 1.15, 0, (i % 3) - 1], [0.12 + (i % 3) * 0.2, 2.4, 0.12 + (i % 3) * 0.2], [0.05 * i, 0.31 * i, 0.12 * (i % 4)]) }));
    for (let i = 0; i < 5; i++) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.5), material: i % 2 ? dark : red, transform: T([(i - 2) * 1.6, -0.9, 1.8]) }));
    return { scene, camera: new E.PerspectiveCamera({ position: [0.6, 1.4, 7.5], target: [0, 0.1, 0], fov: 45, near: 0.1, far: 100 }) };
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

/** Renders one frame; returns the canvas pixels (base64, bottom-up rows) and, with readHdr, the RGBA32F of the HDR scene target. */
window.frame = ({ kind, width, height, options = {}, post = false, contextAntialias = true, readHdr = false }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: contextAntialias, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    if (post) renderer.SetPostProcess(new E.ShaderMaterial({ shader: POST }));
    const { scene, camera } = build(kind);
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
    const result = { pixels: encode(pixels), hdr, hdrActive: renderer.hdrActive, stats: { ...renderer.stats }, aa: renderer.aa, antialias: renderer.antialias,
        targets: Object.fromEntries(renderer.renderTargets), renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), error: gl.getError() };
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
};

/** Median ms of a frame (Render + a 1-pixel readback that waits for the GPU) after a warm-up. */
window.time = ({ kind, width, height, options = {}, frames = 20 }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const { scene, camera } = build(kind);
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
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) { response.writeHead(403); response.end(); return; }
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

/** Mean absolute RGB difference (0–255), share of pixels off by more than 3 levels (over `mask` when given). */
function compare(a, b, mask = null) {
    let sum = 0, above = 0, count = 0, max = 0;
    for (let p = 0; p < a.length / 4; p++) {
        if (mask && !mask[p]) continue;
        let pixel = 0;
        for (let c = 0; c < 3; c++) { const d = Math.abs(a[p * 4 + c] - b[p * 4 + c]); sum += d; pixel = Math.max(pixel, d); }
        if (pixel > TOLERANCE.threshold) above++;
        max = Math.max(max, pixel);
        count++;
    }
    return { meanRgb: sum / Math.max(1, count * 3), above3Percent: above / Math.max(1, count) * 100, above3: above, pixels: count, maxChannel: max };
}
const within = r => r.meanRgb <= TOLERANCE.meanRgb && r.above3Percent <= TOLERANCE.above3Percent;
const show = r => `mean=${r.meanRgb.toFixed(4)} above3=${r.above3Percent.toFixed(4)}% (${r.above3}/${r.pixels}) max=${r.maxChannel}`;

/* CPU reference of the bloom chain (Post/Bloom.js), float64, on bottom-up RGBA images. --------- */
const image = (width, height) => ({ width, height, data: new Float64Array(width * height * 3) });
function sample(img, u, v) {
    // GL LINEAR + CLAMP_TO_EDGE at normalized (u, v).
    const x = Math.min(Math.max(u * img.width - 0.5, 0), img.width - 1), y = Math.min(Math.max(v * img.height - 0.5, 0), img.height - 1);
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, img.width - 1), y1 = Math.min(y0 + 1, img.height - 1);
    const fx = x - x0, fy = y - y0, out = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
        const at = (xx, yy) => img.data[(yy * img.width + xx) * 3 + c];
        out[c] = (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
    }
    return out;
}
const luma = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const karis = c => 1 / (1 + luma(c));
function downsample(source, width, height, threshold = null) {
    const out = image(width, height), tx = 1 / source.width, ty = 1 / source.height;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const u = (x + 0.5) / width, v = (y + 0.5) / height, tap = (ox, oy) => sample(source, u + ox * tx, v + oy * ty);
        const a = tap(-2, 2), b = tap(0, 2), c = tap(2, 2), d = tap(-2, 0), e = tap(0, 0), f = tap(2, 0), g = tap(-2, -2), h = tap(0, -2), i = tap(2, -2);
        const j = tap(-1, 1), k = tap(1, 1), l = tap(-1, -1), m = tap(1, -1);
        const color = [0, 0, 0];
        if (threshold) {
            const avg = (...t) => [0, 1, 2].map(ch => t.reduce((s, q) => s + q[ch], 0) / 4);
            const groups = [[avg(j, k, l, m), 0.5], [avg(a, b, d, e), 0.125], [avg(b, c, e, f), 0.125], [avg(d, e, g, h), 0.125], [avg(e, f, h, i), 0.125]];
            let total = 0;
            for (const [group, weight] of groups) { const w = weight * karis(group); total += w; for (let ch = 0; ch < 3; ch++) color[ch] += group[ch] * w; }
            for (let ch = 0; ch < 3; ch++) color[ch] = Math.min(color[ch] / total, 65504);
            const brightness = Math.max(...color);
            const [t, kneeLow, kneeWidth, kneeScale] = threshold;
            let soft = Math.min(Math.max(brightness - kneeLow, 0), kneeWidth);
            soft = soft * soft * kneeScale;
            const factor = Math.max(soft, brightness - t) / Math.max(brightness, 1e-4);
            for (let ch = 0; ch < 3; ch++) color[ch] *= factor;
        } else for (let ch = 0; ch < 3; ch++) color[ch] = e[ch] * 0.125 + (a[ch] + c[ch] + g[ch] + i[ch]) * 0.03125 + (b[ch] + d[ch] + f[ch] + h[ch]) * 0.0625 + (j[ch] + k[ch] + l[ch] + m[ch]) * 0.125;
        out.data.set(color, (y * width + x) * 3);
    }
    return out;
}
function tentAt(source, u, v, radius) {
    const ox = radius / source.width, oy = radius / source.height, sum = [0, 0, 0];
    const taps = [[0, 0, 4], [-1, 0, 2], [1, 0, 2], [0, -1, 2], [0, 1, 2], [-1, -1, 1], [1, 1, 1], [1, -1, 1], [-1, 1, 1]];
    for (const [dx, dy, w] of taps) { const s = sample(source, u + dx * ox, v + dy * oy); for (let c = 0; c < 3; c++) sum[c] += s[c] * w; }
    return sum.map(value => value / 16);
}
/** Rounds to the nearest half float (the RGBA16F levels and scene target store halves). */
function half(value) {
    if (value === 0 || !Number.isFinite(value)) return value;
    const exponent = Math.max(Math.floor(Math.log2(Math.abs(value))), -14), step = 2 ** (exponent - 10);
    return Math.round(value / step) * step;
}
const store = (img, round) => { if (round) for (let i = 0; i < img.data.length; i++) img.data[i] = round(img.data[i]); return img; };
/**
 * The bloom-on frame predicted from the bloom-off scene colour (linear floats, RGB per pixel).
 * `round`: the storage rounding of the levels (half floats); `target`: of the composite's target.
 */
function bloomReference(scene, settings, { exposure = 1, quantize, round = half, target = value => value }) {
    const sizes = [];
    let w = scene.width, h = scene.height;
    for (let level = 0; level < settings.levels; level++) {
        w = Math.max(1, Math.floor(w / 2)); h = Math.max(1, Math.floor(h / 2));
        if (level > 0 && (w < 2 || h < 2)) break;
        sizes.push([w, h]);
    }
    const t = settings.threshold / exposure, k = Math.max(settings.knee / exposure, 1e-5);
    const levels = [];
    let input = scene;
    for (const [index, [lw, lh]] of sizes.entries()) { input = store(downsample(input, lw, lh, index === 0 ? [t, t - k, 2 * k, 0.25 / k] : null), round); levels.push(input); }
    for (let index = levels.length - 2; index >= 0; index--) {
        const level = levels[index], below = levels[index + 1];
        for (let y = 0; y < level.height; y++) for (let x = 0; x < level.width; x++) {
            const add = tentAt(below, (x + 0.5) / level.width, (y + 0.5) / level.height, settings.radius);
            for (let c = 0; c < 3; c++) level.data[(y * level.width + x) * 3 + c] += add[c];
        }
        store(level, round);
    }
    const out = new Uint8Array(scene.width * scene.height * 4), scale = settings.intensity / levels.length;
    for (let y = 0; y < scene.height; y++) for (let x = 0; x < scene.width; x++) {
        const add = sample(levels[0], (x + 0.5) / scene.width, (y + 0.5) / scene.height), p = y * scene.width + x;
        for (let c = 0; c < 3; c++) out[p * 4 + c] = quantize(target(scene.data[p * 3 + c] + add[c] * scale));
        out[p * 4 + 3] = 255;
    }
    return out;
}
const toUnorm = value => Math.round(Math.min(Math.max(value, 0), 1) * 255);

/** Box-filters an N×N supersampled RGBA8 frame down (display-referred, as an MSAA resolve of an LDR frame). */
function boxDown(pixels, width, height, n) {
    const out = new Uint8Array(width * height * 4), W = width * n;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) sum += pixels[((y * n + sy) * W + x * n + sx) * 4 + c];
        out[(y * width + x) * 4 + c] = Math.round(sum / (n * n));
    }
    return out;
}
/** Edge pixels: the reference's 3×3 neighbourhood spans ≥ 16 levels of luma. */
function edgeMask(pixels, width, height) {
    const mask = new Uint8Array(width * height), l = p => 0.299 * pixels[p * 4] + 0.587 * pixels[p * 4 + 1] + 0.114 * pixels[p * 4 + 2];
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
        let lo = 255, hi = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = l((y + dy) * width + x + dx); lo = Math.min(lo, v); hi = Math.max(hi, v); }
        mask[y * width + x] = hi - lo >= 16 ? 1 : 0;
    }
    return mask;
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
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready === true);
    const frame = options => page.evaluate(o => window.frame(o), { width: WIDTH, height: HEIGHT, ...options });
    const save = async (name, pixels, width = WIDTH, height = HEIGHT) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, width, height)); } };
    const hdrOptions = { hdr: true };

    console.log(`bloom-fxaa-check ${WIDTH}×${HEIGHT}`);
    // 1. Off = identical.
    if (SECTIONS.has(1)) {
        console.log("1. options off = identical frames");
        for (const [kind, base] of [["motes", {}], ["motes", hdrOptions], ["edges", {}]]) {
            const plain = await frame({ kind, options: base });
            if (kind === "motes" && !base.hdr) console.log(`  ${plain.renderer} (UNMASKED_RENDERER_WEBGL)`);
            if (plain.aa !== "fxaa") gate(`${kind}${base.hdr ? " hdr" : ""}: FXAA is the default`, false, `aa ${plain.aa}`);
            const reference = sha(bytes(plain.pixels));
            const legacy = base.hdr ? null : sha(bytes((await frame({ kind, options: { ...base, aa: null } })).pixels));
            for (const extra of [{ bloom: false }, { bloom: { enabled: false } }, { aa: "fxaa" }, ...(base.hdr ? [] : [{ aa: "msaa" }])]) {
                const other = await frame({ kind, options: { ...base, ...extra } });
                const expected = extra.aa === "msaa" ? legacy : reference;
                gate(`${kind}${base.hdr ? " hdr" : ""} ${JSON.stringify(extra)}${extra.aa === "msaa" ? " = aa null" : ""}`, sha(bytes(other.pixels)) === expected, `sha256 ${expected.slice(0, 16)} vs ${sha(bytes(other.pixels)).slice(0, 16)}`);
            }
        }

        // 2. Bloom against the CPU reference.
    }

    if (SECTIONS.has(2)) {
        console.log("2. bloom against the CPU reference of the chain");
        {
            const settings = { enabled: true, threshold: 1, knee: 0.5, intensity: 0.3, radius: 1, levels: 6 };
            // `aa: "none"`: the CPU reference is the chain alone (FXAA, the default, would run after it).
            const off = await frame({ kind: "motes", options: { ...hdrOptions, aa: "none" }, readHdr: true });
            const on = await frame({ kind: "motes", options: { ...hdrOptions, aa: "none", bloom: settings } });
            const hdr = floats(off.hdr), scene = image(WIDTH, HEIGHT);
            for (let p = 0; p < WIDTH * HEIGHT; p++) for (let c = 0; c < 3; c++) scene.data[p * 3 + c] = hdr[p * 4 + c];
            let above1 = 0;
            for (let p = 0; p < WIDTH * HEIGHT; p++) if (Math.max(hdr[p * 4], hdr[p * 4 + 1], hdr[p * 4 + 2]) > 1) above1++;
            const reference = bloomReference(scene, settings, { quantize: toUnorm, target: half });
            const result = compare(bytes(on.pixels), reference), change = compare(bytes(on.pixels), bytes(off.pixels));
            gate("HDR container (threshold 1, knee 0.5, intensity 0.3, 6 levels)", within(result) && on.stats.bloom === 6, `${show(result)}; levels=${on.stats.bloom}`);
            console.log(`    scene pixels > 1: ${above1}; bloom changed the frame by mean=${change.meanRgb.toFixed(3)}, ${change.above3Percent.toFixed(2)}% of pixels by > 3 levels; mip levels ${on.targets.bloom?.format}`);
            await save("bloom-hdr-off", bytes(off.pixels)); await save("bloom-hdr-on", bytes(on.pixels));
            const ldrSettings = { ...settings, threshold: 0.8, knee: 0.2, intensity: 0.5 };
            const ldrOff = await frame({ kind: "motes", options: {} });
            const ldrOn = await frame({ kind: "motes", options: { bloom: ldrSettings, aa: "none" } });
            const ldrNoAa = await frame({ kind: "motes", options: { aa: "none" } });
            const ldrPixels = bytes(ldrNoAa.pixels), ldrScene = image(WIDTH, HEIGHT);
            for (let p = 0; p < WIDTH * HEIGHT; p++) for (let c = 0; c < 3; c++) ldrScene.data[p * 3 + c] = ldrPixels[p * 4 + c] / 255;
            const ldrResult = compare(bytes(ldrOn.pixels), bloomReference(ldrScene, ldrSettings, { quantize: toUnorm }));
            gate("LDR (threshold 0.8, knee 0.2, intensity 0.5)", within(ldrResult), `${show(ldrResult)}; mip levels ${ldrOn.targets.bloom?.format}`);
            await save("bloom-ldr-off", bytes(ldrOff.pixels)); await save("bloom-ldr-on", bytes(ldrOn.pixels));
        }

        // 3. AA with post / HDR.
    }

    if (SECTIONS.has(3)) {
        console.log("3. AA kept with post and HDR (aa: \"msaa\") — reference: the antialiased canvas frame");
        {
            const reference = bytes((await frame({ kind: "edges", options: { aa: null } })).pixels);
            for (const [name, options, post, gated] of [
                ["post, pre-H6 (aa null)", { aa: null }, true, false], ["post, aa msaa", { aa: "msaa" }, true, true],
                ["hdr, pre-H6 (aa null)", { ...hdrOptions, aa: null }, false, false], ["hdr, aa msaa", { ...hdrOptions, aa: "msaa" }, false, true],
                ["hdr + post, aa msaa", { ...hdrOptions, aa: "msaa" }, true, true], ["msaa on a non-AA canvas", { aa: "msaa" }, false, true],
            ]) {
                const got = bytes((await frame({ kind: "edges", options, post, contextAntialias: !name.includes("non-AA") })).pixels);
                const result = compare(got, reference);
                if (gated) gate(name, within(result), show(result));
                else console.log(`  info ${name}: ${show(result)} (AA lost, as before H6)`);
            }
        }

        // 4. FXAA edge quality against supersampling.
    }

    if (SECTIONS.has(4)) {
        console.log(`4. edge quality against ${SSAA}×${SSAA} supersampling`);
        {
            const big = await frame({ kind: "edges", width: WIDTH * SSAA, height: HEIGHT * SSAA, options: { aa: "none" }, contextAntialias: false });
            const reference = boxDown(bytes(big.pixels), WIDTH, HEIGHT, SSAA), mask = edgeMask(reference, WIDTH, HEIGHT);
            const edges = mask.reduce((s, v) => s + v, 0);
            console.log(`    edge pixels: ${edges} (${(edges / (WIDTH * HEIGHT) * 100).toFixed(2)}%)`);
            const results = {};
            for (const aa of ["none", "fxaa", "msaa"]) {
                const pixels = bytes((await frame({ kind: "edges", options: { aa } })).pixels);
                results[aa] = { edges: compare(pixels, reference, mask), frame: compare(pixels, reference) };
                console.log(`    ${aa.padEnd(5)} edges: ${show(results[aa].edges)} | whole frame: mean=${results[aa].frame.meanRgb.toFixed(4)} above3=${results[aa].frame.above3Percent.toFixed(3)}%`);
                await save(`edges-${aa}`, pixels);
            }
            await save("edges-ssaa", reference);
            gate("FXAA reduces the mean edge error of no AA", results.fxaa.edges.meanRgb < results.none.edges.meanRgb,
                `mean ${results.none.edges.meanRgb.toFixed(2)} → ${results.fxaa.edges.meanRgb.toFixed(2)}, > 3 levels ${results.none.edges.above3} → ${results.fxaa.edges.above3}`);
            const fxaaPost = compare(bytes((await frame({ kind: "edges", options: { aa: "fxaa" }, post: true })).pixels), bytes((await frame({ kind: "edges", options: { aa: "fxaa" } })).pixels));
            gate("FXAA with an identity post shader = FXAA without", within(fxaaPost), show(fxaaPost));
        }

        // 5. Cost.
    }

    if (SECTIONS.has(5)) {
        console.log(`5. cost per frame, median of ${FRAMES} (SwiftShader, software: relative only)`);
        for (const [kind, base] of [["motes", { hdr: true, outputTransform: "aces-fit-srgb" }], ["edges", {}]]) {
            const time = options => page.evaluate(o => window.time(o), { kind, width: WIDTH, height: HEIGHT, frames: FRAMES, options: { ...base, ...options } });
            const rows = [["base (aa none)", { aa: "none" }], ["+ bloom", { aa: "none", bloom: kind === "motes" ? true : { threshold: 0.8 } }], ["+ fxaa", { aa: "fxaa" }],
                ["+ bloom + fxaa", { aa: "fxaa", bloom: kind === "motes" ? true : { threshold: 0.8 } }], ["msaa (offscreen 4x)", { aa: "msaa" }]];
            const baseline = await time(rows[0][1]);
            console.log(`  ${kind} (${JSON.stringify(base)}): base median ${baseline.median.toFixed(2)} ms (p90 ${baseline.p90.toFixed(2)})`);
            for (const [name, options] of rows.slice(1)) {
                const result = await time(options);
                console.log(`    ${name.padEnd(20)} median ${result.median.toFixed(2)} ms (p90 ${result.p90.toFixed(2)}), Δ ${(result.median - baseline.median).toFixed(2)} ms`);
            }
        }
    }

    if (errors.length) { failed = true; console.log("page errors:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "bloom-fxaa-check: FAIL" : `bloom-fxaa-check: PASS (parity ≤ ${TOLERANCE.meanRgb} mean RGB, ≤ ${TOLERANCE.above3Percent}% pixels above ${TOLERANCE.threshold} levels)`);
process.exit(failed ? 1 : 0);
