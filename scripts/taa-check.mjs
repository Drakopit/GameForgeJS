// Real-browser checks of AAA-07: temporal anti-aliasing (`aa: "taa"`).
//
//   node scripts/taa-check.mjs [--size 1280x720] [--ref-size 640x360] [--frames 8] [--baseline <engine dir>]
//                              [--out dir] [--textures dir] [--sections 1,2,3,4,5,6,7,8]   (npm run check:taa)
//
// 1. Off = identical: with `--baseline` (a checkout of the engine before AAA-07, e.g. `git archive
//    origin/master src`), the meadow (Grass3D, FoliageMaterial trees, wind) in LDR + FXAA (the
//    default), HDR + bloom + FXAA, MSAA and LDR + `ao`, and the wet street with SSR + volumetric
//    fog (HDR): frames byte-identical (SHA-256 of the pixels).
// 2. Still image: a static camera without wind keeps its history (reported: the per-frame change
//    after 14 frames, jitter included), and the variant programs compile and draw (GL error 0):
//    foliage and grass, a moving world matrix, instance and CPU-deformed geometry in the velocity
//    pass, HDR and LDR, with AO, SSR and volumetric fog on.
// 3. Grass against the sky: the vegetation check's shimmer measurement (AAA-04 section 3: dolly of
//    2 cm a frame, wind off, edge pixels, flicker = mean |ΔL − ΔL_ref| against a 2×2 supersampled
//    reference) for FXAA and TAA, silhouette pixels (next to the sky) and all edges; FXAA measured
//    0.063 there. TAA runs 16 frames at the start before the measured frames. Gate: the TAA
//    silhouette flicker < 0.063 and < FXAA's in the same run.
// 4. No ghosting: a camera track (dolly + pan) over the grassy meadow with the wind on (the clock
//    1/60 s a frame) and the tree's leaf cards in view; the reference of every frame is a 16×
//    supersampled frame (4×4, no AA) at `--ref-size`. Temporal error = flicker at the edges (as
//    in 3) against it; reported with the mean |L − L_ref|. Gate: TAA temporal error ≤ 0.05.
// 5. Trails: an object (a world-matrix move, an InstancedMesh instance, CPU-deformed positions)
//    crosses a textured wall 6 px a frame, then stops. Every frame against its own 16× reference
//    (no AA): the farthest pixel, outside the object's silhouette in the reference, that differs
//    by more than 0.1 of luminance, while moving and over the 8 frames after the stop. Gate: ≤ 2 px
//    after the stop.
// 6. Effect accumulation: static camera, TAA; SSR at a grazing angle (wet street), GTAO
//    (courtyard, ambient light only) and volumetric fog with light shafts (the volumetric check's
//    window room): the error against a converged reference (TAA blend 0.02, 96 frames, effects on,
//    best quality) after 16 frames, over the pixels the effect changes, with the effects' noise
//    fixed (`taa.effects: false`) and rotating (default), and FXAA; and the lower sample counts
//    (SSR 16 steps, GTAO "low", volumetric 8 steps) against the same reference.
// 7. Cost (SwiftShader: relative only): median frame time FXAA vs TAA (meadow with wind, courtyard
//    with AO, the street with HDR, bloom and SSR), the camera moving and the clock running.
// 8. Screenshots (--out): FXAA vs TAA crops of a grass edge and a leaf edge in motion (wind on,
//    camera moving), and an SSR puddle at a grazing angle. `--textures dir` loads CC0 maps
//    (`asphalt*diff*.jpg`) for the street (kept out of the repository).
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
const [RW, RH] = option("ref-size", "640x360").split("x").map(Number);
const FRAMES = Number(option("frames", 8));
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
    console.log("taa-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as AAA07 from "/src/3d/index.js";
const engines = { current: AAA07 };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");

const T = (E, position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
function random(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const canvasOf = (width, height, paint) => { const c = document.createElement("canvas"); c.width = width; c.height = height; paint(c.getContext("2d")); return c; };

/** Tileable value noise (0..1) in a size² canvas. */
function noiseCanvas(size, cells, seed, color) {
    const next = random(seed), grid = Array.from({ length: cells * cells }, next);
    const at = (x, y) => grid[((y % cells + cells) % cells) * cells + ((x % cells + cells) % cells)];
    return canvasOf(size, size, g => {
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

/** A CC0 map from /textures/<name>*diff*.jpg (--textures), else null. */
async function external(E, name) {
    const file = (window.textureFiles ?? []).find(item => item.startsWith(name) && item.includes("diff"));
    if (!file) return null;
    return new Promise(done => {
        const image = new Image();
        image.onload = () => done(new E.Texture(image, { colorSpace: "srgb" }));
        image.onerror = () => done(null);
        image.src = "/textures/" + file;
    });
}

/** The vegetation check's 64×64 grass-blade and 128×128 leaf-cluster textures. */
function grassTexture(E) {
    return new E.Texture(canvasOf(64, 64, g => {
        for (let i = 0; i < 9; i++) {
            const x = 6 + i * 6.5, lean = ((i * 7) % 5 - 2) * 3;
            g.fillStyle = i % 2 ? "#5f8f3a" : "#77a444";
            g.beginPath(); g.moveTo(x - 2.5, 64); g.lineTo(x + 2.5, 64); g.lineTo(x + lean, 6 + (i * 13) % 20); g.closePath(); g.fill();
        }
    }));
}
function leafTexture(E) {
    const next = random(5);
    return new E.Texture(canvasOf(128, 128, g => {
        for (let i = 0; i < 46; i++) {
            const x = 14 + next() * 100, y = 14 + next() * 100, a = next() * Math.PI;
            g.save(); g.translate(x, y); g.rotate(a);
            g.fillStyle = ["#3f6f22", "#4f8a2c", "#5d9a33", "#355f1d"][i % 4];
            g.beginPath(); g.ellipse(0, 0, 11, 5, 0, 0, Math.PI * 2); g.fill();
            g.restore();
        }
    }));
}

/** A tree (the vegetation check's): a bark box and crossed leaf cards; COLOR_0 on the cards = wind masks. */
function treeGeometry(E) {
    const bark = E.PrimitiveMesh.Cube(1);
    const p = bark.positions.slice();
    for (let i = 0; i < p.length; i += 3) { p[i] *= 0.32; p[i + 1] = (p[i + 1] + 0.5) * 4.2; p[i + 2] *= 0.32; }
    const trunk = new E.Geometry3D({ positions: p, normals: bark.normals, uvs: bark.uvs, tangents: bark.tangents, indices: bark.indices });
    const positions = [], normals = [], uvs = [], tangents = [], colors = [], indices = [];
    const next = random(11);
    for (let c = 0; c < 46; c++) {
        const a = next() * Math.PI * 2, e = (next() - 0.35) * 1.6, r = 0.6 + next() * 1.4;
        const cx = Math.cos(a) * r, cy = 4.6 + e, cz = Math.sin(a) * r, size = 0.9 + next() * 0.6, phase = next();
        const branch = Math.min(1, Math.hypot(cx, cz) / 2);
        for (let f = 0; f < 2; f++) {
            const yaw = next() * Math.PI + f * Math.PI / 2, tilt = (next() - 0.5) * 0.8;
            const ux = Math.cos(yaw), uz = Math.sin(yaw), base = positions.length / 3;
            const nx = -uz, nz = ux;
            for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
                const h = size / 2;
                positions.push(cx + ux * s * h, cy + t * h * Math.cos(tilt), cz + uz * s * h + t * h * Math.sin(tilt) * 0.3);
                normals.push(nx, 0.25, nz); uvs.push((s + 1) / 2, (t + 1) / 2); tangents.push(ux, 0, uz, 1);
                colors.push(0.6 + 0.4 * (t + 1) / 2, phase, branch, 1);
            }
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }
    return { trunk, leaves: new E.Geometry3D({ positions, normals, uvs, tangents, colors, indices }) };
}

/** The vegetation check's meadow terrain. */
function meadowTerrain(E, size = 96) {
    const n = 129, heights = new Float32Array(n * n), splat = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = i / (n - 1) - 0.5, z = j / (n - 1) - 0.5;
        heights[j * n + i] = 0.5 + 0.18 * Math.sin(x * 9.1 + 0.4) * Math.cos(z * 7.3) + 0.08 * Math.sin(x * 23 + z * 17);
        const path = Math.abs(z * size - 6 * Math.sin(x * 5) - 3) < 1.3 ? 1 : 0;
        splat[(j * n + i) * 4] = path ? 0 : 255; splat[(j * n + i) * 4 + 1] = path ? 255 : 0;
    }
    return new E.Terrain3D({ heights: { width: n, height: n, data: heights }, size: [size, size], heightScale: 2.5, chunkSize: 32,
        splat: { width: n, height: n, channels: 4, bitDepth: 8, data: splat },
        layers: [{ color: [0.13, 0.2, 0.06], roughness: 0.95 }, { color: [0.3, 0.24, 0.16], roughness: 0.9 }] });
}

/**
 * The vegetation check's meadow (same scene, same views). extra: { grass, wind ([x, z, strength,
 * gust]), time, view, trees }. apply({ dolly, pan, time }) moves the camera along the view (m) and
 * turns it (rad), and sets the wind clock (s), on the same scene and camera objects.
 */
function meadow(E, extra = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.6, 0.72, 0.88, 1];
    const [wx, wz, strength, gust] = extra.wind ?? [1, 0.35, 0.8, 0.6];
    const length = Math.hypot(wx, wz) || 1;
    scene.environment = { state: { time: extra.time ?? 4.2, phase: 0.45, sunDirection: [-0.5, -0.8, 0.45], sunLight: [1, 1, 1],
        wind: [wx / length * strength, 0, wz / length * strength, gust], wetness: 0 } };
    scene.Add(new E.DirectionalLight({ direction: [-0.5, -0.8, 0.45], color: [1, 0.96, 0.88], intensity: 1.1, castShadow: true, shadowDistance: 30 }));
    scene.Add(new E.AmbientLight({ intensity: 0.25 }));
    scene.Add(new E.HemisphereLight({ skyColor: [0.6, 0.72, 0.9], groundColor: [0.25, 0.24, 0.16], intensity: 0.55 }));
    const size = 96, terrain = meadowTerrain(E, size);
    for (const mesh of terrain.meshes) scene.Add(mesh);
    let grass = null;
    if (extra.grass !== false) {
        grass = new E.Grass3D({ terrain, density: 64, layer: 0, seed: 3, lodDistance: 12, fadeStart: 50, fadeEnd: 70, castShadow: false, maxWiden: 4, minPixelWidth: 1.5 });
        for (const mesh of grass.meshes) scene.Add(mesh);
    }
    if (extra.trees !== false) {
        const { trunk, leaves } = treeGeometry(E);
        const bark = new E.FoliageMaterial({ albedoColor: [0.3, 0.22, 0.15, 1], roughness: 0.9, height: 6, trunkSway: 0.12, windMask: "height", translucency: 0, twoSided: false });
        const leaf = new E.FoliageMaterial({ albedoMap: leafTexture(E), alphaTest: 0.5, roughness: 0.8, height: 6, trunkSway: 0.12, branchBend: 0.08, leafFlutter: 0.03, translucency: 0.6, translucencyColor: [1, 1, 0.6] });
        for (const [x, z, s, yaw] of [[-8, -10, 1, 0.3], [6, -16, 1.2, 1.4], [-16, -24, 1.1, 2.2], [14, -6, 0.9, 0.8], [2, -30, 1.3, 2.9]]) {
            const y = terrain.HeightAt(x, z) - 0.1, transform = T(E, [x, y, z], [s, s, s], [0, yaw, 0]);
            scene.Add(new E.Mesh({ geometry: trunk, material: bark, transform }));
            scene.Add(new E.Mesh({ geometry: leaves, material: leaf, transform }));
        }
    }
    const views = {
        wide: { position: [2, 2.2, 10], target: [-2, 1.2, -14], fov: 55 },
        edge: { position: [0, 0.62, 6], target: [0, 0.75, -24], fov: 40 },
        trees: { position: [6, 1.7, -8.5], target: [6, 5.5, -16], fov: 55 },
        track: { position: [3, 1.1, 4], target: [6, 3.2, -16], fov: 50 },
    };
    const raw = views[extra.view ?? "wide"];
    const ground = point => [point[0], point[1] + terrain.HeightAt(point[0], point[2]), point[2]];
    const base = { position: ground(raw.position), target: ground(raw.target) };
    const camera = new E.PerspectiveCamera({ ...raw, ...base, near: 0.05, far: 400 });
    const apply = ({ dolly = 0, pan = 0, time } = {}) => {
        const d = [base.target[0] - base.position[0], 0, base.target[2] - base.position[2]];
        const l = Math.hypot(...d);
        const position = base.position.map((v, k) => v + d[k] / l * dolly);
        const target = base.target.map((v, k) => v + d[k] / l * dolly);
        // Pan: the target turns about the camera (yaw).
        const tx = target[0] - position[0], tz = target[2] - position[2], c = Math.cos(pan), s = Math.sin(pan);
        camera.position = position;
        camera.target = [position[0] + tx * c - tz * s, target[1], position[2] + tx * s + tz * c];
        if (Number.isFinite(time)) scene.environment.state.time = time;
    };
    return { scene, camera, grass, apply };
}

/** The G7 courtyard (vegetation / GTAO check showcase): walls, crates and grass cards; AO shows in its corners. */
function courtyard(E, extra = {}) {
    const scene = new E.Scene3D();
    const M = (color, options = {}) => new E.StandardMaterial({ albedoColor: color, roughness: 0.9, ...options });
    const cube = E.PrimitiveMesh.Cube(1);
    scene.backgroundColor = [0.62, 0.72, 0.86, 1];
    scene.environment = { state: { time: 3.7, phase: 0.5, sunDirection: [-0.55, -1, -0.35], sunLight: [0.9, 0.9, 0.9], wind: [0.8, 0, 0.4, 0.3], wetness: 0 } };
    scene.Add(new E.DirectionalLight({ direction: [-0.55, -1, -0.35], intensity: 0.9, castShadow: true, shadowDistance: 24 }));
    scene.Add(new E.AmbientLight({ intensity: extra.ambient ?? 0.3 }));
    scene.Add(new E.HemisphereLight({ skyColor: [0.62, 0.72, 0.9], groundColor: [0.3, 0.27, 0.2], intensity: 0.6 }));
    const stone = M([0.62, 0.6, 0.56, 1]), wood = M([0.5, 0.36, 0.22, 1]);
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(60, 60), material: M([0.36, 0.42, 0.27, 1]) }));
    scene.Add(new E.Mesh({ geometry: cube, material: stone, transform: T(E, [0, 1.5, -6], [14, 3, 0.6]) }));
    scene.Add(new E.Mesh({ geometry: cube, material: stone, transform: T(E, [-7, 1.5, -1], [0.6, 3, 10]) }));
    for (const [x, z, s, r] of [[-5.6, -4.6, 1, 0.2], [-4.6, -4.7, 0.8, 0.5], [1.5, 0.8, 0.9, 0.3]])
        scene.Add(new E.Mesh({ geometry: cube, material: wood, transform: T(E, [x, s / 2, z], [s, s, s], [0, r, 0]) }));
    if (extra.cards !== false) {
        const grass = new E.InstancedMesh({ geometry: E.PrimitiveMesh.Plane(0.7, 0.5), capacity: 512,
            material: M([1, 1, 1, 1], { albedoMap: grassTexture(E), alphaTest: 0.5, wind: { amplitude: 0.04, frequency: 1.2, height: 0.5, flutter: 0.01 } }) });
        for (let i = 0; i < 90; i++) {
            const x = Math.sin(i * 12.9898) * 6.2 - 0.6, z = Math.cos(i * 4.1414) * 3.6 - 1.6;
            for (let f = 0; f < 4; f++) {
                const yaw = i * 0.7 + f * Math.PI / 2, c = Math.cos(yaw), s = Math.sin(yaw);
                grass.Add([c, 0, -s, 0, s, 0, c, 0, 0, 1, 0, 0, x, 0.25, z, 1]);
            }
        }
        scene.Add(grass);
    }
    if (extra.volumetric) {
        // A roof with two openings over the corner: light shafts.
        scene.Add(new E.Mesh({ geometry: cube, material: stone, transform: T(E, [-1, 3.15, -3], [12, 0.3, 6.6]) }));
    }
    const camera = new E.PerspectiveCamera({ position: [4.2, 3.1, 6.2], target: [-1.2, 0.6, -2.6], fov: 55, near: 0.1, far: 200 });
    return { scene, camera, apply: () => {} };
}

/** The volumetric check's window room (light shafts through two windows, a low sun). */
function windows(E) {
    const ROOM = { min: [-6, 0, -8], max: [6, 5, 8], wall: 0.4, windows: [[1.4, 3.6, -4.2, -2.6], [1.4, 3.6, 0.6, 2.2]], sun: [-1, -0.62, 0.3] };
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.5, 0.62, 0.8, 1];
    scene.Add(new E.DirectionalLight({ direction: ROOM.sun, color: [1, 0.9, 0.75], intensity: 3, castShadow: true, shadowDistance: 30, shadowMapSize: 2048, shadowBias: 0.002 }));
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
    const [[ya, yb, za, zb], [, , zc, zd]] = ROOM.windows;
    box([x1, y0, z0 - w], [x1 + w, ya, z1 + w]);
    box([x1, yb, z0 - w], [x1 + w, y1, z1 + w]);
    box([x1, ya, z0 - w], [x1 + w, yb, za]);
    box([x1, ya, zb], [x1 + w, yb, zc]);
    box([x1, ya, zd], [x1 + w, yb, z1 + w]);
    return { scene, camera: new E.PerspectiveCamera({ position: [-5, 1.6, 7], target: [3, 1.9, -1.5], fov: 62, near: 0.1, far: 100 }), apply: () => {} };
}

