#!/usr/bin/env node
// Real-browser checks of AAA-05: the layered terrain material (GF_TERRAIN_LAYERS) of Terrain3D.
//
//   node scripts/terrain-layers-check.mjs [--baseline <engine dir>] [--out dir] [--textures dir] [--sections 1,2,...]
//
// Test textures are generated in code (tileable Voronoi stones, value-noise moss, grid lines);
// `--textures dir` (screenshots only) loads CC0 1k maps from that directory instead (see section 8).
//
// 1. Unused = identical: a terrain with painted splat layers (one with an sRGB albedo texture),
//    Grass3D on it, a box, drawn in LDR, HDR + bloom + FXAA, MSAA and with `ao`: with `--baseline`
//    (a checkout of the engine before AAA-05, e.g. `git archive origin/master src`) the frames must
//    be byte-identical (SHA-256 of the pixels).
// 2. Every layered program compiles and draws without GL errors or warnings: GGX, + IBL, + wetness,
//    + GTAO, + CSM (2 cascades) with Poisson, all of them at once (16 fragment samplers, the WebGL2
//    minimum), HDR + bloom + FXAA, MSAA; hex tiling, triplanar,
//    height blend, rules and detail fade on.
// 3. Triplanar at 60°: an orthographic view square to a 60° slope and one of flat ground at the same
//    scale, a grid texture (a line every 0.5 m). Period of the lines on screen per axis
//    (autocorrelation of the luminance, sub-pixel peak), texel density ratio slope / flat. Gate:
//    with `triplanar` ≤ 1.5× on both axes (planar mapping, the before: 2× along the slope).
// 4. Height blend: moss → rock painted as a linear ramp over 8 m, flat ground seen from above,
//    ambient light only (moss pure green, rock pure red: the rock weight is r / (r + g) per pixel).
//    The measured weight is compared with the linear ramp t and with the height-blend prediction
//    from the generated height maps. Gates: heightBlend 8 → |w − prediction| small (and large for a
//    prediction from the maps sampled elsewhere), |w − t| large, within each 1/16 of the band (t
//    about constant) corr(w, h_rock − h_moss) > 0.5 (w is nearly binary: a step of the height
//    difference); heightBlend 0 (control) → w = t, no correlation.
// 5. Anti-tiling: a stones texture repeated every 2 m on flat ground seen from above (a repeat =
//    64 px); normalised autocorrelation of the luminance at the repeat period, hex tiling off vs on.
//    Gate: the peak drops by at least half.
// 6. Rules on the CPU = rules on the GPU, and Grass3D follows them: a hillside whose rock layer
//    has a slope rule, seen from above with flat colours: the GPU rock weight against the CPU
//    `LayerWeightsAt`; the share of grass blades on slopes over 40° with and without the rule.
// 7. Cost (SwiftShader, relative only): the hillside at the size, splat vs layered.
// 8. Screenshots (--out): the hillside with Grass3D and `ao`, before (SC1-07 splat, slope-painted)
//    and after (rules, PBR layers, triplanar rock, height blend, hex tiling); a cliff close-up.
//
// Playwright is not a dependency of the engine: the script skips (exit 0) without it.
import { createServer } from "node:http";
import { readFile, mkdir, writeFile, readdir } from "node:fs/promises";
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
const BASELINE = option("baseline", null) ? resolve(option("baseline")) : null;
const OUT = option("out", null);
const TEXTURES = option("textures", null) ? resolve(option("textures")) : null;
const SECTIONS = new Set(option("sections", "1,2,3,4,5,6,7,8").split(",").map(Number));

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
    console.log("terrain-layers-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as Current from "/src/3d/index.js";
const engines = { current: Current };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");

const T = (E, position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
function random(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/* Generated tileable maps (size² Float32 0..1 or RGB), canvas row 0 = top. -------------------- */
const maps = new Map();
function cached(key, make) { if (!maps.has(key)) maps.set(key, make()); return maps.get(key); }
/** Tileable value noise (period cells), fbm of octaves. */
function noiseMap(size, cells, octaves, seed) {
    const out = new Float32Array(size * size);
    let amplitude = 1, total = 0;
    for (let o = 0; o < octaves; o++) {
        const n = cells << o, next = random(seed + o * 101), lattice = Float32Array.from({ length: n * n }, () => next());
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const fx = x / size * n, fy = y / size * n, i = Math.floor(fx), j = Math.floor(fy);
            let tx = fx - i, ty = fy - j; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
            const at = (a, b) => lattice[((b % n) * n) + (a % n)];
            out[y * size + x] += amplitude * ((at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - ty) + (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * ty);
        }
        total += amplitude; amplitude *= 0.5;
    }
    for (let k = 0; k < out.length; k++) out[k] /= total;
    return out;
}
/** Tileable Voronoi stones: height (domed cells, random height each), cell id, crack (F2 - F1). */
function stoneMap(size, count, seed) {
    const next = random(seed), points = Array.from({ length: count }, () => [next() * size, next() * size, 0.55 + 0.45 * next(), next()]);
    const height = new Float32Array(size * size), crack = new Float32Array(size * size), shade = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        let f1 = Infinity, f2 = Infinity, best = 0;
        for (let p = 0; p < count; p++) {
            let dx = Math.abs(x - points[p][0]), dy = Math.abs(y - points[p][1]);
            dx = Math.min(dx, size - dx); dy = Math.min(dy, size - dy);
            const d = Math.hypot(dx, dy);
            if (d < f1) { f2 = f1; f1 = d; best = p; } else if (d < f2) f2 = d;
        }
        const radius = size / Math.sqrt(count) * 0.75;
        const dome = Math.sqrt(Math.max(0, 1 - (f1 / radius) ** 2));
        const edge = Math.min(1, (f2 - f1) / 6);
        height[y * size + x] = points[best][2] * dome * (0.25 + 0.75 * edge);
        crack[y * size + x] = edge; shade[y * size + x] = points[best][3];
    }
    return { height, crack, shade };
}
function toCanvas(size, pixel) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const g = canvas.getContext("2d"), image = g.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const [r, gg, b] = pixel(x, y), o = (y * size + x) * 4;
        image.data[o] = Math.round(Math.min(1, Math.max(0, r)) * 255); image.data[o + 1] = Math.round(Math.min(1, Math.max(0, gg)) * 255);
        image.data[o + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255); image.data[o + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    return canvas;
}
const gray = (size, data) => toCanvas(size, (x, y) => { const v = data[y * size + x]; return [v, v, v]; });
/** Tangent-space normal map of a tileable height map (central differences, wrap). */
function normalCanvas(size, data, strength) {
    return toCanvas(size, (x, y) => {
        const at = (a, b) => data[((b + size) % size) * size + ((a + size) % size)];
        // Canvas y runs down = -v: the v slope is minus the row difference.
        const du = (at(x + 1, y) - at(x - 1, y)) * 0.5 * strength, dv = -(at(x, y + 1) - at(x, y - 1)) * 0.5 * strength;
        const l = Math.hypot(du, dv, 1);
        return [(-du / l) * 0.5 + 0.5, (-dv / l) * 0.5 + 0.5, (1 / l) * 0.5 + 0.5];
    });
}
const SIZE = 256;
function generated(E) {
    return cached("generated", () => {
        const stones = stoneMap(SIZE, 46, 7), moss = noiseMap(SIZE, 8, 4, 21), dirt = noiseMap(SIZE, 16, 3, 33), grass = noiseMap(SIZE, 32, 3, 45);
        const mossHeight = moss.map(v => 0.15 + 0.5 * v);
        const linear = canvas => new E.Texture(canvas, { colorSpace: "linear" });
        const srgb = canvas => new E.Texture(canvas, { colorSpace: "srgb" });
        return {
            stones, mossHeight,
            rock: {
                albedo: srgb(toCanvas(SIZE, (x, y) => { const k = y * SIZE + x, v = (0.45 + 0.35 * stones.shade[k]) * (0.35 + 0.65 * stones.crack[k]); return [v * 1.02, v, v * 0.95]; })),
                normal: linear(normalCanvas(SIZE, stones.height, 24)), height: linear(gray(SIZE, stones.height)),
                roughness: linear(gray(SIZE, stones.crack.map(v => 0.75 + 0.25 * (1 - v)))), ao: linear(gray(SIZE, stones.crack.map(v => 0.55 + 0.45 * v))),
            },
            moss: {
                albedo: srgb(toCanvas(SIZE, (x, y) => { const v = 0.55 + 0.45 * moss[y * SIZE + x]; return [0.36 * v, 0.5 * v, 0.2 * v]; })),
                normal: linear(normalCanvas(SIZE, mossHeight, 6)), height: linear(gray(SIZE, mossHeight)),
            },
            dirt: {
                albedo: srgb(toCanvas(SIZE, (x, y) => { const v = 0.6 + 0.4 * dirt[y * SIZE + x]; return [v, 0.82 * v, 0.62 * v]; })),
                normal: linear(normalCanvas(SIZE, dirt, 8)), height: linear(gray(SIZE, dirt.map(v => 0.2 + 0.6 * v))),
            },
            grass: {
                albedo: srgb(toCanvas(SIZE, (x, y) => { const v = 0.6 + 0.4 * grass[y * SIZE + x]; return [0.42 * v, 0.55 * v, 0.24 * v]; })),
                normal: linear(normalCanvas(SIZE, grass, 4)), height: linear(gray(SIZE, grass.map(v => 0.3 + 0.4 * v))),
            },
            grid: srgb(toCanvas(SIZE, (x, y) => { const line = x % 32 < 3 || y % 32 < 3; return line ? [0.02, 0.02, 0.02] : [0.95, 0.95, 0.95]; })),
            stonesAlbedo: srgb(gray(SIZE, stones.height.map((v, k) => (0.2 + 0.8 * v) * (0.4 + 0.6 * stones.crack[k])))),
        };
    });
}

/** Poly Haven (or any) maps from /textures/<name>_<kind>.jpg|png, loaded as images (screenshots). */
async function external(E, names) {
    const load = (file, colorSpace) => new Promise(done => {
        const image = new Image();
        image.onload = () => done(new E.Texture(image, { colorSpace }));
        image.onerror = () => done(null);
        image.src = "/textures/" + file;
    });
    const out = {};
    for (const [layer, prefix] of Object.entries(names)) {
        const files = window.textureFiles.filter(file => file.startsWith(prefix + "_"));
        const find = kind => files.find(file => file.toLowerCase().includes(kind));
        out[layer] = {
            albedo: await load(find("diff"), "srgb"),
            normal: await load(find("nor_gl"), "linear"),
            roughness: await load(find("rough"), "linear"),
            ao: find("_ao") ? await load(find("_ao"), "linear") : null,
            height: await load(find("disp"), "linear"),
        };
    }
    return out;
}

/* Scenes ---------------------------------------------------------------------------------------- */

function flatTerrain(E, options = {}) {
    const n = options.resolution ?? 65;
    return new E.Terrain3D({ heights: { width: n, height: n, data: new Float32Array(n * n) }, size: options.size ?? [32, 32], heightScale: 1, chunkSize: 64, ...options });
}
function ambientScene(E) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 1 }));
    return scene;
}
const topDown = (E, viewHeight, height = 60) => new E.OrthographicCamera({ position: [0, height, 0], target: [0, 0, 0], up: [0, 0, -1], viewHeight, near: 1, far: 400 });

