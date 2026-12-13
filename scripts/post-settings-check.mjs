// Real-browser check of SC1-23: a scene's `settings.post` ({ shader, properties }) applied by
// Level3D.BuildFromScene.
//
//   node scripts/post-settings-check.mjs [--size 1280x720] [--out dir]
//
// 1. No `post` = identical: a scene built by BuildFromScene without `post` against the same scene
//    built without it (SceneManifest3D.Create + SceneRenderSettings.Apply, the pre-SC1-23 path):
//    byte-identical frames (SHA-256 of the pixels printed), with and without `settings.render`.
// 2. Inversion: the same scene with `post: { shader: "invert" }` (a .gfshader of domain post,
//    `outColor = 1 - scene`) against 255 minus the frame without post: every channel within ±1
//    (1/255), on the LDR path and the HDR path (ACES sRGB transform; post runs after the tone map).
//    `aa: "none"` keeps both frames single-sampled; with `aa: "msaa"` the post frame is
//    multisampled through a resolved twin, the frame without post on the canvas (reported).
// 3. `properties`: `uAmount: 0` (the same shader, no inversion) gives the frame without post ±1.
//
// Playwright is not a dependency of the engine: the script skips (exit 0) without it.
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const [WIDTH, HEIGHT] = option("size", "1280x720").split("x").map(Number);
const OUT = option("out", null);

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
    console.log("post-settings-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as E from "/src/3d/index.js";
import { SceneDocument } from "/src/core/index.js";
const INVERT = JSON.stringify({ format: E.ShaderAsset.FORMAT, version: E.ShaderAsset.VERSION, name: "invert", domain: "post",
    properties: [{ name: "uAmount", type: "float", default: 1 }],
    glsl: { fragment: "#version 300 es\\nprecision highp float;\\nin vec2 vUv;\\nuniform sampler2D uSceneColor;\\nuniform float uAmount;\\nout vec4 outColor;\\nvoid main() { vec4 c = texture(uSceneColor, vUv); outColor = vec4(mix(c.rgb, 1.0 - c.rgb, uAmount), c.a); }" } });
const assets = { GetShader: name => (name === "invert" ? INVERT : null) };

/** A lit scene with saturated and dark surfaces, a bright emissive cube and a sky-coloured background. */
function sceneJson(settings) {
    const node = (id, position, scale, material, rotation = [0, 0, 0]) => ({ id, type: "Node3D", transform: { position, scale, rotation }, components: { Mesh: { type: id.startsWith("ball") ? "sphere" : "cube" }, Material: material } });
    return {
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "post", name: "post",
        settings: { backgroundColor: [0.42, 0.58, 0.82, 1], camera: { position: [5.5, 4.2, 7.5], target: [0, 0.4, 0], fov: 50 }, ...settings },
        nodes: [
            { id: "sun", type: "Light3D", transform: { position: [0, 6, 0] }, components: { Light: { type: "directional", direction: [-0.45, -1, -0.35], intensity: 1.1, castShadow: true } } },
            { id: "sky", type: "Light3D", transform: { position: [0, 6, 0] }, components: { Light: { type: "ambient", intensity: 0.25 } } },
            node("floor", [0, -0.55, 0], [12, 0.1, 12], { albedoColor: [0.55, 0.52, 0.48, 1] }),
            node("red", [-2, 0.2, 0], [1, 1.5, 1], { albedoColor: [0.85, 0.12, 0.1, 1] }, [0, 0.4, 0]),
            node("green", [0, 0.1, -1.4], [1.2, 1.2, 1.2], { albedoColor: [0.1, 0.7, 0.25, 1] }, [0, -0.3, 0]),
            node("dark", [2, 0, 0.6], [0.8, 1.1, 0.8], { albedoColor: [0.05, 0.05, 0.07, 1] }),
            node("glow", [0.6, 1.4, 1.2], [0.4, 0.4, 0.4], { albedoColor: [1, 0.9, 0.5, 1], emissiveColor: [1, 0.8, 0.3], emissiveIntensity: 3 }),
            node("ball", [-0.6, 0.2, 1.6], [0.9, 0.9, 0.9], { albedoColor: [0.2, 0.35, 0.9, 1], roughness: 0.3 }),
        ],
    };
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

/**
 * One frame of the scene. "level": Level3D.BuildFromScene (with settings.render / settings.post);
 * "manifest": the scene built without BuildFromScene (SceneManifest3D.Create, settings.render
 * applied by SceneRenderSettings.Apply), as before SC1-23.
 */
window.frame = ({ path, settings, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    let renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false });
    let status = null, scene, camera;
    const json = sceneJson(settings);
    if (path === "level") {
        const level = new E.Level3D({ width, height, useUI: false, usePhysics: false });
        level.context = { assets, services: new Map() };
        level.renderer = renderer;
        const built = level.BuildFromScene(json);
        renderer = level.renderer;
        ({ scene, camera } = level);
        status = { render: built.render, post: built.post };
    } else {
        if (json.settings.render) renderer = E.SceneRenderSettings.Apply(renderer, E.SceneRenderSettings.Parse(json.settings.render).settings).renderer;
        ({ scene, camera } = E.SceneManifest3D.Create(new SceneDocument(json).ToManifest3D(), { aspect: width / height, assets }));
    }
    renderer.Render(scene, camera);
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const result = { pixels: encode(pixels), status, post: renderer.postProcess?.asset.name ?? null, hdrActive: renderer.hdrActive, error: gl.getError(),
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) };
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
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
const sha = data => createHash("sha256").update(data).digest("hex");

/** Largest channel difference between `a` and `expected(b)` (RGB), and how many pixels differ at all. */
function compare(a, b, map = value => value) {
    let max = 0, differing = 0, sum = 0;
    for (let p = 0; p < a.length / 4; p++) {
        let pixel = 0;
        for (let c = 0; c < 3; c++) { const d = Math.abs(a[p * 4 + c] - map(b[p * 4 + c])); pixel = Math.max(pixel, d); sum += d; }
        if (pixel) differing++;
        max = Math.max(max, pixel);
    }
    const pixels = a.length / 4;
    return { max, differing, pixels, meanRgb: sum / (pixels * 3) };
}
const show = r => `max ${r.max}/255, mean ${r.meanRgb.toFixed(4)}, ${r.differing}/${r.pixels} pixels differ`;

/** A PNG of bottom-up RGBA rows (for --out). */
function png(pixels, width, height) {
    const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = data => { let c = 0xffffffff; for (const byte of data) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, "latin1"); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) { raw[y * (width * 4 + 1)] = 0; Buffer.from(pixels.buffer, pixels.byteOffset + (height - 1 - y) * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1); }
    const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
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
    const frame = async (path, settings = {}) => {
        const result = await page.evaluate(o => window.frame(o), { path, settings, width: WIDTH, height: HEIGHT });
        if (result.error) { failed = true; console.log(`  GL error ${result.error} (${path} ${JSON.stringify(settings)})`); }
        return { ...result, pixels: bytes(result.pixels) };
    };
    const save = async (name, pixels) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, WIDTH, HEIGHT)); } };

    const first = await frame("manifest");
    console.log(`post-settings-check ${WIDTH}×${HEIGHT} (${first.renderer})`);

    console.log("1. no settings.post = identical frames");
    for (const [name, settings] of [["no render", {}], ["render hdr + aces-fit-srgb + bloom", { render: { hdr: true, outputTransform: "aces-fit-srgb", bloom: true } }]]) {
        const before = await frame("manifest", settings), after = await frame("level", settings);
        const same = sha(before.pixels) === sha(after.pixels);
        gate(name, same && after.post === null && after.status.post === null, `${sha(after.pixels).slice(0, 16)} ${same ? "=" : "≠"} ${sha(before.pixels).slice(0, 16)}`);
    }

    console.log("2. post: { shader: \"invert\" } = 255 - frame without post, ±1");
    const cases = [
        ["LDR, aa none", { aa: "none" }, true],
        ["HDR aces-fit-srgb, aa none", { hdr: true, outputTransform: "aces-fit-srgb", aa: "none" }, true],
        ["LDR, aa msaa (post: resolved twin; plain: canvas)", { aa: "msaa" }, false],
    ];
    for (const [name, render, strict] of cases) {
        const plain = await frame("level", { render }), inverted = await frame("level", { render, post: { shader: "invert" } });
        const result = compare(inverted.pixels, plain.pixels, value => 255 - value);
        await save(`${name.replace(/\W+/g, "-")}-plain`, plain.pixels);
        await save(`${name.replace(/\W+/g, "-")}-inverted`, inverted.pixels);
        const applied = inverted.post === "invert" && inverted.status.post?.shader === "invert";
        if (strict) gate(name, applied && result.max <= 1, show(result));
        else console.log(`  info ${name}: ${show(result)}`);
    }

    console.log("3. properties: { uAmount: 0 } = frame without post, ±1");
    const plain = await frame("level", { render: { aa: "none" } }), zero = await frame("level", { render: { aa: "none" }, post: { shader: "invert", properties: { uAmount: 0 } } });
    const result = compare(zero.pixels, plain.pixels);
    gate("uAmount 0", zero.status.post?.properties.includes("uAmount") && result.max <= 1, show(result));

    if (errors.length) { failed = true; console.log("page errors:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "post-settings-check: FAIL" : "post-settings-check: PASS (no post identical; inversion ±1/255)");
process.exit(failed ? 1 : 0);
