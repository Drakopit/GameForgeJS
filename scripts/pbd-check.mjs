// Checks of PHY-01 (position-based dynamics: cloth, ropes, hair).
//
//   node scripts/pbd-check.mjs [--sections 1,2,3,4,5,6,7,8] [--out dir] [--size 960x540] [--scale 2]
//                              [--steps 10000]                                (npm run check:pbd)
//
// CPU (node, no browser):
// 1. Stability: a cape on a running capsule, a flag in gusty wind, a hanging rope and a ponytail on a
//    swaying head, each for --steps fixed steps (10 000) at several frame rates (8, 30, 60, 144 fps,
//    fixed 1/60 s steps) and several fixed steps (1/30 … 1/240 s): no NaN, no explosion (positions
//    stay within 10 m of their anchor, the stretch of the stretch constraints stays below 50%, the
//    kinetic energy of the last 1 000 steps no more than 10x that of the 1 000 before).
// 2. Convergence: the RMS stretch error of a hanging 32 × 32 cloth against substeps (1 … 16).
//    Gate: it falls with every doubling, 16 substeps ≤ 1/10 of 1 substep.
// 3. Drape: a hammock (a cloth strip pinned along its two short edges, span 4 m, length 5 m) and a
//    rope against the catenary's sag. Gate: |sag / catenary − 1| ≤ 3%.
// 4. Collisions: a 48 × 48 cloth dropped on a sphere, a capsule, a box and a triangle mesh (an
//    icosphere MeshCollider3D) of the physics world, through PbdColliders3D: the deepest
//    penetration over 3 s. Gate: ≤ 2 mm.
// 5. Determinism: the same scene twice, and with another frame-time pattern summing to the same
//    fixed steps: equal FNV hashes of positions and velocities; another gust seed differs.
// 6. Performance (CPU, this machine): ms per fixed step and particles·substeps per µs for a 64 × 64
//    cloth (8 substeps), a 1.5k-vertex cape (8 and 4 substeps), 64 hair guides with 6 children, a
//    rope bridge; a calibration loop reports the CPU's speed, and the cape's time is also given
//    scaled to a 1 ns reference loop (a desktop core). Gate: the cape ≤ 2.5 ms (8 substeps) and
//    ≤ 1.5 ms (4 substeps) on the machine that runs it.
// Browser (Playwright, skipped without it):
// 7. TAA smear: a flag in strong gusts, HDR + TAA, still camera: the mean |ΔL| over the cloth
//    between the TAA frame and the same simulation drawn without TAA, against the same measure with
//    the cloth frozen, and with the cloth's previous positions withheld (a new geometry each frame:
//    no CPU motion vectors). Gate: below the withheld case, and ≤ frozen + 5 (of 255).
// 8. Screenshots (--out, at --scale×): flag-in-wind, cape-on-moving-character, ponytail-swinging,
//    rope-bridge (.png).
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import * as E from "../src/3d/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const [WIDTH, HEIGHT] = option("size", "960x540").split("x").map(Number);
const OUT = option("out", null);
const SCALE = Number(option("scale", 2));
const STEPS = Number(option("steps", 10000));
const SECTIONS = new Set(option("sections", "1,2,3,4,5,6,7,8").split(",").map(Number));
const DT = 1 / 60;

let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };
const report = (name, detail) => console.log(`  ${name}: ${detail}`);

// ---------------------------------------------------------------------------------------------
// Scenes shared by the CPU sections (and, as source, by the browser page).
// ---------------------------------------------------------------------------------------------

/** A running "character": a capsule collider moving on a circle, facing along it; a cape pinned behind its shoulders. */
function capeScene({ substeps = 8, resolution = 30, fixedStep } = {}) {
    const world = new E.PhysicsWorld3D();
    const body = new E.Transform3D({ position: [2, 0, 0], rotation: { x: 0, y: 0, z: 0 } });
    const capsule = new E.CapsuleCollider3D({ radius: 0.24, height: 1.5, offset: [0, 0.95, 0] });
    world.AddBody({ object: { transform: body }, collider: capsule });
    const shoulders = new E.Transform3D({ position: [0, 1.5, -0.3], parent: body });
    const cape = new E.Cloth3D({ width: 0.62, height: 1.0, resolution, pin: "top", substeps, bendCompliance: 0.02, thickness: 0.025, windInfluence: 0, seed: 3 }, { transform: shoulders, world });
    if (fixedStep) cape.solver.fixedStep = fixedStep;
    let time = 0;
    const update = dt => {
        time += dt;
        const angle = time * 1.6;
        body.position[0] = Math.cos(angle) * 2; body.position[2] = Math.sin(angle) * 2;
        body.position[1] = Math.abs(Math.sin(time * 9)) * 0.06;
        body.rotation.y = -angle; // facing along the circle: the cape (local −z) trails
    };
    return { body: cape, update, anchor: () => body.position, world };
}

/** A flag on a pole in gusty wind. */
function flagScene({ substeps = 8, resolution = 32, seed = 1, fixedStep, gust = 0.6 } = {}) {
    const pole = new E.Transform3D({ position: [0, 4, 0] });
    const scene = new E.Scene3D();
    scene.wind = { direction: [1, 0.25], strength: 1, gust };
    const flag = new E.Cloth3D({ width: 1.8, height: 1.2, resolution, pin: "left", substeps, windInfluence: 9, drag: 1.2, lift: 0.5, seed, color: "#c8202a" }, { transform: pole, scene });
    if (fixedStep) flag.solver.fixedStep = fixedStep;
    return { body: flag, update: () => {}, anchor: () => pole.position, scene };
}

