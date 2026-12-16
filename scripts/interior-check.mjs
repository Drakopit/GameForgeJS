// Real-browser checks of #181's interior mapping (StandardMaterial `interior`, Material/Interior.js)
// and per-instance emissive in batches (SceneManifest3D `batch.instanceTints`).
//
//   node scripts/interior-check.mjs [--base <engine dir with src/>] [--out dir]
//
// 1. Off = identical: with --base, a lit scene (ggx and legacy materials, an instanced batch, a
//    Material.parts-free street block) is byte-identical to the base engine's.
// 2. Parallax: a window pane (a 3 × 3 m plane, one 3 m room 4 m deep) with a test atlas whose room
//    faces have their own colours (back wall, floor, ceiling, side walls) and a 5 × 5 checker on
//    each face, drawn unlit (the room light only) from three camera angles. For pixels over the
//    pane, the face and checker parity read back must be the ones a CPU ray–box intersection
//    (InteriorRoomPoint / InteriorImageUv) predicts for that pixel's view ray (≥ 99% of the pixels
//    away from face and checker edges).
// 3. Draw calls: 160 window panes in 8 emissive colours (interior materials) and 160 plain boxes:
//    no batching, `batch` (one batch per identical material), `batch` + `instanceTints`.
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { extname, join, normalize, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { InteriorRoomPoint } from "../src/3d/Render3D/Material/Interior.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const BASE = option("base", null) ? resolve(option("base")) : null;
const OUT = option("out", null);
const SIZE = 640;
/** The test room: face colours (linear, written as emitted light) and the checker's dark factor. */
const FACES = { back: [1, 0, 0], floor: [0, 1, 0], ceiling: [0, 0, 1], left: [1, 1, 0], right: [1, 1, 0] };
const DARK = 0.35, CHECKER = 5, BACK_WALL = 0.5, ROOM = 3, DEPTH = 4;
const VIEWS = [
    { name: "front", position: [0.4, 4, 0.3] },
    { name: "left-low", position: [-2.6, 2.2, -1.4] },
    { name: "right-high", position: [3.1, 3.0, 2.2] },
];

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
    console.log("interior-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as current from "/src/3d/index.js";
import { InteriorRoomPoint, InteriorImageUv } from "/src/3d/Render3D/Material/Interior.js";
const engines = { current };
if (location.search.includes("base")) engines.base = await import("/base/src/3d/index.js");
const FACES = ${JSON.stringify(FACES)}, DARK = ${DARK}, CHECKER = ${CHECKER}, BACK_WALL = ${BACK_WALL}, SIZE = ${SIZE};
const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

/** The face and checker parity a room point shows (parity 1: dark). */
function faceAt(point, face) {
    const [a, b] = face === "back" ? [point[0], point[1]] : face === "floor" || face === "ceiling" ? [point[0], point[2]] : [point[2], point[1]];
    return { face, dark: (Math.floor(a * CHECKER) + Math.floor(b * CHECKER)) % 2 === 1, edge: Math.min(...[a, b].map(v => Math.abs(v * CHECKER - Math.round(v * CHECKER)) / CHECKER)) };
}
/** The test atlas (one room): each image pixel ray-cast from the virtual eye of the one-point perspective. */
function atlas() {
    const size = 256, canvas = document.createElement("canvas");
    canvas.width = size; canvas.height = size;
    const context = canvas.getContext("2d"), image = context.createImageData(size, size);
    const e = BACK_WALL / (1 - BACK_WALL);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const u = (x + 0.5) / size, v = 1 - (y + 0.5) / size;   // image top = ceiling
        // The eye at depth −e in front of the pane centre: the ray through (u, v, 0).
        const hit = InteriorRoomPoint([u, v], [(u - 0.5) / e, (v - 0.5) / e, 1]);
        const shade = faceAt(hit.point, hit.face);
        const color = FACES[hit.face].map(c => c * (shade.dark ? DARK : 1));
        const p = (y * size + x) * 4;
        // sRGB-encoded 8-bit (the slot is sRGB).
        for (let k = 0; k < 3; k++) image.data[p + k] = Math.round(255 * (color[k] <= 0.0031308 ? color[k] * 12.92 : 1.055 * Math.pow(color[k], 1 / 2.4) - 0.055));
        image.data[p + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    return canvas;
}

window.pane = ({ position }) => {
    const E = engines.current;
    const canvas = document.createElement("canvas");
    canvas.width = SIZE; canvas.height = SIZE;
    canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, aa: "none" });
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 0 }));
    const map = new E.Texture(atlas(), { colorSpace: "srgb" });
    const material = new E.StandardMaterial({ albedoColor: [0, 0, 0, 1], roughness: 1, emissiveColor: [1, 1, 1], emissiveIntensity: 1,
        interior: { map, cells: [1, 1], roomSize: [${ROOM}, ${ROOM}], depth: ${DEPTH}, backWall: BACK_WALL, intensity: 1, transmission: 1 } });
    // The pane faces +y; its object origin at the room's corner (-1.5, 0, -1.5) so the room is the plane.
    const plane = E.PrimitiveMesh.Plane(${ROOM}, ${ROOM});
    scene.Add(new E.Mesh({ geometry: plane, material, transform: new E.Transform3D({ position: [0, 0, 0] }) }));
    const camera = new E.PerspectiveCamera({ fov: 70, near: 0.05, far: 50, position, target: [0, 0, 0] });
    camera.aspect = 1;
    renderer.Render(scene, camera);
    const gl = renderer.gl, pixels = new Uint8Array(SIZE * SIZE * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const view = Array.from(camera.viewMatrix), projection = Array.from(camera.projectionMatrix);
    renderer.Dispose(); E.WebGL3DRenderer.ReleaseContext(gl);
    return { pixels: encode(pixels), view, projection, error: null };
};

