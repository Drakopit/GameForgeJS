// SC2-05 (physics v2), part 1: rotating rigid bodies (`Rigidbody3D.rotates`) in PhysicsWorld3D:
// orientation, inertia tensor from the collider, forces / impulses at points, gyroscopic motion
// that keeps angular momentum, and the fixed 120 Hz tick that makes a run bit-reproducible.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Transform3D, PhysicsWorld3D, Rigidbody3D, RigidBody, SphereCollider3D, BoxCollider3D, CapsuleCollider3D,
} from "../src/3d/index.js";
import { RigidMath3D as M } from "../src/3d/Physics/RigidMath3D.js";

/** A seeded 0..1 sequence. */
function random(seed) {
    let state = seed >>> 0;
    return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}

/** FNV-1a over the exact bits of every body's position, rotation, velocity and angular velocity. */
export function stateHash(world) {
    const view = new DataView(new ArrayBuffer(8));
    let hash = 0x811c9dc5;
    const mix = value => {
        view.setFloat64(0, value);
        for (let k = 0; k < 8; k++) hash = Math.imul(hash ^ view.getUint8(k), 0x01000193);
    };
    for (const body of world.bodies) {
        const t = body.object.transform ?? body.object;
        t.position.forEach(mix);
        mix(t.rotation.x); mix(t.rotation.y); mix(t.rotation.z);
        if (body.rigidbody) { body.rigidbody.velocity.forEach(mix); body.rigidbody.angularVelocity.forEach(mix); }
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
}

function spinning(world, collider, { mass = 1, position = [0, 0, 0], rotation = { x: 0, y: 0, z: 0 }, angularVelocity = [0, 0, 0], velocity = [0, 0, 0], ...rest } = {}) {
    const transform = new Transform3D({ position, rotation });
    const rigidbody = new Rigidbody3D({ mass, velocity, angularVelocity, rotates: true, damping: 1, angularDamping: 1, useGravity: false, ...rest });
    return { transform, rigidbody, body: world.AddBody({ object: { transform }, rigidbody, collider }) };
}

/** World angular momentum and kinetic energy of a rotating body. */
function momentum(rigidbody, transform, collider) {
    const r = M.quatToMat3(rigidbody.orientation);
    const unit = collider.UnitInertia();
    const inertia = M.rotateDiagonal(r, unit.map(value => value * rigidbody.mass));
    const L = M.mulVec(inertia, rigidbody.angularVelocity);
    return { L, energy: 0.5 * M.dot(rigidbody.angularVelocity, L) };
}

test("Euler <-> quaternion round trip in the Transform3D order (R = Rx Ry Rz)", () => {
    const next = random(7);
    for (let i = 0; i < 200; i++) {
        const e = { x: (next() - 0.5) * 6, y: (next() - 0.5) * 3, z: (next() - 0.5) * 6 };
        const r = M.quatToMat3(M.quatFromEuler(e));
        // The same matrix Transform3D draws.
        const m = new Transform3D({ rotation: e }).GetMatrix();
        for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) assert.ok(Math.abs(r[row * 3 + col] - m[col * 4 + row]) < 1e-6);
        const back = M.quatToMat3(M.quatFromEuler(M.eulerFromMat3(r)));
        for (let k = 0; k < 9; k++) assert.ok(Math.abs(back[k] - r[k]) < 1e-9, "round trip");
    }
});