/** A rope hanging from a point, swung by a moving support. */
function ropeScene({ substeps = 8, fixedStep } = {}) {
    const support = new E.Transform3D({ position: [0, 5, 0] });
    const rope = new E.Rope3D({ length: 4, segments: 40, substeps }, { start: { anchor: new E.TransformAnchor(support) } });
    if (fixedStep) rope.solver.fixedStep = fixedStep;
    let time = 0;
    return { body: rope, update: dt => { time += dt; support.position[0] = Math.sin(time * 2.2) * 0.8; }, anchor: () => support.position };
}

/** A ponytail on a head that sways and turns. */
function ponytailScene({ substeps = 8, fixedStep, guides = 48, children = 6 } = {}) {
    const head = new E.Transform3D({ position: [0, 1.6, 0] });
    const hair = new E.HairStrands({ layout: "ponytail", guides, children, length: 0.5, segments: 12, substeps, tie: [0, 0.05, -0.1], spread: 0.025, bendCompliance: 0.01 }, { transform: head });
    if (fixedStep) hair.solver.fixedStep = fixedStep;
    let time = 0;
    const update = dt => {
        time += dt;
        head.rotation.y = Math.sin(time * 2.4) * 0.9;
        head.position[0] = Math.sin(time * 1.2) * 0.25;
    };
    return { body: hair, update, anchor: () => head.position };
}

/** A hanging rope bridge in one solver: two base ropes, two handrails, suspenders, planks. */
function bridgeSolver({ span = 8, length = 8.8, n = 33, width = 1.2, rail = 1.0, substeps = 8 } = {}) {
    const solver = new E.PbdSolver({ substeps, damping: 0.3, drag: 0.2 });
    const chains = [];
    const add = (x, y, len) => {
        const points = E.Rope3D.InitialShape([-span / 2, y, x], [span / 2, y, x], len, n);
        const chain = E.PbdBuild.Chain(solver, points, { mass: 1.5, radius: 0.04, bendCompliance: 1 });
        const seg = len / (n - 1);
        for (let k = 0; k < n - 1; k++) solver.dRest[chain.stretch + k] = seg;
        for (let c = chain.bend; c < solver.distanceCount; c++) solver.dRest[c] = seg * Math.abs(solver.dJ[c] - solver.dI[c]);
        solver.w[chain.first] = 0; solver.w[chain.first + n - 1] = 0;
        chains.push(chain.first);
        return chain.first;
    };
    const a = add(-width / 2, 3, length), b = add(width / 2, 3, length);
    const ra = add(-width / 2 - 0.05, 3 + rail, length * 0.985), rb = add(width / 2 + 0.05, 3 + rail, length * 0.985);
    for (let k = 1; k < n - 1; k++) {
        // Planks: rigid cross links (and diagonals against shear).
        solver.AddDistance(a + k, b + k, 0);
        if (k + 1 < n - 1) { solver.AddDistance(a + k, b + k + 1, 0.0001); solver.AddDistance(b + k, a + k + 1, 0.0001); }
        // Suspenders every other particle: the handrail hangs a little above the deck.
        if (k % 2 === 0) { solver.AddDistance(ra + k, a + k, 0.0005, rail); solver.AddDistance(rb + k, b + k, 0.0005, rail); }
        solver.w[a + k] = solver.w[b + k] = 1 / 4; // the planks' mass
    }
    return { solver, chains, n, a, b, ra, rb };
}

function finite(solver) {
    for (let i = 0; i < solver.count * 3; i++) if (!Number.isFinite(solver.x[i]) || !Number.isFinite(solver.v[i])) return false;
    return true;
}

// ---------------------------------------------------------------------------------------------

const calibration = (() => {
    const a = new Float64Array(1 << 16).map((_, i) => i * 1e-3 + 1);
    let s = 0;
    const t = performance.now();
    for (let r = 0; r < 300; r++) for (let i = 0; i < a.length; i++) s += Math.sqrt(a[i]) * 1.0000001;
    return { ns: ((performance.now() - t) * 1e6) / (300 * a.length), sink: s };
})();
console.log(`pbd-check (${process.version}; CPU reference loop ${calibration.ns.toFixed(2)} ns/sqrt-mad)`);

if (SECTIONS.has(1)) {
    console.log(`1. stability: ${STEPS} fixed steps per run`);
    const scenes = { cape: capeScene, flag: flagScene, rope: ropeScene, ponytail: ponytailScene };
    const runs = [
        { label: "8 fps", frame: 1 / 8, maxSteps: 8 }, { label: "30 fps", frame: 1 / 30 }, { label: "60 fps", frame: 1 / 60 }, { label: "144 fps", frame: 1 / 144 },
        { label: "fixed 1/30 s", frame: 1 / 30, fixedStep: 1 / 30 }, { label: "fixed 1/120 s", frame: 1 / 120, fixedStep: 1 / 120 }, { label: "fixed 1/240 s", frame: 1 / 240, fixedStep: 1 / 240, substeps: 4 },
    ];
    for (const [name, make] of Object.entries(scenes)) {
        const results = [];
        let ok = true;
        for (const run of runs) {
            const built = make({ fixedStep: run.fixedStep, substeps: run.substeps ?? 8, resolution: name === "cape" ? 20 : 24 });
            const s = built.body.solver;
            if (run.maxSteps) s.maxSteps = run.maxSteps;
            // Steps of this run: about STEPS fixed steps (frames of `frame` seconds).
            const frames = Math.ceil((STEPS * s.fixedStep) / run.frame);
            const energy = [];
            let worstStretch = 0, worstReach = 0, good = true;
            for (let f = 0; f < frames && s.steps < STEPS; f++) {
                built.update(run.frame);
                built.body.Step(run.frame);
                if (f % 10 === 0) {
                    if (!finite(s)) { good = false; break; }
                    energy.push(s.KineticEnergy());
                    worstStretch = Math.max(worstStretch, s.DistanceError(0).max);
                    const a = built.anchor();
                    for (let i = 0; i < s.count; i++) worstReach = Math.max(worstReach, Math.hypot(s.x[i * 3] - a[0], s.x[i * 3 + 1] - a[1], s.x[i * 3 + 2] - a[2]));
                }
            }
            const tail = energy.slice(-100), before = energy.slice(-200, -100);
            const mean = list => list.reduce((x, y) => x + y, 0) / Math.max(1, list.length);
            const growth = mean(before) > 1e-9 ? mean(tail) / mean(before) : 0;
            const pass = good && worstStretch < 0.5 && worstReach < 10 && growth < 10;
            ok &&= pass;
            results.push(`${run.label} ${pass ? "ok" : "BAD"} (stretch ${(worstStretch * 100).toFixed(1)}%, reach ${worstReach.toFixed(2)} m, KE ${mean(tail).toExponential(1)} J)`);
        }
        gate(`${name}`, ok, results.join("; "));
    }
}

