#!/usr/bin/env node
// SC1-15 / SC1-17 real-GL check of the water block in headless Chromium (WebGL2):
//   - frames without scene-reading water are byte-identical to a baseline engine tree (LDR and
//     HDR, with and without plain WaterMaterial water), when one is given;
//   - the G16 path compiles and draws with no GL error (LDR offscreen frame + FXAA, the default; HDR);
//   - the shore is continuous: along a line that crosses the waterline of a sloped bed, adjacent
//     samples 5 cm apart differ by little (absorption from the scene depth), where the UV
//     shoreline of plain water steps;
//   - a Water3D with planarReflection draws a `reflection` pass the RenderProfiler counts;
//   - cost: wall time per frame (readPixels-synchronised, an upper bound on software GL) of the
//     scene without water, with plain water, with absorption + refraction, and with the planar
//     reflection too, p50 / p95 over 60 frames. On SwiftShader (CI containers) this is CPU
//     rasterisation, not a GPU budget;
//   - a reference frame (PNG) of the full water block, written to --out when given.
//
//   node scripts/water-check.mjs [--baseline <engine root>] [--out <dir>]
//   (needs Playwright; skips with exit code 0 without it)
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const argument = name => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : null; };
const baselineRoot = argument("--baseline") ? resolve(argument("--baseline")) : null;
const out = argument("--out") ? resolve(argument("--out")) : null;

let playwright;
try {
    playwright = createRequire(import.meta.url)("playwright");
} catch {
    console.log("water-check: skipped (playwright is not installed)");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
const W = 1280, H = 720;
// The scene: a bed sloping up out of the water along +x (11.3°: 0.2 m per m), rocks, sun.
// water: "none" | "plain" (WaterMaterial, no absorption: what master draws) | "depth" | "reflect" (Water3D node).
function documentFor(water, extra = {}) {
    const nodes = [
        { id: "bed", type: "MeshInstance3D", transform: { position: [0, -1, 0], rotation: [0, 0, 0.1974] },
          components: { Mesh: { type: "plane", width: 60, depth: 40, subdivisions: 8 }, Material: { albedoColor: [0.42, 0.36, 0.25, 1], roughness: 0.9 } } },
        { id: "rock", type: "MeshInstance3D", transform: { position: [-3, -0.4, -2], scale: [1.5, 2.5, 1.5] }, components: { Mesh: { type: "cube" }, Material: { albedoColor: [0.5, 0.5, 0.52, 1] } } },
        { id: "post", type: "MeshInstance3D", transform: { position: [6, 1.5, -4], scale: [0.6, 3, 0.6] }, components: { Mesh: { type: "cube" }, Material: { albedoColor: [0.7, 0.3, 0.2, 1] } } },
        { id: "ball", type: "MeshInstance3D", transform: { position: [-7, -0.8, 3] }, components: { Mesh: { type: "sphere", radius: 0.9 }, Material: { albedoColor: [0.9, 0.85, 0.3, 1] } } },
    ];
    if (water === "plain") nodes.push({ id: "lake", type: "MeshInstance3D", transform: { position: [0, 0, 0] },
        components: { Mesh: { type: "plane", width: 40, depth: 40, subdivisions: 32 }, Material: { type: "water", style: "lake", ...extra } } });
    if (water === "depth" || water === "reflect") nodes.push({ id: "lake", type: "Water3D", transform: { position: [0, 0, 0] },
        components: { Water: { size: [40, 40], planarReflection: water === "reflect", ...extra } } });
    return { format: "gameforgejs.scene", version: 1, dimension: "3d", id: "water-check", name: "Water check",
        settings: { backgroundColor: [0.55, 0.7, 0.85, 1], camera: { position: [0, 7, 16], target: [0, -0.5, 0], fov: 55, near: 0.1, far: 200 } }, nodes };
}
function lights(E, scene) {
    scene.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.3], intensity: 1.2, castShadow: true, shadowMapSize: 2048, shadowDistance: 40 }));
    scene.Add(new E.AmbientLight({ intensity: 0.25 }));
    scene.Add(new E.HemisphereLight({ intensity: 0.4 }));
}
const sha = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), v => v.toString(16).padStart(2, "0")).join("");