/** Hillside heights: rolling ground, a terraced ridge with cliffs to the north, a valley. */
function hillHeights(n) {
    const data = new Float32Array(n * n), noise = noiseMap(n, 6, 4, 9);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = i / (n - 1) - 0.5, z = j / (n - 1) - 0.5;
        let h = 0.18 + 0.12 * noise[j * n + i] + 0.05 * Math.sin(x * 11) * Math.cos(z * 9);
        // The ridge: rises towards -z; terraces with steep risers (cliffs).
        const ridge = Math.max(0, -z - 0.05) * 2.2 + 0.25 * noise[((j * 3) % n) * n + ((i * 3) % n)] * Math.max(0, -z);
        const steps = 5, s = ridge * steps, f = s - Math.floor(s);
        h += (Math.floor(s) + Math.min(1, Math.max(0, (f - 0.6) / 0.25)) ** 2 * (3 - 2 * Math.min(1, Math.max(0, (f - 0.6) / 0.25)))) / steps * 0.62;
        data[j * n + i] = h;
    }
    return { width: n, height: n, data };
}
/** A painted splat: a dirt path (layer 1) winding along the valley; the rest grass (layer 0). */
function hillSplat(n, size) {
    const data = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = (i / (n - 1) - 0.5) * size, z = (j / (n - 1) - 0.5) * size;
        const d = Math.abs(z - 22 - 6 * Math.sin(x * 0.08)), path = Math.min(1, Math.max(0, (2.2 - d) / 1.2));
        data[(j * n + i) * 4] = Math.round(255 * (1 - path)); data[(j * n + i) * 4 + 1] = Math.round(255 * path);
    }
    return { width: n, height: n, channels: 4, bitDepth: 8, data };
}
/** The SC1-07 "before": the splat painted by slope on the CPU (grass, dirt path, moss band, rock over 38°). */
function slopeSplat(terrain, n, size, path) {
    const data = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = (i / (n - 1) - 0.5) * size, z = (j / (n - 1) - 0.5) * size;
        const normal = terrain.NormalAt(x, z), slope = Math.acos(normal[1]) * 180 / Math.PI;
        const rock = Math.min(1, Math.max(0, (slope - 33) / 10)), moss = (1 - rock) * Math.min(1, Math.max(0, (slope - 10) / 10)) * Math.min(1, Math.max(0, normal[2] * 3));
        const p = path.data[(j * n + i) * 4 + 1] / 255;
        const rest = 1 - rock - Math.min(1 - rock, moss);
        data[(j * n + i) * 4] = Math.round(255 * rest * (1 - p)); data[(j * n + i) * 4 + 1] = Math.round(255 * rest * p);
        data[(j * n + i) * 4 + 2] = Math.round(255 * Math.min(1 - rock, moss)); data[(j * n + i) * 4 + 3] = Math.round(255 * rock);
    }
    return { width: n, height: n, channels: 4, bitDepth: 8, data };
}
/** Moss in noisy patches on ground facing up and +z (away from the sun); rock on steep ground. */
const HILL_RULES = {
    moss: { slope: [0, 44], facing: { direction: [0, 0.6, 1], min: 0.5 }, noise: { scale: 7, threshold: 0.5, softness: 0.08, seed: 3 }, softness: { slope: 5, facing: 0.12 } },
    rock: { slope: [38, 90], softness: { slope: 5 } },
};
/**
 * The hillside. extra: { layered (true), textures (the layer maps, else generated), grass (true),
 * view ("wide" | "cliff" | "top"), flat (flat colours, no maps: section 6), rules (true) }.
 */
