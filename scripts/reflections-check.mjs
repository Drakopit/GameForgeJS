// Real-browser checks of AAA-02 (G12 reflection probes, G14 screen-space reflections):
// `ReflectionProbe` (box-projected, GGX-prefiltered cubemaps blended per pixel over the
// EnvironmentLight) and `ssr` on WebGL3DRenderer / `settings.render.ssr`.
//
//   node scripts/reflections-check.mjs [--size 1280x720] [--frames 9] [--baseline <engine dir>] [--out dir] [--textures dir] [--sky file.hdr] [--sections 1,2,...]
//
// 1. Off = identical: no `ssr` (and `false`, `null`, `{ enabled: false }`) and no probes draw
//    byte-identical frames (LDR + FXAA, HDR ACES + bloom + FXAA, MSAA, AO, volumetric) of the wet
//    street (ggx, IBL, puddles, neon), with no SSR or probe target. With `--baseline` (the engine
//    before AAA-02, e.g. `git archive origin/master src`) that engine's frames must match too.
//    In each configuration SSR + a probe then draw without GL errors or warnings.
// 2. Mirror plane: a flooded floor (GF_WET puddle: roughness 0) with coloured boxes, low camera.
//    The frame with SSR (no planar reflection) against the frame with the existing planar
//    reflection (no SSR), on the floor pixels where SSR's ray hit (its alpha ≥ 0.98, read back
//    from the trace target, 3 px away from silhouettes). Gate: mean |Δ| ≤ 0.05 (RGB, 0..1).
// 3. Box projection in a room: a flooded floor reflecting striped walls through a probe at the
//    room's centre, against the planar reflection (exact). Misalignment: per 24 px block of the
//    floor's reflection, the shift (px) that best matches the planar frame (block matching);
//    median, p75 and p90 with and without box projection (probe 512² per face). Gate: box-projected
//    median ≤ 3 px and under a fifth of the non-projected one.
// 4. No pop: two probes of different rooms side by side (blend 1.5 m). (a) A chrome sphere moved
//    2 cm per frame across the boundary, fixed camera: the largest frame-to-frame change of the
//    sphere's mean colour, against a hard edge (blend 0); (b) the camera walking 5 cm per frame
//    through both volumes: the largest mean |Δ| between consecutive frames. Gate: ≤ 0.02.
// 5. Screenshots (--out): the wet night street (neon signs, bloom) before / after (SSR in the
//    puddles, the car body through a probe), and the probe room. `--textures dir` loads CC0 maps
//    (asphalt_*diff*.jpg, e.g. from Poly Haven) and `--sky file.hdr` an equirect HDRI night sky.
// 6. Cost: median CPU-observed frame time (Render + 1-pixel readback) of the street with nothing,
//    SSR, a probe ("once"), both, and a realtime probe (6 and 1 update steps / frame; 12 steps per
//    update: 6 faces drawn, 6 prefiltered). SwiftShader: relative only.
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
    console.log("reflections-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as AAA02 from "/src/3d/index.js";
const engines = { current: AAA02 };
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

/** CC0 maps from /textures/<name>_*diff*.jpg (screenshots), else null. */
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

/** The scene's environment: a gradient sky (or the --sky HDRI) and an EnvironmentLight of it. */
function environment(E, scene, { zenith, horizon, ground, sky = null, intensity = 1 }) {
    scene.sky = sky ? new E.Sky({ type: "equirect", exposure: 0.3, params: { image: sky } }) : new E.Sky({ type: "gradient", params: { zenith, horizon, ground, haze: 0.4 } });
    const light = new E.EnvironmentLight({ source: "sky", intensity, size: 64, levels: 6 });
    scene.Add(light);
    return light;
}

const ggx = (E, options) => new E.StandardMaterial({ brdf: "ggx", ...options });
const box = (E, scene, material, position, scale, extra = {}) => scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material, transform: T(E, position, scale), ...extra }));

/**
 * The wet night street: asphalt with puddles (GF_WET), dark facades with neon signs (HDR emissive,
 * bloom), street lights, a metallic car and (probe) a reflection probe over the street segment.
 */
