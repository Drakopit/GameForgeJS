// SC2-05 (physics v2), part 2: contacts of rotating bodies (box, sphere, capsule) with friction
// and restitution, against a static heightfield (Terrain3D), a static triangle mesh
// (MeshCollider3D), static boxes, and each other. Acceptance (docs/editor-canonical-node-model.md
// SC2-05): a box on a 30 degree ramp with friction 0.8 rests; a stack of 5 boxes stays stable for
// 10 s; 600 ticks with the same input give the same hash. Also: sliding (g (sin - mu cos)),
// tipping, a box dropped on a heightfield rests, restitution, no tunnelling at high speed, and the
// cost per tick for 50 / 200 bodies on a 257 x 257 terrain.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Level3D, Terrain3D, Transform3D, PhysicsWorld3D, Rigidbody3D, RigidBody, Collider, SphereCollider3D, BoxCollider3D, CapsuleCollider3D,
    HeightfieldCollider3D, MeshCollider3D,
} from "../src/3d/index.js";
import { stateHash } from "./support/PhysicsHash.mjs";

const H = 1 / 120;
const SLOPE = Math.PI / 6;
const TAN = Math.tan(SLOPE), COS = Math.cos(SLOPE), SIN = Math.sin(SLOPE);

/** A 40 x 40 terrain rising along +x at 30 degrees. */
function slopeTerrain(side = 65) {
    const data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = i / (side - 1);
    return new Terrain3D({ heights: { width: side, height: side, data }, size: [40, 40], heightScale: 40 * TAN, chunkSize: 32 });
}

/** A flat-ish rolling terrain of `side` samples over `size` metres. */
function rollingTerrain(side = 257, size = 256) {
    const data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = 0.5 + 0.25 * Math.sin(i * 0.07) * Math.cos(j * 0.05);
    return new Terrain3D({ heights: { width: side, height: side, data }, size: [size, size], heightScale: 8, chunkSize: 64 });
}

/** A 30 degree ramp as a two-triangle mesh rising along +x (front side up). */
function rampMesh() {
    const L = 20, W = 10;
    const positions = [-L, -L * TAN, -W, L, L * TAN, -W, L, L * TAN, W, -L, -L * TAN, W];
    return new MeshCollider3D({ positions, indices: [0, 2, 1, 0, 3, 2] });
}

function staticBody(world, collider, transform = new Transform3D()) {
    return world.AddBody({ object: collider instanceof HeightfieldCollider3D ? collider.terrain : { transform }, collider });
}

function rigid(world, collider, { position, rotation = { x: 0, y: 0, z: 0 }, ...options } = {}) {
    const transform = new Transform3D({ position, rotation });
    const rigidbody = new Rigidbody3D({ rotates: true, damping: 1, angularDamping: 1, ...options });
    return { transform, rigidbody, body: world.AddBody({ object: { transform }, rigidbody, collider }) };
}

/** Rotation that tilts a body's +y onto the slope normal (rotation about z by 30 degrees). */
const ON_SLOPE = { x: 0, y: 0, z: SLOPE };

test("SC2-05 acceptance: a box on a 30 degree ramp with friction 0.8 rests (heightfield and mesh)", () => {
    for (const kind of ["heightfield", "mesh"]) {
        const world = new PhysicsWorld3D();
        const terrain = slopeTerrain();
        const ground = kind === "heightfield" ? new HeightfieldCollider3D({ terrain, friction: 0.8 }) : rampMesh();
        if (kind === "mesh") ground.friction = 0.8;
        staticBody(world, ground);
        // Placed on the slope (1 cm above), at x = 0: surface y = tan30 * 20 (heightfield) or 0 (mesh).
        const surface = kind === "heightfield" ? terrain.HeightAt(0, 0) : 0;
        const box = rigid(world, new BoxCollider3D({ size: [1, 1, 1], friction: 0.8 }), { position: [-0.01 * SIN, surface + (0.5 + 0.01) / COS, 0], rotation: ON_SLOPE, mass: 2 });
        let rest = null, drift = 0, speed = 0;
        for (let tick = 0; tick < 1200; tick++) {
            world.Step(H);
            if (tick === 240) rest = [...box.transform.position];
            if (tick > 240) {
                drift = Math.max(drift, Math.hypot(...box.transform.position.map((value, k) => value - rest[k])));
                speed = Math.max(speed, Math.hypot(...box.rigidbody.velocity));
            }
        }
        assert.ok(box.rigidbody.grounded, `${kind}: grounded`);
        assert.ok(drift < 2e-3, `${kind}: drift over 8 s ${drift}`);
        assert.ok(speed < 0.01, `${kind}: speed at rest ${speed}`);
        assert.ok(Math.abs(box.transform.rotation.z - SLOPE) < 0.01, `${kind}: flat on the slope (${box.transform.rotation.z})`);
        console.log(`  box on 30deg ramp (mu 0.8, ${kind}): drift over 8 s ${drift.toExponential(2)} m, max speed ${speed.toExponential(2)} m/s`);
    }
});

