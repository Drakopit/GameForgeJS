// Real-browser checks of AAA-08: motion blur, depth of field, lens flare (and lens dirt).
//
//   node scripts/aaa08-check.mjs [--size 1280x720] [--baseline <engine dir>] [--out dir] [--sections 1,2,3,4,5,6]
//                                                                                    (npm run check:aaa08)
//
// 1. Off = identical: with `--baseline` (a checkout of the engine before AAA-08, e.g. `git archive
//    origin/master src`), a night street (spot / point lights, decals, a water plane) in LDR + FXAA,
//    HDR + bloom + FXAA, MSAA, HDR + TAA, HDR + SSR + volumetric + AO + local shadows + decals, and
//    a water lake (HDR + TAA): frames byte-identical (SHA-256) with the effects left out, set to
//    false / null, `{ enabled: false }`, a camera override `{ enabled: false }`, and lights with
//    `flare: 0`.
// 2. Motion blur against the analytic motion: a bright quad crossing a dark wall (24, 12) px a frame
//    (shutter 360°: the blur half-length is half the motion) without and with TAA: the smear's
//    direction (principal axis of the change) and its length along it; a camera turning about its
//    vertical axis over vertical stripes (the motion at the centre: f · tan θ): the edge ramp
//    width; no blur at all on a still scene with a still camera (hash of the frame = without
//    motion blur), also with TAA.
// 3. Depth of field: the CoC against the thin-lens formula (an edge on a fronto-parallel plane at
//    several distances, the ramp width of a disc kernel), foreground bleed (a blurred box in front
//    of a focused wall spreads past its silhouette by about its CoC) and no halo (a focused box in
//    front of a blurred wall: the wall around the box against the same frame without the box; the
//    box against the frame without DOF).
// 4. Lens flare: ghost positions against FlareGhostPositions (a bright emissive point, the change
//    over the frame without flare), sprite positions against FlareSpritePositions, and their
//    occlusion (a wall in front of the light hides them).
// 5. Cost (SwiftShader: relative only): median frame time of the street (HDR + bloom + FXAA, camera
//    moving) without and with each effect.
// 6. Screenshots (--out, drawn at twice the size: device scale 2): DOF portrait, motion blur on a
//    racing car (camera tracking it), lens flare at sunset.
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
import { DofCircleOfConfusion, FlareGhostPositions, FlareSpritePositions } from "../src/3d/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const [WIDTH, HEIGHT] = option("size", "1280x720").split("x").map(Number);
const BASELINE = option("baseline", null) ? resolve(option("baseline")) : null;
const OUT = option("out", null);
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
    console.log("aaa08-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as AAA08 from "/src/3d/index.js";
const engines = { current: AAA08 };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");

const T = (E, position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
function random(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const canvasOf = (width, height, paint) => { const c = document.createElement("canvas"); c.width = width; c.height = height; paint(c.getContext("2d")); return c; };
const pixelsOf = (size, f, h = size) => canvasOf(size, h, g => {
    const image = g.createImageData(size, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < size; x++) {
        const [r, gg, b, a] = f(x, y);
        const k = (y * size + x) * 4;
        image.data[k] = r; image.data[k + 1] = gg; image.data[k + 2] = b; image.data[k + 3] = a ?? 255;
    }
    g.putImageData(image, 0, 0);
});
function noise(size, cells, seed) {
    const next = random(seed), grid = Array.from({ length: cells * cells }, next);
    const at = (x, y) => grid[((y % cells + cells) % cells) * cells + ((x % cells + cells) % cells)];
    return (x, y) => {
        const u = x / size * cells, v = y / size * cells, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
        const s = fu * fu * (3 - 2 * fu), t = fv * fv * (3 - 2 * fv);
        return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
    };
}
const emissive = (E, color, intensity) => new E.StandardMaterial({ emissiveColor: color, emissiveIntensity: intensity, albedoColor: [0, 0, 0, 1] });

/** A night street: road, wall, lamp posts (spots), neon (points), crates, a car-like block, bollards; decals and a water plane on request. */
function street(E, { lamps = 4, cast = true, decals = false, water = false, flare = 0 } = {}) {
    const scene = new E.Scene3D();
    scene.sky = new E.Sky({ type: "gradient", params: { zenith: [0.01, 0.012, 0.03], horizon: [0.06, 0.04, 0.09] } });
    scene.Add(new E.EnvironmentLight({ source: "sky", size: 32, levels: 5, intensity: 0.6 }));
    scene.Add(new E.DirectionalLight({ direction: [-0.3, -0.8, -0.5], intensity: 0.12, color: [0.5, 0.6, 1], castShadow: true, shadowDistance: 24 }));
    scene.Add(new E.AmbientLight({ intensity: 0.04, color: [0.5, 0.55, 1] }));
    const n = noise(256, 32, 2);
    const asphalt = new E.Texture(pixelsOf(256, (x, y) => { const v = 60 + n(x, y) * 50; return [v, v, v * 1.03, 255]; }), { colorSpace: "srgb", anisotropy: 8 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(60, 30, { subdivisions: 4 }), material: new E.StandardMaterial({ brdf: "ggx", albedoMap: asphalt, uvScale: [8, 8], roughness: 0.55, albedoColor: [0.7, 0.7, 0.72, 1] }) }));
    const concrete = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.45, 0.44, 0.42, 1], roughness: 0.85 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: concrete, transform: T(E, [0, 0.08, -5], [60, 0.16, 4]) }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.4, 0.24, 0.2, 1], roughness: 0.9 }), transform: T(E, [0, 4, -7.25], [60, 8, 0.5]) }));
    const metal = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.12, 0.12, 0.13, 1], roughness: 0.4, metallic: 0.8 });
    const glow = emissive(E, [1, 0.85, 0.6], 6);
    for (let i = 0; i < lamps; i++) {
        const x = (i - (lamps - 1) / 2) * 7;
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: metal, transform: T(E, [x, 2.6, -3.6], [0.16, 5.2, 0.16]) }));
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: glow, transform: T(E, [x, 5.05, -2.3], [0.5, 0.08, 0.3]), castShadow: false }));
        scene.Add(new E.SpotLight({ position: [x, 4.9, -2.3], direction: [0, -1, 0.12], color: [1, 0.78, 0.5], intensity: 4, range: 11, innerAngle: 0.55, outerAngle: 0.95, castShadow: cast, shadowMapSize: 512, flare }));
    }
    for (const [x, y, color] of [[-5, 3.2, [1, 0.1, 0.7]], [6, 2.8, [0.1, 0.8, 1]]]) {
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: emissive(E, color, 8), transform: T(E, [x, y, -6.9], [2.6, 0.12, 0.08]), castShadow: false }));
        scene.Add(new E.PointLight({ position: [x, y, -6.5], color, intensity: 3, range: 8, castShadow: cast, shadowMapSize: 256, flare }));
    }
    const wood = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.5, 0.36, 0.2, 1], roughness: 0.8 });
    const props = [];
    for (const [x, z, s, r] of [[-4.2, -4.2, 0.8, 0.3], [-3.4, -4.4, 0.6, 0.9], [5.4, -5.6, 1.0, 0.1]]) props.push(scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wood, transform: T(E, [x, s / 2 + 0.16, z], [s, s, s], [0, r, 0]) })));
    const paint = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.5, 0.05, 0.05, 1], roughness: 0.3, metallic: 0.6 });
    props.push(scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: paint, transform: T(E, [2.4, 0.65, -0.4], [4, 1.0, 1.8]) })));
    const bollards = new E.InstancedMesh({ geometry: E.PrimitiveMesh.Cube(1), material: metal, capacity: 16 });
    for (let i = 0; i < 12; i++) bollards.Add(T(E, [-19 + i * 3.5, 0.55, -2.9], [0.14, 0.8, 0.14]).GetMatrix());
    scene.Add(bollards);
    if (decals) {
        const blob = new E.Texture(pixelsOf(128, (x, y) => { const r = Math.hypot(x - 64, y - 64) / 64; return [255, 255, 255, Math.max(0, Math.min(1, (0.9 - r) * 4)) * 255]; }), { colorSpace: "srgb" });
        for (let i = 0; i < 4; i++) scene.Add(new E.Decal3D({ position: [-6 + i * 4, 0, -1.2 + (i % 2)], size: [2.2, 0.6, 1.6], albedoMap: blob, color: [0.04, 0.045, 0.05, 1], albedoBlend: 0.5, flatten: 1, roughness: 0.05, order: 1 }));
    }
    if (water) {
        const lake = new E.Water3D({ size: [30, 8], subdivision: 16, absorption: 0.9, refraction: 0.2, transform: T(E, [0, 0.05, 3]) });
        lake.material.time = 1.5; // a fixed clock: frames comparable across runs
        scene.Add(lake.mesh);
    }
    const camera = new E.PerspectiveCamera({ position: [0, 2.2, 9], target: [0, 1.4, -4], fov: 55, near: 0.1, far: 120 });
    let t = 0;
    return { scene, camera, props, apply: ({ walk = 0 } = {}) => {
        if (walk) { t += walk; camera.position = [Math.sin(t) * 2, 2.2, 9 - t]; camera.LookAt([Math.sin(t) * 1.5, 1.4, -4]); }
    } };
}