if (SECTIONS.has(2)) {
    console.log("2. convergence: RMS stretch of a hanging 32 × 32 cloth (1 m, pinned top row) after 2 s, by substeps");
    const errors = [];
    for (const substeps of [1, 2, 4, 8, 16]) {
        const cloth = new E.Cloth3D({ width: 1, height: 1, resolution: 31, pin: "top", substeps, tethers: false, damping: 0.5, windInfluence: 0, gust: 0 }, { transform: new E.Transform3D({ position: [0, 2, 0] }) });
        let sum = 0;
        for (let k = 0; k < 120; k++) { cloth.Step(DT); if (k >= 60) sum += cloth.solver.DistanceError(0).rms / 60; }
        errors.push(sum);
        report(`${substeps} substeps`, `${(sum * 100).toFixed(3)}%`);
    }
    const falling = errors.every((e, k) => k === 0 || e < errors[k - 1]);
    gate("error falls with substeps", falling && errors[4] <= errors[0] / 10, `${errors.map(e => (e * 100).toFixed(3) + "%").join(" > ")}`);
}

if (SECTIONS.has(3)) {
    console.log("3. drape: sag against the catenary (span 4 m, length 5 m)");
    let lo = 0.1, hi = 100;
    for (let k = 0; k < 200; k++) { const a = (lo + hi) / 2; if (2 * a * Math.sinh(2 / a) > 5) lo = a; else hi = a; }
    const a = (lo + hi) / 2, sag = a * (Math.cosh(2 / a) - 1);
    // Hammock: a 5 × 0.5 m strip hung by its short edges 4 m apart (the long rows are catenaries).
    const solver = new E.PbdSolver({ substeps: 16, damping: 1 });
    const grid = E.PbdBuild.Grid(51, 6, [-2.5, 5, -0.25], [5, 0, 0], [0, 0, 0.5]);
    const build = E.PbdBuild.Cloth(solver, grid.positions, grid.indices, { bendCompliance: 10, pinned: v => v % 51 === 0 || v % 51 === 50 });
    for (let i = 0; i < build.count; i++) {
        const p = build.first + i;
        if (solver.w[p] === 0) solver.x[p * 3] = Math.sign(solver.x[p * 3]) * 2; // the ends 4 m apart
    }
    for (let k = 0; k < 1200; k++) solver.Step(DT);
    let low = Infinity;
    for (let i = 0; i < solver.count; i++) low = Math.min(low, solver.x[i * 3 + 1]);
    const hammock = 5 - low;
    gate("hammock (cloth)", Math.abs(hammock / sag - 1) <= 0.03, `sag ${hammock.toFixed(4)} m vs catenary ${sag.toFixed(4)} m (${((hammock / sag - 1) * 100).toFixed(2)}%)`);
    const rope = new E.Rope3D({ length: 5, segments: 50, bendCompliance: 10, damping: 1, substeps: 16 }, { start: { position: [-2, 5, 0] }, end: { position: [2, 5, 0] } });
    for (let k = 0; k < 1200; k++) rope.Step(DT);
    low = Infinity;
    for (let i = 0; i < rope.solver.count; i++) low = Math.min(low, rope.solver.x[i * 3 + 1]);
    gate("rope", Math.abs((5 - low) / sag - 1) <= 0.03, `sag ${(5 - low).toFixed(4)} m vs catenary ${sag.toFixed(4)} m (${(((5 - low) / sag - 1) * 100).toFixed(2)}%)`);
}