/** A street block: 160 window panes (8 emissive colours, interior material) and 160 boxes. */
window.draws = ({ batch }) => {
    const E = engines.current;
    const canvas = document.createElement("canvas");
    canvas.width = 320; canvas.height = 180;
    canvas.getContext("webgl2", { antialias: false });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, aa: "none" });
    const colors = [[1, 0.55, 0.25], [1, 0.62, 0.32], [0.45, 0.7, 1], [0.4, 1, 0.8], [1, 0.3, 0.6], [0.9, 0.9, 1], [1, 0.8, 0.4], [0.3, 0.3, 0.35]];
    const objects = [];
    for (let i = 0; i < 160; i++) {
        const x = (i % 20) * 3 - 30, y = Math.floor(i / 20) * 3;
        objects.push({ id: "w" + i, layer: "buildings", primitive: { type: "cube" }, transform: { position: [x, y + 1.5, 0], scale: [2, 2, 0.05] },
            material: { brdf: "ggx", roughness: 0.08, interior: { cells: [2, 2] }, emissiveColor: colors[i % 8], emissiveIntensity: 0.6 + (i % 5) * 0.35 } });
        objects.push({ id: "b" + i, layer: "buildings", primitive: { type: "cube" }, transform: { position: [x, y + 1.5, -1] }, material: { albedoColor: [0.6, 0.55, 0.5, 1] } });
    }
    const scene = new E.Scene3D();
    scene.Add(new E.AmbientLight({ intensity: 0.2 }));
    E.SceneManifest3D.Populate(scene, { objects }, { batch });
    const camera = new E.PerspectiveCamera({ fov: 70, near: 0.1, far: 200, position: [0, 12, 40], target: [0, 12, 0] });
    camera.aspect = 16 / 9;
    renderer.Render(scene, camera);
    const result = { drawCalls: renderer.stats.drawCalls, objects: scene.GetRenderableObjects().length };
    renderer.Dispose(); E.WebGL3DRenderer.ReleaseContext(renderer.gl);
    return result;
};