/** A dark wall and a bright quad that moves by (dx, dy) world units a frame (section 2). */
function movingQuad(E, { step = [0, 0], size = 0.2 } = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 1 }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(40, 40), material: new E.StandardMaterial({ albedoColor: [0, 0, 0, 1], roughness: 1 }), transform: T(E, [0, 0, -10], [1, 1, 1], [Math.PI / 2, 0, 0]) }));
    const quad = scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: emissive(E, [1, 1, 1], 1), transform: T(E, [0, 0, 0], [size, size, 0.05]) }));
    const camera = new E.OrthographicCamera({ viewHeight: 12, position: [0, 0, 20], target: [0, 0, 0], near: 1, far: 60 });
    let frame = 0;
    return { scene, camera, apply: ({ move = true } = {}) => {
        if (!move) return;
        frame++;
        quad.transform.position = [-3 + step[0] * frame, -1 + step[1] * frame, 0];
        quad.transform.MarkDirty?.();
    } };
}

/** Vertical black / white stripes on a far wall, a perspective camera turning by "yaw" rad a frame (section 2). */
function stripes(E, { yaw = 0 } = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 1 }));
    // 4096 texels over 80 m: the still edge is about a pixel wide (no bilinear ramp of its own).
    const map = new E.Texture(pixelsOf(4096, x => (Math.floor(x / 256) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]), 4), { colorSpace: "linear" });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(80, 30), material: new E.UnlitMaterial({ albedoMap: map }), transform: T(E, [0, 0, -20], [1, 1, 1], [Math.PI / 2, 0, 0]) }));
    const camera = new E.PerspectiveCamera({ position: [0, 0, 0], target: [0, 0, -1], fov: 50, near: 0.1, far: 100 });
    let angle = 0;
    return { scene, camera, apply: ({ turn = true } = {}) => {
        if (!turn) return;
        angle += yaw;
        camera.LookAt([Math.sin(angle), 0, -Math.cos(angle)]);
    } };
}

/** Section 3: a fronto-parallel plane at distance z, black left half, white right half. */
function edgePlane(E, { z = 4 } = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 1 }));
    // 4096 texels across: the edge in focus is about a pixel wide (no bilinear ramp of its own).
    const map = new E.Texture(pixelsOf(4096, x => (x >= 2048 ? [255, 255, 255, 255] : [0, 0, 0, 255]), 4), { colorSpace: "linear" });
    const size = z * 3;
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(size, size), material: new E.UnlitMaterial({ albedoMap: map }), transform: T(E, [0, 0, -z], [1, 1, 1], [Math.PI / 2, 0, 0]) }));
    const camera = new E.PerspectiveCamera({ position: [0, 0, 0], target: [0, 0, -1], fov: 40, near: 0.05, far: 200 });
    return { scene, camera };
}

/** Section 3: a textured wall at "wall" m and a box at "box" m (or none). */
function boxWall(E, { wall = 8, box = 2, showBox = true } = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 1 }));
    const n = noise(256, 16, 3);
    const map = new E.Texture(pixelsOf(256, (x, y) => { const v = (Math.floor(x / 32) + Math.floor(y / 32)) % 2 ? 200 : 40; const k = 0.7 + 0.3 * n(x, y); return [v * k, v * 0.8 * k, v * 0.5 * k, 255]; }), { colorSpace: "srgb" });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(wall * 3, wall * 3), material: new E.UnlitMaterial({ albedoMap: map }), transform: T(E, [0, 0, -wall], [1, 1, 1], [Math.PI / 2, 0, 0]) }));
    if (showBox) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.UnlitMaterial({ color: [0.2, 0.6, 1, 1] }), transform: T(E, [0, 0, -box], [box * 0.3, box * 0.3, 0.05]) }));
    const camera = new E.PerspectiveCamera({ position: [0, 0, 0], target: [0, 0, -1], fov: 40, near: 0.05, far: 200 });
    return { scene, camera };
}

