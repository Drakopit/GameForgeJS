// Real-browser checks of AAA-10 (water 3): flow maps, a river along a spline, a waterfall, wet banks.
//
//   node scripts/water3-check.mjs [--size 960x540] [--baseline <engine dir>] [--out dir] [--scale 2]
//                                 [--assets dir] [--sections 1,2,3,4,5,6,7,8,9]   (npm run check:water3)
//
// 1. Off = identical: with `--baseline` (the engine before AAA-10, e.g. `git archive origin/master
//    src`), a valley with a Water3D lake on a layered terrain in LDR + FXAA (the default), HDR + bloom
//    + FXAA, MSAA, HDR + TAA, and HDR + SSR + volumetric fog + AO + a decal + a shadowed spot light:
//    without AAA-10, and with its options left off (a Water3D with flow options but no flow map, a
//    terrain with a `wetBand` but no water to follow): frames byte-identical (SHA-256).
// 2. Flow direction: a river along an S-bend and a lake with a vortex flow map, seen from straight
//    above (orthographic), two frames 0.2 s apart; block matching (48 px patches, ±12 px, sub-pixel)
//    on the river's centre line / the vortex ring gives the pattern's motion, against the spline's
//    tangent / the map's flow. Gate: p95 angle ≤ 15°.
// 3. No pulsing: the high-pass luma energy of a patch of the river over two phase periods (24
//    frames): coefficient of variation with the energy-preserving blend (`flowEnergy`) against the
//    plain linear blend. Gate: CV ≤ 0.1 and below the linear blend's.
// 4. River mesh: chunk seams shared bit for bit (gap 0), every interior edge shared by two
//    triangles, ring-to-ring normal turn; bank conform: the carved terrain at the water's edge
//    against the water level (both banks, every ring). Gate: seam gap 0, p95 |Δ| ≤ 5 cm.
// 5. Wet band width: a flat terrain at the river's level, seen from above under ambient light only,
//    bands of 1, 2 and 4 m (no edge noise): the darkening across the bank against the CPU twin
//    (`WetBandAmount`), and where it crosses 50%. Gate: |d50 − width / 2| ≤ 0.15 m, max |Δw| ≤ 0.1;
//    the same with a layered terrain and with a puddle decal over the band (GL errors 0).
// 6. TAA smear: the river's rapid and a waterfall, HDR + TAA, still camera then a dolly, the clock
//    running 1/60 s a frame: mean |ΔL| over the moving water against the same frame without TAA,
//    with `flowReactive` 0 against the defaults. Gate: the reactive mark lowers it.
// 7. Works with: HDR + TAA + SSR + a reflection probe + volumetric fog + AO + a shadowed spot light
//    over the river + a puddle decal on the wet band + layered terrain + the waterfall's mist (soft
//    particles): GL errors 0, no renderer warnings, still frame stable.
// 8. Cost (SwiftShader: relative only): median frame time of the valley with the Water3D lake, the
//    river (flow), + wet band, + waterfall with mist.
// 9. Screenshots (--out, at --scale× the size): the river bend with foam, the waterfall with its
//    pool and mist, wet banks before / after. `--assets` (not committed): Poly Haven CC0 maps
//    `aerial_grass_rock`, `brown_mud_leaves_01`, `rock_face`, `coast_sand_rocks_02` (`*_diff_1k.jpg`,
//    `*_nor_gl_1k.jpg`, `*_arm_1k.jpg`) and the HDRI `kloofendal_48d_partly_cloudy_puresky_1k.hdr`.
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
const [WIDTH, HEIGHT] = option("size", "960x540").split("x").map(Number);
const BASELINE = option("baseline", null) ? resolve(option("baseline")) : null;
const OUT = option("out", null);
const ASSETS = option("assets", null) ? resolve(option("assets")) : null;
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
    console.log("water3-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as AAA10 from "/src/3d/index.js";
const engines = { current: AAA10 };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");

const T = (E, position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
function random(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function valueNoise(seed) {
    const next = random(seed), grid = Array.from({ length: 64 * 64 }, next);
    const at = (x, y) => grid[(((y % 64) + 64) % 64) * 64 + (((x % 64) + 64) % 64)];
    return (x, y) => {
        const i = Math.floor(x), j = Math.floor(y), fu = x - i, fv = y - j;
        const s = fu * fu * (3 - 2 * fu), t = fv * fv * (3 - 2 * fv);
        return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
    };
}
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const canvasOf = (width, height, paint) => { const c = document.createElement("canvas"); c.width = width; c.height = height; paint(c.getContext("2d")); return c; };

// CC0 maps (screenshots only): /assets/<name>_<kind>_1k.jpg (images cached; a Texture per session).
const cache = new Map();
async function image(E, name, colorSpace) {
    const file = (window.assetFiles ?? []).find(item => item === name);
    if (!file) return null;
    if (!cache.has(name)) cache.set(name, new Promise(done => {
        const img = new Image();
        img.onload = () => done(img);
        img.onerror = () => done(null);
        img.src = "/assets/" + file;
    }));
    const img = await cache.get(name);
    return img ? new E.Texture(img, { colorSpace }) : null;
}
async function textures(E) {
    if (!(window.assetFiles ?? []).length) return null;
    const set = async id => ({ albedo: await image(E, id + "_diff_1k.jpg", "srgb"), normal: await image(E, id + "_nor_gl_1k.jpg", "linear"), packed: await image(E, id + "_arm_1k.jpg", "linear") });
    const hdr = (window.assetFiles ?? []).find(item => item.endsWith(".hdr"));
    return { grass: await set("aerial_grass_rock"), mud: await set("brown_mud_leaves_01"), rock: await set("rock_face"), sand: await set("coast_sand_rocks_02"),
        sky: hdr ? await E.LoadRadiance("/assets/" + hdr) : null };
}

// The valley: the river's level, centre line and the terrain around it.
const level = x => x < 18 ? 2 - 0.015 * x : x < 24 ? 2 - 0.015 * 18 - (3.3 * (x - 18)) / 6 : 2 - 0.015 * 18 - 3.3 - 0.015 * (x - 24);
const zc = x => 8 * Math.sin(x / 18);
const RIVER_X = [-75, -60, -45, -30, -15, 0, 10, 17, 25, 35, 50, 65, 80];
const riverPoints = () => RIVER_X.map((x, k) => ({ position: [x, level(x), zc(x)], width: [7, 7, 8, 9, 8, 7, 6, 5.5, 6, 7, 8, 8, 8][k] }));

/** Terrain heights (metres; heightScale 1) and splat around the river. */
function valleyTerrain(E, { size = 160, resolution = 321, layered = false, tex = null, band = null, flatLevel = null, carve = true, wetDistances = false }) {
    const noise = valueNoise(3), data = new Float32Array(resolution * resolution), splat = new Uint8Array(resolution * resolution * 4);
    for (let j = 0; j < resolution; j++) for (let i = 0; i < resolution; i++) {
        const x = -size / 2 + (size * i) / (resolution - 1), z = -size / 2 + (size * j) / (resolution - 1);
        const d = Math.abs(z - zc(x));
        const hills = 7 * (1 - Math.exp(-(d * d) / (2 * 16 * 16))) + 1.2 * (noise(x / 9, z / 9) - 0.5) + 0.5 * (noise(x / 3, z / 3) - 0.5) * Math.min(1, d / 10);
        const h = flatLevel ?? level(Math.max(-80, Math.min(80, x))) + 0.6 + hills;
        data[j * resolution + i] = h;
        const k = (j * resolution + i) * 4;
        const mud = Math.max(0, 1 - Math.max(0, d - 4) / 5), sand = d < 4.5 ? 1 : 0;
        splat[k] = 255 * (1 - mud); splat[k + 1] = 255 * mud * (1 - sand); splat[k + 2] = 0; splat[k + 3] = 255 * sand;
    }
    const layers = [
        { color: [0.25, 0.33, 0.12], roughness: 0.95, tiling: 6 },
        { color: [0.24, 0.18, 0.12], roughness: 0.9, tiling: 4 },
        { color: [0.34, 0.32, 0.3], roughness: 0.85, tiling: 8, ...(layered ? { rules: { slope: [28, 90] }, triplanar: 40 } : {}) },
        { color: [0.38, 0.34, 0.27], roughness: 0.8, tiling: 3 },
    ];
    const ids = ["grass", "mud", "rock", "sand"];
    const textures = tex ? ids.map(id => tex[id]?.albedo ?? null) : [];
    const layerMaps = tex && layered ? ids.map(id => ({ normal: tex[id]?.normal ?? null, packed: tex[id]?.packed ?? null })) : [];
    if (tex) layers.forEach(layer => { layer.color = [1, 1, 1]; });
    return new E.Terrain3D({ size: [size, size], heightScale: 1, heights: { width: resolution, height: resolution, data }, splat: { width: resolution, height: resolution, channels: 4, bitDepth: 8, data: splat },
        layers, textures, layerMaps, chunkSize: 64, ...(layered ? { heightBlend: 4 } : {}), ...(band ?? {}),
        modifiers: carve ? [{ type: "carveRiver", path: "river", bank: 3, bankSlope: 0.3 }] : [] });
}

function lights(E, scene, { sun = true, sky = null, ibl = true } = {}) {
    scene.sky = sky ? new E.Sky({ type: "equirect", exposure: 0.6, params: { image: sky } }) : new E.Sky({ type: "gradient", params: { zenith: [0.18, 0.35, 0.7], horizon: [0.7, 0.78, 0.85], ground: [0.3, 0.28, 0.25] } });
    if (ibl) scene.Add(new E.EnvironmentLight({ source: "sky", size: 32, levels: 5, intensity: sky ? 0.7 : 0.5 }));
    if (sun) scene.Add(new E.DirectionalLight({ direction: [-0.45, -0.8, -0.35], intensity: 1.8, color: [1, 0.95, 0.85], castShadow: true, shadowMapSize: 2048, shadowDistance: 70 }));
    scene.Add(new E.HemisphereLight({ intensity: 0.25 }));
}

/**
 * The valley. extra.mode: "lake" (master's: a Water3D lake on the terrain, no river), "river" (AAA-10:
 * the river along the S-bend, carved, optional wet band, waterfall). extra.offOptions: AAA-10's options
 * left off (flow options without a flow map, a band with no water).
 */
async function valley(E, extra) {
    const tex = extra.textures ? await textures(E) : null;
    const scene = new E.Scene3D({ backgroundColor: [0.6, 0.72, 0.85, 1] });
    lights(E, scene, { sky: tex?.sky ?? null });
    scene.fog = { mode: "exp", color: [0.62, 0.7, 0.8], near: 0, density: 0.0025 };
    const river = extra.mode === "river";
    const band = extra.band ? { wetBand: extra.band, wetBandHeight: extra.bandHeight ?? 1.2, wetDarken: extra.darken ?? 0.5, wetRoughness: extra.wetRoughness ?? 0.55, wetBreakup: 0.8 } : extra.offOptions ? { wetBand: 2, wetSources: ["none"] } : null;
    const path = new E.Path3D({ points: riverPoints(), width: 7, name: "river" });
    const terrain = valleyTerrain(E, { layered: Boolean(extra.layered), tex: extra.layered || tex ? tex : null, band, carve: river });
    if (river && terrain.SetModifiers) terrain.SetModifiers(terrain.modifiers, { paths: id => (id === "river" ? path : null) });
    let water = null, falls = null, mist = null;
    const objects = [...terrain.meshes];
    if (river) {
        water = new E.River3D({ path, depth: 1.3, depths: [1, 1.2, 1.5, 1.8, 1.4, 1.2, 1, 0.8, 1.6, 1.4, 1.2, 1.2, 1.2], speed: 1.1, foamDepth: 0.3,
            ...(extra.flowEnergy === false ? { flowEnergy: false } : {}), ...(extra.reactive !== undefined ? { flowReactive: extra.reactive } : {}),
            foam: 0.7, step: 0.75, across: 10 });
        objects.push(...water.meshes);
        // Path3D + River's terrain carving already applied (the path's river is set now: re-evaluate).
        terrain.SetModifiers(terrain.modifiers, { paths: id => (id === "river" ? path : null) });
        if (extra.falls) {
            falls = new E.Waterfall3D({ width: 5, height: 6, lipSpeed: 1.6, poolRadius: 4.5, mist: 0.7, transform: T(E, [-10, level(-10) + 6.2, zc(-10) + 13], [1, 1, 1], [0, Math.PI, 0]),
                ...(extra.reactive !== undefined ? { flowReactive: extra.reactive } : {}) });
            objects.push(...falls.meshes);
            const cliff = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.32, 0.3, 0.28, 1], roughness: 0.85, albedoMap: tex?.rock?.albedo ?? null, normalMap: tex?.rock?.normal ?? null, uvScale: [3, 3] });
            objects.push(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: cliff, transform: T(E, [-10, level(-10) + 2, zc(-10) + 15.2], [12, 9, 4]) }));
            if (extra.mist && E.Particles3D) {
                mist = E.Particles3D(scene, falls.mistSettings, { target: () => falls.impact });
                mist.renderer.OnStart?.();
                mist.Seek(4);
            }
        }
        if (terrain.SetWetBand && extra.band) terrain.SetWetBand([water, ...(falls ? [falls] : [])]);
    } else {
        const lake = new E.Water3D({ size: [60, 30], absorption: 0.9, refraction: 0.25, transform: T(E, [-20, level(-20) + 0.3, zc(-20)]),
            ...(extra.offOptions ? { flowMap: "", flowPhase: 3, foamDepth: 0.4, flowReactive: 0.9 } : {}) });
        objects.push(lake.mesh);
        if (extra.offOptions && terrain.SetWetBand) terrain.SetWetBand([]);
    }
    // Rocks in the stream (depth foam) and on the banks.
    const rockMaterial = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.4, 0.38, 0.36, 1], roughness: 0.8, albedoMap: tex?.rock?.albedo ?? null, normalMap: tex?.rock?.normal ?? null });
    for (const [x, dz, s] of [[-38, 1.5, 1.1], [-26, -2, 0.8], [-6, 2.2, 1.3], [6, -1, 0.9], [40, 1.8, 1.2], [-52, -6, 2]]) {
        objects.push(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(1, 16, 12), material: rockMaterial, transform: T(E, [x, level(x) - 0.2, zc(x) + dz], [s * 1.3, s, s]) }));
    }
    for (const mesh of objects) scene.Add(mesh);
    if (extra.decal && E.Decal3D) scene.Add(new E.Decal3D({ position: [-20, level(-20) + 1, zc(-20) + 6.5], size: [3, 2, 2], flatten: true, roughness: 0, color: [0.3, 0.3, 0.32], opacity: 0.9 }));
    if (extra.spot) scene.Add(new E.SpotLight({ position: [-14, level(-14) + 6, zc(-14) - 4], direction: [0.3, -1, 0.4], range: 18, intensity: 3, color: [1, 0.85, 0.6], castShadow: true }));
    if (extra.probe && E.ReflectionProbe) scene.Add(new E.ReflectionProbe({ position: [-15, level(-15) + 2, zc(-15)], size: [30, 10, 24], resolution: 32 }));
    const view = extra.view ?? "bend";
    const camera = view === "falls"
        ? new E.PerspectiveCamera({ position: [-4, level(-10) + 4.5, zc(-10) - 6], target: [-10, level(-10) + 3, zc(-10) + 12], fov: 55, near: 0.1, far: 400 })
        : view === "rapid"
            ? new E.PerspectiveCamera({ position: [30, level(30) + 3.5, zc(30) - 9], target: [20, level(20) - 1, zc(20)], fov: 50, near: 0.1, far: 400 })
            : view === "bank"
                ? new E.PerspectiveCamera({ position: [-24, level(-24) + 7, zc(-24) - 11], target: [-16, level(-16) - 0.5, zc(-16) + 1], fov: 50, near: 0.1, far: 400 })
                : new E.PerspectiveCamera({ position: [6, level(6) + 15, -19], target: [27, level(27) - 1, zc(27) + 2], fov: 55, near: 0.1, far: 400 });
    let clock = extra.time ?? 2.25;
    const setTime = t => { for (const mesh of scene.objects) if (mesh.material?.isWaterMaterial) mesh.material.time = t; };
    setTime(clock);
    const apply = update => {
        if (update.time !== undefined) setTime(clock = update.time);
        if (update.advance) setTime(clock += update.advance);
        if (update.dolly) { camera.position = camera.position.map((v, k) => v + update.dolly[k]); camera.target = camera.target.map((v, k) => v + update.dolly[k]); }
        if (update.hideWater) for (const mesh of scene.objects) if (mesh.material?.isWaterMaterial) mesh.visible = false;
        if (mist && update.advance) mist.OnUpdate(update.advance);
    };
    return { scene, camera, apply, terrain, river: water, falls, path };
}