test("a box slides down a 30 degree ramp with friction 0.3 at g (sin - mu cos), and tips when it cannot slide", () => {
    const world = new PhysicsWorld3D();
    const terrain = slopeTerrain();
    staticBody(world, new HeightfieldCollider3D({ terrain, friction: 0.3 }));
    const box = rigid(world, new BoxCollider3D({ size: [1, 1, 1], friction: 0.3 }), { position: [5, terrain.HeightAt(5, 0) + 0.5 / COS, 0], rotation: ON_SLOPE });
    for (let tick = 0; tick < 60; tick++) world.Step(H);
    const v0 = Math.hypot(...box.rigidbody.velocity);
    for (let tick = 0; tick < 120; tick++) world.Step(H);
    const v1 = Math.hypot(...box.rigidbody.velocity);
    const expected = 9.81 * (SIN - 0.3 * COS);
    const measured = (v1 - v0) / 1;
    assert.ok(Math.abs(measured - expected) / expected < 0.03, `acceleration ${measured} vs ${expected}`);
    assert.ok(Math.abs(box.transform.rotation.z - SLOPE) < 0.01, "slides flat, no tumbling");
    console.log(`  box sliding on 30deg (mu 0.3): a = ${measured.toFixed(4)} m/s2 (theory ${expected.toFixed(4)})`);

    // A tall thin box on high friction cannot slide: it tips over (its centre is past the edge).
    const tipWorld = new PhysicsWorld3D();
    const t2 = slopeTerrain();
    staticBody(tipWorld, new HeightfieldCollider3D({ terrain: t2, friction: 1.2 }));
    const tall = rigid(tipWorld, new BoxCollider3D({ size: [0.4, 2, 0.4], friction: 1.2 }), { position: [0, t2.HeightAt(0, 0) + 1 / COS, 0], rotation: ON_SLOPE });
    let maxTilt = 0;
    for (let tick = 0; tick < 240; tick++) { tipWorld.Step(H); maxTilt = Math.max(maxTilt, Math.abs(tall.transform.rotation.z - SLOPE)); }
    assert.ok(maxTilt > 0.5, `tipped over (rotation change ${maxTilt} rad)`);
});

