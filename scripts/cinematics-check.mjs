// Checks of CIN-02: camera blends between sequence shots and the screen overlay tracks.
//
//   node scripts/cinematics-check.mjs [--out dir]        (npm run check:cinematics)
//
// 1. Camera blend continuity (Node, no GPU): a sequence of four shots (a cut, a blend, a blend
//    that starts while another runs, a long eased blend onto a moving camera node) sampled every
//    millisecond: the largest position / direction / field-of-view step per millisecond inside the
//    blends and across every shot boundary, against the same shots cut (the jump a cut makes).
// 2. Deterministic seek: 400 seeks in a shuffled order give the same camera and overlay states,
//    bit for bit, as a linear scrub, and playback in uneven frames lands on them.
// 3. Overlays: letterbox bar heights against the aspect formula, the fade's colour ramp, subtitle
//    cues and their fades.
// 4. Screenshot (--out, Playwright, device scale 2): a 3D scene seen through a blending sequence
//    camera with the engine's overlay drawn by the SequencePlayer on a UI canvas above it
//    (letterbox, subtitle, a fade starting).
//
// Playwright is optional: without it section 4 is skipped.
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SequencePlayer, LetterboxBar } from "../src/core/index.js";
import { Level3D, Transform3D, PerspectiveCamera } from "../src/3d/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const OUT = option("out", null);

let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };

const SHOTS = [
    { start: 0, camera: "wide", fov: 55 },
    { start: 3, camera: "close", fov: 30 },                                   // a cut
    { start: 6, camera: "side", fov: 40, blend: 1.5, ease: "smooth" },       // a blend
    { start: 7, camera: "top", blend: 1, ease: "easeInOut" },                // starts while the previous one runs
    { start: 10, camera: "dolly", fov: 35, blend: 2.5, ease: "easeOut" },    // onto a moving node
];
const TRACKS = [
    { kind: "transform", target: "dolly", tracks: [{ property: "position", keys: [[9, [6, 1.6, 6]], [15, [0, 1.6, 3]]] }] },
    { kind: "letterbox", aspect: 2.39, keys: [{ at: 0, value: 0 }, { at: 1.5, value: 1, ease: "easeOut" }, { at: 13, value: 1 }, { at: 14.5, value: 0 }] },
    { kind: "fade", keys: [{ at: 0, value: 1 }, { at: 1.2, value: 0 }, { at: 13.5, value: 0 }, { at: 15, value: 1, color: [0.02, 0.01, 0.03] }] },
    { kind: "subtitle", cues: [{ start: 1.5, end: 4.5, text: "The gate has been closed for a hundred years.", speaker: "Mira" }, { start: 6.2, end: 9, text: "Then someone opened it last night." }] },
];

function world() {
    const nodes = {
        wide: new Transform3D({ position: [0, 3, 12] }),
        close: new Transform3D({ position: [4, 1.8, 7.5], rotation: [-0.05, 0.42, 0] }),
        side: new Transform3D({ position: [-9, 2.5, 4], rotation: [-0.08, -1.1, 0] }),
        top: new Transform3D({ position: [0, 12, 0.01], rotation: [-1.5, 0, 0] }),
        dolly: new Transform3D({ position: [6, 1.6, 6], rotation: [0, 0.75, 0] }),
    };
    return nodes;
}
function director(shots, { nodes = world(), camera = new PerspectiveCamera({ fov: 55 }) } = {}) {
    const json = { schema: "gameforge.sequence/2", name: "gate", duration: 15, tracks: [{ kind: "camera", shots }, ...TRACKS] };
    const player = new SequencePlayer({ playOnStart: false }, { sequence: json, node: id => nodes[id] ?? null,
        onCamera: (target, shot, time, layers) => Level3D.FollowShot(camera, target, shot, { layers }) });
    return { nodes, camera, player };
}
const pose = d => ({ p: [...d.camera.position], f: d.camera.target.map((v, k) => v - d.camera.position[k]), fov: d.camera.fov });
const dist = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.reduce((s, v, k) => s + v * b[k], 0) / Math.hypot(...a) / Math.hypot(...b))));

