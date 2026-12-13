// SC1-08: the heightfield collider (Collider { shape: "heightfield" }) in PhysicsWorld3D, driven by
// Terrain3D: sphere and upright capsule contacts with friction, no tunnelling, world Raycast and
// ShapeCast (sphere sweep).
import test from "node:test";
import assert from "node:assert/strict";
import {
    Terrain3D, Transform3D, PhysicsWorld3D, Rigidbody3D, SphereCollider3D, BoxCollider3D, CapsuleCollider3D, HeightfieldCollider3D,
} from "../src/3d/index.js";

const SLOPE = Math.PI / 6; // 30 degrees
const TAN = Math.tan(SLOPE), COS = Math.cos(SLOPE);
const DT = 1 / 60;

/** A 40 x 40 terrain rising along +x at 30 degrees: y = tan30 (x + 20) in terrain space. */
function slope({ transform = new Transform3D(), side = 65 } = {}) {
    const data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = i / (side - 1);
    return new Terrain3D({ heights: { width: side, height: side, data }, size: [40, 40], heightScale: 40 * TAN, chunkSize: 32, transform });
}

/** Perpendicular distance from a point to the (untransformed) slope plane. */
const planeDistance = p => (p[1] - TAN * (p[0] + 20)) * COS;

function hash01(i, j) {
    let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h ^= h >>> 12;
    return (h >>> 0) / 4294967295;
}

/** A rough 33 x 33 hash-noise terrain (steep cells: the hard case for contacts and rays). */
function bumpy() {
    const side = 33, data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = hash01(i, j);
    return new Terrain3D({ heights: { width: side, height: side, data }, size: [32, 32], heightScale: 3, chunkSize: 16 });
}

/** A seeded 0..1 sequence. */
function random(seed) {
    let state = seed >>> 0;
    return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}

function worldWith(terrain, options = {}) {
    const world = new PhysicsWorld3D();
    const field = world.AddBody({ object: terrain, collider: new HeightfieldCollider3D({ terrain, ...options }) });
    return { world, field };
}

function drop(world, collider, position, velocity = [0, 0, 0]) {
    const transform = new Transform3D({ position });
    const rigidbody = new Rigidbody3D({ velocity, damping: 1 });
    const body = world.AddBody({ object: { transform }, rigidbody, collider });
    return { transform, rigidbody, body };
}

test("SC1-08 acceptance: a sphere dropped on a 30 degree slope rests within 1e-3 of the surface for 600 steps", () => {
    const terrain = slope();
    const { world, field } = worldWith(terrain);
    const radius = 0.5;
    const { transform, rigidbody } = drop(world, new SphereCollider3D({ radius }), [0, terrain.HeightAt(0, 0) + 5, 0]);
    let contactStep = -1, worst = 0, lowest = Infinity, restPosition = null, maxDrift = 0;
    for (let step = 0; step < 600; step++) {
        world.Step(DT);
        const gap = planeDistance(transform.position) - radius;
        lowest = Math.min(lowest, gap);
        if (rigidbody.grounded && contactStep < 0) contactStep = step;
        if (contactStep >= 0) {
            worst = Math.max(worst, Math.abs(gap));
            assert.ok(rigidbody.groundBody === field, `grounded on the terrain at step ${step}`);
        }
        if (step === 300) restPosition = [...transform.position];
        if (step > 300) maxDrift = Math.max(maxDrift, Math.hypot(...transform.position.map((value, k) => value - restPosition[k])));
    }
    assert.ok(contactStep > 0 && contactStep < 120, `lands (step ${contactStep})`);
    assert.ok(worst <= 1e-3, `|distance - r| after landing ${worst}`);
    assert.ok(lowest > -1e-3, `never below the surface (min gap ${lowest})`);
    assert.ok(maxDrift < 1e-6, `rests: drift over the last 300 steps ${maxDrift}`);
    assert.ok(Math.hypot(...rigidbody.velocity) < 1e-9, "no velocity at rest");
    console.log(`  sphere on 30deg: lands at step ${contactStep}, max |d - r| ${worst.toExponential(2)}, drift ${maxDrift.toExponential(2)}`);
});