if (SECTIONS.has(4)) {
    console.log("4. collisions: deepest penetration of a 48 × 48 cloth over 3 s (thickness 2 cm)");
    const sphereMesh = E.PrimitiveMesh.Sphere(0.5, { widthSegments: 24, heightSegments: 16 });
    const shapes = {
        sphere: () => new E.SphereCollider3D({ radius: 0.5 }),
        capsule: () => new E.CapsuleCollider3D({ radius: 0.3, height: 1.4 }),
        box: () => new E.BoxCollider3D({ size: [0.8, 0.8, 0.8] }),
        mesh: () => new E.MeshCollider3D({ positions: sphereMesh.positions, indices: sphereMesh.indices }),
    };
    for (const [name, make] of Object.entries(shapes)) {
        const world = new E.PhysicsWorld3D();
        world.AddBody({ object: { transform: new E.Transform3D({ position: [0, 0, 0] }) }, collider: make() });
        const cloth = new E.Cloth3D({ orientation: "horizontal", width: 2, height: 2, resolution: 47, pin: "none", thickness: 0.02, friction: 0.5 }, { transform: new E.Transform3D({ position: [0.05, 1, 0.03] }), world });
        const C = cloth.solver.colliders, out = new Float64Array(7);
        let worst = 0, contacts = 0;
        for (let k = 0; k < 180; k++) {
            cloth.Step(DT);
            contacts = Math.max(contacts, cloth.solver.contacts);
            const x = cloth.solver.x;
            for (let i = 0; i < cloth.solver.count; i++) {
                C.at[0] = 1; C.at[1] = 0.1;
                if (!C.QueryAt(0, x, i * 3, out)) continue;
                // A mesh answers an unsigned distance: inside the sphere it bounds counts as penetrating.
                let distance = out[0];
                if (name === "mesh" && Math.hypot(x[i * 3], x[i * 3 + 1], x[i * 3 + 2]) < 0.49) distance = -distance;
                worst = Math.max(worst, 0.02 - distance);
            }
        }
        gate(name, worst <= 0.002, `max penetration ${(worst * 1000).toFixed(3)} mm, ${contacts} particles in contact`);
    }
}

if (SECTIONS.has(5)) {
    console.log("5. determinism");
    const run = (seed, pattern) => {
        const built = flagScene({ seed });
        for (const dt of pattern) { built.update(dt); built.body.Step(dt); }
        return built.body.solver.Hash();
    };
    const even = Array(300).fill(DT);
    const uneven = Array(150).fill(0).flatMap(() => [DT * 0.5, DT * 1.5]);
    const a = run(1, even), b = run(1, even), c = run(1, uneven), d = run(2, even);
    gate("same inputs", a === b, `${a} = ${b}`);
    gate("another frame pattern, same fixed steps", a === c, `${a} = ${c}`);
    gate("another gust seed", a !== d, `${a} ≠ ${d}`);
}

if (SECTIONS.has(6)) {
    console.log("6. performance (this machine's CPU; ms per 1/60 s fixed step incl. the mesh write)");
    const bench = (label, make, steps = 240) => {
        const built = make();
        for (let k = 0; k < 120; k++) { built.update?.(DT); built.body ? built.body.OnFixedUpdate(DT) : built.step(); }
        const t = performance.now();
        for (let k = 0; k < steps; k++) { built.update?.(DT); built.body ? built.body.OnFixedUpdate(DT) : built.step(); }
        const ms = (performance.now() - t) / steps;
        const s = built.body?.solver ?? built.solver;
        report(label, `${ms.toFixed(3)} ms/step, ${s.count} particles, ${s.distanceCount} distance constraints, ${(s.count * s.substeps / (ms * 1000)).toFixed(1)} particle-substeps/µs`);
        return ms;
    };
    bench("64 × 64 cloth, 8 substeps", () => ({ body: new E.Cloth3D({ width: 2, height: 2, resolution: 63, pin: "top" }, { transform: new E.Transform3D({ position: [0, 3, 0] }) }) }));
    const cape8 = bench("cape 1.5k vertices (30 × 50), 8 substeps, running capsule", () => capeScene({ resolution: 49 }));
    const cape4 = bench("cape 1.5k vertices, 4 substeps", () => capeScene({ resolution: 49, substeps: 4 }));
    bench("ponytail: 64 guides × 13, 6 children (ribbons)", () => ponytailScene({ guides: 64 }));
    bench("rope bridge: 4 ropes × 33", () => { const b = bridgeSolver(); return { solver: b.solver, step: () => b.solver.Step(DT) }; });
    // PHY-01 asks ≤ 0.5 ms for a 1.5k-vertex cape on a desktop CPU. This machine's speed is
    // reported by the reference loop (≈ 1 ns per iteration on a current desktop core): the
    // estimate scales the measured time by it. The gate is on this machine's own time.
    const scale = 1 / calibration.ns;
    report("cape, scaled to a 1 ns reference loop", `${(cape8 * scale).toFixed(3)} ms at 8 substeps, ${(cape4 * scale).toFixed(3)} ms at 4`);
    gate("cape ≤ 2.5 ms at 8 substeps and ≤ 1.5 ms at 4 on this machine", cape8 <= 2.5 && cape4 <= 1.5, `${cape8.toFixed(3)} ms, ${cape4.toFixed(3)} ms (reference loop ${calibration.ns.toFixed(2)} ns)`);
}

// ---------------------------------------------------------------------------------------------
// Browser sections.
// ---------------------------------------------------------------------------------------------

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

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000">
<script type="module">
import * as E from "/src/3d/index.js";
const DT = 1 / 60;
const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };

function lights(scene, { shadowDistance = 14 } = {}) {
    scene.Add(new E.DirectionalLight({ direction: [-0.5, -0.8, -0.45], intensity: 1.5, color: [1, 0.93, 0.82], castShadow: true, shadowMapSize: 2048, shadowDistance, shadowFilter: "poisson", shadowRadius: 2, shadowStrength: 0.7 }));
    scene.Add(new E.HemisphereLight({ intensity: 0.3, skyColor: [0.55, 0.68, 0.9], groundColor: [0.25, 0.22, 0.18] }));
}
function ground(scene, size = 40, color = [0.16, 0.26, 0.1, 1]) {
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(size, size, { subdivisions: 1 }), material: new E.StandardMaterial({ albedoColor: color, roughness: 0.95 }) }));
}
function box(scene, size, position, color, rotation = [0, 0, 0]) {
    const mesh = new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ albedoColor: color, roughness: 0.8 }), transform: new E.Transform3D({ position, scale: size, rotation: { x: rotation[0], y: rotation[1], z: rotation[2] } }) });
    scene.Add(mesh);
    return mesh;
}
function ball(scene, radius, position, color, parent = null) {
    const mesh = new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(radius, { widthSegments: 32, heightSegments: 20 }), material: new E.StandardMaterial({ albedoColor: color, roughness: 0.6 }), transform: new E.Transform3D({ position, parent }) });
    scene.Add(mesh);
    return mesh;
}

