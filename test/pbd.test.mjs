// PHY-01: position-based dynamics (XPBD) for cloth, ropes and hair. The core solver (constraints,
// substeps, fixed step, collisions, self-collision, tearing, determinism, no allocation), the 3D
// components (Cloth3D, Rope3D, HairStrands; their scene components and Level3D), the engine
// colliders as PBD shapes, skinned anchors, the hair shader, and the 2D variants.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as E from "../src/3d/index.js";
import { PbdSolver, PbdColliders, PbdBuild, PBD_DISTANCE_KINDS, SceneComponents } from "../src/core/index.js";
import { Rope2D, Cloth2D, PbdBody2D } from "../src/2d/index.js";

const DT = 1 / 60;

/** A chain of n particles from (0, y) along +x, pinned at its first one. */
function chain(n = 20, options = {}) {
    const solver = new PbdSolver(options);
    for (let i = 0; i < n; i++) solver.AddParticle(i * 0.1, 2, 0, i === 0 ? 0 : 10, 0.02);
    for (let i = 0; i + 1 < n; i++) solver.AddDistance(i, i + 1);
    return solver;
}

/** A horizontal cloth of n × n particles (side metres) at height y, held by nothing. */
function sheet(n, side, y, options = {}) {
    const solver = new PbdSolver(options);
    const grid = PbdBuild.Grid(n, n, [-side / 2, y, -side / 2], [side, 0, 0], [0, 0, side]);
    const build = PbdBuild.Cloth(solver, grid.positions, grid.indices, { radius: options.radius ?? 0.02, bendCompliance: 0.05 });
    return { solver, build };
}