/** The S-bend river (or the vortex lake) alone over a dark plane, from straight above. */
function flat(E, extra) {
    const scene = new E.Scene3D({ backgroundColor: [0, 0, 0, 1] });
    scene.Add(new E.DirectionalLight({ direction: [-0.6, -0.5, -0.3], intensity: 2.5 }));
    scene.Add(new E.AmbientLight({ intensity: 0.15 }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(200, 200), material: new E.StandardMaterial({ albedoColor: [0.05, 0.05, 0.05, 1] }), transform: T(E, [0, -0.4, 0]) }));
    let water, path = null;
    if (extra.kind === "vortex") {
        const size = 128;
        const map = canvasOf(size, size, g => {
            const img = g.createImageData(size, size);
            for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
                // u along +x, v along +z (the plane's UV); flow = counter-clockwise seen from above, unit at the ring.
                const u = (x + 0.5) / size - 0.5, v = (y + 0.5) / size - 0.5, r = Math.hypot(u, v) || 1;
                const fx = -v / r, fz = u / r;
                const k = (y * size + x) * 4;
                img.data[k] = 128 + 120 * fx; img.data[k + 1] = 128 + 120 * fz; img.data[k + 2] = 0; img.data[k + 3] = 255;
            }
            g.putImageData(img, 0, 0);
        });
        const texture = new E.Texture(map, { colorSpace: "linear", flipY: false });
        water = new E.Water3D({ size: [40, 40], subdivision: 8, style: "lake", speed: 1.2, scale: 1.4, ripple: 0.8, foam: 0, banks: [0, 0] });
        water.material.flowMap = texture;
        scene.Add(water.mesh);
        water.flowTexture = texture;
    } else {
        const points = Array.from({ length: 9 }, (_, k) => { const x = -40 + k * 10; return [x, 0, 8 * Math.sin(x / 12)]; });
        path = new E.Path3D({ points, width: 8 });
        water = new E.River3D({ path, speed: 1.2, slopeSpeed: 0, scale: 1.4, ripple: 0.8, foam: 0, overlap: 0.5, step: 0.5, across: 12, ...(extra.flowEnergy === false ? { flowEnergy: false } : {}) });
        for (const mesh of water.meshes) scene.Add(mesh);
    }
    const camera = new E.OrthographicCamera({ viewHeight: extra.viewHeight ?? 24, position: [extra.cx ?? 0, 60, extra.cz ?? 0], target: [extra.cx ?? 0, 0, extra.cz ?? 0], up: [0, 0, -1], near: 1, far: 200 });
    const setTime = t => { for (const mesh of scene.objects) if (mesh.material?.isWaterMaterial) mesh.material.time = t; };
    setTime(extra.time ?? 1);
    return { scene, camera, apply: update => { if (update.time !== undefined) setTime(update.time); }, river: water, path };
}

