// Real-browser checks of G15 / AAA-03: raymarched volumetric fog with light shafts
// (`volumetric` on WebGL3DRenderer, `scene.volumetric`, `.gfenv` `atmosphere.volumetric`).
//
//   node scripts/volumetric-check.mjs [--size 1280x720] [--frames 9] [--baseline <engine dir>] [--out dir] [--textures dir] [--sky file.hdr] [--sections 1,2,...]
//
// 1. Off = identical: no `volumetric`, `false`, `null`, `{ enabled: false }`, `{ density: 0 }` and a
//    scene `volumetric` turned off by the renderer's `{ enabled: false }` draw byte-identical frames
//    (LDR + FXAA, HDR ACES + bloom + FXAA, MSAA, AO) of the forest scene, with no volumetric target.
//    With `--baseline` (a checkout of the engine before G15, e.g. `git archive origin/master src`)
//    the frames drawn by that engine must match too (SHA-256 of the pixels).
// 2. Homogeneous medium, no shadow = the analytic fog: boxes from 3 to 90 units away; the frame with
//    `scene.fog` exp (+ height fog) against the frame with the same medium as volumetric fog and
//    no analytic fog (`color` = the fog colour, no light scattering; then a sun with g = 0 against
//    gfFog with colour + sun). Gate: |Δ| ≤ 0.02 (RGB, 0..1) on 99.9% of the non-sky pixels and the
//    mean ≤ 0.005; also with `maxDistance` shorter than the scene (the analytic tail).
// 3. Light shafts: a dark room lit through two windows by a low sun (single map and 3 cascades).
//    Each pixel's lit path length (the part of its view ray inside the sunlit window prisms,
//    attenuated by the medium) is computed on the CPU; the fog's luminance (frame − frame without
//    it) in lit pixels against shadowed ones: contrast ratio ≥ 3 and correlation ≥ 0.85.
// 4. Stability: a static camera, noise on, the wind's clock advancing 1/60 s per frame (and frozen):
//    the largest per-pixel change between consecutive frames ≤ 0.01 (frozen: 0).
// 5. Screenshots (--out): the forest (FoliageMaterial trees, Grass3D, layered terrain, AO, low
//    sun) before / after, a misty morning (height fog, noise) and the window room. `--textures dir`
//    loads CC0 albedo maps (grass_, dirt_, rock_, bark_ *diff*.jpg, e.g. from Poly Haven) and
//    `--sky file.hdr` an equirect HDRI sky whose brightest texel becomes the sun's direction.
// 6. Cost: median CPU-observed frame time (Render + 1-pixel readback) of the forest with the fog off
//    and on (steps 16 / 24 / 48, cascades, local lights). SwiftShader: relative only.
//
// Playwright is not a dependency of the engine: the script skips (exit 0) without it.
import { createServer } from "node:http";
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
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
const FRAMES = Number(option("frames", 9));
const BASELINE = option("baseline", null) ? resolve(option("baseline")) : null;
const OUT = option("out", null);
const TEXTURES = option("textures", null) ? resolve(option("textures")) : null;
const SKY = option("sky", null) ? resolve(option("sky")) : null;
const SECTIONS = new Set(option("sections", "1,2,3,4,5,6").split(",").map(Number));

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
    console.log("volumetric-check: skipped (Playwright is not installed).");
    process.exit(0);
}

/** The window room of section 3 (built in the page, traced on the CPU here). */
const ROOM = { min: [-6, 0, -8], max: [6, 5, 8], wall: 0.4, windows: [[1.4, 3.6, -4.2, -2.6], [1.4, 3.6, 0.6, 2.2]], sun: [-1, -0.62, 0.3] };

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as G15 from "/src/3d/index.js";
const engines = { current: G15 };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");