const level = () => {
    const result = new E.Level3D();
    result.physics = new E.PhysicsWorld3D();
    result.context = { assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    return result;
};
const scene = nodes => ({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "pbd", name: "PBD", settings: {}, nodes });

test("PbdSolver: a pinned chain hangs at its rest lengths and comes to rest", () => {
    const solver = chain(20, { substeps: 8, damping: 2 });
    for (let k = 0; k < 900; k++) solver.Step(DT);
    const error = solver.DistanceError(PBD_DISTANCE_KINDS.stretch);
    assert.ok(error.max < 0.02, `stretch ${error.max}`);
    assert.ok(solver.KineticEnergy() < 1e-4, `energy ${solver.KineticEnergy()}`);
    // Hanging straight down from the pin.
    const end = solver.x.subarray(19 * 3, 20 * 3);
    assert.ok(Math.abs(end[0]) < 0.02 && end[1] < 0.15, `end ${Array.from(end)}`);
    assert.deepEqual(Array.from(solver.x.subarray(0, 3)), [0, 2, 0], "the kinematic particle does not move");
});

test("PbdSolver: fixed steps (1/60 s) whatever the frame pattern; maxSteps drops a long frame; alpha interpolates", () => {
    const a = chain(), b = chain();
    for (let k = 0; k < 120; k++) a.Step(DT);
    for (let k = 0; k < 60; k++) { b.Step(DT / 2); b.Step(DT / 2); b.Step(DT); }
    assert.equal(a.Hash(), b.Hash(), "same fixed steps, same state");
    assert.equal(a.steps, 120);
    const c = chain(20, { maxSteps: 4 });
    assert.equal(c.Step(1), 4, "a 1 s frame runs maxSteps");
    assert.ok(c.accumulator < c.fixedStep);
    const d = chain();
    d.Step(DT * 1.5);
    assert.ok(Math.abs(d.alpha - 0.5) < 1e-9);
    const out = new Float64Array(d.count * 3);
    d.Interpolate(out, 0);
    assert.deepEqual(Array.from(out), Array.from(d.start.subarray(0, d.count * 3)));
});

test("PbdSolver: determinism — same inputs, same hash; the gust seed changes it", () => {
    const run = seed => {
        const { solver } = sheet(12, 1, 1, { seed, wind: [3, 0, 1], gust: 0.5, lift: 0.4, drag: 0.1 });
        for (let i = 0; i < 12; i++) solver.w[i] = 0;
        solver.colliders.SetSphere(solver.colliders.Add(PbdColliders.SPHERE), 0, 0.4, 0, 0.3);
        for (let k = 0; k < 200; k++) solver.Step(DT);
        return solver.Hash();
    };
    assert.equal(run(1), run(1));
    assert.notEqual(run(1), run(2));
});

test("PbdSolver: constraint error falls with more substeps (XPBD small steps)", () => {
    // The mean RMS stretch of a swinging 40-particle chain over 2 s.
    const errors = [1, 2, 4, 8, 16].map(substeps => {
        const solver = chain(40, { substeps, damping: 0.2 });
        let sum = 0;
        for (let k = 0; k < 120; k++) { solver.Step(DT); sum += solver.DistanceError().rms / 120; }
        return sum;
    });
    for (let k = 1; k < errors.length; k++) assert.ok(errors[k] < errors[k - 1], `rms ${errors.join(", ")}`);
    assert.ok(errors[4] < errors[0] / 20, `rms ${errors.join(", ")}`);
});

test("PbdSolver: compliance softens a constraint (a soft spring stretches under the same load)", () => {
    const stretch = compliance => {
        const solver = new PbdSolver({ damping: 2 });
        solver.AddParticle(0, 0, 0, 0);
        solver.AddParticle(0, -1, 0, 1);
        solver.AddDistance(0, 1, compliance);
        for (let k = 0; k < 600; k++) solver.Step(DT);
        return -solver.x[4] - 1;
    };
    assert.ok(Math.abs(stretch(0)) < 1e-6);
    // XPBD: compliance is m/N, so a 1 kg mass stretches it by g × compliance.
    assert.ok(Math.abs(stretch(0.001) - 9.81 * 0.001) < 1e-3, `${stretch(0.001)}`);
});

test("PbdSolver: colliders — plane, sphere, capsule and box keep particles out (penetration ≤ 1 mm); friction holds a particle on a slope", () => {
    for (const [kind, place] of [
        [PbdColliders.PLANE, (C, k) => C.SetPlane(k, 0, 1, 0, 0)],
        [PbdColliders.SPHERE, (C, k) => C.SetSphere(k, 0, 0, 0, 0.5)],
        [PbdColliders.CAPSULE, (C, k) => C.SetCapsule(k, -0.5, 0, 0, 0.5, 0, 0, 0.4)],
        [PbdColliders.BOX, (C, k) => C.SetBox(k, 0, 0, 0, 0.6, 0.3, 0.6, [Math.cos(0.3), -Math.sin(0.3), 0, Math.sin(0.3), Math.cos(0.3), 0, 0, 0, 1])],
    ]) {
        const { solver } = sheet(10, 1.6, 1, { radius: 0.02 });
        const k = solver.colliders.Add(kind, 0.5);
        place(solver.colliders, k);
        let worst = 0;
        const out = new Float64Array(7);
        for (let s = 0; s < 240; s++) {
            solver.Step(DT);
            for (let i = 0; i < solver.count; i++) {
                solver.colliders.Query(k, 1, solver.x[i * 3], solver.x[i * 3 + 1], solver.x[i * 3 + 2], 1, out);
                worst = Math.max(worst, solver.radius[i] - out[0]);
            }
        }
        assert.ok(worst <= 1e-3, `kind ${kind}: penetration ${worst}`);
        assert.ok(solver.contacts > 0, `kind ${kind} touched`);
    }
    // Friction: a particle on a 20° slope stays put with μ = 1, slides with μ = 0.
    const slide = friction => {
        const solver = new PbdSolver({ friction: 1 });
        const n = [Math.sin(0.35), Math.cos(0.35), 0];
        solver.AddParticle(n[0] * 0.02, n[1] * 0.02, 0, 1, 0.02);
        solver.colliders.SetPlane(solver.colliders.Add(PbdColliders.PLANE, friction), n[0], n[1], n[2], 0);
        for (let k = 0; k < 120; k++) solver.Step(DT);
        return Math.abs(solver.x[0] - n[0] * 0.02);
    };
    assert.ok(slide(1) < 0.01, `sticks ${slide(1)}`);
    assert.ok(slide(0) > 0.5, `slides ${slide(0)}`);
});

test("PbdSolver: attachments — kinematic pins follow their target through the substeps; a motion constraint keeps its distance; a tether its length", () => {
    const solver = new PbdSolver({ substeps: 4 });
    const pin = solver.AddParticle(0, 0, 0, 0);
    const loose = solver.AddParticle(0, -0.5, 0, 1);
    const a = solver.AddAttachment(pin, 0, 0, 0);
    const b = solver.AddAttachment(loose, 0, -0.5, 0, 0, 0.2);
    const seen = [];
    solver.beforeStep = () => { solver.SetAttachmentTarget(a, 1, 0, 0); seen.push(solver.aPrev[0]); };
    solver.Step(DT);
    assert.equal(solver.x[0], 1, "the pin is at the target at the end of the step");
    assert.equal(seen[0], 0, "and started from the last target");
    for (let k = 0; k < 60; k++) solver.Step(DT);
    assert.ok(Math.hypot(solver.x[3] - 0, solver.x[4] + 0.5, solver.x[5]) <= 0.2 + 1e-9, "motion constraint");
    assert.equal(b, 1);
    const t = chain(30);
    PbdBuild.Tethers(t, 0, 30, 1);
    assert.equal(t.tetherCount, 29);
    for (let k = 0; k < 60; k++) t.Step(DT);
    for (let i = 1; i < 30; i++) assert.ok(Math.hypot(t.x[i * 3], t.x[i * 3 + 1] - 2, t.x[i * 3 + 2]) <= i * 0.1 + 1e-9, `tether ${i}`);
});

test("PbdSolver: a volume constraint keeps a closed shape's volume; follow-the-leader keeps exact lengths", () => {
    // An octahedron (closed, outward winding) dropped on the ground.
    const solver = new PbdSolver({ substeps: 8 });
    const v = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(p => solver.AddParticle(p[0] * 0.3, p[1] * 0.3 + 1, p[2] * 0.3, 1, 0.02));
    const faces = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
    for (const [a, b, c] of faces) solver.AddTriangle(v[a], v[b], v[c]);
    for (const [a, b, c] of faces) for (const [i, j] of [[a, b], [b, c], [c, a]]) if (i < j) solver.AddDistance(v[i], v[j], 0.01);
    solver.AddVolume(0, faces.length, 1);
    const rest = solver.volumes[0].rest;
    assert.ok(rest > 0, "outward winding: positive volume");
    solver.colliders.SetPlane(solver.colliders.Add(PbdColliders.PLANE), 0, 1, 0, 0);
    for (let k = 0; k < 240; k++) solver.Step(DT);
    assert.ok(Math.abs(solver.Volume(solver.volumes[0]) / rest - 1) < 0.02, `volume ${solver.Volume(solver.volumes[0]) / rest}`);
    // FTL strand whipped around.
    const strand = new PbdSolver({ substeps: 2 });
    for (let i = 0; i < 12; i++) strand.AddParticle(0, -i * 0.05, 0, i === 0 ? 0 : 500);
    strand.AddChain(0, 12);
    const pin = strand.AddAttachment(0, 0, 0, 0);
    for (let k = 0; k < 120; k++) {
        strand.beforeStep = () => strand.SetAttachmentTarget(pin, Math.sin(k / 5), 0, 0);
        strand.Step(DT);
    }
    for (let i = 1; i < 12; i++) {
        const d = Math.hypot(strand.x[i * 3] - strand.x[i * 3 - 3], strand.x[i * 3 + 1] - strand.x[i * 3 - 2], strand.x[i * 3 + 2] - strand.x[i * 3 - 1]);
        assert.ok(Math.abs(d - 0.05) < 1e-9, `segment ${i}: ${d}`);
    }
});

test("PbdSolver: self-collision keeps two crossing layers apart; tearing breaks over-stretched edges", () => {
    const solver = new PbdSolver({ selfCollision: true, selfThickness: 0.03, gravity: [0, 0, 0], damping: 0 });
    // Two particles of separate pieces flying at each other.
    const a = solver.AddParticle(-0.2, 0, 0, 1), b = solver.AddParticle(0.2, 0, 0, 1);
    solver.v[0] = 3; solver.v[3] = -3;
    let closest = Infinity;
    for (let k = 0; k < 30; k++) { solver.Step(DT); closest = Math.min(closest, Math.abs(solver.x[b * 3] - solver.x[a * 3])); }
    assert.ok(closest >= 0.03 * 0.95, `closest ${closest}`);
    assert.ok(solver.selfPairs >= 0);
    // A strip pulled apart at both ends tears.
    const strip = new PbdSolver({ tearFactor: 1.5, gravity: [0, 0, 0] });
    for (let i = 0; i < 6; i++) strip.AddParticle(i * 0.1, 0, 0, i === 0 || i === 5 ? 0 : 1);
    for (let i = 0; i < 5; i++) strip.AddDistance(i, i + 1, 0, -1, 0, true);
    const left = strip.AddAttachment(0, 0, 0, 0), right = strip.AddAttachment(5, 0.5, 0, 0);
    strip.beforeStep = () => { strip.SetAttachmentTarget(left, -strip.steps * 0.05, 0, 0); strip.SetAttachmentTarget(right, 0.5 + strip.steps * 0.05, 0, 0); };
    for (let k = 0; k < 30 && !strip.torn; k++) strip.Step(DT);
    assert.ok(strip.torn >= 1, "torn");
    assert.ok([0, 1, 2, 3, 4].some(c => strip.IsBroken(c)));
});

test("PbdSolver: the steady state allocates nothing per particle or constraint (32 × 32 with self-collision, 64 × 64: the same few boxed numbers per step)", () => {
    // In a child with --expose-gc: collect, step 200 times, read the heap (no collection in between).
    const script = `
        import { PbdSolver, PbdColliders, PbdBuild } from ${JSON.stringify(new URL("../src/core/index.js", import.meta.url).href)};
        const out = [];
        for (const n of [32, 32, 64]) {
            const solver = new PbdSolver({ wind: [4, 0, 0], gust: 0.4, lift: 0.4, drag: 0.1, selfCollision: n === 32 });
            const grid = PbdBuild.Grid(n, n, [-1, 1.2, -1], [2, 0, 0], [0, 0, 2]);
            const build = PbdBuild.Cloth(solver, grid.positions, grid.indices, { radius: 0.02 });
            for (let i = 0; i < n; i++) solver.w[build.first + i] = 0;
            PbdBuild.Tethers(solver, build.first, build.count);
            const k = solver.colliders.Add(PbdColliders.SPHERE);
            solver.beforeStep = () => solver.colliders.SetSphere(k, Math.sin(solver.time), 0.5, 0.3, 0.4);
            for (let s = 0; s < 200; s++) solver.Step(1 / 60);
            globalThis.gc(); globalThis.gc();
            const before = process.memoryUsage().heapUsed;
            for (let s = 0; s < 200; s++) solver.Step(1 / 60);
            out.push((process.memoryUsage().heapUsed - before) / 200);
        }
        console.log(JSON.stringify(out));`;
    const result = spawnSync(process.execPath, ["--expose-gc", "--max-semi-space-size=64", "--input-type=module", "-e", script], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    // The first system warms the code up; then a per-particle allocation would cost ≥ 16 B × 1024 or 4096 particles a step.
    const [, middle, large] = JSON.parse(result.stdout.trim().split("\n").pop());
    assert.ok(large < 2048 && middle < 2048, `bytes per step: 32×32 with self-collision ${middle}, 64×64 ${large}`);
});

test("PbdColliders3D: engine colliders (sphere, capsule, box, rotating box, mesh, convex, heightfield) as PBD shapes", () => {
    const world = new E.PhysicsWorld3D();
    const at = position => ({ transform: new E.Transform3D({ position }) });
    world.AddBody({ object: at([0, 0, 0]), collider: new E.SphereCollider3D({ radius: 0.5 }) });
    world.AddBody({ object: at([3, 0, 0]), collider: new E.CapsuleCollider3D({ radius: 0.3, height: 1.6 }) });
    world.AddBody({ object: at([6, 0, 0]), collider: new E.BoxCollider3D({ size: [1, 1, 1] }) });
    world.AddBody({ object: at([9, 0, 0]), collider: new E.BoxCollider3D({ size: [1, 1, 1], isTrigger: true }) });
    const plane = E.PrimitiveMesh.Plane(2, 2);
    world.AddBody({ object: at([12, 0, 0]), collider: new E.MeshCollider3D({ positions: plane.positions, indices: plane.indices }) });
    world.AddBody({ object: at([15, 0, 0]), collider: new E.ConvexCollider3D({ points: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0, 0.5, -0.5], [0, 0, 0.5]] }) });
    const solver = new PbdSolver();
    const shapes = new E.PbdColliders3D(solver, { world });
    shapes.Update();
    assert.equal(solver.colliders.count, 5, "the trigger is skipped");
    const out = new Float64Array(7);
    const distance = (k, p) => (solver.colliders.Query(k, 1, p[0], p[1], p[2], 10, out) ? out[0] : NaN);
    assert.ok(Math.abs(distance(0, [0, 1, 0]) - 0.5) < 1e-12);
    assert.ok(Math.abs(distance(1, [3, 2, 0]) - (2 - 0.8)) < 1e-12, "upright capsule");
    assert.ok(Math.abs(distance(2, [6, 0.7, 0]) - 0.2) < 1e-12 && distance(2, [6, 0.4, 0]) < 0);
    assert.ok(Math.abs(distance(3, [12.2, 0.3, 0.1]) - 0.3) < 1e-9, "mesh: distance to the plane");
    assert.ok(distance(4, [15, 0, 0]) < 0, "inside the hull");
    // A rotating box turns with its orientation.
    const spun = new E.Rigidbody3D({ rotates: true, useGravity: false });
    spun.orientation = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)]; // 45° about z
    world.AddBody({ object: at([20, 0, 0]), rigidbody: spun, collider: new E.BoxCollider3D({ size: [1, 1, 1] }) });
    shapes.Update();
    assert.ok(Math.abs(distance(5, [20, Math.SQRT1_2 + 0.1, 0]) - 0.1) < 1e-9, "the corner is up");
    // A heightfield.
    const terrain = new E.Terrain3D({ heights: { width: 9, height: 9, data: new Float32Array(81).fill(0.5) }, size: [8, 8], heightScale: 2 });
    world.AddBody({ object: terrain, collider: new E.HeightfieldCollider3D({ terrain }) });
    shapes.Update();
    assert.ok(Math.abs(distance(6, [1, 1.5, 1]) - 0.5) < 1e-6, `terrain ${distance(6, [1, 1.5, 1])}`);
});

