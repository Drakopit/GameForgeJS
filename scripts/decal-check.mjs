// Real-browser checks of AAA-06: projected box decals (`Decal3D`).
//
//   node scripts/decal-check.mjs [--size 1280x720] [--baseline <engine dir>] [--out dir] [--scale 2]
//                                [--textures dir] [--sections 1,2,3,4,5,6,7]   (npm run check:decals)
//
// 1. Off = identical: with `--baseline` (a checkout of the engine before AAA-06, e.g. `git archive
//    origin/master src`), the street without decals in LDR + FXAA (the default), HDR + bloom + FXAA,
//    MSAA, LDR + `ao`, TAA, and HDR + SSR + volumetric fog; and with a disabled decal, a decal out of
//    view and one whose layers no mesh receives: frames byte-identical (SHA-256 of the pixels).
// 2. Projection: a UV-coded decal (R = u, G = v, B = 1; read back as R/B, G/B so the lighting scale
//    cancels) on a plane, a 30° slope and a cylinder (curve), black surfaces lit by an ambient light
//    only. Every pixel's expected UV comes from the analytic surface (camera ray ∩ plane / cylinder,
//    then the box's X / Z). Reported: mean and p95 |ΔUV| (texels of a 256² map) over the covered
//    pixels, and the IoU of the covered pixels with the analytic footprint. Gate: p95 ≤ 2 texels, IoU ≥ 0.98.
// 3. Layers: a lit box with `decalLayers: 0` (a character) and one on layer 2 (a prop) stand in a
//    puddle decal with `layerMask: 1`: the pixels the decal changes outside the ground (the props'
//    silhouettes, from a frame with the props emissive) must be 0.
// 4. Angle fade: strips tilted 0°…85° under one decal (angleFade [40, 60]); per strip the coverage
//    against a decal without fade (angleFade [89.5, 90]) and the CPU twin (DecalFade). Gate: |Δ| ≤
//    0.03, no coverage past 60° (stretch ≤ 1 / cos 60° = 2×).
// 5. TAA and HDR: the street with HDR + bloom + TAA: 16 frames of a still camera; the decals are
//    there (mean |Δ| against the frame without decals over their pixels) and stable (last two
//    frames); GL errors 0 in LDR + MSAA, HDR + TAA, SSR, and a layered terrain with AO + CSM.
// 6. Cost (SwiftShader: relative only): median frame time of the street with 0, 1, 50 and 200 decals.
// 7. Screenshots (--out): the street before / after (cracks, puddles, road markings, graffiti on the
//    wall, a manhole stain, blood) at `--scale`× the size; the angle fade on a kerb (fade vs none);
//    the layer mask (a character in a puddle). `--textures dir` loads CC0 maps (`asphalt*diff*.jpg`,
//    `asphalt*nor_gl*.jpg`, `*brick*diff*.jpg`, `*brick*nor_gl*.jpg`; kept out of the repository).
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
const BASELINE = option("baseline", null) ? resolve(option("baseline")) : null;
const OUT = option("out", null);
const SCALE = Number(option("scale", 2));
const TEXTURES = option("textures", null) ? resolve(option("textures")) : null;
const SECTIONS = new Set(option("sections", "1,2,3,4,5,6,7").split(",").map(Number));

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
    console.log("decal-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as AAA06 from "/src/3d/index.js";
const engines = { current: AAA06 };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");

const T = (E, position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
function random(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const canvasOf = (width, height, paint) => { const c = document.createElement("canvas"); c.width = width; c.height = height; paint(c.getContext("2d")); return c; };
const pixelsOf = (size, f) => canvasOf(size, size, g => {
    const image = g.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const [r, gg, b, a] = f(x, y);
        const k = (y * size + x) * 4;
        image.data[k] = r; image.data[k + 1] = gg; image.data[k + 2] = b; image.data[k + 3] = a ?? 255;
    }
    g.putImageData(image, 0, 0);
});
/** Tileable value noise 0..1. */
function noise(size, cells, seed) {
    const next = random(seed), grid = Array.from({ length: cells * cells }, next);
    const at = (x, y) => grid[((y % cells + cells) % cells) * cells + ((x % cells + cells) % cells)];
    return (x, y) => {
        const u = x / size * cells, v = y / size * cells, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
        const s = fu * fu * (3 - 2 * fu), t = fv * fv * (3 - 2 * fv);
        return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
    };
}
async function external(E, test, options = {}) {
    const file = (window.textureFiles ?? []).find(test);
    if (!file) return null;
    return new Promise(done => {
        const image = new Image();
        image.onload = () => done(new E.Texture(image, { anisotropy: 8, ...options }));
        image.onerror = () => done(null);
        image.src = "/textures/" + file;
    });
}

/** The decal maps of the showcase, drawn in code. */
function decalMaps(E) {
    const maps = {};
    // UV code: R = u, G = v (the top row is v = 1 after the upload's flip), B = 1.
    maps.uv = new E.Texture(pixelsOf(256, (x, y) => [x, 255 - y, 255, 255]), { generateMipmaps: true });
    maps.white = new E.Texture(pixelsOf(4, () => [255, 255, 255, 255]));
    // Puddle: soft blob mask (alpha), dark water tint.
    const n = noise(256, 6, 3), m = noise(256, 14, 9);
    maps.puddle = new E.Texture(pixelsOf(256, (x, y) => {
        const dx = (x - 128) / 128, dy = (y - 128) / 128, r = Math.hypot(dx * 1.1, dy) + (n(x, y) - 0.5) * 0.55 + (m(x, y) - 0.5) * 0.2;
        const a = Math.min(1, Math.max(0, (0.78 - r) / 0.12));
        return [255, 255, 255, a * 255];
    }), { colorSpace: "srgb" });
    // Road markings atlas: tile 0 (left half) a dashed lane line, tile 1 (right half) a zebra bar; worn by noise.
    const wear = noise(512, 40, 5);
    maps.markings = new E.Texture(canvasOf(512, 256, g => {
        g.fillStyle = "rgba(0,0,0,0)"; g.fillRect(0, 0, 512, 256);
        g.fillStyle = "#f2f0e6"; g.fillRect(104, 8, 48, 240);
        g.fillStyle = "#f4cf2a"; g.fillRect(268, 20, 232, 216);
        const image = g.getImageData(0, 0, 512, 256);
        for (let i = 0; i < 512 * 256; i++) { const w = wear(i % 512, (i / 512) | 0); image.data[i * 4 + 3] *= Math.min(1, Math.max(0, (w - 0.18) * 3)); }
        g.putImageData(image, 0, 0);
    }), { colorSpace: "srgb", anisotropy: 8 });
    // Graffiti: a tag in neon strokes with a drip.
    maps.graffiti = new E.Texture(canvasOf(512, 256, g => {
        g.clearRect(0, 0, 512, 256);
        g.lineCap = "round"; g.lineJoin = "round";
        g.font = "bold 150px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
        g.lineWidth = 26; g.strokeStyle = "#101018"; g.strokeText("GF-06", 256, 128);
        const gradient = g.createLinearGradient(0, 40, 0, 220); gradient.addColorStop(0, "#ff2bd6"); gradient.addColorStop(1, "#21e6ff");
        g.fillStyle = gradient; g.fillText("GF-06", 256, 128);
        g.fillStyle = "#ff2bd6"; for (const x of [150, 236, 330]) g.fillRect(x, 175, 6, 60 + (x % 30));
    }), { colorSpace: "srgb" });
    // Cracks: a branching crack mask (alpha) and its normal map (from the mask's height).
    const crack = canvasOf(256, 256, g => {
        const next = random(11);
        g.clearRect(0, 0, 256, 256); g.strokeStyle = "#fff"; g.lineCap = "round";
        const branch = (x, y, a, length, width) => {
            if (length < 8 || width < 0.6) return;
            g.lineWidth = width; g.beginPath(); g.moveTo(x, y);
            for (let i = 0; i < 6; i++) { a += (next() - 0.5) * 0.9; x += Math.cos(a) * length / 6; y += Math.sin(a) * length / 6; g.lineTo(x, y); }
            g.stroke();
            branch(x, y, a + (next() - 0.5) * 1.4, length * 0.7, width * 0.7);
            if (next() < 0.6) branch(x, y, a + (next() < 0.5 ? 1 : -1) * (0.6 + next()), length * 0.55, width * 0.6);
        };
        branch(30, 128, 0, 110, 5); branch(128, 128, -1.7, 80, 3); branch(128, 128, 1.6, 80, 3);
    });
    const height = crack.getContext("2d").getImageData(0, 0, 256, 256).data;
    const h = (x, y) => height[(((y + 256) % 256) * 256 + ((x + 256) % 256)) * 4 + 3] / 255;
    maps.crack = new E.Texture(pixelsOf(256, (x, y) => [40, 36, 32, Math.min(255, h(x, y) * 255 * 1.4)]), { colorSpace: "srgb" });
    maps.crackNormal = new E.Texture(pixelsOf(256, (x, y) => {
        const dx = (h(x - 1, y) - h(x + 1, y)) * 3, dy = (h(x, y + 1) - h(x, y - 1)) * 3, l = Math.hypot(dx, dy, 1);
        return [(dx / l * 0.5 + 0.5) * 255, (dy / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255, 255];
    }));
    // Splatter (blood / oil): blob + droplets.
    maps.splat = new E.Texture(canvasOf(256, 256, g => {
        const next = random(21);
        g.clearRect(0, 0, 256, 256); g.fillStyle = "#fff";
        g.beginPath(); g.ellipse(128, 128, 54, 40, 0.4, 0, Math.PI * 2); g.fill();
        for (let i = 0; i < 40; i++) { const a = next() * Math.PI * 2, d = 50 + next() * 70, r = 2 + next() * 9; g.beginPath(); g.arc(128 + Math.cos(a) * d, 128 + Math.sin(a) * d * 0.8, r, 0, Math.PI * 2); g.fill(); }
    }), { colorSpace: "srgb" });
    // Manhole stain ring.
    maps.stain = new E.Texture(pixelsOf(256, (x, y) => {
        const r = Math.hypot(x - 128, y - 128) / 128, w = noise(256, 10, 7)(x, y);
        return [70, 60, 48, Math.max(0, Math.min(1, (1 - r) * 2.2)) * (0.35 + 0.65 * w) * 255];
    }), { colorSpace: "srgb" });
    return maps;
}

/** A cylinder (axis X) of radius r, its top at y = 0, from x0 to x1: the curved receiver of section 2. */
function cylinder(E, r, x0, x1, segments = 96) {
    const positions = [], normals = [], uvs = [], indices = [];
    for (let i = 0; i <= segments; i++) {
        const a = -Math.PI / 2 + Math.PI * i / segments, ny = Math.cos(a), nz = Math.sin(a);
        for (const [j, x] of [x0, x1].entries()) { positions.push(x, ny * r - r, nz * r); normals.push(0, ny, nz); uvs.push(j, i / segments); }
    }
    for (let i = 0; i < segments; i++) { const a = i * 2; indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    return new E.Geometry3D({ positions, normals, uvs, indices });
}

/** Black surfaces lit by a white ambient light only: a decal's colour reads back as its albedo times one factor. */
function analytic(E, { surface = "plane", angleFade = [70, 80], strips = null, decalSize = [2, 2, 2], decal = true }) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 1, color: [1, 1, 1] }));
    const black = new E.StandardMaterial({ albedoColor: [0, 0, 0, 1], roughness: 1 });
    let camera;
    if (surface === "plane") {
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(8, 8), material: black }));
        camera = new E.PerspectiveCamera({ position: [0.6, 3.2, 2.6], target: [0, 0, 0], fov: 50, near: 0.1, far: 50 });
    } else if (surface === "slope") {
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(8, 8), material: black, transform: T(E, [0, 0, 0], [1, 1, 1], [Math.PI / 6, 0, 0]) }));
        camera = new E.PerspectiveCamera({ position: [0.4, 3.0, 2.8], target: [0, 0, 0], fov: 50, near: 0.1, far: 50 });
    } else if (surface === "curve") {
        scene.Add(new E.Mesh({ geometry: cylinder(E, 1.5, -4, 4), material: black }));
        camera = new E.PerspectiveCamera({ position: [0.5, 3.0, 2.8], target: [0, -0.2, 0], fov: 50, near: 0.1, far: 50 });
    } else if (surface === "strips") {
        // Strips 0.8 m wide along X, 1.2 m long, tilted about X by each angle (facing +Z), centres on y = 0.
        strips.forEach((degrees, i) => scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(0.8, 1.2), material: black,
            transform: T(E, [(i - (strips.length - 1) / 2) * 0.9, 0, 0], [1, 1, 1], [degrees * Math.PI / 180, 0, 0]) })));
        camera = new E.PerspectiveCamera({ position: [0, 2.6, 4.2], target: [0, 0, 0], fov: 60, near: 0.1, far: 50 });
    }
    const maps = decalMaps(E);
    const d = decal ? scene.Add(new E.Decal3D({ size: decalSize, albedoMap: maps.uv, angleFade, depthFade: 0, normalBlend: 0, surfaceBlend: 0 })) : null;
    return { scene, camera, decal: d, apply: ({ fade } = {}) => { if (d && fade) d.angleFade = fade; } };
}