console.log("cinematics-check");
console.log("1. camera blend continuity (1 ms steps)");
{
    const d = director(SHOTS);
    const step = 0.001;
    const at = t => { d.player.Seek(t); return pose(d); };
    const jump = (a, b) => ({ p: dist(a.p, b.p), f: angle(a.f, b.f), fov: Math.abs(a.fov - b.fov) });
    // Every 1 ms step of the sequence, away from the shot boundaries.
    const marks = [...new Set(SHOTS.flatMap(shot => [shot.start, ...(shot.blend ? [shot.start + shot.blend] : [])]))].filter(m => m > 0).sort((a, b) => a - b);
    const inside = { p: 0, f: 0, fov: 0 };
    let previous = at(0);
    for (let i = 1; i <= 15000; i++) {
        const t = i * step, now = at(t);
        if (!marks.some(m => Math.abs(m - t) < 1.5 * step)) { const j = jump(now, previous); inside.p = Math.max(inside.p, j.p); inside.f = Math.max(inside.f, j.f); inside.fov = Math.max(inside.fov, j.fov); }
        previous = now;
    }
    // Across each boundary: the larger of the steps just before and just after it.
    const boundaries = marks.map(m => {
        const before = jump(at(m), at(m - step)), after = jump(at(m + step), at(m));
        const cut = SHOTS.some(shot => shot.start === m && !(shot.blend > 0));
        return { at: m, cut, p: Math.max(before.p, after.p), f: Math.max(before.f, after.f), fov: Math.max(before.fov, after.fov) };
    });
    const smooth = boundaries.filter(b => !b.cut), cuts = boundaries.filter(b => b.cut);
    for (const b of boundaries) console.log(`    t=${b.at.toFixed(3)} ${b.cut ? "cut  " : "blend"}: largest 1 ms step ${b.p.toFixed(4)} m, ${(b.f * 180 / Math.PI).toFixed(3)}°, fov ${b.fov.toFixed(3)}°`);
    console.log(`    largest 1 ms step elsewhere: ${inside.p.toFixed(4)} m, ${(inside.f * 180 / Math.PI).toFixed(3)}°, fov ${inside.fov.toFixed(3)}°`);
    gate("no discontinuity at blend boundaries", smooth.every(b => b.p <= inside.p * 1.05 + 1e-6 && b.f <= inside.f * 1.05 + 1e-6 && b.fov <= inside.fov * 1.05 + 1e-6),
        `${smooth.length} boundaries, largest ${Math.max(...smooth.map(b => b.p)).toFixed(4)} m / ${(Math.max(...smooth.map(b => b.f)) * 180 / Math.PI).toFixed(3)}° per ms (the blends' own largest: ${inside.p.toFixed(4)} m / ${(inside.f * 180 / Math.PI).toFixed(3)}°)`);
    gate("a cut still cuts", cuts.length === 1 && cuts[0].p > 1, `jump ${cuts[0]?.p.toFixed(2)} m at t=${cuts[0]?.at}`);
    const asCuts = director(SHOTS.map(({ blend, ease, ...shot }) => shot));
    const jumps = SHOTS.slice(2).map(shot => { asCuts.player.Seek(shot.start - 1e-6); const a = pose(asCuts); asCuts.player.Seek(shot.start); return dist(pose(asCuts).p, a.p); });
    console.log(`    the same shots cut: jumps of ${jumps.map(v => v.toFixed(2)).join(", ")} m`);
}

