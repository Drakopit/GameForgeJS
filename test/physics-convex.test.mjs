// SC2-05 (physics v2), part 3: the convex-hull collider (`ConvexCollider3D`, `Collider { shape:
// "convex" }`): hull construction, mass properties (volume, centroid, inertia tensor), contacts of
// a rotating hull against a heightfield, a triangle mesh, boxes and other hulls, and queries.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Level3D, Terrain3D, Transform3D, PhysicsWorld3D, Rigidbody3D, BoxCollider3D, SphereCollider3D, ConvexCollider3D,
    HeightfieldCollider3D, MeshCollider3D, Collider,
} from "../src/3d/index.js";
import { stateHash } from "./support/PhysicsHash.mjs";

const H = 1 / 120;
const SLOPE = Math.PI / 6, TAN = Math.tan(SLOPE), COS = Math.cos(SLOPE), SIN = Math.sin(SLOPE);

/** Corners of a w x h x d box, plus interior and face points the hull must drop. */
function boxPoints(w, h, d, center = [0, 0, 0]) {
    const points = [];
    for (let i = 0; i < 8; i++) points.push([(i & 1 ? 0.5 : -0.5) * w + center[0], (i & 2 ? 0.5 : -0.5) * h + center[1], (i & 4 ? 0.5 : -0.5) * d + center[2]]);
    points.push([center[0], center[1], center[2]], [center[0] + 0.1 * w, center[1] + 0.5 * h, center[2]], [center[0], center[1], center[2] + 0.5 * d]);
    return points;
}

/** A low "car body" hull: a wedge-nosed box. */
function carPoints() {
    return [[-0.9, 0, -2], [0.9, 0, -2], [-0.9, 0, 2], [0.9, 0, 2], [-0.9, 0.6, -2], [0.9, 0.6, -2], [-0.9, 0.4, 2.1], [0.9, 0.4, 2.1],
        [-0.7, 1.1, -0.8], [0.7, 1.1, -0.8], [-0.7, 1.1, 0.6], [0.7, 1.1, 0.6]];
}

function slopeTerrain(side = 65) {
    const data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = i / (side - 1);
    return new Terrain3D({ heights: { width: side, height: side, data }, size: [40, 40], heightScale: 40 * TAN, chunkSize: 32 });
}

function rigid(world, collider, { position, rotation = { x: 0, y: 0, z: 0 }, ...options } = {}) {
    const transform = new Transform3D({ position, rotation });
    const rigidbody = new Rigidbody3D({ rotates: true, damping: 1, angularDamping: 1, ...options });
    return { transform, rigidbody, body: world.AddBody({ object: { transform }, rigidbody, collider }) };
}

test("hull: a box's points give 8 vertices, 6 quad faces, 12 edges; volume, centroid and inertia are the box's", () => {
    const hull = new ConvexCollider3D({ points: boxPoints(1, 2, 3, [0.5, 0, 0]) });
    assert.equal(hull.vertices.length, 8);
    assert.equal(hull.faces.length, 6);
    assert.ok(hull.faces.every(face => face.loop.length === 4), "coplanar triangles merged into quads");
    assert.equal(hull.edges.length, 12);
    assert.ok(Math.abs(hull.volume - 6) < 1e-12, `volume ${hull.volume}`);
    hull.centroid.forEach((value, k) => assert.ok(Math.abs(value - [0.5, 0, 0][k]) < 1e-12, `centroid ${hull.centroid}`));
    const expected = new BoxCollider3D({ size: [1, 2, 3] }).UnitInertia();
    const I = hull.UnitInertia();
    [0, 4, 8].forEach((k, axis) => assert.ok(Math.abs(I[k] - expected[axis]) < 1e-12, `I ${I}`));
    [1, 2, 3, 5, 6, 7].forEach(k => assert.ok(Math.abs(I[k]) < 1e-12, "no products of inertia"));
    assert.ok(Math.abs(hull.InnerRadius() - 0.5) < 1e-12);
    // Loops are counter-clockwise from outside: (b - a) x (c - a) along the normal.
    for (const { normal, loop } of hull.faces) {
        const [a, b, c] = loop.map(i => hull.vertices[i]);
        const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
        assert.ok(n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2] > 0);
    }
});