function street(E, extra = {}) {
    const scene = new E.Scene3D({ backgroundColor: [0.01, 0.012, 0.02, 1] });
    environment(E, scene, { zenith: [0.006, 0.008, 0.02], horizon: [0.05, 0.035, 0.07], ground: [0.01, 0.01, 0.012], sky: extra.sky ?? null, intensity: extra.sky ? 0.6 : 1 });
    scene.fog = { mode: "exp", color: [0.03, 0.025, 0.05], near: 0, density: 0.012 };
    scene.Add(new E.DirectionalLight({ direction: [0.3, -1, 0.4], color: [0.5, 0.6, 0.9], intensity: 0.12, castShadow: true, shadowDistance: 40 }));
    scene.Add(new E.AmbientLight({ intensity: 0.02, color: [0.6, 0.6, 1] }));
    const asphalt = extra.textures?.asphalt ?? new E.Texture(noiseCanvas(256, 32, 9, n => [0.16 + 0.1 * n, 0.16 + 0.1 * n, 0.17 + 0.1 * n]), { colorSpace: "srgb" });
    const puddles = new E.Texture(noiseCanvas(256, 6, 21, n => [n, n, n]));
    const road = ggx(E, { albedoColor: [0.55, 0.55, 0.55, 1], albedoMap: asphalt, uvScale: [6, 30], roughness: 0.6, wetness: 0.75, puddleMask: puddles, puddleScale: [1.2, 5] });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(12, 90), material: road, transform: T(E, [0, 0, -30]) }));
    const curb = ggx(E, { albedoColor: [0.3, 0.3, 0.32, 1], roughness: 0.5, wetness: 0.6 });
    box(E, scene, curb, [-7.5, 0.08, -30], [3, 0.16, 90]); box(E, scene, curb, [7.5, 0.08, -30], [3, 0.16, 90]);
    const wall = ggx(E, { albedoColor: [0.09, 0.085, 0.09, 1], roughness: 0.85 });
    const glass = ggx(E, { albedoColor: [0.02, 0.025, 0.03, 1], roughness: 0.08, metallic: 0.6 });
    for (const side of [-1, 1]) for (let i = 0; i < 6; i++) {
        const z = 6 - i * 13, h = 9 + ((i * 7 + (side > 0 ? 3 : 0)) % 5) * 3;
        box(E, scene, wall, [side * 12, h / 2, z], [6, h, 12]);
        for (let f = 0; f < 3; f++) box(E, scene, glass, [side * 8.96, 3.5 + f * 3, z], [0.05, 1.6, 8]);
    }
    // Neon signs: HDR emissive (bloom), each with a coloured point light in front.
    const neon = [[-8.8, 4.2, -2, [1, 0.08, 0.55]], [8.8, 5.5, -9, [0.05, 0.9, 1]], [-8.8, 6.5, -18, [1, 0.75, 0.05]], [8.8, 3.6, 2.5, [0.5, 0.15, 1]], [-8.8, 3.2, -30, [0.1, 1, 0.35]]];
    for (const [x, y, z, color] of neon) {
        const material = new E.StandardMaterial({ albedoColor: [0, 0, 0, 1], emissiveColor: color, emissiveIntensity: 9, roughness: 1 });
        box(E, scene, material, [x, y, z], [0.2, 0.9, 4.2], { castShadow: false });
        box(E, scene, material, [x, y - 0.8, z + 1.4], [0.2, 0.25, 1.2], { castShadow: false });
        scene.Add(new E.PointLight({ position: [x * 0.8, y, z], color, intensity: 2.2, range: 12 }));
    }
    // Street lights.
    const pole = ggx(E, { albedoColor: [0.2, 0.2, 0.22, 1], roughness: 0.4, metallic: 1 });
    const bulb = new E.StandardMaterial({ albedoColor: [0, 0, 0, 1], emissiveColor: [1, 0.7, 0.35], emissiveIntensity: 14 });
    for (let i = 0; i < 4; i++) {
        const z = -4 - i * 16, x = i % 2 ? 6.4 : -6.4;
        box(E, scene, pole, [x, 3, z], [0.15, 6, 0.15]);
        box(E, scene, bulb, [x * 0.9, 5.95, z], [0.9, 0.12, 0.35], { castShadow: false });
        scene.Add(new E.PointLight({ position: [x * 0.85, 5.6, z], color: [1, 0.72, 0.42], intensity: 2.5, range: 14 }));
    }
    // The car: a metallic body (clear-coat-like: low roughness) on dark wheels.
    const paint = ggx(E, { albedoColor: [0.55, 0.04, 0.06, 1], roughness: 0.16, metallic: 1 });
    const trim = ggx(E, { albedoColor: [0.03, 0.03, 0.035, 1], roughness: 0.05, metallic: 0.2 });
    const tyre = ggx(E, { albedoColor: [0.02, 0.02, 0.02, 1], roughness: 0.9 });
    // (Not in the probe's capture: \`reflect: false\`, so the body does not reflect itself.)
    const car = [2.6, 0, -5], body = { reflect: false };
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.BeveledCube(0.18), material: paint, transform: T(E, [car[0], 0.62, car[2]], [1.9, 0.62, 4.4]), ...body }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.BeveledCube(0.22), material: paint, transform: T(E, [car[0], 1.18, car[2] + 0.3], [1.6, 0.55, 2.2]), ...body }));
    box(E, scene, trim, [car[0], 1.2, car[2] + 0.3], [1.62, 0.36, 1.9], body);
    for (const [dx, dz] of [[-0.9, -1.4], [0.9, -1.4], [-0.9, 1.45], [0.9, 1.45]])
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.36), material: tyre, transform: T(E, [car[0] + dx, 0.36, car[2] + dz], [0.6, 1, 1]), ...body }));
    // The probe: captured beside the car, its box the street canyon between the facades.
    if (extra.probe) scene.Add(new E.ReflectionProbe({ position: [1.1, 1.4, -5], size: [18, 16, 30], center: [-1.1, 6.6, -2], blendDistance: 2, resolution: 128, irradiance: true, mode: extra.probeMode ?? "once" }));
    const camera = extra.view === "car"
        ? new E.PerspectiveCamera({ position: [-1.6, 1.25, -0.4], target: [2.4, 0.75, -5.6], fov: 50, near: 0.05, far: 200 })
        : new E.PerspectiveCamera({ position: [-0.6, 1.45, 9], target: [1.2, 1.1, -20], fov: 52, near: 0.1, far: 200 });
    return { scene, camera };
}