function hillside(E, extra = {}) {
    const n = 257, size = 128;
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.62, 0.72, 0.86, 1];
    scene.environment = { state: { time: 2, phase: 0.45, sunDirection: [-0.45, -0.75, 0.5], sunLight: [1, 1, 1], wind: [0.6, 0, 0.25, 0.4], wetness: 0 } };
    if (extra.flat) scene.Add(new E.AmbientLight({ intensity: 1 }));
    else {
        scene.Add(new E.DirectionalLight({ direction: [-0.45, -0.75, 0.5], color: [1, 0.95, 0.86], intensity: 1.25, castShadow: true, shadowDistance: 70, shadowMapSize: 2048 }));
        scene.Add(new E.AmbientLight({ intensity: 0.22 }));
        scene.Add(new E.HemisphereLight({ skyColor: [0.6, 0.72, 0.9], groundColor: [0.26, 0.23, 0.17], intensity: 0.6 }));
    }
    const heights = hillHeights(n), path = hillSplat(n, size);
    const settings = { heights, size: [size, size], heightScale: 30, chunkSize: 64 };
    const maps = extra.textures ?? generated(E);
    // Generated maps are grey-ish and tinted by the layer colours; real (Poly Haven) maps carry their colour.
    const tint = (color, real = [1, 1, 1]) => (extra.textures ? real : color);
    let terrain;
    if (extra.flat) {
        terrain = new E.Terrain3D({ ...settings, splat: path, layers: [
            { color: [0, 0.6, 0] }, { color: [0, 0, 0.6] }, { color: [0, 0.3, 0.3], rules: extra.rules === false ? undefined : HILL_RULES.moss },
            { color: [0.6, 0, 0], rules: extra.rules === false ? undefined : HILL_RULES.rock }] });
    } else if (extra.layered === false) {
        const probe = new E.Terrain3D({ ...settings });
        terrain = new E.Terrain3D({ ...settings, splat: slopeSplat(probe, n, size, path),
            layers: [{ color: tint([1, 1, 1]), tiling: 3 }, { color: tint([0.8, 0.72, 0.6]), tiling: 3 }, { color: tint([1, 1, 1]), tiling: 4 }, { color: tint([0.85, 0.85, 0.85]), tiling: 8 }],
            textures: [maps.grass.albedo, maps.dirt.albedo, maps.moss.albedo, maps.rock.albedo] });
    } else {
        const set = m => ({ normal: m.normal, roughness: m.roughness ?? null, ao: m.ao ?? null, height: m.height });
        terrain = new E.Terrain3D({ ...settings, splat: path, heightBlend: 10, antiTiling: extra.hex === false ? "none" : "hex", hexScale: 1, detailFade: [110, 200], triplanarSharpness: 6,
            layers: [
                { name: "grass", color: tint([1, 1, 1]), tiling: 3, roughness: 1 },
                { name: "dirt", color: tint([0.8, 0.72, 0.6]), tiling: 3, roughness: 1 },
                { name: "moss", color: tint([1, 1, 1]), tiling: 4, roughness: 1, rules: HILL_RULES.moss },
                { name: "rock", color: tint([0.85, 0.85, 0.85]), tiling: 8, roughness: 1, triplanar: extra.triplanar === false ? undefined : 30, normalScale: 1.2, rules: HILL_RULES.rock },
            ],
            textures: [maps.grass.albedo, maps.dirt.albedo, maps.moss.albedo, maps.rock.albedo],
            layerMaps: [set(maps.grass), set(maps.dirt), set(maps.moss), set(maps.rock)] });
    }
    for (const mesh of terrain.meshes) scene.Add(mesh);
    let grass = null;
    if (extra.grass !== false) {
        grass = new E.Grass3D({ terrain, density: extra.density ?? 40, layer: 0, seed: 3, lodDistance: 14, fadeStart: 45, fadeEnd: 60, castShadow: false, chunkSize: 16,
            height: [0.25, 0.5], color: [0.13, 0.22, 0.06], tipColor: [0.36, 0.44, 0.15], rootBlend: extra.textures ? 0 : 0.25 });
        for (const mesh of grass.meshes) scene.Add(mesh);
    }
    const views = {
        wide: { position: [10, 4, 40], target: [-8, 14, -30], fov: 60 },
        top: null,
    };
    let camera;
    if (extra.view === "top") camera = topDown(E, size, 120);
    else if (extra.view === "cliff") {
        // The first riser steeper than 55° going up the ridge along x = -8, seen from 9 m in front of it.
        let z = -4;
        while (z > -60 && Math.acos(terrain.NormalAt(-8, z)[1]) < 55 * Math.PI / 180) z -= 0.25;
        let top = z;
        while (top > -64 && Math.acos(terrain.NormalAt(-8, top)[1]) > 35 * Math.PI / 180) top -= 0.25;
        const middle = (z + top) / 2, eye = [-5, terrain.HeightAt(-5, z + 9) + 1.7, z + 9];
        camera = new E.PerspectiveCamera({ position: eye, target: [-9, (terrain.HeightAt(-8, z) + terrain.HeightAt(-8, top)) / 2, middle], fov: 55, near: 0.1, far: 600 });
    } else {
        const raw = views[extra.view ?? "wide"];
        camera = new E.PerspectiveCamera({ ...raw, position: [raw.position[0], raw.position[1] + terrain.HeightAt(raw.position[0], raw.position[2]), raw.position[2]], near: 0.1, far: 600 });
    }
    return { scene, camera, terrain, grass };
}

