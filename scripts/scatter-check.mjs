#!/usr/bin/env node
// SC1-11 / SC1-12 real-GL check of Scatter3D in headless Chromium (WebGL2):
//   - 10k instances of 2 variants (a tree of 2 parts and a rock of 1 part) with wind, alpha test
//     and shadows compile and draw (GF_INSTANCED + GF_WIND + GF_ALPHA_TEST, no GL error, pixels
//     covered);
//   - draws = variants x parts in the colour pass (3), plus one per casting part in the shadow pass;
//   - cost: wall time per frame (readPixels-synchronised, an upper bound on software GL) of the
//     same scene with and without the scatter layer, p50 / p95 over 60 frames (SwiftShader in CI
//     containers: CPU rasterisation, not a GPU budget).
//   - SC1-12 (per-instance culling, I2, and screen-size LOD with hysteresis, I3): 10k and 100k
//     instances with `cull: false` (every instance, the SC1-11 behaviour), `cull: true` and cull +
//     variant `lods`: frame p50 / p95, instances and triangles drawn by the colour pass, draws, and
//     the CPU cost of culling + LOD per frame (`instanceStats.cullMs`, uploads excluded);
//   - culling never changes a pixel: an orbit of camera poses renders byte-identical with culling
//     on and off (shadows included), so nothing pops in or out at the frustum edges;
//   - LOD does not pop: along a dolly in and out every instance changes level at most once per
//     threshold each way, and a camera hovering on a threshold flips nothing with hysteresis
//     (but does without);
//   - the PR #49 WebGPU swarm (4,096 spheres, 1920 x 1080) culled in real GL: colour instances.
//   - `noScatterHash` / `instancedHash`: pixel hashes of a scene without scatter and of a plain
//     InstancedMesh (no culling), to compare with another checkout (SCATTER_CHECK_ROOT=<engine dir>
//     serves that checkout's src; the default is this one).
//
//   node scripts/scatter-check.mjs   (needs Playwright; skips with exit code 0 without it)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.env.SCATTER_CHECK_ROOT ? normalize(process.env.SCATTER_CHECK_ROOT) : join(dirname(fileURLToPath(import.meta.url)), "..");
const QUICK = process.env.SCATTER_CHECK_ROOT !== undefined; // another checkout: only the identity hashes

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
const crown = () => new E.Transform3D({ position: [0, 1.4, 0], scale: [1, 1.4, 1] }).GetMatrix();
function variants(lods = false) {
    const tree = { parts: [{ geometry: E.PrimitiveMesh.Cube(0.25), material: material([0.35, 0.22, 0.12]) },
                  { geometry: E.PrimitiveMesh.Sphere(0.7, { widthSegments: 12, heightSegments: 8 }), material: material([0.15, 0.45, 0.12]), matrix: crown() }] };
    const rock = { parts: [{ geometry: E.PrimitiveMesh.Sphere(0.4, { widthSegments: 10, heightSegments: 6 }), material: material([0.45, 0.43, 0.4]) }] };
    if (lods) {
        // Tree: 192-triangle crown, then 40, then 12 without the trunk, then nothing; rock: 120, 24, nothing.
        tree.lods = [
            { parts: [{ geometry: E.PrimitiveMesh.Cube(0.25), material: material([0.35, 0.22, 0.12]) },
                      { geometry: E.PrimitiveMesh.Sphere(0.7, { widthSegments: 6, heightSegments: 4 }), material: material([0.15, 0.45, 0.12]), matrix: crown() }], screenSize: 0.06 },
            { parts: [{ geometry: E.PrimitiveMesh.Sphere(0.7, { widthSegments: 4, heightSegments: 3 }), material: material([0.15, 0.45, 0.12]), matrix: crown() }], screenSize: 0.025 },
            { parts: [], screenSize: 0.006 },
        ];
        rock.lods = [
            { parts: [{ geometry: E.PrimitiveMesh.Sphere(0.4, { widthSegments: 4, heightSegments: 3 }), material: material([0.45, 0.43, 0.4]) }], screenSize: 0.02 },
            { parts: [], screenSize: 0.006 },
        ];
        // "lod0": the same chains with thresholds no instance reaches (everything stays at LOD0).
        if (lods === "lod0") for (const variant of [tree, rock]) for (const level of variant.lods) level.screenSize *= 1e-4;
    }
    return [tree, rock];
}