/** The cyberpunk-ish street: asphalt, kerb and pavement, a brick wall, a character and a prop, the showcase decals. */
async function street(E, { decals = "showcase", count = 0, view = "street", terrain = false, character = true }) {
    const scene = new E.Scene3D();
    scene.sky = new E.Sky({ type: "gradient", params: { zenith: [0.03, 0.04, 0.09], horizon: [0.35, 0.22, 0.38] } });
    scene.Add(new E.EnvironmentLight({ source: "sky", size: 32, levels: 5, intensity: 1.2 }));
    scene.Add(new E.DirectionalLight({ direction: [-0.45, -0.8, -0.35], intensity: 1.6, color: [1, 0.9, 0.85], castShadow: true, ...(terrain ? { shadowCascades: 3 } : {}) }));
    scene.Add(new E.AmbientLight({ intensity: 0.12, color: [0.6, 0.6, 1] }));
    scene.Add(new E.PointLight({ position: [-2.5, 2.2, -3], color: [1, 0.2, 0.8], intensity: 3, range: 7 }));
    scene.Add(new E.PointLight({ position: [3, 2.0, 0], color: [0.2, 0.8, 1], intensity: 2.5, range: 7 }));
    const asphalt = await external(E, f => /asphalt.*diff/.test(f), { colorSpace: "srgb" });
    const asphaltNormal = await external(E, f => /asphalt.*nor_gl/.test(f));
    const brick = await external(E, f => /brick.*diff/.test(f), { colorSpace: "srgb" });
    const brickNormal = await external(E, f => /brick.*nor_gl/.test(f));
    const n = noise(256, 32, 2);
    const asphaltFallback = new E.Texture(pixelsOf(256, (x, y) => { const v = 70 + n(x, y) * 60; return [v, v, v * 1.02, 255]; }), { colorSpace: "srgb", anisotropy: 8 });
    const road = new E.StandardMaterial({ brdf: "ggx", albedoMap: asphalt ?? asphaltFallback, normalMap: asphaltNormal, uvScale: [6, 6], roughness: 0.85, albedoColor: [0.75, 0.75, 0.78, 1] });
    let ground;
    if (terrain) {
        // AAA-05's layered terrain with AO + CSM (the decal program at the sampler limit).
        const n = 33, splat = new Uint8Array(n * n * 4);
        for (let i = 0; i < n * n; i++) splat[i * 4] = 255;
        ground = new E.Terrain3D({ heights: { width: n, height: n, channels: 1, bitDepth: 8, data: new Uint8Array(n * n) }, size: [24, 24], heightScale: 1, chunkSize: 32,
            splat: { width: n, height: n, channels: 4, bitDepth: 8, data: splat }, heightBlend: 8, antiTiling: "hex",
            layers: [{ color: [0.4, 0.4, 0.42], roughness: 0.9 }, { color: [0.3, 0.5, 0.2], roughness: 0.9, rules: { slope: [30, 90] } }] });
        for (const mesh of ground.meshes) scene.Add(mesh);
    } else {
        ground = scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(24, 24, { subdivisions: 4 }), material: road }));
    }
    const pavementMaterial = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.42, 0.41, 0.4, 1], roughness: 0.8 });
    const kerb = scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: pavementMaterial, transform: T(E, [0, 0.075, -4.25], [24, 0.15, 2.5]) }));
    const wallMaterial = new E.StandardMaterial({ brdf: "ggx", albedoMap: brick, normalMap: brickNormal, uvScale: [6, 2], roughness: 0.9, albedoColor: brick ? [1, 1, 1, 1] : [0.45, 0.2, 0.15, 1] });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wallMaterial, transform: T(E, [0, 2, -5.75], [24, 4, 0.5]) }));
    // A neon sign (emissive, HDR) on the wall.
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ emissiveColor: [1, 0.15, 0.8], emissiveIntensity: 4, albedoColor: [0, 0, 0, 1] }), transform: T(E, [3.5, 3.1, -5.45], [2.2, 0.15, 0.1]) }));
    const people = [];
    if (character) {
        // A "character" (lit, decalLayers 0) and a prop on layer 2, standing in the big puddle.
        const coat = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.75, 0.7, 0.62, 1], roughness: 0.5 });
        people.push(scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: coat, transform: T(E, [-1.0, 0.9, 0.6], [0.5, 1.8, 0.35]), decalLayers: 0 })));
        people.push(scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.35), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.2, 0.55, 0.3, 1], roughness: 0.4 }), transform: T(E, [-0.1, 0.35, 1.2]), decalLayers: 2 })));
    }
    const maps = decalMaps(E);
    const list = [];
    let kerbDecal = null;
    const add = options => { const decal = scene.Add(new E.Decal3D(options)); list.push(decal); return decal; };
    if (decals === "showcase") {
        // Road markings (atlas tiles): a dashed centre line and a zebra crossing.
        for (let i = 0; i < 5; i++) add({ position: [-6 + i * 3, 0, 1.6], size: [0.18 * 4, 0.6, 1.6], albedoMap: maps.markings, uvOffset: [0, 0], uvScale: [0.5, 1], roughness: 0.55, rotation: [0, Math.PI / 2, 0] });
        for (let i = 0; i < 4; i++) add({ position: [4.2, 0, -1.6 + i * 1.0], size: [2.6, 0.6, 0.55], albedoMap: maps.markings, uvOffset: [0.5, 0], uvScale: [0.5, 1], roughness: 0.5, order: 1 });
        // Puddles: darker, flat and mirror-like (reflections through SSR / IBL), over the markings.
        add({ position: [-0.6, 0, 0.8], size: [3.4, 0.6, 2.4], albedoMap: maps.puddle, color: [0.05, 0.055, 0.06, 1], albedoBlend: 0.55, flatten: 1, roughness: 0.03, order: 5 });
        add({ position: [3.8, 0, -0.6], size: [2.2, 0.6, 1.6], albedoMap: maps.puddle, color: [0.05, 0.055, 0.06, 1], albedoBlend: 0.5, flatten: 1, roughness: 0.04, rotation: [0, 0.7, 0], order: 5 });
        // Wet patch: roughness only (no colour change).
        add({ position: [-4.5, 0, -1.2], size: [3, 0.6, 2.2], albedoMap: maps.puddle, albedoBlend: 0.15, color: [0, 0, 0, 1], roughness: 0.15, order: 4 });
        // Cracks (albedo + normal), oil / blood splat, a manhole stain.
        add({ position: [1.2, 0, 2.4], size: [2.5, 0.6, 2.5], albedoMap: maps.crack, normalMap: maps.crackNormal, normalScale: 1.5, roughness: 0.95, order: 2 });
        add({ position: [-3.2, 0, 2.2], size: [1.4, 0.6, 1.4], albedoMap: maps.splat, color: [0.32, 0.015, 0.01, 1], roughness: 0.2, order: 3 });
        add({ position: [-2, 0, -1.6], size: [1.8, 0.6, 1.8], albedoMap: maps.stain, roughness: 0.9, order: 1 });
        // Graffiti on the wall (projects along the box's −Y: rotated so −Y points into the wall, −Z), emissive tint for the neon paint.
        add({ position: [-2.4, 2.0, -5.5], size: [4.2, 0.8, 2.1], rotation: [Math.PI / 2, 0, 0], albedoMap: maps.graffiti, roughness: 0.35, emissive: 0.6, angleFade: [50, 70] });
        // Across the kerb edge: no stretching down its side (angle fade): a yellow kerb marking.
        kerbDecal = add({ position: [1.2, 0.15, -3.1], size: [2.4, 0.8, 1.0], albedoMap: maps.markings, uvOffset: [0.5, 0], uvScale: [0.5, 1], roughness: 0.5, order: 1 });
    } else if (decals === "random") {
        const next = random(77);
        for (let i = 0; i < count; i++) add({ position: [(next() - 0.5) * 18, 0, -2.8 + next() * 8], size: [0.6 + next(), 0.6, 0.6 + next()], rotation: [0, next() * 6.28, 0],
            albedoMap: [maps.splat, maps.stain, maps.crack, maps.puddle][i % 4], normalMap: i % 4 === 2 ? maps.crackNormal : null, roughness: next(), order: i % 3 });
    } else if (decals === "disabled") add({ size: [4, 0.6, 4], albedoMap: maps.splat, enabled: false });
    else if (decals === "outOfView") add({ position: [0, 0, 40], size: [2, 0.6, 2], albedoMap: maps.splat });
    else if (decals === "noReceiver") add({ size: [4, 0.6, 4], albedoMap: maps.splat, layerMask: 128 });
    const views = {
        street: [[0, 2.4, 7.5], [0, 0.6, -3]], kerb: [[1.6, 1.3, -0.4], [0.8, 0.1, -3.4]], puddle: [[-0.2, 1.8, 4.2], [-0.6, 0.4, 0.6]],
        wide: [[0, 2.4, 7.5], [0, 0.6, -3]],
    };
    const [position, target] = views[view] ?? views.street;
    const camera = new E.PerspectiveCamera({ position, target, fov: 55, near: 0.1, far: 80 });
    return { scene, camera, decals: list, people, apply: ({ glow = false, on = null, kerbFade = null } = {}) => {
        if (on !== null) for (const decal of list) decal.enabled = on;
        if (kerbFade && kerbDecal) kerbDecal.angleFade = kerbFade;
        for (const person of people) { person.material.emissiveColor = glow ? [0, 1, 0] : [0, 0, 0]; person.material.emissiveIntensity = glow ? 50 : 1; }
    } };
}