/** Section 1: the unused scene (SC1-07 splat + Grass3D + a box). */
function unused(E) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.6, 0.72, 0.88, 1];
    scene.environment = { state: { time: 3, phase: 0.45, sunDirection: [-0.5, -0.8, 0.45], sunLight: [1, 1, 1], wind: [0.8, 0, 0.3, 0.4], wetness: 0 } };
    scene.Add(new E.DirectionalLight({ direction: [-0.5, -0.8, 0.45], intensity: 1.1, castShadow: true, shadowDistance: 30 }));
    scene.Add(new E.AmbientLight({ intensity: 0.25 }));
    scene.Add(new E.HemisphereLight({ skyColor: [0.6, 0.72, 0.9], groundColor: [0.25, 0.24, 0.16], intensity: 0.55 }));
    const n = 129, heights = new Float32Array(n * n), splat = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = i / (n - 1) - 0.5, z = j / (n - 1) - 0.5;
        heights[j * n + i] = 0.5 + 0.18 * Math.sin(x * 9.1 + 0.4) * Math.cos(z * 7.3);
        const path = Math.abs(z * 64 - 5 * Math.sin(x * 5) - 2) < 1.5;
        splat[(j * n + i) * 4] = path ? 0 : 255; splat[(j * n + i) * 4 + 1] = path ? 255 : 0;
    }
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const g = canvas.getContext("2d");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { g.fillStyle = (x + y) % 2 ? "#8a7a5a" : "#6f604a"; g.fillRect(x, y, 1, 1); }
    const terrain = new E.Terrain3D({ heights: { width: n, height: n, data: heights }, size: [64, 64], heightScale: 2.5, chunkSize: 32,
        splat: { width: n, height: n, channels: 4, bitDepth: 8, data: splat },
        layers: [{ color: [0.13, 0.2, 0.06], roughness: 0.95 }, { color: [1, 1, 1], roughness: 0.9, tiling: 2 }], textures: [null, new E.Texture(canvas, { colorSpace: "srgb" })] });
    for (const mesh of terrain.meshes) scene.Add(mesh);
    const grass = new E.Grass3D({ terrain, density: 30, layer: 0, seed: 3, castShadow: false });
    for (const mesh of grass.meshes) scene.Add(mesh);
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ albedoColor: [0.6, 0.5, 0.4, 1], brdf: "ggx" }), transform: T(E, [1, terrain.HeightAt(1, -3) + 0.5, -3]) }));
    const at = (x, z, dy) => [x, terrain.HeightAt(x, z) + dy, z];
    return { scene, camera: new E.PerspectiveCamera({ position: at(2, 9, 2), target: at(-2, -12, 0.5), fov: 55, near: 0.05, far: 300 }) };
}