window.run = async ({ engine, water, extra = {}, hdr = false, frames = 0, profile = false, line = false, png = false }) => {
    const E = await import(engine + "/src/3d/index.js");
    const { Mat4 } = await import(engine + "/src/core/index.js");
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    // #113: FXAA is the default; a baseline engine from before it (canvas MSAA by default) is given it explicitly.
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...(engine ? { aa: "fxaa" } : {}), ...(hdr ? { hdr: true } : {}) });
    if (profile) renderer.EnableProfiling({ cpu: false });
    const built = E.SceneManifest3D.Create(documentFor(water, extra), { aspect: W / H });
    const scene = built.scene, camera = built.camera;
    lights(E, scene);
    // Frozen clock: water patterns are the same frame after frame and in both trees.
    for (const object of scene.objects) if (object.material?.isWaterMaterial) object.material.time = 3.25;
    const gl = renderer.gl;
    renderer.Render(scene, camera);
    const pixels = new Uint8Array(W * H * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const result = { glError: gl.getError(), hash: await sha(pixels), hdrActive: renderer.hdrActive, sceneCopies: renderer.sceneCopies ?? null,
        passes: renderer.stats.passes ? { reflection: renderer.stats.passes.reflection, color: renderer.stats.passes.color } : null,
        reflection: Boolean(scene.planarReflection),
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) };
    if (line) {
        // Samples every 5 cm along z = 0 across the waterline (bed y = 0.2 x - 1 crosses y = 0 at x = 5):
        // on the water surface (y = 0) for x < 5, on the bed beyond.
        const vp = Mat4.multiply(Mat4.create(), camera.projectionMatrix, camera.viewMatrix);
        const samples = [];
        for (let x = 1; x <= 7.0001; x += 0.05) {
            const y = x < 5 ? 0 : 0.2 * x - 1;
            const p = [0, 1, 2, 3].map(r => vp[r] * x + vp[4 + r] * y + vp[12 + r]);
            const sx = Math.round((p[0] / p[3] * 0.5 + 0.5) * W), sy = Math.round((p[1] / p[3] * 0.5 + 0.5) * H);
            const o = (sy * W + sx) * 4;
            samples.push({ x: +x.toFixed(2), luma: 0.2126 * pixels[o] + 0.7152 * pixels[o + 1] + 0.0722 * pixels[o + 2], rgb: [pixels[o], pixels[o + 1], pixels[o + 2]] });
        }
        result.line = samples;
    }
    if (png) {
        const flat = document.createElement("canvas");
        flat.width = W; flat.height = H;
        const context = flat.getContext("2d"), image = context.createImageData(W, H);
        for (let y = 0; y < H; y++) image.data.set(pixels.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
        context.putImageData(image, 0, 0);
        result.png = flat.toDataURL("image/png");
    }
    if (frames) {
        const probe = new Uint8Array(4), times = [];
        for (let i = 0; i < frames; i++) {
            const start = performance.now();
            renderer.Render(scene, camera);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
            times.push(performance.now() - start);
        }
        result.times = times;
    }
    renderer.Dispose();
    return result;
};
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html" };
const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === "/") return response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
    const [base, rest] = path.startsWith("/baseline/") && baselineRoot ? [baselineRoot, path.slice("/baseline".length)] : [root, path];
    const file = normalize(join(base, rest));
    if (!file.startsWith(base)) return response.writeHead(403).end();
    try {
        response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(await readFile(file));
    } catch {
        response.writeHead(404).end();
    }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));

