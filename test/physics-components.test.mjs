// SC1-27: the canonical `Collider` and `RigidBody` components. Their schemas are in
// NODE_COMPONENT_SCHEMAS (an editor builds their forms with no code of its own), `Collider.Create`
// builds the physics shape, and Level3D.BuildFromScene registers the scene's bodies in its
// PhysicsWorld3D (ScenePhysics3D). Scripted checks: a sphere dropped on a box and on a Terrain3D
// rests within 1e-3; a capsule on a box; collision layers.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Level3D, PhysicsWorld3D, Terrain3D, Transform3D, NODE_COMPONENT_SCHEMAS, Collider, COLLIDER_SHAPES, RigidBody, Rigidbody3D,
    ScenePhysics3D, BoxCollider3D, SphereCollider3D, CapsuleCollider3D, HeightfieldCollider3D, Collider3D,
} from "../src/3d/index.js";
import { SceneComponents, SceneDocument } from "../src/core/index.js";

const DT = 1 / 60;

/** A 65 x 65 Gaussian hill (peak 4 m, sigma 8 m) on a 40 x 40 m terrain: at most ~17 degrees. */
function hillHeights() {
    const side = 65, data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        const x = -20 + (i / (side - 1)) * 40, z = -20 + (j / (side - 1)) * 40;
        data[j * side + i] = Math.exp(-(x * x + z * z) / (2 * 8 * 8));
    }
    return { width: side, height: side, data };
}