test("hull: random point clouds give closed convex hulls (Euler V - E + F = 2) containing every point", () => {
    let seed = 5;
    const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    // Up to 248 points (MAX_POINTS 256: the hull is exact).
    for (let round = 0; round < 13; round++) {
        const points = Array.from({ length: 8 + round * 20 }, () => [next() * 2 - 1, next() * 2 - 1, next() * 2 - 1]);
        const hull = ConvexCollider3D.Hull(points);
        assert.equal(hull.vertices.length - hull.edges.length + hull.faces.length, 2, `round ${round}`);
        for (const p of points) for (const { normal, loop } of hull.faces) {
            const v = hull.vertices[loop[0]];
            assert.ok((p[0] - v[0]) * normal[0] + (p[1] - v[1]) * normal[1] + (p[2] - v[2]) * normal[2] < 1e-6, "inside every face plane (hull tolerance 1e-7 x size)");
        }
    }
    // Many points (a sphere of 2000): reduced to the extremes, still a valid hull.
    const sphere = Array.from({ length: 2000 }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / 2000, r = Math.sqrt(1 - y * y), a = i * 2.39996; return [Math.cos(a) * r, y, Math.sin(a) * r]; });
    const big = new ConvexCollider3D({ points: sphere });
    assert.ok(big.vertices.length <= 128 && Math.abs(big.volume - 4 / 3 * Math.PI) < 0.25, `${big.vertices.length} vertices, volume ${big.volume}`);
    assert.throws(() => new ConvexCollider3D({ points: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]] }), /coplanar/);
    assert.throws(() => new ConvexCollider3D({ points: [[0, 0, 0], [1, 0, 0]] }), /4 distinct/);
});

test("a rotating hull's centre of mass is its volume centroid; it spins keeping angular momentum", () => {
    const world = new PhysicsWorld3D({ gravity: [0, 0, 0] });
    const hull = new ConvexCollider3D({ points: carPoints() });
    const car = rigid(world, hull, { position: [0, 0, 0], angularVelocity: [0.3, 2, 0.5], mass: 1200, useGravity: false });
    world.Step(H);
    const com0 = [...car.rigidbody.worldCenterOfMass];
    const L = () => {
        const s = car.rigidbody.inverseInertiaWorld, inv = (m => {
            const c00 = m[4] * m[8] - m[5] * m[7], c01 = m[5] * m[6] - m[3] * m[8], c02 = m[3] * m[7] - m[4] * m[6], det = m[0] * c00 + m[1] * c01 + m[2] * c02;
            return [c00 / det, (m[2] * m[7] - m[1] * m[8]) / det, (m[1] * m[5] - m[2] * m[4]) / det, c01 / det, (m[0] * m[8] - m[2] * m[6]) / det, (m[2] * m[3] - m[0] * m[5]) / det, c02 / det, (m[1] * m[6] - m[0] * m[7]) / det, (m[0] * m[4] - m[1] * m[3]) / det];
        })(s), w = car.rigidbody.angularVelocity;
        return [0, 1, 2].map(r => inv[r * 3] * w[0] + inv[r * 3 + 1] * w[1] + inv[r * 3 + 2] * w[2]);
    };
    const L0 = L();
    for (let tick = 0; tick < 1200; tick++) world.Step(H);
    const L1 = L(), error = Math.hypot(...L1.map((value, k) => value - L0[k])) / Math.hypot(...L0);
    assert.ok(error < 1e-9, `|dL| / |L| ${error}`);
    assert.ok(Math.hypot(...car.rigidbody.worldCenterOfMass.map((value, k) => value - com0[k])) < 1e-9, "spins about its centroid");
    com0.forEach((value, k) => assert.ok(Math.abs(value - hull.centroid[k]) < 1e-12));
});