const T = (E, position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
function random(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const canvasOf = (size, paint) => { const c = document.createElement("canvas"); c.width = c.height = size; paint(c.getContext("2d")); return c; };

/** A 128×128 leaf-cluster texture (alpha cut-out), as scripts/vegetation-check.mjs. */
function leafTexture(E) {
    const next = random(5);
    return new E.Texture(canvasOf(128, g => {
        for (let i = 0; i < 46; i++) {
            const x = 14 + next() * 100, y = 14 + next() * 100, a = next() * Math.PI;
            g.save(); g.translate(x, y); g.rotate(a);
            g.fillStyle = ["#3f6f22", "#4f8a2c", "#5d9a33", "#355f1d"][i % 4];
            g.beginPath(); g.ellipse(0, 0, 11, 5, 0, 0, Math.PI * 2); g.fill();
            g.restore();
        }
    }));
}

/** A tree (base at y = 0): a bark box and crossed leaf cards in a canopy; COLOR_0 on the cards = wind masks. */
function treeGeometry(E, seed = 11, height = 4.2, spread = 2, clusters = 70) {
    const bark = E.PrimitiveMesh.Cube(1);
    const p = bark.positions.slice();
    for (let i = 0; i < p.length; i += 3) { p[i] *= 0.26; p[i + 1] = (p[i + 1] + 0.5) * (height + 0.6); p[i + 2] *= 0.26; }
    const trunk = new E.Geometry3D({ positions: p, normals: bark.normals, uvs: bark.uvs, tangents: bark.tangents, indices: bark.indices });
    const positions = [], normals = [], uvs = [], tangents = [], colors = [], indices = [];
    const next = random(seed);
    for (let c = 0; c < clusters; c++) {
        const a = next() * Math.PI * 2, e = (next() - 0.35) * 2.4, r = 0.4 + next() * spread;
        const cx = Math.cos(a) * r, cy = height + 0.6 + e, cz = Math.sin(a) * r, size = 1 + next() * 0.7, phase = next();
        const branch = Math.min(1, Math.hypot(cx, cz) / 2.4);
        for (let f = 0; f < 2; f++) {
            const yaw = next() * Math.PI + f * Math.PI / 2, tilt = (next() - 0.5) * 0.8;
            const ux = Math.cos(yaw), uz = Math.sin(yaw), base = positions.length / 3;
            for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
                const h = size / 2;
                positions.push(cx + ux * s * h, cy + t * h * Math.cos(tilt), cz + uz * s * h + t * h * Math.sin(tilt) * 0.3);
                normals.push(-uz, 0.25, ux); uvs.push((s + 1) / 2, (t + 1) / 2); tangents.push(ux, 0, uz, 1);
                colors.push(0.6 + 0.4 * (t + 1) / 2, phase, branch, 1);
            }
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }
    return { trunk, leaves: new E.Geometry3D({ positions, normals, uvs, tangents, colors, indices }) };
}

/** Tileable value noise (0..1) in a size² canvas, for the generated terrain maps. */
function noiseCanvas(size, cells, seed, color) {
    const next = random(seed), grid = Array.from({ length: cells * cells }, next);
    const at = (x, y) => grid[((y % cells + cells) % cells) * cells + ((x % cells + cells) % cells)];
    return canvasOf(size, g => {
        const image = g.createImageData(size, size);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const u = x / size * cells, v = y / size * cells, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
            const s = fu * fu * (3 - 2 * fu), t = fv * fv * (3 - 2 * fv);
            const n = (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
            const [r, gg, b] = color(n, x, y);
            const k = (y * size + x) * 4;
            image.data[k] = r * 255; image.data[k + 1] = gg * 255; image.data[k + 2] = b * 255; image.data[k + 3] = 255;
        }
        g.putImageData(image, 0, 0);
    });
}

/** Poly Haven (or any) albedo maps from /textures/<name>_diff*.jpg (screenshots), else null. */
async function external(E, name) {
    const file = (window.textureFiles ?? []).find(item => item.startsWith(name + "_") && item.includes("diff"));
    if (!file) return null;
    return new Promise(done => {
        const image = new Image();
        image.onload = () => done(new E.Texture(image, { colorSpace: "srgb" }));
        image.onerror = () => done(null);
        image.src = "/textures/" + file;
    });
}

/** The --sky HDRI: its image and the direction *to* its brightest texel (the sun), from Sky.js's equirect mapping. */
async function hdrSky(E) {
    const image = await E.LoadRadiance("/sky.hdr");
    // The sun of an HDRI exceeds half-float range (the panorama is uploaded as RGBA16F): clamp it.
    for (let i = 0; i < image.data.length; i++) image.data[i] = Math.min(image.data[i], 6e4);
    const c = image.data.length / (image.width * image.height);
    let best = -1, at = 0;
    for (let i = 0; i < image.width * image.height; i++) { const l = image.data[i * c] + image.data[i * c + 1] + image.data[i * c + 2]; if (l > best) { best = l; at = i; } }
    const u = (at % image.width + 0.5) / image.width, v = (Math.floor(at / image.width) + 0.5) / image.height;
    const phi = (u - 0.5) * 2 * Math.PI, theta = v * Math.PI;
    return { image, sun: [Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)] };
}

/**
 * The forest meadow: hills of a layered terrain (grass, dirt path, rock on slopes), Grass3D, a grove
 * of FoliageMaterial trees, a low sun behind the canopy. extra: { textures (albedo maps or null),
 * view ("forest" | "meadow"), time (the wind clock), sun ([x, y, z] direction), wind }.
 */
function forest(E, extra = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.74, 0.78, 0.82, 1];
    let sun = extra.sun ?? [0.2, -0.3, 0.93];
    if (extra.sky) {
        // The HDRI turned about +y so its sun sits at the azimuth of \`sun\`, at the HDRI's own elevation.
        const [px, py, pz] = extra.sky.sun, wx = -sun[0], wz = -sun[2];
        const rotation = Math.atan2(pz, px) - Math.atan2(wz, wx), horizontal = Math.hypot(px, pz), w = Math.hypot(wx, wz);
        scene.sky = new E.Sky({ type: "equirect", rotation, params: { image: extra.sky.image } });
        sun = [-wx / w * horizontal, -py, -wz / w * horizontal];
    }
    const [wx, wz, strength] = extra.wind ?? [1, 0.3, 0.6];
    const length = Math.hypot(wx, wz) || 1;
    scene.environment = { state: { time: extra.time ?? 4, phase: 0.3, sunDirection: sun, sunLight: [1, 1, 1], wind: [wx / length * strength, 0, wz / length * strength, 0.4], wetness: 0 } };
    scene.Add(new E.DirectionalLight({ direction: sun, color: [1, 0.86, 0.66], intensity: 2.2, castShadow: true, shadowDistance: 60, shadowMapSize: 2048, ...(extra.light ?? {}) }));
    scene.Add(new E.AmbientLight({ intensity: 0.12, color: [0.8, 0.86, 1] }));
    scene.Add(new E.HemisphereLight({ skyColor: [0.62, 0.7, 0.86], groundColor: [0.24, 0.22, 0.15], intensity: 0.35 }));
    const n = 129, size = 120, heights = new Float32Array(n * n), splat = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = i / (n - 1) - 0.5, z = j / (n - 1) - 0.5;
        heights[j * n + i] = 0.3 + 0.12 * Math.sin(x * 8.1 + 0.4) * Math.cos(z * 6.3) + 0.05 * Math.sin(x * 21 + z * 15) + Math.max(0, -z - 0.25) * 1.2;
        const path = Math.abs(x * size - 5 * Math.sin(z * 6) + 2) < 1.4 ? 1 : 0;
        splat[(j * n + i) * 4] = path ? 0 : 255; splat[(j * n + i) * 4 + 1] = path ? 255 : 0;
    }
    const maps = extra.textures ?? {};
    const generated = {
        grass: new E.Texture(noiseCanvas(128, 16, 3, n => [0.3 + 0.2 * n, 0.42 + 0.22 * n, 0.16 + 0.1 * n]), { colorSpace: "srgb" }),
        dirt: new E.Texture(noiseCanvas(128, 12, 7, n => [0.42 + 0.2 * n, 0.33 + 0.16 * n, 0.22 + 0.1 * n]), { colorSpace: "srgb" }),
        rock: new E.Texture(noiseCanvas(128, 8, 9, n => [0.4 + 0.3 * n, 0.4 + 0.28 * n, 0.38 + 0.26 * n]), { colorSpace: "srgb" }),
    };
    const terrain = new E.Terrain3D({ heights: { width: n, height: n, data: heights }, size: [size, size], heightScale: 12, chunkSize: 32,
        splat: { width: n, height: n, channels: 4, bitDepth: 8, data: splat }, heightBlend: 6,
        layers: [
            { name: "grass", color: maps.grass ? [1, 1, 1] : [0.5, 0.62, 0.38], tiling: 4, roughness: 1 },
            { name: "dirt", color: [0.85, 0.8, 0.72], tiling: 3, roughness: 1 },
            { name: "rock", color: [0.8, 0.8, 0.8], tiling: 6, roughness: 1, triplanar: 35, rules: { slope: [30, 90], softness: { slope: 6 } } },
        ],
        textures: [maps.grass ?? generated.grass, maps.dirt ?? generated.dirt, maps.rock ?? generated.rock] });
    for (const mesh of terrain.meshes) scene.Add(mesh);
    const grass = new E.Grass3D({ terrain, density: extra.density ?? 36, layer: 0, seed: 3, lodDistance: 12, fadeStart: 40, fadeEnd: 55, castShadow: false,
        height: [0.25, 0.55], color: [0.12, 0.2, 0.05], tipColor: [0.4, 0.46, 0.16] });
    for (const mesh of grass.meshes) scene.Add(mesh);
    const cards = leafTexture(E);
    const bark = new E.FoliageMaterial({ albedoColor: maps.bark ? [0.8, 0.75, 0.7, 1] : [0.26, 0.2, 0.14, 1], albedoMap: maps.bark ?? null, uvScale: [1, 4], roughness: 0.9, height: 6, trunkSway: 0.08, windMask: "height", translucency: 0, twoSided: false });
    const leaves = new E.FoliageMaterial({ albedoMap: cards, alphaTest: 0.5, roughness: 0.8, height: 6, trunkSway: 0.08, branchBend: 0.06, leafFlutter: 0.02, translucency: 0.45, translucencyColor: [1, 0.95, 0.55] });
    const shapes = [treeGeometry(E, 11, 5.4, 2.6, 90), treeGeometry(E, 23, 6.6, 3, 110), treeGeometry(E, 37, 4.6, 2.2, 80)];
    const next = random(17);
    for (let k = 0; k < (extra.trees ?? 110); k++) {
        const x = (next() - 0.5) * 50 + 2, z = -4 - next() * 46;
        if (Math.abs(x - 5 * Math.sin((z / size) * 6) + 2) < 2.4) continue; // keep the path clear
        const s = 0.8 + next() * 0.7, shape = shapes[k % shapes.length];
        const transform = T(E, [x, terrain.HeightAt(x, z) - 0.1, z], [s, s, s], [0, next() * 6.28, 0]);
        scene.Add(new E.Mesh({ geometry: shape.trunk, material: bark, transform }));
        scene.Add(new E.Mesh({ geometry: shape.leaves, material: leaves, transform }));
    }
    const views = {
        forest: { position: [3, 1.7, -8], target: [-2, 5, -40], fov: 62 },
        meadow: { position: [-6, 2.4, 12], target: [4, 2.5, -20], fov: 55 },
    };
    const raw = views[extra.view ?? "forest"];
    const ground = point => [point[0], point[1] + terrain.HeightAt(point[0], point[2]), point[2]];
    return { scene, camera: new E.PerspectiveCamera({ position: ground(raw.position), target: ground(raw.target), fov: raw.fov, near: 0.1, far: 400 }) };
}