test("inertia from the collider: box, sphere and capsule moments (x mass); `inertia` overrides", () => {
    assert.deepEqual(new BoxCollider3D({ size: [1, 2, 3] }).UnitInertia(), [(4 + 9) / 12, (1 + 9) / 12, (1 + 4) / 12]);
    assert.ok(Math.abs(new SphereCollider3D({ radius: 2 }).UnitInertia()[0] - 1.6) < 1e-12);
    // A capsule with no cylinder is a sphere; a long one tends to a rod.
    const ball = new CapsuleCollider3D({ radius: 0.5, height: 1 }).UnitInertia();
    assert.ok(ball.every(value => Math.abs(value - 0.1) < 1e-12), `${ball}`);
    const rod = new CapsuleCollider3D({ radius: 0.01, height: 10 }).UnitInertia();
    assert.ok(Math.abs(rod[0] - 100 / 12) < 0.05 && rod[1] < 1e-3, `${rod}`);

    // Torque T on I gives w' = T / I.
    const world = new PhysicsWorld3D();
    const a = spinning(world, new BoxCollider3D({ size: [1, 2, 3] }), { mass: 6 });
    const b = spinning(world, new BoxCollider3D({ size: [1, 2, 3] }), { mass: 6, inertia: [2, 2, 2] });
    a.rigidbody.AddTorque([0, 0, 5]); b.rigidbody.AddTorque([0, 0, 5]);
    world.Step(1 / 120);
    assert.ok(Math.abs(a.rigidbody.angularVelocity[2] - (5 / 2.5) / 120) < 1e-12, `box Izz = 6 (1 + 4) / 12 = 2.5 kg m2: ${a.rigidbody.angularVelocity[2]}`);
    assert.ok(Math.abs(b.rigidbody.angularVelocity[2] - (5 / 2) / 120) < 1e-12);
});

test("a force at a point pushes and turns; GetPointVelocity = v + w x r; AddImpulseAtPosition", () => {
    const world = new PhysicsWorld3D();
    const { transform, rigidbody } = spinning(world, new BoxCollider3D({ size: [2, 2, 2] }), { mass: 3, position: [1, 2, 3] });
    world.Step(1 / 120); // inertia and centre of mass known
    assert.deepEqual(rigidbody.worldCenterOfMass, [1, 2, 3]);
    // A 1 N s impulse along +z at the +x face: dv = 1/3, dw_y = r x J / I = (1 * 1) / (3 * 8 / 12).
    rigidbody.AddImpulseAtPosition([0, 0, 1], [2, 2, 3]);
    assert.ok(Math.abs(rigidbody.velocity[2] - 1 / 3) < 1e-12);
    assert.ok(Math.abs(rigidbody.angularVelocity[1] + 1 / 2) < 1e-12, `w ${rigidbody.angularVelocity}`);
    const p = [2, 2, 3];
    const pv = rigidbody.GetPointVelocity(p);
    const expected = M.add(rigidbody.velocity, M.cross(rigidbody.angularVelocity, [1, 0, 0]));
    pv.forEach((value, k) => assert.ok(Math.abs(value - expected[k]) < 1e-12));
    // A force through the centre of mass does not turn it; off-centre it does.
    const before = [...rigidbody.angularVelocity];
    rigidbody.AddForceAtPosition([0, 6, 0], rigidbody.worldCenterOfMass);
    world.Step(1 / 120);
    rigidbody.angularVelocity.forEach((value, k) => assert.ok(Math.abs(value - before[k]) < 1e-9));
    assert.ok(transform.rotation.y !== 0, "turned about y and wrote the transform's rotation");
});

test("centerOfMass: the body spins about its shifted centre and the transform follows", () => {
    const world = new PhysicsWorld3D();
    const { transform, rigidbody } = spinning(world, new BoxCollider3D({ size: [1, 1, 1] }), { centerOfMass: [1, 0, 0], angularVelocity: [0, Math.PI, 0] });
    for (let i = 0; i < 120; i++) world.Step(1 / 120); // half a turn about the centre of mass at x = 1
    assert.ok(Math.hypot(...rigidbody.worldCenterOfMass.map((value, k) => value - [1, 0, 0][k])) < 1e-9, "the centre of mass stays");
    assert.ok(Math.abs(transform.position[0] - 2) < 1e-3 && Math.abs(transform.position[2]) < 1e-3, `origin swung round it: ${transform.position}`);
});