async function build(E, kind, extra) {
    if (kind === "street") return street(E, extra);
    return analytic(E, extra);
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };
function readCanvas(gl, width, height) {
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
}

const sessions = new Map();
let nextSession = 1;
window.open = async ({ engine = "current", kind = "street", extra = {}, width, height, options = {} }) => {
    const E = engines[engine];
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const built = await build(E, kind, extra);
    built.camera.aspect = width / height;
    const id = nextSession++;
    sessions.set(id, { E, renderer, width, height, ...built });
    return id;
};
window.step = ({ id, update = {}, read = true }) => {
    const s = sessions.get(id);
    s.apply?.(update);
    const start = performance.now();
    s.renderer.Render(s.scene, s.camera);
    const gl = s.renderer.gl;
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const ms = performance.now() - start;
    const result = { ms, stats: JSON.parse(JSON.stringify(s.renderer.stats)), error: gl.getError(), warnings: [...(s.renderer.warnings ?? [])],
        view: [...s.camera.viewMatrix], projection: [...s.camera.projectionMatrix], position: [...s.camera.position] };
    if (read) result.pixels = encode(readCanvas(gl, s.width, s.height));
    return result;
};
window.close = id => {
    const s = sessions.get(id);
    const gl = s.renderer.gl;
    s.renderer.Dispose(); s.E.WebGL3DRenderer.ReleaseContext(gl);
    sessions.delete(id);
};
window.engines = Object.keys(engines);
window.ready = true;
</script>`;

const textureFiles = TEXTURES ? (await readdir(TEXTURES)).filter(name => /\.(jpe?g|png)$/i.test(name)) : [];
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png" };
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
    for (let p = 3; p < pixels.length; p += 4) pixels[p] = 255;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** Images side by side (same height, GL bottom-up rows), with a 4-px dark gap. */
function sideBySide(images, w, h) {
    const W = images.length * w + (images.length - 1) * 4, out = new Uint8Array(W * h * 4).fill(30);
    images.forEach((image, k) => { for (let y = 0; y < h; y++) out.set(image.subarray(y * w * 4, (y + 1) * w * 4), (y * W + k * (w + 4)) * 4); });
    return { pixels: out, width: W, height: h };
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? NaN; };

// Column-major 4×4 helpers (the engine's Mat4 layout).
function multiply(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }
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
    let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
    det = 1 / det;
    return inv.map(v => v * det);
}
/** The world ray of a pixel (x, y from the bottom-left, GL order). */
function ray(inverse, x, y, width, height) {
    const ndc = [(x + 0.5) / width * 2 - 1, (y + 0.5) / height * 2 - 1];
    const point = z => { const v = [ndc[0], ndc[1], z, 1]; const o = [0, 1, 2, 3].map(r => inverse[r] * v[0] + inverse[4 + r] * v[1] + inverse[8 + r] * v[2] + inverse[12 + r] * v[3]); return o.slice(0, 3).map(c => c / o[3]); };
    const a = point(-1), b = point(1), d = b.map((v, i) => v - a[i]), l = Math.hypot(...d);
    return { origin: a, direction: d.map(v => v / l) };
}

let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };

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
    const open = o => page.evaluate(x => window.open(x), { width: WIDTH, height: HEIGHT, ...o });
    const step = (id, o = {}) => page.evaluate(x => window.step(x), { id, ...o });
    const close = id => page.evaluate(x => window.close(x), id);
    const save = async (name, pixels, width = WIDTH, height = HEIGHT) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, width, height)); } };
    const frame = async (o, frames = 1, update = {}) => {
        const id = await open(o);
        let r;
        for (let i = 0; i < frames; i++) r = await step(id, { update, read: i === frames - 1 });
        await close(id);
        return { ...r, pixels: bytes(r.pixels) };
    };

    console.log(`decal-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. no decals = identical frames${BASELINE ? ` to the engine at ${BASELINE}` : " (no --baseline: hashes only)"}`);
        const modes = [["LDR + FXAA (default)", {}], ["HDR + bloom + FXAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }],
            ["MSAA", { aa: "msaa" }], ["LDR + ao", { ao: true }], ["HDR + TAA", { hdr: true, outputTransform: "aces-fit-srgb", aa: "taa" }],
            ["HDR + SSR + volumetric + ao + bloom", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, ssr: true, ao: true, volumetric: { density: 0.02 } }]];
        const cases = [...modes.map(([name, options]) => [`street ${name}`, "none", options]),
            ...["disabled", "outOfView", "noReceiver"].map(decals => [`street, a decal ${decals}, HDR + SSR + ao`, decals, modes[5][1]])];
        for (const [name, decals, options] of cases) {
            const hashes = [];
            for (const engine of BASELINE ? ["current", "baseline"] : ["current"]) {
                const r = await frame({ engine, kind: "street", extra: { decals: engine === "baseline" ? "none" : decals }, options }, 3);
                hashes.push(sha(r.pixels));
            }
            if (BASELINE) gate(`${name}: = baseline engine`, hashes[0] === hashes[1], `sha256 ${hashes[0].slice(0, 16)} vs ${hashes[1].slice(0, 16)}`);
            else console.log(`    ${name}: sha256 ${hashes[0].slice(0, 16)}`);
        }
    }

    if (SECTIONS.has(2)) {
        console.log("2. projection against the analytic surface (UV-coded decal, 256² map)");
        const size = [2, 2, 2];
        const surfaces = {
            plane: { hit: (o, d) => { const t = -o[1] / d[1]; return t > 0 ? o.map((v, i) => v + d[i] * t) : null; } },
            slope: { hit: (o, d) => { const n = [0, Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)]; const t = -(n[0] * o[0] + n[1] * o[1] + n[2] * o[2]) / (n[0] * d[0] + n[1] * d[1] + n[2] * d[2]); return t > 0 ? o.map((v, i) => v + d[i] * t) : null; } },
            curve: { hit: (o, d) => {
                // Cylinder axis X, centre (y, z) = (−1.5, 0), radius 1.5: the upper half.
                const r = 1.5, oy = o[1] + r, oz = o[2], a = d[1] * d[1] + d[2] * d[2], b = 2 * (oy * d[1] + oz * d[2]), c = oy * oy + oz * oz - r * r;
                const disc = b * b - 4 * a * c; if (disc < 0) return null;
                const t = (-b - Math.sqrt(disc)) / (2 * a); if (t <= 0) return null;
                const p = o.map((v, i) => v + d[i] * t); return p[1] + r >= 0 ? p : null;
            } },
        };
        const rows = [];
        for (const [surface, { hit }] of Object.entries(surfaces)) {
            const r = await frame({ kind: "analytic", extra: { surface, decalSize: size, angleFade: [80, 89] }, options: { aa: "none" } }, 1);
            const inverse = invert(multiply(r.projection, r.view));
            const errors = [];
            let both = 0, either = 0, black = 0, outside = 0;
            for (let y = 1; y < HEIGHT - 1; y++) for (let x = 1; x < WIDTH - 1; x++) {
                const { origin, direction } = ray(inverse, x, y, WIDTH, HEIGHT);
                const p = hit(origin, direction);
                // The analytic footprint: inside the box's X / Z (the Y extent holds the surfaces), not within a pixel of its edge.
                const lx = p ? p[0] / size[0] : 9, ly = p ? p[1] / size[1] : 9, lz = p ? p[2] / size[2] : 9;
                const inside = p && Math.abs(lx) < 0.5 && Math.abs(ly) < 0.5 && Math.abs(lz) < 0.5;
                const k = (y * WIDTH + x) * 4, R = r.pixels[k], G = r.pixels[k + 1], B = r.pixels[k + 2];
                const covered = B > 24;
                if (inside || covered) either++;
                if (inside && covered) both++;
                if (!inside && !covered && R + G + B === 0) black++;
                if (!inside && covered) outside++;
                if (inside && covered && B > 80) {
                    const u = lx + 0.5, v = 0.5 - lz;
                    const du = (R / B) - u, dv = (G / B) - v;
                    // Skip the texture's wrap seam (u or v within a texel of 0 / 1: bilinear filtering blends the edges).
                    if (u > 2 / 256 && u < 1 - 2 / 256 && v > 2 / 256 && v < 1 - 2 / 256) errors.push(Math.hypot(du, dv) * 256);
                }
            }
            const iou = both / Math.max(1, either);
            const mean = errors.reduce((a, b) => a + b, 0) / Math.max(1, errors.length), p95 = percentile(errors, 0.95);
            rows.push({ surface, pixels: errors.length, mean, p95, iou, outside });
            gate(`${surface}`, p95 <= 2 && iou >= 0.98, `|ΔUV| mean ${mean.toFixed(2)} / p95 ${p95.toFixed(2)} texels over ${errors.length} px; footprint IoU ${iou.toFixed(4)} (${outside} px outside)`);
            if (r.error) gate(`${surface} GL error`, false, String(r.error));
            await save(`projection-${surface}`, r.pixels);
        }
    }

    if (SECTIONS.has(3)) {
        console.log("3. layer mask: a character (decalLayers 0) and a prop (layer 2) in a puddle decal (layerMask 1)");
        for (const [name, options] of [["LDR + FXAA", {}], ["HDR + TAA", { hdr: true, outputTransform: "aces-fit-srgb", aa: "taa" }]]) {
            const frames = options.aa === "taa" ? 12 : 1;
            const off = await frame({ kind: "street", extra: { view: "puddle" }, options }, frames, { on: false });
            const on = await frame({ kind: "street", extra: { view: "puddle" }, options }, frames, { on: true });
            const glow = await frame({ kind: "street", extra: { view: "puddle" }, options: { aa: "none" } }, 1, { on: false, glow: true });
            const plain = await frame({ kind: "street", extra: { view: "puddle" }, options: { aa: "none" } }, 1, { on: false, glow: false });
            let mask = 0, bleed = 0, changed = 0;
            for (let p = 0; p < WIDTH * HEIGHT; p++) {
                const k = p * 4;
                // A prop pixel: much greener with the props emissive (eroded: TAA / FXAA smear the silhouette by a pixel).
                const prop = glow.pixels[k + 1] - plain.pixels[k + 1] > 60;
                const diff = Math.abs(on.pixels[k] - off.pixels[k]) + Math.abs(on.pixels[k + 1] - off.pixels[k + 1]) + Math.abs(on.pixels[k + 2] - off.pixels[k + 2]);
                if (diff > 6) changed++;
                if (!prop) continue;
                const x = p % WIDTH, y = (p / WIDTH) | 0;
                let interior = x > 1 && y > 1 && x < WIDTH - 2 && y < HEIGHT - 2;
                for (let j = -2; j <= 2 && interior; j++) for (let i = -2; i <= 2 && interior; i++) { const q = ((y + j) * WIDTH + x + i) * 4; interior = glow.pixels[q + 1] - plain.pixels[q + 1] > 60; }
                if (!interior) continue;
                mask++;
                if (diff > 6) bleed++;
            }
            gate(`${name}: decal pixels on the character / prop`, mask > 1000 && bleed === 0, `${bleed} of ${mask} prop pixels changed (the decal changed ${changed} px of the frame)`);
            if (options.aa !== "taa") await save("layers", on.pixels);
        }
    }

    if (SECTIONS.has(4)) {
        console.log("4. angle fade: strips tilted 0..85° under one decal, angleFade [40, 60]");
        const strips = [0, 20, 35, 45, 50, 55, 60, 70, 85];
        const fade = await frame({ kind: "analytic", extra: { surface: "strips", strips, decalSize: [9, 3, 1.4], angleFade: [40, 60] }, options: { aa: "none" } });
        const full = await frame({ kind: "analytic", extra: { surface: "strips", strips, decalSize: [9, 3, 1.4], angleFade: [89.5, 90] }, options: { aa: "none" } });
        const inverse = invert(multiply(full.projection, full.view));
        const coverage = strips.map(() => ({ sum: 0, n: 0 }));
        for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
            const k = (y * WIDTH + x) * 4;
            if (full.pixels[k + 2] < 60) continue;
            // Which strip: the ray's X where it crosses the strips' row (centres at y = 0, z = 0, near enough).
            const { origin, direction } = ray(inverse, x, y, WIDTH, HEIGHT);
            const t = -origin[2] / direction[2], px = origin[0] + direction[0] * t;
            const i = Math.round(px / 0.9 + (strips.length - 1) / 2), centre = (i - (strips.length - 1) / 2) * 0.9;
            if (i < 0 || i >= strips.length || Math.abs(px - centre) > 0.3) continue;
            coverage[i].sum += fade.pixels[k + 2] / full.pixels[k + 2]; coverage[i].n++;
        }
        const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
        let worst = 0, beyond = 0;
        for (const [i, degrees] of strips.entries()) {
            const measured = coverage[i].n ? coverage[i].sum / coverage[i].n : NaN;
            const expected = smoothstep(Math.cos(60 * Math.PI / 180), Math.cos(40 * Math.PI / 180), Math.cos(degrees * Math.PI / 180));
            worst = Math.max(worst, Math.abs(measured - expected));
            if (degrees >= 60) beyond = Math.max(beyond, measured);
            console.log(`    ${String(degrees).padStart(2)}°: coverage ${measured.toFixed(3)} (CPU twin ${expected.toFixed(3)}, ${coverage[i].n} px, texel stretch ${(1 / Math.cos(degrees * Math.PI / 180)).toFixed(2)}×)`);
        }
        gate("coverage = CPU twin", worst <= 0.03, `max |Δ| ${worst.toFixed(3)}`);
        gate("no coverage at ≥ 60° (stretch ≤ 2×)", beyond <= 0.01, `max coverage at ≥ 60°: ${beyond.toFixed(3)}`);
        await save("angle-fade-strips", sideBySide([full.pixels, fade.pixels], WIDTH, HEIGHT).pixels, WIDTH * 2 + 4, HEIGHT);
    }

    if (SECTIONS.has(5)) {
        console.log("5. TAA / HDR / MSAA / SSR / layered terrain: decals present, stable, no GL error");
        const configs = [["LDR + MSAA", { aa: "msaa" }, 1], ["HDR + bloom + TAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "taa" }, 16],
            ["HDR + SSR + ao + volumetric + TAA", { hdr: true, outputTransform: "aces-fit-srgb", ssr: true, ao: true, volumetric: { density: 0.02 }, aa: "taa" }, 16]];
        for (const [name, options, frames] of configs) {
            const id = await open({ kind: "street", options });
            const results = [];
            for (let i = 0; i < frames + 1; i++) results.push(await step(id, { update: { on: true }, read: i >= frames - 1 }));
            await close(id);
            const off = await frame({ kind: "street", options }, frames, { on: false });
            const last = bytes(results[frames].pixels), before = bytes(results[frames - 1].pixels);
            let decalPixels = 0, sum = 0, flicker = 0;
            for (let p = 0; p < WIDTH * HEIGHT; p++) {
                const k = p * 4, d = Math.abs(last[k] - off.pixels[k]) + Math.abs(last[k + 1] - off.pixels[k + 1]) + Math.abs(last[k + 2] - off.pixels[k + 2]);
                if (d > 12) { decalPixels++; sum += d / 3 / 255; flicker += (Math.abs(last[k] - before[k]) + Math.abs(last[k + 1] - before[k + 1]) + Math.abs(last[k + 2] - before[k + 2])) / 3 / 255; }
            }
            const errorsGl = results.map(r => r.error).filter(Boolean);
            gate(name, decalPixels > WIDTH * HEIGHT * 0.03 && errorsGl.length === 0 && flicker / Math.max(1, decalPixels) < 0.01,
                `${decalPixels} px changed by the decals (mean ${(sum / Math.max(1, decalPixels)).toFixed(3)}), last-frame change over them ${(flicker / Math.max(1, decalPixels)).toFixed(4)}, GL errors ${errorsGl.length}; stats ${JSON.stringify(results[frames].stats.decals)}`);
        }
        const terrain = await frame({ kind: "street", extra: { terrain: true }, options: { ao: true } }, 2);
        gate("layered terrain + IBL + ao + CSM: draws with decals (or without them, warned)", terrain.error === 0, `GL error ${terrain.error}, receivers ${terrain.stats.decals?.receivers}, warnings ${JSON.stringify(terrain.warnings).slice(0, 200)}`);
    }

    if (SECTIONS.has(6)) {
        console.log("6. cost (SwiftShader, relative only): median of 5 frames, street HDR + FXAA");
        const options = { hdr: true, outputTransform: "aces-fit-srgb" };
        const base = [];
        for (const [name, extra] of [["0 decals", { decals: "none" }], ["1 decal", { decals: "random", count: 1 }], ["50 decals", { decals: "random", count: 50 }], ["200 decals", { decals: "random", count: 200 }]]) {
            const id = await open({ kind: "street", extra: { ...extra, character: false }, options });
            const ms = [], pass = [];
            for (let i = 0; i < 7; i++) { const r = await step(id, { read: false }); if (i >= 2) { ms.push(r.ms); pass.push(r.stats.decals?.ms ?? 0); } }
            const last = await step(id, { read: false });
            await close(id);
            const m = median(ms);
            if (!base.length) base.push(m);
            console.log(`    ${name.padEnd(10)}: ${m.toFixed(1)} ms (${(m / base[0]).toFixed(2)}×), decal pass CPU ${median(pass).toFixed(2)} ms, ${JSON.stringify(last.stats.decals ?? {})}`);
        }
    }

    if (SECTIONS.has(7) && OUT) {
        console.log(`7. screenshots (${SCALE}× ${WIDTH}×${HEIGHT}) to ${OUT}`);
        const W = WIDTH * SCALE, H = HEIGHT * SCALE;
        const options = { hdr: true, outputTransform: "aces-fit-srgb", bloom: { intensity: 0.4 }, ssr: true, ao: true, aa: "taa" };
        const shots = [["street", "street"], ["kerb", "kerb"], ["puddle", "puddle"]];
        for (const [name, view] of shots) {
            const before = await frame({ kind: "street", extra: { view }, options, width: W, height: H }, 10, { on: false });
            const after = await frame({ kind: "street", extra: { view }, options, width: W, height: H }, 10, { on: true });
            await save(`${name}-before`, before.pixels, W, H);
            await save(`${name}-after`, after.pixels, W, H);
        }
        // The kerb marking without the angle fade: stretched down the kerb's side.
        const stretched = await frame({ kind: "street", extra: { view: "kerb" }, options, width: W, height: H }, 10, { on: true, kerbFade: [89.5, 90] });
        await save("kerb-no-angle-fade", stretched.pixels, W, H);
    }
    if (errors.length) gate("page errors", false, errors.slice(0, 5).join(" | "));
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "decal-check: FAILED" : "decal-check: all gates passed");
process.exit(failed ? 1 : 0);
