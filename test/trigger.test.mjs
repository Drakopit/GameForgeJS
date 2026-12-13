// SC1-29: the canonical `Trigger` component. A volume (box, sphere or upright capsule) that sends
// `enter` / `stay` / `exit` to its node's `on` lists (CAN-09) for the bodies of the physics world,
// filtered by layer mask and by name, in `once` or `repeat` mode. Acceptance: entering the volume
// fires once; leaving and entering again follows `once` / `repeat`; filtered layers are ignored;
// the same scripted track gives the same log on every run. Also: the overlap cost per step.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Level3D, PhysicsWorld3D, NODE_COMPONENT_SCHEMAS, Trigger, TRIGGER_COMPONENT, TRIGGER_SHAPES, TRIGGER_MODES, TRIGGER_EVENTS,
    SceneTriggers3D, BoxCollider3D, SphereCollider3D, CapsuleCollider3D, RigidBody,
} from "../src/3d/index.js";
import { SceneComponents, SceneDocument, SceneEvents } from "../src/core/index.js";

const DT = 1 / 60;

const scene = nodes => ({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "triggers", name: "Triggers", settings: {}, nodes });

/** A Level3D with a physics world and no renderer (as Level.OnStart would, minus the screens). */
function level() {
    const result = new Level3D();
    result.physics = new PhysicsWorld3D();
    result.context = {
        services: { get: () => null },
        assets: { jsons: {}, audios: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null },
    };
    return result;
}

const LAYER_CAR = 1, LAYER_DRONE = 2;

/** Two triggers on the car's path and the same handlers on both; bodies on layers 1 and 2. */
const TRACK = scene([
    { id: "lamp", name: "Lamp", type: "Node3D", transform: { position: [0, 5, 0] } },
    { id: "car", name: "Car", type: "Node3D", transform: { position: [0, 0, 0] }, components: {
        Collider: { shape: "sphere", radius: 0.5, layer: LAYER_CAR }, RigidBody: { isKinematic: true, useGravity: false } } },
    // A body on a layer the triggers leave out: it crosses both volumes too.
    { id: "drone", name: "Drone", type: "Node3D", transform: { position: [0, 0, 1] }, components: {
        Collider: { shape: "capsule", radius: 0.3, height: 1.2, layer: LAYER_DRONE }, RigidBody: { isKinematic: true, useGravity: false } } },
    // Scenery under the road: static, on layer 0, also left out by the masks.
    { id: "road", name: "Road", type: "Node3D", transform: { position: [10, -1, 0] }, components: { Collider: { shape: "box", size: [40, 1, 6] } } },
    ...["once", "repeat"].map((mode, index) => ({
        id: `gate_${mode}`, name: `Gate ${mode}`, type: "Node3D", transform: { position: [5 + index * 10, 0, 0] }, components: {
            Trigger: { shape: "box", size: [2, 4, 6], mode, mask: 1 << LAYER_CAR, on: [
                { event: "enter", action: "setEnabled", target: "lamp", params: { enabled: true } },
                { event: "exit", action: "setEnabled", target: "lamp", params: { enabled: false } },
            ] },
        },
    })),
]);

/** The car's x at a step: out to 25 m, back to -5 m, out again (each gate is crossed 3 times). */
function carX(step) {
    const t = step * DT;            // 0..12 s at 10 m/s
    if (t <= 3) return -5 + 10 * t;          // -5 -> 25
    if (t <= 6) return 25 - 10 * (t - 3);    // 25 -> -5
    return -5 + 10 * (t - 6);                // -5 -> 55
}

/** Builds TRACK in a Level3D and drives the car (and the drone, 0.5 m behind) for 12 s at 60 Hz. */
function driveTrack() {
    const game = level();
    const { systems, physics, triggers } = game.BuildFromScene(TRACK);
    for (const entity of game.entities) game.StartEntity(entity);
    systems.events.log = [];
    triggers.log = [];
    const car = physics.Find("car").object.transform, drone = physics.Find("drone").object.transform;
    for (let step = 1; step <= 720; step++) {
        car.position[0] = carX(step);
        drone.position[0] = carX(step) - 0.5;
        game.OnFixedUpdate(DT);
        game.OnUpdate(DT);
    }
    return { triggers: triggers.log, actions: systems.events.log, issues: systems.events.issues, set: triggers };
}

const counts = (log, node) => {
    const result = { enter: 0, stay: 0, exit: 0 };
    for (const entry of log) if (entry.node === node) result[entry.event]++;
    return result;
};
const sequence = (log, node) => log.filter(entry => entry.node === node && entry.event !== "stay").map(entry => `${entry.event}:${entry.other}`);