console.log("2. deterministic seek");
{
    const state = d => JSON.stringify({ ...pose(d), o: d.player.overlay, l: d.player.cameraLayers.map(layer => [layer.shot.camera, layer.weight]) });
    const reference = director(SHOTS);
    const times = Array.from({ length: 400 }, (_, i) => i * 15 / 399);
    const expected = times.map(t => { reference.player.Seek(t); return state(reference); });
    const shuffled = director(SHOTS);
    let seed = 7;
    const order = [...times.keys()].sort(() => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; });
    let mismatches = 0;
    for (const index of order) { shuffled.player.Seek(times[index]); const got = state(shuffled); if (got !== expected[index]) { if (!mismatches) console.log(times[index], got, expected[index]); mismatches++; } }
    gate("shuffled seeks = linear scrub", mismatches === 0, `${mismatches} of ${times.length} differ`);
    const play = director(SHOTS);
    play.player.Play();
    let worst = 0;
    for (let i = 0; i < 300; i++) {
        play.player.OnUpdate(0.017 + (i % 7) * 0.006);
        reference.player.Seek(play.player.time);
        worst = Math.max(worst, dist(pose(play).p, pose(reference).p));
        if (!play.player.playing) break;
    }
    gate("playback = seek at the same time", worst === 0, `largest difference ${worst} m`);
}

console.log("3. overlays");
{
    const d = director(SHOTS);
    d.player.Seek(5);
    const bar = LetterboxBar(d.player.overlay, 1920, 1080);
    gate("letterbox bars crop 16:9 to 2.39:1", Math.abs(bar - (1080 - 1920 / 2.39) / 2) < 1e-9, `${bar.toFixed(2)} px each at 1920×1080`);
    d.player.Seek(0.75);
    const halfway = d.player.overlay.letterbox;
    d.player.Seek(14.25);
    const fadeColor = d.player.overlay.fadeColor, fade = d.player.overlay.fade;
    gate("fade and letterbox ramps", halfway > 0.5 && halfway < 1 && fade > 0.4 && fade < 0.6 && fadeColor[0] < 0.02, `letterbox ${halfway.toFixed(3)} at 0.75 s (easeOut), fade ${fade.toFixed(3)} towards ${fadeColor.map(v => v.toFixed(3))} at 14.25 s`);
    d.player.Seek(1.55);
    const cue = d.player.overlay.subtitle;
    gate("subtitle cue and fade-in", cue?.speaker === "Mira" && Math.abs(cue.alpha - 1 / 3) < 1e-6, `"${cue?.text}" alpha ${cue?.alpha.toFixed(3)} (0.05 s into a 0.15 s fade)`);
}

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