/** Section 4: a bright emissive point (or a sun) over a dark ground, an optional wall in front of it. */
function flarePoint(E, { at = [-3, 2, -10], sun = false, wall = false, flare = 1 } = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 0.2 }));
    if (sun) {
        const d = at.map(v => -v), l = Math.hypot(...d);
        scene.Add(new E.DirectionalLight({ direction: d.map(v => v / l), intensity: 0.5, flare }));
    } else {
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.08), material: emissive(E, [1, 0.9, 0.7], 400), transform: T(E, at), castShadow: false }));
        scene.Add(new E.PointLight({ position: at, intensity: 1, range: 4, flare }));
    }
    if (wall) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ albedoColor: [0.1, 0.1, 0.1, 1] }), transform: T(E, [at[0] * 0.5, at[1] * 0.5, at[2] * 0.5], [3, 3, 0.1]) }));
    const camera = new E.PerspectiveCamera({ position: [0, 0, 0], target: [0, 0, -1], fov: 50, near: 0.1, far: 500 });
    return { scene, camera };
}

/** Section 6: a "portrait": a figure of primitives in focus, lights far behind (bokeh). */
function portrait(E) {
    const scene = new E.Scene3D();
    scene.sky = new E.Sky({ type: "gradient", params: { zenith: [0.02, 0.025, 0.05], horizon: [0.12, 0.08, 0.1] } });
    scene.Add(new E.EnvironmentLight({ source: "sky", size: 32, levels: 5, intensity: 0.7 }));
    scene.Add(new E.DirectionalLight({ direction: [0.5, -0.4, -0.8], intensity: 2.2, color: [1, 0.9, 0.8], castShadow: true, shadowDistance: 8 }));
    scene.Add(new E.AmbientLight({ intensity: 0.1 }));
    const skin = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.8, 0.6, 0.5, 1], roughness: 0.55 });
    const cloth = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.15, 0.25, 0.5, 1], roughness: 0.8 });
    const hair = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.12, 0.07, 0.04, 1], roughness: 0.45 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.16, { widthSegments: 48, heightSegments: 32 }), material: skin, transform: T(E, [0, 1.62, 0], [1, 1.18, 1]) }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.165, { widthSegments: 48, heightSegments: 32 }), material: hair, transform: T(E, [0, 1.7, -0.03], [1.05, 1, 1.05]) }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cylinder ? E.PrimitiveMesh.Cylinder(0.06, 0.06, 0.18) : E.PrimitiveMesh.Cube(0.12), material: skin, transform: T(E, [0, 1.42, 0]) }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.3, { widthSegments: 48, heightSegments: 24 }), material: cloth, transform: T(E, [0, 1.12, 0], [1.4, 1, 0.8]) }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(60, 60), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.2, 0.2, 0.22, 1], roughness: 0.4 }) }));
    const next = random(11);
    const colors = [[1, 0.7, 0.3], [1, 0.4, 0.5], [0.4, 0.7, 1], [1, 0.9, 0.6]];
    for (let i = 0; i < 40; i++) {
        const x = (next() - 0.5) * 30, y = 0.6 + next() * 5, z = -10 - next() * 20;
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.07), material: emissive(E, colors[i % 4], 60), transform: T(E, [x, y, z]), castShadow: false }));
    }
    for (let i = 0; i < 6; i++) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.3, 0.3, 0.32, 1], roughness: 0.7 }), transform: T(E, [-8 + i * 3.4, 1.5, -7 - i], [0.4, 3, 0.4]) }));
    const camera = new E.PerspectiveCamera({ position: [0.35, 1.6, 1.4], target: [0, 1.55, 0], fov: 22, near: 0.05, far: 200 });
    return { scene, camera };
}

/** Section 6: a race car (box body, cabin, spinning wheels) on a road with kerbs and trees, the camera tracking it. */
function race(E) {
    const scene = new E.Scene3D();
    scene.sky = new E.Sky({ type: "gradient", params: { zenith: [0.25, 0.45, 0.85], horizon: [0.75, 0.8, 0.9] } });
    scene.Add(new E.EnvironmentLight({ source: "sky", size: 32, levels: 5, intensity: 0.8 }));
    scene.Add(new E.DirectionalLight({ direction: [-0.4, -0.8, -0.3], intensity: 2.4, color: [1, 0.95, 0.85], castShadow: true, shadowDistance: 30 }));
    scene.Add(new E.AmbientLight({ intensity: 0.15 }));
    const n = noise(256, 32, 4);
    const asphalt = new E.Texture(pixelsOf(256, (x, y) => { const v = 70 + n(x, y) * 40 + (Math.abs(y - 128) < 3 && x % 64 < 32 ? 120 : 0); return [v, v, v, 255]; }), { colorSpace: "srgb", anisotropy: 8 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(400, 12), material: new E.StandardMaterial({ brdf: "ggx", albedoMap: asphalt, uvScale: [40, 1.2], roughness: 0.7 }) }));
    const grass = new E.Texture(pixelsOf(128, (x, y) => { const v = n(x * 2, y * 2); return [60 + v * 40, 110 + v * 50, 40, 255]; }), { colorSpace: "srgb" });
    for (const z of [-56, 56]) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(400, 100), material: new E.StandardMaterial({ brdf: "ggx", albedoMap: grass, uvScale: [80, 20], roughness: 1 }), transform: T(E, [0, -0.01, z]) }));
    const red = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.8, 0.1, 0.1, 1], roughness: 0.6 }), white = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.9, 0.9, 0.9, 1], roughness: 0.6 });
    for (let i = 0; i < 100; i++) for (const z of [-6.3, 6.3]) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: i % 2 ? red : white, transform: T(E, [-200 + i * 4, 0.05, z], [4, 0.1, 0.6]) }));
    const trunk = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.3, 0.2, 0.1, 1], roughness: 0.9 }), leaves = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.15, 0.4, 0.12, 1], roughness: 0.9 });
    const next = random(5);
    for (let i = 0; i < 60; i++) {
        const x = -200 + next() * 400, z = (next() < 0.5 ? -1 : 1) * (10 + next() * 20);
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: trunk, transform: T(E, [x, 1.5, z], [0.4, 3, 0.4]) }));
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(1.8), material: leaves, transform: T(E, [x, 4, z]) }));
    }
    const body = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.9, 0.35, 0.05, 1], roughness: 0.25, metallic: 0.3 });
    const glass = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.05, 0.06, 0.08, 1], roughness: 0.1, metallic: 0.2 });
    const tyre = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.05, 0.05, 0.05, 1], roughness: 0.8 });
    const rim = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.8, 0.8, 0.82, 1], roughness: 0.3, metallic: 1 });
    const car = new E.Transform3D({ position: [0, 0, 1.5] });
    const parts = [];
    const add = (geometry, material, position, scale, rotation = [0, 0, 0]) => { const mesh = scene.Add(new E.Mesh({ geometry, material, transform: T(E, position, scale, rotation) })); parts.push({ mesh, position, scale, rotation }); return mesh; };
    add(E.PrimitiveMesh.Cube(1), body, [0, 0.55, 0], [4.2, 0.5, 1.8]);
    add(E.PrimitiveMesh.Cube(1), glass, [-0.3, 1.0, 0], [1.8, 0.45, 1.5]);
    add(E.PrimitiveMesh.Cube(1), body, [2.0, 1.05, 0], [0.3, 0.06, 1.9]);
    const wheels = [];
    for (const [x, z] of [[-1.35, 1.0], [1.35, 1.0], [-1.35, -1.0], [1.35, -1.0]]) {
        wheels.push(add(E.PrimitiveMesh.Cube(1), tyre, [x, 0.36, z], [0.72, 0.72, 0.34]));
        wheels.push(add(E.PrimitiveMesh.Cube(1), rim, [x, 0.36, z * 1.18], [0.5, 0.12, 0.04]));
    }
    const camera = new E.PerspectiveCamera({ position: [-6, 1.6, 7], target: [0, 0.6, 1.5], fov: 45, near: 0.1, far: 500 });
    let x = 0, spin = 0;
    return { scene, camera, apply: ({ speed = 0 } = {}) => {
        x += speed; spin -= speed / 0.36;
        for (const part of parts) {
            const p = [part.position[0] + x, part.position[1], part.position[2] + 1.5];
            part.mesh.transform.position = p;
            if (wheels.includes(part.mesh)) part.mesh.transform.SetRotation(0, 0, spin);
            part.mesh.transform.MarkDirty?.();
        }
        camera.position = [x - 6, 1.6, 7]; camera.LookAt([x, 0.6, 1.5]);
    } };
}