// Wind sways with performance.now() without an Environment: pixel hashes freeze the clock.
const realNow = performance.now.bind(performance);
let frozen = null;
performance.now = () => frozen ?? realNow();
let current = null;
window.run = ({ freeze = null, count, scatter: withScatter, frames = 1, wind = true, alphaTest = 0.5, cull = false, lods = false, size = 200, camera: eye = [0, 45, 120], instanced = false }) => {
    errors.length = 0;
    frozen = freeze;
    const canvas = document.createElement("canvas");
    canvas.width = 1280; canvas.height = 720;
    const renderer = new E.WebGL3DRenderer(canvas, { antialias: false, assets: null, autoResize: false });
    const scene = new E.Scene3D({ backgroundColor: [0, 0, 0, 1] });
    scene.Add(new E.DirectionalLight({ direction: [-0.3, -1, -0.2], intensity: 2, castShadow: true }));
    const ground = new E.Mesh({ geometry: E.PrimitiveMesh.Plane(size * 1.2, size * 1.2), material: material([0.3, 0.3, 0.25]) });
    scene.Add(ground);
    let layer = null;
    if (withScatter) {
        layer = new E.Scatter3D({ instances: instances(count, 7, size), variants: variants(lods), wind, alphaTest, cull });
        for (const mesh of layer.meshes) scene.Add(mesh);
    }
    if (instanced) {
        const batch = new E.InstancedMesh({ geometry: E.PrimitiveMesh.Cube(1), material: material([0.6, 0.3, 0.2]), capacity: 64 });
        for (let i = 0; i < 64; i++) batch.Add(new E.Transform3D({ position: [(i % 8 - 3.5) * 6, 1, (Math.floor(i / 8) - 3.5) * 6], rotation: [0, i, 0] }).GetMatrix(), [1, 0.5 + (i % 3) * 0.25, 1, 1]);
        scene.Add(batch);
    }
    const camera = new E.PerspectiveCamera({ position: eye, target: [0, 0, 0], aspect: 1280 / 720, near: 0.5, far: 400 });
    const gl = renderer.gl;
    current = { renderer, scene, camera, layer };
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
    const probe = new Uint8Array(4), times = [], cullMs = [];
    for (let i = 0; i < frames; i++) {
        const start = performance.now();
        renderer.Render(scene, camera);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
        times.push(performance.now() - start);
        cullMs.push(renderer.instanceStats?.cullMs ?? 0);
    }
    return { glError: gl.getError(), errors: [...errors], stats, meshes: layer?.meshes.length ?? 0, drawn: layer?.drawn ?? 0,
        hash: layer ? E.Scatter3D.Hash(layer.data) : null, green, mean: mean.map(Math.round), times, cullMs,
        pixelHash: fnv(pixels), lodCounts: layer ? [...new Set(layer.meshes.map(m => m.lod).filter(Boolean))].map(lod => [...lod.counts]) : [],
        renderer: gl.getParameter(gl.RENDERER) };
};

function fnv(bytes) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
    return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Pixels of the current layer from each camera position (full frame, shadows on). */
window.orbit = positions => {
    const { renderer, scene, camera } = current, gl = renderer.gl, pixels = new Uint8Array(1280 * 720 * 4);
    return positions.map(position => {
        camera.SetPosition(...position); camera.UpdateView();
        renderer.Render(scene, camera);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, 1280, 720, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return { hash: fnv(pixels), instances: renderer.stats.instances };
    });
};

/**
 * LOD popping along a dolly: per instance of the tree variant, its level sequence (levels only
 * logged when they change), and the level changes of a camera hovering +-0.5% around one spot
 * (after one visit to each end).
 */