if (OUT) {
    console.log(`4. screenshot (device scale 2) to ${OUT}`);
    const chromium = await playwright();
    if (!chromium) console.log("    skipped (Playwright is not installed)");
    else {
        const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000">
<div id="frame" style="position:relative;width:800px;height:450px"><canvas id="gl" style="position:absolute;width:800px;height:450px"></canvas><canvas id="ui" style="position:absolute;width:800px;height:450px"></canvas></div>
<script type="module">
import * as E from "/src/3d/index.js";
import { SequencePlayer } from "/src/core/index.js";
const T = (position, scale = [1, 1, 1], rotation = [0, 0, 0]) => new E.Transform3D({ position, scale, rotation });
const ratio = window.devicePixelRatio;
const gl = document.getElementById("gl"), ui = document.getElementById("ui");
for (const c of [gl, ui]) { c.width = 800 * ratio; c.height = 450 * ratio; }
const renderer = new E.WebGL3DRenderer(gl, { assets: null, autoResize: false, hdr: true, outputTransform: "aces-fit-srgb", bloom: { intensity: 0.2 } });
const scene = new E.Scene3D();
scene.sky = new E.Sky({ type: "gradient", params: { zenith: [0.05, 0.07, 0.16], horizon: [0.7, 0.42, 0.3] } });
scene.Add(new E.EnvironmentLight({ source: "sky", size: 32, levels: 5, intensity: 0.7 }));
scene.Add(new E.DirectionalLight({ direction: [0.6, -0.35, -0.7], intensity: 2.2, color: [1, 0.75, 0.5], castShadow: true, shadowDistance: 30 }));
scene.Add(new E.AmbientLight({ intensity: 0.08 }));
const stone = new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.42, 0.4, 0.38, 1], roughness: 0.85 });
scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(80, 80), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.2, 0.22, 0.15, 1], roughness: 0.95 }) }));
for (const x of [-2.2, 2.2]) scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: stone, transform: T([x, 2.5, 0], [1.2, 5, 1.2]) }));
scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: stone, transform: T([0, 5.4, 0], [5.8, 1, 1.4]) }));
scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ emissiveColor: [0.4, 0.7, 1], emissiveIntensity: 1.6, albedoColor: [0, 0, 0, 1] }), transform: T([0, 2.4, 0], [3.2, 4.6, 0.1]), castShadow: false }));
scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.35), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.6, 0.2, 0.15, 1], roughness: 0.5 }), transform: T([1.2, 1.3, 3]) }));
scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ brdf: "ggx", albedoColor: [0.25, 0.2, 0.35, 1], roughness: 0.6 }), transform: T([1.2, 0.55, 3], [0.5, 1.1, 0.35]) }));
const camera = new E.PerspectiveCamera({ fov: 55, near: 0.1, far: 300 });
scene.Add(camera);
const nodes = ${JSON.stringify({})};
const make = ${world.toString()};
const built = make.call(null);
const json = ${JSON.stringify({ schema: "gameforge.sequence/2", name: "gate", duration: 15, tracks: [{ kind: "camera", shots: SHOTS }, ...TRACKS] })};
const player = new SequencePlayer({ playOnStart: false }, { sequence: json, node: id => built[id] ?? null,
    onCamera: (target, shot, time, layers) => E.Level3D.FollowShot(camera, target, shot, { layers }) });
player.level = { ui: { screen: { Context: ui.getContext("2d") } } };
window.shoot = t => {
    player.Seek(t);
    renderer.Render(scene, camera);
    const ctx = ui.getContext("2d");
    ctx.clearRect(0, 0, ui.width, ui.height);
    player.OnGUI();
    return JSON.stringify(player.overlay);
};
window.ready = true;
</script>`;
        const pageSource = PAGE.replace("const make = function world() {", "const make = function world() {").replace(/new Transform3D/g, "new E.Transform3D");
        const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };
        const server = createServer(async (request, response) => {
            const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
            if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(pageSource); return; }
            const file = normalize(join(ROOT, path));
            if (!file.startsWith(ROOT)) { response.writeHead(403); response.end(); return; }
            try { const body = await readFile(file); response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }); response.end(body); } catch { response.writeHead(404); response.end(); }
        });
        await new Promise(done => server.listen(0, "127.0.0.1", done));
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 800, height: 450 } });
            const errors = [];
            page.on("pageerror", error => errors.push(error.message));
            await page.goto(`http://127.0.0.1:${server.address().port}/`);
            await page.waitForFunction(() => window.ready === true);
            await mkdir(OUT, { recursive: true });
            for (const [name, t] of [["cinematic-letterbox-subtitle", 4.2], ["cinematic-blend", 6.75], ["cinematic-fade-out", 14.4]]) {
                const overlay = JSON.parse(await page.evaluate(time => window.shoot(time), t));
                await page.locator("#frame").screenshot({ path: join(OUT, `${name}.png`) });
                console.log(`    ${name}.png (t=${t}): letterbox ${overlay.letterbox.toFixed(2)}, fade ${overlay.fade.toFixed(2)}, subtitle ${overlay.subtitle ? JSON.stringify(overlay.subtitle.text) : "none"}`);
            }
            gate("screenshots without page errors", errors.length === 0, errors.join(" | ") || "none");
        } finally {
            await browser.close();
            server.close();
        }
    }
}
process.exit(failed ? 1 : 0);