/** Section 6: a sunset: low sun (sprites), a sea of boxes, silhouettes. */
function sunset(E) {
    const scene = new E.Scene3D();
    scene.sky = new E.Sky({ type: "gradient", params: { zenith: [0.08, 0.1, 0.25], horizon: [1.2, 0.5, 0.2] } });
    const sunDir = [-0.55, -0.12, 0.82];
    const l = Math.hypot(...sunDir);
    scene.Add(new E.DirectionalLight({ direction: sunDir.map(v => v / l), intensity: 2.5, color: [1, 0.6, 0.35], castShadow: true, shadowDistance: 40, flare: 1.2 }));
    scene.Add(new E.EnvironmentLight({ source: "sky", size: 32, levels: 5, intensity: 0.8 }));
    scene.Add(new E.AmbientLight({ intensity: 0.05 }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(400, 400), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.1, 0.08, 0.07, 1], roughness: 0.85 }) }));
    // The sun disc (emissive, far away along the light).
    const sunPos = sunDir.map(v => -v / l * 150);
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(4), material: emissive(E, [1, 0.75, 0.45], 40), transform: T(E, sunPos), castShadow: false }));
    const dark = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.05, 0.04, 0.04, 1], roughness: 0.8 });
    const next = random(8);
    for (let i = 0; i < 40; i++) {
        const x = (next() - 0.5) * 120, z = 20 + next() * 60, h = 2 + next() * 14;
        if (Math.abs(x - sunPos[0] * 0.4) < 6) continue;
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: dark, transform: T(E, [x, h / 2, -z], [2 + next() * 4, h, 2 + next() * 4]) }));
    }
    const camera = new E.PerspectiveCamera({ position: [0, 1.7, 0], target: [sunPos[0] * 0.6, sunPos[1] * 0.4 + 1.7, sunPos[2]], fov: 60, near: 0.1, far: 600 });
    return { scene, camera };
}