/** Section 2: a layered terrain with every layered feature on, plus optional IBL / wetness. */
function layeredMatrix(E, { ibl = false, wet = false, cascades = 1 } = {}) {
    const built = hillside(E, { grass: false });
    const { scene, terrain } = built;
    const light = scene.lights?.find?.(l => l.castShadow) ?? null;
    if (cascades > 1) for (const l of scene.lights ?? []) if (l.castShadow) { l.shadowCascades = cascades; l.shadowFilter = "poisson"; }
    if (wet) terrain.material.wetness = 0.6;
    if (ibl) {
        const GRADIENT = "uniform vec3 uTop;\\nuniform vec3 uBottom;\\nvec3 gfSky(vec3 d) { return mix(uBottom, uTop, 0.5 + 0.5 * d.y); }";
        built.environment = scene.Add(new E.EnvironmentLight({ source: new E.Sky({ type: "shader", params: { source: GRADIENT, uniforms: { uTop: [0.6, 0.7, 0.9], uBottom: [0.2, 0.18, 0.15] } } }), size: 32, levels: 4 }));
    }
    return built;
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

function draw(E, built, width, height, options = {}, antialias = true, frames = 1) {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const warnings = [];
    const warn = console.warn;
    console.warn = (...a) => { warnings.push(a.join(" ")); warn(...a); };
    try {
        const { scene, camera } = built;
        camera.aspect = width / height;
        if (built.environment) renderer.BakeEnvironment(built.environment, scene);
        const gl = renderer.gl, probe = new Uint8Array(4), times = [];
        renderer.Render(scene, camera);
        for (let i = 1; i < frames; i++) {
            const start = performance.now();
            renderer.Render(scene, camera);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
            times.push(performance.now() - start);
        }
        const pixels = new Uint8Array(width * height * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        const result = { pixels, stats: JSON.parse(JSON.stringify(renderer.stats)), warnings, times, error: gl.getError(),
            renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) };
        renderer.Dispose();
        E.WebGL3DRenderer.ReleaseContext(gl);
        return result;
    } finally {
        console.warn = warn;
    }
}

window.frame = ({ engine = "current", kind, extra = {}, width, height, options = {}, antialias = true, frames = 1 }) => {
    const E = engines[engine];
    const built = kind === "unused" ? unused(E) : kind === "matrix" ? layeredMatrix(E, extra) : hillside(E, extra);
    const result = draw(E, built, width, height, options, antialias, frames);
    return { ...result, pixels: encode(result.pixels) };
};

window.hillsideShot = async ({ width, height, extra, options, names }) => {
    const E = engines.current;
    const textures = names ? await external(E, names) : null;
    const built = hillside(E, { ...extra, textures });
    const result = draw(E, built, width, height, options, true);
    return { ...result, pixels: encode(result.pixels) };
};

/* Measurements (in the page: the generated maps are here) ---------------------------------------- */

const luminance = (p, k) => 0.2126 * p[k * 4] + 0.7152 * p[k * 4 + 1] + 0.0722 * p[k * 4 + 2];
/** Mean-subtracted autocorrelation of a w×h luminance crop at integer lags (normalised by lag 0). */
function autocorrelation(values, w, h, lx, ly) {
    let mean = 0;
    for (const v of values) mean += v;
    mean /= values.length;
    let sum = 0, zero = 0, n = 0, n0 = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const a = values[y * w + x] - mean;
        zero += a * a; n0++;
        const x2 = x + lx, y2 = y + ly;
        if (x2 < 0 || y2 < 0 || x2 >= w || y2 >= h) continue;
        sum += a * (values[y2 * w + x2] - mean); n++;
    }
    return (sum / n) / (zero / n0);
}
/** The autocorrelation period along one axis (lag 6..max), refined to sub-pixel by a parabola. */
function period(values, w, h, axis, max = 140) {
    const r = [];
    for (let lag = 0; lag <= max; lag++) r.push(autocorrelation(values, w, h, axis === 0 ? lag : 0, axis === 1 ? lag : 0));
    // The first local maximum that reaches 60% of the highest one (a fundamental, not a ripple or a harmonic).
    const highest = Math.max(...r.slice(6, max));
    let best = -1;
    for (let lag = 6; lag < max; lag++) if (r[lag] > r[lag - 1] && r[lag] >= r[lag + 1] && r[lag] >= 0.6 * highest) { best = lag; break; }
    if (best < 0) return { period: NaN, peak: NaN };
    const a = r[best - 1], b = r[best], c = r[best + 1], offset = 0.5 * (a - c) / (a - 2 * b + c);
    return { period: best + offset, peak: b };
}
function crop(pixels, width, x0, y0, w, h) {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = luminance(pixels, (y0 + y) * width + x0 + x);
    return out;
}

/** Section 3: texel density on a 60° slope (triplanar or not) against flat ground. */
window.texelDensity = ({ triplanar }) => {
    const E = engines.current, maps = generated(E), size = 384;
    const layer = { color: [1, 1, 1], tiling: 4, roughness: 1, ...(triplanar ? { triplanar: 45 } : {}) };
    // Flat ground, from above: a line every 0.5 m, 64 px per metre.
    const flatScene = ambientScene(E);
    const flat = flatTerrain(E, { layers: [layer], textures: [maps.grid], heightBlend: triplanar ? 0 : 0.001 });
    for (const mesh of flat.meshes) flatScene.Add(mesh);
    const a = draw(E, { scene: flatScene, camera: topDown(E, 6) }, size, size, { aa: "none" }, false);
    // A 60° plane rising along +x, seen square on.
    const n = 65, side = 24, tan = Math.tan(Math.PI / 3), data = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[j * n + i] = i / (n - 1);
    const slopeScene = ambientScene(E);
    const slope = new E.Terrain3D({ heights: { width: n, height: n, data }, size: [side, side], heightScale: tan * side, chunkSize: 64,
        layers: [layer], textures: [maps.grid], heightBlend: triplanar ? 0 : 0.001 });
    for (const mesh of slope.meshes) slopeScene.Add(mesh);
    const center = [0, tan * side / 2, 0], normal = [-Math.sin(Math.PI / 3), Math.cos(Math.PI / 3), 0];
    const camera = new E.OrthographicCamera({ position: center.map((v, k) => v + normal[k] * 30), target: center, viewHeight: 6, near: 1, far: 100 });
    const b = draw(E, { scene: slopeScene, camera }, size, size, { aa: "none" }, false);
    const c0 = 64, w = 256;
    const fl = crop(a.pixels, size, c0, c0, w, w), sl = crop(b.pixels, size, c0, c0, w, w);
    const result = { error: a.error || b.error, warnings: [...a.warnings, ...b.warnings] };
    for (const [axis, name] of [[0, "x"], [1, "y"]]) {
        const pf = period(fl, w, w, axis), ps = period(sl, w, w, axis);
        result[name] = { flat: pf.period, slope: ps.period, ratio: ps.period / pf.period };
    }
    result.pixels = encode(b.pixels);
    return result;
};