test("SC2-05 acceptance: a stack of 5 boxes stays stable for 10 s", () => {
    const world = new PhysicsWorld3D();
    staticBody(world, new BoxCollider3D({ size: [20, 1, 20] }), new Transform3D({ position: [0, -0.5, 0] }));
    const boxes = [];
    for (let i = 0; i < 5; i++) boxes.push(rigid(world, new BoxCollider3D({ size: [1, 1, 1] }), { position: [0, 0.5 + i * 1.0, 0], mass: 1 }));
    const start = boxes.map(box => [...box.transform.position]);
    let worst = 0, tilt = 0;
    for (let tick = 0; tick < 1200; tick++) {
        world.Step(H);
        boxes.forEach((box, i) => {
            worst = Math.max(worst, Math.hypot(...box.transform.position.map((value, k) => value - start[i][k])));
            tilt = Math.max(tilt, Math.abs(box.transform.rotation.x), Math.abs(box.transform.rotation.y), Math.abs(box.transform.rotation.z));
        });
    }
    const top = boxes[4].transform.position;
    assert.ok(worst < 0.02, `largest displacement over 10 s ${worst}`);
    assert.ok(tilt < 0.01, `largest tilt ${tilt}`);
    assert.ok(Math.hypot(...boxes[4].rigidbody.velocity) < 1e-3, "at rest");
    console.log(`  stack of 5: max displacement ${worst.toExponential(2)} m, max tilt ${tilt.toExponential(2)} rad, top at y ${top[1].toFixed(4)}`);

    // Offset stack (each box 0.3 m further out) on a heightfield-free floor: also stable.
    const leaning = new PhysicsWorld3D();
    staticBody(leaning, new BoxCollider3D({ size: [20, 1, 20] }), new Transform3D({ position: [0, -0.5, 0] }));
    const pile = [];
    for (let i = 0; i < 3; i++) pile.push(rigid(leaning, new BoxCollider3D({ size: [1, 1, 1] }), { position: [i * 0.3, 0.5 + i, 0] }));
    for (let tick = 0; tick < 1200; tick++) leaning.Step(H);
    assert.ok(Math.abs(pile[2].transform.position[0] - 0.6) < 0.02 && Math.abs(pile[2].transform.position[1] - 2.5) < 0.02, `${pile[2].transform.position}`);
});

test("a box dropped on a heightfield rests on it within tolerance (flat and rolling terrain)", () => {
    for (const terrain of [slopeTerrain(), rollingTerrain(65, 64)]) {
        const world = new PhysicsWorld3D();
        staticBody(world, new HeightfieldCollider3D({ terrain, friction: 0.9 }));
        const box = rigid(world, new BoxCollider3D({ size: [1, 0.5, 2], friction: 0.9 }), { position: [-8, terrain.HeightAt(-8, 1) + 3, 1], rotation: { x: 0.3, y: 0.5, z: 0.2 }, angularDamping: 0.99 });
        let below = 0;
        for (let tick = 0; tick < 1200; tick++) {
            world.Step(H);
            // No corner sinks more than a few mm under the surface.
            const r = box.rigidbody.inverseInertiaWorld && box.transform;
            for (const corner of [[-0.5, -0.25, -1], [0.5, -0.25, -1], [-0.5, -0.25, 1], [0.5, -0.25, 1], [-0.5, 0.25, -1], [0.5, 0.25, -1], [-0.5, 0.25, 1], [0.5, 0.25, 1]]) {
                const p = worldPoint(box, corner);
                below = Math.max(below, (terrain.HeightAt(p[0], p[2]) - p[1]) * terrain.NormalAt(p[0], p[2])[1]);
            }
            void r;
        }
        const speed = Math.hypot(...box.rigidbody.velocity), spin = Math.hypot(...box.rigidbody.angularVelocity);
        assert.ok(below < 0.01, `deepest corner penetration ${below}`);
        assert.ok(speed < 0.01 && spin < 0.01, `rests: v ${speed}, w ${spin}`);
        console.log(`  box dropped on heightfield: deepest penetration ${below.toExponential(2)} m, final |v| ${speed.toExponential(2)}, |w| ${spin.toExponential(2)}`);
    }
});

/** World position of a body-local point. */
function worldPoint(box, local) {
    const t = new Transform3D({ position: box.transform.position, rotation: box.transform.rotation }).GetMatrix();
    return [0, 1, 2].map(k => t[k] * local[0] + t[4 + k] * local[1] + t[8 + k] * local[2] + t[12 + k]);
}