test("a hull rests on a 30 degree ramp (mu 0.8: heightfield, mesh) and slides at mu 0.3", () => {
    for (const [kind, friction] of [["heightfield", 0.8], ["mesh", 0.8], ["heightfield", 0.3]]) {
        const world = new PhysicsWorld3D();
        const terrain = slopeTerrain();
        if (kind === "heightfield") world.AddBody({ object: terrain, collider: new HeightfieldCollider3D({ terrain, friction }) });
        else {
            const ramp = new MeshCollider3D({ positions: [-20, -20 * TAN, -10, 20, 20 * TAN, -10, 20, 20 * TAN, 10, -20, -20 * TAN, 10], indices: [0, 2, 1, 0, 3, 2], friction });
            world.AddBody({ object: { transform: new Transform3D() }, collider: ramp });
        }
        const surface = kind === "heightfield" ? terrain.HeightAt(0, 0) : 0;
        // A hexagonal prism (axis z, stretched 2x along x so it is well inside its tipping angle), lying on a flat side.
        const points = [];
        for (let k = 0; k < 6; k++) for (const z of [-0.6, 0.6]) points.push([Math.cos(k * Math.PI / 3), 0.5 * Math.sin(k * Math.PI / 3), z]);
        const hull = new ConvexCollider3D({ points, friction });
        const bottom = -hull.vertices.reduce((low, v) => Math.min(low, v[1]), Infinity);
        const body = rigid(world, hull, { position: [-0.01 * SIN, surface + (bottom + 0.01) / COS, 0], rotation: { x: 0, y: 0, z: SLOPE } });
        let rest = null, drift = 0;
        for (let tick = 0; tick < (friction === 0.8 ? 960 : 480); tick++) {
            world.Step(H);
            if (tick === 240) rest = [...body.transform.position];
            if (tick > 240) drift = Math.max(drift, Math.hypot(...body.transform.position.map((value, k) => value - rest[k])));
        }
        if (friction === 0.8) {
            assert.ok(drift < 2e-3 && Math.hypot(...body.rigidbody.velocity) < 0.01, `${kind}: rests (drift ${drift})`);
            console.log(`  hexagonal hull on 30deg ramp (mu 0.8, ${kind}): drift over 6 s ${drift.toExponential(2)} m`);
        } else {
            // 4 s of sliding at g (sin - mu cos), on its face (it leaves the 40 m slope after ~5 s).
            const expected = 9.81 * (SIN - 0.3 * COS) * 4;
            const speed = Math.hypot(...body.rigidbody.velocity);
            assert.ok(Math.abs(speed - expected) / expected < 0.03, `slides: ${speed} m/s after 4 s (theory ${expected})`);
            assert.ok(Math.abs(body.transform.rotation.z - SLOPE) < 0.02, "slides on its face, no rolling");
        }
    }
});

test("hulls stack on each other and on a box; a hull dropped on a heightfield rests; deterministic", () => {
    function run() {
        const world = new PhysicsWorld3D();
        world.AddBody({ object: { transform: new Transform3D({ position: [0, -0.5, 0] }) }, collider: new BoxCollider3D({ size: [20, 1, 20] }) });
        const stack = [];
        for (let i = 0; i < 4; i++) stack.push(rigid(world, new ConvexCollider3D({ points: boxPoints(1.2, 0.8, 1.2) }), { position: [0, 0.4 + i * 0.8, 0] }));
        const car = rigid(world, new ConvexCollider3D({ points: carPoints() }), { position: [5, 2, 0], rotation: { x: 0.3, y: 0.4, z: 0.2 }, mass: 1200, angularDamping: 0.99 });
        const start = stack.map(box => [...box.transform.position]);
        let worst = 0;
        for (let tick = 0; tick < 1200; tick++) {
            world.Step(H);
            stack.forEach((box, i) => { worst = Math.max(worst, Math.hypot(...box.transform.position.map((value, k) => value - start[i][k]))); });
        }
        return { world, worst, car, hash: stateHash(world) };
    }
    const a = run(), b = run();
    assert.ok(a.worst < 0.02, `stack of 4 hulls: largest displacement over 10 s ${a.worst}`);
    assert.ok(Math.hypot(...a.car.rigidbody.velocity) < 0.01 && a.car.rigidbody.grounded, "the car hull settles on its base");
    assert.ok(Math.abs(a.car.transform.rotation.x) < 0.01 && Math.abs(a.car.transform.rotation.z) < 0.01, `upright ${JSON.stringify(a.car.transform.rotation)}`);
    assert.equal(a.hash, b.hash, "same input, same bits");
    console.log(`  4 stacked hulls: max displacement ${a.worst.toExponential(2)} m; car hull at rest; hash ${a.hash} (x2)`);

    const world = new PhysicsWorld3D();
    const terrain = slopeTerrain();
    world.AddBody({ object: terrain, collider: new HeightfieldCollider3D({ terrain, friction: 0.9 }) });
    const rock = rigid(world, new ConvexCollider3D({ points: [[0, 1, 0], [1, 0, 0.2], [-0.8, 0, 0.5], [0, 0, -1], [0.2, -0.6, 0.1], [0.5, 0.4, 0.6]], friction: 0.9 }), { position: [-5, terrain.HeightAt(-5, 0) + 3, 0], angularDamping: 0.99 });
    for (let tick = 0; tick < 1200; tick++) world.Step(H);
    let below = 0;
    const m = rock.transform.GetMatrix();
    for (const v of rock.body.collider.vertices) {
        const p = [0, 1, 2].map(k => m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2] + m[12 + k]);
        below = Math.max(below, terrain.HeightAt(p[0], p[2]) - p[1]);
    }
    assert.ok(below < 0.01 && Math.hypot(...rock.rigidbody.velocity) < 0.01, `rock rests: below ${below}, v ${rock.rigidbody.velocity}`);
});