/** The reflections check's wet street (asphalt with puddles, neon, bloom), from a low, grazing eye. */
function street(E, extra = {}) {
    const scene = new E.Scene3D({ backgroundColor: [0.01, 0.012, 0.02, 1] });
    scene.sky = new E.Sky({ type: "gradient", params: { zenith: [0.006, 0.008, 0.02], horizon: [0.05, 0.035, 0.07], ground: [0.01, 0.01, 0.012], haze: 0.4 } });
    scene.Add(new E.EnvironmentLight({ source: "sky", intensity: 1, size: 64, levels: 6 }));
    scene.fog = { mode: "exp", color: [0.03, 0.025, 0.05], near: 0, density: 0.012 };
    scene.Add(new E.DirectionalLight({ direction: [0.3, -1, 0.4], color: [0.5, 0.6, 0.9], intensity: 0.12, castShadow: true, shadowDistance: 40 }));
    scene.Add(new E.AmbientLight({ intensity: 0.02, color: [0.6, 0.6, 1] }));
    const ggx = options => new E.StandardMaterial({ brdf: "ggx", ...options });
    const box = (material, position, scale, more = {}) => scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material, transform: T(E, position, scale), ...more }));
    const asphalt = extra.asphalt ?? new E.Texture(noiseCanvas(256, 32, 9, n => [0.16 + 0.1 * n, 0.16 + 0.1 * n, 0.17 + 0.1 * n]), { colorSpace: "srgb" });
    const puddles = new E.Texture(noiseCanvas(256, 6, 21, n => [n, n, n]));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(12, 90), material: ggx({ albedoColor: [0.55, 0.55, 0.55, 1], albedoMap: asphalt, uvScale: [6, 30], roughness: 0.6, wetness: 0.75, puddleMask: puddles, puddleScale: [1.2, 5] }), transform: T(E, [0, 0, -30]) }));
    const curb = ggx({ albedoColor: [0.3, 0.3, 0.32, 1], roughness: 0.5, wetness: 0.6 });
    box(curb, [-7.5, 0.08, -30], [3, 0.16, 90]); box(curb, [7.5, 0.08, -30], [3, 0.16, 90]);
    const wall = ggx({ albedoColor: [0.09, 0.085, 0.09, 1], roughness: 0.85 });
    const glass = ggx({ albedoColor: [0.02, 0.025, 0.03, 1], roughness: 0.08, metallic: 0.6 });
    for (const side of [-1, 1]) for (let i = 0; i < 6; i++) {
        const z = 6 - i * 13, h = 9 + ((i * 7 + (side > 0 ? 3 : 0)) % 5) * 3;
        box(wall, [side * 12, h / 2, z], [6, h, 12]);
        for (let f = 0; f < 3; f++) box(glass, [side * 8.96, 3.5 + f * 3, z], [0.05, 1.6, 8]);
    }
    const neon = [[-8.8, 4.2, -2, [1, 0.08, 0.55]], [8.8, 5.5, -9, [0.05, 0.9, 1]], [-8.8, 6.5, -18, [1, 0.75, 0.05]], [8.8, 3.6, 2.5, [0.5, 0.15, 1]], [-8.8, 3.2, -30, [0.1, 1, 0.35]]];
    for (const [x, y, z, color] of neon) {
        const material = new E.StandardMaterial({ albedoColor: [0, 0, 0, 1], emissiveColor: color, emissiveIntensity: 9, roughness: 1 });
        box(material, [x, y, z], [0.2, 0.9, 4.2], { castShadow: false });
        box(material, [x, y - 0.8, z + 1.4], [0.2, 0.25, 1.2], { castShadow: false });
        scene.Add(new E.PointLight({ position: [x * 0.8, y, z], color, intensity: 2.2, range: 12 }));
    }
    const pole = ggx({ albedoColor: [0.2, 0.2, 0.22, 1], roughness: 0.4, metallic: 1 });
    const bulb = new E.StandardMaterial({ albedoColor: [0, 0, 0, 1], emissiveColor: [1, 0.7, 0.35], emissiveIntensity: 14 });
    for (let i = 0; i < 4; i++) {
        const z = -4 - i * 16, x = i % 2 ? 6.4 : -6.4;
        box(pole, [x, 3, z], [0.15, 6, 0.15]);
        box(bulb, [x * 0.9, 5.95, z], [0.9, 0.12, 0.35], { castShadow: false });
        scene.Add(new E.PointLight({ position: [x * 0.85, 5.6, z], color: [1, 0.72, 0.42], intensity: 2.5, range: 14 }));
    }
    // A low eye over the puddles: grazing reflections.
    const camera = new E.PerspectiveCamera({ position: [-0.6, 0.55, 9], target: [1.2, 0.35, -20], fov: 50, near: 0.1, far: 200 });
    const base = camera.position.slice();
    return { scene, camera, apply: ({ dolly = 0 } = {}) => { camera.position = [base[0], base[1], base[2] - dolly]; camera.target = [1.2, 0.35, -20 - dolly]; } };
}