/** A lit scene without interiors (for the identity gate). */
window.lit = ({ engine = "current" }) => {
    const E = engines[engine];
    const canvas = document.createElement("canvas");
    canvas.width = 480; canvas.height = 270;
    canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, aa: "fxaa", hdr: true, outputTransform: "aces-fit-srgb" });
    const scene = new E.Scene3D();
    scene.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.3], castShadow: true }));
    scene.Add(new E.AmbientLight({ intensity: 0.2 }));
    scene.Add(new E.PointLight({ position: [1, 2, 1], color: [1, 0.4, 0.2], intensity: 3, range: 6 }));
    const objects = [];
    for (let i = 0; i < 12; i++) objects.push({ id: "c" + i, layer: "b", primitive: { type: "cube" }, transform: { position: [(i % 4) * 2 - 3, 0.5, Math.floor(i / 4) * 2 - 2] },
        material: { brdf: i % 2 ? "ggx" : "legacy", albedoColor: [0.7, 0.5, 0.4, 1], emissiveColor: [0.2, 0.1, 0], roughness: 0.4 } });
    objects.push({ id: "g", primitive: { type: "plane", width: 20, depth: 20 }, material: { brdf: "ggx", roughness: 0.7 } });
    E.SceneManifest3D.Populate(scene, { objects }, { batch: { layers: ["b"] } });
    const camera = new E.PerspectiveCamera({ fov: 55, near: 0.1, far: 100, position: [5, 5, 8], target: [0, 0, 0] });
    camera.aspect = 16 / 9;
    renderer.Render(scene, camera);
    const gl = renderer.gl, pixels = new Uint8Array(480 * 270 * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, 480, 270, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    renderer.Dispose(); E.WebGL3DRenderer.ReleaseContext(gl);
    return encode(pixels);
};
window.engines = Object.keys(engines);
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };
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
function png(pixels, width, height) {
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) { raw[y * (width * 4 + 1)] = 0; Buffer.from(pixels.buffer, pixels.byteOffset + (height - 1 - y) * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1); }
    const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = buffer => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** Inverse of a 4 × 4 column-major matrix. */