test("queries: Raycast, ShapeCast and translating spheres see a hull (static hull follows the transform's rotation)", () => {
    const world = new PhysicsWorld3D();
    const transform = new Transform3D({ position: [0, 0, 0], rotation: { x: 0, y: 0, z: Math.PI / 4 } });
    world.AddBody({ object: { transform }, collider: new ConvexCollider3D({ points: boxPoints(2, 2, 2) }) });
    const hit = world.Raycast([0, 5, 0], [0, -1, 0]);
    assert.ok(hit && Math.abs(hit.point[1] - Math.SQRT2) < 1e-9, `corner up: ${hit?.point}`);
    assert.equal(world.Raycast([0, 0, 0], [0, -1, 0]), null, "a ray from inside hits nothing");
    const cast = world.ShapeCast({ radius: 0.5 }, [3, 0, 0], [-1, 0, 0]);
    assert.ok(cast && Math.abs(cast.distance - (3 - Math.SQRT2 - 0.5)) < 1e-3, `${cast?.distance}`);
    const ball = new Transform3D({ position: [0.6, 4, 0.3] });
    const rb = new Rigidbody3D({ damping: 1 });
    world.AddBody({ object: { transform: ball }, rigidbody: rb, collider: new SphereCollider3D({ radius: 0.3 }) });
    let touched = false;
    for (let tick = 0; tick < 240; tick++) { world.Step(H); touched ||= rb.grounded; }
    assert.ok(touched && ball.position[0] > 2, `the v1 sphere lands on the hull's sloping face and rolls off sideways (${ball.position})`);
});

test("scene: Collider { shape: \"convex\" } is the hull of the node's mesh", () => {
    const host = new Level3D();
    host.physics = new PhysicsWorld3D();
    host.context = { assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    const { physics } = host.BuildFromScene({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "hull", name: "Hull", settings: {}, nodes: [
        { id: "floor", type: "Node3D", transform: { position: [0, -0.5, 0] }, components: { Collider: { shape: "box", size: [20, 1, 20] } } },
        { id: "rock", type: "MeshInstance3D", transform: { position: [0, 3, 0], rotation: [0.3, 0, 0.2], scale: [2, 1, 1] }, components: {
            Mesh: { type: "sphere" }, Collider: { shape: "convex", friction: 0.9 }, RigidBody: { rotates: true, damping: 1 } } },
    ] });
    const rock = physics.Find("rock");
    assert.ok(rock.collider instanceof ConvexCollider3D);
    // The node's scale stays in the points: the unit sphere mesh (1 m across) is 2 m wide along its x.
    const xs = rock.collider.vertices.map(v => v[0]);
    assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 2) < 0.05, `${Math.max(...xs) - Math.min(...xs)}`);
    for (let tick = 0; tick < 1200; tick++) host.physics.Step(H);
    assert.ok(Math.hypot(...rock.rigidbody.velocity) < 0.01 && rock.rigidbody.grounded, "rests on the floor");
    assert.throws(() => Collider.Create({ shape: "convex" }), /meshes/);
});