/** A flat terrain at the river's level under ambient light, from above (the wet band's width). */
function bank(E, extra) {
    const scene = new E.Scene3D({ backgroundColor: [0, 0, 0, 1] });
    scene.Add(new E.AmbientLight({ intensity: 1 }));
    const path = new E.Path3D({ points: [[-30, 0, 0], [30, 0, 0]], width: 6 });
    const river = new E.River3D({ path, overlap: 0 });
    const terrain = new E.Terrain3D({ size: [40, 24], resolution: extra.resolution ?? 161, heightScale: 1, layers: [{ color: [0.5, 0.5, 0.5], roughness: 0.9, ...(extra.layered ? { rules: { slope: [60, 90] } } : {}) }, { color: [0.5, 0.5, 0.5], roughness: 0.9 }],
        ...(extra.layered ? { heightBlend: 2 } : {}), wetBand: extra.width ?? 2, wetBandHeight: 1, wetDarken: 0.5, wetRoughness: 0.9, wetBreakup: 0 });
    terrain.SetWetBand(extra.dry ? [] : [river]);
    for (const mesh of terrain.meshes) scene.Add(mesh);
    if (extra.decal) scene.Add(new E.Decal3D({ position: [6, 0, 4.5], size: [2, 2, 2], flatten: true, roughness: 0, color: [0.2, 0.2, 0.2], opacity: 1 }));
    const camera = new E.OrthographicCamera({ viewHeight: 12, position: [0, 30, 6], target: [0, 0, 6], up: [0, 0, -1], near: 1, far: 100 });
    return { scene, camera, apply: () => {}, river, terrain };
}