window.sweep = ({ path, hover }) => {
    const { renderer, scene, camera, layer } = current;
    const lod = layer.meshes[0].lod, history = [];
    let frames = 0;
    for (const position of path) {
        camera.SetPosition(...position); camera.UpdateView();
        renderer.Render(scene, camera); frames++;
        lod.levels.forEach((level, i) => { const h = history[i] ??= []; if (h.at(-1) !== level) h.push(level); });
    }
    let backAndForth = 0, changes = 0;
    const turn = path.length / 2;
    // The path goes in then out: a level sequence may fall (finer) then rise (coarser), never zig-zag.
    for (const levels of history) {
        changes += levels.length - 1;
        const low = levels.indexOf(Math.min(...levels));
        for (let k = 1; k < levels.length; k++) if (k <= low ? levels[k] > levels[k - 1] : levels[k] < levels[k - 1]) { backAndForth++; break; }
    }
    const flips = [];
    for (const hysteresis of [lod.hysteresis, 0]) {
        const saved = lod.hysteresis;
        lod.hysteresis = hysteresis;
        // Settle at the spot and at both ends of the hover once: what changes after that is a flip.
        for (const k of [1, 0.995, 1.005]) { camera.SetPosition(...hover.map(v => v * k)); camera.UpdateView(); renderer.Render(scene, camera); }
        let total = 0;
        for (let f = 0; f < 30; f++) {
            camera.SetPosition(...hover.map(v => v * (f % 2 ? 1.005 : 0.995))); camera.UpdateView();
            renderer.Render(scene, camera);
            total += lod.changes;
        }
        lod.hysteresis = saved;
        flips.push(total);
    }
    return { frames, instances: history.length, changes, backAndForth, hoverFlips: { hysteresis: flips[0], none: flips[1] } };
};