test("Trigger: schema in NODE_COMPONENT_SCHEMAS, in the SceneComponents format, with its events", () => {
    assert.equal(NODE_COMPONENT_SCHEMAS[TRIGGER_COMPONENT], Trigger.schema);
    assert.equal(TRIGGER_COMPONENT, "Trigger");
    assert.deepEqual(Trigger.schema.fields.map(field => field.key), ["shape", "size", "radius", "height", "offset", "mode", "mask", "filter"]);
    assert.deepEqual(TRIGGER_SHAPES, ["box", "sphere", "capsule"]);
    assert.deepEqual(TRIGGER_MODES, ["repeat", "once"]);
    assert.deepEqual([...Trigger.schema.events].sort(), ["enter", "exit", "stay"]);
    assert.equal(Trigger.schema.events, TRIGGER_EVENTS);
    const types = new Set(["number", "range", "boolean", "string", "select", "color", "vec2", "vec3", "json"]);
    for (const field of Trigger.schema.fields) {
        assert.ok(types.has(field.type), field.key);
        assert.ok("default" in field && typeof field.description === "string", field.key);
        assert.ok(Object.isFrozen(field), field.key);
    }
    assert.deepEqual(Trigger.Resolve({ mode: "sometimes", radius: -1, on: [] }), {
        shape: "box", size: [2, 2, 2], radius: 0.001, height: 2, offset: [0, 0, 0], mode: "repeat", mask: 0xFFFFFFFF, filter: "", on: [],
    });
    // The defaults are the form's values: plain JSON.
    const defaults = SceneComponents.ResolveFields(Trigger.schema.fields, {});
    assert.deepEqual(JSON.parse(JSON.stringify(defaults)), defaults);
    // A Trigger node gets a runtime transform (so a moving trigger follows its node).
    assert.ok(SceneDocument.MOVING_COMPONENTS.includes("Trigger"));
});

test("Trigger: overlap is exact for box, sphere and capsule volumes against sphere, capsule and box bodies", () => {
    const at = position => ({ position });
    const body = (collider, position) => Trigger.Shape({ object: { transform: at(position) }, collider, tag: "b" });
    const sphere = new SphereCollider3D({ radius: 0.5 });
    const capsule = new CapsuleCollider3D({ radius: 0.5, height: 2 });   // segment y -0.5..0.5
    const box = new BoxCollider3D({ size: [1, 1, 1] });
    const cases = [
        // [trigger values, body collider, inside position, just-outside position]
        [{ shape: "box", size: [2, 2, 2] }, sphere, [1.5, 0, 0], [1.5 + 1e-6, 0, 0]],
        [{ shape: "box", size: [2, 2, 2] }, sphere, [1 + 0.5 / Math.SQRT2, 1 + 0.5 / Math.SQRT2, 0], [1 + 0.5 / Math.SQRT2 + 1e-6, 1 + 0.5 / Math.SQRT2 + 1e-6, 0]],
        [{ shape: "box", size: [2, 2, 2] }, capsule, [0, 2, 0], [0, 2 + 1e-6, 0]],
        [{ shape: "box", size: [2, 2, 2] }, box, [0, 0, 1.5], [0, 0, 1.5 + 1e-6]],
        [{ shape: "sphere", radius: 1 }, sphere, [0, 1.5, 0], [0, 1.5 + 1e-6, 0]],
        [{ shape: "sphere", radius: 1 }, box, [1.5, 0, 0], [1.5 + 1e-6, 0, 0]],
        [{ shape: "sphere", radius: 1 }, box, [0.5 + 1 / Math.SQRT2, 0.5 + 1 / Math.SQRT2, 0], [0.5 + 1 / Math.SQRT2 + 1e-6, 0.5 + 1 / Math.SQRT2 + 1e-6, 0]],
        [{ shape: "capsule", radius: 1, height: 4 }, sphere, [1.5, 1, 0], [1.5 + 1e-6, 1, 0]],     // trigger segment y -1..1
        [{ shape: "capsule", radius: 1, height: 4 }, capsule, [0, 3, 0], [0, 3 + 1e-6, 0]],
        [{ shape: "box", size: [2, 2, 2], offset: [10, 0, 0] }, sphere, [8.5, 0, 0], [8.5 - 1e-6, 0, 0]],
    ];
    for (const [values, collider, inside, outside] of cases) {
        const trigger = new Trigger(values);
        assert.equal(trigger.Overlaps(body(collider, inside)), true, `${JSON.stringify(values)} vs ${collider.type} at ${inside}`);
        assert.equal(trigger.Overlaps(body(collider, outside)), false, `${JSON.stringify(values)} vs ${collider.type} at ${outside}`);
    }
    // Not detected: trigger colliders, disabled bodies, heightfields, bodies without a collider.
    assert.equal(Trigger.Shape({ object: { transform: at([0, 0, 0]) }, collider: new SphereCollider3D({ isTrigger: true }) }), null);
    assert.equal(Trigger.Shape({ object: { transform: at([0, 0, 0]) }, collider: sphere, enabled: false }), null);
    assert.equal(Trigger.Shape({ object: { transform: at([0, 0, 0]) }, collider: null }), null);
});