/**
 * A waterfall into a pool at the foot of a cliff: a plateau (9 m) with a stream (River3D) running to
 * the lip, the Waterfall3D sheet, its pool in a basin and its mist; rock on the cliff (slope rule).
 */
async function falls(E, extra) {
    const tex = extra.textures ? await textures(E) : null;
    const scene = new E.Scene3D({ backgroundColor: [0.6, 0.72, 0.85, 1] });
    lights(E, scene, { sky: tex?.sky ?? null });
    scene.fog = { mode: "exp", color: [0.62, 0.7, 0.8], near: 0, density: 0.002 };
    const size = 70, resolution = 281, noise = valueNoise(11), data = new Float32Array(resolution * resolution), splat = new Uint8Array(resolution * resolution * 4);
    for (let j = 0; j < resolution; j++) for (let i = 0; i < resolution; i++) {
        const x = -size / 2 + (size * i) / (resolution - 1), z = -size / 2 + (size * j) / (resolution - 1);
        const cliff = 9.2 * smoothstep(-0.4, -2.6, z + 0.15 * Math.sin(x * 0.7)) * (1 - smoothstep(14, 24, Math.abs(x)) * 0.6);
        const r = Math.hypot(x / 1.3, z - 1.5);
        const basin = -1.6 * (1 - smoothstep(2.5, 7, r));
        const h = cliff + basin + 0.9 * (noise(x / 6, z / 6) - 0.5) + 0.25 * smoothstep(8, 20, r);
        data[j * resolution + i] = h;
        const k = (j * resolution + i) * 4, wet = 1 - smoothstep(6, 9, r);
        splat[k] = 255 * (1 - wet); splat[k + 1] = 255 * wet; splat[k + 2] = 0; splat[k + 3] = 0;
    }
    const layers = [
        { color: tex ? [1, 1, 1] : [0.25, 0.33, 0.12], roughness: 0.95, tiling: 5 },
        { color: tex ? [1, 1, 1] : [0.24, 0.18, 0.12], roughness: 0.9, tiling: 3 },
        { color: tex ? [1, 1, 1] : [0.34, 0.32, 0.3], roughness: 0.85, tiling: 6, rules: { slope: [38, 90] }, triplanar: 35 },
    ];
    const ids = ["grass", "mud", "rock"];
    const plateau = new E.Path3D({ points: [[0, 9.05, -30], [1.5, 9.05, -16], [0, 9.05, -2.7]], width: 4 });
    const terrain = new E.Terrain3D({ size: [size, size], heightScale: 1, heights: { width: resolution, height: resolution, data }, splat: { width: resolution, height: resolution, channels: 4, bitDepth: 8, data: splat },
        layers, textures: tex ? ids.map(id => tex[id]?.albedo ?? null) : [], layerMaps: tex ? ids.map(id => ({ normal: tex[id]?.normal ?? null, packed: tex[id]?.packed ?? null })) : [],
        heightBlend: 4, chunkSize: 70, ...(extra.band ? { wetBand: extra.band, wetBandHeight: 0.8, wetDarken: 0.45, wetRoughness: 0.4, wetBreakup: 0.6 } : {}),
        modifiers: [{ type: "carveRiver", path: "stream", bank: 2, bankSlope: 0.3 }], paths: id => (id === "stream" ? plateau : null) });
    const stream = new E.River3D({ path: plateau, depth: 0.6, speed: 1.4, overlap: 1, foamDepth: 0.25 });
    terrain.SetModifiers(terrain.modifiers, { paths: id => (id === "stream" ? plateau : null) });
    const fall = new E.Waterfall3D({ width: 4, height: 9.35, lipSpeed: 2.2, poolRadius: 5.5, poolLevel: 0, mist: 0.8, transform: T(E, [0, 9.05, -2.7]) });
    for (const mesh of [...terrain.meshes, ...stream.meshes, ...fall.meshes]) scene.Add(mesh);
    if (extra.band) terrain.SetWetBand([stream, fall]);
    const rock = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.4, 0.38, 0.36, 1], roughness: 0.8, albedoMap: tex?.rock?.albedo ?? null, normalMap: tex?.rock?.normal ?? null });
    for (const [x, z, sc] of [[-4.2, 5.5, 1.1], [3.6, 7.2, 0.8], [5.2, 2.5, 1.4], [-2.4, 8.6, 0.6]]) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(1, 16, 12), material: rock, transform: T(E, [x, -0.35, z], [sc * 1.3, sc, sc]) }));
    let mist = null;
    if (extra.mist) {
        mist = E.Particles3D(scene, fall.mistSettings, { target: () => fall.impact });
        mist.renderer.OnStart?.();
        mist.Seek(4);
    }
    const camera = new E.PerspectiveCamera({ position: [7.5, 3.2, 17], target: [0, 4.2, 0], fov: 55, near: 0.1, far: 300 });
    let clock = 2.5;
    const setTime = t => { for (const mesh of scene.objects) if (mesh.material?.isWaterMaterial) mesh.material.time = t; };
    setTime(clock);
    return { scene, camera, terrain, river: stream, falls: fall, apply: update => { if (update.advance) { setTime(clock += update.advance); mist?.OnUpdate(update.advance); } } };
}