/** The PR #49 mesh studio swarm at 1920 x 1080, culled: colour-pass instances and the LOD bins. */
window.swarm = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1920; canvas.height = 1080;
    const renderer = new E.WebGL3DRenderer(canvas, { antialias: false, assets: null, autoResize: false });
    const scene = new E.Scene3D({ backgroundColor: [0, 0, 0, 1] });
    scene.Add(new E.DirectionalLight({ direction: [0.9, -1.3, -0.55], castShadow: true, shadowDistance: 14 }));
    const geometries = [32, 16, 8].map(w => E.PrimitiveMesh.Sphere(1, { widthSegments: w, heightSegments: w * 3 / 4 }));
    const camera = new E.PerspectiveCamera({ position: [3.65, 2.87, 6.7], target: [0, 1.15, 0], fov: 44, near: 0.1, far: 85 });
    camera.SetPosition(7, 7.8, 13.2); camera.UpdateProjection(1920 / 1080);
    const lod = new E.InstanceLod({ screenSizes: [11, 24].map(d => 0.24 * camera.projectionMatrix[5] / d) });
    const meshes = geometries.map((geometry, level) => new E.InstancedMesh({ geometry, material: material([0.5, 0.6, 0.9]), capacity: 4096, cullInstances: true, lod, lodLevel: level }));
    for (let i = 0; i < 4096; i++) {
        const m = new E.Transform3D({ position: [(i % 64 - 31.5) * 0.72, 0.42 + 0.26 * Math.sin(i * 1.7), (Math.floor(i / 64) - 31.5) * 0.72], scale: [0.24, 0.24, 0.24] }).GetMatrix();
        for (const mesh of meshes) mesh.Add(m);
    }
    lod.SetSpheres(new E.InstanceCuller().Spheres(meshes[0]).spheres.slice());
    for (const mesh of meshes) scene.Add(mesh);
    renderer.Render(scene, camera);
    return { colorInstances: renderer.stats.instances, lodBins: [...lod.counts], glError: renderer.gl.getError() };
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
    const identity = {
        noScatterHash: (await page.evaluate(() => window.run({ freeze: 1000, scatter: false }))).pixelHash,
        instancedHash: (await page.evaluate(() => window.run({ freeze: 1000, scatter: false, instanced: true }))).pixelHash,
        // 10k scatter with culling off (the SC1-11 behaviour; a checkout without `cull` ignores it).
        scatterCullOffHash: (await page.evaluate(() => window.run({ freeze: 1000, count: 10000, scatter: true, cull: false }))).pixelHash,
    };
    if (!QUICK) {
        // Culling on, and culling + LOD chains whose thresholds keep every instance at LOD0.
        identity.scatterCullOnHash = (await page.evaluate(() => window.run({ freeze: 1000, count: 10000, scatter: true, cull: true }))).pixelHash;
        identity.scatterLod0Hash = (await page.evaluate(() => window.run({ freeze: 1000, count: 10000, scatter: true, cull: true, lods: "lod0" }))).pixelHash;
        if (identity.scatterCullOnHash !== identity.scatterCullOffHash) fail("culling changed the frame hash");
        if (identity.scatterLod0Hash !== identity.scatterCullOffHash) fail("cull + LOD at LOD0 changed the frame hash");
    }
    if (QUICK) {
        console.log(JSON.stringify({ root, identity }, null, 2));
        process.exit(0);
    }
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
    const ms = values => ({ p50: +percentile(values, 0.5).toFixed(2), p95: +percentile(values, 0.95).toFixed(2) });
    // SC1-12: the same layer with culling, then culling + LOD; 100k over 600 x 600 (the same density).
    const sc112 = {};
    for (const [count, size, frames] of [[10000, 200, 60], [100000, 600, 12]]) {
        for (const mode of ["off", "cull", "cull+lod"]) {
            if (count === 10000 && mode === "off") { sc112[`${count} ${mode}`] = view; continue; }
            sc112[`${count} ${mode}`] = await page.evaluate(options => window.run(options),
                { count, size, scatter: true, frames, cull: mode !== "off", lods: mode === "cull+lod" });
        }
    }
    const rows = Object.fromEntries(Object.entries(sc112).map(([key, run]) => [key, {
        frameMs: ms(run.times), cullCpuMs: run.cullMs.some(Boolean) ? ms(run.cullMs) : null,
        colorInstances: run.stats.instances, triangles: run.stats.triangles, draws: run.stats.drawCalls, lodBins: run.lodCounts,
    }]));
    for (const [key, run] of Object.entries(sc112)) {
        if (run.glError !== 0 || run.errors.length) fail(`${key}: GL error ${run.glError} ${run.errors.join(" | ")}`);
    }
    if (!(rows["10000 cull"].colorInstances < rows["10000 off"].colorInstances)) fail("culling drew no fewer instances");
    if (!(rows["10000 cull+lod"].triangles < rows["10000 cull"].triangles)) fail("LOD drew no fewer triangles");
    // Culling changes no pixel, from any pose of an orbit (shadows on).
    const orbit = Array.from({ length: 8 }, (_, k) => [Math.sin(k * 0.8) * 110, 20 + k * 6, Math.cos(k * 0.8) * 110]);
    await page.evaluate(() => window.run({ freeze: 1000, count: 10000, scatter: true, cull: false }));
    const plain = await page.evaluate(positions => window.orbit(positions), orbit);
    await page.evaluate(() => window.run({ freeze: 1000, count: 10000, scatter: true, cull: true }));
    const culled = await page.evaluate(positions => window.orbit(positions), orbit);
    const sameFrames = plain.filter((frame, k) => frame.hash === culled[k].hash).length;
    if (sameFrames !== orbit.length) fail(`culling changed pixels in ${orbit.length - sameFrames} of ${orbit.length} orbit frames`);
    // LOD popping along a dolly in and out (60 + 60 frames), and on a hover.
    await page.evaluate(() => window.run({ count: 10000, scatter: true, cull: true, lods: true }));
    // The camera stays beyond the field (z > 100 >= every instance's z), so each instance's
    // distance only falls on the way in and only rises on the way out.
    const dolly = Array.from({ length: 60 }, (_, k) => [0, 20, 105 + k * 5]);
    const sweep = await page.evaluate(options => window.sweep(options), { path: [...dolly.slice().reverse(), ...dolly], hover: [0, 30, 130] });
    if (sweep.backAndForth) fail(`${sweep.backAndForth} instances switched level back and forth along the dolly`);
    if (sweep.hoverFlips.hysteresis !== 0) fail(`hovering flipped ${sweep.hoverFlips.hysteresis} levels with hysteresis`);
    const swarm = await page.evaluate(() => window.swarm());
    if (Math.abs(swarm.colorInstances - 1887) > 19) fail(`swarm colour instances ${swarm.colorInstances} vs WebGPU 1887`);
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
        sc112: rows,
        cullingPixelIdentical: { frames: orbit.length, identical: sameFrames, instances: culled.map(frame => frame.instances), all: plain.map(frame => frame.instances) },
        lodSweep: sweep,
        pr49Swarm: { colorInstances: swarm.colorInstances, lodLevelsOfAll4096: swarm.lodBins, glError: swarm.glError, webgpuColor: 1887 },
        identity,
    }, null, 2));
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "scatter-check: FAIL" : "scatter-check: PASS");
process.exit(failed ? 1 : 0);
