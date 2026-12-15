// Real-browser checks of AAA-04: dense vegetation (FoliageMaterial wind / translucency / anti-aliased
// cut-out, Grass3D mass grass over a Terrain3D).
//
//   node scripts/vegetation-check.mjs [--size 1280x720] [--frames 7] [--baseline <engine dir>] [--out dir] [--sections 1,2,3,4,5,6]
//
// 1. Unused = identical: the G7 showcase scene (walls, crates, StandardMaterial grass cards with
//    `wind` and alpha test, frozen Environment) drawn in LDR, HDR + bloom + FXAA, MSAA and with
//    `ao`: with `--baseline` (a checkout of the engine before AAA-04, e.g. `git archive origin/master
//    src`) the frames must be byte-identical (SHA-256 of the pixels).
// 2. Static camera, wind off: two frames of the meadow (grass + foliage trees) at clocks 1 s and
//    7 s are byte-identical (FXAA and MSAA / alpha-to-coverage); with the wind on, the same clock
//    gives the same frame and another clock a different one.
// 3. Shimmer: the camera dollies 2 cm a frame (walking speed at 60 fps; wind off) towards the grass
//    horizon (blades) and under a tree (alpha-tested leaf cards). Per consecutive pair of frames:
//    edge pixels (3×3 luminance range > 0.1 in either frame), their mean |ΔL| (raw temporal
//    difference) and the flicker, mean |ΔL − ΔL_ref| against a 2×2 supersampled reference drawn the
//    same way (the change a stable image has). Gate: flicker at the edges ≤ 0.05 in every pair, FXAA
//    and MSAA. Reported next to it: the silhouette (edge pixels next to the sky), grass without
//    widening, no AA, hard alpha-test StandardMaterial cards and a control view without grass.
// 4. Wind moves the shadows: the ground in a tree's shadow (the tree out of view) changes between two
//    clocks with wind, and not without.
// 5. Scale: a field with ≥ 1 M blades in the colour pass's draws at the size: CPU cost of the
//    per-chunk selection (stats.grass.ms) and of the RenderQueue, frame time (SwiftShader: relative
//    only) against the same view without grass; and, for comparison, what per-instance CPU culling
//    (InstanceCuller.Compact, `cullInstances`) of the same blades costs.
// 6. Screenshots (--out): the meadow before (StandardMaterial trees, no grass) / after (grass +
//    FoliageMaterial trees, wind), AO on, LDR and HDR; a close-up of a grass edge.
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
const FRAMES = Number(option("frames", 7));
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
    console.log("vegetation-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as AAA04 from "/src/3d/index.js";
import { InstanceCuller, FrustumPlanes } from "/src/3d/Render3D/Mesh/InstanceCulling.js";
const engines = { current: AAA04 };
if (location.search.includes("baseline")) engines.baseline = await import("/baseline/src/3d/index.js");

const T = (E, position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
function random(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A 64×64 grass-blade texture (alpha cut-out): the G7 showcase's. */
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

/** A 128×128 leaf-cluster texture (alpha cut-out). */
function leafTexture(E) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const g = canvas.getContext("2d"), next = random(5);
    for (let i = 0; i < 46; i++) {
        const x = 14 + next() * 100, y = 14 + next() * 100, a = next() * Math.PI;
        g.save(); g.translate(x, y); g.rotate(a);
        g.fillStyle = ["#3f6f22", "#4f8a2c", "#5d9a33", "#355f1d"][i % 4];
        g.beginPath(); g.ellipse(0, 0, 11, 5, 0, 0, Math.PI * 2); g.fill();
        g.restore();
    }
    return new E.Texture(canvas);
}

/** The G7 showcase (section 1): the same scene as scripts/gtao-check.mjs. */
function showcase(E) {
    const scene = new E.Scene3D();
    const M = (color, options = {}) => new E.StandardMaterial({ albedoColor: color, roughness: 0.9, ...options });
    const cube = E.PrimitiveMesh.Cube(1);
    scene.backgroundColor = [0.62, 0.72, 0.86, 1];
    scene.environment = { state: { time: 3.7, phase: 0.5, sunDirection: [-0.55, -1, -0.35], sunLight: [0.9, 0.9, 0.9], wind: [0.8, 0, 0.4, 0.3], wetness: 0 } };
    scene.Add(new E.DirectionalLight({ direction: [-0.55, -1, -0.35], intensity: 0.9, castShadow: true, shadowDistance: 24 }));
    scene.Add(new E.AmbientLight({ intensity: 0.3 }));
    scene.Add(new E.HemisphereLight({ skyColor: [0.62, 0.72, 0.9], groundColor: [0.3, 0.27, 0.2], intensity: 0.6 }));
    const stone = M([0.62, 0.6, 0.56, 1]), wood = M([0.5, 0.36, 0.22, 1]);
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(60, 60), material: M([0.36, 0.42, 0.27, 1]), transform: T(E, [0, 0, 0]) }));
    scene.Add(new E.Mesh({ geometry: cube, material: stone, transform: T(E, [0, 1.5, -6], [14, 3, 0.6]) }));
    scene.Add(new E.Mesh({ geometry: cube, material: stone, transform: T(E, [-7, 1.5, -1], [0.6, 3, 10]) }));
    for (const [x, z, s, r] of [[-5.6, -4.6, 1, 0.2], [-4.6, -4.7, 0.8, 0.5], [1.5, 0.8, 0.9, 0.3]])
        scene.Add(new E.Mesh({ geometry: cube, material: wood, transform: T(E, [x, s / 2, z], [s, s, s], [0, r, 0]) }));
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
    return { scene, camera: new E.PerspectiveCamera({ position: [4.2, 3.1, 6.2], target: [-1.2, 0.6, -2.6], fov: 55, near: 0.1, far: 200 }) };
}