test("torque-free spin keeps angular momentum (10 s, asymmetric box off its principal axes)", () => {
    const world = new PhysicsWorld3D();
    const collider = new BoxCollider3D({ size: [0.5, 1, 2] });
    const { transform, rigidbody } = spinning(world, collider, { mass: 2, angularVelocity: [3, 0.2, 1], rotation: { x: 0.3, y: 0.2, z: 0.1 } });
    world.Step(1 / 120);
    const start = momentum(rigidbody, transform, collider);
    let worstL = 0, worstE = 0;
    for (let tick = 0; tick < 1200; tick++) {
        world.Step(1 / 120);
        const now = momentum(rigidbody, transform, collider);
        worstL = Math.max(worstL, M.length(M.sub(now.L, start.L)) / M.length(start.L));
        worstE = Math.max(worstE, Math.abs(now.energy - start.energy) / start.energy);
    }
    assert.ok(worstL < 1e-9, `|dL| / |L| ${worstL}`);
    assert.ok(worstE < 1e-3, `|dE| / E ${worstE}`);
    console.log(`  torque-free spin 10 s @120 Hz: |dL|/|L| ${worstL.toExponential(2)}, |dE|/E ${worstE.toExponential(2)}`);
});

test("fixed 120 Hz tick: the same run gives the same bits whatever the frame pattern, and repeats", () => {
    function run(frames, push = true) {
        const world = new PhysicsWorld3D();
        const next = random(42);
        const shapes = [() => new BoxCollider3D({ size: [0.5 + next(), 0.5 + next(), 0.5 + next()] }), () => new SphereCollider3D({ radius: 0.3 + next() }), () => new CapsuleCollider3D({ radius: 0.3, height: 1 + next() })];
        const bodies = [];
        for (let i = 0; i < 50; i++) {
            const shape = shapes[i % 3]();
            bodies.push(spinning(world, shape, {
                mass: 0.5 + next() * 3, position: [next() * 20, next() * 20, next() * 20],
                angularVelocity: [next() * 4 - 2, next() * 4 - 2, next() * 4 - 2], velocity: [next() - 0.5, next() * 5, next() - 0.5],
                useGravity: true, damping: 0.98, angularDamping: 0.995, centerOfMass: [next() * 0.2, 0, 0],
            }));
        }
        let time = 0;
        for (const dt of frames) {
            // The same scripted input per tick: a force on every body at a point off its centre.
            world.Step(dt);
            time += dt;
            if (push) for (const { rigidbody, transform } of bodies) rigidbody.AddForceAtPosition([Math.sin(world.tick * 0.01), 1, 0], [transform.position[0] + 0.3, transform.position[1], transform.position[2]]);
        }
        return { hash: stateHash(world), tick: world.tick };
    }
    const ten = 10;
    const a = run(new Array(ten * 120).fill(1 / 120));
    const b = run(new Array(ten * 120).fill(1 / 120));
    assert.equal(a.tick, 1200);
    assert.equal(a.hash, b.hash, "the same inputs give the same bits");
    // 60 Hz frames are two ticks each: the same ticks, the same forces between them only at frames.
    const c = run(new Array(ten * 60).fill(1 / 60));
    const d = run(new Array(ten * 60).fill(1 / 60));
    assert.equal(c.tick, 1200);
    assert.equal(c.hash, d.hash);
    // Without per-frame input the frame pattern does not matter at all: 120, 60 or 144 Hz frames.
    const free = [run(new Array(1200).fill(1 / 120), false), run(new Array(600).fill(1 / 60), false)];
    assert.equal(free[0].hash, free[1].hash, "1/60 frames = 2 ticks of 1/120, bit for bit");
    console.log(`  50 bodies, 10 s @120 Hz: hash ${a.hash} (x2), 60 Hz frames ${c.hash} (x2), free ${free[0].hash} = ${free[1].hash}`);
});