test("frictionless sphere slides down the 30 degree slope in contact (g sin30 along it)", () => {
    const terrain = slope();
    const { world } = worldWith(terrain, { friction: 0 });
    const radius = 0.5;
    const { transform, rigidbody } = drop(world, new SphereCollider3D({ radius, friction: 0 }), [10, terrain.HeightAt(10, 0) + radius / COS, 0]);
    let worst = 0;
    for (let step = 0; step < 60; step++) {
        world.Step(DT);
        worst = Math.max(worst, Math.abs(planeDistance(transform.position) - radius));
    }
    const speed = Math.hypot(...rigidbody.velocity);
    assert.ok(worst <= 1e-3, `in contact while sliding: ${worst}`);
    assert.ok(Math.abs(speed - 9.81 * Math.sin(SLOPE)) < 0.1, `speed after 1 s ${speed}`);
    assert.ok(transform.position[0] < 10 - 2, "slid downhill (-x)");
});

test("capsule (upright) rests on the 30 degree slope on its bottom cap within 1e-3", () => {
    const terrain = slope();
    const { world } = worldWith(terrain);
    const collider = new CapsuleCollider3D({ radius: 0.4, height: 1.8 });
    const { transform, rigidbody } = drop(world, collider, [-5, terrain.HeightAt(-5, 3) + 4, 3]);
    let worst = 0, landed = false, rest = null, drift = 0;
    for (let step = 0; step < 600; step++) {
        world.Step(DT);
        const [bottom] = collider.GetSegment(transform);
        const gap = planeDistance(bottom) - collider.radius;
        if (rigidbody.grounded) landed = true;
        if (landed) worst = Math.max(worst, Math.abs(gap));
        if (step === 300) rest = [...transform.position];
        if (step > 300) drift = Math.max(drift, Math.hypot(...transform.position.map((value, k) => value - rest[k])));
    }
    assert.ok(landed && worst <= 1e-3, `bottom cap |d - r| ${worst}`);
    assert.ok(drift < 1e-6, `rests: ${drift}`);
    console.log(`  capsule on 30deg: max |d - r| ${worst.toExponential(2)}, drift ${drift.toExponential(2)}`);
});

test("capsule against a wall: its side, not only the bottom cap, collides", () => {
    // A 1 m terrain step: a capsule moving +x into the rise is stopped by its side.
    const side = 41, data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = i >= 21 ? 1 : 0;
    const terrain = new Terrain3D({ heights: { width: side, height: side, data }, size: [40, 40], heightScale: 6 });
    const { world } = worldWith(terrain, { friction: 0 });
    const collider = new CapsuleCollider3D({ radius: 0.4, height: 2, friction: 0 });
    const { transform } = drop(world, collider, [-3, 1.0, 0], [6, 0, 0]);
    for (let step = 0; step < 120; step++) world.Step(DT);
    // The rise spans x = 0..1 (cell 20..21): the capsule stays left of it.
    assert.ok(transform.position[0] < 1, `stopped by the rise at x = ${transform.position[0]}`);
    for (const core of [collider.GetSegment(transform)[0], collider.GetCenter(transform)]) {
        assert.ok(core[1] >= terrain.HeightAt(core[0], core[2]) - 1e-9, "no core point under the surface");
    }
});

test("no tunnelling: fast drops and random throws never put a centre under the surface", () => {
    const terrain = slope();
    const { world } = worldWith(terrain);
    const fast = drop(world, new SphereCollider3D({ radius: 0.25 }), [0, 40, 0], [0, -400, 0]);
    for (let step = 0; step < 600; step++) {
        world.Step(0.05);
        assert.ok(planeDistance(fast.transform.position) > 0.25 - 1e-3, `step ${step}: ${planeDistance(fast.transform.position)}`);
    }

    const rough = bumpy();
    const { world: roughWorld } = worldWith(rough);
    const next = random(7);
    const bodies = Array.from({ length: 40 }, (_, index) => {
        const x = (next() - 0.5) * 24, z = (next() - 0.5) * 24;
        const collider = index % 2 ? new SphereCollider3D({ radius: 0.2 + next() * 0.4 }) : new CapsuleCollider3D({ radius: 0.3, height: 1.4 });
        return { collider, ...drop(roughWorld, collider, [x, 6 + next() * 4, z], [(next() - 0.5) * 30, -next() * 80, (next() - 0.5) * 30]) };
    });
    let worst = Infinity;
    for (let step = 0; step < 600; step++) {
        roughWorld.Step(DT);
        for (const { collider, transform } of bodies) {
            const core = collider instanceof CapsuleCollider3D ? collider.GetSegment(transform)[0] : collider.GetCenter(transform);
            if (!rough.Contains(core[0], core[2])) continue;
            worst = Math.min(worst, core[1] - rough.HeightAt(core[0], core[2]));
        }
    }
    assert.ok(worst >= -1e-9, `lowest core point minus surface height ${worst}`);
    console.log(`  rough terrain, 40 bodies x 600 steps: min (core y - HeightAt) ${worst.toFixed(4)}`);
});