/** A tree in its own space (base at y = 0): a bark box and crossed leaf cards in a canopy; COLOR_0 on the cards = wind masks. */
function treeGeometry(E) {
    const bark = E.PrimitiveMesh.Cube(1);
    const p = bark.positions.slice();
    for (let i = 0; i < p.length; i += 3) { p[i] *= 0.32; p[i + 1] = (p[i + 1] + 0.5) * 4.2; p[i + 2] *= 0.32; }
    const trunk = new E.Geometry3D({ positions: p, normals: bark.normals, uvs: bark.uvs, tangents: bark.tangents, indices: bark.indices });
    const positions = [], normals = [], uvs = [], tangents = [], colors = [], indices = [];
    const next = random(11);
    for (let c = 0; c < 46; c++) {
        // Cluster centre in the canopy (an ellipsoid around y = 4.6).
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
    const leaves = new E.Geometry3D({ positions, normals, uvs, tangents, colors, indices });
    return { trunk, leaves };
}

/** The meadow terrain: gentle hills, a dirt path (splat layer 1) where no grass grows. */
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
 * The meadow. extra: { grass (true), foliage (true: FoliageMaterial trees; false: StandardMaterial
 * with legacy wind and hard alpha test), wind ([x, z, strength, gust]), time, view ("wide" | "edge"
 * | "shadow" | "scale" | "close"), dolly (metres along the view), density, lodDistance, trees (true) }.
 */
function meadow(E, extra = {}) {
    const scene = new E.Scene3D();
    scene.backgroundColor = [0.6, 0.72, 0.88, 1];
    const [wx, wz, strength, gust] = extra.wind ?? [1, 0.35, 0.8, 0.6];
    const length = Math.hypot(wx, wz) || 1;
    scene.environment = { state: { time: extra.time ?? 4.2, phase: 0.45, sunDirection: [-0.5, -0.8, 0.45], sunLight: [1, 1, 1],
        wind: [wx / length * strength, 0, wz / length * strength, gust], wetness: 0 } };
    scene.Add(new E.DirectionalLight({ direction: [-0.5, -0.8, 0.45], color: [1, 0.96, 0.88], intensity: 1.1, castShadow: true, shadowDistance: extra.view === "scale" ? 60 : 30 }));
    scene.Add(new E.AmbientLight({ intensity: 0.25 }));
    scene.Add(new E.HemisphereLight({ skyColor: [0.6, 0.72, 0.9], groundColor: [0.25, 0.24, 0.16], intensity: 0.55 }));
    const size = extra.view === "scale" ? 160 : 96;
    const terrain = meadowTerrain(E, size);
    for (const mesh of terrain.meshes) scene.Add(mesh);
    let grass = null;
    if (extra.grass !== false) {
        grass = new E.Grass3D({ terrain, density: extra.density ?? 64, layer: 0, seed: 3, lodDistance: extra.lodDistance ?? 12,
            fadeStart: extra.fadeStart ?? 50, fadeEnd: extra.fadeEnd ?? 70, castShadow: false, maxWiden: extra.maxWiden ?? 4, minPixelWidth: extra.minPixelWidth ?? 1.5,
            interactors: extra.interactor ? [{ position: [-0.3, terrain.HeightAt(-0.3, -0.4) + 0.3, -0.4], radius: 0.45 }] : [] });
        for (const mesh of grass.meshes) scene.Add(mesh);
    }
    if (extra.trees !== false) {
        const { trunk, leaves } = treeGeometry(E);
        const cards = leafTexture(E);
        const foliage = extra.foliage !== false;
        const barkMaterial = foliage
            ? new E.FoliageMaterial({ albedoColor: [0.3, 0.22, 0.15, 1], roughness: 0.9, height: 6, trunkSway: 0.12, windMask: "height", translucency: 0, twoSided: false })
            : new E.StandardMaterial({ albedoColor: [0.3, 0.22, 0.15, 1], roughness: 0.9 });
        const leafMaterial = foliage
            ? new E.FoliageMaterial({ albedoMap: cards, alphaTest: 0.5, roughness: 0.8, height: 6, trunkSway: 0.12, branchBend: 0.08, leafFlutter: 0.03, translucency: 0.6, translucencyColor: [1, 1, 0.6] })
            : new E.StandardMaterial({ albedoMap: cards, alphaTest: 0.5, roughness: 0.8, wind: { amplitude: 0.1, frequency: 1.4, height: 6, flutter: 0.03 } });
        for (const [x, z, s, yaw] of [[-8, -10, 1, 0.3], [6, -16, 1.2, 1.4], [-16, -24, 1.1, 2.2], [14, -6, 0.9, 0.8], [2, -30, 1.3, 2.9]]) {
            const y = terrain.HeightAt(x, z) - 0.1, transform = T(E, [x, y, z], [s, s, s], [0, yaw, 0]);
            scene.Add(new E.Mesh({ geometry: trunk, material: barkMaterial, transform }));
            scene.Add(new E.Mesh({ geometry: leaves, material: leafMaterial, transform }));
        }
    }
    // Views: y is the height above the ground under the point.
    const views = {
        wide: { position: [2, 2.2, 10], target: [-2, 1.2, -14], fov: 55 },
        edge: { position: [0, 0.62, 6], target: [0, 0.75, -24], fov: 40 },
        trees: { position: [6, 1.7, -8.5], target: [6, 5.5, -16], fov: 55 },
        close: { position: [0.3, 0.45, 2.2], target: [-0.6, 0.15, -1.5], fov: 50 },
        shadow: { position: [-12, 8, 0], target: [-11.5, 0, -6.5], fov: 45 },
        scale: { position: [0, 24, 40], target: [0, 0, -10], fov: 60 },
    };
    const raw = views[extra.view ?? "wide"];
    const ground = point => [point[0], point[1] + terrain.HeightAt(point[0], point[2]), point[2]];
    const view = { ...raw, position: ground(raw.position), target: ground(raw.target) };
    if (extra.dolly) {
        const d = [view.target[0] - view.position[0], 0, view.target[2] - view.position[2]];
        const l = Math.hypot(...d);
        view.position = view.position.map((v, k) => v + d[k] / l * extra.dolly);
        view.target = view.target.map((v, k) => v + d[k] / l * extra.dolly);
    }
    const camera = new E.PerspectiveCamera({ ...view, near: 0.05, far: 400 });
    return { scene, camera, grass, terrain };
}

function build(E, kind, extra) {
    return kind === "showcase" ? showcase(E) : meadow(E, extra);
}

const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };

