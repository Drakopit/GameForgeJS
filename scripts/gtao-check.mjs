// Real-browser checks of G7: GTAO ambient occlusion at half resolution (`ao` on WebGL3DRenderer).
//
//   node scripts/gtao-check.mjs [--size 1280x720] [--frames 15] [--baseline <engine dir>] [--out dir] [--sections 1,2,3,4,5]
//
// 1. Off = identical: no `ao`, `ao: false`, `ao: null`, `{ enabled: false }` and `{ intensity: 0 }`
//    draw byte-identical frames (LDR, HDR ACES, HDR + bloom + FXAA) of the showcase scene. With
//    `--baseline` (a checkout of the engine before G7, e.g. `git archive origin/master src`) the
//    same frames drawn by that engine must match too (SHA-256 of the pixels printed). And direct
//    light is not occluded: without ambient light, the frame with `ao` is the frame without it.
// 2. Corner (L-shaped box, ambient light only, white): the visibility read from the frame on the
//    floor and on the wall at distances 0.02–1.5 × radius from the 90° edge, against a ray-traced
//    reference (cosine-weighted rays against the two faces; occluded when they hit within the
//    radius, weighted by the same linear falloff). Gate: ±10% at the corner (≤ 0.1 × radius) and on
//    the open floor, hard falloff; the default falloff is reported.
// 3. Halos: foreground objects (a cube, an L with a dark inner corner) in front of a far wall. A
//    background pixel darkened by more than 3 levels must lie within 2 px of the foreground, and a
//    foreground pixel must not change by more than 3 levels (against the same frame without the
//    wall) further than 2 px from the background.
// 4. Showcase before / after (corners, steps, pillars, alpha-tested grass with wind): PNGs with --out.
// 5. Cost: median CPU-observed frame time (Render + a 1-pixel readPixels) of the showcase with
//    `ao` off and on (low / medium / high). Headless Chromium uses SwiftShader (a software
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
const FRAMES = Number(option("frames", 15));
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
    console.log("gtao-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as G7 from "/src/3d/index.js";
const engines = { current: G7 };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");

const T = (E, position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });

/** A 64×64 grass-blade texture (alpha cut-out). */
function grassTexture(E) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const g = canvas.getContext("2d");
    for (let i = 0; i < 9; i++) {
        const x = 6 + i * 6.5, lean = ((i * 7) % 5 - 2) * 3;
        g.fillStyle = i % 2 ? "#5f8f3a" : "#77a444";
        g.beginPath(); g.moveTo(x - 2.5, 64); g.lineTo(x + 2.5, 64); g.lineTo(x + lean, 6 + (i * 13) % 20); g.closePath(); g.fill();
    }
    return new E.Texture(canvas);
}

/**
 * Scenes. "showcase": a courtyard of walls, steps, pillars, crates and tufts of alpha-tested grass
 * swaying in the wind, lit by a sun, hemisphere and ambient light. "corner": an L-shaped box (floor
 * and wall slabs) lit by white ambient light only. "halo": a cube and an L floating 9 units in
 * front of a wall (white ambient only; foreground albedo (1, 0.5, 1)).
 * extra: { ambient: false } drops the ambient lights; { wall: false } the halo scene's far wall.
 */
