// Real-browser checks of AAA-09: point / spot light shadows (one depth atlas) and contact shadows.
//
//   node scripts/local-shadow-check.mjs [--size 1280x720] [--baseline <engine dir>] [--out dir] [--scale 2]
//                                       [--sections 1,2,3,4,5,6,7,8,9]   (npm run check:local-shadows)
//
// 1. Off = identical: with `--baseline` (a checkout of the engine before AAA-09, e.g. `git archive
//    origin/master src`), a night street in LDR + FXAA (the default), HDR + bloom + FXAA, MSAA,
//    LDR + `ao`, HDR + TAA, HDR + SSR + volumetric fog (local lights) + AO + decals: without any
//    `castShadow` local light, with `castShadow` lights under `localShadows: false`, and with
//    `contactShadows` false / `{ enabled: false }` / intensity 0: frames byte-identical (SHA-256).
// 2. Geometry against the analytic shadow: a box over a plane, lit only by a spot (from above) or a
//    point light (beside it: the shadow crosses two cube faces), seen from above (orthographic).
//    Every pixel's expected state comes from the segment pixel -> light against the box. Reported:
//    IoU of the shadowed pixels, mean / p95 distance (px) from each rendered edge pixel to the
//    analytic edge. Gate: IoU ≥ 0.97, p95 ≤ 2 px (PCF), for spot and point.
// 3. Acne and peter-panning across the bias: `shadowBias` 0 … 4 texels × `shadowNormalBias` 0 / 1,
//    under a steep spot (15° incidence) and a grazing one (80°): acne = lit pixels (3+ px from the
//    analytic edge) darkened by ≥ 10%; leak = analytic shadow within 5 cm of the box's base drawn lit.
//    Gate: the defaults (1 / 1) have acne ≤ 0.1% and leak ≤ 5% in both.
// 4. Cache: a static scene draws its tiles once (frame 2: 0 drawn); a box moving inside the point
//    light's range redraws only the faces it is (or was) in; a box moving out of every range redraws
//    nothing; the light moving redraws its tiles; `shadowUpdate: "always"` redraws every frame; a
//    cached frame = the same frame drawn by a fresh renderer (hash).
// 5. Budget: 12 shadowed street lamps with `maxLights` 8: 8 records, the 8 nearest; the tile size
//    follows the distance; 8 point lights in a 1024² atlas: halved until they fit.
// 6. Works with: HDR + TAA (still camera: last-frame change), volumetric fog with local lights (the
//    shafts are shadowed: the fog changes behind the caster), decals, a layered terrain with AO,
//    Grass3D and FoliageMaterial casters (alpha test), InstancedMesh casters: GL errors 0.
// 7. Contact shadows: small rocks on a plane under the sun (shadow map 1024 over 16 m): pixels
//    darkened around the rocks; on a flat plane alone at sun elevations 60 / 30 / 15°: false
//    positives ≤ 0.1%; HDR + TAA: still camera, last-frame change.
// 8. Cost (SwiftShader: relative only): median frame time of the street without local shadows, with
//    4 spots / 4 points cached and redrawn every frame, and with contact shadows.
// 9. Screenshots (--out): the night street with lamp posts and neon, an interior lit by a point light,
//    contact shadows on grass and rocks before / after, at `--scale`× the size.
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
const BASELINE = option("baseline", null) ? resolve(option("baseline")) : null;
const OUT = option("out", null);
const SCALE = Number(option("scale", 2));
const SECTIONS = new Set(option("sections", "1,2,3,4,5,6,7,8,9").split(",").map(Number));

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
    console.log("local-shadow-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as AAA09 from "/src/3d/index.js";
const engines = { current: AAA09 };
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
function noise(size, cells, seed) {
    const next = random(seed), grid = Array.from({ length: cells * cells }, next);
    const at = (x, y) => grid[((y % cells + cells) % cells) * cells + ((x % cells + cells) % cells)];
    return (x, y) => {
        const u = x / size * cells, v = y / size * cells, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
        const s = fu * fu * (3 - 2 * fu), t = fv * fv * (3 - 2 * fv);
        return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
    };
}

/**
 * A box (half extents h, centre c) over the plane y = 0 (12 x 12 m, white, roughness 1), lit by one
 * spot or point light only (castShadow per extra), seen from straight above (orthographic).
 */
function analytic(E, { light = "spot", cast = true, bias = undefined, normalBias = undefined, filter = "pcf", size = 1024, grazing = false, box = null, view = 8, update = "auto", sphere = null }) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 0 }));
    const white = new E.StandardMaterial({ albedoColor: [0.8, 0.8, 0.8, 1], roughness: 1 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(40, 40), material: white }));
    const shadow = { castShadow: cast, shadowMapSize: size, shadowFilter: filter, shadowUpdate: update, ...(bias === undefined ? {} : { shadowBias: bias }), ...(normalBias === undefined ? {} : { shadowNormalBias: normalBias }) };
    let lamp, b;
    if (light === "spot") {
        // Steep: from above, 15° off the vertical; grazing: low and far, the plane lit at 75-85°.
        lamp = grazing
            ? new E.SpotLight({ position: [-6, 0.9, 0], direction: [1, -0.12, 0], range: 20, innerAngle: 0.5, outerAngle: 0.6, intensity: 3, ...shadow })
            : new E.SpotLight({ position: [-1.0, 4, 0.2], direction: [0.27, -1, 0], range: 12, innerAngle: 0.7, outerAngle: 0.8, intensity: 1.6, ...shadow });
        b = box ?? (grazing ? { c: [0, 0.3, 0], h: [0.3, 0.3, 0.6] } : { c: [0.4, 0.6, 0.3], h: [0.5, 0.6, 0.35] });
    } else {
        lamp = new E.PointLight({ position: [0, 1.4, 0], range: 9, intensity: 2.5, color: [1, 1, 1], ...shadow });
        // Beside the light: its shadow on the ground is seen through the -Y and +X faces.
        b = box ?? { c: [1.1, 0.45, 0.25], h: [0.25, 0.45, 0.4] };
    }
    scene.Add(lamp);
    const boxMesh = scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: white, transform: T(E, b.c, b.h.map(v => v * 2)) }));
    const extraBox = scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: white, transform: T(E, [30, 0.5, 30], [0.4, 1, 0.4]) }));
    // A curved receiver (acne at the terminator): a sphere, only in the "sphere" runs.
    if (sphere) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(sphere.r, { widthSegments: 48, heightSegments: 24 }), material: white, transform: T(E, sphere.c) }));
    const camera = new E.OrthographicCamera({ viewHeight: view, position: [0, 30, 0], target: [0, 0, 0], up: [0, 0, -1], near: 1, far: 60 });
    return { scene, camera, light: lamp, box: b, apply: ({ move = null, moveLight = null, far = null } = {}) => {
        if (move) { boxMesh.transform.position = move; boxMesh.transform.MarkDirty?.(); }
        if (far) { extraBox.transform.position = far; extraBox.transform.MarkDirty?.(); }
        if (moveLight) lamp.position = moveLight;
    } };
}