test("Cloth3D: a flag pinned along its left edge follows its pole; a draped cloth stays out of a mesh collider", () => {
    const pole = new E.Transform3D({ position: [0, 3, 0] });
    const flag = new E.Cloth3D({ width: 1.5, height: 1, resolution: 12, pin: "left", windInfluence: 0, wind: [8, 0, 0], drag: 2 }, { transform: pole });
    assert.equal(flag.grid.columns, 13);
    assert.equal(flag.attachVertex.length, flag.grid.rows);
    for (let k = 0; k < 60; k++) flag.OnFixedUpdate(DT);
    const s = flag.solver;
    // The wind blows it along +x (the free edge starts at x = 0.75).
    const tip = s.x[(flag.build.vertexParticle[12]) * 3];
    assert.ok(tip > 0.5, `tip x ${tip}`);
    pole.position[2] = 1;
    for (let k = 0; k < 2; k++) flag.OnFixedUpdate(DT);
    for (let a = 0; a < s.attachmentCount; a++) assert.ok(Math.abs(s.x[s.aI[a] * 3 + 2] - 1) < 1e-9, "pins moved with the pole");
    // Mesh: positions written, two sided (a flipped back layer), unit normals.
    const g = flag.mesh.geometry;
    assert.equal(g.vertexCount, 13 * flag.grid.rows * 2);
    assert.equal(g.indices.length, 12 * (flag.grid.rows - 1) * 2 * 3 * 2);
    for (let v = 0; v < g.vertexCount; v++) assert.ok(Math.abs(Math.hypot(g.normals[v * 3], g.normals[v * 3 + 1], g.normals[v * 3 + 2]) - 1) < 1e-5);
    assert.ok(g.version > 0 && flag.mesh.castShadow && !flag.mesh.frustumCulled);

    const world = new E.PhysicsWorld3D();
    const box = E.PrimitiveMesh.Cube(1);
    world.AddBody({ object: { transform: new E.Transform3D({ position: [0, 0.5, 0]}) }, collider: new E.MeshCollider3D({ positions: box.positions, indices: box.indices }) });
    const cloth = new E.Cloth3D({ orientation: "horizontal", width: 2, height: 2, resolution: 20, pin: "none", thickness: 0.02 }, { transform: new E.Transform3D({ position: [0, 1.3, 0] }), world });
    let worst = 0;
    const out = new Float64Array(7);
    for (let k = 0; k < 180; k++) {
        cloth.OnFixedUpdate(DT);
        const shape = cloth.colliders.entries[0].shape;
        for (let i = 0; i < cloth.solver.count; i++) {
            const x = cloth.solver.x, p = i * 3;
            out[0] = 0.1;
            if (shape.Closest(x, p, out)) {
                // Inside the closed box counts as penetrating.
                const inside = Math.abs(x[p]) < 0.5 && x[p + 1] > 0 && x[p + 1] < 1 && Math.abs(x[p + 2]) < 0.5;
                worst = Math.max(worst, inside ? 0.02 + out[0] : 0.02 - out[0]);
            }
        }
    }
    assert.ok(worst <= 0.005, `mesh penetration ${worst}`);
    assert.ok(cloth.solver.contacts > 0);
});