/**
 * Trails: a red box (mode "transform": its world matrix; "instanced": an InstancedMesh instance;
 * "cpu": its geometry's positions, MarkUpdated as CPU skinning / morphs do) in front of a
 * patterned wall; apply({ x }) places it.
 */
function trail(E, extra = {}) {
    const scene = new E.Scene3D({ backgroundColor: [0.2, 0.2, 0.2, 1] });
    scene.Add(new E.AmbientLight({ intensity: 1 }));
    const pattern = new E.Texture(canvasOf(256, 256, g => {
        const next = random(4);
        g.fillStyle = "#ccc"; g.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 160; i++) {
            g.fillStyle = \`hsl(\${Math.floor(next() * 360)}, \${30 + next() * 40}%, \${35 + next() * 40}%)\`;
            g.fillRect(next() * 256, next() * 256, 6 + next() * 30, 6 + next() * 30);
        }
    }), { colorSpace: "srgb" });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(20, 12), material: new E.UnlitMaterial({ albedoMap: pattern, color: [1, 1, 1, 1] }),
        transform: T(E, [0, 0, -1], [1, 1, 1], [Math.PI / 2, 0, 0]) }));
    const red = new E.UnlitMaterial({ color: [0.9, 0.1, 0.1, 1] });
    const mode = extra.mode ?? "transform";
    let apply;
    if (mode === "instanced") {
        const mesh = new E.InstancedMesh({ geometry: E.PrimitiveMesh.Cube(1), capacity: 2, material: red });
        mesh.Add([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
        scene.Add(mesh);
        apply = ({ x }) => { mesh.SetMatrixAt(0, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]); mesh.MarkUpdated(); };
    } else if (mode === "cpu") {
        const source = E.PrimitiveMesh.Cube(1);
        const geometry = new E.Geometry3D({ positions: source.positions.slice(), normals: source.normals, uvs: source.uvs, tangents: source.tangents, indices: source.indices });
        scene.Add(new E.Mesh({ geometry, material: red }));
        apply = ({ x }) => { for (let i = 0; i < source.positions.length; i += 3) geometry.positions[i] = source.positions[i] + x; geometry.MarkUpdated(); };
    } else {
        const mesh = scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: red, transform: T(E, [0, 0, 0]) }));
        apply = ({ x }) => { mesh.transform.position = [x, 0, 0]; };
    }
    const camera = new E.PerspectiveCamera({ position: [0, 0, 8], target: [0, 0, 0], fov: 50, near: 0.1, far: 50 });
    apply({ x: 0 });
    const move = apply;
    return { scene, camera, apply: ({ x = 0, camera: cx = 0 } = {}) => { move({ x }); camera.position = [cx, 0, 8]; camera.target = [cx, 0, 0]; } };
}

async function build(E, kind, extra) {
    if (kind === "street") return street(E, { ...extra, asphalt: await external(E, "asphalt") });
    if (kind === "windows") return windows(E);
    return kind === "courtyard" ? courtyard(E, extra) : kind === "trail" ? trail(E, extra) : meadow(E, extra);
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

function readCanvas(gl, width, height) {
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
}
/** k×k box downsample of RGBA8 pixels (rounded). */
function downsample(pixels, width, height, k) {
    const w = width / k, h = height / k, out = new Uint8Array(w * h * 4), n = k * k;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) sum += pixels[((y * k + j) * width + x * k + i) * 4 + c];
        out[(y * w + x) * 4 + c] = Math.round(sum / n);
    }
    return out;
}

/**
 * A session: one renderer (and its scene and camera objects) drawn frame after frame, so TAA keeps
 * its history; and, when asked for, a reference renderer drawing the same frame k×k supersampled
 * (aa "none") on its own canvas.
 */
const sessions = new Map();
let nextSession = 1;
window.open = async ({ engine = "current", kind = "meadow", extra = {}, width, height, options = {} }) => {
    const E = engines[engine];
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const built = await build(E, kind, extra);
    built.camera.aspect = width / height;
    const id = nextSession++;
    sessions.set(id, { E, renderer, width, height, ...built, refs: new Map(), options });
    return id;
};
window.step = ({ id, update = {}, read = true, ref = 0, refWidth, refHeight }) => {
    const s = sessions.get(id);
    s.apply(update);
    const start = performance.now();
    s.renderer.Render(s.scene, s.camera);
    const gl = s.renderer.gl;
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const ms = performance.now() - start;
    const result = { ms, stats: JSON.parse(JSON.stringify(s.renderer.stats)), error: gl.getError(), warnings: [...s.renderer.warnings] };
    if (read) result.pixels = encode(readCanvas(gl, s.width, s.height));
    if (ref) {
        // The reference: k×k the size of the (ref) frame, no AA; grass keeps its on-screen width.
        const w = (refWidth ?? s.width), h = (refHeight ?? s.height);
        const key = ref + ":" + w + "x" + h;
        let r = s.refs.get(key);
        if (!r) {
            const canvas = document.createElement("canvas");
            canvas.width = w * ref; canvas.height = h * ref;
            canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
            const { taa, ...rest } = s.options;
            r = new s.E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...rest, aa: "none" });
            s.refs.set(key, r);
        }
        const widths = s.grass ? s.grass.styleUniform[1] : 0;
        if (s.grass) s.grass.styleUniform[1] = widths * ref * h / s.height;
        r.Render(s.scene, s.camera);
        if (s.grass) s.grass.styleUniform[1] = widths;
        result.ref = encode(downsample(readCanvas(r.gl, w * ref, h * ref), w * ref, h * ref, ref));
    }
    return result;
};
window.close = id => {
    const s = sessions.get(id);
    for (const r of [s.renderer, ...s.refs.values()]) { const gl = r.gl; r.Dispose(); s.E.WebGL3DRenderer.ReleaseContext(gl); }
    sessions.delete(id);
};
window.engines = Object.keys(engines);
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png" };
const textureFiles = TEXTURES ? (await readdir(TEXTURES)).filter(name => /\.(jpe?g|png)$/i.test(name)) : [];
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(PAGE.replace("<script type=\"module\">", `<script>window.textureFiles = ${JSON.stringify(textureFiles)};</script><script type="module">`));
        return;
    }
    const [base, rest] = path.startsWith("/baseline/") ? [BASELINE, path.slice("/baseline".length)] : path.startsWith("/textures/") ? [TEXTURES, path.slice("/textures".length)] : [ROOT, path];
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
/** A crop (x, y from the top-left; GL rows are bottom-up), scaled up `zoom`× (nearest). */
function crop(pixels, width, height, x0, y0, w, h, zoom = 1) {
    const out = new Uint8Array(w * zoom * h * zoom * 4);
    for (let y = 0; y < h * zoom; y++) for (let x = 0; x < w * zoom; x++) {
        const sx = x0 + Math.floor(x / zoom), sy = height - 1 - (y0 + Math.floor(y / zoom));
        const o = ((h * zoom - 1 - y) * w * zoom + x) * 4, i = (sy * width + sx) * 4;
        for (let c = 0; c < 4; c++) out[o + c] = pixels[i + c];
    }
    return out;
}
/** Images side by side (same height), with a 4-px dark gap. */
function sideBySide(images, w, h) {
    const W = images.length * w + (images.length - 1) * 4, out = new Uint8Array(W * h * 4).fill(30);
    images.forEach((image, k) => { for (let y = 0; y < h; y++) out.set(image.subarray(y * w * 4, (y + 1) * w * 4), (y * W + k * (w + 4)) * 4); });
    for (let p = 3; p < out.length; p += 4) out[p] = 255;
    return { pixels: out, width: W, height: h };
}
/** Rec. 709 luminance (0..1) of each pixel. */
function luminance(pixels, n) {
    const out = new Float32Array(n);
    for (let p = 0; p < n; p++) out[p] = (0.2126 * pixels[p * 4] + 0.7152 * pixels[p * 4 + 1] + 0.0722 * pixels[p * 4 + 2]) / 255;
    return out;
}
/** Pixels whose 3×3 luminance range exceeds `threshold` (edges). */
function edges(values, width, height, threshold = 0.1) {
    const mask = new Uint8Array(width * height);
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
        let min = 1, max = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = values[(y + dy) * width + x + dx]; if (v < min) min = v; if (v > max) max = v; }
        if (max - min > threshold) mask[y * width + x] = 1;
    }
    return mask;
}
/** Mean |a − b| over RGB (0..1) of the pixels where `mask` (all when null). */
function meanError(a, b, n, mask = null) {
    let sum = 0, count = 0;
    for (let p = 0; p < n; p++) {
        if (mask && !mask[p]) continue;
        sum += (Math.abs(a[p * 4] - b[p * 4]) + Math.abs(a[p * 4 + 1] - b[p * 4 + 1]) + Math.abs(a[p * 4 + 2] - b[p * 4 + 2])) / 765;
        count++;
    }
    return count ? sum / count : 0;
}

/**
 * The flicker measurement of AAA-04 (scripts/vegetation-check.mjs section 3) over consecutive frames
 * and their references: edge pixels (in either frame), mean |ΔL| and mean |ΔL − ΔL_ref|, for all
 * edges and for the silhouette (edge pixels next to the sky colour `sky`); plus the mean |L − L_ref|.
 */
function flicker(frames, refs, width, height, sky = null) {
    const n = width * height;
    const sums = { silhouette: [0, 0, 0], edges: [0, 0, 0] };
    let worst = 0, pairs = 0, absolute = 0, absoluteEdges = 0;
    let previous = null, previousRef = null, previousSky = null;
    for (let i = 0; i < frames.length; i++) {
        const L = luminance(frames[i], n), R = luminance(refs[i], n);
        const skyMask = new Uint8Array(n);
        if (sky) for (let p = 0; p < n; p++) skyMask[p] = Math.abs(frames[i][p * 4] - sky[0]) + Math.abs(frames[i][p * 4 + 1] - sky[1]) + Math.abs(frames[i][p * 4 + 2] - sky[2]) <= 6 ? 1 : 0;
        const mask = edges(L, width, height);
        let a = 0, ae = 0, ce = 0;
        for (let p = 0; p < n; p++) { const d = Math.abs(L[p] - R[p]); a += d; if (mask[p]) { ae += d; ce++; } }
        absolute += a / n; absoluteEdges += ce ? ae / ce : 0;
        if (previous) {
            const mask0 = edges(previous, width, height);
            const pair = { silhouette: [0, 0, 0], edges: [0, 0, 0] };
            for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
                const p = y * width + x;
                if (!mask0[p] && !mask[p]) continue;
                const d = L[p] - previous[p], dr = R[p] - previousRef[p];
                let nearSky = false;
                if (sky) for (let dy = -1; dy <= 1 && !nearSky; dy++) for (let dx = -1; dx <= 1; dx++) if (skyMask[p + dy * width + dx] || previousSky[p + dy * width + dx]) { nearSky = true; break; }
                for (const key of nearSky ? ["silhouette", "edges"] : ["edges"]) { pair[key][0] += Math.abs(d); pair[key][1] += Math.abs(d - dr); pair[key][2]++; }
            }
            for (const key of ["silhouette", "edges"]) { for (let k = 0; k < 2; k++) sums[key][k] += pair[key][k] / Math.max(1, pair[key][2]); sums[key][2] = pair[key][2]; }
            worst = Math.max(worst, pair.edges[1] / Math.max(1, pair.edges[2]));
            pairs++;
        }
        previous = L; previousRef = R; previousSky = skyMask;
    }
    const mean = key => ({ pixels: sums[key][2], delta: sums[key][0] / Math.max(1, pairs), flicker: sums[key][1] / Math.max(1, pairs) });
    return { edges: mean("edges"), silhouette: mean("silhouette"), worst, absolute: absolute / frames.length, absoluteEdges: absoluteEdges / frames.length };
}

let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };
const TAA = { aa: "taa" };
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    page.setDefaultTimeout(0);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error" || (message.type() === "warning" && !message.text().includes("GPU stall due to ReadPixels"))) errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/${BASELINE ? "?baseline" : ""}`);
    await page.waitForFunction(() => window.ready === true);
    if (BASELINE && !(await page.evaluate(() => window.engines)).includes("baseline")) throw new Error(`--baseline ${BASELINE}: src/3d/index.js did not load`);
    const open = (o) => page.evaluate(x => window.open(x), { width: WIDTH, height: HEIGHT, ...o });
    const step = (id, o = {}) => page.evaluate(x => window.step(x), { id, ...o });
    const close = id => page.evaluate(x => window.close(x), id);
    const save = async (name, pixels, width = WIDTH, height = HEIGHT) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, width, height)); } };
    /** Draws `frames` updates in one session; returns pixels, refs and stats per frame. */
    const run = async ({ kind, extra, options, updates, warm = 0, warmUpdate = updates[0], ref = 0, refWidth, refHeight, width = WIDTH, height = HEIGHT }) => {
        const id = await open({ kind, extra, options, width, height });
        for (let i = 0; i < warm; i++) await step(id, { update: typeof warmUpdate === "function" ? warmUpdate(i - warm) : warmUpdate, read: false });
        const frames = [], refs = [], stats = [], ms = [];
        let error = 0;
        for (const update of updates) {
            const r = await step(id, { update, ref, refWidth, refHeight });
            frames.push(bytes(r.pixels)); if (r.ref) refs.push(bytes(r.ref)); stats.push(r.stats); ms.push(r.ms); error ||= r.error;
        }
        await close(id);
        return { frames, refs, stats, ms, error };
    };

    console.log(`taa-check ${WIDTH}×${HEIGHT} (16× references at ${RW}×${RH})`);
    if (SECTIONS.has(1)) {
        console.log(`1. aa unchanged = identical frames${BASELINE ? ` to the engine at ${BASELINE}` : " (no --baseline: hashes only)"}`);
        const cases = [["meadow LDR + FXAA (default)", "meadow", {}], ["meadow HDR + bloom + FXAA", "meadow", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }],
            ["meadow MSAA", "meadow", { aa: "msaa" }], ["meadow LDR + ao", "meadow", { ao: true }],
            ["street HDR + SSR + volumetric + ao + bloom", "street", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, ssr: true, ao: true, volumetric: { density: 0.02 } }]];
        for (const [name, kind, options] of cases) {
            const hashes = [];
            for (const engine of BASELINE ? ["current", "baseline"] : ["current"]) {
                const id = await page.evaluate(x => window.open(x), { engine, kind, extra: { view: "wide" }, options, width: WIDTH, height: HEIGHT });
                await step(id, { read: false });
                const r = await step(id);
                await close(id);
                hashes.push(sha(bytes(r.pixels)));
            }
            if (BASELINE) gate(`${name}: = baseline engine`, hashes[0] === hashes[1], `sha256 ${hashes[0].slice(0, 16)} vs ${hashes[1].slice(0, 16)}`);
            else console.log(`    ${name}: sha256 ${hashes[0].slice(0, 16)}`);
        }
    }

    if (SECTIONS.has(2)) {
        console.log("2. still image and program variants");
        const calm = { wind: [1, 0.35, 0, 0] };
        for (const [name, options] of [["LDR", TAA], ["HDR + bloom + ao + volumetric", { ...TAA, hdr: true, outputTransform: "aces-fit-srgb", bloom: true, ao: true, volumetric: { density: 0.01 } }]]) {
            const r = await run({ kind: "meadow", extra: { ...calm, view: "wide" }, options, updates: Array(10).fill({}), warm: 14 });
            const n = WIDTH * HEIGHT;
            const changes = r.frames.slice(1).map((f, k) => meanError(f, r.frames[k], n));
            const cycle = meanError(r.frames[8], r.frames[0], n);
            gate(`${name}: no GL error, history kept`, r.error === 0 && r.stats.every(s => s.taa?.active && !s.taa.reset), `GL error ${r.error}; stats.aa ${r.stats[0].aa}; moving meshes ${r.stats[0].taa?.moving}`);
            console.log(`    (reported) ${name}: per-frame change after 14 frames, mean |ΔRGB| ${Math.max(...changes).toFixed(5)} (largest pair); one jitter cycle apart ${cycle.toFixed(5)}`);
        }
        for (const mode of ["transform", "instanced", "cpu"]) {
            const r = await run({ kind: "trail", extra: { mode }, options: { ...TAA, hdr: true }, updates: [{ x: 0 }, { x: 0.1 }, { x: 0.2 }] });
            gate(`velocity of a moving object (${mode}): drawn in the velocity pass`, r.error === 0 && r.stats[2].taa.moving === 1, `GL error ${r.error}; moving meshes ${r.stats.map(s => s.taa.moving).join(", ")}`);
        }
        const street = await run({ kind: "street", options: { ...TAA, hdr: true, outputTransform: "aces-fit-srgb", ssr: true, ao: true, volumetric: { density: 0.02 }, bloom: true }, updates: [{}, {}, {}] });
        gate("street HDR + SSR + AO + volumetric + bloom: no GL error", street.error === 0 && street.stats[2].ssr === 1, `GL error ${street.error}; ssr ${street.stats[2].ssr}, ao ${street.stats[2].ao}, volumetric ${street.stats[2].volumetric}`);
    }

    const SKY = [153, 184, 224];
    if (SECTIONS.has(3)) {
        console.log(`3. grass against the sky (AAA-04's shimmer: dolly ${FRAMES} frames × 2 cm, wind off, 2×2 reference)`);
        const updates = Array.from({ length: FRAMES }, (_, i) => ({ dolly: i * 0.02 }));
        const results = {};
        for (const [name, options] of [["FXAA", { aa: "fxaa" }], ["TAA", TAA]]) {
            const r = await run({ kind: "meadow", extra: { view: "edge", wind: [1, 0.35, 0, 0] }, options, updates, warm: name === "TAA" ? 16 : 0, ref: 2 });
            const f = flicker(r.frames, r.refs, WIDTH, HEIGHT, SKY);
            results[name] = f;
            console.log(`    ${name}: silhouette ${f.silhouette.pixels} px |ΔL| ${f.silhouette.delta.toFixed(4)} flicker ${f.silhouette.flicker.toFixed(4)}; all edges ${f.edges.pixels} px flicker ${f.edges.flicker.toFixed(4)} (worst pair ${f.worst.toFixed(4)}); |L − L_ref| ${f.absolute.toFixed(4)} (edges ${f.absoluteEdges.toFixed(4)})`);
        }
        gate("TAA silhouette flicker < 0.063 (AAA-04's FXAA) and < FXAA's here", results.TAA.silhouette.flicker < 0.063 && results.TAA.silhouette.flicker < results.FXAA.silhouette.flicker,
            `${results.TAA.silhouette.flicker.toFixed(4)} vs FXAA ${results.FXAA.silhouette.flicker.toFixed(4)}`);
    }

    if (SECTIONS.has(4)) {
        console.log(`4. no ghosting: camera track over the meadow, wind on (clock 1/60 s a frame), ${FRAMES} frames against 16× SSAA (${RW}×${RH})`);
        const track = i => ({ dolly: 0.02 * i, pan: 0.002 * i, time: 4.2 + i / 60 });
        const updates = Array.from({ length: FRAMES }, (_, i) => track(i));
        const results = {};
        for (const [name, options] of [["FXAA", { aa: "fxaa" }], ["TAA", TAA], ["TAA, sharpness 0", { ...TAA, taa: { sharpness: 0 } }]]) {
            const r = await run({ kind: "meadow", extra: { view: "track" }, options, updates, warm: name.startsWith("TAA") ? 16 : 0, warmUpdate: track, ref: 4, width: RW, height: RH });
            const f = flicker(r.frames, r.refs, RW, RH, SKY);
            results[name] = f;
            const line = `edges ${f.edges.pixels} px: temporal error ${f.edges.flicker.toFixed(4)} (worst pair ${f.worst.toFixed(4)}), silhouette ${f.silhouette.flicker.toFixed(4)}; |L − L_ref| ${f.absolute.toFixed(4)} (edges ${f.absoluteEdges.toFixed(4)})`;
            if (name === "TAA") gate("TAA temporal error ≤ 0.05", f.edges.flicker <= 0.05, line);
            else console.log(`    (reported) ${name}: ${line}`);
            if (name === "TAA" || name === "FXAA") await save(`track-${name.toLowerCase()}`, r.frames.at(-1), RW, RH);
        }
    }

    if (SECTIONS.has(5)) {
        console.log("5. trails: a box crosses a patterned wall 6 px a frame, then stops; every frame against its own 16× reference");
        // 6 px a frame at the box's depth: the view is 2·8·tan(25°) = 7.46 m tall over HEIGHT px.
        const metre = HEIGHT / (2 * 8 * Math.tan(25 * Math.PI / 180)), dx = 6 / metre;
        const moving = Array.from({ length: 10 }, (_, i) => ({ x: -2 + dx * i })), stop = moving.at(-1);
        const n = WIDTH * HEIGHT;
        /** The farthest pixel (Chebyshev px from the box in the reference) that differs by > 0.1 of luminance, and how many. */
        const trailOf = (frame, ref) => {
            const box = new Uint8Array(n);
            for (let p = 0; p < n; p++) box[p] = ref[p * 4] > 120 && ref[p * 4 + 1] < 90 && ref[p * 4 + 2] < 90 ? 1 : 0;
            const dist = new Float32Array(n).fill(1e9);
            for (let p = 0; p < n; p++) if (box[p]) dist[p] = 0;
            for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) { const p = y * WIDTH + x; if (x) dist[p] = Math.min(dist[p], dist[p - 1] + 1); if (y) dist[p] = Math.min(dist[p], dist[p - WIDTH] + 1, x ? dist[p - WIDTH - 1] + 1 : 1e9, x < WIDTH - 1 ? dist[p - WIDTH + 1] + 1 : 1e9); }
            for (let y = HEIGHT - 1; y >= 0; y--) for (let x = WIDTH - 1; x >= 0; x--) { const p = y * WIDTH + x; if (x < WIDTH - 1) dist[p] = Math.min(dist[p], dist[p + 1] + 1); if (y < HEIGHT - 1) dist[p] = Math.min(dist[p], dist[p + WIDTH] + 1, x < WIDTH - 1 ? dist[p + WIDTH + 1] + 1 : 1e9, x ? dist[p + WIDTH - 1] + 1 : 1e9); }
            const L = luminance(frame, n), R = luminance(ref, n);
            let longest = 0, count = 0;
            for (let p = 0; p < n; p++) if (!box[p] && Math.abs(L[p] - R[p]) > 0.1) { longest = Math.max(longest, dist[p]); count++; }
            return { longest, count };
        };
        for (const mode of ["transform", "instanced", "cpu"]) {
            const r = await run({ kind: "trail", extra: { mode }, options: { ...TAA, hdr: true }, updates: [...moving, ...Array(8).fill(stop)], warm: 12, warmUpdate: moving[0], ref: 4 });
            const lengths = r.frames.map((frame, i) => trailOf(frame, r.refs[i]));
            const show = list => list.map(l => `${l.longest}px/${l.count}`).join(" ");
            const after = Math.max(...lengths.slice(10).map(l => l.longest));
            gate(`${mode}: trail after the stop ≤ 2 px`, after <= 2, `moving (frames 1-9): ${show(lengths.slice(1, 10))}; stopped: ${show(lengths.slice(10))} (farthest px / pixels off by > 0.1); velocity pass ${r.stats.slice(1, 10).map(s => s.taa.moving).join("")} while moving, ${r.stats.slice(11).map(s => s.taa.moving).join("")} after`);
            if (mode === "transform") { await save("trail-moving", r.frames[9]); await save("trail-stop", r.frames[10]); }
        }
    }

    if (SECTIONS.has(6)) {
        console.log("6. effect accumulation (static camera): error against a converged reference after 16 frames, over the pixels the effect changes");
        const HDR = { hdr: true, outputTransform: "aces-fit-srgb" };
        // [name, scene, options, the converged reference's options (null: the previous case's), the options without the effect]
        const cases = [
            ["SSR (wet street, grazing)", "street", { ...HDR, ssr: true }, { ...HDR, ssr: { steps: 128, refine: 8 } }, HDR],
            ["SSR at 16 steps", "street", { ...HDR, ssr: { steps: 16 } }, null, HDR],
            ["GTAO (courtyard, ambient only)", "courtyard", { ao: { quality: "medium" } }, { ao: { quality: "high" } }, {}],
            ["GTAO low", "courtyard", { ao: { quality: "low" } }, null, {}],
            ["volumetric fog with shafts (window room)", "windows", { ...HDR, volumetric: { density: 0.06, steps: 24 } }, { ...HDR, volumetric: { density: 0.06, steps: 128 } }, HDR],
            ["volumetric at 8 steps", "windows", { ...HDR, volumetric: { density: 0.06, steps: 8 } }, null, HDR],
        ];
        let reference = null, mask = null;
        const n = WIDTH * HEIGHT;
        for (const [name, kind, options, best, without] of cases) {
            const extra = { cards: false, ambient: name.startsWith("GTAO") ? 1 : 0.3 };
            if (best) {
                const r = await run({ kind, extra, options: { ...best, aa: "taa", taa: { blend: 0.02, sharpness: 0 } }, updates: [{}], warm: 95 });
                reference = r.frames[0];
                await save(`effects-${kind}-reference`, reference);
                const off = (await run({ kind, extra, options: { ...without, aa: "taa", taa: { sharpness: 0 } }, updates: [{}], warm: 15 })).frames[0];
                mask = new Uint8Array(n);
                for (let p = 0; p < n; p++) mask[p] = Math.abs(reference[p * 4] - off[p * 4]) + Math.abs(reference[p * 4 + 1] - off[p * 4 + 1]) + Math.abs(reference[p * 4 + 2] - off[p * 4 + 2]) > 6 ? 1 : 0;
            }
            const line = [];
            for (const effects of [false, true]) {
                const r = await run({ kind, extra, options: { ...options, aa: "taa", taa: { effects, sharpness: 0 } }, updates: [{}], warm: 15 });
                line.push(`TAA ${effects ? "rotating" : "fixed"} noise ${meanError(r.frames[0], reference, n, mask).toFixed(4)}`);
            }
            const plain = await run({ kind, extra, options: { ...options, aa: "fxaa" }, updates: [{}] });
            line.push(`FXAA ${meanError(plain.frames[0], reference, n, mask).toFixed(4)}`);
            console.log(`    ${name}: mean |ΔRGB| over ${mask.reduce((a, b) => a + b, 0)} px: ${line.join(", ")}`);
        }
    }

    if (SECTIONS.has(7)) {
        console.log("7. cost (SwiftShader, software: relative only), median of 7 frames");
        for (const [name, kind, extra, base] of [["meadow (grass, trees, wind)", "meadow", { view: "wide" }, {}], ["courtyard + ao", "courtyard", {}, { ao: true }],
            ["street HDR + bloom + SSR", "street", {}, { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, ssr: true }]]) {
            const times = {};
            for (const [mode, options] of [["FXAA", { ...base, aa: "fxaa" }], ["TAA", { ...base, aa: "taa" }]]) {
                const r = await run({ kind, extra, options, updates: Array.from({ length: 7 }, (_, i) => ({ time: 4.2 + i / 60, dolly: i * 0.02 })), warm: 2 });
                times[mode] = r.ms.slice().sort((a, b) => a - b)[3];
            }
            console.log(`    ${name}: FXAA ${times.FXAA.toFixed(0)} ms, TAA ${times.TAA.toFixed(0)} ms (${times.TAA >= times.FXAA ? "+" : ""}${((times.TAA / times.FXAA - 1) * 100).toFixed(1)}%)`);
        }
    }

    if (SECTIONS.has(8) && OUT) {
        console.log(`8. screenshots in ${OUT}`);
        // Grass and leaf edges in motion: the camera track (wind on), FXAA vs TAA, crops 4×.
        for (const [name, view, box] of [["grass-edge", "edge", [560, 330, 160, 90]], ["leaf-edge", "trees", [520, 120, 160, 90]]]) {
            const shots = [];
            for (const options of [{ aa: "fxaa" }, TAA]) {
                const updates = Array.from({ length: 6 }, (_, i) => ({ dolly: 0.03 * i, time: 4.2 + i / 60 }));
                const r = await run({ kind: "meadow", extra: { view }, options, updates, warm: options.aa === "taa" ? 16 : 0, warmUpdate: { time: 4.2 - 16 / 60 } });
                await save(`${name}-${options.aa}-full`, r.frames.at(-1));
                shots.push(crop(r.frames.at(-1), WIDTH, HEIGHT, ...box, 4));
            }
            const joined = sideBySide(shots, box[2] * 4, box[3] * 4);
            await save(`${name}-fxaa-vs-taa`, joined.pixels, joined.width, joined.height);
        }
        // The SSR puddle at a grazing angle, the camera dollying.
        const shots = [];
        for (const options of [{ aa: "fxaa" }, TAA]) {
            const updates = Array.from({ length: 6 }, (_, i) => ({ dolly: 0.03 * i }));
            const r = await run({ kind: "street", options: { ...options, hdr: true, outputTransform: "aces-fit-srgb", bloom: { intensity: 0.2 }, ssr: true }, updates, warm: options.aa === "taa" ? 16 : 1 });
            await save(`ssr-puddle-${options.aa}-full`, r.frames.at(-1));
            shots.push(crop(r.frames.at(-1), WIDTH, HEIGHT, 230, 380, 320, 180, 2));
        }
        const joined = sideBySide(shots, 640, 360);
        await save("ssr-puddle-fxaa-vs-taa", joined.pixels, joined.width, joined.height);
    }

    const unexpected = errors.filter(message => !/GPU stall/.test(message));
    if (unexpected.length) { failed = true; console.log(`  FAIL page errors / warnings: ${unexpected.slice(0, 5).join(" | ")}`); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "taa-check: FAIL" : "taa-check: PASS");
process.exit(failed ? 1 : 0);