/** A night street: road, pavement, a wall with shop fronts, lamp posts (spots), neon (points), crates, a car-like block. */
function street(E, { lamps = 6, cast = true, neon = true, neonCast = true, contactLocal = false, castLimit = 99, crates = true, view = "street", decals = false, instanced = true, update = "auto" } = {}) {
    const scene = new E.Scene3D();
    scene.sky = new E.Sky({ type: "gradient", params: { zenith: [0.01, 0.012, 0.03], horizon: [0.06, 0.04, 0.09] } });
    scene.Add(new E.EnvironmentLight({ source: "sky", size: 32, levels: 5, intensity: 0.6 }));
    scene.Add(new E.DirectionalLight({ direction: [-0.3, -0.8, -0.5], intensity: 0.12, color: [0.5, 0.6, 1], castShadow: true, shadowDistance: 24 }));
    scene.Add(new E.AmbientLight({ intensity: 0.04, color: [0.5, 0.55, 1] }));
    const n = noise(256, 32, 2);
    const asphalt = new E.Texture(pixelsOf(256, (x, y) => { const v = 60 + n(x, y) * 50; return [v, v, v * 1.03, 255]; }), { colorSpace: "srgb", anisotropy: 8 });
    const road = new E.StandardMaterial({ brdf: "ggx", albedoMap: asphalt, uvScale: [8, 8], roughness: 0.55, albedoColor: [0.7, 0.7, 0.72, 1] });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(60, 30, { subdivisions: 4 }), material: road }));
    const concrete = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.45, 0.44, 0.42, 1], roughness: 0.85 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: concrete, transform: T(E, [0, 0.08, -5], [60, 0.16, 4]) }));
    const wall = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.4, 0.24, 0.2, 1], roughness: 0.9 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wall, transform: T(E, [0, 4, -7.25], [60, 8, 0.5]) }));
    const metal = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.12, 0.12, 0.13, 1], roughness: 0.4, metallic: 0.8 });
    const glow = new E.StandardMaterial({ emissiveColor: [1, 0.85, 0.6], emissiveIntensity: 6, albedoColor: [0, 0, 0, 1] });
    let shadowed = 0;
    const spots = [];
    for (let i = 0; i < lamps; i++) {
        const x = (i - (lamps - 1) / 2) * 7;
        // Post, arm and head (the head is just outside the light's near plane).
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: metal, transform: T(E, [x, 2.6, -3.6], [0.16, 5.2, 0.16]) }));
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: metal, transform: T(E, [x, 5.15, -2.9], [0.1, 0.1, 1.4]) }));
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: glow, transform: T(E, [x, 5.05, -2.3], [0.5, 0.08, 0.3]), castShadow: false }));
        const castShadow = cast && shadowed++ < castLimit;
        spots.push(scene.Add(new E.SpotLight({ position: [x, 4.9, -2.3], direction: [0, -1, 0.12], color: [1, 0.78, 0.5], intensity: 4, range: 11,
            innerAngle: 0.55, outerAngle: 0.95, castShadow, shadowMapSize: 1024, contactShadows: contactLocal, shadowUpdate: update })));
    }
    if (neon) {
        // Neon signs on the wall: thin emissive tubes, each with a point light in front of it.
        for (const [x, y, color] of [[-5, 3.2, [1, 0.1, 0.7]], [6, 2.8, [0.1, 0.8, 1]]]) {
            scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ emissiveColor: color, emissiveIntensity: 8, albedoColor: [0, 0, 0, 1] }), transform: T(E, [x, y, -6.9], [2.6, 0.12, 0.08]), castShadow: false }));
            scene.Add(new E.PointLight({ position: [x, y, -6.5], color, intensity: 3, range: 8, castShadow: cast && neonCast, shadowMapSize: 512, shadowUpdate: update }));
        }
    }
    const props = [];
    if (crates) {
        const wood = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.5, 0.36, 0.2, 1], roughness: 0.8 });
        for (const [x, z, s, r] of [[-4.2, -4.2, 0.8, 0.3], [-3.4, -4.4, 0.6, 0.9], [5.4, -5.6, 1.0, 0.1], [0.8, -4.0, 0.5, 0.6]]) props.push(scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wood, transform: T(E, [x, s / 2 + 0.16, z], [s, s, s], [0, r, 0]) })));
        // A car-like block on the road and a pedestrian.
        const paint = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.5, 0.05, 0.05, 1], roughness: 0.3, metallic: 0.6 });
        props.push(scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: paint, transform: T(E, [2.4, 0.65, -0.4], [4, 1.0, 1.8]) })));
        props.push(scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: paint, transform: T(E, [2.2, 1.4, -0.4], [2.2, 0.6, 1.6]) })));
        props.push(scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.6, 0.55, 0.5, 1], roughness: 0.6 }), transform: T(E, [-1.6, 0.9, -3.2], [0.45, 1.8, 0.3]) })));
    }
    if (instanced) {
        // Bollards: one InstancedMesh.
        const bollards = new E.InstancedMesh({ geometry: E.PrimitiveMesh.Cube(1), material: metal, capacity: 16 });
        for (let i = 0; i < 12; i++) bollards.Add(T(E, [-19 + i * 3.5, 0.55, -2.9], [0.14, 0.8, 0.14]).GetMatrix());
        scene.Add(bollards);
    }
    if (decals) {
        const blob = new E.Texture(pixelsOf(128, (x, y) => { const r = Math.hypot(x - 64, y - 64) / 64; return [255, 255, 255, Math.max(0, Math.min(1, (0.9 - r) * 4)) * 255]; }), { colorSpace: "srgb" });
        for (let i = 0; i < 5; i++) scene.Add(new E.Decal3D({ position: [-8 + i * 4, 0, -1.2 + (i % 2)], size: [2.2, 0.6, 1.6], albedoMap: blob, color: [0.04, 0.045, 0.05, 1], albedoBlend: 0.5, flatten: 1, roughness: 0.05, order: 1 }));
    }
    const views = { street: [[0, 2.2, 9], [0, 1.4, -4]], close: [[-1.5, 1.7, 3.6], [0.6, 0.8, -3.2]], wide: [[0, 6, 16], [0, 1, -4]] };
    const [position, target] = views[view] ?? views.street;
    const camera = new E.PerspectiveCamera({ position, target, fov: 55, near: 0.1, far: 120 });
    return { scene, camera, spots, props, apply: ({ move = null } = {}) => { if (move) props[0].transform.position = move; } };
}