/** A Level3D with a physics world and no renderer, its context serving `data` resources. */
function level(data = {}) {
    const result = new Level3D();
    result.physics = new PhysicsWorld3D();
    result.context = { assets: { jsons: {}, GetData: name => data[name] ?? null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    return result;
}

const scene = nodes => ({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "physics", name: "Physics", settings: {}, nodes });

function run(world, steps) {
    for (let step = 0; step < steps; step++) world.Step(DT);
}

test("Collider and RigidBody: schemas in NODE_COMPONENT_SCHEMAS, in the SceneComponents format", () => {
    assert.equal(NODE_COMPONENT_SCHEMAS.Collider, Collider.schema);
    assert.equal(NODE_COMPONENT_SCHEMAS.RigidBody, RigidBody.schema);
    const keys = schema => schema.fields.map(field => field.key);
    assert.deepEqual(keys(Collider.schema), ["shape", "size", "radius", "height", "offset", "friction", "restitution", "isTrigger", "layer", "mask"]);
    assert.deepEqual(Collider.schema.fields.find(field => field.key === "shape").options, ["box", "sphere", "capsule", "convex", "heightfield", "mesh"]);
    assert.deepEqual(COLLIDER_SHAPES, ["box", "sphere", "capsule", "convex", "heightfield", "mesh"]);
    assert.deepEqual(keys(RigidBody.schema), ["mass", "useGravity", "isKinematic", "damping", "bounciness", "velocity", "rotates", "angularVelocity", "angularDamping", "centerOfMass", "inertia"]);
    const types = new Set(["number", "range", "boolean", "string", "select", "color", "vec2", "vec3", "json"]);
    for (const schema of [Collider.schema, RigidBody.schema]) {
        assert.ok(Object.isFrozen(schema) && Object.isFrozen(schema.fields));
        for (const field of schema.fields) {
            assert.ok(types.has(field.type), `${field.key}: ${field.type}`);
            assert.ok(field.description, `${field.key} is described`);
            assert.ok("default" in field, `${field.key} has a default`);
        }
    }
    // Resolve: clamps and checks like every SceneComponents schema.
    const resolved = Collider.Resolve({ shape: "cone", layer: 40, friction: -1, mine: 1 });
    assert.deepEqual([resolved.shape, resolved.layer, resolved.friction, resolved.mine], ["box", 31, 0, 1]);
    assert.deepEqual(SceneComponents.ResolveFields(RigidBody.schema.fields, {}), RigidBody.Resolve());
});

test("Collider.Create builds the physics shape; RigidBody is a Rigidbody3D from the component's values", () => {
    const box = Collider.Create({ size: [2, 1, 3], offset: [0, 0.5, 0], friction: 0.9, layer: 3, mask: 0b1010 });
    assert.ok(box instanceof BoxCollider3D);
    assert.deepEqual([box.size, box.offset, box.friction, box.layer, box.mask, box.isTrigger], [[2, 1, 3], [0, 0.5, 0], 0.9, 3, 0b1010, false]);
    const sphere = Collider.Create({ shape: "sphere", radius: 0.25, isTrigger: true });
    assert.ok(sphere instanceof SphereCollider3D && sphere.radius === 0.25 && sphere.isTrigger);
    assert.equal(sphere.mask, Collider3D.ALL_LAYERS, "every layer by default");
    const capsule = Collider.Create({ shape: "capsule", radius: 0.4, height: 1.8 });
    assert.ok(capsule instanceof CapsuleCollider3D);
    assert.deepEqual([capsule.radius, capsule.height], [0.4, 1.8]);
    const terrain = new Terrain3D({ heights: hillHeights(), size: [40, 40], heightScale: 4 });
    const field = Collider.Create({ shape: "heightfield", friction: 0.8 }, { terrain });
    assert.ok(field instanceof HeightfieldCollider3D && field.terrain === terrain && field.friction === 0.8);
    assert.throws(() => Collider.Create({ shape: "heightfield" }), /Terrain3D/);

    const body = new RigidBody({ mass: 2, useGravity: false, velocity: [1, 2, 3], bounciness: 0.5 });
    assert.ok(body instanceof Rigidbody3D);
    assert.deepEqual([body.mass, body.useGravity, body.velocity, body.bounciness, body.isKinematic, body.damping], [2, false, [1, 2, 3], 0.5, false, 0.96]);
});

test("SC1-27 acceptance: a sphere dropped on a box in a scene rests within 1e-3 (Level3D.BuildFromScene)", () => {
    const host = level();
    const { physics } = host.BuildFromScene(scene([
        { id: "floor", name: "Floor", type: "MeshInstance3D", transform: { position: [0, 0, 0] }, components: { Mesh: { type: "box" }, Collider: { shape: "box", size: [4, 1, 4] } } },
        { id: "ball", name: "Ball", type: "Node3D", transform: { position: [0.3, 4, -0.2] }, components: { Collider: { shape: "sphere", radius: 0.5 }, RigidBody: {} } },
    ]));
    assert.equal(physics.bodies.length, 2);
    const ball = physics.Find("Ball");
    assert.equal(physics.Find("ball"), ball);
    assert.ok(ball.rigidbody instanceof RigidBody && ball.collider instanceof SphereCollider3D);
    assert.equal(physics.Find("floor").rigidbody, null, "a Collider alone is static");
    const transform = ball.object.transform;
    let landed = -1, worst = 0;
    for (let step = 0; step < 600; step++) {
        host.physics.Step(DT);
        if (ball.rigidbody.grounded && landed < 0) landed = step;
        if (landed >= 0) worst = Math.max(worst, Math.abs(transform.position[1] - 1));
    }
    assert.ok(landed > 0 && landed < 60, `lands (step ${landed})`);
    assert.ok(worst <= 1e-3, `|y - 1| after landing ${worst}`);
    assert.ok(Math.abs(transform.position[0] - 0.3) < 1e-9 && Math.abs(transform.position[2] + 0.2) < 1e-9, "falls straight");
    assert.ok(Math.abs(ball.rigidbody.velocity[1]) < 1e-9, "at rest");
    assert.equal(ball.rigidbody.groundBody, physics.Find("Floor"));
    console.log(`  sphere on box: lands at step ${landed}, max |y - rest| ${worst.toExponential(2)}`);
});

test("SC1-27 acceptance: a sphere dropped on a Terrain3D (Collider heightfield) rests on the surface within 1e-3", () => {
    const host = level({ hill: hillHeights() });
    const { physics } = host.BuildFromScene(scene([
        { id: "ground", name: "Ground", type: "Terrain3D", components: { Terrain: { heightmap: "hill", size: [40, 40], heightScale: 4, chunkSize: 32 }, Collider: { shape: "heightfield" } } },
        { id: "ball", name: "Ball", type: "Node3D", transform: { position: [5, 8, -3] }, components: { Collider: { shape: "sphere", radius: 0.5 }, RigidBody: { damping: 1 } } },
    ]));
    const ground = physics.Find("ground"), ball = physics.Find("ball");
    assert.ok(ground.collider instanceof HeightfieldCollider3D && ground.object instanceof Terrain3D);
    const transform = ball.object.transform;
    let landed = -1, worst = 0, rest = null, drift = 0;
    for (let step = 0; step < 600; step++) {
        host.physics.Step(DT);
        const [contact] = host.physics.Contacts(ball.collider, transform, { filter: body => body === ground, margin: 1 });
        // Distance from the centre to the surface, minus the radius (0 when touching).
        const gap = contact ? -contact.depth : Infinity;
        if (ball.rigidbody.grounded && landed < 0) landed = step;
        if (landed >= 0) worst = Math.max(worst, Math.abs(gap));
        if (step === 300) rest = [...transform.position];
        if (step > 300) drift = Math.max(drift, Math.hypot(...transform.position.map((value, k) => value - rest[k])));
    }
    assert.ok(landed > 0 && landed < 120, `lands (step ${landed})`);
    assert.ok(worst <= 1e-3, `|distance - r| after landing ${worst}`);
    assert.ok(drift < 1e-6, `rests on the slope (friction): drift ${drift}`);
    console.log(`  sphere on terrain: lands at step ${landed}, max |d - r| ${worst.toExponential(2)}, drift ${drift.toExponential(2)}`);
});

test("a capsule rests on a box; a capsule thrown at a box side stops at it (round body vs static box)", () => {
    const world = new PhysicsWorld3D();
    world.AddBody({ object: { transform: new Transform3D() }, collider: Collider.Create({ shape: "box", size: [4, 1, 4] }) });
    const transform = new Transform3D({ position: [0.5, 3, 0] });
    const rigidbody = new RigidBody({ damping: 1 });
    world.AddBody({ object: { transform }, rigidbody, collider: Collider.Create({ shape: "capsule", radius: 0.4, height: 1.8 }) });
    run(world, 300);
    assert.ok(Math.abs(transform.position[1] - (0.5 + 0.9)) <= 1e-3, `capsule centre ${transform.position[1]}`);
    assert.ok(rigidbody.grounded);

    // A capsule thrown at a wall stops at it: it never ends inside.
    const wall = new PhysicsWorld3D({ gravity: [0, 0, 0] });
    wall.AddBody({ object: { transform: new Transform3D({ position: [3, 0, 0] }) }, collider: Collider.Create({ shape: "box", size: [1, 4, 4] }) });
    const ball = new Transform3D({ position: [0, 0, 0] });
    wall.AddBody({ object: { transform: ball }, rigidbody: new RigidBody({ damping: 1, velocity: [6, 0, 1] }), collider: Collider.Create({ shape: "capsule", radius: 0.3, height: 1 }) });
    run(wall, 120);
    assert.ok(ball.position[0] <= 2.5 - 0.3 + 1e-6, `stops at the wall (x ${ball.position[0]})`);
});

test("collision layers: a body passes through colliders its mask leaves out; queries take a mask", () => {
    const world = new PhysicsWorld3D();
    const floor = world.AddBody({ object: { transform: new Transform3D() }, collider: Collider.Create({ shape: "box", size: [4, 1, 4], layer: 2 }) });
    const ghost = new Transform3D({ position: [0, 3, 0] });
    world.AddBody({ object: { transform: ghost }, rigidbody: new RigidBody(), collider: Collider.Create({ shape: "sphere", radius: 0.5, layer: 1, mask: ~(1 << 2) >>> 0 }) });
    const solid = new Transform3D({ position: [1, 3, 0] });
    world.AddBody({ object: { transform: solid }, rigidbody: new RigidBody(), collider: Collider.Create({ shape: "sphere", radius: 0.5, layer: 1 }) });
    run(world, 120);
    assert.ok(ghost.position[1] < -1, `the masked-out sphere fell through (y ${ghost.position[1]})`);
    assert.ok(Math.abs(solid.position[1] - 1) < 1e-3, `the other one rests (y ${solid.position[1]})`);
    // The floor's mask also decides: each side must accept the other.
    assert.equal(new SphereCollider3D({ layer: 1 }).Collides(new BoxCollider3D({ mask: 1 << 2 })), false);
    assert.equal(new SphereCollider3D({ layer: 2 }).Collides(new BoxCollider3D({ mask: 1 << 2 })), true);
    assert.equal(world.Raycast([0, 5, 0], [0, -1, 0], 10, { mask: 1 << 2 }).body, floor);
    assert.equal(world.Raycast([0, 5, 0], [0, -1, 0], 10, { mask: 1 << 3 }), null);
    assert.equal(world.ShapeCast({ radius: 0.2 }, [0, 5, 0], [0, -1, 0], 10, { mask: 1 << 2 }).body, floor);
});

test("scene bodies: ToManifest3D gives physics nodes a transform; a heightfield off a terrain is skipped with a warning", () => {
    const doc = new SceneDocument(scene([
        { id: "group", type: "Node3D", components: { RigidBody: {} } },
    ]));
    assert.ok(doc.ToManifest3D().transforms?.some(node => node.id === "group"), "a group node with a RigidBody can be found");
    const warnings = [];
    const warn = console.warn;
    console.warn = message => warnings.push(String(message));
    try {
        const set = ScenePhysics3D.Attach(new PhysicsWorld3D(), scene([{ id: "bad", type: "Node3D", components: { Collider: { shape: "heightfield" } } }]), { target: node => new Transform3D(node.transform) });
        assert.equal(set.bodies.length, 0);
    } finally {
        console.warn = warn;
    }
    assert.match(warnings.join("\n"), /bad.*Terrain3D/);
    // usePhysics: false builds the scene without bodies.
    const plain = level();
    plain.physics = null;
    assert.equal(plain.BuildFromScene(scene([{ id: "ball", type: "Node3D", components: { RigidBody: {} } }])).physics, null);
});
