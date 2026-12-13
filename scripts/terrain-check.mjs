#!/usr/bin/env node
// SC1-07 real-GL check of Terrain3D in headless Chromium (WebGL2):
//   - the GF_SPLAT programs compile and link on the GF_PBR path with and without GF_IBL
//     (an EnvironmentLight baked from a gradient sky) and with GF_WET;
//   - the splat blends the right layer: a top-down orthographic view of a terrain whose splat map
//     is layer 0 (green) on the left half and layer 1 (red, with an sRGB texture) on the right;
//   - draws = visible chunks: a perspective view of a 257² terrain (16 chunks of 64²);
//   - cost: wall time per frame (readPixels-synchronised, an upper bound on software GL) of the
//     same scene with and without the terrain, p50 / p95 over 60 frames (SwiftShader in CI
//     containers: CPU rasterisation, not a GPU budget).
//
//   node scripts/terrain-check.mjs   (needs Playwright; skips with exit code 0 without it)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

let playwright;
try {
    playwright = createRequire(import.meta.url)("playwright");
} catch {
    console.log("terrain-check: skipped (playwright is not installed)");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as E from "/src/3d/index.js";
const errors = [];
const warn = console.warn;
console.warn = (...args) => { errors.push(args.join(" ")); warn(...args); };
function hash01(i, j) {
    let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h ^= h >>> 12;
    return (h >>> 0) / 4294967295;
}
function heights(side) {
    const data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        const u = i / (side - 1), v = j / (side - 1);
        data[j * side + i] = 0.4 + 0.25 * Math.sin(u * 7) * Math.cos(v * 5) + 0.02 * hash01(i, j);
    }
    return { width: side, height: side, data };
}
// Splat: layer 0 on the left half (x < 0), layer 1 on the right.
function splat(side) {
    const data = new Uint8Array(side * side * 4);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[(j * side + i) * 4 + (i < side / 2 ? 0 : 1)] = 255;
    return { width: side, height: side, channels: 4, bitDepth: 8, data };
}
function texture() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 4;
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, 4, 4);
    return new E.Texture(canvas, { colorSpace: "srgb" });
}
const LAYERS = [{ color: [0.1, 0.6, 0.1], roughness: 0.9 }, { color: [0.7, 0.08, 0.05], roughness: 0.6, tiling: 2 }, { color: [0.4, 0.4, 0.4] }, { color: [0.9, 0.9, 0.9] }];
const GRADIENT = "uniform vec3 uTop;\\nuniform vec3 uBottom;\\nvec3 gfSky(vec3 d) { return mix(uBottom, uTop, 0.5 + 0.5 * d.y); }";