test("PbdBody3D: a frame of several fixed steps (8 fps) spreads its anchors' and colliders' motion over them", () => {
    const anchor = new E.Transform3D({ position: [0, 2, 0] });
    const world = new E.PhysicsWorld3D();
    const ball = new E.Transform3D({ position: [0, 0, 0] });
    world.AddBody({ object: { transform: ball }, collider: new E.SphereCollider3D({ radius: 0.2 }) });
    const cloth = new E.Cloth3D({ width: 0.5, height: 0.5, resolution: 4, pin: "top" }, { transform: anchor, world });
    cloth.Step(DT);
    const xs = [], balls = [];
    cloth.afterStep.push(() => { xs.push(cloth.solver.aTarget[0]); balls.push(cloth.solver.colliders.params[0]); });
    const start = cloth.solver.aTarget[0];
    anchor.position[0] = 0.8;
    ball.position[0] = 0.8;
    assert.equal(cloth.Step(0.125), 7, "7 fixed steps (and a remainder)");
    for (let k = 0; k < 7; k++) {
        assert.ok(Math.abs(xs[k] - (start + (0.8 * (k + 1)) / 7)) < 1e-6, `anchor step ${k}: ${xs[k]}`);
        assert.ok(Math.abs(balls[k] - (0.8 * (k + 1)) / 7) < 1e-9, `collider step ${k}: ${balls[k]}`);
    }
});