/** Section 2: a ground plane and boxes 3..90 units away, an optional sun that casts no shadow. */
function boxes(E, extra = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.1, 0.2, 0.9, 1];
    if (extra.sun) scene.Add(new E.DirectionalLight({ direction: [-0.3, -1, -0.4], color: [1, 0.9, 0.8], intensity: 0.8, castShadow: false }));
    scene.Add(new E.AmbientLight({ intensity: 0.6 }));
    scene.Add(new E.HemisphereLight({ skyColor: [0.6, 0.7, 0.9], groundColor: [0.3, 0.25, 0.2], intensity: 0.4 }));
    const M = color => new E.StandardMaterial({ albedoColor: color, roughness: 0.9 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(400, 400), material: M([0.4, 0.45, 0.3, 1]) }));
    const cube = E.PrimitiveMesh.Cube(1), next = random(3);
    for (let k = 0; k < 40; k++) {
        const d = 3 + k * 2.2, a = (next() - 0.5) * 1.1, h = 0.5 + next() * 4;
        scene.Add(new E.Mesh({ geometry: cube, material: M([0.25 + next() * 0.4, 0.25 + next() * 0.4, 0.25 + next() * 0.4, 1]), transform: T(E, [Math.sin(a) * d, h / 2, -Math.cos(a) * d], [1.2, h, 1.2], [0, next(), 0]) }));
    }
    return { scene, camera: new E.PerspectiveCamera({ position: [0, 1.6, 4], target: [0, 1.2, -20], fov: 60, near: 0.1, far: 300 }) };
}