window.run = async ({ ibl, wet, view, terrain: withTerrain, frames = 1 }) => {
    errors.length = 0;
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 360;
    const renderer = new E.WebGL3DRenderer(canvas, { antialias: false, assets: null, autoResize: false });
    const scene = new E.Scene3D({ backgroundColor: [0, 0, 0, 1] });
    scene.Add(new E.DirectionalLight({ direction: [-0.3, -1, -0.2], intensity: 2, castShadow: true }));
    const environment = ibl ? scene.Add(new E.EnvironmentLight({ source: new E.Sky({ type: "shader", params: { source: GRADIENT, uniforms: { uTop: [0.6, 0.7, 0.9], uBottom: [0.2, 0.18, 0.15] } } }), size: 64, levels: 5 })) : null;
    let terrain = null;
    if (withTerrain) {
        terrain = new E.Terrain3D({ heights: heights(257), splat: splat(257), size: [128, 128], heightScale: 12, chunkSize: 64, layers: LAYERS, textures: [null, texture()] });
        if (wet) terrain.material.wetness = 0.6;
        for (const mesh of terrain.meshes) scene.Add(mesh);
    }
    const camera = view === "top"
        ? new E.OrthographicCamera({ position: [0, 100, 0.001], target: [0, 0, 0], viewHeight: 140, near: 1, far: 300 })
        : new E.PerspectiveCamera({ position: [-80, 30, -80], target: [-30, 0, -30], aspect: 640 / 360, near: 0.5, far: 90 });
    if (environment) renderer.BakeEnvironment(environment, scene);
    const gl = renderer.gl;
    renderer.Render(scene, camera);
    const stats = { ...renderer.stats, passes: undefined };
    const pixels = new Uint8Array(640 * 360 * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, 640, 360, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const probe = new Uint8Array(4), times = [];
    for (let i = 0; i < frames; i++) {
        const start = performance.now();
        renderer.Render(scene, camera);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
        times.push(performance.now() - start);
    }
    // Mean colour of the left and right thirds of the middle band (top view).
    const mean = (x0, x1) => {
        const sum = [0, 0, 0]; let n = 0;
        for (let y = 140; y < 220; y++) for (let x = x0; x < x1; x++) { for (let c = 0; c < 3; c++) sum[c] += pixels[(y * 640 + x) * 4 + c]; n++; }
        return sum.map(value => value / n);
    };
    const chunks = terrain?.chunks.length ?? 0;
    return { glError: gl.getError(), errors: [...errors], stats, chunks, left: mean(200, 300), right: mean(340, 440), times, renderer: gl.getParameter(gl.RENDERER) };
};
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html" };
const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === "/") return response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) return response.writeHead(403).end();
    try {
        response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(await readFile(file));
    } catch {
        response.writeHead(404).end();
    }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]; };
const browser = await playwright.chromium.launch();
let failed = false;
const fail = message => { console.error(`FAIL: ${message}`); failed = true; };
try {
    const page = await browser.newPage();
    page.on("pageerror", error => fail(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready);
    const report = {};
    for (const [name, options] of Object.entries({ pbr: { ibl: false }, ibl: { ibl: true }, wet: { ibl: true, wet: true } })) {
        const result = await page.evaluate(options => window.run({ ...options, view: "top", terrain: true }), options);
        report.renderer ??= result.renderer;
        if (result.glError !== 0) fail(`${name}: GL error ${result.glError}`);
        if (result.errors.length) fail(`${name}: ${result.errors.join(" | ")}`);
        // Layer 0 is green, layer 1 red: the halves must show it.
        const greenLeft = result.left[1] > result.left[0] * 1.5, redRight = result.right[0] > result.right[1] * 1.5;
        if (!greenLeft || !redRight) fail(`${name}: splat halves left ${result.left.map(Math.round)} right ${result.right.map(Math.round)}`);
        report[`splat ${name}`] = { left: result.left.map(Math.round), right: result.right.map(Math.round) };
    }
    const view = await page.evaluate(() => window.run({ ibl: false, view: "perspective", terrain: true, frames: 60 }));
    const empty = await page.evaluate(() => window.run({ ibl: false, view: "perspective", terrain: false, frames: 60 }));
    // The colour pass draws each visible chunk once; the shadow pass draws the casters in the light's box.
    const colorDraws = view.stats.drawCalls - view.stats.shadowCasters;
    if (!(view.stats.visible > 0 && view.stats.visible < view.chunks)) fail(`visible chunks ${view.stats.visible} of ${view.chunks}`);
    if (colorDraws !== view.stats.visible) fail(`draws ${colorDraws} != visible chunks ${view.stats.visible}`);
    report.draws = { chunks: view.chunks, visible: view.stats.visible, culled: view.stats.culled, colorDraws, shadowCasters: view.stats.shadowCasters, triangles: view.stats.triangles };
    report.frameMs = {
        terrain: { p50: +percentile(view.times, 0.5).toFixed(2), p95: +percentile(view.times, 0.95).toFixed(2) },
        empty: { p50: +percentile(empty.times, 0.5).toFixed(2), p95: +percentile(empty.times, 0.95).toFixed(2) },
    };
    console.log(JSON.stringify(report, null, 2));
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "terrain-check: FAIL" : "terrain-check: PASS");
process.exit(failed ? 1 : 0);