test("Cloth3D: from a mesh, vertices at the same position are welded (UV seams do not split it); vertex-colour pins", () => {
    const box = E.PrimitiveMesh.Cube(1);
    const mesh = new E.Mesh({ geometry: box, transform: new E.Transform3D({ position: [0, 2, 0] }) });
    const cloth = new E.Cloth3D({ source: "mesh", pin: "top" }, { source: mesh });
    assert.equal(cloth.solver.count, 8, "24 box vertices, 8 corners");
    assert.equal(mesh.visible, false, "the source is replaced");
    assert.equal(cloth.mesh.geometry.vertexCount, 24 * 2);
    assert.equal(cloth.attachVertex.length, 0, "no anchor: the top corners just stay");
    for (let i = 0; i < 8; i++) if (cloth.solver.x[i * 3 + 1] > 2.4) assert.equal(cloth.solver.w[i], 0);
    // Painted pins: COLOR_0 red ≥ 0.99 pins; below it, maxDistance limits the motion.
    const plane = E.PrimitiveMesh.Plane(1, 1, { subdivisions: 4 });
    const colors = new Float32Array(plane.vertexCount * 4);
    for (let v = 0; v < plane.vertexCount; v++) colors[v * 4] = v < 5 ? 1 : 0.5;
    const painted = new E.Mesh({ geometry: new E.Geometry3D({ positions: plane.positions, normals: plane.normals, uvs: plane.uvs, indices: plane.indices, colors }) });
    const anchor = new E.Transform3D();
    const pc = new E.Cloth3D({ source: "mesh", pin: "vertexColor", maxDistance: 0.4 }, { source: painted, transform: anchor });
    assert.equal(pc.solver.attachmentCount, plane.vertexCount, "pins and motion constraints");
    assert.equal(Array.from(pc.solver.aMax.subarray(0, pc.solver.attachmentCount)).filter(d => d > 0).length, plane.vertexCount - 5);
    for (let k = 0; k < 120; k++) pc.OnFixedUpdate(DT);
    const s = pc.solver;
    for (let a = 0; a < s.attachmentCount; a++) {
        const i = s.aI[a] * 3, t = s.aTarget;
        assert.ok(Math.hypot(s.x[i] - t[a * 3], s.x[i + 1] - t[a * 3 + 1], s.x[i + 2] - t[a * 3 + 2]) <= s.aMax[a] + 1e-6);
    }
});