test("accumulator: 1/60 = 2 ticks, 1/144 frames carry the remainder, a long frame stops at maxSubSteps", () => {
    const world = new PhysicsWorld3D();
    assert.equal(world.fixedStep, 1 / 120);
    assert.equal(world.Step(1 / 60), 2);
    assert.equal(world.accumulator, 0);
    let ticks = 0;
    for (let i = 0; i < 144; i++) ticks += world.Step(1 / 144);
    assert.ok(ticks === 119 || ticks === 120, `${ticks}`);
    assert.equal(world.Step(1), 8, "maxSubSteps");
    assert.ok(world.accumulator < world.fixedStep);
    const legacy = new PhysicsWorld3D({ fixedStep: 0 });
    assert.equal(legacy.Step(1 / 30), 1, "fixedStep 0: one tick per Step (v1)");
});

test("teleport: writing the transform's position / rotation moves a rotating body", () => {
    const world = new PhysicsWorld3D();
    const { transform, rigidbody } = spinning(world, new BoxCollider3D(), { angularVelocity: [0, 1, 0] });
    world.Step(1 / 60);
    transform.SetPosition(5, 6, 7);
    transform.SetRotation(0, 0, Math.PI / 2);
    rigidbody.angularVelocity = [0, 0, 0];
    world.Step(1 / 60);
    assert.deepEqual(transform.position, [5, 6, 7]);
    assert.ok(Math.abs(transform.rotation.z - Math.PI / 2) < 1e-12 && Math.abs(transform.rotation.x) < 1e-12);
});

test("queries see a rotating body's oriented box and tilted capsule", () => {
    const world = new PhysicsWorld3D();
    const box = spinning(world, new BoxCollider3D({ size: [2, 2, 2] }), { rotation: { x: 0, y: 0, z: Math.PI / 4 } });
    // Rotated 45 degrees about z, the box's corner points up: a ray from above hits at y = sqrt(2).
    const hit = world.Raycast([0, 5, 0], [0, -1, 0]);
    assert.ok(hit && Math.abs(hit.point[1] - Math.SQRT2) < 1e-9, `${hit?.point}`);
    world.RemoveBody(box.body);
    // A capsule lying along x (rotated 90 degrees about z) is hit from above at x = 1.5.
    spinning(world, new CapsuleCollider3D({ radius: 0.5, height: 4 }), { rotation: { x: 0, y: 0, z: Math.PI / 2 } });
    const side = world.Raycast([1.5, 5, 0], [0, -1, 0]);
    assert.ok(side && Math.abs(side.point[1] - 0.5) < 1e-9, `${side?.point}`);
    const sweep = world.ShapeCast({ radius: 0.25 }, [1.5, 5, 0], [0, -1, 0]);
    assert.ok(sweep && Math.abs(sweep.distance - 4.25) < 1e-3, `${sweep?.distance}`);
});

test("RigidBody schema: rotates and the v2 fields reach Rigidbody3D; the default body does not rotate", () => {
    const body = new RigidBody({ rotates: true, angularVelocity: [1, 2, 3], angularDamping: 0.5, centerOfMass: [0, -0.3, 0], inertia: [1, 2, 3] });
    assert.deepEqual([body.rotates, body.angularVelocity, body.angularDamping, body.centerOfMass, body.inertia], [true, [1, 2, 3], 0.5, [0, -0.3, 0], [1, 2, 3]]);
    assert.equal(new RigidBody().rotates, false);
    // A translating body's transform rotation is never touched.
    const world = new PhysicsWorld3D();
    const transform = new Transform3D({ rotation: { x: 0.1, y: 0.2, z: 0.3 } });
    world.AddBody({ object: { transform }, rigidbody: new RigidBody({ angularVelocity: [5, 5, 5] }), collider: new BoxCollider3D() });
    world.Step(1 / 60);
    assert.deepEqual(transform.rotation, { x: 0.1, y: 0.2, z: 0.3 });
});