/** The window room (section 3): interior x ∈ [-6, 6], y ∈ [0, 5], z ∈ [-8, 8]; windows in the +x wall. */
const ROOM = ${JSON.stringify(ROOM)};
function room(E, extra = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.5, 0.62, 0.8, 1];
    // extra.wind: an environment state whose wind scrolls the fog's noise (the room has nothing else it moves).
    if (extra.wind) scene.environment = { state: { time: 1, phase: 0.5, sunDirection: ROOM.sun, sunLight: [1, 1, 1], wind: [extra.wind[0], 0, extra.wind[1], 0], wetness: 0 } };
    scene.Add(new E.DirectionalLight({ direction: ROOM.sun, color: [1, 0.9, 0.75], intensity: 3, castShadow: true, shadowDistance: 30, shadowMapSize: 2048, shadowBias: 0.002, ...(extra.light ?? {}) }));
    scene.Add(new E.AmbientLight({ intensity: 0.05 }));
    const M = color => new E.StandardMaterial({ albedoColor: color, roughness: 1 });
    const wall = M([0.55, 0.5, 0.45, 1]), floor = M([0.4, 0.33, 0.26, 1]);
    const box = (min, max, material = wall) => scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material,
        transform: T(E, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], [max[0] - min[0], max[1] - min[1], max[2] - min[2]]) }));
    const [x0, y0, z0] = ROOM.min, [x1, y1, z1] = ROOM.max, w = ROOM.wall;
    box([x0 - w, y0 - w, z0 - w], [x1 + w, y0, z1 + w], floor);
    box([x0 - w, y1, z0 - w], [x1 + w, y1 + w, z1 + w]);
    box([x0 - w, y0, z0 - w], [x0, y1, z1 + w]);
    box([x0, y0, z0 - w], [x1, y1, z0]);
    box([x0, y0, z1], [x1, y1, z1 + w]);
    // The +x wall around the windows: below, above, and the pieces between them.
    const [[ya, yb, za, zb], [, , zc, zd]] = ROOM.windows;
    box([x1, y0, z0 - w], [x1 + w, ya, z1 + w]);
    box([x1, yb, z0 - w], [x1 + w, y1, z1 + w]);
    box([x1, ya, z0 - w], [x1 + w, yb, za]);
    box([x1, ya, zb], [x1 + w, yb, zc]);
    box([x1, ya, zd], [x1 + w, yb, z1 + w]);
    return { scene, camera: new E.PerspectiveCamera({ position: [-5, 1.6, 7], target: [3, 1.9, -1.5], fov: 62, near: 0.1, far: 100 }) };
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };
function build(E, kind, extra) {
    return kind === "forest" ? forest(E, extra) : kind === "boxes" ? boxes(E, extra) : room(E, extra);
}

/**
 * Renders \`frames\` frames (the wind clock advancing \`step\` s per frame); the last \`keep\` frames'
 * canvas pixels (base64, bottom-up rows), the stats and the camera matrices.
 */