/** An interior: a room (inward-facing boxes), a table, chairs, a shelf and a point light (a bulb). */
function interior(E, { cast = true, filter = "pcf", contact = false } = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    scene.Add(new E.AmbientLight({ intensity: 0.03 }));
    scene.Add(new E.HemisphereLight({ skyColor: [0.3, 0.3, 0.35], groundColor: [0.15, 0.12, 0.1], intensity: 0.08 }));
    const plaster = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.75, 0.72, 0.66, 1], roughness: 0.9 });
    const floorTex = new E.Texture(pixelsOf(256, (x, y) => { const plank = Math.floor(x / 32); const v = 120 + (plank % 3) * 15 + (y % 64 < 2 || x % 32 < 2 ? -50 : 0); return [v, v * 0.7, v * 0.45, 255]; }), { colorSpace: "srgb", anisotropy: 8 });
    const floor = new E.StandardMaterial({ brdf: "ggx", albedoMap: floorTex, uvScale: [3, 3], roughness: 0.6 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(8, 8), material: floor }));
    for (const [p, s] of [[[0, 1.5, -4.1], [8, 3, 0.2]], [[-4.1, 1.5, 0], [0.2, 3, 8]], [[4.1, 1.5, 0], [0.2, 3, 8]], [[0, 3.1, 0], [8, 0.2, 8]]]) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: plaster, transform: T(E, p, s) }));
    const wood = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.42, 0.26, 0.14, 1], roughness: 0.5 });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wood, transform: T(E, [0, 0.76, -0.6], [1.6, 0.06, 0.9]) }));
    for (const [x, z] of [[-0.72, -0.98], [0.72, -0.98], [-0.72, -0.22], [0.72, -0.22]]) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wood, transform: T(E, [x, 0.37, z], [0.06, 0.74, 0.06]) }));
    for (const [x, z, r] of [[-1.2, -0.6, 0.2], [1.2, -0.5, -0.3]]) {
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wood, transform: T(E, [x, 0.45, z], [0.45, 0.05, 0.45], [0, r, 0]) }));
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wood, transform: T(E, [x + Math.sign(x) * 0.2, 0.75, z], [0.05, 0.6, 0.45], [0, r, 0]) }));
        for (const [dx, dz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wood, transform: T(E, [x + dx, 0.22, z + dz], [0.04, 0.44, 0.04]) }));
    }
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.12), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.1, 0.3, 0.6, 1], roughness: 0.2 }), transform: T(E, [0.3, 0.91, -0.5]) }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.6, 0.55, 0.4, 1], roughness: 0.7 }), transform: T(E, [-0.4, 0.84, -0.7], [0.25, 0.1, 0.18], [0, 0.4, 0]) }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wood, transform: T(E, [-3.4, 1.0, -3.6], [1.2, 2.0, 0.5]) }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.06), material: new E.StandardMaterial({ emissiveColor: [1, 0.85, 0.6], emissiveIntensity: 20, albedoColor: [0, 0, 0, 1] }), transform: T(E, [0.2, 2.05, -0.3]), castShadow: false }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: wood, transform: T(E, [0.2, 2.6, -0.3], [0.02, 0.9, 0.02]), castShadow: false }));
    scene.Add(new E.PointLight({ position: [0.2, 1.95, -0.3], color: [1, 0.82, 0.6], intensity: 3, range: 9, castShadow: cast, shadowMapSize: 1024, shadowFilter: filter, shadowLightSize: 0.12, contactShadows: contact }));
    const camera = new E.PerspectiveCamera({ position: [2.6, 1.7, 3.2], target: [-0.3, 0.6, -1.2], fov: 60, near: 0.05, far: 40 });
    return { scene, camera };
}

/** Rocks and grass on a plane (or a terrain) under the sun: contact shadows. */
function meadow(E, { rocks = true, grass = true, sun = 35, terrain = false, plane = false } = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.6, 0.72, 0.88, 1];
    const elevation = sun * Math.PI / 180;
    const direction = [-Math.cos(elevation) * 0.8, -Math.sin(elevation), -Math.cos(elevation) * 0.6];
    scene.environment = { state: { time: 3, phase: 0.45, sunDirection: direction, sunLight: [1, 1, 1], wind: [0, 0, 0, 0], wetness: 0 } };
    scene.Add(new E.DirectionalLight({ direction, color: [1, 0.96, 0.88], intensity: 1.6, castShadow: true, shadowDistance: 16, shadowMapSize: 1024 }));
    scene.Add(new E.AmbientLight({ intensity: 0.3 }));
    scene.Add(new E.HemisphereLight({ skyColor: [0.6, 0.72, 0.9], groundColor: [0.25, 0.24, 0.16], intensity: 0.5 }));
    const dirt = new E.Texture(pixelsOf(256, (() => { const nn = noise(256, 24, 5); return (x, y) => { const v = 90 + nn(x, y) * 60; return [v * 1.05, v * 0.9, v * 0.6, 255]; }; })()), { colorSpace: "srgb", anisotropy: 8 });
    let ground = null;
    if (terrain) {
        const n = 65, heights = new Float32Array(n * n), splat = new Uint8Array(n * n * 4);
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { heights[j * n + i] = 0.5 + 0.1 * Math.sin(i * 0.3) * Math.cos(j * 0.25); splat[(j * n + i) * 4] = 255; }
        ground = new E.Terrain3D({ heights: { width: n, height: n, data: heights }, size: [24, 24], heightScale: 1, chunkSize: 32, splat: { width: n, height: n, channels: 4, bitDepth: 8, data: splat },
            heightBlend: 8, antiTiling: "hex", layers: [{ color: [0.25, 0.32, 0.12], roughness: 0.95 }, { color: [0.4, 0.35, 0.3], roughness: 0.9, rules: { slope: [30, 90] } }] });
        for (const mesh of ground.meshes) scene.Add(mesh);
    } else {
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(40, 40, { subdivisions: 2 }), material: new E.StandardMaterial({ brdf: "ggx", albedoMap: dirt, uvScale: [10, 10], roughness: 0.95 }) }));
    }
    const rockMaterial = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.45, 0.43, 0.4, 1], roughness: 0.8 });
    const placed = [];
    if (rocks && !plane) {
        const next = random(4);
        for (let i = 0; i < 40; i++) {
            const r = 0.03 + next() * 0.09, x = (next() - 0.5) * 5, z = -next() * 5 + 1;
            const y = ground ? ground.HeightAt(x, z) : 0;
            placed.push([x, y, z, r]);
            scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(1, { widthSegments: 12, heightSegments: 8 }), material: rockMaterial, transform: T(E, [x, y + r * 0.45, z], [r * 1.3, r * 0.75, r], [0, next() * 3, 0]) }));
        }
    }
    let grassField = null;
    if (grass && !plane) {
        if (ground) {
            grassField = new E.Grass3D({ terrain: ground, density: 30, layer: 0, seed: 3, castShadow: true });
            for (const mesh of grassField.meshes) scene.Add(mesh);
        } else {
            // Tufts: alpha-tested FoliageMaterial quads in one InstancedMesh.
            const blade = new E.Texture(pixelsOf(64, (x, y) => { const c = Math.abs(((x * 7) % 16) - 8) < 2 + (64 - y) / 24 && (y + (x % 5) * 6) > 18 ? 255 : 0; return [60, 120, 30, c]; }), { colorSpace: "srgb" });
            const tufts = new E.InstancedMesh({ geometry: E.PrimitiveMesh.Plane(0.35, 0.3), capacity: 400, castShadow: true,
                material: new E.FoliageMaterial({ albedoMap: blade, alphaTest: 0.5, twoSided: true, roughness: 0.9, height: 0.3, leafFlutter: 0, trunkSway: 0, branchBend: 0 }) });
            const next = random(9);
            for (let i = 0; i < 300; i++) tufts.Add(T(E, [(next() - 0.5) * 6, 0.15, -next() * 6 + 1], [1, 1, 1], [Math.PI / 2, next() * 6, 0]).GetMatrix());
            scene.Add(tufts);
        }
    }
    const camera = new E.PerspectiveCamera({ position: [0.4, 1.2, 2.6], target: [-0.2, 0, -1.2], fov: 50, near: 0.05, far: 100 });
    if (ground) camera.position = [0.4, ground.HeightAt(0.4, 2.6) + 1.2, 2.6];
    return { scene, camera, rocks: placed, sunDirection: direction };
}