test("the heightfield follows the terrain transform (yaw + move) and SetHeights", () => {
    const transform = new Transform3D({ position: [100, -3, 50], rotation: { x: 0, y: Math.PI / 2, z: 0 } });
    const terrain = slope({ transform });
    const { world } = worldWith(terrain);
    const radius = 0.5;
    const ball = drop(world, new SphereCollider3D({ radius }), [102, terrain.HeightAt(102, 51) + 3, 51]);
    for (let step = 0; step < 300; step++) world.Step(DT);
    const p = ball.transform.position;
    const n = terrain.NormalAt(p[0], p[2]);
    const foot = [p[0] - n[0] * radius, p[1] - n[1] * radius, p[2] - n[2] * radius];
    assert.ok(Math.abs(foot[1] - terrain.HeightAt(foot[0], foot[2])) < 1e-3, "rests on the moved, turned slope");

    // Sculpt a 2 m plateau under the ball: it collides with the new surface.
    terrain.SetHeights(new Float32Array(terrain.heights.length).fill(0.9));
    const top = 0.9 * terrain.heightScale - 3;
    ball.transform.position[1] = top + 2;
    ball.rigidbody.velocity = [0, 0, 0];
    for (let step = 0; step < 120; step++) world.Step(DT);
    assert.ok(Math.abs(ball.transform.position[1] - (top + radius)) < 1e-6, `on the sculpted plateau: ${ball.transform.position[1]}`);
});

test("world Raycast on a heightfield matches Terrain3D.HeightAt (500 rays) and Terrain3D.Raycast", () => {
    const terrain = bumpy();
    const { world, field } = worldWith(terrain);
    const next = random(11);
    let worst = 0, hits = 0;
    for (let ray = 0; ray < 500; ray++) {
        const origin = [(next() - 0.5) * 30, 5 + next() * 10, (next() - 0.5) * 30];
        const direction = [(next() - 0.5), -0.2 - next(), (next() - 0.5)];
        const hit = world.Raycast(origin, direction);
        const reference = terrain.Raycast(origin, direction);
        assert.equal(!!hit, !!reference, `ray ${ray}`);
        if (!hit) continue;
        hits++;
        assert.ok(hit.body === field, "the heightfield body");
        assert.ok(Math.abs(hit.distance - reference.distance) < 1e-12);
        worst = Math.max(worst, Math.abs(hit.point[1] - terrain.HeightAt(hit.point[0], hit.point[2])));
        const length = Math.hypot(...direction);
        const along = hit.point.map((value, k) => origin[k] + direction[k] / length * hit.distance - value);
        assert.ok(Math.hypot(...along) < 1e-9, "point is on the ray at `distance`");
    }
    assert.ok(hits > 400, `${hits} hits`);
    assert.ok(worst < 1e-6, `|hit.y - HeightAt| ${worst}`);
    assert.ok(world.Raycast([0, 20, 0], [0, -1, 0], 10) === null, "maxDistance stops short of the surface");
    assert.ok(world.Raycast([0, -10, 0], [0, 1, 0]) === null, "from below the surface: no hit");
    console.log(`  raycast: ${hits}/500 hits, max |y - HeightAt| ${worst.toExponential(2)}`);
});