function build(E, kind, extra = {}) {
    const scene = new E.Scene3D();
    const M = (color, options = {}) => new E.StandardMaterial({ albedoColor: color, roughness: 0.9, ...options });
    const cube = E.PrimitiveMesh.Cube(1);
    if (kind === "corner") {
        scene.backgroundColor = [0, 0, 0, 1];
        scene.Add(new E.AmbientLight({ color: [1, 1, 1], intensity: 1 }));
        const white = M([1, 1, 1, 1], { roughness: 1 });
        scene.Add(new E.Mesh({ geometry: cube, material: white, transform: T(E, [2, -0.25, 0], [4, 0.5, 6]) }));
        scene.Add(new E.Mesh({ geometry: cube, material: white, transform: T(E, [-0.25, 1.5, 0], [0.5, 3.5, 6]) }));
        const view = { position: [2.6, 1.9, 2.2], target: [0.45, 0.35, 0], near: 0.05, far: 50 };
        return { scene, camera: extra.ortho ? new E.OrthographicCamera({ ...view, viewHeight: 2.2 }) : new E.PerspectiveCamera({ ...view, fov: 50 }) };
    }
    if (kind === "halo") {
        scene.backgroundColor = [0, 0, 0, 1];
        scene.Add(new E.AmbientLight({ color: [1, 1, 1], intensity: 1 }));
        if (extra.wall !== false) scene.Add(new E.Mesh({ geometry: cube, material: M([1, 1, 1, 1]), transform: T(E, [0, 0, -10], [30, 20, 1]) }));
        const front = M([1, 0.5, 1, 1]);
        scene.Add(new E.Mesh({ geometry: cube, material: front, transform: T(E, [-1.6, 0.2, 0], [1.4, 1.4, 1.4], [0.3, 0.6, 0]) }));
        // An L (floor and back plates) whose inner corner reaches its silhouette.
        scene.Add(new E.Mesh({ geometry: cube, material: front, transform: T(E, [1.6, -0.6, 0], [1.6, 0.25, 1.6]) }));
        scene.Add(new E.Mesh({ geometry: cube, material: front, transform: T(E, [1.6, 0.15, -0.68], [1.6, 1.5, 0.25]) }));
        return { scene, camera: new E.PerspectiveCamera({ position: [0, 1.2, 5], target: [0, 0, 0], fov: 45, near: 0.1, far: 100 }) };
    }
    // showcase
    scene.backgroundColor = [0.62, 0.72, 0.86, 1];
    // A frozen environment state (the wind's clock and force), so every frame is the same.
    scene.environment = { state: { time: 3.7, phase: 0.5, sunDirection: [-0.55, -1, -0.35], sunLight: [0.9, 0.9, 0.9], wind: [0.8, 0, 0.4, 0.3], wetness: 0 } };
    scene.Add(new E.DirectionalLight({ direction: [-0.55, -1, -0.35], intensity: 0.9, castShadow: true, shadowDistance: 24 }));
    // { ambient: false }: no ambient at all (an explicit 0: a scene without AmbientLight gets an implicit 0.12).
    scene.Add(new E.AmbientLight({ intensity: extra.ambient === false ? 0 : 0.3 }));
    if (extra.ambient !== false) scene.Add(new E.HemisphereLight({ skyColor: [0.62, 0.72, 0.9], groundColor: [0.3, 0.27, 0.2], intensity: 0.6 }));
    const stone = M([0.62, 0.6, 0.56, 1]), dark = M([0.42, 0.4, 0.38, 1]), wood = M([0.5, 0.36, 0.22, 1]);
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(60, 60), material: M([0.36, 0.42, 0.27, 1]), transform: T(E, [0, 0, 0]) }));
    // Walls meeting at a corner, with buttresses.
    scene.Add(new E.Mesh({ geometry: cube, material: stone, transform: T(E, [0, 1.5, -6], [14, 3, 0.6]) }));
    scene.Add(new E.Mesh({ geometry: cube, material: stone, transform: T(E, [-7, 1.5, -1], [0.6, 3, 10]) }));
    for (let i = 0; i < 4; i++) scene.Add(new E.Mesh({ geometry: cube, material: dark, transform: T(E, [-4 + i * 3, 1.2, -5.4], [0.7, 2.4, 0.6]) }));
    // Steps against the wall.
    for (let i = 0; i < 4; i++) scene.Add(new E.Mesh({ geometry: cube, material: stone, transform: T(E, [3.5, (i + 1) * 0.2, -5.45 + (3 - i) * 0.5], [3, (i + 1) * 0.4, 0.5]) }));
    // Pillars and crates.
    for (let i = 0; i < 3; i++) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.45), material: dark, transform: T(E, [-3 + i * 2.2, 0.45, -1.2]) }));
    for (const [x, z, s, r] of [[-5.6, -4.6, 1, 0.2], [-4.6, -4.7, 0.8, 0.5], [-5.3, -3.7, 0.7, 1.1], [1.5, 0.8, 0.9, 0.3]])
        scene.Add(new E.Mesh({ geometry: cube, material: wood, transform: T(E, [x, s / 2, z], [s, s, s], [0, r, 0]) }));
    // Grass: tufts of crossed alpha-tested quads (four facings each), swaying.
    const grass = new E.InstancedMesh({ geometry: E.PrimitiveMesh.Plane(0.7, 0.5), capacity: 512,
        material: M([1, 1, 1, 1], { albedoMap: grassTexture(E), alphaTest: 0.5, wind: { amplitude: 0.04, frequency: 1.2, height: 0.5, flutter: 0.01 } }) });
    for (let i = 0; i < 90; i++) {
        const x = Math.sin(i * 12.9898) * 6.2 - 0.6, z = Math.cos(i * 4.1414) * 3.6 - 1.6;
        // The plane (XZ, facing +Y) stood up with its +Z edge on top, facing the yaw (column-major).
        for (let f = 0; f < 4; f++) {
            const yaw = i * 0.7 + f * Math.PI / 2, c = Math.cos(yaw), s = Math.sin(yaw);
            grass.Add([c, 0, -s, 0, s, 0, c, 0, 0, 1, 0, 0, x, 0.25, z, 1]);
        }
    }
    scene.Add(grass);
    return { scene, camera: new E.PerspectiveCamera({ position: [4.2, 3.1, 6.2], target: [-1.2, 0.6, -2.6], fov: 55, near: 0.1, far: 200 }) };
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