/** Section 4: the moss -> rock transition band (rock weight per pixel vs the linear ramp and the prediction). */
window.transition = ({ sharpness }) => {
    const E = engines.current, g = generated(E), size = 512, view = 8, tiling = 4;
    // Painted ramp: layer 0 (moss) -> layer 1 (rock) linearly over x in [-4, 4].
    const n = 129, span = 32, data = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = (i / (n - 1) - 0.5) * span, t = Math.min(1, Math.max(0, (x + 4) / 8));
        data[(j * n + i) * 4] = Math.round(255 * (1 - t)); data[(j * n + i) * 4 + 1] = Math.round(255 * t);
    }
    const scene = ambientScene(E);
    const terrain = flatTerrain(E, { size: [span, span], resolution: n, splat: { width: n, height: n, channels: 4, bitDepth: 8, data },
        heightBlend: sharpness, layers: [{ color: [0, 0.6, 0], tiling, roughness: 1 }, { color: [0.6, 0, 0], tiling, roughness: 1 }],
        layerMaps: [{ height: g.moss.height }, { height: g.rock.height }] });
    for (const mesh of terrain.meshes) scene.Add(mesh);
    const frame = draw(E, { scene, camera: topDown(E, view) }, size, size, { aa: "none" }, false);
    const p = frame.pixels;
    // The painted weights are quantised to 8 bits per sample, then interpolated: the ramp t.
    const sampleT = x => { const fx = (x / span + 0.5) * (n - 1), i = Math.floor(fx), f = fx - i; const at = k => data[(k * 4) + 1] / 255; return at(i) * (1 - f) + at(i + 1) * f; };
    const heightAt = (map, x, z) => {
        // Texture coordinate = world / tiling (u along x, v along z); canvas row 0 is v = 1.
        const u = x / tiling, v = z / tiling;
        const fx = (u - Math.floor(u)) * SIZE - 0.5, fy = (1 - (v - Math.floor(v))) * SIZE - 0.5;
        const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
        const at = (a, b) => map[(((b % SIZE) + SIZE) % SIZE) * SIZE + (((a % SIZE) + SIZE) % SIZE)];
        return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
    };
    const quant = v => Math.round(v * 255) / 255;
    const s = { n: 0, errPred: 0, errLinear: 0, decided: 0, cov: 0, va: 0, vb: 0, ma: 0, mb: 0 };
    const columns = new Array(16).fill(0).map(() => ({ sum: 0, n: 0, linear: 0 }));
    const pairs = [], bins = Array.from({ length: 16 }, () => []);
    for (let py = 8; py < size - 8; py++) for (let px = 0; px < size; px++) {
        const k = py * size + px, r = p[k * 4], gg = p[k * 4 + 1];
        if (r + gg < 8) continue;
        const w = r / (r + gg);
        const x = ((px + 0.5) / size - 0.5) * view, z = -((py + 0.5) / size - 0.5) * view;
        const t = sampleT(x);
        if (t < 0.03 || t > 0.97) continue;
        const hm = quant(heightAt(g.mossHeight, x, z)), hr = quant(heightAt(g.stones.height, x, z));
        let pred = t;
        if (sharpness > 0) {
            const vm = 1 - t + hm, vr = t + hr, top = Math.max(vm, vr), d = 1 / sharpness;
            const bm = Math.max(vm - top + d, 0), br = Math.max(vr - top + d, 0);
            pred = br / (bm + br);
        }
        // The same prediction from the height maps sampled elsewhere (a texture the blend does not follow).
        const hm2 = quant(heightAt(g.mossHeight, x + 1.37, z + 0.91)), hr2 = quant(heightAt(g.stones.height, x + 1.37, z + 0.91));
        let other = t;
        if (sharpness > 0) {
            const vm = 1 - t + hm2, vr = t + hr2, top = Math.max(vm, vr), d = 1 / sharpness;
            const bm = Math.max(vm - top + d, 0), br = Math.max(vr - top + d, 0);
            other = br / (bm + br);
        }
        s.errOther = (s.errOther ?? 0) + Math.abs(w - other);
        s.n++; s.errPred += Math.abs(w - pred); s.errLinear += Math.abs(w - t);
        if (w < 0.05 || w > 0.95) s.decided++;
        pairs.push([w - t, hr - hm]);
        const c = Math.min(15, Math.floor(t * 16));
        bins[c].push([w, hr - hm]);
        columns[c].sum += w; columns[c].n++; columns[c].linear += t;
    }
    const ma = pairs.reduce((a, q) => a + q[0], 0) / pairs.length, mb = pairs.reduce((a, q) => a + q[1], 0) / pairs.length;
    for (const [a, b] of pairs) { s.cov += (a - ma) * (b - mb); s.va += (a - ma) ** 2; s.vb += (b - mb) ** 2; }
    // Within each 1/16 of the band (t about constant): corr(w, h_rock - h_moss), weighted by pixels.
    let within = 0, weight = 0;
    for (const bin of bins) {
        if (bin.length < 50) continue;
        const a0 = bin.reduce((x, q) => x + q[0], 0) / bin.length, b0 = bin.reduce((x, q) => x + q[1], 0) / bin.length;
        let cv = 0, va = 0, vb = 0;
        for (const [a, b] of bin) { cv += (a - a0) * (b - b0); va += (a - a0) ** 2; vb += (b - b0) ** 2; }
        if (va < 1e-9 * bin.length || vb <= 0) continue;
        within += cv / Math.sqrt(va * vb) * bin.length; weight += bin.length;
    }
    return {
        error: frame.error, warnings: frame.warnings, pixels: s.n,
        maePrediction: s.errPred / s.n, maeOther: s.errOther / s.n, maeLinear: s.errLinear / s.n, decided: s.decided / s.n,
        correlation: s.cov / Math.sqrt(s.va * s.vb), within: weight ? within / weight : 0,
        profile: columns.map(c => [+(c.linear / c.n).toFixed(3), +(c.sum / c.n).toFixed(3)]),
        image: encode(p),
    };
};

/** Section 5: autocorrelation at the repeat period, hex tiling off / on. */
window.tiling = ({ hex }) => {
    const E = engines.current, g = generated(E), size = 512;
    const scene = ambientScene(E);
    const terrain = flatTerrain(E, { size: [40, 40], layers: [{ color: [1, 1, 1], tiling: 2, roughness: 1 }], textures: [g.stonesAlbedo],
        antiTiling: hex ? "hex" : "none", heightBlend: hex ? 0 : 0.001, layerMaps: [{ height: g.rock.height }] });
    for (const mesh of terrain.meshes) scene.Add(mesh);
    const frame = draw(E, { scene, camera: topDown(E, 16) }, size, size, { aa: "none" }, false);
    const values = crop(frame.pixels, size, 0, 0, size, size);
    const peak = (lx, ly) => { let best = -1; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) best = Math.max(best, autocorrelation(values, size, size, lx + dx, ly + dy)); return best; };
    let mean = 0; for (const v of values) mean += v; mean /= values.length;
    let variance = 0; for (const v of values) variance += (v - mean) ** 2;
    return { error: frame.error, warnings: frame.warnings, x: peak(64, 0), y: peak(0, 64), diagonal: peak(64, 64), std: Math.sqrt(variance / values.length), image: encode(frame.pixels) };
};