async function build(E, kind, extra) {
    switch (kind) {
        case "quad": return movingQuad(E, extra);
        case "stripes": return stripes(E, extra);
        case "edge": return edgePlane(E, extra);
        case "boxWall": return boxWall(E, extra);
        case "flare": return flarePoint(E, extra);
        case "portrait": return portrait(E, extra);
        case "race": return race(E, extra);
        case "sunset": return sunset(E, extra);
        default: return street(E, extra);
    }
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };
const sessions = new Map();
let nextSession = 1;
window.open = async ({ engine = "current", kind = "street", extra = {}, width, height, options = {}, camera = {} }) => {
    const E = engines[engine];
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const built = await build(E, kind, extra);
    built.camera.aspect = width / height;
    Object.assign(built.camera, camera);
    const id = nextSession++;
    sessions.set(id, { E, renderer, width, height, ...built });
    return id;
};
window.step = ({ id, update = {}, read = true, settings = null }) => {
    const s = sessions.get(id);
    s.apply?.(update);
    if (settings) for (const [key, value] of Object.entries(settings)) s.renderer[key] = value;
    const start = performance.now();
    s.renderer.Render(s.scene, s.camera);
    const gl = s.renderer.gl;
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const ms = performance.now() - start;
    const result = { ms, stats: JSON.parse(JSON.stringify(s.renderer.stats)), error: gl.getError(), view: [...s.camera.viewMatrix], projection: [...s.camera.projectionMatrix] };
    if (read) {
        const pixels = new Uint8Array(s.width * s.height * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, s.width, s.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        result.pixels = encode(pixels);
    }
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

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png" };
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
    const [base, rest] = path.startsWith("/baseline/") ? [BASELINE, path.slice("/baseline".length)] : [ROOT, path];
    if (!base) { response.writeHead(404); response.end(); return; }
    const file = normalize(join(base, rest));
    if (!file.startsWith(base)) { response.writeHead(403); response.end(); return; }
    try {
        const body = await readFile(file);
        response.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
        response.end(body);
    } catch { response.writeHead(404); response.end(); }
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
    const copy = new Uint8Array(pixels); for (let p = 3; p < copy.length; p += 4) copy[p] = 255;
    const rawc = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) { rawc[y * (width * 4 + 1)] = 0; Buffer.from(copy.buffer, (height - 1 - y) * width * 4, width * 4).copy(rawc, y * (width * 4 + 1) + 1); }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rawc)), chunk("IEND", Buffer.alloc(0))]);
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const lum = (p, k) => (0.2126 * p[k] + 0.7152 * p[k + 1] + 0.0722 * p[k + 2]) / 255;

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
    /** Opens a session, draws `frames` frames (the last one read), closes it. */
    const frames = async (o, count = 1, update = {}) => {
        const id = await open(o);
        let r;
        for (let i = 0; i < count; i++) r = await step(id, { update, read: i === count - 1 });
        await close(id);
        return { ...r, pixels: bytes(r.pixels) };
    };

    console.log(`aaa08-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. off = identical frames${BASELINE ? ` to the engine at ${BASELINE}` : " (no --baseline: hashes only)"}`);
        const hdr = { hdr: true, outputTransform: "aces-fit-srgb" };
        const modes = [["LDR + FXAA (default)", {}, {}], ["HDR + bloom + FXAA", { ...hdr, bloom: true, aa: "fxaa" }, {}], ["MSAA", { aa: "msaa" }, {}],
            ["HDR + TAA", { ...hdr, aa: "taa" }, {}], ["HDR + SSR + volumetric + AO + local shadows + decals", { ...hdr, bloom: true, ssr: true, ao: true, volumetric: { density: 0.03, localLights: true } }, { decals: true }],
            ["HDR + TAA + water", { ...hdr, aa: "taa", bloom: true }, { water: true }]];
        const variants = [["left out", {}, {}, {}], ["false / null", { motionBlur: false, dof: null, lensFlare: false }, {}, {}],
            ["{ enabled: false }", { motionBlur: { enabled: false }, dof: { enabled: false }, lensFlare: { enabled: false, sprites: true } }, {}, { flare: 2 }],
            ["camera override off, lights flare 0", { dof: { enabled: false } }, { dof: { enabled: false }, motionBlur: { enabled: false } }, { flare: 0 }]];
        for (const [mode, options, extra] of modes) {
            const base = BASELINE ? sha((await frames({ engine: "baseline", kind: "street", extra, options }, 3)).pixels) : null;
            for (const [variant, own, camera, lights] of variants) {
                const r = await frames({ kind: "street", extra: { ...extra, ...lights }, options: { ...options, ...own }, camera }, 3);
                if (r.error) gate(`${mode}, ${variant}: GL error`, false, r.error);
                if (BASELINE) gate(`${mode}, ${variant}: = baseline engine`, sha(r.pixels) === base, `sha256 ${sha(r.pixels).slice(0, 16)} vs ${base.slice(0, 16)}`);
                else console.log(`    ${mode}, ${variant}: sha256 ${sha(r.pixels).slice(0, 16)}`);
            }
        }
    }

    if (SECTIONS.has(2)) {
        console.log("2. motion blur against the analytic motion");
        // Orthographic view 12 m high: 1 m = HEIGHT / 12 px.
        const ppm = HEIGHT / 12;
        const motion = [24, 12];
        const quadStep = motion.map(v => v / ppm);
        for (const aa of ["none", "taa"]) {
            const options = { hdr: true, outputTransform: "none", aa, motionBlur: { shutterAngle: 360, maxBlur: 32, samples: 24 } };
            const run = async mb => {
                const id = await open({ kind: "quad", extra: { step: quadStep }, options: mb ? options : { ...options, motionBlur: null } });
                let r;
                for (let i = 0; i < 4; i++) r = await step(id, { read: i === 3 });
                await close(id);
                return { ...r, pixels: bytes(r.pixels) };
            };
            const blurred = await run(true), sharp = await run(false);
            // The change (blurred − sharp) and its principal axis; the extent of the blurred quad along the motion.
            let sw = 0, sx = 0, sy = 0;
            const diff = [];
            for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
                const k = (y * WIDTH + x) * 4, d = Math.abs(lum(blurred.pixels, k) - lum(sharp.pixels, k));
                if (d > 0.02) { diff.push([x, y, d]); sw += d; sx += x * d; sy += y * d; }
            }
            const cx = sx / sw, cy = sy / sw;
            let xx = 0, yy = 0, xy = 0;
            for (const [x, y, d] of diff) { xx += (x - cx) ** 2 * d; yy += (y - cy) ** 2 * d; xy += (x - cx) * (y - cy) * d; }
            const angle = 0.5 * Math.atan2(2 * xy, xx - yy) * 180 / Math.PI;
            const expected = Math.atan2(motion[1], motion[0]) * 180 / Math.PI;
            const dir = motion.map(v => v / Math.hypot(...motion));
            // Extent of each image along the motion through the quad's centre (pixels brighter than 0.1).
            const extent = pixels => {
                let lo = Infinity, hi = -Infinity;
                for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
                    const k = (y * WIDTH + x) * 4;
                    if (lum(pixels, k) < 0.01) continue;
                    const along = (x - cx) * dir[0] + (y - cy) * dir[1], across = Math.abs(-(x - cx) * dir[1] + (y - cy) * dir[0]);
                    if (across > 3) continue;
                    lo = Math.min(lo, along); hi = Math.max(hi, along);
                }
                return hi - lo;
            };
            const length = (extent(blurred.pixels) - extent(sharp.pixels)) / 2;
            const analytic = Math.hypot(...motion) * 0.5 * 360 / 360;
            gate(`moving quad (${aa}): direction`, Math.abs(angle - expected) < 5, `${angle.toFixed(1)}° vs ${expected.toFixed(1)}° (motion ${motion.join(", ")} px a frame)`);
            gate(`moving quad (${aa}): blur half-length`, Math.abs(length - analytic) <= Math.max(2.5, analytic * 0.15), `${length.toFixed(1)} px vs ${analytic.toFixed(1)} px (shutter 360°)`);
            gate(`moving quad (${aa}): stats / GL`, blurred.stats.motionBlur === 1 && !blurred.error, `stats.motionBlur ${blurred.stats.motionBlur}, GL error ${blurred.error}`);
        }
        // Rotating camera: the motion at the centre is f · tan(θ) pixels; edges ramp over 2 × half-length.
        const yaw = 0.06 * 640 / WIDTH;
        const f = HEIGHT / 2 / Math.tan(25 * Math.PI / 180);
        const analytic = f * Math.tan(yaw) * 0.5 * 180 / 360;
        const ramp = pixels => {
            // Median over the middle rows of the width (px) of the rising edges near the centre (from 10% to 90%).
            const widths = [];
            for (let y = HEIGHT / 2 - 40; y < HEIGHT / 2 + 40; y += 4) {
                const row = Array.from({ length: WIDTH }, (_, x) => lum(pixels, (y * WIDTH + x) * 4));
                for (let x = WIDTH / 2 - 200; x < WIDTH / 2 + 200; x++) {
                    if (row[x] < 0.1 && row[x + 1] >= 0.1) {
                        let end = x + 1;
                        while (end < WIDTH - 1 && row[end] < 0.9 && end - x < 200) end++;
                        widths.push(end - x);
                    }
                }
            }
            return widths.length ? median(widths) : 0;
        };
        // The reconstruction's kernel for one depth and one velocity (McGuire 2012: 2 cones + 2 cylinders):
        // weight 4 − 2|d| / L on [−L, L]; its edge rises from 10% to 90% over this many pixels.
        const kernelRamp = L => {
            const E = x => { const a = Math.max(-L, Math.min(L, x)); const F = t => (t < 0 ? 4 * t + t * t / L : 4 * t - t * t / L); return (F(a) - F(-L)) / (6 * L); };
            const solve = target => { let lo = -L, hi = L; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (E(m) < target) lo = m; else hi = m; } return lo; };
            return solve(0.9) - solve(0.1);
        };
        for (const aa of ["none", "taa"]) {
            const options = { hdr: true, outputTransform: "none", aa, motionBlur: { shutterAngle: 180, maxBlur: 48, samples: 24 } };
            const id = await open({ kind: "stripes", extra: { yaw }, options });
            let r;
            for (let i = 0; i < 4; i++) r = await step(id, { read: i === 3 });
            await close(id);
            const still = await frames({ kind: "stripes", extra: { yaw: 0 }, options: { ...options, aa: "none", motionBlur: null } }, 1);
            const width = ramp(bytes(r.pixels)) - ramp(still.pixels);
            const expected = kernelRamp(analytic);
            gate(`turning camera (${aa}): edge ramp`, Math.abs(width - expected) <= Math.max(2, expected * 0.25), `${width} px (10–90% ramp minus the still edge's) vs ${expected.toFixed(1)} px for a blur of ±${analytic.toFixed(1)} px (yaw ${yaw} rad a frame, f ${f.toFixed(0)} px, shutter 180°)`);
        }
        // Still scene, still camera: no blur at all.
        for (const aa of ["fxaa", "taa"]) {
            const options = { hdr: true, outputTransform: "aces-fit-srgb", aa, bloom: true };
            const a = await frames({ kind: "street", options: { ...options, motionBlur: { shutterAngle: 360 } } }, 4);
            const b = await frames({ kind: "street", options }, 4);
            gate(`still street (${aa}): = without motion blur`, sha(a.pixels) === sha(b.pixels), `${sha(a.pixels).slice(0, 16)} vs ${sha(b.pixels).slice(0, 16)}`);
        }
    }

    if (SECTIONS.has(3)) {
        console.log("3. depth of field");
        const lens = { focusDistance: 4, fStop: 1.2, focalLength: 85, sensorHeight: 24, maxRadius: 40, quality: "high" };
        // Disc kernel of radius r: the edge rises from 3% to 97% over 2·u·r, u where a disc segment holds 97%.
        const segment = u => { const t = Math.acos(Math.max(-1, Math.min(1, -u))); return (t - Math.sin(t) * Math.cos(t)) / Math.PI; };
        let lo = 0, hi = 1; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (segment(m) < 0.97) lo = m; else hi = m; }
        const u97 = lo;
        const edgeWidth = pixels => {
            const widths = [];
            for (let y = HEIGHT / 2 - 60; y < HEIGHT / 2 + 60; y += 3) {
                const row = Array.from({ length: WIDTH }, (_, x) => lum(pixels, (y * WIDTH + x) * 4));
                const a = row.findIndex((v, x) => x > WIDTH / 2 - 150 && v >= 0.03);
                let b = a; while (b < WIDTH - 1 && row[b] < 0.97) b++;
                if (a > 0) widths.push(b - a);
            }
            return median(widths);
        };
        for (const z of [2, 3, 6, 12, 60]) {
            const coc = Math.abs(DofCircleOfConfusion(z, lens, { fov: 40, height: HEIGHT }));
            const r = await frames({ kind: "edge", extra: { z }, options: { hdr: true, outputTransform: "none", aa: "none", dof: lens } }, 2);
            const sharp = await frames({ kind: "edge", extra: { z }, options: { hdr: true, outputTransform: "none", aa: "none" } }, 1);
            const measured = Math.max(0, edgeWidth(r.pixels) - edgeWidth(sharp.pixels)) / (2 * u97);
            gate(`thin-lens CoC at ${z} m`, Math.abs(measured - Math.min(coc, lens.maxRadius)) <= Math.max(2, coc * 0.2), `measured radius ${measured.toFixed(1)} px vs ${coc.toFixed(1)} px (focus 4 m, f/1.2, 85 mm, ${HEIGHT} px)`);
        }
        const inFocus = await frames({ kind: "edge", extra: { z: 4 }, options: { hdr: true, outputTransform: "none", aa: "none", dof: lens } }, 2);
        const inFocusSharp = await frames({ kind: "edge", extra: { z: 4 }, options: { hdr: true, outputTransform: "none", aa: "none" } }, 1);
        let changed = 0; for (let k = 0; k < inFocus.pixels.length; k += 4) if (Math.abs(lum(inFocus.pixels, k) - lum(inFocusSharp.pixels, k)) > 3 / 255) changed++;
        gate("plane in focus: unchanged", changed / (WIDTH * HEIGHT) < 0.001, `${changed} px differ > 3 levels`);

        // Foreground bleed: a blurred box at 1 m over a wall in focus at 6 m.
        const bleedLens = { ...lens, focusDistance: 6, maxRadius: 32 };
        const fgCoc = Math.abs(DofCircleOfConfusion(1, bleedLens, { fov: 40, height: HEIGHT }));
        const options = { hdr: true, outputTransform: "none", aa: "none" };
        const withBox = await frames({ kind: "boxWall", extra: { wall: 6, box: 1 }, options: { ...options, dof: bleedLens } }, 2);
        const sharpBox = await frames({ kind: "boxWall", extra: { wall: 6, box: 1 }, options }, 1);
        const sharpWall = await frames({ kind: "boxWall", extra: { wall: 6, box: 1, showBox: false }, options }, 1);
        const silhouette = new Uint8Array(WIDTH * HEIGHT);
        for (let i = 0; i < silhouette.length; i++) { const k = i * 4; silhouette[i] = Math.abs(sharpBox.pixels[k] - sharpWall.pixels[k]) + Math.abs(sharpBox.pixels[k + 2] - sharpWall.pixels[k + 2]) > 6 ? 1 : 0; }
        const dist = distanceTo(silhouette, WIDTH, HEIGHT);
        let reach = 0;
        const profile = [];
        for (let i = 0; i < silhouette.length; i++) {
            if (silhouette[i] || dist[i] > 60) continue;
            const k = i * 4, d = Math.abs(withBox.pixels[k + 2] - sharpWall.pixels[k + 2]) / 255;
            const bin = Math.floor(dist[i]);
            (profile[bin] ??= []).push(d);
        }
        for (let b = 0; b < profile.length; b++) if (profile[b] && profile[b].reduce((s, v) => s + v, 0) / profile[b].length > 0.04) reach = b;
        gate("foreground bleed past the silhouette", reach >= 0.6 * Math.min(fgCoc, 32) && reach <= 1.3 * Math.min(fgCoc, 32) + 2, `${reach} px (box CoC ${fgCoc.toFixed(1)} px; mean change > 0.04 per distance ring)`);

        // No halo: a box in focus at 2 m over a wall at 30 m (blurred).
        const haloLens = { ...lens, focusDistance: 2, maxRadius: 32 };
        const bgCoc = Math.abs(DofCircleOfConfusion(30, haloLens, { fov: 40, height: HEIGHT }));
        const a = await frames({ kind: "boxWall", extra: { wall: 30, box: 2 }, options: { ...options, dof: haloLens } }, 2);
        const b = await frames({ kind: "boxWall", extra: { wall: 30, box: 2, showBox: false }, options: { ...options, dof: haloLens } }, 2);
        const s1 = await frames({ kind: "boxWall", extra: { wall: 30, box: 2 }, options }, 1);
        const s2 = await frames({ kind: "boxWall", extra: { wall: 30, box: 2, showBox: false }, options }, 1);
        const box = new Uint8Array(WIDTH * HEIGHT);
        for (let i = 0; i < box.length; i++) { const k = i * 4; box[i] = Math.abs(s1.pixels[k + 2] - s2.pixels[k + 2]) + Math.abs(s1.pixels[k] - s2.pixels[k]) > 6 ? 1 : 0; }
        const d2 = distanceTo(box, WIDTH, HEIGHT);
        const inside = distanceTo(box.map(v => 1 - v), WIDTH, HEIGHT);
        // A halo is the box's colour (blue) leaking into the blurred wall (orange, blue < 0.3 × red):
        // the blue in excess of 0.3 × red, against the same pixels of the wall alone.
        let ring = 0, ringCount = 0, ringBad = 0, core = 0, coreCount = 0, change = 0;
        const blueExcess = (p, k) => Math.max(0, p[k + 2] - 0.3 * p[k]) / 255;
        for (let i = 0; i < box.length; i++) {
            const k = i * 4;
            if (!box[i] && d2[i] >= 1 && d2[i] <= bgCoc) {
                const d = Math.max(0, blueExcess(a.pixels, k) - blueExcess(b.pixels, k));
                ring += d; ringCount++; if (d > 0.05) ringBad++;
                change += (Math.abs(a.pixels[k] - b.pixels[k]) + Math.abs(a.pixels[k + 1] - b.pixels[k + 1]) + Math.abs(a.pixels[k + 2] - b.pixels[k + 2])) / 3 / 255;
            }
            if (box[i] && inside[i] >= 2) {
                core += (Math.abs(a.pixels[k] - s1.pixels[k]) + Math.abs(a.pixels[k + 1] - s1.pixels[k + 1]) + Math.abs(a.pixels[k + 2] - s1.pixels[k + 2])) / 3 / 255;
                coreCount++;
            }
        }
        gate("no halo around a box in focus", ring / ringCount < 0.005 && ringBad / ringCount < 0.005, `box colour in the wall within ${bgCoc.toFixed(0)} px of the box: mean ${(ring / ringCount).toFixed(4)}, > 0.05 on ${(100 * ringBad / ringCount).toFixed(2)}% (${ringCount} px; any change vs the wall alone: mean ${(change / ringCount).toFixed(3)}, the wall hidden by the box no longer blurs in)`);
        gate("box in focus stays sharp", core / coreCount < 0.01, `mean change inside the box ${(core / coreCount).toFixed(4)} (${coreCount} px)`);
        // Auto-focus: center (the box at 2 m) and target.
        const auto = await frames({ kind: "boxWall", extra: { wall: 30, box: 2 }, options: { ...options, dof: { ...haloLens, autoFocus: "center", focusDistance: 30 } } }, 2);
        let autoCore = 0; for (let i = 0; i < box.length; i++) if (box[i] && inside[i] >= 2) { const k = i * 4; autoCore += Math.abs(auto.pixels[k + 2] - s1.pixels[k + 2]) / 255; }
        gate("autoFocus center focuses the box", autoCore / coreCount < 0.01 && auto.stats.dof.focus === -1, `mean change inside the box ${(autoCore / coreCount).toFixed(4)}, stats.dof ${JSON.stringify(auto.stats.dof)}`);
    }

    if (SECTIONS.has(4)) {
        console.log("4. lens flare");
        const at = [-2, 1, -10];
        const options = { hdr: true, outputTransform: "none", aa: "none" };
        const flare = { ghosts: 4, ghostSpacing: 0.3, halo: 0, chromatic: 0, starburst: 0, intensity: 2, threshold: 1 };
        const on = await frames({ kind: "flare", extra: { at }, options: { ...options, lensFlare: flare } }, 1);
        const off = await frames({ kind: "flare", extra: { at }, options }, 1);
        await save("flare-ghosts", on.pixels);
        console.log(`    stats ${JSON.stringify(on.stats.lensFlare)}`);
        const project = (r, p) => { const v = r.view, m = r.projection; const view = [0, 1, 2, 3].map(i => v[i] * p[0] + v[4 + i] * p[1] + v[8 + i] * p[2] + v[12 + i]); const clip = [0, 1, 3].map(i => m[i] * view[0] + m[4 + i] * view[1] + m[8 + i] * view[2] + m[12 + i] * view[3]); return [clip[0] / clip[2] * 0.5 + 0.5, clip[1] / clip[2] * 0.5 + 0.5]; };
        const light = project(on, at);
        const centroid = (diffOf, [u, v], radius) => {
            let w = 0, sx = 0, sy = 0;
            const cx = u * WIDTH, cy = v * HEIGHT;
            for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(HEIGHT, cy + radius); y++) for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(WIDTH, cx + radius); x++) {
                const d = diffOf((y * WIDTH + x) * 4);
                if (d > 0.004) { w += d; sx += x * d; sy += y * d; }
            }
            return w > 0 ? [sx / w, sy / w, w] : null;
        };
        const ghostDiff = k => Math.max(0, lum(on.pixels, k) - lum(off.pixels, k));
        const predicted = FlareGhostPositions(light, flare.ghosts, flare.ghostSpacing);
        const errorsPx = [];
        for (const [i, p] of predicted.entries()) {
            if (p[0] < 0.05 || p[0] > 0.95 || p[1] < 0.05 || p[1] > 0.95) continue;
            const gap = Math.min(...predicted.filter(q => q !== p).map(q => Math.hypot((q[0] - p[0]) * WIDTH, (q[1] - p[1]) * HEIGHT)));
            const c = centroid(ghostDiff, p, Math.min(40, gap / 2));
            if (!c || c[2] < 1) { console.log(`    ghost ${i}: too faint at (${(p[0] * WIDTH).toFixed(0)}, ${(p[1] * HEIGHT).toFixed(0)})`); continue; }
            errorsPx.push(Math.hypot(c[0] - p[0] * WIDTH, c[1] - p[1] * HEIGHT));
        }
        gate("ghost positions", errorsPx.length >= 2 && Math.max(...errorsPx) < 12, `${errorsPx.length} ghosts, centroid error ${errorsPx.map(e => e.toFixed(1)).join(", ")} px (light at ${(light[0] * WIDTH).toFixed(0)}, ${(light[1] * HEIGHT).toFixed(0)})`);
        // Sprites: the sun, positions and occlusion.
        const sunAt = [-30, 14, -100];
        const sprite = { intensity: 0, sprites: true };
        const sOn = await frames({ kind: "flare", extra: { at: sunAt, sun: true }, options: { ...options, lensFlare: sprite } }, 1);
        const sOff = await frames({ kind: "flare", extra: { at: sunAt, sun: true }, options }, 1);
        const sBlocked = await frames({ kind: "flare", extra: { at: sunAt, sun: true, wall: true }, options: { ...options, lensFlare: sprite } }, 1);
        const sBlockedOff = await frames({ kind: "flare", extra: { at: sunAt, sun: true, wall: true }, options }, 1);
        const sun = project(sOn, sunAt.map(v => v * 10));
        const spriteDiff = k => Math.max(0, lum(sOn.pixels, k) - lum(sOff.pixels, k));
        const spriteErrors = [];
        for (const p of FlareSpritePositions(sun)) {
            if (p[0] < 0.05 || p[0] > 0.95 || p[1] < 0.05 || p[1] > 0.95) continue;
            const c = centroid(spriteDiff, p, 30);
            if (c) spriteErrors.push(Math.hypot(c[0] - p[0] * WIDTH, c[1] - p[1] * HEIGHT));
        }
        let energy = 0, blocked = 0;
        for (let k = 0; k < sOn.pixels.length; k += 4) { energy += spriteDiff(k); blocked += Math.max(0, lum(sBlocked.pixels, k) - lum(sBlockedOff.pixels, k)); }
        gate("sprite positions", spriteErrors.length >= 3 && Math.max(...spriteErrors) < 6, `${spriteErrors.length} sprites, error ${spriteErrors.map(e => e.toFixed(1)).join(", ")} px`);
        gate("sprites hidden behind a wall", blocked < energy * 0.02, `energy ${blocked.toFixed(1)} vs ${energy.toFixed(1)} unblocked; stats ${JSON.stringify(sOn.stats.lensFlare)}`);
    }

    if (SECTIONS.has(5)) {
        console.log("5. cost (SwiftShader: relative only; street, HDR + bloom + FXAA, camera walking)");
        const base = { hdr: true, outputTransform: "aces-fit-srgb", bloom: true };
        const configs = [["off", {}], ["motionBlur", { motionBlur: true }], ["dof", { dof: { focusDistance: 6 } }], ["dof high + hexagon", { dof: { focusDistance: 6, quality: "high", shape: "hexagon" } }],
            ["lensFlare (+ dirt, sprites)", { lensFlare: { dirt: 2, sprites: true } }], ["all three", { motionBlur: true, dof: { focusDistance: 6 }, lensFlare: { dirt: 2, sprites: true } }], ["all three + TAA", { aa: "taa", motionBlur: true, dof: { focusDistance: 6 }, lensFlare: true }]];
        let reference = 0;
        { const id = await open({ kind: "street", extra: { flare: 1 }, options: { ...base, motionBlur: true, dof: true, lensFlare: { dirt: 1, sprites: true } } }); for (let i = 0; i < 4; i++) await step(id, { read: false }); await close(id); }
        for (const [name, own] of [...configs, ["off (again)", {}]]) {
            const id = await open({ kind: "street", extra: { flare: 1 }, options: { ...base, ...own } });
            const times = [];
            for (let i = 0; i < 14; i++) times.push((await step(id, { update: { walk: 0.02 }, read: false })).ms);
            await close(id);
            const ms = median(times.slice(4));
            if (name === "off") reference = ms;
            console.log(`    ${name}: ${ms.toFixed(1)} ms (${name === "off" ? "reference" : `+${((ms / reference - 1) * 100).toFixed(0)}%`})`);
        }
    }

    if (SECTIONS.has(6) && OUT) {
        console.log(`6. screenshots (device scale 2) to ${OUT}`);
        const W2 = 1600, H2 = 900;
        const shot = async (name, o, count = 2, update = {}) => {
            const id = await open({ width: W2, height: H2, ...o });
            let r;
            for (let i = 0; i < count; i++) r = await step(id, { update, read: i === count - 1 });
            await close(id);
            await save(name, bytes(r.pixels), W2, H2);
            console.log(`    ${name}.png ${JSON.stringify({ dof: r.stats.dof, motionBlur: r.stats.motionBlur, lensFlare: r.stats.lensFlare })}`);
        };
        const hdr = { hdr: true, outputTransform: "aces-fit-srgb", bloom: { intensity: 0.25 } };
        await shot("dof-portrait", { kind: "portrait", options: { ...hdr, dof: { autoFocus: "center", fStop: 1.8, focalLength: 85, shape: "hexagon", rotation: 15, maxRadius: 40, quality: "high" } } });
        await shot("dof-portrait-off", { kind: "portrait", options: hdr });
        await shot("motion-blur-race", { kind: "race", options: { ...hdr, motionBlur: { shutterAngle: 270, maxBlur: 48, samples: 24 } } }, 4, { speed: 1.2 });
        await shot("motion-blur-race-off", { kind: "race", options: hdr }, 4, { speed: 1.2 });
        await shot("lens-flare-sunset", { kind: "sunset", options: { ...hdr, exposure: 1.1, lensFlare: { intensity: 0.06, ghosts: 5, ghostSpacing: 0.28, halo: 0.08, haloRadius: 0.4, chromatic: 0.01, dirt: 1.5, starburst: 0.8, sprites: true, threshold: 6 } } });
        await shot("lens-flare-sunset-off", { kind: "sunset", options: { ...hdr, exposure: 1.1 } });
    }

    if (errors.length) gate("no page errors", false, [...new Set(errors)].slice(0, 6).join(" | "));
} finally {
    await browser.close();
    server.close();
}
process.exit(failed ? 1 : 0);

/** Distance (px) of every pixel to the nearest set pixel of `mask` (two-pass chamfer, 1 / √2). */
function distanceTo(mask, width, height) {
    const d = new Float32Array(width * height).fill(1e9);
    for (let i = 0; i < mask.length; i++) if (mask[i]) d[i] = 0;
    const s = Math.SQRT2;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (x > 0) d[i] = Math.min(d[i], d[i - 1] + 1);
        if (y > 0) { d[i] = Math.min(d[i], d[i - width] + 1); if (x > 0) d[i] = Math.min(d[i], d[i - width - 1] + s); if (x < width - 1) d[i] = Math.min(d[i], d[i - width + 1] + s); }
    }
    for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
        const i = y * width + x;
        if (x < width - 1) d[i] = Math.min(d[i], d[i + 1] + 1);
        if (y < height - 1) { d[i] = Math.min(d[i], d[i + width] + 1); if (x < width - 1) d[i] = Math.min(d[i], d[i + width + 1] + s); if (x > 0) d[i] = Math.min(d[i], d[i + width - 1] + s); }
    }
    return d;
}