/** Canvas pixel (bottom-up, continuous) of a world point. */
function project(camera, w, width, height) {
    const v = camera.viewMatrix, p = camera.projectionMatrix;
    const view = [0, 1, 2].map(r => v[r] * w[0] + v[4 + r] * w[1] + v[8 + r] * w[2] + v[12 + r]);
    const x = view[0], y = view[1], z = view[2];
    const cx = p[0] * x + p[4] * y + p[8] * z + p[12], cy = p[1] * x + p[5] * y + p[9] * z + p[13], cw = p[3] * x + p[7] * y + p[11] * z + p[15];
    return [(cx / cw * 0.5 + 0.5) * width, (cy / cw * 0.5 + 0.5) * height];
}

/** Renders one frame; the canvas pixels (base64, bottom-up rows) and the canvas pixel of each world point in \`points\`. */
window.frame = ({ engine = "current", kind, extra = {}, width, height, options = {}, points = [] }) => {
    const E = engines[engine];
    if (!E) throw new Error("no " + engine + " engine");
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const { scene, camera } = build(E, kind, extra);
    camera.aspect = width / height;
    renderer.Render(scene, camera);
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const result = { pixels: encode(pixels), stats: { ...renderer.stats }, targets: [...renderer.renderTargets.keys()], warnings: [...renderer.warnings ?? []],
        projected: points.map(point => project(camera, point, width, height)),
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), error: gl.getError() };
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
};

/** Median ms of a frame (Render + a 1-pixel readback that waits for the GPU) after a warm-up. */
window.time = ({ kind, extra = {}, width, height, options = {}, frames = 15 }) => {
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
const sha = data => createHash("sha256").update(data).digest("hex");

/**
 * Ray-traced reference visibility of a point of the L corner: `steps`² cosine-weighted rays
 * (stratified: a uniform grid over the unit disk, lifted to the hemisphere) against the floor face
 * (y = 0, x ∈ [0, 4], z ∈ [-3, 3]) and the wall face (x = 0, y ∈ [0, 3.25], z ∈ [-3, 3]). A ray
 * that hits at distance t is occluded with weight clamp((radius − t) / (falloff × radius), 0, 1).
 */
function referenceVisibility(point, normal, radius, falloff, steps = 400) {
    const [nx, ny, nz] = normal;
    // Tangent frame around the normal.
    const t1 = Math.abs(ny) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const b = [ny * t1[2] - nz * t1[1], nz * t1[0] - nx * t1[2], nx * t1[1] - ny * t1[0]];
    const bl = Math.hypot(...b); b[0] /= bl; b[1] /= bl; b[2] /= bl;
    const t = [b[1] * nz - b[2] * ny, b[2] * nx - b[0] * nz, b[0] * ny - b[1] * nx];
    let occluded = 0, count = 0;
    for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
        const u = (i + 0.5) / steps * 2 - 1, v = (j + 0.5) / steps * 2 - 1;
        if (u * u + v * v >= 1) continue;
        count++;
        const h = Math.sqrt(1 - u * u - v * v);
        const d = [t[0] * u + b[0] * v + nx * h, t[1] * u + b[1] * v + ny * h, t[2] * u + b[2] * v + nz * h];
        let hit = Infinity;
        if (d[1] < -1e-9) { const s = -point[1] / d[1], x = point[0] + d[0] * s, z = point[2] + d[2] * s; if (s > 1e-6 && x >= 0 && x <= 4 && Math.abs(z) <= 3) hit = Math.min(hit, s); }
        if (d[0] < -1e-9) { const s = -point[0] / d[0], y = point[1] + d[1] * s, z = point[2] + d[2] * s; if (s > 1e-6 && y >= 0 && y <= 3.25 && Math.abs(z) <= 3) hit = Math.min(hit, s); }
        if (hit < Infinity) occluded += Math.min(Math.max((radius - hit) / (falloff * radius), 0), 1);
    }
    return 1 - occluded / count;
}
/** The analytic visibility of a point at distance a·radius from an infinite perpendicular plane (hard radius). */
const analytic = a => a >= 1 ? 1 : 1 - (Math.acos(a) - a * Math.sqrt(1 - a * a)) / Math.PI;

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