window.frame = async ({ engine = "current", kind, extra = {}, width, height, options = {}, frames = 1, step = 0, keep = 1, scene: sceneSettings = {} }) => {
    const E = engines[engine];
    if (!E) throw new Error("no " + engine + " engine");
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: options.aa === "msaa", preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const textures = extra.textures ? { grass: await external(E, "grass"), dirt: await external(E, "dirt"), rock: await external(E, "rock"), bark: await external(E, "bark") } : null;
    if (extra.sky) extra = { ...extra, sky: await hdrSky(E) };
    const { scene, camera } = build(E, kind, { ...extra, textures });
    Object.assign(scene, sceneSettings);
    camera.aspect = width / height;
    const gl = renderer.gl;
    const out = [];
    for (let i = 0; i < frames; i++) {
        if (scene.environment && i) scene.environment.state.time += step;
        renderer.Render(scene, camera);
        if (i >= frames - keep) {
            const pixels = new Uint8Array(width * height * 4);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            out.push(encode(pixels));
        }
    }
    const result = { frames: out, pixels: out.at(-1), stats: { ...renderer.stats }, targets: [...renderer.renderTargets.keys()], warnings: [...renderer.warnings ?? []],
        view: [...camera.viewMatrix], projection: [...camera.projectionMatrix], eye: [...camera.position], shadowCascades: renderer.shadowCascades.count,
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), error: gl.getError() };
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
};

/** Median and p90 ms of a frame (Render + a 1-pixel readback that waits for the GPU) after a warm-up. */
window.time = ({ kind, extra = {}, width, height, options = {}, frames = 9 }) => {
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

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png" };
const textureFiles = TEXTURES ? (await readdir(TEXTURES)).filter(file => /\.(jpg|png)$/i.test(file)) : [];
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE.replace("<script type=\"module\">", `<script>window.textureFiles = ${JSON.stringify(textureFiles)};</script><script type="module">`)); return; }
    let base = ROOT, rest = path;
    if (path === "/sky.hdr" && SKY) { response.writeHead(200, { "content-type": "application/octet-stream" }); response.end(await readFile(SKY)); return; }
    if (path.startsWith("/baseline/")) [base, rest] = [BASELINE, path.slice("/baseline".length)];
    else if (path.startsWith("/textures/")) [base, rest] = [TEXTURES, path.slice("/textures".length)];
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
const luma = (p, i) => (0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]) / 255;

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