test("Cloth3D: tearing removes the triangles along torn edges (a new index buffer)", () => {
    const left = new E.Transform3D();
    const cloth = new E.Cloth3D({ width: 1, height: 1, resolution: 8, pin: "topCorners", tearing: true, tearFactor: 1.3, tethers: false }, { transform: left });
    const before = cloth.mesh.geometry.indices.length;
    // Pull the right corner away.
    const right = cloth.attachVertex.findIndex(v => cloth.solver.x[cloth.build.vertexParticle[v] * 3] > 0);
    cloth.beforeStep.push(() => cloth.solver.SetAttachmentTarget(right, 0.5 + cloth.solver.steps * 0.05, 0, 0));
    for (let k = 0; k < 60; k++) cloth.OnFixedUpdate(DT);
    assert.ok(cloth.solver.torn > 0, "torn");
    assert.ok(cloth.mesh.geometry.indices.length < before, "fewer triangles");
    assert.ok(cloth.hidden.some(Boolean));
});

test("SkinnedVertices / BoneAnchor: skinned positions match linear blend skinning; a skinned cloth's pins follow the pose", () => {
    // Two joints: the root at the origin, a child 1 m up rotated 90° about z. Inverse binds: identity and a -1 m translation.
    const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const child = new Float32Array([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1]);
    const inverseBind = new Float32Array(32);
    inverseBind.set(identity(), 0);
    inverseBind.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1], 16);
    const positions = new Float32Array([0, 0, 0, 0, 1, 0, 0, 2, 0, 0.5, 2, 0]);
    const geometry = new E.Geometry3D({ positions, indices: [0, 1, 3, 1, 2, 3] });
    const mesh = new E.Mesh({ geometry });
    mesh.modelPart = { skin: { joints: [0, 1], inverseBindMatrices: inverseBind }, joints: [0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], weights: [1, 0, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] };
    const model = { transform: new E.Transform3D({ position: [10, 0, 0] }) };
    const animator = { pose: { world: [identity(), child], nodes: [{ name: "Root", index: 0 }, { name: "Arm", index: 1 }] }, model, deformers: [] };
    const skin = new E.SkinnedVertices(mesh, animator, [0, 1, 2, 3]);
    const out = skin.Positions(new Float64Array(12));
    // Vertex 2 (bound 1 m above the child joint): rotated 90° about z around (0, 1, 0) -> (-1, 1, 0), plus the model's +10 x.
    assert.deepEqual(Array.from(out.subarray(6, 9)).map(v => Math.round(v * 1e6) / 1e6), [9, 1, 0]);
    // Vertex 1: half root (0,1,0), half child (0,1,0) -> (0, 1, 0).
    assert.deepEqual(Array.from(out.subarray(3, 6)).map(v => Math.round(v * 1e6) / 1e6), [10, 1, 0]);
    const bone = new E.BoneAnchor(animator, "Arm");
    const p = [0, 0, 0];
    bone.Point([0, 1, 0], p);
    assert.deepEqual(p.map(v => Math.round(v * 1e6) / 1e6), [9, 1, 0]);
    // A skinned cloth: painted weights pin vertices 0 and 1 to their skinned positions.
    const cloth = new E.Cloth3D({ source: "mesh", pin: "vertexColor" }, { source: mesh, animator, weights: [1, 1, 0, 0] });
    assert.ok(cloth.skin, "skinned source");
    assert.equal(cloth.solver.attachmentCount, 2);
    for (let k = 0; k < 10; k++) cloth.OnFixedUpdate(DT);
    model.transform.position[2] = 3;
    cloth.OnFixedUpdate(DT);
    const s = cloth.solver;
    assert.ok(Math.abs(s.x[s.aI[0] * 3 + 2] - 3) < 1e-6, "the pin followed the model");
});

test("Rope3D: a rope hung between two points sags like a catenary (within 3%); a rope pulls the rigid body it holds", () => {
    const rope = new E.Rope3D({ length: 5, segments: 50, bendCompliance: 10, damping: 1 }, { start: { position: [-2, 5, 0] }, end: { position: [2, 5, 0] } });
    for (let k = 0; k < 900; k++) rope.OnFixedUpdate(DT);
    let low = Infinity;
    for (let i = 0; i < rope.solver.count; i++) low = Math.min(low, rope.solver.x[i * 3 + 1]);
    let lo = 0.1, hi = 100;
    for (let k = 0; k < 200; k++) { const a = (lo + hi) / 2; if (2 * a * Math.sinh(2 / a) > 5) lo = a; else hi = a; }
    const a = (lo + hi) / 2, sag = a * (Math.cosh(2 / a) - 1);
    assert.ok(Math.abs((5 - low) / sag - 1) < 0.03, `sag ${5 - low} vs catenary ${sag}`);
    assert.equal(rope.tube.geometry.vertexCount, 51 * (8 + 1));

    const world = new E.PhysicsWorld3D();
    const t = new E.Transform3D({ position: [0, 3, 0] });
    const body = world.AddBody({ object: { transform: t }, rigidbody: new E.Rigidbody3D({ mass: 2, damping: 1 }), collider: new E.SphereCollider3D({ radius: 0.2 }) });
    const held = new E.Rope3D({ length: 2, segments: 20 }, { start: { position: [0, 5, 0] }, end: { body }, world });
    for (let k = 0; k < 300; k++) { world.Step(DT); held.OnFixedUpdate(DT); }
    assert.ok(Math.abs(t.position[1] - 3) < 0.02, `the body hangs on the rope: y ${t.position[1]}`);
    let mean = 0;
    for (let k = 0; k < 60; k++) { world.Step(DT); held.OnFixedUpdate(DT); mean += held.tensions[0][1] / 60; }
    assert.ok(Math.abs(mean - 2 * 9.81) < 2, `tension ${mean}`);
    // A body without a rope falls.
    assert.ok(held.colliders.filter(body) === false, "the held body does not collide with its rope");
});