/** A flooded floor (GF_WET puddle everywhere: roughness 0) with bright boxes, low camera. */
function mirror(E, extra = {}) {
    const scene = new E.Scene3D({ backgroundColor: [0.2, 0.25, 0.3, 1] });
    environment(E, scene, { zenith: [0.25, 0.4, 0.7], horizon: [0.7, 0.75, 0.8], ground: [0.2, 0.2, 0.2] });
    scene.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.3], intensity: 1.6, castShadow: true }));
    scene.Add(new E.AmbientLight({ intensity: 0.2 }));
    const white = new E.Texture(canvasOf(4, 4, g => { g.fillStyle = "#fff"; g.fillRect(0, 0, 4, 4); }));
    const floor = ggx(E, { albedoColor: [0.25, 0.25, 0.27, 1], roughness: 0.5, wetness: 1, puddleMask: white, planarReflection: false });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(60, 60), material: floor }));
    const colors = [[0.9, 0.2, 0.15], [0.15, 0.7, 0.25], [0.2, 0.35, 0.95], [0.95, 0.8, 0.15], [0.8, 0.3, 0.9], [0.95, 0.95, 0.95]];
    colors.forEach((color, i) => {
        const material = new E.StandardMaterial({ albedoColor: [...color, 1], emissiveColor: color.map(c => c * 0.35), roughness: 0.6 });
        box(E, scene, material, [-6 + i * 2.4, 0.9 + (i % 2) * 0.5, -7 - (i % 3) * 1.5], [1.4, 1.8 + (i % 2), 1.4]);
    });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(1), material: new E.StandardMaterial({ albedoColor: [0.95, 0.5, 0.2, 1], emissiveColor: [0.3, 0.12, 0.04] }), transform: T(E, [2.5, 1, -3.5]) }));
    if (extra.planar) scene.planarReflection = { height: 0, resolution: 1 };
    const camera = new E.PerspectiveCamera({ position: [0, 1.3, 6], target: [0, 0.6, -6], fov: 55, near: 0.1, far: 120 });
    return { scene, camera };
}