async function build(E, kind, extra) {
    if (kind === "analytic") return analytic(E, extra);
    if (kind === "interior") return interior(E, extra);
    if (kind === "meadow") return meadow(E, extra);
    return street(E, extra);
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
    const result = { ms, stats: JSON.parse(JSON.stringify(s.renderer.stats)), error: gl.getError(), warnings: [...(s.renderer.warnings ?? [])],
        layout: JSON.parse(JSON.stringify(s.renderer.localShadowLayout ?? [])),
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

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png" };
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(PAGE);
        return;
    }
    const [base, rest] = path.startsWith("/baseline/") ? [BASELINE, path.slice("/baseline".length)] : [ROOT, path];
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
function sideBySide(images, w, h) {
    const W = images.length * w + (images.length - 1) * 4, out = new Uint8Array(W * h * 4).fill(30);
    images.forEach((image, k) => { for (let y = 0; y < h; y++) out.set(image.subarray(y * w * 4, (y + 1) * w * 4), (y * W + k * (w + 4)) * 4); });
    return { pixels: out, width: W, height: h };
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? NaN; };
const luma = (p, k) => 0.2126 * p[k] + 0.7152 * p[k + 1] + 0.0722 * p[k + 2];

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
/** The world point on y = 0 under pixel (x, y) (bottom-left origin) of an orthographic top view. */
function groundPoint(inverse, x, y, width, height) {
    const ndc = [(x + 0.5) / width * 2 - 1, (y + 0.5) / height * 2 - 1];
    const point = z => { const v = [ndc[0], ndc[1], z, 1]; const o = [0, 1, 2, 3].map(r => inverse[r] * v[0] + inverse[4 + r] * v[1] + inverse[8 + r] * v[2] + inverse[12 + r] * v[3]); return o.slice(0, 3).map(c => c / o[3]); };
    const a = point(-1), b = point(1), t = a[1] / (a[1] - b[1]);
    return [a[0] + (b[0] - a[0]) * t, 0, a[2] + (b[2] - a[2]) * t];
}
/** Whether the segment p -> q crosses the box (slab test). */
function segmentHitsBox(p, q, box) {
    let t0 = 0, t1 = 1;
    for (let k = 0; k < 3; k++) {
        const d = q[k] - p[k], lo = box.c[k] - box.h[k], hi = box.c[k] + box.h[k];
        if (Math.abs(d) < 1e-12) { if (p[k] < lo || p[k] > hi) return false; continue; }
        let a = (lo - p[k]) / d, b = (hi - p[k]) / d;
        if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a); t1 = Math.min(t1, b);
        if (t0 > t1) return false;
    }
    return true;
}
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
const edges = (mask, width, height) => {
    const out = new Uint8Array(mask.length);
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (mask[i] && (!mask[i - 1] || !mask[i + 1] || !mask[i - width] || !mask[i + width])) out[i] = 1;
    }
    return out;
};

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

    console.log(`local-shadow-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. off = identical frames${BASELINE ? ` to the engine at ${BASELINE}` : " (no --baseline: hashes only)"}`);
        const modes = [["LDR + FXAA (default)", {}], ["HDR + bloom + FXAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }],
            ["MSAA", { aa: "msaa" }], ["LDR + ao", { ao: true }], ["HDR + TAA", { hdr: true, outputTransform: "aces-fit-srgb", aa: "taa" }],
            ["HDR + SSR + volumetric (local lights) + ao + decals", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, ssr: true, ao: true, volumetric: { density: 0.03, localLights: true } }]];
        const variants = [
            ["no castShadow light", { cast: false }, {}],
            ["castShadow lights, localShadows: false", { cast: true }, { localShadows: false }],
            ["castShadow lights, localShadows { enabled: false }", { cast: true }, { localShadows: { enabled: false } }],
            ["contactShadows false / { enabled: false } / intensity 0", { cast: false, contactLocal: true }, { contactShadows: { enabled: false } }],
        ];
        for (const [mode, options] of modes) {
            const decals = mode.includes("decals");
            for (const [variant, extra, own] of variants) {
                const hashes = [];
                for (const engine of BASELINE ? ["current", "baseline"] : ["current"]) {
                    const r = await frame({ engine, kind: "street", extra: { ...extra, decals }, options: engine === "baseline" ? options : { ...options, ...own } }, 3);
                    hashes.push(sha(r.pixels));
                }
                if (BASELINE) gate(`${mode}, ${variant}: = baseline engine`, hashes[0] === hashes[1], `sha256 ${hashes[0].slice(0, 16)} vs ${hashes[1].slice(0, 16)}`);
                else console.log(`    ${mode}, ${variant}: sha256 ${hashes[0].slice(0, 16)}`);
            }
        }
        if (BASELINE) {
            for (const contact of [false, null, { intensity: 0 }]) {
                const a = await frame({ kind: "street", extra: { cast: false }, options: { contactShadows: contact } }, 2);
                const b = await frame({ engine: "baseline", kind: "street", extra: { cast: false }, options: {} }, 2);
                gate(`contactShadows ${JSON.stringify(contact)}: = baseline engine`, sha(a.pixels) === sha(b.pixels), `${sha(a.pixels).slice(0, 16)} vs ${sha(b.pixels).slice(0, 16)}`);
            }
        }
    }

    /** Shadow masks of an analytic scene: rendered (ratio to the unshadowed frame < 0.5) and analytic, over the lit, evaluable pixels. */
    const analyticRun = async extra => {
        const size = 768;
        const on = await frame({ kind: "analytic", extra: { ...extra, cast: true }, width: size, height: size, options: { aa: "none" } }, 1);
        const off = await frame({ kind: "analytic", extra: { ...extra, cast: false }, width: size, height: size, options: { aa: "none" } }, 1);
        const inverse = invert(multiply(on.projection, on.view));
        const built = extra.light === "point" ? { light: [0, 1.4, 0], box: extra.box ?? { c: [1.1, 0.45, 0.25], h: [0.25, 0.45, 0.4] } }
            : extra.grazing ? { light: [-6, 0.9, 0], box: extra.box ?? { c: [0, 0.3, 0], h: [0.3, 0.3, 0.6] } }
                : { light: [-1.0, 4, 0.2], box: extra.box ?? { c: [0.4, 0.6, 0.3], h: [0.5, 0.6, 0.35] } };
        const valid = new Uint8Array(size * size), rendered = new Uint8Array(size * size), expected = new Uint8Array(size * size), darkened = new Uint8Array(size * size), base = new Uint8Array(size * size);
        const ratios = new Float32Array(size * size);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const i = y * size + x, k = i * 4;
            const p = groundPoint(inverse, x, y, size, size);
            const b = built.box;
            const top = Math.abs(p[0] - b.c[0]) <= b.h[0] + 0.01 && Math.abs(p[2] - b.c[2]) <= b.h[2] + 0.01;
            const ref = luma(off.pixels, k);
            if (top || ref < 20) continue;
            valid[i] = 1;
            const ratio = luma(on.pixels, k) / ref;
            ratios[i] = ratio;
            rendered[i] = ratio < 0.5 ? 1 : 0;
            darkened[i] = ratio < 0.9 ? 1 : 0;
            expected[i] = segmentHitsBox(p, built.light, b) ? 1 : 0;
            base[i] = Math.abs(p[0] - b.c[0]) <= b.h[0] + 0.05 && Math.abs(p[2] - b.c[2]) <= b.h[2] + 0.05 ? 1 : 0;
        }
        let both = 0, either = 0;
        for (let i = 0; i < valid.length; i++) if (valid[i]) { if (rendered[i] || expected[i]) either++; if (rendered[i] && expected[i]) both++; }
        // Edge error: each rendered edge pixel's distance to the analytic edge (both within valid pixels).
        const expectedEdge = edges(expected, size, size), renderedEdge = edges(rendered.map((v, i) => v && valid[i]), size, size);
        const toExpected = distanceTo(expectedEdge, size, size);
        // One shadow-map texel's footprint on the ground (px) at a point: texel size at its distance, stretched by 1 / cos(incidence).
        const mapSize = extra.size ?? 1024, pxWorld = 8 / size;
        const footprint = p => {
            const l = built.light, d = [l[0] - p[0], l[1] - p[1], l[2] - p[2]], length = Math.hypot(...d);
            let z, t;
            if (extra.light === "point") { z = Math.max(...d.map(Math.abs)); t = mapSize / (mapSize - 2 * (extra.filter === "pcss" ? 6 : 2)); }
            else { const axis = extra.grazing ? [1, -0.12, 0] : [0.27, -1, 0], n = Math.hypot(...axis); z = -(d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]) / n; t = Math.tan(extra.grazing ? 0.6 : 0.8) * (1 + 4 / mapSize); }
            return 2 * z * t / mapSize / (Math.abs(d[1]) / length) / pxWorld;
        };
        const errorsPx = [], errorsTexels = [];
        for (let i = 0; i < size * size; i++) if (renderedEdge[i] && valid[i]) {
            // Skip edges against the box top (excluded pixels): only the shadow's outline on the ground counts.
            const x = i % size, y = (i / size) | 0;
            let nearTop = false;
            for (let j = -2; j <= 2 && !nearTop; j++) for (let q = -2; q <= 2 && !nearTop; q++) { const n = (y + j) * size + x + q; if (n >= 0 && n < valid.length && !valid[n]) nearTop = true; }
            if (!nearTop) { errorsPx.push(toExpected[i]); errorsTexels.push(toExpected[i] / Math.max(footprint(groundPoint(inverse, x, y, size, size)), 1e-6)); }
        }
        // Acne (with the box out of the light: every pixel is lit): pixels darkened by 10%+; leak: shadow within 5 cm of the box's base drawn lit.
        let lit = 0, acne = 0, contact = 0, leak = 0, sphereLit = 0, sphereAcne = 0;
        if (extra.sphere) {
            // The sphere's own lit side (seen from above: its top cap), self-shadowed nowhere: darkened pixels are acne.
            const { c, r } = extra.sphere;
            for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
                const p = groundPoint(inverse, x, y, size, size), d = Math.hypot(p[0] - c[0], p[2] - c[2]);
                if (d > r * 0.97) continue;
                const k = (y * size + x) * 4, ref = luma(off.pixels, k);
                if (ref < 30) continue;
                sphereLit++;
                if (luma(on.pixels, k) < ref * 0.9) sphereAcne++;
            }
        }
        for (let i = 0; i < size * size; i++) {
            if (!valid[i]) continue;
            if (!expected[i]) { lit++; if (darkened[i]) acne++; }
            if (expected[i] && base[i]) { contact++; if (!rendered[i]) leak++; }
        }
        return { on, off, iou: both / Math.max(1, either), mean: errorsPx.reduce((a, b) => a + b, 0) / Math.max(1, errorsPx.length), p95: percentile(errorsPx, 0.95),
            texelsMean: errorsTexels.reduce((a, b) => a + b, 0) / Math.max(1, errorsTexels.length), texelsP95: percentile(errorsTexels, 0.95),
            sphereAcne: sphereAcne / Math.max(1, sphereLit), sphereLit,
            edgePixels: errorsPx.length, acne: acne / Math.max(1, lit), leak: leak / Math.max(1, contact), shadowPixels: expected.reduce((a, b) => a + b, 0), size, stats: on.stats, error: on.error };
    };

    if (SECTIONS.has(2)) {
        console.log("2. geometry against the analytic shadow (box over a plane, top view, 768², 1 px ≈ 1 cm)");
        for (const [name, extra] of [["spot, PCF, 1024", { light: "spot" }], ["spot, PCSS, 1024", { light: "spot", filter: "pcss" }], ["spot, PCF, 256", { light: "spot", size: 256 }],
            ["point, PCF, 1024 / face (shadow across -Y and +X)", { light: "point" }], ["point, PCSS, 512 / face", { light: "point", filter: "pcss", size: 512 }]]) {
            const r = await analyticRun(extra);
            const pcf = extra.filter !== "pcss" && (extra.size ?? 1024) >= 1024;
            const line = `IoU ${r.iou.toFixed(4)}, edge error mean ${r.mean.toFixed(2)} / p95 ${r.p95.toFixed(2)} px = ${r.texelsMean.toFixed(2)} / ${r.texelsP95.toFixed(2)} shadow texels (projected on the ground) over ${r.edgePixels} edge px (${r.shadowPixels} shadow px); tiles drawn ${r.stats.localShadows?.rendered}, GL error ${r.error}`;
            if (pcf) gate(name, r.iou >= 0.97 && r.texelsP95 <= 1.5 && r.error === 0, line);
            else console.log(`    ${name}: ${line} (informative: ${extra.filter === "pcss" ? "PCSS widens the edge on purpose" : "lower resolution"})`);
            await save(`analytic-${name.split(",")[0]}-${(extra.filter ?? "pcf")}-${extra.size ?? 1024}`, sideBySide([r.off.pixels, r.on.pixels], r.size, r.size).pixels, r.size * 2 + 4, r.size);
        }
    }

    if (SECTIONS.has(3)) {
        console.log("3. acne and peter-panning across the bias (spot, steep and grazing; PCF 1024)");
        const rows = [];
        const away = { c: [40, 0.5, 40], h: [0.3, 0.5, 0.3] };
        const DEFAULT_BIAS = 0.5, DEFAULT_NORMAL = 0.5;
        // A sphere (curved receiver) under the steep spot: its lit cap must not self-shadow.
        for (const [bias, normalBias] of [[0, 0], [0.25, 0], [0.5, 0], [0.5, 0.5], [1, 1]]) {
            const r = await analyticRun({ light: "spot", bias, normalBias, box: away, sphere: { c: [-0.8, 0.6, -1.2], r: 0.6 } });
            console.log(`    sphere receiver, bias ${bias.toFixed(2)} normalBias ${normalBias.toFixed(1)}: self-shadowed ${(r.sphereAcne * 100).toFixed(3)}% of ${r.sphereLit} lit sphere px`);
            if (bias === DEFAULT_BIAS && normalBias === DEFAULT_NORMAL) gate("defaults, sphere receiver", r.sphereAcne <= 0.001, `${(r.sphereAcne * 100).toFixed(3)}%`);
        }
        for (const grazing of [false, true]) for (const normalBias of [0, 0.5, 1]) for (const bias of [0, 0.25, 0.5, 1, 2, 4]) {
            const shadowed = await analyticRun({ light: "spot", grazing, bias, normalBias });
            const empty = await analyticRun({ light: "spot", grazing, bias, normalBias, box: away });
            rows.push({ grazing, bias, normalBias, acne: empty.acne, leak: shadowed.leak, iou: shadowed.iou, p95: shadowed.p95 });
            console.log(`    ${grazing ? "grazing 75-85°" : "steep 15°    "} bias ${bias.toFixed(2)} normalBias ${normalBias.toFixed(1)}: acne ${(empty.acne * 100).toFixed(3)}%, contact leak ${(shadowed.leak * 100).toFixed(2)}%, IoU ${shadowed.iou.toFixed(4)}, edge p95 ${shadowed.p95.toFixed(2)} px`);
        }
        for (const grazing of [false, true]) {
            const r = rows.find(row => row.grazing === grazing && row.bias === DEFAULT_BIAS && row.normalBias === DEFAULT_NORMAL);
            gate(`defaults (bias ${DEFAULT_BIAS}, normal bias ${DEFAULT_NORMAL}), ${grazing ? "grazing" : "steep"}`, r.acne <= 0.001 && r.leak <= 0.05, `acne ${(r.acne * 100).toFixed(3)}%, leak ${(r.leak * 100).toFixed(2)}%`);
        }
        const shadowed = await analyticRun({ light: "point" }), empty = await analyticRun({ light: "point", box: away });
        gate("defaults, point light", empty.acne <= 0.001 && shadowed.leak <= 0.05, `acne ${(empty.acne * 100).toFixed(3)}%, leak ${(shadowed.leak * 100).toFixed(2)}%`);
    }

    if (SECTIONS.has(4)) {
        console.log("4. cache: tiles drawn only when something in range moves");
        const id = await open({ kind: "analytic", extra: { light: "point" }, options: { aa: "none" } });
        const s1 = await step(id, { read: false }), s2 = await step(id, { read: false }), s3 = await step(id, { read: true });
        gate("static: drawn once", s1.stats.localShadows.rendered === 6 && s2.stats.localShadows.rendered === 0 && s3.stats.localShadows.cached === 6,
            `frame 1 drew ${s1.stats.localShadows.rendered} tiles (${s1.stats.localShadows.casters} caster draws), frame 2 ${s2.stats.localShadows.rendered}, frame 3 ${s3.stats.localShadows.rendered} (cached ${s3.stats.localShadows.cached})`);
        const fresh = await frame({ kind: "analytic", extra: { light: "point" }, options: { aa: "none" } }, 1);
        gate("cached frame = fresh renderer's frame", sha(bytes(s3.pixels)) === sha(fresh.pixels), `${sha(bytes(s3.pixels)).slice(0, 16)} vs ${sha(fresh.pixels).slice(0, 16)}`);
        const m1 = await step(id, { update: { move: [1.3, 0.45, 0.25] }, read: false });
        const m2 = await step(id, { read: false });
        gate("box moves in range: only its faces", m1.stats.localShadows.rendered >= 1 && m1.stats.localShadows.rendered <= 3 && m2.stats.localShadows.rendered === 0,
            `moved: ${m1.stats.localShadows.rendered} of 6 faces drawn; next frame ${m2.stats.localShadows.rendered}`);
        const f1 = await step(id, { update: { far: [31, 0.5, 30] }, read: false });
        gate("box moves out of every range: nothing drawn", f1.stats.localShadows.rendered === 0, `${f1.stats.localShadows.rendered} tiles drawn`);
        const l1 = await step(id, { update: { moveLight: [0.05, 1.4, 0] }, read: true });
        gate("light moves: its tiles drawn", l1.stats.localShadows.rendered === 6, `${l1.stats.localShadows.rendered} tiles drawn`);
        const movedFresh = await frame({ kind: "analytic", extra: { light: "point" }, options: { aa: "none" } }, 1, { move: [1.3, 0.45, 0.25], far: [31, 0.5, 30], moveLight: [0.05, 1.4, 0] });
        gate("after the updates = a fresh renderer's frame", sha(bytes(l1.pixels)) === sha(movedFresh.pixels), `${sha(bytes(l1.pixels)).slice(0, 16)} vs ${sha(movedFresh.pixels).slice(0, 16)}`);
        await close(id);
        const always = await open({ kind: "analytic", extra: { light: "spot", update: "always" }, options: { aa: "none" } });
        const a = [];
        for (let i = 0; i < 3; i++) a.push((await step(always, { read: false })).stats.localShadows.rendered);
        await close(always);
        gate("shadowUpdate \"always\": every frame", a.every(v => v === 1), `drawn per frame ${a.join(", ")}`);
        // The street: 6 lamps + 2 neon points, static: frame 2 draws nothing; moving a crate redraws the tiles that see it.
        const street = await open({ kind: "street", options: {} });
        const t1 = await step(street, { read: false }), t2 = await step(street, { read: false });
        const t3 = await step(street, { update: { move: [-4.0, 0.56, -4.2] }, read: false });
        await close(street);
        gate("street: static, then one crate moves", t2.stats.localShadows.rendered === 0 && t3.stats.localShadows.rendered > 0 && t3.stats.localShadows.rendered < t1.stats.localShadows.rendered,
            `frame 1 ${t1.stats.localShadows.rendered} tiles / ${t1.stats.localShadows.casters} caster draws, frame 2 ${t2.stats.localShadows.rendered}, crate moved: ${t3.stats.localShadows.rendered} tiles / ${t3.stats.localShadows.casters} draws`);
    }

    if (SECTIONS.has(5)) {
        console.log("5. budget and priority");
        const r = await frame({ kind: "street", extra: { lamps: 12, neon: false, view: "wide" }, options: { localShadows: { maxLights: 8 } } }, 1);
        const lights = r.layout;
        const camera = r.position;
        const distance = l => Math.hypot(l.position[0] - camera[0], l.position[1] - camera[1], l.position[2] - camera[2]);
        const chosen = lights.map(distance).sort((a, b) => a - b);
        const allDistances = Array.from({ length: 12 }, (_, i) => Math.hypot((i - 5.5) * 7 - camera[0], 4.9 - camera[1], -2.3 - camera[2])).sort((a, b) => a - b);
        const nearest = allDistances.slice(0, 8);
        gate("12 shadowed lamps, maxLights 8: the 8 largest on screen", r.stats.localShadows.lights === 8 && r.stats.localShadows.candidates >= 8 && chosen.every((d, i) => Math.abs(d - nearest[i]) < 1e-3),
            `records ${r.stats.localShadows.lights} of ${r.stats.localShadows.candidates} in view (12 cast); distances ${chosen.map(d => d.toFixed(1)).join(", ")}; sizes ${lights.map(l => l.size).join(", ")}`);
        const sizes = lights.map(l => [distance(l), l.size]).sort((a, b) => a[0] - b[0]);
        let monotonic = true;
        for (let i = 1; i < sizes.length; i++) if (sizes[i][1] > sizes[i - 1][1]) monotonic = false;
        gate("tile size falls with distance", monotonic, sizes.map(([d, s]) => `${d.toFixed(1)} m → ${s}`).join(", "));
        const packed = await frame({ kind: "interior", extra: {}, options: { localShadows: { atlasSize: 1024 } } }, 1);
        const many = await frame({ kind: "street", extra: { lamps: 0, neon: true }, options: { localShadows: { atlasSize: 512 } } }, 1);
        gate("tiles fit the atlas (halved when needed)", packed.stats.localShadows.texels <= 1024 * 1024 && many.stats.localShadows.texels <= 512 * 512,
            `interior point 1024 requested in a 1024² atlas: ${packed.layout.map(l => l.size).join(", ")} (${packed.stats.localShadows.texels} texels); 2 neon points in 512²: ${many.layout.map(l => l.size).join(", ")} (${many.stats.localShadows.texels})`);
    }

    if (SECTIONS.has(6)) {
        console.log("6. works with HDR + TAA, volumetric fog, decals, layered terrain + AO, grass / foliage, instancing");
        const taaOptions = { hdr: true, outputTransform: "aces-fit-srgb", aa: "taa", bloom: true };
        const id = await open({ kind: "street", extra: { decals: true }, options: taaOptions });
        const results = [];
        for (let i = 0; i < 17; i++) results.push(await step(id, { read: i >= 15 }));
        await close(id);
        const last = bytes(results[16].pixels), before = bytes(results[15].pixels);
        let flicker = 0;
        for (let p = 0; p < WIDTH * HEIGHT; p++) flicker += Math.abs(luma(last, p * 4) - luma(before, p * 4)) / 255;
        gate("HDR + TAA + decals, still camera", results.every(r => r.error === 0) && flicker / (WIDTH * HEIGHT) < 0.002, `mean last-frame change ${(flicker / (WIDTH * HEIGHT)).toFixed(5)}, GL errors ${results.filter(r => r.error).length}`);
        await save("street-taa", last);
        const fogOptions = { hdr: true, outputTransform: "aces-fit-srgb", volumetric: { density: 0.05, localLights: true, lightScattering: 2 } };
        const fogOn = await frame({ kind: "street", extra: { view: "close" }, options: fogOptions }, 2);
        const fogOff = await frame({ kind: "street", extra: { view: "close", cast: false }, options: fogOptions }, 2);
        const fogPlain = await frame({ kind: "street", extra: { view: "close" }, options: { hdr: true, outputTransform: "aces-fit-srgb" } }, 2);
        let fogDiff = 0;
        for (let p = 0; p < WIDTH * HEIGHT; p++) if (Math.abs(luma(fogOn.pixels, p * 4) - luma(fogOff.pixels, p * 4)) > 4) fogDiff++;
        gate("volumetric fog with local lights: shadowed shafts", fogOn.error === 0 && fogDiff > WIDTH * HEIGHT * 0.02, `${fogDiff} px differ from the fog without local shadows; GL error ${fogOn.error}`);
        await save("fog-shafts", sideBySide([fogOff.pixels, fogOn.pixels], WIDTH, HEIGHT).pixels, WIDTH * 2 + 4, HEIGHT);
        void fogPlain;
        const terrain = await frame({ kind: "meadow", extra: { terrain: true }, options: { ao: true, contactShadows: true } }, 2);
        gate("layered terrain + grass + AO + contact shadows", terrain.error === 0, `GL error ${terrain.error}, contact ${JSON.stringify(terrain.stats.contactShadows)}, warnings ${JSON.stringify(terrain.warnings).slice(0, 240)}`);
        const tufts = await frame({ kind: "meadow", extra: {}, options: { contactShadows: true, hdr: true, aa: "taa", outputTransform: "aces-fit-srgb" } }, 4);
        gate("FoliageMaterial tufts (alpha test, instanced) + HDR + TAA + contact", tufts.error === 0, `GL error ${tufts.error}`);
    }

    if (SECTIONS.has(7)) {
        console.log("7. contact shadows");
        const off = await frame({ kind: "meadow", extra: { grass: false }, options: { aa: "none" } }, 1);
        const on = await frame({ kind: "meadow", extra: { grass: false }, options: { aa: "none", contactShadows: true } }, 1);
        let darker = 0;
        for (let p = 0; p < WIDTH * HEIGHT; p++) if (luma(on.pixels, p * 4) < luma(off.pixels, p * 4) * 0.9) darker++;
        gate("rocks: contact shading added", on.error === 0 && darker > 500, `${darker} px darkened by 10%+ (stats ${JSON.stringify(on.stats.contactShadows)})`);
        await save("contact-rocks", sideBySide([off.pixels, on.pixels], WIDTH, HEIGHT).pixels, WIDTH * 2 + 4, HEIGHT);
        for (const sun of [60, 30, 15]) {
            const a = await frame({ kind: "meadow", extra: { plane: true, sun }, options: { aa: "none" } }, 1);
            const b = await frame({ kind: "meadow", extra: { plane: true, sun }, options: { aa: "none", contactShadows: true } }, 1);
            let wrong = 0, ground = 0;
            for (let p = 0; p < WIDTH * HEIGHT; p++) { const l = luma(a.pixels, p * 4); if (l < 5) continue; ground++; if (luma(b.pixels, p * 4) < l * 0.97) wrong++; }
            gate(`flat plane, sun ${sun}°: no false contact`, wrong / ground <= 0.001, `${(wrong / ground * 100).toFixed(3)}% of ${ground} px darkened by 3%+`);
        }
        // Stability: the last-frame change of a still camera, with and without contact shadows (the
        // grass tufts' hashed alpha moves under TAA by itself).
        const change = async contactShadows => {
            const id = await open({ kind: "meadow", extra: {}, options: { contactShadows, hdr: true, aa: "taa", outputTransform: "aces-fit-srgb" } });
            const results = [];
            for (let i = 0; i < 17; i++) results.push(await step(id, { read: i >= 15 }));
            await close(id);
            const last = bytes(results[16].pixels), before = bytes(results[15].pixels);
            let flicker = 0;
            for (let p = 0; p < WIDTH * HEIGHT; p++) flicker += Math.abs(luma(last, p * 4) - luma(before, p * 4)) / 255;
            return flicker / (WIDTH * HEIGHT);
        };
        const withContact = await change(true), without = await change(null);
        gate("HDR + TAA: stable (contact adds ≤ 0.0005)", withContact - without <= 0.0005, `mean last-frame change ${withContact.toFixed(5)} with, ${without.toFixed(5)} without contact shadows`);
    }

    if (SECTIONS.has(8)) {
        console.log("8. cost (SwiftShader, relative only): median of 5 frames, street HDR + FXAA");
        const options = { hdr: true, outputTransform: "aces-fit-srgb" };
        let base = 0;
        for (const [name, extra, own] of [["no local shadows", { cast: false, lamps: 4, neon: true }, {}],
            ["4 spots, cached", { lamps: 4, neon: false }, {}], ["4 spots, redrawn every frame", { lamps: 4, neon: false, update: "always" }, {}],
            ["2 points, cached", { lamps: 0, neon: true }, {}], ["2 points, redrawn every frame", { lamps: 0, neon: true, update: "always" }, {}],
            ["4 spots + 2 points, PCSS-free, cached", { lamps: 4, neon: true }, {}],
            ["no local shadows + contact shadows", { cast: false, lamps: 4, neon: true }, { contactShadows: true }]]) {
            const id = await open({ kind: "street", extra, options: { ...options, ...own } });
            const ms = [], cpu = [];
            let last;
            for (let i = 0; i < 7; i++) { last = await step(id, { read: false }); if (i >= 2) { ms.push(last.ms); cpu.push(last.stats.localShadows?.ms ?? 0); } }
            await close(id);
            const m = median(ms);
            if (!base) base = m;
            console.log(`    ${name.padEnd(40)}: ${m.toFixed(1)} ms (${(m / base).toFixed(2)}×), local-shadow CPU ${median(cpu).toFixed(2)} ms, ${JSON.stringify(last.stats.localShadows ?? {})}`);
        }
    }

    if (SECTIONS.has(9) && OUT) {
        console.log(`9. screenshots (${SCALE}× ${WIDTH}×${HEIGHT}) to ${OUT}`);
        const W = WIDTH * SCALE, H = HEIGHT * SCALE;
        const options = { hdr: true, outputTransform: "aces-fit-srgb", bloom: { intensity: 0.3 }, ao: true, aa: "taa" };
        for (const [name, kind, extra, own] of [["street", "street", {}, {}], ["street-close", "street", { view: "close" }, {}],
            ["interior", "interior", {}, {}], ["interior-pcss", "interior", { filter: "pcss" }, {}]]) {
            const before = await frame({ kind, extra: { ...extra, cast: false }, options: { ...options, ...own }, width: W, height: H }, 10);
            const after = await frame({ kind, extra, options: { ...options, ...own }, width: W, height: H }, 10);
            await save(`${name}-before`, before.pixels, W, H);
            await save(`${name}-after`, after.pixels, W, H);
        }
        for (const [name, extra] of [["contact-grass-rocks", {}], ["contact-terrain-grass", { terrain: true }]]) {
            const before = await frame({ kind: "meadow", extra, options: { ...options }, width: W, height: H }, 10);
            const after = await frame({ kind: "meadow", extra, options: { ...options, contactShadows: true }, width: W, height: H }, 10);
            await save(`${name}-before`, before.pixels, W, H);
            await save(`${name}-after`, after.pixels, W, H);
        }
    }
    if (errors.length) gate("page errors", false, errors.slice(0, 5).join(" | "));
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "local-shadow-check: FAILED" : "local-shadow-check: all gates passed");
process.exit(failed ? 1 : 0);