test("HairStrands: roots follow the head, strands stay outside it, FTL keeps exact lengths; ribbons with strand tangents", () => {
    const head = new E.Transform3D({ position: [0, 1.6, 0] });
    for (const layout of E.HAIR_LAYOUTS) {
        const hair = new E.HairStrands({ layout, guides: 16, children: 3, followTheLeader: true }, { transform: head });
        const s = hair.solver;
        for (let k = 0; k < 90; k++) { head.position[0] = 0.15 * Math.sin(k / 15); hair.OnFixedUpdate(DT); }
        for (let g = 0; g < hair.guideFirst.length; g++) {
            const first = hair.guideFirst[g], n = hair.guideCount[g];
            assert.equal(s.w[first], 0);
            for (let i = first + 1; i < first + n; i++) {
                const d = Math.hypot(s.x[i * 3] - s.x[i * 3 - 3], s.x[i * 3 + 1] - s.x[i * 3 - 2], s.x[i * 3 + 2] - s.x[i * 3 - 1]);
                // Exact after follow-the-leader; the head's collisions come after it.
                assert.ok(Math.abs(d / s.ftlRest[i] - 1) < 0.02, `${layout} segment ${d / s.ftlRest[i]}`);
            }
        }
        const radius = hair.settings.headRadius;
        for (let i = 0; i < s.count; i++) {
            if (s.w[i] === 0) continue;
            const d = Math.hypot(s.x[i * 3] - head.position[0], s.x[i * 3 + 1] - head.position[1], s.x[i * 3 + 2] - head.position[2]);
            assert.ok(d >= radius * 0.98 - 1e-3, `${layout}: inside the head ${d}`);
        }
        const g = hair.mesh.geometry;
        assert.equal(hair.strands.length, 16 * (1 + 3));
        for (let v = 0; v < g.vertexCount; v += 7) assert.ok(Math.abs(Math.hypot(g.tangents[v * 4], g.tangents[v * 4 + 1], g.tangents[v * 4 + 2]) - 1) < 1e-5);
        assert.ok(hair.mesh.material instanceof E.ShaderMaterial && hair.mesh.material.asset.render.cull === "none");
    }
});