test("spheres and capsules roll and rest; restitution bounces; dynamic pairs exchange momentum", () => {
    const world = new PhysicsWorld3D();
    staticBody(world, new BoxCollider3D({ size: [40, 1, 40], friction: 0.8 }), new Transform3D({ position: [0, -0.5, 0] }));
    // A rolling sphere: friction makes v = w r.
    const ball = rigid(world, new SphereCollider3D({ radius: 0.5, friction: 0.8 }), { position: [-10, 0.5, 0], velocity: [4, 0, 0] });
    // A capsule lying down rests on two contacts.
    const log = rigid(world, new CapsuleCollider3D({ radius: 0.3, height: 2 }), { position: [0, 0.6, 5], rotation: { x: 0, y: 0, z: Math.PI / 2 } });
    // A bouncy ball.
    const bouncy = rigid(world, new SphereCollider3D({ radius: 0.5, restitution: 0.8 }), { position: [8, 5.5, 0] });
    let peak = 0, landed = false;
    for (let tick = 0; tick < 600; tick++) {
        world.Step(H);
        if (bouncy.rigidbody.velocity[1] > 0) landed = true;
        if (landed) peak = Math.max(peak, bouncy.transform.position[1] - 0.5);
    }
    const v = ball.rigidbody.velocity[0], w = ball.rigidbody.angularVelocity[2];
    assert.ok(Math.abs(v + w * 0.5) < 0.02 && v > 2, `rolls without slipping: v ${v}, w r ${-w * 0.5}`);
    assert.ok(Math.abs(log.transform.position[1] - 0.3) < 0.01 && Math.abs(Math.abs(log.transform.rotation.z) - Math.PI / 2) < 0.01, `capsule lies at rest ${log.transform.position}`);
    assert.ok(Math.abs(peak - 0.64 * 5) < 0.25, `bounce height ${peak} (e^2 h = 3.2)`);

    // Head-on: equal boxes on ice, one moving, swap velocities (e = 0: they move on together).
    const ice = new PhysicsWorld3D({ gravity: [0, 0, 0] });
    const a = rigid(ice, new BoxCollider3D({ friction: 0 }), { position: [0, 0, 0], velocity: [2, 0, 0], useGravity: false });
    const b = rigid(ice, new BoxCollider3D({ friction: 0 }), { position: [2, 0, 0], useGravity: false });
    for (let tick = 0; tick < 120; tick++) ice.Step(H);
    const p = a.rigidbody.velocity[0] + b.rigidbody.velocity[0];
    assert.ok(Math.abs(p - 2) < 1e-9, `momentum kept ${p}`);
    assert.ok(Math.abs(a.rigidbody.velocity[0] - 1) < 1e-3 && Math.abs(b.rigidbody.velocity[0] - 1) < 1e-3, `inelastic: ${a.rigidbody.velocity[0]}, ${b.rigidbody.velocity[0]}`);
});

test("no tunnelling: boxes and spheres at 100-300 m/s stop at a heightfield, a mesh and a thin box", () => {
    for (const kind of ["heightfield", "mesh", "box"]) {
        for (const [shape, speed] of [["box", 100], ["box", 300], ["sphere", 200], ["capsule", 250]]) {
            const world = new PhysicsWorld3D();
            const terrain = rollingTerrain(65, 64);
            if (kind === "heightfield") staticBody(world, new HeightfieldCollider3D({ terrain }));
            else if (kind === "mesh") staticBody(world, new MeshCollider3D({ positions: [-30, 0, -30, 30, 0, -30, 30, 0, 30, -30, 0, 30], indices: [0, 2, 1, 0, 3, 2] }));
            else staticBody(world, new BoxCollider3D({ size: [60, 0.05, 60] }));
            const ground = (x, z) => (kind === "heightfield" ? terrain.HeightAt(x, z) : kind === "box" ? 0.025 : 0);
            const collider = shape === "box" ? new BoxCollider3D({ size: [0.5, 0.5, 0.5] }) : shape === "sphere" ? new SphereCollider3D({ radius: 0.25 }) : new CapsuleCollider3D({ radius: 0.2, height: 1 });
            const body = rigid(world, collider, { position: [0, 20, 0], velocity: [speed * 0.3, -speed, speed * 0.1], rotation: { x: 0.4, y: 0.1, z: 0.7 }, angularVelocity: [5, 3, 1] });
            let lowest = Infinity;
            for (let tick = 0; tick < 240; tick++) {
                world.Step(H);
                const c = body.rigidbody.worldCenterOfMass;
                // Over the ground only (a body that slides off the edge falls past it).
                if (Math.abs(c[0]) < 28 && Math.abs(c[2]) < 28) lowest = Math.min(lowest, c[1] - ground(c[0], c[2]));
            }
            assert.ok(lowest > 0, `${shape} at ${speed} m/s vs ${kind}: centre never under the surface (min ${lowest})`);
        }
    }
});