/** Section 6: GPU rock weight vs the CPU LayerWeightsAt on the hillside from above; grass on cliffs. */
window.rules = () => {
    const E = engines.current, size = 512;
    const built = hillside(E, { flat: true, grass: false, view: "top" });
    const frame = draw(E, built, size, size, { aa: "none" }, false);
    const p = frame.pixels, terrain = built.terrain;
    let err = 0, n = 0, rockGpu = 0, rockCpu = 0, big = 0;
    for (let py = 4; py < size - 4; py += 3) for (let px = 4; px < size - 4; px += 3) {
        const k = py * size + px;
        const x = ((px + 0.5) / size - 0.5) * 128, z = -((py + 0.5) / size - 0.5) * 128;
        const r = p[k * 4], gg = p[k * 4 + 1], b = p[k * 4 + 2];
        // Layer colours: grass (0, .6, 0), dirt (0, 0, .6), moss (0, .3, .3), rock (.6, 0, 0): rock = r / (r + g + b).
        const total = r + gg + b;
        if (total < 10) continue;
        const gpu = r / total, cpu = terrain.LayerWeightsAt(x, z)[3];
        err += Math.abs(gpu - cpu); n++; rockGpu += gpu; rockCpu += cpu;
        if (Math.abs(gpu - cpu) > 0.25) big++;
    }
    // Grass on layer 0 with and without the rules: share of blades on slopes over 40 degrees.
    const share = rules => {
        const b = hillside(E, { flat: true, grass: true, view: "top", rules, density: 4 });
        let steep = 0, total = 0, bare = 0;
        for (const mesh of b.grass.meshes) for (let k = 0; k < mesh.count; k++) {
            const x = mesh.matrices[k * 16 + 12], z = mesh.matrices[k * 16 + 14];
            total++; if (Math.acos(b.terrain.NormalAt(x, z)[1]) * 180 / Math.PI > 40) steep++;
            // Where the rules leave (nearly) no grass weight.
            if (built.terrain.LayerWeightsAt(x, z)[0] < 0.02) bare++;
        }
        return { blades: total, steep, share: steep / Math.max(1, total), bare: bare / Math.max(1, total) };
    };
    return { error: frame.error, warnings: frame.warnings, mae: err / n, samples: n, mismatched: big / n, rockGpu: rockGpu / n, rockCpu: rockCpu / n,
        grassWithRules: share(true), grassWithout: share(false), image: encode(p) };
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
    if (path.startsWith("/baseline/")) [base, rest] = [BASELINE, path.slice("/baseline".length)];
    else if (path.startsWith("/textures/")) [base, rest] = [TEXTURES, path.slice("/textures".length)];
    if (!base) { response.writeHead(404); response.end(); return; }
    const file = normalize(join(base, rest));
    if (!file.startsWith(base)) { response.writeHead(403); response.end(); return; }
    try {
        const body = await readFile(file);
        response.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
        response.end(body);
    } catch {
        response.writeHead(404); response.end();
    }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));