const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]; };
const timing = times => ({ p50: +percentile(times, 0.5).toFixed(2), p95: +percentile(times, 0.95).toFixed(2) });
const maxStep = (line, from, to) => {
    let step = 0;
    for (let i = 1; i < line.length; i++) if (line[i].x > from && line[i].x <= to) step = Math.max(step, Math.abs(line[i].luma - line[i - 1].luma));
    return +step.toFixed(1);
};
const browser = await playwright.chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let failed = false;
const fail = message => { console.error(`FAIL: ${message}`); failed = true; };
try {
    const page = await browser.newPage();
    page.on("pageerror", error => fail(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready);
    const run = options => page.evaluate(value => window.run(value), { engine: "", ...options });

    // 1. Byte-identical frames without scene-reading water.
    const identity = {};
    if (baselineRoot) {
        for (const water of ["none", "plain"]) for (const hdr of [false, true]) {
            const ours = await run({ water, hdr }), theirs = await run({ water, hdr, engine: "/baseline" });
            const key = `${water}${hdr ? "-hdr" : ""}`;
            identity[key] = ours.hash === theirs.hash;
            if (ours.hash !== theirs.hash) fail(`${key}: ${ours.hash} != baseline ${theirs.hash}`);
            if (ours.sceneCopies !== 0) fail(`${key}: ${ours.sceneCopies} scene copies`);
        }
    }

    // 2. The G16 path: LDR (offscreen frame, then FXAA: the default since #113) and HDR, no GL error, deterministic.
    const depth = await run({ water: "depth" });
    const again = await run({ water: "depth" });
    const depthHdr = await run({ water: "depth", hdr: true });
    for (const [name, result] of Object.entries({ depth, depthHdr })) {
        if (result.glError !== 0) fail(`${name}: GL error ${result.glError}`);
        if (result.sceneCopies !== 1) fail(`${name}: ${result.sceneCopies} scene copies`);
    }
    if (depth.hash !== again.hash) fail("the G16 frame is not deterministic");

    // 3. Shore continuity along the line across the waterline (x = 5), foam off (the foam band
    //    along the shore is a look of its own): the depth-absorbed water vs plain water.
    const absorbed = await run({ water: "depth", extra: { foam: 0 }, line: true });
    const plain = await run({ water: "plain", extra: { foam: 0 }, line: true });
    const shore = {
        depthMaxStepAtShore: maxStep(absorbed.line, 4.5, 5.5), plainMaxStepAtShore: maxStep(plain.line, 4.5, 5.5),
        depthMaxStepUnderwater: maxStep(absorbed.line, 1, 4.95),
        depthLumaAt: Object.fromEntries([1, 2, 3, 4, 4.5, 4.9, 5, 5.1, 6].map(x => [x, +absorbed.line.find(s => Math.abs(s.x - x) < 0.026).luma.toFixed(1)])),
    };
    if (!(shore.depthMaxStepAtShore <= 12)) fail(`shore step ${shore.depthMaxStepAtShore} / 255 > 12`);

    // 4. Water3D planar reflection: the reflection pass, counted by the profiler.
    const reflect = await run({ water: "reflect", profile: true, png: Boolean(out) });
    if (reflect.glError !== 0) fail(`reflect: GL error ${reflect.glError}`);
    if (!reflect.reflection || !(reflect.passes?.reflection?.drawCalls > 0)) fail(`no reflection pass: ${JSON.stringify(reflect.passes)}`);
    if (out && reflect.png) {
        await mkdir(out, { recursive: true });
        const bytes = Buffer.from(reflect.png.split(",")[1], "base64");
        await writeFile(join(out, "water-reference.png"), bytes);
        reflect.pngSha256 = createHash("sha256").update(bytes).digest("hex");
    }

    // 5. Cost (60 frames each).
    const cost = {};
    for (const water of ["none", "plain", "depth", "reflect"]) cost[water] = timing((await run({ water, frames: 60 })).times);
    const costHdr = {};
    for (const water of ["none", "depth"]) costHdr[water] = timing((await run({ water, hdr: true, frames: 60 })).times);

    console.log(JSON.stringify({
        renderer: depth.renderer, size: "1280x720", baseline: baselineRoot, identicalToBaseline: identity,
        shore, reflectionPass: reflect.passes?.reflection, referenceFrame: { hash: reflect.hash, png: out ? join(out, "water-reference.png") : null, pngSha256: reflect.pngSha256 ?? null },
        frameMs: { ldr: cost, hdr: costHdr },
        deltaMs: {
            g16OverPlain: +(cost.depth.p50 - cost.plain.p50).toFixed(2),
            reflectionPass: +(cost.reflect.p50 - cost.depth.p50).toFixed(2),
            waterOverNone: +(cost.depth.p50 - cost.none.p50).toFixed(2),
            hdrG16OverNone: +(costHdr.depth.p50 - costHdr.none.p50).toFixed(2),
        },
    }, null, 2));
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "water-check: FAIL" : "water-check: PASS");
process.exit(failed ? 1 : 0);