test("MeshCollider3D.Update: an unchanged transform keeps the built triangles; moving or turning it rebuilds them (any GetMatrix)", () => {
    const positions = [-5, 0, -5, 5, 0, -5, 5, 0, 5, -5, 0, 5], indices = [0, 2, 1, 0, 3, 2];
    const world = new PhysicsWorld3D();
    const transform = new Transform3D();
    const mesh = new MeshCollider3D({ positions, indices });
    world.AddBody({ object: { transform }, collider: mesh });
    const down = x => world.Raycast([x, 10, 0], [0, -1, 0], 50);
    assert.equal(down(0).point[1], 0);
    const built = mesh.builtFor, triangles = mesh.world.slice();
    for (let i = 0; i < 10; i++) down(i * 0.1);
    assert.equal(mesh.builtFor, built, "not rebuilt while the transform stays");
    assert.deepEqual(mesh.world, triangles);
    transform.SetPosition(0, 2, 0);
    assert.equal(down(0).point[1], 2, "moved up");
    assert.notEqual(mesh.builtFor, built);
    transform.SetRotation(0, 0, Math.PI / 4);
    const hit = down(1);
    assert.ok(Math.abs(hit.point[1] - (2 + 1)) < 1e-6 && Math.abs(hit.normal[0] + Math.SQRT1_2) < 1e-6, `turned 45 degrees: ${hit.point}, ${hit.normal}`);
    // A transform whose GetMatrix ignores the output argument (returns its own array).
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -3, 0, 1];
    const plain = new MeshCollider3D({ positions, indices });
    world.AddBody({ object: { transform: { position: [0, -3, 0], GetMatrix: () => matrix } }, collider: plain });
    plain.Update({ GetMatrix: () => matrix });
    assert.equal(plain.Raycast([0, 0, 0], [0, -1, 0]).point[1], -3);
    matrix[13] = -4;
    plain.Update({ GetMatrix: () => matrix });
    assert.equal(plain.Raycast([0, 0, 0], [0, -1, 0]).point[1], -4, "a change in the returned array rebuilds");
    // No transform: identity.
    const bare = new MeshCollider3D({ positions, indices });
    bare.Update(null);
    assert.equal(bare.Raycast([0, 1, 0], [0, -1, 0]).point[1], 0);
});

test("continuous collision sweeps the collider's inner sphere: a fast box with a low centre of mass slides on, never pinned in place", t => {
    // A car-like chassis (0.6 m tall, centre of mass 0.2 m low) sliding on frictionless ground at
    // 30 m/s: it moves more than half its inner radius per tick, so the sweep runs every tick. A
    // sphere of the inner radius about the centre of mass would poke 0.17 m out of the box's
    // bottom, touch the ground at distance 0 and put the body back where it was every tick (the
    // velocity kept: a non-zero speed reading on a body that does not move).
    for (const kind of ["box", "mesh", "heightfield"]) {
        const world = new PhysicsWorld3D();
        if (kind === "box") staticBody(world, new BoxCollider3D({ size: [400, 2, 400], friction: 0 }), new Transform3D({ position: [0, -1, 0] }));
        else if (kind === "mesh") staticBody(world, new MeshCollider3D({ positions: [-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], indices: [0, 2, 1, 0, 3, 2], friction: 0 }));
        else {
            const side = 65, terrain = new Terrain3D({ heights: { width: side, height: side, data: new Float32Array(side * side) }, size: [400, 400], heightScale: 1, chunkSize: 32 });
            staticBody(world, new HeightfieldCollider3D({ terrain, friction: 0 }));
        }
        const box = rigid(world, new BoxCollider3D({ size: [1.8, 0.6, 4.2], friction: 0 }), { position: [0, 0.3, -150], mass: 1200, centerOfMass: [0, -0.2, 0] });
        for (let tick = 0; tick < 60; tick++) world.Step(H);
        box.rigidbody.velocity = [0, 0, 30];
        const start = box.transform.position[2];
        let pinned = 0;
        for (let tick = 0; tick < 120; tick++) {
            const z = box.transform.position[2];
            world.Step(H);
            if (box.transform.position[2] - z < 0.5 * 30 * H) pinned++;
        }
        const travelled = box.transform.position[2] - start;
        t.diagnostic(`${kind}: ${travelled.toFixed(2)} m in 1 s at 30 m/s, ${pinned} ticks pinned, speed ${box.rigidbody.velocity[2].toFixed(2)} m/s`);
        assert.equal(pinned, 0, `${kind}: pinned ${pinned} ticks`);
        assert.ok(Math.abs(travelled - 30) < 0.5, `${kind}: travelled ${travelled} m`);
    }
});