/** Renders one frame; the canvas pixels (base64, bottom-up rows) and the renderer stats. */
window.frame = ({ engine = "current", kind = "meadow", extra = {}, width, height, options = {}, antialias = true }) => {
    const E = engines[engine];
    if (!E) throw new Error("no " + engine + " engine");
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const { scene, camera } = build(E, kind, extra);
    camera.aspect = width / height;
    renderer.Render(scene, camera);
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const result = { pixels: encode(pixels), stats: JSON.parse(JSON.stringify(renderer.stats)), warnings: [...renderer.warnings ?? []],
        renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), error: gl.getError() };
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
};

/**
 * Scale (section 5): median frame ms (Render + a 1-pixel readback), the grass selection and
 * RenderQueue CPU ms, blades drawn; and per-instance culling of the same blades for comparison.
 */
window.scale = ({ width, height, frames = 5, extra = {}, options = {} }) => {
    const E = engines.current;
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const built = meadow(E, { view: "scale", ...extra });
    const { scene, camera, grass } = built;
    camera.aspect = width / height;
    const gl = renderer.gl, pixel = new Uint8Array(4);
    const once = () => { renderer.Render(scene, camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); };
    once();
    const samples = [], select = [], queue = [];
    for (let i = 0; i < frames; i++) {
        const start = performance.now(); once(); samples.push(performance.now() - start);
        select.push(renderer.stats.grass?.ms ?? 0);
        const q = performance.now(); renderer.renderQueue.Build(scene.GetRenderableObjects(), camera, []); queue.push(performance.now() - q);
    }
    const median = list => list.slice().sort((a, b) => a - b)[list.length >> 1];
    const result = { frame: median(samples), select: median(select), queue: median(queue), stats: JSON.parse(JSON.stringify(renderer.stats)),
        placed: grass?.count ?? 0, chunks: grass?.meshes.length ?? 0, error: gl.getError() };
    if (grass) {
        // The chunks the colour pass draws (in the frustum), their blades, and those the vertex
        // stage keeps (rank below the density at the blade: thinning times the fade).
        const visible = new Set(renderer.renderQueue.Build(scene.GetRenderableObjects(), camera, []));
        const lod = grass.lodUniform, cam = camera.position;
        let kept = 0, drawn = 0, chunks = 0;
        for (const mesh of grass.meshes) {
            if (!mesh.count || !visible.has(mesh)) continue;
            chunks++; drawn += mesh.count;
            for (let k = 0; k < mesh.count; k++) {
                const o = k * 16, d = Math.hypot(mesh.matrices[o + 12] - cam[0], mesh.matrices[o + 13] - cam[1], mesh.matrices[o + 14] - cam[2]);
                const thin = d > lod[0] ? (lod[0] / d) ** 2 : 1, t = Math.min(1, Math.max(0, (d - lod[1]) / (lod[2] - lod[1])));
                if (mesh.colors[k * 4 + 3] < thin * (1 - t * t * (3 - 2 * t))) kept++;
            }
        }
        Object.assign(result, { kept, drawn, visibleChunks: chunks });
        // Per-instance CPU culling of the same drawn blades (InstanceCuller.Compact): first call
        // builds the spheres, then the median of the steady-state calls.
        const culler = new InstanceCuller(), pack = { matrices: new Float32Array(0), colors: new Float32Array(0) };
        const planes = FrustumPlanes(multiply(camera.projectionMatrix, camera.viewMatrix));
        const model = grass.transform.GetMatrix();
        let t = performance.now();
        for (const mesh of grass.meshes) if (mesh.count && visible.has(mesh)) culler.Compact(mesh, model, planes, pack);
        result.instanceCullFirst = performance.now() - t;
        const steady = [];
        for (let i = 0; i < 3; i++) {
            t = performance.now();
            for (const mesh of grass.meshes) if (mesh.count && visible.has(mesh)) culler.Compact(mesh, model, planes, pack);
            steady.push(performance.now() - t);
        }
        result.instanceCull = median(steady);
    }
    renderer.Dispose();
    E.WebGL3DRenderer.ReleaseContext(gl);
    return result;
};
function multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; out[c * 4 + r] = s; }
    return out;
}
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