test("SC1-29 acceptance: enter fires once per entry; re-entry follows once / repeat; filtered layers ignored; identical log", () => {
    const first = driveTrack();
    assert.deepEqual(first.issues, []);
    assert.equal(first.set.triggers.length, 2);

    // The car crosses each gate 3 times (out, back, out again); the drone crosses them as often,
    // and the road lies under both, but the masks only take layer 1.
    assert.deepEqual(sequence(first.triggers, "gate_repeat"), ["enter:car", "exit:car", "enter:car", "exit:car", "enter:car", "exit:car"]);
    assert.deepEqual(sequence(first.triggers, "gate_once"), ["enter:car", "exit:car"]);
    assert.ok(!first.triggers.some(entry => entry.other !== "car"), "only the car is detected");

    // Inside a 2 m gate at 10 m/s with a 0.5 m sphere: 3 m of overlap, 18 steps; the step it
    // enters sends `enter`, the next 17 `stay`, the first step outside `exit`.
    const repeat = counts(first.triggers, "gate_repeat"), once = counts(first.triggers, "gate_once");
    assert.deepEqual({ enter: repeat.enter, exit: repeat.exit }, { enter: 3, exit: 3 });
    assert.deepEqual({ enter: once.enter, exit: once.exit }, { enter: 1, exit: 1 });
    assert.ok(once.stay >= 17 && once.stay <= 18, `stay steps in the one visit: ${once.stay}`);
    assert.ok(repeat.stay >= 3 * 17 && repeat.stay <= 3 * 18, `stay steps in 3 visits: ${repeat.stay}`);

    // Each event ran the node's `on` list (CAN-09): one action per enter and per exit.
    const actions = gate => first.actions.filter(entry => entry.node === gate).map(entry => `${entry.event}->${entry.action}(${entry.target})`);
    assert.deepEqual(actions("gate_once"), ["enter->setEnabled(lamp)", "exit->setEnabled(lamp)"]);
    assert.equal(actions("gate_repeat").length, 6);

    // Same scene, same motion: the same events and actions, step for step.
    const second = driveTrack();
    assert.deepEqual(second.triggers, first.triggers);
    assert.deepEqual(second.actions, first.actions);
    assert.ok(first.triggers.length > 70, `${first.triggers.length} events`);
});

test("Trigger: exits before enters before stays; filter by name; static bodies count; self ignored", () => {
    const world = new PhysicsWorld3D();
    const add = (tag, collider, position, extra = {}) => world.AddBody({ object: { transform: { position } }, collider, tag, ...extra });
    const a = add("a", new SphereCollider3D({ radius: 0.5 }), [0, 0, 0], { rigidbody: new RigidBody({ isKinematic: true }) });
    const b = add("b", new SphereCollider3D({ radius: 0.5 }), [10, 0, 0]);                       // static, like a CharacterBody
    const own = { position: [0, 0, 0] };
    world.AddBody({ object: { transform: own }, collider: new BoxCollider3D({ size: [1, 1, 1] }), tag: "self" });
    const trigger = new Trigger({ shape: "sphere", radius: 2 }, { transform: own });
    const step = () => trigger.Update(Trigger.Shapes(world.bodies)).map(({ event, other }) => `${event}:${other}`);
    assert.deepEqual(step(), ["enter:a"]);
    assert.deepEqual(step(), ["stay:a"]);
    a.object.transform.position[0] = 10; b.object.transform.position[0] = 0;   // a leaves while b enters
    assert.deepEqual(step(), ["exit:a", "enter:b"]);
    a.object.transform.position[0] = 1;
    assert.deepEqual(step(), ["enter:a", "stay:b"]);
    world.RemoveBody(b);                                                       // a removed body exits
    assert.deepEqual(step(), ["exit:b", "stay:a"]);

    const named = new Trigger({ shape: "sphere", radius: 50, filter: " b , c" });
    assert.deepEqual(named.Update(Trigger.Shapes([a, b])).map(item => item.other), ["b"]);
});

