#!/usr/bin/env node
// SC1-11 real-GL check of Scatter3D in headless Chromium (WebGL2):
//   - 10k instances of 2 variants (a tree of 2 parts and a rock of 1 part) with wind, alpha test
//     and shadows compile and draw (GF_INSTANCED + GF_WIND + GF_ALPHA_TEST, no GL error, pixels
//     covered);
//   - draws = variants x parts in the colour pass (3), plus one per casting part in the shadow pass;
//   - cost: wall time per frame (readPixels-synchronised, an upper bound on software GL) of the
//     same scene with and without the scatter layer, p50 / p95 over 60 frames (SwiftShader in CI
//     containers: CPU rasterisation, not a GPU budget).
//
//   node scripts/scatter-check.mjs   (needs Playwright; skips with exit code 0 without it)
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
    console.log("scatter-check: skipped (playwright is not installed)");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as E from "/src/3d/index.js";
const errors = [];
const warn = console.warn;
console.warn = (...args) => { errors.push(args.join(" ")); warn(...args); };
function random(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function instances(count, seed, size) {
    const next = random(seed), data = new Float32Array(count * E.SCATTER_STRIDE);
    for (let i = 0; i < count; i++) {
        const o = i * E.SCATTER_STRIDE;
        data[o] = (next() - 0.5) * size; data[o + 2] = (next() - 0.5) * size;
        data[o + 3] = next() * Math.PI * 2; data[o + 4] = 0.6 + next() * 0.8;
        data[o + 5] = (next() - 0.5) * 0.3; data[o + 6] = (next() - 0.5) * 0.3;
        data[o + 7] = next() < 0.7 ? 0 : 1;
    }
    return data;
}
const material = color => new E.StandardMaterial({ albedoColor: color, brdf: "ggx", roughness: 0.8 });
function variants() {
    const crown = new E.Transform3D({ position: [0, 1.4, 0], scale: [1, 1.4, 1] }).GetMatrix();
    return [
        { parts: [{ geometry: E.PrimitiveMesh.Cube(0.25), material: material([0.35, 0.22, 0.12]) },
                  { geometry: E.PrimitiveMesh.Sphere(0.7, { widthSegments: 12, heightSegments: 8 }), material: material([0.15, 0.45, 0.12]), matrix: crown }] },
        { parts: [{ geometry: E.PrimitiveMesh.Sphere(0.4, { widthSegments: 10, heightSegments: 6 }), material: material([0.45, 0.43, 0.4]) }] },
    ];
}

window.run = ({ count, scatter: withScatter, frames = 1, wind = true, alphaTest = 0.5 }) => {
    errors.length = 0;
    const canvas = document.createElement("canvas");
    canvas.width = 1280; canvas.height = 720;
    const renderer = new E.WebGL3DRenderer(canvas, { antialias: false, assets: null, autoResize: false });
    const scene = new E.Scene3D({ backgroundColor: [0, 0, 0, 1] });
    scene.Add(new E.DirectionalLight({ direction: [-0.3, -1, -0.2], intensity: 2, castShadow: true }));
    const ground = new E.Mesh({ geometry: E.PrimitiveMesh.Plane(240, 240), material: material([0.3, 0.3, 0.25]) });
    scene.Add(ground);
    let layer = null;
    if (withScatter) {
        layer = new E.Scatter3D({ instances: instances(count, 7, 200), variants: variants(), wind, alphaTest });
        for (const mesh of layer.meshes) scene.Add(mesh);
    }
    const camera = new E.PerspectiveCamera({ position: [0, 45, 120], target: [0, 0, 0], aspect: 1280 / 720, near: 0.5, far: 400 });
    const gl = renderer.gl;
    renderer.Render(scene, camera);
    const stats = { ...renderer.stats, passes: undefined };
    const pixels = new Uint8Array(1280 * 720 * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, 1280, 720, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    // Green-dominant pixels: tree crowns.
    let green = 0;
    const mean = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 1] > pixels[i] * 1.3 && pixels[i + 1] > 20) green++;
        for (let c = 0; c < 3; c++) mean[c] += pixels[i + c] / (pixels.length / 4);
    }
    const probe = new Uint8Array(4), times = [];
    for (let i = 0; i < frames; i++) {
        const start = performance.now();
        renderer.Render(scene, camera);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
        times.push(performance.now() - start);
    }
    return { glError: gl.getError(), errors: [...errors], stats, meshes: layer?.meshes.length ?? 0, drawn: layer?.drawn ?? 0,
        hash: layer ? E.Scatter3D.Hash(layer.data) : null, green, mean: mean.map(Math.round), times, renderer: gl.getParameter(gl.RENDERER) };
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
    const view = await page.evaluate(() => window.run({ count: 10000, scatter: true, frames: 60 }));
    const again = await page.evaluate(() => window.run({ count: 10000, scatter: true }));
    const empty = await page.evaluate(() => window.run({ scatter: false, frames: 60 }));
    if (view.glError !== 0) fail(`GL error ${view.glError}`);
    if (view.errors.length) fail(view.errors.join(" | "));
    if (view.drawn !== 10000) fail(`drawn ${view.drawn}`);
    if (view.hash !== again.hash) fail(`same seed, different hash: ${view.hash} vs ${again.hash}`);
    if (!(view.green > 2000)) fail(`only ${view.green} crown pixels`);
    // Colour pass: the ground + one draw per variant part; shadow pass: every caster once.
    const colorDraws = view.stats.drawCalls - view.stats.shadowCasters - 1;
    if (colorDraws !== view.meshes) fail(`colour draws ${colorDraws} != variants x parts ${view.meshes}`);
    console.log(JSON.stringify({
        renderer: view.renderer,
        instances: view.drawn, hash: view.hash,
        draws: { variantsTimesParts: view.meshes, scatterColorDraws: colorDraws, total: view.stats.drawCalls, shadowCasters: view.stats.shadowCasters,
            emptySceneTotal: empty.stats.drawCalls, instancesDrawn: view.stats.instances, triangles: view.stats.triangles },
        frameMs: {
            scatter: { p50: +percentile(view.times, 0.5).toFixed(2), p95: +percentile(view.times, 0.95).toFixed(2) },
            empty: { p50: +percentile(empty.times, 0.5).toFixed(2), p95: +percentile(empty.times, 0.95).toFixed(2) },
        },
        crownPixels: view.green,
    }, null, 2));
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "scatter-check: FAIL" : "scatter-check: PASS");
process.exit(failed ? 1 : 0);