/** Rec. 709 luminance (0..1) of each pixel. */
function luminance(pixels, n) {
    const out = new Float32Array(n);
    for (let p = 0; p < n; p++) out[p] = (0.2126 * pixels[p * 4] + 0.7152 * pixels[p * 4 + 1] + 0.0722 * pixels[p * 4 + 2]) / 255;
    return out;
}
/** 2×2 box downsample of a luminance image. */
function downsample(values, width, height) {
    const w = width >> 1, h = height >> 1, out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = 2 * y * width + 2 * x;
        out[y * w + x] = (values[p] + values[p + 1] + values[p + width] + values[p + width + 1]) / 4;
    }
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
    const engines = await page.evaluate(() => window.engines);
    if (BASELINE && !engines.includes("baseline")) throw new Error(`--baseline ${BASELINE}: src/3d/index.js did not load`);
    const frame = options => page.evaluate(o => window.frame(o), { width: WIDTH, height: HEIGHT, ...options });
    const save = async (name, pixels, width = WIDTH, height = HEIGHT) => { if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `${name}.png`), png(pixels, width, height)); } };
    const MSAA = { aa: "msaa" };

    console.log(`vegetation-check ${WIDTH}×${HEIGHT}`);
    if (SECTIONS.has(1)) {
        console.log(`1. unused = identical frames${BASELINE ? ` to the engine at ${BASELINE}` : " (no --baseline: hashes only)"}`);
        for (const [name, options] of [["LDR", {}], ["HDR + bloom + FXAA", { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }],
            ["MSAA", MSAA], ["LDR + ao", { ao: true }]]) {
            const current = await frame({ kind: "showcase", options });
            if (name === "LDR") console.log(`  ${current.renderer} (UNMASKED_RENDERER_WEBGL)`);
            const hash = sha(bytes(current.pixels));
            if (BASELINE) {
                const before = sha(bytes((await frame({ engine: "baseline", kind: "showcase", options })).pixels));
                gate(`${name}: = baseline engine`, before === hash, `sha256 ${hash.slice(0, 16)} vs ${before.slice(0, 16)}`);
            } else console.log(`    ${name}: sha256 ${hash.slice(0, 16)}`);
        }
    }

    if (SECTIONS.has(2)) {
        console.log("2. static camera: wind off = identical frames at any clock; wind on = deterministic per clock");
        for (const [name, options] of [["FXAA", {}], ["MSAA (alpha-to-coverage)", MSAA]]) {
            const calm = time => frame({ extra: { wind: [1, 0.35, 0, 0], time }, options });
            const a = await calm(1), b = await calm(7);
            gate(`${name}: wind off, clock 1 s = 7 s`, sha(bytes(a.pixels)) === sha(bytes(b.pixels)) && a.error === 0, `sha256 ${sha(bytes(a.pixels)).slice(0, 16)} vs ${sha(bytes(b.pixels)).slice(0, 16)}; blades drawn ${a.stats.grass?.blades}`);
            const w1 = await frame({ extra: { time: 3 }, options }), w2 = await frame({ extra: { time: 3 }, options }), w3 = await frame({ extra: { time: 3.5 }, options });
            const h1 = sha(bytes(w1.pixels)), h2 = sha(bytes(w2.pixels)), h3 = sha(bytes(w3.pixels));
            gate(`${name}: wind on, same clock = same frame, other clock differs`, h1 === h2 && h1 !== h3, `${h1.slice(0, 12)} / ${h2.slice(0, 12)} / ${h3.slice(0, 12)}`);
        }
    }

    if (SECTIONS.has(3)) {
        console.log(`3. shimmer: dolly of ${FRAMES} frames, 2 cm a step (walking speed at 60 fps; wind off); silhouette = edge pixels next to the sky`);
        const step = 0.02, SKY = [153, 184, 224];
        const runs = [
            ["grass horizon", "FXAA", {}, {}, true], ["grass horizon", "MSAA", MSAA, {}, true],
            ["grass horizon", "FXAA, no widening / pixel clamp (maxWiden 1)", {}, { maxWiden: 1 }, false], ["grass horizon", "no AA", { aa: "none" }, {}, false],
            ["grass horizon", "control: the same view without grass (terrain and trunks), FXAA", {}, { grass: false }, false],
            ["tree cards", "FXAA, FoliageMaterial", {}, {}, true], ["tree cards", "MSAA, FoliageMaterial (alpha-to-coverage)", MSAA, {}, true],
            ["tree cards", "FXAA, hard alpha test (StandardMaterial)", {}, { foliage: false }, false], ["tree cards", "MSAA, hard alpha test (StandardMaterial)", MSAA, { foliage: false }, false],
        ];
        for (const [subject, name, options, extra, gated] of runs) {
            const view = subject === "tree cards" ? "trees" : "edge";
            const sums = { silhouette: [0, 0, 0], edges: [0, 0, 0] };
            let worst = 0, pairs = 0;
            let previous = null, previousRef = null, previousSky = null;
            for (let i = 0; i < FRAMES; i++) {
                const base = { view, wind: [1, 0.35, 0, 0], dolly: i * step, ...extra };
                const shot = await frame({ extra: base, options });
                const ref = await frame({ extra: base, options, width: WIDTH * 2, height: HEIGHT * 2 });
                const n = WIDTH * HEIGHT, pixels = bytes(shot.pixels);
                const L = luminance(pixels, n), R = downsample(luminance(bytes(ref.pixels), n * 4), WIDTH * 2, HEIGHT * 2);
                const sky = new Uint8Array(n);
                for (let p = 0; p < n; p++) sky[p] = Math.abs(pixels[p * 4] - SKY[0]) + Math.abs(pixels[p * 4 + 1] - SKY[1]) + Math.abs(pixels[p * 4 + 2] - SKY[2]) <= 6 ? 1 : 0;
                if (i === 0 && gated && name.startsWith("FXAA")) await save(subject === "tree cards" ? "tree-cards-edge" : "grass-edge", pixels);
                if (previous) {
                    const mask = edges(previous, WIDTH, HEIGHT), mask2 = edges(L, WIDTH, HEIGHT);
                    const pair = { silhouette: [0, 0, 0], edges: [0, 0, 0] };
                    for (let y = 1; y < HEIGHT - 1; y++) for (let x = 1; x < WIDTH - 1; x++) {
                        const p = y * WIDTH + x;
                        if (!mask[p] && !mask2[p]) continue;
                        const d = L[p] - previous[p], dr = R[p] - previousRef[p];
                        let nearSky = false;
                        for (let dy = -1; dy <= 1 && !nearSky; dy++) for (let dx = -1; dx <= 1; dx++) if (sky[p + dy * WIDTH + dx] || previousSky[p + dy * WIDTH + dx]) { nearSky = true; break; }
                        for (const key of nearSky ? ["silhouette", "edges"] : ["edges"]) { pair[key][0] += Math.abs(d); pair[key][1] += Math.abs(d - dr); pair[key][2]++; }
                    }
                    for (const key of ["silhouette", "edges"]) for (let k = 0; k < 2; k++) sums[key][k] += pair[key][k] / Math.max(1, pair[key][2]);
                    for (const key of ["silhouette", "edges"]) sums[key][2] = pair[key][2];
                    worst = Math.max(worst, pair.edges[1] / Math.max(1, pair.edges[2]));
                    pairs++;
                }
                previous = L; previousRef = R; previousSky = sky;
            }
            const f = key => `${sums[key][2]} px, |ΔL| ${(sums[key][0] / pairs).toFixed(4)}, flicker ${(sums[key][1] / pairs).toFixed(4)}`;
            const line = `all edges ${f("edges")} (worst pair ${worst.toFixed(4)}); silhouette ${f("silhouette")}`;
            if (gated) gate(`${subject}, ${name}: flicker at the edges ≤ 0.05`, worst <= 0.05, line);
            else console.log(`    (reported) ${subject}, ${name}: ${line}`);
        }
    }

    if (SECTIONS.has(4)) {
        console.log("4. the wind moves the shadows (tree out of view, its shadow on the ground)");
        const shot = (time, wind) => frame({ extra: { view: "shadow", grass: false, time, wind }, options: { aa: "none" } });
        const calm = [1, 0.35, 0, 0];
        const a = bytes((await shot(2, undefined)).pixels), b = bytes((await shot(2.6, undefined)).pixels);
        const c = bytes((await shot(2, calm)).pixels), d = bytes((await shot(2.6, calm)).pixels);
        let moved = 0, still = 0;
        for (let p = 0; p < WIDTH * HEIGHT * 4; p += 4) {
            // The ground (green in both frames; the trunk is brown).
            if (a[p + 1] <= a[p] + 4 || b[p + 1] <= b[p] + 4) continue;
            if (Math.abs(a[p] - b[p]) + Math.abs(a[p + 1] - b[p + 1]) + Math.abs(a[p + 2] - b[p + 2]) > 6) moved++;
            if (c[p] !== d[p] || c[p + 1] !== d[p + 1] || c[p + 2] !== d[p + 2]) still++;
        }
        gate("wind on: the shadow changes between clocks 2 s and 2.6 s; wind off: it does not", moved > 50 && still === 0, `${moved} px changed with wind, ${still} without`);
        await save("shadow-wind", a);
    }

    if (SECTIONS.has(5)) {
        console.log(`5. scale: ≥ 1 M blades in the colour pass at ${WIDTH}×${HEIGHT} (SwiftShader: frame times relative only)`);
        const scale = options => page.evaluate(o => window.scale(o), { width: WIDTH, height: HEIGHT, frames: 3, ...options });
        const field = { density: 140, lodDistance: 80, fadeStart: 90, fadeEnd: 110 };
        const withGrass = await scale({ extra: field });
        const without = await scale({ extra: { ...field, grass: false } });
        const g = withGrass.stats.grass ?? {};
        console.log(`    placed ${withGrass.placed} blades in ${withGrass.chunks} chunks; selected by distance: ${g.chunks} chunks, ${g.blades} blades; in the frustum (colour pass): ${withGrass.visibleChunks} chunks, ${withGrass.drawn} blades (stats.instances ${withGrass.stats.instances}), ${withGrass.kept} kept by the vertex LOD; draws ${withGrass.stats.drawCalls}, culled meshes ${withGrass.stats.culled}`);
        gate("≥ 1 M visible blades drawn and kept, no GL error", withGrass.stats.instances >= 1e6 && withGrass.kept >= 1e6 && withGrass.error === 0, `${withGrass.stats.instances} drawn, ${withGrass.kept} kept`);
        console.log(`    CPU per frame: grass selection (per chunk) ${withGrass.select.toFixed(3)} ms; RenderQueue.Build ${withGrass.queue.toFixed(3)} ms (${without.queue.toFixed(3)} ms without grass)`);
        console.log(`    for comparison, per-instance CPU culling of the same visible blades (InstanceCuller.Compact): ${withGrass.instanceCull.toFixed(1)} ms per pass (first call, building the spheres: ${withGrass.instanceCullFirst.toFixed(1)} ms)`);
        console.log(`    frame (Render + readback, median): ${withGrass.frame.toFixed(0)} ms with grass, ${without.frame.toFixed(0)} ms without (+${(withGrass.frame - without.frame).toFixed(0)} ms, software)`);
        const meadowGrass = await scale({ extra: { view: "wide" } }), meadowBare = await scale({ extra: { view: "wide", grass: false } });
        const meadowStandard = await scale({ extra: { view: "wide", grass: false, foliage: false } });
        console.log(`    meadow view (defaults, 64 blades/m²): ${meadowGrass.stats.instances} blades drawn, ${meadowGrass.kept} kept; frame ${meadowGrass.frame.toFixed(0)} ms with grass + FoliageMaterial trees, ${meadowBare.frame.toFixed(0)} ms without grass, ${meadowStandard.frame.toFixed(0)} ms with StandardMaterial trees; selection ${meadowGrass.select.toFixed(3)} ms`);
        const lod = await scale({ extra: { density: 110 } });
        console.log(`    with the default LOD (lodDistance 12, fade 50-70 m): ${lod.stats.instances} blades drawn, ${lod.kept} kept; frame ${lod.frame.toFixed(0)} ms; selection ${lod.select.toFixed(3)} ms`);
    }

    if (SECTIONS.has(6)) {
        console.log("6. screenshots");
        const ao = { ao: true };
        const before = await frame({ extra: { grass: false, foliage: false }, options: ao });
        const after = await frame({ extra: {}, options: ao });
        const afterNoAo = await frame({ extra: {}, options: {} });
        const hdr = { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, ao: true };
        const hdrAfter = await frame({ extra: {}, options: hdr });
        const close = await frame({ extra: { view: "close", interactor: "near" }, options: { ...ao, aa: "msaa" } });
        const closeCalm = await frame({ extra: { view: "close" }, options: { ...ao, aa: "msaa" } });
        for (const shot of [before, after, afterNoAo, hdrAfter, close, closeCalm]) if (shot.error) failed = true;
        console.log(`    after: ${after.stats.grass?.blades} blades in ${after.stats.grass?.chunks} chunks, selection ${after.stats.grass?.ms.toFixed(3)} ms, draws ${after.stats.drawCalls}`);
        // Interaction: a sphere in the grass (wind on, same clock) changes the frame around it only.
        const pushed = bytes(close.pixels), calm = bytes(closeCalm.pixels);
        let changed = 0, left = 0;
        for (let p = 0; p < WIDTH * HEIGHT; p++) {
            if (Math.abs(pushed[p * 4] - calm[p * 4]) + Math.abs(pushed[p * 4 + 1] - calm[p * 4 + 1]) + Math.abs(pushed[p * 4 + 2] - calm[p * 4 + 2]) > 9) { changed++; if (p % WIDTH < WIDTH / 2) left++; }
        }
        gate("interaction sphere bends the blades around it", changed > 1000, `${changed} px changed (${(left / Math.max(1, changed) * 100).toFixed(0)}% in the left half, where the sphere is)`);
        await save("meadow-before", bytes(before.pixels));
        await save("meadow-after", bytes(after.pixels));
        await save("meadow-after-ao-off", bytes(afterNoAo.pixels));
        await save("meadow-after-hdr", bytes(hdrAfter.pixels));
        await save("grass-closeup-interaction", bytes(close.pixels));
        await save("grass-closeup", bytes(closeCalm.pixels));
        if (OUT) console.log(`    PNGs in ${OUT}`);
    }

    if (errors.length) { failed = true; console.log("page errors / warnings:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "vegetation-check: FAIL" : "vegetation-check: PASS");
process.exit(failed ? 1 : 0);