test("Trigger: `once` re-arms with the `reset` event; a disabled trigger detects nothing", () => {
    const doc = scene([
        { id: "ball", type: "Node3D", transform: { position: [-10, 0, 0] }, components: { Collider: { shape: "sphere", radius: 0.5 }, RigidBody: { isKinematic: true } } },
        { id: "pad", type: "Node3D", transform: { position: [0, 0, 0] }, components: { Trigger: { shape: "box", mode: "once", on: [
            { event: "enter", action: "sendEvent", target: "pad", params: { event: "reset" }, delay: 1 },
        ] } } },
    ]);
    const game = level();
    const { systems, triggers, physics } = game.BuildFromScene(doc);
    for (const entity of game.entities) game.StartEntity(entity);
    triggers.log = [];
    const ball = physics.Find("ball").object.transform;
    const tick = x => { ball.position[0] = x; game.OnFixedUpdate(DT); game.OnUpdate(DT); };
    const entries = () => triggers.log.filter(entry => entry.event === "enter").length;
    tick(0);
    assert.equal(entries(), 1);
    tick(-10); tick(0); tick(-10);                  // left and came back before the reset: spent
    assert.equal(entries(), 1);
    assert.equal(triggers.Find("pad").spent, true);
    for (let i = 0; i < 60; i++) tick(-10);         // 1 s later the delayed `reset` re-arms it
    assert.equal(triggers.Find("pad").spent, false);
    tick(0);
    assert.equal(entries(), 2);
    tick(-10);

    systems.events.SetEnabled("pad", false);
    for (let i = 0; i < 60; i++) tick(-10);
    tick(0); tick(-10); tick(0);
    assert.equal(entries(), 2);
    assert.deepEqual(triggers.log.filter(entry => entry.event === "exit").length, 2);
    // Enabled again with the ball inside: it enters (the trigger forgot who was inside).
    triggers.Find("pad").Reset();
    systems.events.SetEnabled("pad", true);
    tick(0);
    assert.equal(entries(), 3);
});

test("Trigger: a node without a runtime transform stays at its scene position; Attach works without events", () => {
    const doc = new SceneDocument(scene([{ id: "zone", type: "Node3D", transform: { position: [3, 0, 0] }, components: { Trigger: { shape: "sphere", radius: 1 } } }]));
    const world = new PhysicsWorld3D();
    world.AddBody({ object: { transform: { position: [3.5, 0, 0] } }, collider: new SphereCollider3D({ radius: 0.1 }), tag: "probe" });
    const set = SceneTriggers3D.Attach(world, doc, { log: true });
    set.Step();
    assert.deepEqual(set.log, [{ step: 1, node: "zone", event: "enter", other: "probe" }]);
    assert.equal(SceneEvents.Compile(doc).issues.length, 0);
});

test("Trigger: overlap cost per step for N triggers x M bodies", () => {
    const measure = (n, m) => {
        const world = new PhysicsWorld3D();
        for (let j = 0; j < m; j++) {
            const collider = j % 3 === 0 ? new BoxCollider3D({ size: [1, 1, 1] }) : j % 3 === 1 ? new SphereCollider3D({ radius: 0.5 }) : new CapsuleCollider3D({ radius: 0.4, height: 1.8 });
            world.AddBody({ object: { transform: { position: [(j * 7.3) % 100, 0, (j * 3.1) % 100] } }, collider, tag: `b${j}` });
        }
        const nodes = Array.from({ length: n }, (_, i) => ({ id: `t${i}`, type: "Node3D", transform: { position: [(i * 11.7) % 100, 0, (i * 5.3) % 100] },
            components: { Trigger: { shape: TRIGGER_SHAPES[i % 3], size: [4, 4, 4], radius: 2 } } }));
        const set = SceneTriggers3D.Attach(world, scene(nodes));
        const steps = 200;
        for (let k = 0; k < 20; k++) set.Step();
        const start = process.hrtime.bigint();
        for (let k = 0; k < steps; k++) {
            for (const body of world.bodies) body.object.transform.position[0] = (body.object.transform.position[0] + 0.1) % 100;
            set.Step();
        }
        return Number(process.hrtime.bigint() - start) / 1e6 / steps;
    };
    const rows = [[10, 10], [50, 50], [100, 100], [100, 500]].map(([n, m]) => ({ n, m, ms: measure(n, m) }));
    for (const { n, m, ms } of rows) console.log(`Trigger step: ${n} triggers x ${m} bodies = ${(ms * 1000).toFixed(1)} us/step (${(ms * 1e6 / (n * m)).toFixed(1)} ns/pair)`);
    // 10 000 pairs must fit well inside a 16.7 ms frame (generous bound for slow CI machines).
    assert.ok(rows[2].ms < 8, `${rows[2].ms} ms per step for 100 x 100`);
});