/** For every pixel, the distance (px, Chebyshev, capped at `cap`) to the nearest pixel where `mask` is true. */
function distanceTo(mask, width, height, cap = 64) {
    const distance = new Float32Array(width * height).fill(cap);
    for (let p = 0; p < mask.length; p++) if (mask[p]) distance[p] = 0;
    for (let pass = 0; pass < cap; pass++) {
        let changed = false;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const p = y * width + x;
            let best = distance[p];
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const xx = x + dx, yy = y + dy;
                if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
                best = Math.min(best, distance[yy * width + xx] + 1);
            }
            if (best < distance[p]) { distance[p] = best; changed = true; }
        }
        if (!changed) break;
    }
    return distance;
}

let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error" || (message.type() === "warning" && !message.text().includes("GPU stall due to ReadPixels"))) errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/${BASELINE ? "?baseline" : ""}`);
    await page.waitForFunction(() => window.ready === true);
    const engines = await page.evaluate(() => window.engines);
    if (BASELINE && !engines.includes("baseline")) throw new Error(`--baseline ${BASELINE}: src/3d/index.js did not load`);
    const frame = options => page.evaluate(o => window.frame(o), { width: WIDTH, height: HEIGHT, ...options });
    const save = async (name, pixels, width = WIDTH, height = HEIGHT) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, width, height)); } };

    console.log(`gtao-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. ao off = identical frames${BASELINE ? ` (and = the engine at ${BASELINE})` : ""}; direct light is not occluded`);
        for (const [name, options] of [["LDR", {}], ["HDR ACES", { hdr: true, outputTransform: "aces-fit-srgb" }], ["HDR + bloom + FXAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }]]) {
            const plain = await frame({ kind: "showcase", options });
            if (name === "LDR") console.log(`  ${plain.renderer} (UNMASKED_RENDERER_WEBGL)`);
            const reference = sha(bytes(plain.pixels));
            const offs = [];
            for (const ao of [false, null, { enabled: false }, { intensity: 0 }]) {
                const off = await frame({ kind: "showcase", options: { ...options, ao } });
                offs.push(sha(bytes(off.pixels)) === reference && !off.targets.includes("ao"));
            }
            gate(`${name}: ao false / null / { enabled: false } / { intensity: 0 }`, offs.every(Boolean) && !plain.targets.includes("ao"), `sha256 ${reference.slice(0, 16)}; same: ${offs.join(", ")}`);
            if (BASELINE) {
                const before = sha(bytes((await frame({ engine: "baseline", kind: "showcase", options })).pixels));
                gate(`${name}: = baseline engine`, before === reference, `sha256 ${reference.slice(0, 16)} vs ${before.slice(0, 16)}`);
            }
        }
        const direct = await frame({ kind: "showcase", extra: { ambient: false } });
        const directAo = await frame({ kind: "showcase", extra: { ambient: false }, options: { ao: { intensity: 2 } } });
        gate("no ambient light: ao on = ao off (direct light not occluded)", sha(bytes(direct.pixels)) === sha(bytes(directAo.pixels)) && directAo.stats.ao === 1,
            `sha256 ${sha(bytes(direct.pixels)).slice(0, 16)} vs ${sha(bytes(directAo.pixels)).slice(0, 16)}; stats.ao ${directAo.stats.ao}`);
    }

    if (SECTIONS.has(2)) {
        const radius = 1;
        console.log(`2. L-shaped corner, ambient only: visibility from the frame vs ray-traced reference (radius ${radius}, quality high)`);
        const distances = [0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5];
        const points = [...distances.map(d => [d, 0, 0]), ...distances.map(d => [0, d, 0])];
        for (const [falloff, ortho] of [[0.01, false], [0.01, true], [0.6, false]]) {
            const result = await frame({ kind: "corner", extra: { ortho }, options: { aa: "none", ao: { radius, falloff, quality: "high", intensity: 1 } }, points });
            const pixels = bytes(result.pixels);
            const rows = [];
            let worstCorner = 0, worstOpen = 0;
            points.forEach((point, i) => {
                const [px, py] = result.projected[i];
                const x = Math.min(WIDTH - 1, Math.max(0, Math.floor(px))), y = Math.min(HEIGHT - 1, Math.max(0, Math.floor(py)));
                const value = pixels[(y * WIDTH + x) * 4] / 255;
                const floor = i < distances.length, d = distances[i % distances.length];
                // The pixel's own point (its centre may sit off the sampled one): offset along the face.
                const reference = referenceVisibility(point, floor ? [0, 1, 0] : [1, 0, 0], radius, falloff);
                const error = (value - reference) / reference;
                if (d <= 0.1) worstCorner = Math.max(worstCorner, Math.abs(error));
                if (d >= 1.5) worstOpen = Math.max(worstOpen, Math.abs(error));
                rows.push(`${floor ? "floor" : "wall "} ${d.toFixed(2)}: frame ${value.toFixed(3)}, reference ${reference.toFixed(3)}${falloff < 0.05 ? ` (analytic ${analytic(d / radius).toFixed(3)})` : ""}, ${(error * 100).toFixed(1)}% @ px ${x},${y}`);
            });
            console.log(`  falloff ${falloff}, ${ortho ? "orthographic" : "perspective"} camera:`);
            for (const row of rows) console.log(`    ${row}`);
            if (falloff < 0.05) {
                const camera = ortho ? "orthographic" : "perspective";
                gate(`${camera}: corner (≤ 0.1 × radius from the edge) within ±10% of the reference`, worstCorner <= 0.1, `worst ${(worstCorner * 100).toFixed(1)}%`);
                gate(`${camera}: open floor / wall (1.5 × radius) within ±10% (no self-occlusion)`, worstOpen <= 0.1, `worst ${(worstOpen * 100).toFixed(1)}%`);
            } else console.log(`    (reported) corner worst ${(worstCorner * 100).toFixed(1)}%, open ${(worstOpen * 100).toFixed(1)}%`);
            await save(`corner-falloff${falloff}${ortho ? "-ortho" : ""}`, pixels);
        }
    }

    if (SECTIONS.has(3)) {
        console.log("3. halos at depth edges (foreground 9 units in front of a wall; radius 1, medium)");
        const options = { aa: "none", ao: { radius: 1, quality: "medium" } };
        const withWall = bytes((await frame({ kind: "halo", options })).pixels);
        const noWall = bytes((await frame({ kind: "halo", options, extra: { wall: false } })).pixels);
        const n = WIDTH * HEIGHT;
        // Foreground: albedo (1, 0.5, 1) → green about half of red; background wall: grey (R = G).
        const foreground = new Uint8Array(n), background = new Uint8Array(n);
        for (let p = 0; p < n; p++) {
            const r = withWall[p * 4], g = withWall[p * 4 + 1];
            if (r > 20 && g < r * 0.75) foreground[p] = 1;
            else if (r > 20 && Math.abs(r - g) <= 2) background[p] = 1;
        }
        const toForeground = distanceTo(foreground, WIDTH, HEIGHT), toBackground = distanceTo(background, WIDTH, HEIGHT);
        let darkened = 0, haloWidth = 0, leaked = 0, leakWidth = 0;
        for (let p = 0; p < n; p++) {
            if (background[p] && withWall[p * 4] < 252) { darkened++; haloWidth = Math.max(haloWidth, toForeground[p]); }
            if (foreground[p] && Math.abs(withWall[p * 4] - noWall[p * 4]) > 3) { leaked++; leakWidth = Math.max(leakWidth, toBackground[p]); }
        }
        console.log(`    background pixels darkened > 3 levels: ${darkened} (farthest ${haloWidth} px from the foreground)`);
        console.log(`    foreground pixels changed by the wall > 3 levels: ${leaked} (farthest ${leakWidth} px from the background)`);
        gate("no halo on the background wider than 2 px", haloWidth <= 2, `${haloWidth} px`);
        gate("no background bleeding into the foreground further than 2 px", leakWidth <= 2, `${leakWidth} px`);
        await save("halo", withWall);
        await save("halo-ao-off", bytes((await frame({ kind: "halo", options: { aa: "none" } })).pixels));
    }

    if (SECTIONS.has(4)) {
        console.log("4. showcase before / after (sun + hemisphere + ambient, grass with wind, FXAA)");
        const before = await frame({ kind: "showcase" });
        const after = await frame({ kind: "showcase", options: { ao: true } });
        // Without FXAA (its edge blend can lighten a pixel whose neighbours got darker).
        const plainBefore = bytes((await frame({ kind: "showcase", options: { aa: "none" } })).pixels);
        const plainAfter = bytes((await frame({ kind: "showcase", options: { aa: "none", ao: true } })).pixels);
        const strong = await frame({ kind: "showcase", options: { ao: { radius: 1.5, intensity: 1.5, quality: "high" } } });
        const hdr = { hdr: true, outputTransform: "aces-fit-srgb", bloom: true };
        const hdrBefore = await frame({ kind: "showcase", options: hdr });
        const hdrAfter = await frame({ kind: "showcase", options: { ...hdr, ao: true } });
        let changed = 0, lighter = 0;
        const a = bytes(before.pixels), b = bytes(after.pixels);
        for (let p = 0; p < WIDTH * HEIGHT; p++) {
            const d = a[p * 4] + a[p * 4 + 1] + a[p * 4 + 2] - b[p * 4] - b[p * 4 + 1] - b[p * 4 + 2];
            if (d > 9) changed++;
            for (let c = 0; c < 3; c++) if (plainAfter[p * 4 + c] > plainBefore[p * 4 + c]) { lighter++; break; }
        }
        console.log(`    ao true darkened ${(changed / (WIDTH * HEIGHT) * 100).toFixed(1)}% of the pixels by > 3 levels (mean of RGB); targets ${after.targets.join(", ")}`);
        gate("ao never lightens a pixel (aa none)", lighter === 0 && changed > 0, `${lighter} pixels with a lighter channel`);
        await save("showcase-before", a);
        await save("showcase-after", b);
        await save("showcase-after-strong", bytes(strong.pixels));
        await save("showcase-hdr-before", bytes(hdrBefore.pixels));
        await save("showcase-hdr-after", bytes(hdrAfter.pixels));
    }

    if (SECTIONS.has(5)) {
        console.log(`5. cost per frame, showcase, median of ${FRAMES} (SwiftShader, software: relative only)`);
        const time = options => page.evaluate(o => window.time(o), { kind: "showcase", width: WIDTH, height: HEIGHT, frames: FRAMES, options });
        for (const [name, base] of [["LDR + FXAA", {}], ["HDR ACES + bloom + FXAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true }]]) {
            const off = await time(base);
            const parts = [`off ${off.median.toFixed(1)} ms (p90 ${off.p90.toFixed(1)})`];
            for (const quality of ["low", "medium", "high"]) {
                const on = await time({ ...base, ao: { quality } });
                parts.push(`${quality} ${on.median.toFixed(1)} ms (+${(on.median - off.median).toFixed(1)}, p90 ${on.p90.toFixed(1)})`);
            }
            console.log(`  ${name}: ${parts.join("; ")}`);
        }
    }

    if (errors.length) { failed = true; console.log("page errors / warnings:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "gtao-check: FAIL" : "gtao-check: PASS");
process.exit(failed ? 1 : 0);