test("SC2-05 acceptance: 600 ticks with the same input give the same hash (stack, ramp, rolling bodies, mixed pairs)", () => {
    function run() {
        const world = new PhysicsWorld3D();
        const terrain = slopeTerrain();
        staticBody(world, new HeightfieldCollider3D({ terrain, friction: 0.7 }));
        staticBody(world, rampMesh(), new Transform3D({ position: [0, 30, 30] }));
        const bodies = [];
        let seed = 9;
        const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
        for (let i = 0; i < 24; i++) {
            const x = -15 + (i % 6) * 5, z = -10 + Math.floor(i / 6) * 5;
            const collider = [() => new BoxCollider3D({ size: [0.5 + next(), 0.5 + next(), 0.5 + next()] }), () => new SphereCollider3D({ radius: 0.3 + next() * 0.4 }), () => new CapsuleCollider3D({ radius: 0.25, height: 1 + next() })][i % 3]();
            bodies.push(rigid(world, collider, { position: [x, terrain.HeightAt(x, z) + 2 + next() * 3, z], rotation: { x: next(), y: next(), z: next() }, damping: 0.99, angularDamping: 0.98 }));
        }
        for (let tick = 0; tick < 600; tick++) {
            bodies[tick % bodies.length].rigidbody.AddForceAtPosition([20, 0, 5], bodies[tick % bodies.length].transform.position);
            world.Step(H);
        }
        return stateHash(world);
    }
    const first = run(), second = run(), third = run();
    assert.equal(first, second);
    assert.equal(second, third);
    console.log(`  600 ticks, 24 bodies on terrain + mesh: hash ${first} (x3)`);
});

test("scenes: RigidBody { rotates } with Collider box / mesh; legacy translating bodies push rotating ones", () => {
    const world = new PhysicsWorld3D();
    const floor = Collider.Create({ shape: "box", size: [10, 1, 10] });
    staticBody(world, floor, new Transform3D({ position: [0, -0.5, 0] }));
    const crate = rigid(world, Collider.Create({ shape: "box", size: [1, 1, 1] }), { position: [0, 0.5, 0], mass: 1 });
    // A translating (v1) sphere rolls into the crate: the crate is pushed, the sphere keeps going.
    const transform = new Transform3D({ position: [-3, 0.5, 0] });
    const pusher = new Rigidbody3D({ velocity: [3, 0, 0], damping: 1 });
    world.AddBody({ object: { transform }, rigidbody: pusher, collider: new SphereCollider3D({ radius: 0.5 }) });
    for (let tick = 0; tick < 240; tick++) { pusher.velocity[0] = 3; world.Step(H); }
    assert.ok(crate.transform.position[0] > 1, `crate pushed to x ${crate.transform.position[0]}`);
    assert.ok(Math.abs(pusher.velocity[0] - 3) < 1e-9, "the v1 body is not slowed by v2 bodies");
});