/** 4×4 inverse (column-major). */
function invert(m) {
    const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
    const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
    return [
        (a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det, (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
        (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det, (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
        (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det, (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
        (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det, (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det,
    ];
}
const multiply = (a, b) => Array.from({ length: 16 }, (_, k) => { const c = k >> 2, r = k & 3; let s = 0; for (let i = 0; i < 4; i++) s += a[i * 4 + r] * b[c * 4 + i]; return s; });
const transform = (m, [x, y, z]) => { const w = m[3] * x + m[7] * y + m[11] * z + m[15]; return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w]; };

/**
 * Section 3's CPU reference: the in-scattered sunlight of a pixel's view ray in the room, up to
 * where it leaves the interior, ∫ e^(−σt) · lit(p(t)) dt (lit: the line from p towards the sun
 * leaves the room through a window, both faces of the wall); null for a ray that leaves through a
 * window (the sunlit air outside is not modelled).
 */
function roomLitPath(eye, dir, density, maxDistance) {
    const [x0, y0, z0] = ROOM.min, [x1, y1, z1] = ROOM.max;
    let exit = Infinity;
    for (let a = 0; a < 3; a++) {
        if (Math.abs(dir[a]) < 1e-9) continue;
        const t = ((dir[a] > 0 ? ROOM.max[a] : ROOM.min[a]) - eye[a]) / dir[a];
        exit = Math.min(exit, t);
    }
    // A ray that leaves through a window sees the sky and the sunlit air outside: not modelled here.
    const out = [eye[0] + dir[0] * exit, eye[1] + dir[1] * exit, eye[2] + dir[2] * exit];
    if (out[0] > x1 - 1e-6 && ROOM.windows.some(([ya, yb, za, zb]) => out[1] > ya - 0.05 && out[1] < yb + 0.05 && out[2] > za - 0.05 && out[2] < zb + 0.05)) return null;
    const length = Math.min(exit, maxDistance);
    const l = Math.hypot(...ROOM.sun), s = ROOM.sun.map(v => -v / l);
    const inWindow = (p, x) => { const t = (x - p[0]) / s[0], y = p[1] + s[1] * t, z = p[2] + s[2] * t; return ROOM.windows.some(([ya, yb, za, zb]) => y > ya && y < yb && z > za && z < zb); };
    let sum = 0;
    const steps = 256, dt = length / steps;
    for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) * dt, p = [eye[0] + dir[0] * t, eye[1] + dir[1] * t, eye[2] + dir[2] * t];
        if (p[0] < x0 || p[0] > x1 || p[1] < y0 || p[1] > y1 || p[2] < z0 || p[2] > z1) continue;
        if (inWindow(p, x1) && inWindow(p, x1 + ROOM.wall)) sum += Math.exp(-density * t) * dt;
    }
    return sum;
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

    console.log(`volumetric-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. volumetric off = identical frames${BASELINE ? ` (and = the engine at ${BASELINE})` : ""}`);
        const configurations = [["LDR + FXAA", {}], ["HDR ACES + bloom + FXAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }],
            ["MSAA", { aa: "msaa" }], ["AO + FXAA", { ao: true }]];
        for (const [name, options] of configurations) {
            const plain = await frame({ kind: "forest", options });
            if (name === "LDR + FXAA") console.log(`  ${plain.renderer} (UNMASKED_RENDERER_WEBGL)`);
            const reference = sha(bytes(plain.pixels));
            const offs = [];
            for (const [volumetric, scene] of [[false, {}], [null, {}], [{ enabled: false }, {}], [{ density: 0 }, {}], [{ enabled: false }, { volumetric: true }], [undefined, { volumetric: null }]]) {
                const off = await frame({ kind: "forest", options: { ...options, volumetric }, scene });
                offs.push(sha(bytes(off.pixels)) === reference && !off.targets.includes("volumetric") && off.error === 0);
            }
            gate(`${name}: false / null / { enabled: false } / { density: 0 } / scene's turned off / scene null`, offs.every(Boolean) && !plain.targets.includes("volumetric"),
                `sha256 ${reference.slice(0, 16)}; same: ${offs.join(", ")}`);
            if (BASELINE) {
                const before = sha(bytes((await frame({ engine: "baseline", kind: "forest", options })).pixels));
                gate(`${name}: = baseline engine`, before === reference, `sha256 ${reference.slice(0, 16)} vs ${before.slice(0, 16)}`);
            }
        }
    }

    if (SECTIONS.has(2)) {
        console.log("2. homogeneous medium, no shadow: volumetric = analytic gfFog (exp + height fog), aa none");
        const color = [0.55, 0.6, 0.68];
        const medium = { density: 0.03, heightDensity: 0.06, height: 0, heightFalloff: 0.35 };
        const fog = (c = color) => ({ mode: "exp", color: c, near: 0, density: medium.density, height: { density: medium.heightDensity, base: medium.height, falloff: medium.heightFalloff } });
        const sunRadiance = [1 * 0.8, 0.9 * 0.8, 0.8 * 0.8];
        const cases = [
            ["LDR, no light scattering, maxDistance 300", {}, { lightScattering: 0, maxDistance: 300 }, color, false],
            ["LDR, no light scattering, maxDistance 20 (analytic tail)", {}, { lightScattering: 0, maxDistance: 20 }, color, false],
            ["LDR, sun (g = 0, scattering 0.4), maxDistance 40", {}, { lightScattering: 0.4, anisotropy: 0, maxDistance: 40 }, color.map((c, i) => c + 0.4 * sunRadiance[i]), true],
            ["HDR ACES, no light scattering, maxDistance 60", { hdr: true, outputTransform: "aces-fit-srgb" }, { lightScattering: 0, maxDistance: 60 }, color, false],
        ];
        for (const [name, options, extra, fogColor, sun] of cases) {
            // Sky: the clear colour of the frame without fog (the colour of its top row's middle).
            const sky = bytes((await frame({ kind: "boxes", extra: { sun }, options: { aa: "none", ...options } })).pixels);
            const top = ((HEIGHT - 1) * WIDTH + (WIDTH >> 1)) * 4;
            const isSky = p => sky[p * 4] === sky[top] && sky[p * 4 + 1] === sky[top + 1] && sky[p * 4 + 2] === sky[top + 2];
            const analytic = bytes((await frame({ kind: "boxes", extra: { sun }, options: { aa: "none", ...options }, scene: { fog: fog(fogColor) } })).pixels);
            const result = await frame({ kind: "boxes", extra: { sun }, options: { aa: "none", ...options, volumetric: { ...medium, color, steps: 16, ...extra } } });
            const volume = bytes(result.pixels);
            const errors = [];
            let sum = 0;
            for (let p = 0; p < WIDTH * HEIGHT; p++) {
                if (isSky(p)) continue;
                let e = 0;
                for (let c = 0; c < 3; c++) e = Math.max(e, Math.abs(analytic[p * 4 + c] - volume[p * 4 + c]) / 255);
                errors.push(e); sum += e;
            }
            errors.sort((a, b) => a - b);
            const p999 = errors[Math.floor(errors.length * 0.999)], mean = sum / errors.length, max = errors.at(-1);
            gate(`${name}`, p999 <= 0.02 && mean <= 0.005 && result.stats.volumetric === 1,
                `mean ${mean.toFixed(4)}, p99 ${errors[Math.floor(errors.length * 0.99)].toFixed(4)}, p99.9 ${p999.toFixed(4)}, max ${max.toFixed(4)} over ${errors.length} px`);
            if (name.startsWith("LDR")) {
                const tag = `${extra.maxDistance}${extra.lightScattering ? "-sun" : ""}`;
                const diff = new Uint8Array(analytic.length);
                for (let i = 0; i < diff.length; i += 4) { for (let c = 0; c < 3; c++) diff[i + c] = Math.min(255, Math.abs(analytic[i + c] - volume[i + c]) * 32); diff[i + 3] = 255; }
                await save(`analytic-${tag}`, analytic); await save(`volumetric-${tag}`, volume); await save(`difference-x32-${tag}`, diff);
            }
        }
    }

    if (SECTIONS.has(3)) {
        console.log("3. light shafts through two windows (a dark room, low sun): fog luminance in lit vs shadowed pixels");
        const density = 0.06;
        const volumetric = { density, color: [0.01, 0.01, 0.012], anisotropy: 0.5, lightScattering: 0.35, steps: 32, maxDistance: 40 };
        for (const [name, light] of [["single map", {}], ["3 cascades", { shadowCascades: 3 }]]) {
            // The fog without its sunlight: what the shafts add is the difference.
            const without = await frame({ kind: "room", extra: { light }, options: { aa: "none", volumetric: { ...volumetric, lightScattering: 0 } } });
            const withFog = await frame({ kind: "room", extra: { light }, options: { aa: "none", volumetric } });
            const a = bytes(without.pixels), b = bytes(withFog.pixels);
            const inverse = invert(multiply(withFog.projection, withFog.view));
            const lit = [], shadowed = [], xs = [], ys = [];
            const map = new Uint8Array(WIDTH * HEIGHT * 4);
            for (let y = 2; y < HEIGHT; y += 6) for (let x = 2; x < WIDTH; x += 6) {
                const ndc = [(x + 0.5) / WIDTH * 2 - 1, (y + 0.5) / HEIGHT * 2 - 1];
                const far = transform(inverse, [ndc[0], ndc[1], 1]);
                const d = far.map((v, k) => v - withFog.eye[k]), l = Math.hypot(...d);
                const predicted = roomLitPath(withFog.eye, d.map(v => v / l), density, volumetric.maxDistance);
                if (predicted === null) continue;
                const i = (y * WIDTH + x) * 4, fogLuma = luma(b, i) - luma(a, i);
                xs.push(predicted); ys.push(fogLuma);
                for (let dy = -2; dy <= 3; dy++) for (let dx = -2; dx <= 3; dx++) { const k = ((y + dy) * WIDTH + x + dx) * 4; if (k >= 0 && k < map.length) { map[k] = Math.min(255, predicted * 60); map[k + 1] = Math.min(255, fogLuma * 600); map[k + 3] = 255; } }
                if (predicted > 1) lit.push(fogLuma);
                else if (predicted === 0) shadowed.push(fogLuma);
            }
            const mean = list => list.reduce((s, v) => s + v, 0) / Math.max(list.length, 1);
            const mx = mean(xs), my = mean(ys);
            let sxy = 0, sxx = 0, syy = 0;
            for (let k = 0; k < xs.length; k++) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; syy += (ys[k] - my) ** 2; }
            const correlation = sxy / Math.sqrt(sxx * syy), contrast = mean(lit) / Math.max(mean(shadowed), 1e-4);
            gate(`${name}: lit / shadowed fog luminance ≥ 3, correlation with the CPU lit path ≥ 0.85`, contrast >= 3 && correlation >= 0.85 && withFog.error === 0,
                `lit ${mean(lit).toFixed(3)} (${lit.length} px), shadowed ${mean(shadowed).toFixed(3)} (${shadowed.length} px), contrast ${contrast.toFixed(1)}, r ${correlation.toFixed(3)}; cascades ${withFog.shadowCascades}`);
            await save(`room-${light.shadowCascades ? "csm" : "single"}`, b);
            await save(`room-${light.shadowCascades ? "csm" : "single"}-predicted-r-measured-g`, map);
            if (!light.shadowCascades) await save("room-off", bytes((await frame({ kind: "room", extra: { light }, options: { aa: "none" } })).pixels));
        }
    }

    if (SECTIONS.has(4)) {
        console.log("4. stability: static camera, noise 0.6, 6 consecutive frames");
        const forestFog = { density: 0.025, heightDensity: 0.08, heightFalloff: 0.4, noise: 0.6, noiseScale: 0.12, steps: 24 };
        const roomFog = { density: 0.06, color: [0.01, 0.01, 0.012], anisotropy: 0.5, lightScattering: 0.35, noise: 0.6, noiseScale: 0.25, steps: 32, maxDistance: 40 };
        // The forest's wind also sways the trees and the grass: its clock stays frozen. The room's
        // wind (1.2 units/s) moves nothing but the fog's noise, through the light shafts. The gate
        // is on the fog itself (aa none); FXAA is reported: its per-pixel edge test turns sub-level
        // changes at a few high-contrast edges (the window frames) into jumps, as for any animation.
        for (const [name, kind, volumetric, extra, step, aa] of [["forest, wind clock frozen, FXAA", "forest", forestFog, { density: 16 }, 0, "fxaa"],
            ["room shafts, wind clock frozen, FXAA", "room", roomFog, { wind: [1, 0.6] }, 0, "fxaa"],
            ["room shafts, wind clock +1/60 s per frame, aa none", "room", roomFog, { wind: [1, 0.6] }, 1 / 60, "none"],
            ["room shafts, wind clock +1/60 s per frame, FXAA", "room", roomFog, { wind: [1, 0.6] }, 1 / 60, "fxaa"]]) {
            const result = await frame({ kind, extra, options: { aa, volumetric }, frames: 6, keep: 6, step });
            const frames = result.frames.map(bytes);
            let worst = 0, sum = 0, count = 0, jumps = 0;
            for (let f = 1; f < frames.length; f++) for (let i = 0; i < frames[f].length; i += 4) {
                let pixel = 0;
                for (let c = 0; c < 3; c++) { const d = Math.abs(frames[f][i + c] - frames[f - 1][i + c]) / 255; pixel = Math.max(pixel, d); sum += d; count++; }
                worst = Math.max(worst, pixel);
                if (pixel > 0.01) jumps++;
            }
            const detail = `max ${worst.toFixed(4)}, mean ${(sum / count).toFixed(6)}, pixels changing > 0.01: ${jumps} of ${(frames.length - 1) * WIDTH * HEIGHT} (${(jumps / ((frames.length - 1) * WIDTH * HEIGHT) * 100).toFixed(4)}%)`;
            if (!step) gate(`${name}: consecutive frames identical`, worst === 0, detail);
            else if (aa === "none") gate(`${name}: largest change between consecutive frames ≤ 0.01`, worst <= 0.01, detail);
            else console.log(`  (reported) ${name}: ${detail}`);
        }
    }

    if (SECTIONS.has(5)) {
        console.log(`5. screenshots${OUT ? ` → ${OUT}` : " (no --out: not written)"}${TEXTURES ? ` (terrain maps from ${TEXTURES})` : ""}`);
        const textures = Boolean(TEXTURES);
        const hdr = { hdr: true, outputTransform: "aces-fit-srgb", exposure: 1.1, bloom: { intensity: 0.12 }, ao: true, aa: "fxaa" };
        const shafts = { density: 0.022, heightDensity: 0.02, heightFalloff: 0.25, color: [0.07, 0.08, 0.085], anisotropy: 0.75, lightScattering: 0.2, noise: 0.3, noiseScale: 0.06, steps: 40, maxDistance: 60 };
        const misty = { density: 0.03, heightDensity: 0.3, height: 1, heightFalloff: 0.45, color: [0.3, 0.32, 0.36], anisotropy: 0.7, lightScattering: 0.15, noise: 0.5, noiseScale: 0.08, steps: 40, maxDistance: 70 };
        const csm = { light: { shadowCascades: 3, shadowDistance: 70 } };
        for (const [name, options, extra] of [
            ["forest-before", hdr, csm], ["forest-after", { ...hdr, volumetric: shafts }, csm],
            ["forest-ldr-after", { ao: true, volumetric: shafts }, csm],
            ["misty-morning-before", hdr, { ...csm, sun: [0.3, -0.2, 0.93] }], ["misty-morning-after", { ...hdr, volumetric: misty }, { ...csm, sun: [0.3, -0.2, 0.93] }],
            ["meadow-before", hdr, { ...csm, view: "meadow" }], ["meadow-after", { ...hdr, volumetric: shafts }, { ...csm, view: "meadow" }],
        ]) {
            const result = await frame({ kind: "forest", extra: { textures, sky: Boolean(SKY), ...extra }, options });
            console.log(`    ${name}: stats.volumetric ${result.stats.volumetric ?? "-"}, ao ${result.stats.ao ?? "-"}, targets ${result.targets.join(", ")}, GL error ${result.error}`);
            if (result.error) failed = true;
            await save(name, bytes(result.pixels));
        }
    }

    if (SECTIONS.has(6)) {
        console.log(`6. cost per frame, forest, median of ${FRAMES} (SwiftShader, software: relative only)`);
        const time = (options, extra = {}) => page.evaluate(o => window.time(o), { kind: "forest", width: WIDTH, height: HEIGHT, frames: FRAMES, options, extra });
        for (const [name, base] of [["LDR + FXAA + AO", { ao: true }], ["HDR ACES + bloom + FXAA + AO", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, ao: true }]]) {
            const off = await time(base);
            const parts = [`off ${off.median.toFixed(0)} ms (p90 ${off.p90.toFixed(0)})`];
            for (const [label, volumetric, extra] of [["steps 16", { steps: 16 }], ["steps 24", { steps: 24 }], ["steps 48", { steps: 48 }],
                ["24 + noise", { steps: 24, noise: 0.5 }], ["24, 3 cascades", { steps: 24 }, { light: { shadowCascades: 3 } }]]) {
                // The cascaded case against the same scene with cascades and no fog.
                const reference = extra ? await time(base, extra) : off;
                const on = await time({ ...base, volumetric }, extra);
                parts.push(`${label} ${on.median.toFixed(0)} ms (+${(on.median - reference.median).toFixed(0)}, ${((on.median / reference.median - 1) * 100).toFixed(0)}%${extra ? ` over ${reference.median.toFixed(0)} ms` : ""})`);
            }
            console.log(`  ${name}: ${parts.join("; ")}`);
        }
    }

    if (errors.length) { failed = true; console.log("page errors / warnings:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "volumetric-check: FAIL" : "volumetric-check: PASS");
process.exit(failed ? 1 : 0);