test("world Raycast: nearest of spheres, boxes and capsules (exact), filter and triggers", () => {
    const world = new PhysicsWorld3D();
    const at = position => ({ transform: new Transform3D({ position }) });
    const sphere = world.AddBody({ object: at([0, 0, 10]), collider: new SphereCollider3D({ radius: 1 }) });
    const box = world.AddBody({ object: at([0, 0, 20]), collider: new BoxCollider3D({ size: [2, 2, 2] }) });
    const capsule = world.AddBody({ object: at([0, 0, 30]), collider: new CapsuleCollider3D({ radius: 0.5, height: 3 }) });
    world.AddBody({ object: at([0, 0, 5]), collider: new BoxCollider3D({ size: [4, 4, 1], isTrigger: true }) });

    let hit = world.Raycast([0, 0, 0], [0, 0, 2]);
    assert.ok(hit.body === sphere);
    assert.ok(Math.abs(hit.distance - 9) < 1e-12 && Math.abs(hit.normal[2] + 1) < 1e-12);
    hit = world.Raycast([0, 0, 0], [0, 0, 1], Infinity, { includeTriggers: true });
    assert.ok(Math.abs(hit.distance - 4.5) < 1e-12, "the trigger only with includeTriggers");
    hit = world.Raycast([0, 0, 0], [0, 0, 1], Infinity, { filter: body => body !== sphere });
    assert.ok(hit.body === box);
    assert.ok(Math.abs(hit.distance - 19) < 1e-12 && hit.normal[2] === -1);
    hit = world.Raycast([0, 0, 0], [0, 0, 1], Infinity, { filter: body => body === capsule });
    assert.ok(Math.abs(hit.distance - 29.5) < 1e-12, "capsule side");
    hit = world.Raycast([0, 10, 30], [0, -1, 0]);
    assert.ok(hit.body === capsule);
    assert.ok(Math.abs(hit.distance - 8.5) < 1e-12 && Math.abs(hit.normal[1] - 1) < 1e-12, "capsule top cap: centre + 1 + 0.5");
    // A slanted ray on the cylinder: x^2 = r^2 at the hit.
    hit = world.Raycast([-3, 0.3, 30], [1, 0.1, 0], Infinity, { filter: body => body === capsule });
    assert.ok(Math.abs(Math.hypot(hit.point[0], hit.point[2] - 30) - 0.5) < 1e-12);
    assert.ok(world.Raycast([0, 0, 10], [0, 0, 1], Infinity, { filter: body => body === sphere }) === null, "origin inside: no hit");
    assert.ok(world.Raycast([0, 0, 0], [0, 0, 1], 8.9) === null, "maxDistance");
});

test("ShapeCast: a sphere swept down onto the slope, a box and a sphere stops where it first touches", () => {
    const terrain = slope();
    const { world, field } = worldWith(terrain);
    const radius = 0.5, y0 = terrain.HeightAt(0, 0) + 10;
    let hit = world.ShapeCast({ radius }, [0, y0, 0], [0, -1, 0]);
    // Contact when the perpendicular distance to the plane is r: y = h + r / cos30.
    const expected = y0 - (terrain.HeightAt(0, 0) + radius / COS);
    assert.ok(hit.body === field, "the heightfield body");
    assert.ok(Math.abs(hit.distance - expected) < 1e-4, `distance ${hit.distance} vs ${expected}`);
    assert.ok(Math.abs(hit.normal[0] + Math.sin(SLOPE)) < 1e-6 && Math.abs(hit.normal[1] - COS) < 1e-6, "slope normal");
    assert.ok(Math.abs(planeDistance(hit.point)) < 1e-6, "point on the surface");
    assert.ok(world.ShapeCast({ radius }, [0, y0, 0], [0, -1, 0], expected - 0.01) === null, "maxDistance");

    const at = position => ({ transform: new Transform3D({ position }) });
    const box = world.AddBody({ object: at([0, 100, 10]), collider: new BoxCollider3D({ size: [2, 2, 2] }) });
    const ball = world.AddBody({ object: at([0, 100, 20]), collider: new SphereCollider3D({ radius: 1 }) });
    hit = world.ShapeCast(new SphereCollider3D({ radius: 0.5 }), [0, 100, 0], [0, 0, 1]);
    assert.ok(hit.body === box);
    assert.ok(Math.abs(hit.distance - 8.5) < 1e-4 && hit.normal[2] === -1);
    hit = world.ShapeCast({ radius: 0.5 }, [0, 100.5, 0], [0, 0, 1], Infinity, { filter: body => body === ball });
    // Centres 1.5 apart at contact, 0.5 off-axis: z = 20 - sqrt(1.5^2 - 0.5^2).
    assert.ok(Math.abs(hit.distance - (20 - Math.sqrt(2))) < 1e-4, `sphere-sphere ${hit.distance}`);
    assert.equal(world.ShapeCast({ radius: 0.5 }, [0, 100, 10], [0, 0, 1]).distance, 0, "overlapping at the start: distance 0");
    assert.throws(() => world.ShapeCast(new CapsuleCollider3D(), [0, 0, 0], [0, 1, 0]), /only a sphere/);
});