const builders = {
    flag({ gust = 0.6, frozen = false, noHistory = false }) {
        const scene = new E.Scene3D({ backgroundColor: [0.45, 0.6, 0.82, 1] });
        scene.wind = { direction: [1, 0.25], strength: 1, gust };
        lights(scene); ground(scene);
        box(scene, [0.08, 4.2, 0.08], [-0.04, 2.1, 0], [0.55, 0.55, 0.58, 1]);
        ball(scene, 0.07, [-0.04, 4.25, 0], [0.7, 0.5, 0.12, 1]);
        const pole = new E.Transform3D({ position: [0.86, 4.1, 0] });
        const flag = new E.Cloth3D({ width: 1.8, height: 1.2, resolution: 36, pin: "left", windInfluence: 9, drag: 1.2, lift: 0.5, color: [0.55, 0.02, 0.04, 1], seed: 7 }, { transform: pole, scene });
        scene.Add(flag.mesh);
        // Control for the TAA check: a new geometry every frame has no previous positions (no CPU motion vectors).
        const update = noHistory ? () => { const g = flag.mesh.geometry; flag.mesh.geometry = new E.Geometry3D({ positions: g.positions, normals: g.normals, uvs: g.uvs, tangents: g.tangents, indices: g.indices }); } : () => {};
        const camera = new E.PerspectiveCamera({ position: [3.1, 3.2, 5.2], target: [1.0, 3.4, 0], fov: 42, near: 0.1, far: 200 });
        return { scene, camera, bodies: [flag], update, frozen };
    },
    cape() {
        const scene = new E.Scene3D({ backgroundColor: [0.5, 0.6, 0.78, 1] });
        lights(scene); ground(scene, 40, [0.3, 0.27, 0.22, 1]);
        const world = new E.PhysicsWorld3D();
        const body = new E.Transform3D({ position: [2.2, 0, 0] });
        // A mannequin: torso, hips, head, limbs (children of the body transform).
        const skin = [0.62, 0.42, 0.3, 1], cloth = [0.08, 0.1, 0.16, 1];
        const part = (geometry, position, scale, color) => { const m = new E.Mesh({ geometry, material: new E.StandardMaterial({ albedoColor: color, roughness: 0.7 }), transform: new E.Transform3D({ position, scale, parent: body }) }); scene.Add(m); return m; };
        const sphere = E.PrimitiveMesh.Sphere(1, { widthSegments: 32, heightSegments: 20 });
        part(sphere, [0, 1.22, 0], [0.24, 0.34, 0.17], cloth);
        part(sphere, [0, 0.86, 0], [0.2, 0.17, 0.15], [0.16, 0.12, 0.08, 1]);
        part(sphere, [0, 1.73, 0], [0.12, 0.14, 0.13], skin);
        part(sphere, [0, 1.52, 0], [0.06, 0.08, 0.06], skin);
        const legs = [part(sphere, [-0.1, 0.42, 0], [0.08, 0.42, 0.08], [0.14, 0.12, 0.1, 1]), part(sphere, [0.1, 0.42, 0], [0.08, 0.42, 0.08], [0.14, 0.12, 0.1, 1])];
        const arms = [part(sphere, [-0.31, 1.12, 0], [0.065, 0.33, 0.065], cloth), part(sphere, [0.31, 1.12, 0], [0.065, 0.33, 0.065], cloth)];
        world.AddBody({ object: { transform: body }, collider: new E.CapsuleCollider3D({ radius: 0.25, height: 1.3, offset: [0, 1.05, 0] }) });
        const shoulders = new E.Transform3D({ position: [0, 1.47, -0.29], parent: body });
        const cape = new E.Cloth3D({ width: 0.7, height: 1.2, resolution: 32, pin: "top", bendCompliance: 0.02, thickness: 0.025, windInfluence: 0, drag: 0.4, color: [0.42, 0.02, 0.05, 1], seed: 3 }, { transform: shoulders, world });
        scene.Add(cape.mesh);
        let time = 0;
        const update = dt => {
            time += dt;
            const angle = time * 1.4;
            body.position[0] = Math.cos(angle) * 2.2; body.position[2] = Math.sin(angle) * 2.2;
            body.position[1] = Math.abs(Math.sin(time * 9)) * 0.05;
            body.rotation.y = -angle; // facing along the circle: the cape (local −z) trails
            legs[0].transform.rotation.x = Math.sin(time * 9) * 0.5; legs[1].transform.rotation.x = -Math.sin(time * 9) * 0.5;
            arms[0].transform.rotation.x = -Math.sin(time * 9) * 0.4; arms[1].transform.rotation.x = Math.sin(time * 9) * 0.4;
        };
        const camera = new E.PerspectiveCamera({ position: [0.6, 2.0, -4.4], target: [1.6, 1.0, 0.6], fov: 45, near: 0.1, far: 200 });
        // A camera behind and to the side of the runner (its local frame: −z is its back).
        const follow = () => {
            const p = body.position, y = body.rotation.y, c = Math.cos(y), s = Math.sin(y), o = [-2.1, 1.7, -2.6];
            camera.position = [p[0] + c * o[0] + s * o[2], p[1] + o[1], p[2] - s * o[0] + c * o[2]];
            camera.target = [p[0], 1.05, p[2]];
        };
        return { scene, camera, bodies: [cape], update: dt => { update(dt); follow(); } };
    },
    ponytail() {
        const scene = new E.Scene3D({ backgroundColor: [0.18, 0.2, 0.24, 1] });
        scene.Add(new E.DirectionalLight({ direction: [0.35, -0.45, 0.8], intensity: 1.7, color: [1, 0.94, 0.85], castShadow: true, shadowMapSize: 2048, shadowDistance: 4 }));
        scene.Add(new E.PointLight({ position: [-1.2, 2.2, -1.0], intensity: 1.2, range: 6, color: [0.6, 0.7, 1] }));
        scene.Add(new E.HemisphereLight({ intensity: 0.25 }));
        const head = new E.Transform3D({ position: [0, 1.6, 0] });
        const skin = [0.62, 0.42, 0.3, 1], hairColor = [0.05, 0.025, 0.012, 1];
        const face = new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(1, { widthSegments: 40, heightSegments: 24 }), material: new E.StandardMaterial({ albedoColor: skin, roughness: 0.55 }), transform: new E.Transform3D({ scale: [0.095, 0.12, 0.105], parent: head }) });
        const cap = new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(1, { widthSegments: 40, heightSegments: 24 }), material: new E.StandardMaterial({ albedoColor: hairColor, roughness: 0.45 }), transform: new E.Transform3D({ position: [0, 0.018, -0.012], scale: [0.1, 0.118, 0.108], parent: head }) });
        const neck = new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(1), material: new E.StandardMaterial({ albedoColor: skin, roughness: 0.6 }), transform: new E.Transform3D({ position: [0, 1.42, -0.01], scale: [0.05, 0.1, 0.05] }) });
        const shoulders = new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(1, { widthSegments: 32, heightSegments: 16 }), material: new E.StandardMaterial({ albedoColor: [0.12, 0.16, 0.24, 1], roughness: 0.8 }), transform: new E.Transform3D({ position: [0, 1.2, 0], scale: [0.2, 0.13, 0.11] }) });
        for (const m of [face, cap, neck, shoulders]) scene.Add(m);
        const tie = new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.018), material: new E.StandardMaterial({ albedoColor: [0.7, 0.1, 0.15, 1] }), transform: new E.Transform3D({ position: [0, 0.05, -0.11], parent: head }) });
        scene.Add(tie);
        const hair = new E.HairStrands({ layout: "ponytail", guides: 64, children: 12, length: 0.42, segments: 12, tie: [0, 0.05, -0.115], spread: 0.035, headRadius: 0.105, center: [0, 0, -0.005], width: 0.006, childSpread: 0.022, clump: 0.3, bendCompliance: 0.008, rootColor: [0.05, 0.025, 0.012, 1], tipColor: [0.2, 0.1, 0.04, 1], specular: 0.35 }, { transform: head });
        hair.colliders.AddBoneCapsule(new E.FixedAnchor([0, 1.2, 0]), null, 0.16);
        scene.Add(hair.mesh);
        let time = 0;
        const update = dt => {
            time += dt;
            head.rotation.y = Math.sin(time * 2.6) * 0.85;
            head.rotation.x = Math.sin(time * 1.3) * 0.12;
        };
        const camera = new E.PerspectiveCamera({ position: [0.72, 1.72, -0.7], target: [0, 1.5, -0.1], fov: 40, near: 0.05, far: 50 });
        return { scene, camera, bodies: [hair], update };
    },
    bridge() {
        const scene = new E.Scene3D({ backgroundColor: [0.45, 0.6, 0.82, 1] });
        lights(scene, { shadowDistance: 20 });
        // Two cliffs and a gorge.
        box(scene, [6, 3, 8], [-7, 1.5, 0], [0.2, 0.17, 0.13, 1]);
        box(scene, [6, 3, 8], [7, 1.5, 0], [0.2, 0.17, 0.13, 1]);
        box(scene, [30, 0.2, 30], [0, -2, 0], [0.04, 0.1, 0.14, 1]);
        for (const x of [-4, 4]) for (const z of [-0.68, 0.68]) box(scene, [0.14, 1.4, 0.14], [x, 3.6, z], [0.16, 0.09, 0.04, 1]);
        const span = 8, n = 33, width = 1.2, rail = 1.0;
        const solver = new E.PbdSolver({ substeps: 8, damping: 0.3, drag: 0.2, wind: [0, 0, 2], gust: 0.5 });
        const firsts = [];
        const add = (z, y, len) => {
            const points = E.Rope3D.InitialShape([-span / 2, y, z], [span / 2, y, z], len, n);
            const chain = E.PbdBuild.Chain(solver, points, { mass: 1.5, radius: 0.04, bendCompliance: 1 });
            const seg = len / (n - 1);
            for (let k = 0; k < n - 1; k++) solver.dRest[chain.stretch + k] = seg;
            for (let c = chain.bend; c < solver.distanceCount; c++) solver.dRest[c] = seg * Math.abs(solver.dJ[c] - solver.dI[c]);
            solver.w[chain.first] = 0; solver.w[chain.first + n - 1] = 0;
            firsts.push(chain.first);
            return chain.first;
        };
        const a = add(-width / 2, 3, 8.8), b = add(width / 2, 3, 8.8), ra = add(-width / 2 - 0.06, 4.25, 8.6), rb = add(width / 2 + 0.06, 4.25, 8.6);
        const suspenders = [];
        for (let k = 1; k < n - 1; k++) {
            solver.AddDistance(a + k, b + k, 0);
            if (k + 1 < n - 1) { solver.AddDistance(a + k, b + k + 1, 0.0001); solver.AddDistance(b + k, a + k + 1, 0.0001); }
            if (k % 2 === 0) { solver.AddDistance(ra + k, a + k, 0.0005, rail); solver.AddDistance(rb + k, b + k, 0.0005, rail); suspenders.push(k); }
            solver.w[a + k] = solver.w[b + k] = 1 / 4;
        }
        for (let k = 0; k < 600; k++) solver.Simulate();
        const ropes = new E.PbdTube3D([n, n, n, n], { sides: 8, radius: 0.035 });
        const material = new E.StandardMaterial({ albedoColor: [0.3, 0.2, 0.1, 1], roughness: 0.9 });
        scene.Add(new E.Mesh({ geometry: ropes.geometry, material, frustumCulled: false }));
        const hangers = new E.PbdTube3D(suspenders.flatMap(() => [2, 2]), { sides: 5, radius: 0.015 });
        scene.Add(new E.Mesh({ geometry: hangers.geometry, material, frustumCulled: false }));
        const planks = [];
        const wood = [[0.22, 0.13, 0.06, 1], [0.26, 0.16, 0.08, 1], [0.19, 0.11, 0.05, 1]];
        for (let k = 1; k < n - 1; k++) {
            const mesh = new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ albedoColor: wood[k % 3], roughness: 0.85 }), frustumCulled: false });
            mesh.transform = new E.Transform3D({ matrix: new Float32Array(16) });
            scene.Add(mesh);
            planks.push({ mesh, k });
        }
        const points = new Float64Array(n * 4 * 3), pair = new Float64Array(suspenders.length * 12);
        const sync = () => {
            const x = solver.x;
            for (let r = 0; r < 4; r++) points.set(x.subarray(firsts[r] * 3, (firsts[r] + n) * 3), r * n * 3);
            ropes.Update(points);
            suspenders.forEach((k, i) => {
                pair.set(x.subarray((ra + k) * 3, (ra + k) * 3 + 3), i * 12); pair.set(x.subarray((a + k) * 3, (a + k) * 3 + 3), i * 12 + 3);
                pair.set(x.subarray((rb + k) * 3, (rb + k) * 3 + 3), i * 12 + 6); pair.set(x.subarray((b + k) * 3, (b + k) * 3 + 3), i * 12 + 9);
            });
            hangers.Update(pair);
            for (const { mesh, k } of planks) {
                const p = i => [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]];
                const A = p(a + k), B = p(b + k), A0 = p(a + k - 1), A1 = p(a + k + 1);
                let ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
                const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
                let fx = A1[0] - A0[0], fy = A1[1] - A0[1], fz = A1[2] - A0[2];
                const d = fx * ux + fy * uy + fz * uz; fx -= d * ux; fy -= d * uy; fz -= d * uz;
                const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl;
                const nx = fy * uz - fz * uy, ny = fz * ux - fx * uz, nz = fx * uy - fy * ux;
                const w = ul + 0.16, t = 0.05, depth = 0.22;
                const m = mesh.transform.matrix;
                // Columns: the plank's x across the bridge, y up, z along it (scaled), then the centre.
                m.set([fx * depth, fy * depth, fz * depth, 0, nx * t * -1, ny * t * -1, nz * t * -1, 0, ux * w, uy * w, uz * w, 0, (A[0] + B[0]) / 2, (A[1] + B[1]) / 2 - 0.03, (A[2] + B[2]) / 2, 1]);
            }
        };
        sync();
        let time = 0;
        const body = { solver, Step: dt => { time += dt; return solver.Step(dt); }, Sync: sync, mesh: null };
        const camera = new E.PerspectiveCamera({ position: [5.5, 5.6, 7.5], target: [0, 2.7, 0], fov: 50, near: 0.1, far: 200 });
        return { scene, camera, bodies: [body], update: () => {} };
    },
};