const bytes = base64 => new Uint8Array(Buffer.from(base64, "base64"));
const sha = data => createHash("sha256").update(data).digest("hex");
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
const f3 = v => Number(v).toFixed(3);
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    page.setDefaultTimeout(0);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error" || (message.type() === "warning" && !message.text().includes("GPU stall due to ReadPixels"))) errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/${BASELINE ? "?baseline" : ""}`);
    await page.waitForFunction(() => window.ready === true);
    const engines = await page.evaluate(() => window.engines);
    if (BASELINE && !engines.includes("baseline")) throw new Error(`--baseline ${BASELINE}: src/3d/index.js did not load`);
    const frame = options => page.evaluate(o => window.frame(o), { width: WIDTH, height: HEIGHT, ...options });
    const save = async (name, pixels, width = WIDTH, height = HEIGHT) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, width, height)); } };

    console.log(`terrain-layers-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. unused = identical frames${BASELINE ? ` to the engine at ${BASELINE}` : " (no --baseline: hashes only)"}`);
        for (const [name, options] of [["LDR", {}], ["HDR + bloom + FXAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }],
            ["MSAA", { aa: "msaa" }], ["LDR + ao", { ao: true }]]) {
            const current = await frame({ kind: "unused", options });
            const hash = sha(bytes(current.pixels));
            if (BASELINE) {
                const before = sha(bytes((await frame({ engine: "baseline", kind: "unused", options })).pixels));
                gate(`${name}: = baseline engine`, before === hash && current.error === 0, `sha256 ${hash.slice(0, 16)} vs ${before.slice(0, 16)}`);
            } else console.log(`    ${name}: sha256 ${hash.slice(0, 16)}`);
        }
    }
    if (SECTIONS.has(2)) {
        console.log("2. layered programs compile and draw (hex, triplanar, height blend, rules, detail fade)");
        let reference = null;
        for (const [name, extra, options] of [["GGX", {}, { aa: "none" }], ["+ IBL", { ibl: true }, { aa: "none" }], ["+ wet", { ibl: true, wet: true }, { aa: "none" }],
            ["+ ao", {}, { ao: true, aa: "none" }], ["+ CSM 2 + Poisson", { cascades: 2 }, { aa: "none" }],
            ["+ IBL + wet + ao + CSM 2 (most samplers: 16)", { ibl: true, wet: true, cascades: 2 }, { ao: true, aa: "none" }],
            ["HDR + bloom + FXAA + ao", {}, { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa", ao: true }], ["MSAA", {}, { aa: "msaa" }]]) {
            const result = await page.evaluate(o => { const r = window.frame(o); return { error: r.error, warnings: r.warnings, pixels: r.pixels, renderer: r.renderer }; },
                { kind: "matrix", extra, options, width: 640, height: 360 });
            const p = bytes(result.pixels);
            let lit = 0; for (let k = 0; k < p.length; k += 4) if (p[k] + p[k + 1] + p[k + 2] > 30) lit++;
            reference ??= result.renderer;
            gate(name, result.error === 0 && result.warnings.length === 0 && lit > p.length / 8, `GL error ${result.error}, warnings ${JSON.stringify(result.warnings)}, lit px ${lit}`);
        }
        console.log(`    renderer: ${reference}`);
    }
    if (SECTIONS.has(3)) {
        console.log("3. triplanar: texel density on a 60° slope vs flat ground (period of a 0.5 m grid on screen)");
        for (const triplanar of [false, true]) {
            const r = await page.evaluate(o => window.texelDensity(o), { triplanar });
            const worst = Math.max(...["x", "y"].map(axis => Math.max(r[axis].ratio, 1 / r[axis].ratio)));
            const detail = `across ${f3(r.x.slope)} / ${f3(r.x.flat)} px = ${f3(r.x.ratio)}, along the slope ${f3(r.y.slope)} / ${f3(r.y.flat)} px = ${f3(r.y.ratio)} → worst ${f3(worst)}×`;
            if (triplanar) gate("triplanar (from 45°): density within 1.5× of flat", worst <= 1.5 && r.error === 0, detail);
            else console.log(`    planar (before): ${detail}`);
            await save(`slope60-${triplanar ? "triplanar" : "planar"}`, bytes(r.pixels), 384, 384);
        }
    }
    if (SECTIONS.has(4)) {
        console.log("4. height blend: moss → rock painted as a linear ramp over 8 m (rock weight per pixel)");
        for (const sharpness of [0, 8]) {
            const r = await page.evaluate(o => window.transition(o), { sharpness });
            const detail = `|w − prediction| ${f3(r.maePrediction)} (from maps offset by (1.37, 0.91) m: ${f3(r.maeOther)}), |w − t| ${f3(r.maeLinear)}, corr(w − t, h_rock − h_moss) ${f3(r.correlation)}, within 1/16 of the band corr(w, h_rock − h_moss) ${f3(r.within)}, decided (w < 0.05 or > 0.95) ${(r.decided * 100).toFixed(1)}% over ${r.pixels} px`;
            if (sharpness) {
                gate("heightBlend 8: follows the height maps, not the ramp", r.maePrediction < 0.06 && r.maeOther > 0.15 && r.maeLinear > 0.15 && r.within > 0.5 && r.error === 0, detail);
                console.log(`    profile [t, mean w] by 1/16 of the band: ${JSON.stringify(r.profile)}`);
            } else gate("heightBlend 0 (control): the linear ramp", r.maeLinear < 0.02 && Math.abs(r.within) < 0.1 && r.error === 0, detail);
            await save(`transition-${sharpness}`, bytes(r.image), 512, 512);
        }
    }
    if (SECTIONS.has(5)) {
        console.log("5. anti-tiling: autocorrelation at the repeat period (64 px), hex tiling off / on");
        const off = await page.evaluate(() => window.tiling({ hex: false }));
        const on = await page.evaluate(() => window.tiling({ hex: true }));
        const before = (off.x + off.y) / 2, after = (on.x + on.y) / 2;
        gate("hex tiling: peak at the period at most half", after <= before / 2 && on.error === 0,
            `before x ${f3(off.x)} y ${f3(off.y)} diagonal ${f3(off.diagonal)}; after x ${f3(on.x)} y ${f3(on.y)} diagonal ${f3(on.diagonal)}; luminance std ${f3(off.std)} → ${f3(on.std)}`);
        await save("tiling-before", bytes(off.image), 512, 512);
        await save("tiling-after", bytes(on.image), 512, 512);
    }
    if (SECTIONS.has(6)) {
        console.log("6. rules: GPU = CPU (LayerWeightsAt), Grass3D on layer 0 avoids the rock rule");
        const r = await page.evaluate(() => window.rules());
        gate("rock weight GPU vs CPU", r.mae < 0.08 && r.error === 0, `mean |Δ| ${f3(r.mae)} over ${r.samples} samples (${(r.mismatched * 100).toFixed(1)}% off by > 0.25: sub-sample normals and noise); rock share GPU ${f3(r.rockGpu)} CPU ${f3(r.rockCpu)}`);
        gate("grass follows the rules", r.grassWithRules.bare < 0.005 && r.grassWithRules.share * 3 < r.grassWithout.share,
            `blades where the rules leave < 2% grass: ${(r.grassWithRules.bare * 100).toFixed(2)}% with the rules, ${(r.grassWithout.bare * 100).toFixed(2)}% without; on slopes > 40°: ${r.grassWithRules.steep} of ${r.grassWithRules.blades} (${(r.grassWithRules.share * 100).toFixed(2)}%) vs ${r.grassWithout.steep} of ${r.grassWithout.blades} (${(r.grassWithout.share * 100).toFixed(2)}%)`);
        await save("rules-top", bytes(r.image), 512, 512);
    }
    if (SECTIONS.has(7)) {
        console.log(`7. cost at ${WIDTH}×${HEIGHT} (SwiftShader: relative only; median of 3 frames after the first)`);
        const median = list => list.slice().sort((a, b) => a - b)[list.length >> 1];
        for (const [name, extra] of [["splat (before)", { layered: false, grass: false }], ["layered: rules + PBR maps + height blend", { grass: false, hex: false, triplanar: false }],
            ["+ triplanar rock", { grass: false, hex: false }], ["+ hex tiling (all)", { grass: false }]]) {
            const r = await page.evaluate(o => { const f = window.frame(o); return { times: f.times, error: f.error }; }, { kind: "hill", extra, options: { aa: "fxaa" }, width: WIDTH, height: HEIGHT, frames: 4 });
            console.log(`    ${name}: ${median(r.times).toFixed(0)} ms`);
        }
    }
    if (SECTIONS.has(8) && OUT) {
        console.log(`8. screenshots → ${OUT}${TEXTURES ? ` (maps from ${TEXTURES})` : " (generated maps)"}`);
        const names = TEXTURES ? { grass: "grass", dirt: "dirt", moss: "moss", rock: "rock" } : null;
        const options = { ao: true, aa: "msaa", hdr: true, outputTransform: "aces-fit-srgb" };
        for (const [name, extra] of [["hillside-before", { layered: false }], ["hillside-after", {}], ["cliff-before", { layered: false, view: "cliff" }], ["cliff-after", { view: "cliff" }]]) {
            const r = await page.evaluate(o => window.hillsideShot(o), { width: WIDTH, height: HEIGHT, extra, options, names });
            if (r.error || r.warnings.length) gate(name, false, `GL error ${r.error}, ${JSON.stringify(r.warnings)}`);
            await save(name, bytes(r.pixels));
            console.log(`    ${name}.png`);
        }
    }
    if (errors.length) gate("page errors", false, errors.slice(0, 5).join(" | "));
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "terrain-layers-check: FAIL" : "terrain-layers-check: PASS");
process.exit(failed ? 1 : 0);