/** A closed room with patterned walls, a flooded floor and (probe) a box-projected probe at its centre. */
function room(E, extra = {}) {
    const scene = new E.Scene3D({ backgroundColor: [0, 0, 0, 1] });
    environment(E, scene, { zenith: [0.3, 0.4, 0.6], horizon: [0.6, 0.6, 0.6], ground: [0.2, 0.2, 0.2], intensity: 0.4 });
    scene.Add(new E.AmbientLight({ intensity: 0.15 }));
    scene.Add(new E.PointLight({ position: [0, 3.2, 0], intensity: 3, range: 14, color: [1, 0.95, 0.85] }));
    const W = 10, H = 4, D = 8;
    // Walls of random coloured rectangles (no period: block matching finds one shift).
    const pattern = seed => new E.Texture(canvasOf(256, 128, g => {
        const next = random(seed);
        g.fillStyle = "#ddd"; g.fillRect(0, 0, 256, 128);
        for (let i = 0; i < 90; i++) {
            g.fillStyle = \`hsl(\${Math.floor(next() * 360)}, \${50 + next() * 50}%, \${25 + next() * 50}%)\`;
            g.fillRect(next() * 256, next() * 128, 8 + next() * 40, 6 + next() * 30);
        }
    }), { colorSpace: "srgb" });
    const walls = [
        [[0, H / 2, -D / 2 - 0.1], [W, H, 0.2], pattern(1)],
        [[0, H / 2, D / 2 + 0.1], [W, H, 0.2], pattern(2)],
        [[-W / 2 - 0.1, H / 2, 0], [0.2, H, D], pattern(3)],
        [[W / 2 + 0.1, H / 2, 0], [0.2, H, D], pattern(4)],
    ];
    for (const [position, scale, map] of walls) box(E, scene, new E.StandardMaterial({ albedoMap: map, emissiveColor: [0.35, 0.35, 0.35], emissiveMap: map, roughness: 0.9 }), position, scale);
    box(E, scene, new E.StandardMaterial({ albedoColor: [0.8, 0.8, 0.8, 1], roughness: 0.9 }), [0, H + 0.1, 0], [W + 0.4, 0.2, D + 0.4]);
    const white = new E.Texture(canvasOf(4, 4, g => { g.fillStyle = "#fff"; g.fillRect(0, 0, 4, 4); }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(W, D), material: ggx(E, { albedoColor: [0.2, 0.2, 0.2, 1], roughness: 0.5, wetness: 1, puddleMask: white }) }));
    if (extra.probe) scene.Add(new E.ReflectionProbe({ position: [0, 1.5, 0], size: [W, H, D], center: [0, 0.5, 0], blendDistance: 0, resolution: 512, boxProjection: extra.box !== false }));
    if (extra.planar) scene.planarReflection = { height: 0, resolution: 1 };
    const camera = new E.PerspectiveCamera({ position: [-2.6, 1.7, 3.2], target: [0.8, 0.9, -3.5], fov: 60, near: 0.05, far: 50 });
    return { scene, camera };
}

/** Two rooms of different colours side by side (probes A and B meet at z = 0), a chrome sphere. */
function corridor(E, extra = {}) {
    const scene = new E.Scene3D({ backgroundColor: [0, 0, 0, 1] });
    environment(E, scene, { zenith: [0.4, 0.45, 0.5], horizon: [0.5, 0.5, 0.5], ground: [0.3, 0.3, 0.3], intensity: 0.5 });
    scene.Add(new E.AmbientLight({ intensity: 0.2 }));
    for (const [z, color] of [[-6, [1, 0.5, 0.3]], [6, [0.4, 0.6, 1]]]) scene.Add(new E.PointLight({ position: [0, 3, z], intensity: 3, range: 14, color }));
    const W = 6, H = 4;
    for (const [z0, z1, color] of [[-12, 0, [0.85, 0.3, 0.15]], [0, 12, [0.15, 0.35, 0.85]]]) {
        const zc = (z0 + z1) / 2, length = z1 - z0, material = new E.StandardMaterial({ albedoColor: [...color, 1], emissiveColor: color.map(c => c * 0.3) });
        box(E, scene, material, [-W / 2 - 0.1, H / 2, zc], [0.2, H, length]);
        box(E, scene, material, [W / 2 + 0.1, H / 2, zc], [0.2, H, length]);
        box(E, scene, new E.StandardMaterial({ albedoColor: [0.85, 0.85, 0.85, 1] }), [0, H + 0.1, zc], [W + 0.4, 0.2, length]);
        if (extra.probes !== false) scene.Add(new E.ReflectionProbe({ position: [0, 1.6, zc], size: [W, H, length], center: [0, 0.4, 0], blendDistance: extra.blend ?? 1.5, resolution: 64 }));
    }
    box(E, scene, new E.StandardMaterial({ albedoColor: [0.9, 0.9, 0.9, 1] }), [0, H / 2, -12.1], [W, H, 0.2]);
    box(E, scene, new E.StandardMaterial({ albedoColor: [0.9, 0.9, 0.9, 1] }), [0, H / 2, 12.1], [W, H, 0.2]);
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(W, 24), material: ggx(E, { albedoColor: [0.6, 0.6, 0.6, 1], roughness: 0.25, metallic: 1 }) }));
    const sphere = scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.7, { widthSegments: 48, heightSegments: 24 }), material: ggx(E, { albedoColor: [0.95, 0.95, 0.95, 1], roughness: 0.05, metallic: 1 }), transform: T(E, [0, 1.2, extra.sphereZ ?? 0]) }));
    const camera = new E.PerspectiveCamera({ position: extra.eye ?? [2.4, 1.6, -0.2], target: extra.target ?? [-1, 1.1, 0], fov: 50, near: 0.05, far: 60 });
    scene.userSphere = sphere;
    return { scene, camera };
}

function build(E, kind, extra) {
    return kind === "street" ? street(E, extra) : kind === "mirror" ? mirror(E, extra) : kind === "room" ? room(E, extra) : corridor(E, extra);
}

function encode(pixels) {
    let binary = "";
    for (let i = 0; i < pixels.length; i += 0x8000) binary += String.fromCharCode.apply(null, pixels.subarray(i, i + 0x8000));
    return btoa(binary);
}

/**
 * Renders \`frames\` frames (\`move(scene, camera, i)\` by name between them); the last \`keep\`
 * frames' canvas pixels (base64, bottom-up rows), the stats and (ssrAlpha) the SSR confidence.
 */
window.frame = async ({ engine = "current", kind, extra = {}, width, height, options = {}, frames = 1, keep = 1, move = null, ssrAlpha = false, measure = false }) => {
    const E = engines[engine];
    if (!E) throw new Error("no " + engine + " engine");
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: options.aa === "msaa", preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const textures = extra.textures ? { asphalt: await external(E, "asphalt") } : null;
    const sky = extra.sky ? await E.LoadRadiance("/sky.hdr") : null;
    const { scene, camera } = build(E, kind, { ...extra, textures, sky });
    camera.aspect = width / height;
    const gl = renderer.gl;
    const out = [], circles = [], means = [], deltas = [];
    let previous = null;
    const project = p => { const v = camera.viewMatrix, m = camera.projectionMatrix; const q = [0, 1, 2, 3].map(r => v[r] * p[0] + v[4 + r] * p[1] + v[8 + r] * p[2] + v[12 + r]);
        const c = [0, 1, 2, 3].map(r => m[r] * q[0] + m[4 + r] * q[1] + m[8 + r] * q[2] + m[12 + r] * q[3]); return [(c[0] / c[3] * 0.5 + 0.5) * width, (c[1] / c[3] * 0.5 + 0.5) * height]; };
    for (let i = 0; i < frames; i++) {
        if (move === "sphere") scene.userSphere.transform.position[2] = -0.6 + i * 0.02;
        if (move === "walk") { camera.position[2] = -9 + i * 0.05; camera.target[2] = camera.position[2] + 6; camera.UpdateView(); }
        if (move?.startsWith?.("walk") || move === "sphere") scene.userSphere.transform.MarkDirty?.();
        renderer.Render(scene, camera);
        if (move === "sphere") {
            const p = scene.userSphere.transform.position, v = camera.viewMatrix, center = project(p);
            const edge = project([p[0] + v[0] * 0.7, p[1] + v[4] * 0.7, p[2] + v[8] * 0.7]);
            circles.push([center[0], center[1], Math.hypot(edge[0] - center[0], edge[1] - center[1])]);
        }
        if (measure) {
            // In the page (no frames sent back): the mean |Δ| from the previous frame, and with the
            // sphere moving, the mean colour of its projected disc (shrunk to 85%).
            const px = new Uint8Array(width * height * 4);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, px);
            if (previous) {
                let sum = 0;
                for (let k = 0; k < px.length; k += 4) sum += (Math.abs(px[k] - previous[k]) + Math.abs(px[k + 1] - previous[k + 1]) + Math.abs(px[k + 2] - previous[k + 2])) / 3;
                deltas.push(sum / (px.length / 4) / 255);
            }
            previous = px;
            if (move === "sphere") {
                const [cx, cy, r] = circles.at(-1), sum = [0, 0, 0];
                let count = 0;
                for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(height, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(width, cx + r); x++) {
                    if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > 0.85 * r) continue;
                    const k = (y * width + x) * 4; sum[0] += px[k]; sum[1] += px[k + 1]; sum[2] += px[k + 2]; count++;
                }
                means.push(sum.map(v => v / Math.max(1, count) / 255));
            }
        }
        if (i >= frames - keep) {
            const pixels = new Uint8Array(width * height * 4);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            out.push(encode(pixels));
        }
    }
    let alpha = null;
    if (ssrAlpha && renderer.ssrTarget) {
        const t = renderer.ssrTarget, data = new Float32Array(t.width * t.height * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.resolve);
        gl.readPixels(0, 0, t.width, t.height, gl.RGBA, gl.FLOAT, data);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const a = new Uint8Array(t.width * t.height);
        for (let i = 0; i < a.length; i++) a[i] = Math.round(Math.min(1, Math.max(0, data[i * 4 + 3])) * 255);
        alpha = { width: t.width, height: t.height, data: encode(a) };
    }
    const result = { frames: out, pixels: out.at(-1), alpha, circles, means, deltas, stats: JSON.parse(JSON.stringify(renderer.stats)), targets: [...renderer.renderTargets.keys()], warnings: [...renderer.warnings ?? []],
        probes: (scene.reflectionProbes ?? []).map(probe => probe.bake && { ...probe.bake, irradiance: probe.bake.irradiance ? probe.bake.irradiance.length : null }),
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), error: gl.getError(),
        maxUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) };
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
};

/** Median and p90 ms of a frame (Render + a 1-pixel readback that waits for the GPU) after a warm-up. */
window.time = async ({ kind, extra = {}, width, height, options = {}, frames = 9 }) => {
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
    const probes = renderer.stats.probes ? { ...renderer.stats.probes } : null;
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    samples.sort((a, b) => a - b);
    return { median: samples[samples.length >> 1], p90: samples[Math.floor(samples.length * 0.9)], probes };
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
const percentile = (values, q) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? NaN; };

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

/** Side-by-side of two frames (left | right). */
function sideBySide(a, b, width, height) {
    const out = new Uint8Array(width * 2 * height * 4);
    for (let y = 0; y < height; y++) {
        out.set(a.subarray(y * width * 4, (y + 1) * width * 4), y * width * 8);
        out.set(b.subarray(y * width * 4, (y + 1) * width * 4), y * width * 8 + width * 4);
    }
    return out;
}

/**
 * Block matching: for each `block`² block of `a` inside `mask` with some texture, the integer shift
 * (|dx|, |dy| ≤ range) of `b` with the highest zero-mean normalized cross-correlation of luminance
 * (insensitive to the two frames' different reflection brightness: the planar target is LDR
 * RGBA8, a probe holds HDR radiance); returns the shift lengths.
 */
function blockShifts(a, b, width, height, mask, block = 24, range = 60) {
    const la = new Float32Array(width * height), lb = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) { la[i] = luma(a, i * 4); lb[i] = luma(b, i * 4); }
    const shifts = [];
    for (let y0 = range; y0 + block + range < height; y0 += block) for (let x0 = range; x0 + block + range < width; x0 += block) {
        let inside = 0, sum = 0, sum2 = 0;
        for (let y = y0; y < y0 + block; y++) for (let x = x0; x < x0 + block; x++) { const i = y * width + x; if (mask[i]) { inside++; sum += la[i]; sum2 += la[i] * la[i]; } }
        if (inside < block * block * 0.95) continue;
        const meanA = sum / inside, varA = sum2 / inside - meanA * meanA;
        if (varA < 0.0005) continue;
        const ncc = (dx, dy) => {
            let sa = 0, sa2 = 0, sb = 0, sb2 = 0, sab = 0, n = 0;
            for (let y = y0; y < y0 + block; y += 2) for (let x = x0; x < x0 + block; x += 2) {
                const va = la[y * width + x], vb = lb[(y + dy) * width + x + dx];
                sa += va; sa2 += va * va; sb += vb; sb2 += vb * vb; sab += va * vb; n++;
            }
            const cov = sab / n - (sa / n) * (sb / n), va2 = sa2 / n - (sa / n) ** 2, vb2 = sb2 / n - (sb / n) ** 2;
            return vb2 > 1e-6 && va2 > 1e-6 ? cov / Math.sqrt(va2 * vb2) : -1;
        };
        let best = -Infinity, bx = 0, by = 0;
        for (let dy = -range; dy <= range; dy += 2) for (let dx = -range; dx <= range; dx += 2) { const c = ncc(dx, dy); if (c > best) { best = c; bx = dx; by = dy; } }
        const cx = bx, cy = by;
        for (let dy = cy - 2; dy <= cy + 2; dy++) for (let dx = cx - 2; dx <= cx + 2; dx++) {
            if (Math.abs(dx) > range || Math.abs(dy) > range) continue;
            const c = ncc(dx, dy); if (c > best) { best = c; bx = dx; by = dy; }
        }
        shifts.push(Math.hypot(bx, by));
    }
    return shifts;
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

    console.log(`reflections-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. SSR and probes off = identical frames${BASELINE ? ` (and = the engine at ${BASELINE})` : ""}`);
        const configurations = [["LDR + FXAA", {}], ["HDR ACES + bloom + FXAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }],
            ["MSAA", { aa: "msaa" }], ["AO + FXAA", { ao: true }], ["volumetric + FXAA", { volumetric: { density: 0.02 } }]];
        for (const [name, options] of configurations) {
            const plain = await frame({ kind: "street", options, frames: 2 });
            if (name === "LDR + FXAA") console.log(`  ${plain.renderer} (UNMASKED_RENDERER_WEBGL), MAX_TEXTURE_IMAGE_UNITS ${plain.maxUnits}`);
            const reference = sha(bytes(plain.pixels));
            const offs = [];
            for (const ssr of [false, null, { enabled: false }]) {
                const off = await frame({ kind: "street", options: { ...options, ssr }, frames: 2 });
                offs.push(sha(bytes(off.pixels)) === reference && !off.targets.some(t => /^ssr|^reflectionProbe/.test(t)) && off.error === 0);
            }
            gate(`${name}: no ssr / false / null / { enabled: false }`, offs.every(Boolean) && plain.error === 0, `sha256 ${reference.slice(0, 16)}; same: ${offs.join(", ")}`);
            if (BASELINE) {
                const before = sha(bytes((await frame({ engine: "baseline", kind: "street", options, frames: 2 })).pixels));
                gate(`${name}: = baseline engine`, before === reference, `sha256 ${reference.slice(0, 16)} vs ${before.slice(0, 16)}`);
            }
            // And on: SSR + a probe in the same configuration draw without GL errors or warnings.
            const on = await frame({ kind: "street", extra: { probe: true }, options: { ...options, ssr: true }, frames: 3 });
            gate(`${name}: SSR + probe on`, on.error === 0 && on.stats.ssr === 1 && on.stats.probes?.ready === 1 && !on.warnings.length && sha(bytes(on.pixels)) !== reference,
                `GL error ${on.error}, stats.ssr ${on.stats.ssr}, probes ${JSON.stringify(on.stats.probes)}, warnings ${JSON.stringify(on.warnings)}`);
        }
    }

    if (SECTIONS.has(2)) {
        console.log("2. mirror plane: SSR against the existing planar reflection (flooded floor, LDR, aa none)");
        const base = { aa: "none" };
        const ssr = await frame({ kind: "mirror", options: { ...base, ssr: { maxDistance: 60, thickness: 0.6, steps: 64, edgeFade: 0.04 } }, frames: 3, ssrAlpha: true });
        const planar = await frame({ kind: "mirror", extra: { planar: true }, options: base, frames: 3 });
        const none = await frame({ kind: "mirror", options: base, frames: 3 });
        const a = bytes(ssr.pixels), b = bytes(planar.pixels), c = bytes(none.pixels), alpha = bytes(ssr.alpha.data);
        const hit = new Uint8Array(WIDTH * HEIGHT);
        for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
            const ax = Math.min(ssr.alpha.width - 1, x >> 1), ay = Math.min(ssr.alpha.height - 1, y >> 1);
            hit[y * WIDTH + x] = alpha[ay * ssr.alpha.width + ax] >= 250 ? 1 : 0;
        }
        // 3 px away from any pixel without a hit (silhouettes, half-resolution upsampling).
        const mask = new Uint8Array(WIDTH * HEIGHT);
        for (let y = 3; y < HEIGHT - 3; y++) for (let x = 3; x < WIDTH - 3; x++) {
            let ok = 1;
            for (let dy = -3; dy <= 3 && ok; dy++) for (let dx = -3; dx <= 3; dx++) if (!hit[(y + dy) * WIDTH + x + dx]) { ok = 0; break; }
            mask[y * WIDTH + x] = ok;
        }
        const diffs = [], visible = [];
        for (let i = 0; i < WIDTH * HEIGHT; i++) {
            if (!mask[i]) continue;
            const d = (Math.abs(a[i * 4] - b[i * 4]) + Math.abs(a[i * 4 + 1] - b[i * 4 + 1]) + Math.abs(a[i * 4 + 2] - b[i * 4 + 2])) / 3 / 255;
            diffs.push(d);
            visible.push((Math.abs(b[i * 4] - c[i * 4]) + Math.abs(b[i * 4 + 1] - c[i * 4 + 1]) + Math.abs(b[i * 4 + 2] - c[i * 4 + 2])) / 3 / 255);
        }
        const mean = diffs.reduce((s, v) => s + v, 0) / Math.max(1, diffs.length);
        const signal = visible.reduce((s, v) => s + v, 0) / Math.max(1, visible.length);
        gate("SSR vs planar reflection where the ray hit", diffs.length > 5000 && mean <= 0.05 && ssr.error === 0 && planar.error === 0,
            `${diffs.length} px (${(100 * diffs.length / (WIDTH * HEIGHT)).toFixed(1)}% of the frame); mean |Δ| ${mean.toFixed(4)}, p95 ${percentile(diffs, 0.95).toFixed(4)}; reflection signal (planar − none) mean ${signal.toFixed(4)}; stats.ssr ${ssr.stats.ssr}`);
        await save("mirror-ssr-vs-planar", sideBySide(a, b, WIDTH, HEIGHT), WIDTH * 2, HEIGHT);
    }

    if (SECTIONS.has(3)) {
        console.log("3. box projection in a room: probe reflection on a flooded floor against the planar reflection (LDR, aa none)");
        const base = { aa: "none" };
        const planar = await frame({ kind: "room", extra: { planar: true }, options: base, frames: 2 });
        const projected = await frame({ kind: "room", extra: { probe: true }, options: base, frames: 2 });
        const direct = await frame({ kind: "room", extra: { probe: true, box: false }, options: base, frames: 2 });
        const none = await frame({ kind: "room", options: base, frames: 2 });
        const p = bytes(planar.pixels), q = bytes(projected.pixels), r = bytes(direct.pixels), n = bytes(none.pixels);
        // The floor's reflection: where the planar frame differs from the frame without reflections.
        const mask = new Uint8Array(WIDTH * HEIGHT);
        for (let i = 0; i < WIDTH * HEIGHT; i++) mask[i] = Math.abs(luma(p, i * 4) - luma(n, i * 4)) > 0.01 ? 1 : 0;
        const boxShifts = blockShifts(p, q, WIDTH, HEIGHT, mask), directShifts = blockShifts(p, r, WIDTH, HEIGHT, mask);
        const median = values => percentile(values, 0.5);
        gate("box-projected probe aligns the walls' reflections", boxShifts.length >= 10 && median(boxShifts) <= 3 && median(boxShifts) * 5 < median(directShifts),
            `${boxShifts.length} blocks; misalignment median / p75 / p90: box-projected ${median(boxShifts).toFixed(1)} / ${percentile(boxShifts, 0.75).toFixed(1)} / ${percentile(boxShifts, 0.9).toFixed(1)} px, not projected ${median(directShifts).toFixed(1)} / ${percentile(directShifts, 0.75).toFixed(1)} / ${percentile(directShifts, 0.9).toFixed(1)} px; probe bake ${JSON.stringify(projected.probes[0])}`);
        await save("room-planar-vs-box-projected", sideBySide(p, q, WIDTH, HEIGHT), WIDTH * 2, HEIGHT);
        await save("room-box-projected-vs-not", sideBySide(q, r, WIDTH, HEIGHT), WIDTH * 2, HEIGHT);
    }

    if (SECTIONS.has(4)) {
        console.log("4. no pop across probe volumes (two rooms, blend 1.5 m), LDR, aa none");
        const frames = 60;
        // (a) The sphere crossing z = 0 (-0.6 → 0.6), fixed camera: its mean colour per frame.
        const sphereRun = async extra => {
            const run = await frame({ kind: "corridor", extra, options: { aa: "none" }, frames, move: "sphere", measure: true });
            const means = run.means;
            let worst = 0;
            for (let i = 1; i < means.length; i++) worst = Math.max(worst, ...[0, 1, 2].map(c => Math.abs(means[i][c] - means[i - 1][c])));
            return worst;
        };
        const blended = await sphereRun({}), hard = await sphereRun({ blend: 0 }), envOnly = await sphereRun({ probes: false });
        gate("sphere moving across the boundary (2 cm / frame)", blended <= 0.02,
            `largest frame-to-frame change of the sphere's mean colour: blend 1.5 m ${blended.toFixed(4)}; hard edge (blend 0) ${hard.toFixed(4)}; environment only ${envOnly.toFixed(4)}`);
        // (b) The camera walking through both volumes.
        const walk = async extra => {
            const run = await frame({ kind: "corridor", extra: { eye: [1.2, 1.6, -9], target: [-0.4, 1.2, -3], sphereZ: 0.2, ...extra }, options: { aa: "none" }, frames: 120, move: "walk", measure: true });
            return Math.max(...run.deltas);
        };
        const walked = await walk({}), walkedEnv = await walk({ probes: false });
        gate("camera walking through both volumes (5 cm / frame)", walked <= 0.02,
            `largest mean |Δ| between consecutive frames: with probes ${walked.toFixed(4)}; environment only ${walkedEnv.toFixed(4)}`);
    }

    if (SECTIONS.has(5)) {
        console.log("5. screenshots" + (OUT ? ` → ${OUT}` : " (no --out: skipped)"));
        if (OUT) {
            const hdr = { hdr: true, outputTransform: "aces-fit-srgb", bloom: { threshold: 1, intensity: 0.35 }, aa: "fxaa" };
            const extra = { textures: Boolean(TEXTURES), sky: Boolean(SKY) };
            const before = await frame({ kind: "street", extra, options: hdr, frames: 3 });
            const after = await frame({ kind: "street", extra: { ...extra, probe: true }, options: { ...hdr, ssr: { maxDistance: 60, steps: 48 } }, frames: 3 });
            const ssrOnly = await frame({ kind: "street", extra, options: { ...hdr, ssr: { maxDistance: 60, steps: 48 } }, frames: 3 });
            const probeOnly = await frame({ kind: "street", extra: { ...extra, probe: true }, options: hdr, frames: 3 });
            await save("street-before", bytes(before.pixels));
            await save("street-after-ssr-probe", bytes(after.pixels));
            await save("street-ssr-only", bytes(ssrOnly.pixels));
            await save("street-probe-only", bytes(probeOnly.pixels));
            await save("street-before-after", sideBySide(bytes(before.pixels), bytes(after.pixels), WIDTH, HEIGHT), WIDTH * 2, HEIGHT);
            const carBefore = await frame({ kind: "street", extra: { ...extra, view: "car" }, options: hdr, frames: 3 });
            const carAfter = await frame({ kind: "street", extra: { ...extra, view: "car", probe: true }, options: { ...hdr, ssr: { maxDistance: 60, steps: 48 } }, frames: 3 });
            await save("car-before", bytes(carBefore.pixels));
            await save("car-after-probe-ssr", bytes(carAfter.pixels));
            await save("car-before-after", sideBySide(bytes(carBefore.pixels), bytes(carAfter.pixels), WIDTH, HEIGHT), WIDTH * 2, HEIGHT);
            const carProbe = await frame({ kind: "street", extra: { ...extra, view: "car", probe: true }, options: hdr, frames: 3 });
            await save("car-before-vs-probe-only", sideBySide(bytes(carBefore.pixels), bytes(carProbe.pixels), WIDTH, HEIGHT), WIDTH * 2, HEIGHT);
            const changed = (x, y) => { const a = bytes(x.pixels), b = bytes(y.pixels); let k = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(luma(a, i) - luma(b, i)) > 0.02) k++; return k; };
            console.log(`  street: SSR changes ${changed(before, ssrOnly)} px, the probe ${changed(before, probeOnly)} px, both ${changed(before, after)} px (|ΔL| > 0.02); stats ${JSON.stringify({ ssr: after.stats.ssr, probes: after.stats.probes })}; GL error ${after.error}; warnings ${JSON.stringify(after.warnings)}`);
        }
    }

    if (SECTIONS.has(6)) {
        console.log(`6. cost: the street at ${WIDTH}×${HEIGHT}, HDR + bloom + FXAA (SwiftShader: relative only; median of ${FRAMES})`);
        const hdr = { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" };
        const time = (options, extra = {}) => page.evaluate(o => window.time(o), { kind: "street", width: WIDTH, height: HEIGHT, frames: FRAMES, options, extra });
        const off = await time(hdr);
        const rows = [["SSR (32 steps)", { ...hdr, ssr: true }, {}], ["SSR (64 steps)", { ...hdr, ssr: { steps: 64 } }, {}], ["probe (once)", hdr, { probe: true }],
            ["SSR + probe", { ...hdr, ssr: true }, { probe: true }], ["realtime probe, 6 steps / frame", { ...hdr, probeBudget: 6 }, { probe: true, probeMode: "realtime" }],
            ["realtime probe, 1 step / frame", { ...hdr, probeBudget: 1 }, { probe: true, probeMode: "realtime" }]];
        console.log(`  off: ${off.median.toFixed(1)} ms (p90 ${off.p90.toFixed(1)})`);
        for (const [name, options, extra] of rows) {
            const on = await time(options, extra);
            console.log(`  ${name}: ${on.median.toFixed(1)} ms (p90 ${on.p90.toFixed(1)}), +${(on.median - off.median).toFixed(1)} ms (+${(100 * (on.median / off.median - 1)).toFixed(0)}%)${on.probes ? `; probes ${JSON.stringify(on.probes)}` : ""}`);
        }
    }
    if (errors.length) gate("no page errors or GL warnings", false, errors.slice(0, 5).join(" | "));
} finally {
    await browser.close();
    server.close();
}
process.exit(failed ? 1 : 0);