test("HairMaterial: a surface .gfshader whose includes resolve, lit through gf_lights (no renderer-bound uniform of its own)", () => {
    const asset = E.ShaderAsset.Parse(E.HAIR_SHADER);
    assert.equal(asset.domain, "surface");
    const resolved = E.ResolveShaderIncludes(E.HAIR_FRAGMENT);
    assert.ok(!/#include/.test(resolved));
    const own = E.HAIR_FRAGMENT.replace(/#include <[^>]+>/g, "");
    assert.ok(!/uniform\s+\w+\s+u(Ambient|Shadow|Directional|Hemisphere|Point|Spot)/.test(own), "renderer-bound uniforms come from gf_lights only");
    const material = E.HairMaterial({ uRootColor: "#102030", uSpecular: 1.2 });
    assert.deepEqual(material.GetProperty?.("uSpecular") ?? material.values.get("uSpecular"), 1.2);
});

test("Scene components: Cloth, Rope and HairStrands schemas are in NODE_COMPONENT_SCHEMAS; Level3D.BuildFromScene starts them", () => {
    assert.equal(E.NODE_COMPONENT_SCHEMAS.Cloth, E.Cloth3D.schema);
    assert.equal(E.NODE_COMPONENT_SCHEMAS.Rope, E.Rope3D.schema);
    assert.equal(E.NODE_COMPONENT_SCHEMAS.HairStrands, E.HairStrands.schema);
    const types = new Set(["number", "range", "boolean", "string", "select", "color", "vec2", "vec3", "json"]);
    for (const schema of [E.Cloth3D.schema, E.Rope3D.schema, E.HairStrands.schema, Rope2D.schema, Cloth2D.schema]) {
        assert.ok(Object.isFrozen(schema) && Object.isFrozen(schema.fields));
        const keys = new Set();
        for (const field of schema.fields) {
            assert.ok(types.has(field.type), `${field.key}: ${field.type}`);
            assert.ok(field.description && "default" in field, field.key);
            assert.ok(!keys.has(field.key), `${field.key} twice`);
            keys.add(field.key);
        }
    }
    assert.deepEqual(SceneComponents.ResolveFields(E.Cloth3D.schema.fields, {}), E.Cloth3D.Resolve());
    const host = level();
    const result = host.BuildFromScene(scene([
        { id: "pole", name: "Pole", type: "Node3D", transform: { position: [0, 3, 0] }, components: { Cloth: { pin: "left", resolution: 8 } } },
        { id: "post", name: "Post", type: "Node3D", transform: { position: [5, 3, 0] }, components: { Rope: { length: 2, end: "Crate" } } },
        { id: "crate", name: "Crate", type: "Node3D", transform: { position: [5, 1, 0] }, components: { Collider: { shape: "box", size: [0.4, 0.4, 0.4] }, RigidBody: { mass: 1 } } },
        { id: "head", name: "Head", type: "Node3D", transform: { position: [-3, 1.6, 0] }, components: { HairStrands: { guides: 8, children: 1 } } },
    ]));
    const pbd = result.pbd;
    assert.ok(pbd instanceof E.ScenePbdSet && host.scenePbd === pbd);
    assert.equal(pbd.cloths.length + pbd.ropes.length + pbd.hair.length, 3);
    assert.ok(host.entities.includes(pbd), "stepped as a level entity");
    assert.ok(host.scene.objects?.includes?.(pbd.Find("Pole").cloth.mesh) ?? true);
    assert.ok(pbd.Find("post").rope.ends.some(end => end.body), "the rope holds the crate's body");
    const before = pbd.Find("Pole").cloth.mesh.geometry.version;
    for (let k = 0; k < 30; k++) host.OnFixedUpdate(DT);
    assert.ok(pbd.Find("Pole").cloth.mesh.geometry.version > before);
    const crate = result.physics.Find("Crate").object.transform.position;
    assert.ok(crate[1] > 0.5, `the crate hangs from the rope (y ${crate[1]})`);
});

test("Debug draw: one unlit mesh per constraint kind, segments rewritten in place", () => {
    const cloth = new E.Cloth3D({ resolution: 4, debug: true }, { transform: new E.Transform3D({ position: [0, 2, 0] }) });
    const debug = cloth.debugMesh;
    assert.ok(debug instanceof E.PbdDebugMesh3D);
    assert.ok(debug.meshes.length >= 3, "stretch, bend, attachment (and tethers)");
    const g = debug.meshes[0].geometry, version = g.version;
    cloth.OnFixedUpdate(DT);
    assert.ok(g.version > version);
    const segments = cloth.solver.DebugSegments();
    assert.equal(segments.count, cloth.solver.distanceCount + cloth.solver.attachmentCount + cloth.solver.tetherCount);
});

test("WebGL3DRenderer: a cloth, a rope and hair draw (TAA keeps the previous CPU positions); the hair program compiles its gf_ chunks", () => {
    const log = [];
    let id = 0;
    const gl = new Proxy({ log, drawingBufferWidth: 320, drawingBufferHeight: 180 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            return (...args) => {
                log.push(key === "shaderSource" ? `shaderSource:${args[1].length}:${/#include/.test(args[1])}` : key);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "getExtension") return args[0] === "EXT_color_buffer_float" ? {} : null;
                if (key === "getShaderParameter" || key === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
                if (key === "getUniformLocation") return { id: `u:${args[1]}` };
                if (key === "checkFramebufferStatus") return "FRAMEBUFFER_COMPLETE";
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias: true };
                return null;
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        has(target, key) { return key in target; },
    });
    const canvas = { width: 320, height: 180, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, hdr: true, aa: "taa" });
    const world = new E.Scene3D();
    world.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.3], castShadow: true }));
    const cloth = new E.Cloth3D({ resolution: 6 }, { transform: new E.Transform3D({ position: [0, 2, 0] }) });
    const rope = new E.Rope3D({ length: 1 }, { start: { position: [1, 2, 0] } });
    const hair = new E.HairStrands({ guides: 4, children: 1 }, { transform: new E.Transform3D({ position: [-1, 1.6, 0] }) });
    for (const body of [cloth, rope, hair]) world.Add(body.mesh);
    const camera = new E.PerspectiveCamera({ aspect: 16 / 9, position: [0, 2, 5], target: [0, 1.5, 0] });
    for (let frame = 0; frame < 3; frame++) {
        for (const body of [cloth, rope, hair]) body.OnFixedUpdate(DT);
        renderer.Render(world, camera);
    }
    assert.ok(!log.some(line => /^shaderSource:\d+:true$/.test(line)), "every #include was resolved");
    assert.ok(log.filter(line => line === "drawElements").length >= 6);
});

test("2D: Rope2D hangs from a moving start and drapes over a circle; Cloth2D hangs from its top row; both draw on a context", () => {
    const rope = new Rope2D({ length: 200, segments: 20 }, { start: [320, 40] });
    const circle = rope.AddCircle(330, 200, 30);
    rope.AddGround(400);
    for (let k = 0; k < 300; k++) rope.OnFixedUpdate(DT);
    const x = rope.solver.x;
    for (let i = 0; i <= 20; i++) assert.ok(Math.hypot(x[i * 3] - circle.x, x[i * 3 + 1] - circle.y) >= 30 + 3 - 1e-3, "outside the circle");
    rope.start[0] = 360;
    rope.OnFixedUpdate(DT);
    assert.equal(x[0], 360);
    const cloth = new Cloth2D({ columns: 8, rows: 6 }, { origin: [100, 50] });
    for (let k = 0; k < 120; k++) cloth.OnFixedUpdate(DT);
    assert.ok(cloth.solver.DistanceError(0).max < 0.02);
    const calls = [];
    const context = new Proxy({}, { get: (_, key) => key === "canvas" ? null : (...args) => calls.push(key), set: () => true });
    rope.Draw(context);
    cloth.Draw({ Context: context });
    assert.ok(calls.includes("stroke") && calls.includes("fill"));
    assert.equal(PbdBody2D.Context({ screen: { Context: context } }), context);
});