function invert(m) {
    const a = m, inv = new Array(16);
    inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
    inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
    inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
    inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
    inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
    inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
    inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
    inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
    inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
    inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
    inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
    inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
    inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
    inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
    inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
    inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
    const det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
    return inv.map(v => v / det);
}
const mul = (m, v) => [0, 1, 2, 3].map(r => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]);
/** The face, checker parity and edge distance the CPU model predicts for a pixel (null off the pane). */
function predict(px, py, view, projection) {
    const inverse = invert(multiply(projection, view));
    const x = (px + 0.5) / SIZE * 2 - 1, y = (py + 0.5) / SIZE * 2 - 1;
    const near = mul(inverse, [x, y, -1, 1]), far = mul(inverse, [x, y, 1, 1]);
    const a = near.slice(0, 3).map(v => v / near[3]), b = far.slice(0, 3).map(v => v / far[3]);
    const d = b.map((v, i) => v - a[i]);
    if (d[1] >= 0) return null;
    const t = -a[1] / d[1];
    const p = a.map((v, i) => v + d[i] * t);
    if (Math.abs(p[0]) > 1.45 || Math.abs(p[2]) > 1.45) return null;
    // The GLSL basis for n = +y: up = +z, right = cross(up, n) = −x; rooms anchored at the object origin (0, 0, 0).
    const coord = [-p[0] / ROOM, p[2] / ROOM];
    const f = coord.map(v => v - Math.floor(v));
    const length = Math.hypot(...d);
    const hit = InteriorRoomPoint(f, [-d[0] / length / ROOM, d[2] / length / ROOM, -d[1] / length / DEPTH]);
    return faceShade(hit);
}
function multiply(a, b) {
    const out = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[r + k * 4] * b[k + c * 4]; out[r + c * 4] = s; }
    return out;
}
function faceShade({ point, face }) {
    const [a, b] = face === "back" ? [point[0], point[1]] : face === "floor" || face === "ceiling" ? [point[0], point[2]] : [point[2], point[1]];
    const dark = (Math.floor(a * CHECKER) + Math.floor(b * CHECKER)) % 2 === 1;
    // Distance to the nearest checker line (face edges included), in face units.
    const edge = Math.min(...[a, b].map(v => Math.abs(v * CHECKER - Math.round(v * CHECKER)) / CHECKER));
    return { face, dark, edge };
}
/** The face and parity a read-back pixel shows (nearest face colour, by brightness). */
function classify(rgb) {
    const linear = rgb.map(v => { v /= 255; return v; });
    const max = Math.max(...linear);
    if (max < 0.05) return null;
    const n = linear.map(v => v / max);
    let best = null, bestError = Infinity;
    for (const [face, color] of Object.entries(FACES)) {
        const error = color.reduce((s, c, i) => s + (c - n[i]) ** 2, 0);
        if (error < bestError) { bestError = error; best = face; }
    }
    // Output is display-encoded (LDR, no transform: linear clamped): the dark checker is ~DARK of the bright one.
    return { face: best === "right" ? "left" : best, dark: max < (1 + DARK) / 2 };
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
    if (BASE && !(await page.evaluate(() => window.engines)).includes("base")) throw new Error(`--base ${BASE}: src/3d/index.js did not load`);
    console.log(`interior-check${BASE ? ` (base engine: ${BASE})` : ""}`);
    if (BASE) {
        console.log("1. off = identical");
        const current = sha(bytes(await page.evaluate(() => window.lit({}))));
        const base = sha(bytes(await page.evaluate(() => window.lit({ engine: "base" }))));
        gate("lit scene without interiors (ggx + legacy, a batch, a point light, HDR ACES + FXAA)", current === base, `sha256 ${current.slice(0, 16)} vs ${base.slice(0, 16)}`);
    }
    console.log("2. parallax: the room face and checker cell under each pixel vs the CPU ray–box model");
    for (const view of VIEWS) {
        const r = await page.evaluate(o => window.pane(o), { position: view.position });
        const pixels = bytes(r.pixels);
        if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `interior-${view.name}.png`), png(pixels, SIZE, SIZE)); }
        let checked = 0, matched = 0, faces = {};
        const misses = [];
        for (let py = 0; py < SIZE; py += 3) for (let px = 0; px < SIZE; px += 3) {
            const expected = predict(px, py, r.view, r.projection);
            if (!expected || expected.edge < 0.02) continue;
            const p = (py * SIZE + px) * 4;
            const got = classify([pixels[p], pixels[p + 1], pixels[p + 2]]);
            checked++;
            faces[expected.face === "right" ? "left" : expected.face] = (faces[expected.face === "right" ? "left" : expected.face] ?? 0) + 1;
            const face = expected.face === "right" ? "left" : expected.face;
            if (got && got.face === face && got.dark === expected.dark) matched++;
            else if (misses.length < 3) misses.push(`(${px}, ${py}) expected ${face}${expected.dark ? " dark" : ""}, got ${got ? got.face + (got.dark ? " dark" : "") : "nothing"}`);
        }
        const share = checked ? matched / checked : 0;
        gate(`${view.name} (eye ${view.position.join(", ")})`, checked > 2000 && share >= 0.99, `${(share * 100).toFixed(2)}% of ${checked} pixels; faces seen ${JSON.stringify(faces)}${misses.length ? `; e.g. ${misses.join("; ")}` : ""}`);
    }
    console.log("3. draw calls: 160 interior window panes (8 emissive colours × 5 intensities) + 160 boxes");
    const rows = [["no batching", false], ["batch", { layers: ["buildings"] }], ["batch + instanceTints", { layers: ["buildings"], instanceTints: true }]];
    const counts = {};
    for (const [name, batch] of rows) {
        const r = await page.evaluate(o => window.draws(o), { batch });
        counts[name] = r.drawCalls;
        console.log(`   ${name.padEnd(22)} ${String(r.drawCalls).padStart(4)} draw calls (${r.objects} renderables)`);
    }
    gate("instanceTints batches the windows that differ only in their light", counts["batch + instanceTints"] < counts.batch / 4, `${counts.batch} → ${counts["batch + instanceTints"]}`);
    if (errors.length) { failed = true; console.log(`  page errors:\n    ${errors.join("\n    ")}`); }
} finally {
    await browser.close();
    server.close();
}
process.exit(failed ? 1 : 0);