async function build(E, kind, extra) {
    if (kind === "falls") return falls(E, extra);
    if (kind === "flat") return flat(E, extra);
    if (kind === "bank") return bank(E, extra);
    return valley(E, extra);
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };
const sessions = new Map();
let nextSession = 1;
window.open = async ({ engine = "current", kind = "valley", extra = {}, width, height, options = {} }) => {
    const E = engines[engine];
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const built = await build(E, kind, extra);
    if (built.camera.UpdateProjection) built.camera.UpdateProjection(width / height); else built.camera.aspect = width / height;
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
    const result = { ms, error: gl.getError(), warnings: [...(s.renderer.warnings ?? [])], view: [...s.camera.viewMatrix], projection: [...s.camera.projectionMatrix] };
    if (read) {
        const pixels = new Uint8Array(s.width * s.height * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, s.width, s.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        result.pixels = encode(pixels);
    }
    return result;
};
/** CPU-side facts of a session's river / terrain (section 4). */
window.facts = id => {
    const s = sessions.get(id), river = s.river, terrain = s.terrain;
    const out = { seams: [], edges: { open: 0, shared: 0, bad: 0 }, turn: 0, conform: [], chunks: river.chunks.length, rings: river.rings.distance.length };
    const columns = Math.round(river.settings.across) + 1;
    for (let c = 0; c + 1 < river.chunks.length; c++) {
        const a = river.chunks[c].mesh.geometry.positions, b = river.chunks[c + 1].mesh.geometry.positions;
        let gap = 0;
        for (let k = 0; k < columns * 3; k++) gap = Math.max(gap, Math.abs(a[a.length - columns * 3 + k] - b[k]));
        out.seams.push(gap);
    }
    for (const { mesh } of river.chunks) {
        const edges = new Map(), idx = mesh.geometry.indices;
        for (let i = 0; i < idx.length; i += 3) for (const [p, q] of [[idx[i], idx[i + 1]], [idx[i + 1], idx[i + 2]], [idx[i + 2], idx[i]]]) {
            const key = p < q ? p * 1e7 + q : q * 1e7 + p;
            edges.set(key, (edges.get(key) ?? 0) + 1);
        }
        for (const n of edges.values()) { if (n === 1) out.edges.open++; else if (n === 2) out.edges.shared++; else out.edges.bad++; }
    }
    const r = river.rings;
    const normal = k => { const ax = r.along[k * 3], ay = r.along[k * 3 + 1], az = r.along[k * 3 + 2], rx = r.right[k * 3], rz = r.right[k * 3 + 2];
        const n = [-rz * ay, rz * ax - rx * az, rx * ay], l = Math.hypot(...n); return n.map(v => v / l); };
    for (let k = 1; k < r.distance.length; k++) { const a = normal(k - 1), b = normal(k); out.turn = Math.max(out.turn, Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180 / Math.PI); }
    if (terrain) for (let k = 0; k < r.distance.length; k++) {
        const cx = r.center[k * 3], cy = r.center[k * 3 + 1], cz = r.center[k * 3 + 2], h = r.half[k];
        if (r.along[k * 3 + 1] < -0.1) continue; // the fall: its banks are the cliff
        if (r.distance[k] < 3 || r.distance[k] > r.distance[r.distance.length - 1] - 3) continue; // the square ends
        for (const side of [-1, 1]) {
            const x = cx + r.right[k * 3] * h * side, z = cz + r.right[k * 3 + 2] * h * side;
            if (Math.abs(x) > 78 || Math.abs(z) > 78) continue;
            out.conform.push(terrain.HeightAt(x, z) - cy);
        }
    }
    out.speeds = [Math.min(...r.speed), Math.max(...r.speed)];
    if (terrain?.material.wetBand) {
        let near = 0, total = 0, min = Infinity;
        for (const chunk of terrain.chunks) for (const d of chunk.mesh.geometry.wetDistances ?? []) { total++; if (d < terrain.wetBand.width) near++; min = Math.min(min, d); }
        out.wet = { near, total, min };
    }
    return out;
};
window.flowFacts = id => {
    const s = sessions.get(id);
    if (s.path) {
        const r = s.river.rings, list = [];
        for (let k = 0; k < r.distance.length; k += 6) list.push({ p: [r.center[k * 3], r.center[k * 3 + 1], r.center[k * 3 + 2]], t: [r.along[k * 3], r.along[k * 3 + 1], r.along[k * 3 + 2]] });
        return list;
    }
    // Vortex: points on the ring of radius 10 m (UV radius 0.25), flow counter-clockwise (u x, v z).
    return Array.from({ length: 16 }, (_, k) => { const a = (k / 16) * Math.PI * 2, x = 10 * Math.cos(a), z = 10 * Math.sin(a); return { p: [x, 0, z], t: [-Math.sin(a), 0, Math.cos(a)] }; });
};
window.close = id => {
    const s = sessions.get(id);
    const gl = s.renderer.gl;
    s.renderer.Dispose(); s.E.WebGL3DRenderer.ReleaseContext?.(gl);
    sessions.delete(id);
};
window.engines = Object.keys(engines);
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".hdr": "application/octet-stream" };
const assetFiles = ASSETS ? (await readdir(ASSETS)).filter(name => /\.(jpg|png|hdr)$/.test(name)) : [];
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(PAGE.replace("<script type=\"module\">", `<script>window.assetFiles = ${JSON.stringify(assetFiles)};</script><script type="module">`));
        return;
    }
    const [base, rest] = path.startsWith("/baseline/") ? [BASELINE, path.slice("/baseline".length)] : path.startsWith("/assets/") ? [ASSETS, path.slice("/assets".length)] : [ROOT, path];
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
const mean = values => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
const lumaOf = (pixels, width, height) => { const out = new Float32Array(width * height); for (let i = 0; i < out.length; i++) out[i] = 0.2126 * pixels[i * 4] + 0.7152 * pixels[i * 4 + 1] + 0.0722 * pixels[i * 4 + 2]; return out; };
/** Screen pixel (bottom-left origin) of a world point. */
function project(view, projection, p, width, height) {
    const v = [0, 1, 2, 3].map(r => view[r] * p[0] + view[4 + r] * p[1] + view[8 + r] * p[2] + view[12 + r]);
    const c = [0, 1, 2, 3].map(r => projection[r] * v[0] + projection[4 + r] * v[1] + projection[8 + r] * v[2] + projection[12 + r] * v[3]);
    return [(c[0] / c[3] * 0.5 + 0.5) * width, (c[1] / c[3] * 0.5 + 0.5) * height];
}
/** Displacement of the patch around (cx, cy) from a to b: integer SSD search, then a parabola per axis. */
function blockMatch(a, b, width, height, cx, cy, half = 24, search = 12) {
    let best = Infinity, bx = 0, by = 0;
    const cost = (dx, dy) => {
        let sum = 0, ma = 0, mb = 0, n = 0;
        for (let y = -half; y < half; y++) for (let x = -half; x < half; x++) { ma += a[(cy + y) * width + cx + x]; mb += b[(cy + y + dy) * width + cx + x + dx]; n++; }
        ma /= n; mb /= n;
        for (let y = -half; y < half; y += 1) for (let x = -half; x < half; x += 1) { const d = (a[(cy + y) * width + cx + x] - ma) - (b[(cy + y + dy) * width + cx + x + dx] - mb); sum += d * d; }
        return sum;
    };
    const table = new Map();
    for (let dy = -search; dy <= search; dy++) for (let dx = -search; dx <= search; dx++) {
        const c = cost(dx, dy);
        table.set(`${dx},${dy}`, c);
        if (c < best) { best = c; bx = dx; by = dy; }
    }
    const at = (dx, dy) => table.get(`${dx},${dy}`) ?? cost(dx, dy);
    const sub = (m, c, p) => { const d = m - 2 * c + p; return d > 0 ? 0.5 * (m - p) / d : 0; };
    return [bx + sub(at(bx - 1, by), best, at(bx + 1, by)), by + sub(at(bx, by - 1), best, at(bx, by + 1))];
}
/** Variance of the high-passed luma (luma minus its 9x9 box mean) in a rect. */
function energy(l, width, x0, y0, w, h) {
    let sum = 0, n = 0;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        let box = 0;
        for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) box += l[(y + j) * width + x + i];
        const d = l[y * width + x] - box / 81;
        sum += d * d; n++;
    }
    return sum / n;
}
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };
const report = (name, detail) => console.log(`  ${name}: ${detail}`);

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
        for (let i = 0; i < frames; i++) r = await step(id, { update: typeof update === "function" ? update(i) : update, read: i === frames - 1 });
        await close(id);
        return { ...r, pixels: bytes(r.pixels) };
    };

    console.log(`water3-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. off = identical frames${BASELINE ? ` to the engine at ${BASELINE}` : " (no --baseline: hashes only)"}`);
        const modes = {
            "LDR + FXAA": {},
            "HDR + bloom + FXAA": { hdr: true, outputTransform: "aces-fit-srgb", bloom: true },
            "MSAA": { aa: "msaa" },
            "HDR + TAA": { hdr: true, outputTransform: "aces-fit-srgb", aa: "taa" },
            "HDR + SSR + volumetric + AO + decal + spot shadow": { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, ssr: true, ao: true, volumetric: { density: 0.01 } },
        };
        for (const [mode, options] of Object.entries(modes)) {
            const heavy = mode.startsWith("HDR + SSR");
            for (const variant of ["none", "options off"]) {
                const hashes = [];
                for (const engine of BASELINE ? ["current", "baseline"] : ["current"]) {
                    const extra = { mode: "lake", layered: true, offOptions: variant !== "none" && engine === "current", decal: heavy, spot: heavy };
                    const r = await frame({ engine, extra, options }, 3, i => ({ advance: i ? 1 / 60 : 0 }));
                    if (r.error) gate(`${mode}, ${variant}, ${engine}: GL error`, false, r.error);
                    hashes.push(sha(r.pixels));
                }
                if (BASELINE) gate(`${mode}, ${variant}: = baseline engine`, hashes[0] === hashes[1], `sha256 ${hashes[0].slice(0, 16)} vs ${hashes[1].slice(0, 16)}`);
                else report(`${mode}, ${variant}`, hashes[0].slice(0, 16));
            }
        }
    }

    if (SECTIONS.has(2)) {
        console.log("2. flow direction (pattern motion vs the spline tangent / the flow map)");
        for (const kind of ["river", "vortex"]) {
            const extra = kind === "river" ? { kind, viewHeight: 30 } : { kind, viewHeight: 26 };
            const id = await open({ kind: "flat", extra });
            const a = await step(id, { update: { time: 3.0 } });
            const b = await step(id, { update: { time: 3.2 } });
            const points = await page.evaluate(x => window.flowFacts(x), id);
            await close(id);
            const la = lumaOf(bytes(a.pixels), WIDTH, HEIGHT), lb = lumaOf(bytes(b.pixels), WIDTH, HEIGHT);
            const angles = [];
            for (const { p, t } of points) {
                const s = project(a.view, a.projection, p, WIDTH, HEIGHT), e = project(a.view, a.projection, p.map((v, k) => v + t[k]), WIDTH, HEIGHT);
                const cx = Math.round(s[0]), cy = Math.round(s[1]);
                if (cx < 40 || cy < 40 || cx > WIDTH - 40 || cy > HEIGHT - 40) continue;
                const d = blockMatch(la, lb, WIDTH, HEIGHT, cx, cy);
                const exp = [e[0] - s[0], e[1] - s[1]];
                const len = Math.hypot(...d);
                if (len < 0.5) { angles.push(180); continue; }
                const cos = (d[0] * exp[0] + d[1] * exp[1]) / (len * Math.hypot(...exp));
                angles.push(Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI);
            }
            gate(`${kind}: angle to the expected flow`, angles.length >= 6 && percentile(angles, 0.95) <= 15,
                `${angles.length} patches, mean ${mean(angles).toFixed(1)}°, p95 ${percentile(angles, 0.95).toFixed(1)}°, max ${Math.max(...angles).toFixed(1)}°`);
        }
    }

    if (SECTIONS.has(3)) {
        console.log("3. no pulsing (high-pass luma energy of a river patch over two periods)");
        const result = {};
        for (const flowEnergy of [true, false]) {
            const id = await open({ kind: "flat", extra: { kind: "river", viewHeight: 12, cx: 0, cz: 0, flowEnergy } });
            const values = [];
            for (let i = 0; i < 24; i++) {
                const r = await step(id, { update: { time: 5 + (i * 3) / 24 } });
                const l = lumaOf(bytes(r.pixels), WIDTH, HEIGHT);
                values.push(energy(l, WIDTH, Math.round(WIDTH * 0.42), Math.round(HEIGHT * 0.4), Math.round(WIDTH * 0.16), Math.round(HEIGHT * 0.2)));
            }
            await close(id);
            const m = mean(values), sd = Math.sqrt(mean(values.map(v => (v - m) ** 2)));
            result[flowEnergy] = { cv: sd / m, min: Math.min(...values) / m, max: Math.max(...values) / m };
        }
        gate("energy blend", result.true.cv <= 0.1 && result.true.cv < result.false.cv,
            `CV ${result.true.cv.toFixed(3)} (min/mean ${result.true.min.toFixed(2)}, max/mean ${result.true.max.toFixed(2)}); linear blend CV ${result.false.cv.toFixed(3)} (min/mean ${result.false.min.toFixed(2)})`);
    }

    if (SECTIONS.has(4)) {
        console.log("4. river mesh (seams, watertight, continuity) and bank conform");
        const id = await open({ extra: { mode: "river", band: 2.5 } });
        const facts = await page.evaluate(x => window.facts(x), id);
        await close(id);
        gate("seams shared bit for bit", Math.max(0, ...facts.seams) === 0, `${facts.chunks} chunks, ${facts.rings} rings, max seam gap ${Math.max(0, ...facts.seams)}`);
        gate("watertight strips", facts.edges.bad === 0, `${facts.edges.shared} interior edges shared by 2 triangles, ${facts.edges.open} boundary edges, ${facts.edges.bad} other`);
        if (facts.wet) report("wet band bake", `${facts.wet.near} of ${facts.wet.total} terrain vertices within the band (nearest ${facts.wet.min.toFixed(2)} m)`);
        report("continuity", `largest ring-to-ring normal turn ${facts.turn.toFixed(2)}°; speed ${facts.speeds[0].toFixed(2)}–${facts.speeds[1].toFixed(2)} m/s`);
        const abs = facts.conform.map(Math.abs);
        gate("bank conform (terrain at the water's edge − water level)", percentile(abs, 0.95) <= 0.05,
            `${abs.length} edge points: mean ${(mean(abs) * 100).toFixed(1)} cm, p95 ${(percentile(abs, 0.95) * 100).toFixed(1)} cm, max ${(Math.max(...abs) * 100).toFixed(1)} cm`);
    }

    if (SECTIONS.has(5)) {
        console.log("5. wet band width (darkening across the bank vs the CPU twin)");
        for (const [label, extra] of [["1 m", { width: 1 }], ["2 m", { width: 2 }], ["4 m", { width: 4 }], ["2 m, layered terrain", { width: 2, layered: true }], ["2 m + puddle decal", { width: 2, decal: true }]]) {
            const r = await frame({ kind: "bank", extra }, 1);
            const dry = await frame({ kind: "bank", extra: { ...extra, dry: true } }, 1);
            if (r.error || dry.error) gate(`${label}: GL error`, false, `${r.error} / ${dry.error}`);
            const l = lumaOf(r.pixels, WIDTH, HEIGHT), l0 = lumaOf(dry.pixels, WIDTH, HEIGHT);
            // Stations along x, a line out from the bank (z = 3) to z = 3 + 1.5 width.
            const errorsW = [], crossings = [];
            for (const x of [-12, -8, -4, 0, 4, 8, 12]) {
                if (extra.decal && Math.abs(x - 6) < 2) continue;
                let previous = null;
                for (let d = 0.05; d <= extra.width * 1.5; d += 0.05) {
                    const [sx, sy] = project(r.view, r.projection, [x, 0, 3 + d], WIDTH, HEIGHT);
                    const k = Math.round(sy) * WIDTH + Math.round(sx);
                    const ratio = l[k] / Math.max(1, l0[k]);
                    const w = (1 - ratio) / 0.5;
                    errorsW.push(Math.abs(w - (1 - smoothstep(0, extra.width, d))));
                    if (previous && previous.w >= 0.5 && w < 0.5) crossings.push(previous.d + (d - previous.d) * (previous.w - 0.5) / (previous.w - w));
                    previous = { d, w };
                }
            }
            const d50 = mean(crossings);
            gate(`${label}`, Math.abs(d50 - extra.width / 2) <= 0.15 && Math.max(...errorsW) <= 0.1,
                `50% at ${d50.toFixed(3)} m (expected ${(extra.width / 2).toFixed(2)}), max |Δw| ${Math.max(...errorsW).toFixed(3)}, mean ${mean(errorsW).toFixed(3)}`);
            if (label === "2 m") {
                // Full wetness at the edge: albedo × (1 − darken) → the luma ratio there (the transfer is linear in LDR).
                const [sx, sy] = project(r.view, r.projection, [0, 0, 3.02], WIDTH, HEIGHT);
                const k = Math.round(sy) * WIDTH + Math.round(sx);
                report("edge ratio", `${(l[k] / l0[k]).toFixed(3)} (darken 0.5 → 0.5)`);
            }
        }
    }

    if (SECTIONS.has(6)) {
        console.log("6. TAA smear on flowing water (vs the frame without TAA)");
        const hdr = { hdr: true, outputTransform: "aces-fit-srgb" };
        for (const [label, motion] of [["still camera", null], ["dolly 3 cm/frame", [0.03, 0, 0.01]]]) {
            const results = {};
            for (const reactive of [0, undefined]) {
                const extra = { mode: "river", falls: true, view: "rapid", ...(reactive === 0 ? { reactive: 0 } : {}) };
                const frames = 20;
                const taa = await frame({ extra, options: { ...hdr, aa: "taa" } }, frames, i => ({ advance: i ? 1 / 60 : 0, ...(motion && i ? { dolly: motion } : {}) }));
                const ref = await frame({ extra, options: { ...hdr, aa: "none" } }, frames, i => ({ advance: i ? 1 / 60 : 0, ...(motion && i ? { dolly: motion } : {}) }));
                const hidden = await frame({ extra, options: { ...hdr, aa: "none" } }, frames, i => ({ advance: i ? 1 / 60 : 0, ...(motion && i ? { dolly: motion } : {}), hideWater: true }));
                const lt = lumaOf(taa.pixels, WIDTH, HEIGHT), lr = lumaOf(ref.pixels, WIDTH, HEIGHT), lh = lumaOf(hidden.pixels, WIDTH, HEIGHT);
                const diffs = [];
                for (let y = 2; y < HEIGHT - 2; y++) for (let x = 2; x < WIDTH - 2; x++) {
                    const i = y * WIDTH + x;
                    if (Math.abs(lr[i] - lh[i]) < 6) continue; // not water
                    // Interior of the water (no silhouette edges): its 3x3 neighbours are water too.
                    let inside = true;
                    for (const o of [-1, 1, -WIDTH, WIDTH]) if (Math.abs(lr[i + o] - lh[i + o]) < 6) inside = false;
                    if (inside) diffs.push(Math.abs(lt[i] - lr[i]) / 255);
                }
                results[reactive === 0 ? "off" : "on"] = { mean: mean(diffs), p95: percentile(diffs, 0.95), n: diffs.length, error: taa.error };
                if (OUT && reactive === undefined && !motion) await save("taa-rapid-reactive", taa.pixels);
            }
            gate(`${label}: reactive mark lowers the smear`, results.on.mean < results.off.mean,
                `mean |ΔL| ${results.on.mean.toFixed(4)} (p95 ${results.on.p95.toFixed(3)}) vs ${results.off.mean.toFixed(4)} (p95 ${results.off.p95.toFixed(3)}) without it, ${results.on.n} water px`);
        }
    }

    if (SECTIONS.has(7)) {
        console.log("7. works with SSR, probes, TAA, volumetric fog, AO, local shadows, decals, layered terrain, mist");
        const options = { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, ssr: true, ao: true, aa: "taa", volumetric: { density: 0.012 } };
        const id = await open({ extra: { mode: "river", falls: true, mist: true, band: 2.5, layered: true, decal: true, spot: true, probe: true, view: "bank" }, options });
        let last = null, previous = null, error = 0;
        const warnings = new Set();
        for (let i = 0; i < 10; i++) {
            const r = await step(id, { read: i >= 8 });
            error ||= r.error;
            for (const w of r.warnings) warnings.add(w);
            if (i >= 8) { previous = last; last = bytes(r.pixels); }
        }
        await close(id);
        let change = 0;
        for (let i = 0; i < last.length; i += 4) change += Math.abs(last[i] - previous[i]) + Math.abs(last[i + 1] - previous[i + 1]) + Math.abs(last[i + 2] - previous[i + 2]);
        change /= (last.length / 4) * 3 * 255;
        gate("GL errors / warnings", error === 0 && warnings.size === 0, `error ${error}, warnings ${[...warnings].join("; ") || "none"}`);
        gate("still frame stable (clock frozen)", change <= 0.003, `mean |Δ| ${change.toFixed(5)}`);
    }

    if (SECTIONS.has(8)) {
        console.log("8. cost (SwiftShader, relative only): median frame ms, HDR + bloom + FXAA");
        const options = { hdr: true, outputTransform: "aces-fit-srgb", bloom: true };
        const rows = [["lake (Water3D, master's)", { mode: "lake" }], ["river (flow)", { mode: "river" }], ["river + wet band", { mode: "river", band: 2.5 }],
            ["river + wet band + waterfall + mist", { mode: "river", band: 2.5, falls: true, mist: true }]];
        let base = null;
        for (const [label, extra] of rows) {
            const id = await open({ extra, options });
            const times = [];
            for (let i = 0; i < 14; i++) { const r = await step(id, { update: { advance: 1 / 60 }, read: false }); if (i >= 4) times.push(r.ms); }
            await close(id);
            const ms = median(times);
            base ??= ms;
            report(label, `${ms.toFixed(1)} ms (${ms === base ? "base" : `${((ms / base - 1) * 100).toFixed(0)}%`})`);
        }
    }

    if (SECTIONS.has(9) && OUT) {
        console.log(`9. screenshots (${WIDTH * SCALE}×${HEIGHT * SCALE}) to ${OUT}${ASSETS ? "" : " (no --assets: procedural colours)"}`);
        const big = { width: WIDTH * SCALE, height: HEIGHT * SCALE };
        const options = { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "taa", ao: true };
        const shoot = async (name, extra, frames = 10) => {
            const r = await frame({ ...big, extra: { textures: true, layered: true, ...extra }, options }, frames);
            if (r.error) gate(`${name}: GL error`, false, r.error);
            await save(name, r.pixels, big.width, big.height);
            return r.pixels;
        };
        await shoot("river-bend-foam", { mode: "river", band: 2.5, view: "bend" });
        const fallsShot = async (name, extra) => {
            const r = await frame({ ...big, kind: "falls", extra: { textures: true, ...extra }, options }, 10);
            if (r.error) gate(`${name}: GL error`, false, r.error);
            await save(name, r.pixels, big.width, big.height);
        };
        await fallsShot("waterfall-pool-mist", { band: 2, mist: true });
        const before = await shoot("wet-banks-before", { mode: "river", view: "bank" });
        const after = await shoot("wet-banks-after", { mode: "river", band: 4, bandHeight: 2.5, darken: 0.6, wetRoughness: 0.7, view: "bank" });
        const pair = sideBySide([before, after], big.width, big.height);
        await save("wet-banks-before-after", pair.pixels, pair.width, pair.height);
        let darker = 0, count = 0;
        for (let i = 0; i < before.length; i += 4) { const a = before[i] + before[i + 1] + before[i + 2], b = after[i] + after[i + 1] + after[i + 2]; if (a !== b) { darker += (a - b) / Math.max(1, a); count++; } }
        report("wet banks", `${((count / (before.length / 4)) * 100).toFixed(1)}% of the pixels changed, mean darkening there ${((darker / Math.max(1, count)) * 100).toFixed(1)}%`);
        report("written", "river-bend-foam, waterfall-pool-mist, wet-banks-before, wet-banks-after, wet-banks-before-after (.png)");
    }
    if (errors.length) gate("page errors", false, [...new Set(errors)].slice(0, 6).join(" | "));
} finally {
    await browser.close();
    server.close();
}
process.exit(failed ? 1 : 0);