test("scene: a crate (RigidBody rotates) tumbles onto a MeshInstance3D ramp with Collider mesh and rests", () => {
    const host = new Level3D();
    host.physics = new PhysicsWorld3D();
    host.context = { assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    const { physics } = host.BuildFromScene({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "ramp", name: "Ramp", settings: {}, nodes: [
        // A 20 x 1 x 6 box mesh tilted 20 degrees (pi / 9 rad) about z: its triangles are the collider.
        { id: "ramp", name: "Ramp", type: "MeshInstance3D", transform: { position: [0, 0, 0], rotation: [0, 0, Math.PI / 9], scale: [20, 1, 6] }, components: {
            Mesh: { type: "box" }, Collider: { shape: "mesh", friction: 0.9 } } },
        { id: "crate", name: "Crate", type: "Node3D", transform: { position: [2, 4, 0], rotation: [0.2, 0.5, 0] }, components: {
            Collider: { shape: "box", size: [1, 1, 1], friction: 0.9 }, RigidBody: { rotates: true, damping: 1 } } },
    ] });
    const ramp = physics.Find("ramp"), crate = physics.Find("crate");
    assert.ok(ramp.collider instanceof MeshCollider3D && ramp.collider.triangleCount === 12, "the box mesh's 12 triangles");
    assert.ok(crate.rigidbody instanceof RigidBody && crate.rigidbody.rotates);
    for (let tick = 0; tick < 1200; tick++) host.physics.Step(H);
    const t = crate.object.transform;
    const hit = host.physics.Raycast([t.position[0], 10, t.position[2]], [0, -1, 0], Infinity, { filter: body => body === ramp });
    assert.ok(hit, "over the ramp");
    assert.ok(Math.hypot(...crate.rigidbody.velocity) < 0.01 && crate.rigidbody.grounded, `rests on the ramp: v ${crate.rigidbody.velocity}`);
    // Resting on a face: its lowest point is on the ramp's top surface (20 deg tilt, n = (-sin, cos, 0)).
    const n = [-Math.sin(Math.PI / 9), Math.cos(Math.PI / 9), 0];
    const above = (t.position[0] - hit.point[0]) * n[0] + (t.position[1] - hit.point[1]) * n[1];
    assert.ok(Math.abs(above - 0.5) < 0.02, `centre 0.5 m above the surface: ${above}`);
    // Translating spheres and ShapeCast see the mesh too.
    const ball = { transform: new Transform3D({ position: [-3, 5, 0] }) };
    const rb = new Rigidbody3D({ damping: 1 });
    host.physics.AddBody({ object: ball, rigidbody: rb, collider: new SphereCollider3D({ radius: 0.5 }) });
    for (let tick = 0; tick < 240; tick++) host.physics.Step(H);
    assert.ok(rb.grounded && rb.groundBody === ramp, "a v1 sphere lands on the mesh");
    const cast = host.physics.ShapeCast({ radius: 0.25 }, [5, 10, 2], [0, -1, 0], Infinity, { filter: body => body === ramp });
    assert.ok(cast && Math.abs(cast.normal[1] - n[1]) < 1e-6, `swept onto the ramp face ${cast?.normal}`);
});

test("SC2-03 road: Collider { shape: \"mesh\" } on a Path3D RoadMesh node; a crate rests on the road and rays hit it", () => {
    const host = new Level3D();
    host.physics = new PhysicsWorld3D();
    host.context = { assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    const { physics } = host.BuildFromScene({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "road", name: "Road", settings: {}, nodes: [
        { id: "road", type: "Path3D", transform: { position: [0, 1, 0] }, components: {
            Path: { frame: "up", width: 8, points: [[-25, 0, -20], [0, 1, 0], [25, 0, 20]] },
            RoadMesh: { profile: { lanes: 2, shoulder: 0.5 }, chunkLength: 20 },
            Collider: { shape: "mesh", friction: 0.9 } } },
        { id: "crate", type: "Node3D", transform: { position: [0, 4, 0] }, components: {
            Collider: { shape: "box", size: [1, 1, 1], friction: 0.9 }, RigidBody: { rotates: true, damping: 1 } } },
    ] });
    const road = physics.Find("road"), crate = physics.Find("crate");
    assert.ok(road.collider instanceof MeshCollider3D && road.collider.triangleCount > 100, `${road.collider?.triangleCount} triangles`);
    // Vertical rays hit the road's triangles where its own collider data says (node space + transform).
    const data = road.object.transform;
    for (const x of [-20, -7.3, 0.4, 12.9, 21]) {
        const hit = host.physics.Raycast([x, 50, x * 0.8], [0, -1, 0], Infinity, { filter: body => body === road });
        assert.ok(hit && hit.normal[1] > 0.9, `ray at x ${x} hits the road from above`);
        assert.ok(Math.abs(hit.point[1] - data.position[1] - roadTop(road.collider, x - data.position[0], x * 0.8 - data.position[2])) < 1e-3);
    }
    for (let tick = 0; tick < 600; tick++) host.physics.Step(H);
    assert.ok(crate.rigidbody.grounded && crate.rigidbody.groundBody === road && Math.hypot(...crate.rigidbody.velocity) < 0.01, "rests on the road");
});

test("SC2-04: a box rests on a terrain flattened by a path (contacts read the modifier stack's effectiveHeights)", () => {
    const host = new Level3D();
    host.physics = new PhysicsWorld3D();
    host.context = { assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    // A flat terrain at y = 0, dug 2 m down along a path: the base samples stay at 0.
    const { physics } = host.BuildFromScene({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "dug", name: "Dug", settings: {}, nodes: [
        { id: "path", type: "Path3D", components: { Path: { frame: "up", width: 8, points: [[-25, -2, 0], [0, -2, 0], [25, -2, 0]] } } },
        { id: "ground", type: "Terrain3D", components: { Terrain: { size: [64, 64], resolution: 65, chunkSize: 16, heightScale: 10,
            modifiers: [{ type: "flattenPath", path: "path", falloff: 3, offset: 0 }] }, Collider: { shape: "heightfield", friction: 0.9 } } },
        { id: "crate", type: "Node3D", transform: { position: [0.3, 0, 0.2] }, components: {
            Collider: { shape: "box", size: [2.5, 1, 2.5], friction: 0.9 }, RigidBody: { rotates: true, damping: 1 } } },
    ] });
    const terrain = physics.Find("ground").object, crate = physics.Find("crate");
    assert.ok(terrain.effectiveHeights !== terrain.heights, "the modifier changed the surface");
    const floor = terrain.HeightAt(0.3, 0.2);
    assert.ok(floor < -1.9, `dug floor at ${floor}`);
    for (let tick = 0; tick < 480; tick++) host.physics.Step(H);
    const y = crate.object.transform.position[1];
    assert.ok(Math.abs(y - (floor + 0.5)) < 0.01 && Math.hypot(...crate.rigidbody.velocity) < 0.01, `rests on the dug floor: y ${y}, floor ${floor}`);
});

/** Highest local triangle of a mesh collider's soup over local x, z (brute force). */
function roadTop(mesh, x, z) {
    let top = -Infinity;
    const p = mesh.positions, idx = mesh.indices;
    for (let t = 0; t < idx.length; t += 3) {
        const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map(i => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
        const det = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
        if (Math.abs(det) < 1e-12) continue;
        const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / det, v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / det;
        if (u >= 0 && v >= 0 && u + v <= 1) top = Math.max(top, a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]));
    }
    return top;
}

test("cost per tick: 50 and 200 rotating bodies on a 257 x 257 terrain", () => {
    const results = [];
    for (const count of [50, 200]) {
        const world = new PhysicsWorld3D();
        const terrain = rollingTerrain(257, 256);
        staticBody(world, new HeightfieldCollider3D({ terrain }));
        let seed = 3;
        const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
        for (let i = 0; i < count; i++) {
            const x = (next() - 0.5) * 200, z = (next() - 0.5) * 200;
            const collider = i % 2 ? new BoxCollider3D({ size: [1, 1, 1] }) : i % 4 ? new SphereCollider3D({ radius: 0.5 }) : new CapsuleCollider3D({ radius: 0.4, height: 1.6 });
            rigid(world, collider, { position: [x, terrain.HeightAt(x, z) + 1 + next() * 2, z], rotation: { x: next(), y: next(), z: next() }, damping: 0.99, angularDamping: 0.98 });
        }
        for (let tick = 0; tick < 120; tick++) world.Step(H); // land
        const ticks = 240, start = performance.now();
        for (let tick = 0; tick < ticks; tick++) world.Step(H);
        const ms = (performance.now() - start) / ticks;
        results.push(`${count} bodies ${ms.toFixed(3)} ms/tick`);
        // Generous bounds (shared CI machines); the measured numbers are printed.
        assert.ok(ms < (count === 50 ? 10 : 40), `${count} bodies: ${ms} ms per tick`);
    }
    console.log(`  cost per 1/120 s tick on 257x257 terrain: ${results.join(", ")}`);
});