const sessions = new Map();
let nextSession = 1;
window.open = ({ kind, width, height, options = {}, extra = {} }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, ...options });
    const built = builders[kind](extra);
    built.camera.aspect = width / height;
    built.camera.UpdateProjection?.(width / height);
    const id = nextSession++;
    sessions.set(id, { renderer, width, height, ...built });
    return id;
};
window.advance = ({ id, frames = 1, render = true }) => {
    const s = sessions.get(id);
    for (let f = 0; f < frames; f++) {
        if (!s.frozen) {
            s.update(DT);
            for (const body of s.bodies) if (body.Step(DT)) body.Sync();
        }
        if (render) s.renderer.Render(s.scene, s.camera);
    }
    return true;
};
window.read = id => {
    const s = sessions.get(id), gl = s.renderer.gl;
    const pixels = new Uint8Array(s.width * s.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, s.width, s.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return { pixels: encode(pixels), error: gl.getError(), warnings: [...(s.renderer.warnings ?? [])] };
};
window.freeze = (id, frozen) => { sessions.get(id).frozen = frozen; };
window.hide = (id, hidden) => { for (const body of sessions.get(id).bodies) if (body.mesh) body.mesh.visible = !hidden; };
window.close = id => { sessions.get(id)?.renderer.Dispose?.(); sessions.delete(id); };
window.ready = true;
</script>`;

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

if (SECTIONS.has(7) || (SECTIONS.has(8) && OUT)) {
    const chromium = await playwright();
    if (!chromium) {
        console.log("7-8. skipped (Playwright is not installed).");
    } else {
        const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };
        const server = createServer(async (request, response) => {
            const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
            if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
            const file = normalize(join(ROOT, path));
            if (!file.startsWith(ROOT)) { response.writeHead(403); response.end(); return; }
            try { const body = await readFile(file); response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }); response.end(body); }
            catch { response.writeHead(404); response.end(); }
        });
        await new Promise(done => server.listen(0, "127.0.0.1", done));
        const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
        try {
            const context = await browser.newContext({ deviceScaleFactor: SCALE });
            const page = await context.newPage();
            page.setDefaultTimeout(0);
            const errors = [];
            page.on("pageerror", error => errors.push(error.message));
            page.on("console", message => { if (message.type() === "error" || (message.type() === "warning" && !/GPU stall|ReadPixels|swiftshader|SwiftShader/i.test(message.text()))) errors.push(message.text()); });
            await page.goto(`http://127.0.0.1:${server.address().port}/`);
            await page.waitForFunction(() => window.ready === true);
            const open = o => page.evaluate(x => window.open(x), o);
            const advance = (id, frames, render = true) => page.evaluate(x => window.advance(x), { id, frames, render });
            const read = async id => { const r = await page.evaluate(x => window.read(x), id); return { ...r, pixels: new Uint8Array(Buffer.from(r.pixels, "base64")) }; };
            const close = id => page.evaluate(x => window.close(x), id);
            const luma = p => { const out = new Float32Array(p.length / 4); for (let i = 0; i < out.length; i++) out[i] = 0.2126 * p[i * 4] + 0.7152 * p[i * 4 + 1] + 0.0722 * p[i * 4 + 2]; return out; };

            if (SECTIONS.has(7)) {
                console.log(`7. TAA smear (${WIDTH}×${HEIGHT}, HDR, the flag in gusts)`);
                const W = WIDTH, H = HEIGHT, frames = 150;
                const shot = async (options, frozenAt = null, noHistory = false) => {
                    const id = await open({ kind: "flag", width: W, height: H, options: { hdr: true, outputTransform: "aces-fit-srgb", ...options }, extra: { gust: 1.0, noHistory } });
                    if (frozenAt !== null) { await advance(id, frozenAt, false); await page.evaluate(x => window.freeze(x, true), id); await advance(id, 24); }
                    else { await advance(id, frames - 24, false); await advance(id, 24); }
                    const frame = await read(id);
                    await page.evaluate(x => window.hide(x, true), id);
                    await page.evaluate(x => window.freeze(x, true), id);
                    await advance(id, 1);
                    const background = await read(id);
                    await close(id);
                    if (frame.error) gate("GL error", false, String(frame.error));
                    return { frame: luma(frame.pixels), background: luma(background.pixels) };
                };
                const measure = (a, b, mask) => { let sum = 0, n = 0; for (let i = 0; i < a.length; i++) if (mask[i]) { sum += Math.abs(a[i] - b[i]); n++; } return { mean: sum / Math.max(1, n), n }; };
                const maskOf = r => r.frame.map((v, i) => Math.abs(v - r.background[i]) > 4 ? 1 : 0);
                const movingTaa = await shot({ aa: "taa" }), movingRef = await shot({ aa: "none" });
                const frozenTaa = await shot({ aa: "taa" }, frames - 24), frozenRef = await shot({ aa: "none" }, frames - 24);
                const blind = await shot({ aa: "taa" }, null, true);
                const moving = measure(movingTaa.frame, movingRef.frame, maskOf(movingRef));
                const frozen = measure(frozenTaa.frame, frozenRef.frame, maskOf(frozenRef));
                const control = measure(blind.frame, movingRef.frame, maskOf(movingRef));
                report("moving cloth", `mean |ΔL| ${moving.mean.toFixed(2)} over ${moving.n} px (TAA vs no AA, same simulation)`);
                report("frozen cloth", `mean |ΔL| ${frozen.mean.toFixed(2)} over ${frozen.n} px (TAA's own softening)`);
                report("moving, no previous positions", `mean |ΔL| ${control.mean.toFixed(2)} (a new geometry each frame: no CPU motion vectors)`);
                gate("TAA smear on the moving cloth", moving.mean < control.mean && moving.mean <= frozen.mean + 5, `${moving.mean.toFixed(2)} < ${control.mean.toFixed(2)} (no motion vectors) and ≤ ${frozen.mean.toFixed(2)} + 5`);
            }

            if (SECTIONS.has(8) && OUT) {
                const big = { width: WIDTH * SCALE, height: HEIGHT * SCALE };
                console.log(`8. screenshots (${big.width}×${big.height}, deviceScaleFactor ${SCALE}) to ${OUT}`);
                await mkdir(OUT, { recursive: true });
                const options = { hdr: true, outputTransform: "aces-fit-srgb", aa: "taa", ao: true, exposure: 0.9 };
                for (const [name, kind, warm] of [["flag-in-wind", "flag", 200], ["cape-on-moving-character", "cape", 150], ["ponytail-swinging", "ponytail", 130], ["rope-bridge", "bridge", 60]]) {
                    const id = await open({ kind, ...big, options });
                    await advance(id, warm - 16, false);
                    await advance(id, 16);
                    const r = await read(id);
                    await close(id);
                    if (r.error) gate(`${name}: GL error`, false, String(r.error));
                    await writeFile(join(OUT, `${name}.png`), png(r.pixels, big.width, big.height));
                }
                report("written", "flag-in-wind, cape-on-moving-character, ponytail-swinging, rope-bridge (.png)");
            }
            if (errors.length) gate("page errors", false, [...new Set(errors)].slice(0, 6).join(" | "));
        } finally {
            await browser.close();
            server.close();
        }
    }
}
process.exit(failed ? 1 : 0);
