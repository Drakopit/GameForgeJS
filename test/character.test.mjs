// SC1-28: CharacterBody, CharacterController and FollowCamera. A scripted 10 s input track drives
// a scene's character through the engine's ActionManager on a Terrain3D (walk, run, jump, a slope
// steeper than maxSlope, camera orbit) twice: the runs are identical, the character never climbs
// the steep slope nor ends below the terrain, and the camera never enters the terrain.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Level3D, PhysicsWorld3D, Transform3D, NODE_COMPONENT_SCHEMAS, Collider, CharacterBody, CharacterController, FollowCamera,
    CHARACTER_ACTIONS, FOLLOW_CAMERA_ACTIONS, FOLLOW_CAMERA_MODES, SceneCharacters3D, DEFAULT_CHARACTER_COLLIDER, CapsuleCollider3D,
} from "../src/3d/index.js";
import { ActionManager, Input } from "../src/core/index.js";

const DT = 1 / 60;
const STEPS = 600; // 10 s
const RAMP = { start: -4, end: 12, slope: 15 }, WALL = { end: 15, slope: 60 };
const RAMP_TOP = Math.tan(RAMP.slope * Math.PI / 180) * (RAMP.end - RAMP.start);

/** World height of the test terrain along x: flat, a 15 degree ramp, a 60 degree wall, a plateau. */
function profile(x) {
    if (x <= RAMP.start) return 0;
    if (x <= RAMP.end) return Math.tan(RAMP.slope * Math.PI / 180) * (x - RAMP.start);
    if (x <= WALL.end) return RAMP_TOP + Math.tan(WALL.slope * Math.PI / 180) * (x - RAMP.end);
    return RAMP_TOP + Math.tan(WALL.slope * Math.PI / 180) * (WALL.end - RAMP.end);
}

/** 129 x 129 samples over 64 x 64 m (0.5 m cells), heightScale 1: the data is the world height. */
function heights() {
    const side = 129, data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = profile(-32 + (i / (side - 1)) * 64);
    return { width: side, height: side, data };
}

const KEYS = { MoveForward: "KeyW", MoveBack: "KeyS", MoveLeft: "KeyA", MoveRight: "KeyD", Run: "ShiftLeft", Jump: "Space", CameraLeft: "KeyQ", CameraRight: "KeyE", CameraUp: "KeyR", CameraDown: "KeyF" };

/** The scripted track: the keys held at each step. */
function held(step) {
    const keys = [];
    if (step >= 60 && step < 360) keys.push("KeyD"); // walk 2 s, then run 3 s towards the wall
    if (step >= 180 && step < 360) keys.push("ShiftLeft");
    if (step >= 380 && step < 392) keys.push("Space"); // jump (held 0.2 s: one jump)
    if (step >= 400 && step < 460) keys.push("KeyQ"); // orbit the camera left for 1 s
    if (step >= 460 && step < 480) keys.push("KeyF"); // and down towards the ground
    if (step >= 480 && step < 560) keys.push("KeyA", "ShiftLeft"); // run back down the ramp
    return keys;
}

const scene = nodes => ({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "walk", name: "Walk", settings: {}, nodes });

const NODES = [
    { id: "ground", name: "Ground", type: "Terrain3D", components: { Terrain: { heightmap: "ramp", size: [64, 64], heightScale: 1, chunkSize: 32 }, Collider: { shape: "heightfield" } } },
    { id: "hero", name: "Hero", type: "Node3D", transform: { position: [-10, 0, 0] }, components: {
        Collider: { shape: "capsule", radius: 0.4, height: 1.8, offset: [0, 0.9, 0] },
        CharacterBody: { maxSlope: 45 },
        CharacterController: { relativeTo: "world" },
    } },
    { id: "view", name: "View", type: "Camera3D", components: { FollowCamera: { target: "Hero", distance: 6, pitch: 15, yaw: 90 } } },
];

/** Builds the scene in a headless Level3D and plays the track; returns what each step measured. */
function play() {
    const pressed = new Set();
    const previous = new Set();
    const input = {
        GetKey: key => pressed.has(key),
        GetKeyDown: key => pressed.has(key) && !previous.has(key),
        GetKeyUp: key => !pressed.has(key) && previous.has(key),
        GetConnectedGamepadIndices: () => [],
    };
    const saved = { input: ActionManager.input, mappings: ActionManager.mappings };
    ActionManager.input = /** @type {any} */ (input);
    ActionManager.LoadMappings(Object.fromEntries(Object.entries(KEYS).map(([action, key]) => [action, [Input.Keyboard(key)]])));
    try {
        const level = new Level3D();
        level.physics = new PhysicsWorld3D();
        const data = { ramp: heights() };
        level.context = { assets: { jsons: {}, GetData: name => data[name] ?? null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
        const { characters, physics } = level.BuildFromScene(scene(NODES));
        const hero = characters.Find("Hero");
        const terrain = physics.Find("ground").collider.terrain;
        const track = [];
        for (let step = 0; step < STEPS; step++) {
            previous.clear(); for (const key of pressed) previous.add(key);
            pressed.clear(); for (const key of held(step)) pressed.add(key);
            level.OnFixedUpdate(DT);
            const body = hero.character, p = body.transform.position, camera = level.camera;
            track.push({
                step, position: [...p], foot: body.footY, grounded: body.grounded, velocity: [...body.velocity],
                ground: terrain.HeightAt(p[0], p[2]), camera: [...camera.position], cameraGround: terrain.HeightAt(camera.position[0], camera.position[2]),
                cameraTarget: [...camera.target], cameraDistance: characters.cameras[0].actualDistance,
            });
        }
        return { track, characters, level };
    } finally {
        ActionManager.input = saved.input;
        ActionManager.mappings = saved.mappings;
    }
}

test("CharacterBody, CharacterController and FollowCamera: schemas in NODE_COMPONENT_SCHEMAS", () => {
    assert.equal(NODE_COMPONENT_SCHEMAS.CharacterBody, CharacterBody.schema);
    assert.equal(NODE_COMPONENT_SCHEMAS.CharacterController, CharacterController.schema);
    assert.equal(NODE_COMPONENT_SCHEMAS.FollowCamera, FollowCamera.schema);
    const keys = schema => schema.fields.map(field => field.key);
    assert.deepEqual(keys(CharacterBody.schema), ["maxSlope", "stepHeight", "snapDistance", "gravityScale"]);
    assert.deepEqual(keys(CharacterController.schema), ["speed", "runSpeed", "acceleration", "airControl", "jumpHeight", "turnSpeed", "relativeTo", "inputMap"]);
    assert.deepEqual(CharacterController.Resolve().inputMap, CHARACTER_ACTIONS);
    assert.equal(FollowCamera.schema.fields[0].key, "mode");
    assert.deepEqual(FOLLOW_CAMERA_MODES, ["orbit", "chase"]);
    assert.equal(FollowCamera.Resolve().mode, "orbit");
    assert.deepEqual(FollowCamera.Resolve().inputMap, FOLLOW_CAMERA_ACTIONS);
    for (const schema of [CharacterBody.schema, CharacterController.schema, FollowCamera.schema]) {
        assert.ok(Object.isFrozen(schema.fields));
        for (const field of schema.fields) assert.ok(field.description && "default" in field, field.key);
    }
});

test("SC1-28 acceptance: a scripted 10 s input track on a Terrain3D is deterministic and respects the slope limit and the terrain", () => {
    const first = play();
    const second = play();
    const { track } = first;
    // Deterministic: the same track gives the same positions, bit for bit.
    assert.deepEqual(second.track, track);
    const final = track.at(-1);
    assert.ok(second.track.at(-1).position.every((value, k) => Math.abs(value - final.position[k]) <= 1e-3), "final position within 1e-3");

    // Never below the terrain; on the ground exactly on it.
    let lowest = Infinity, groundedError = 0;
    for (const sample of track) {
        lowest = Math.min(lowest, sample.foot - sample.ground);
        if (sample.grounded) groundedError = Math.max(groundedError, Math.abs(sample.foot - sample.ground));
    }
    assert.ok(lowest >= -1e-6, `foot never below the terrain (min ${lowest})`);
    assert.ok(groundedError <= 1e-6, `grounded foot on the surface (max ${groundedError})`);

    // Walking and running speeds on the flat and on the 15 degree ramp (walkable).
    const walk = track[150], run = track[300];
    assert.ok(walk.grounded && Math.abs(Math.hypot(walk.velocity[0], walk.velocity[2]) - 4) < 1e-9, `walks at 4 m/s (${walk.velocity})`);
    assert.ok(track[240].position[1] > 1 && track[240].grounded, "climbs the 15 degree ramp");
    assert.ok(Math.abs(Math.hypot(track[240].velocity[0], track[240].velocity[2]) - 7) < 1e-9, "runs at 7 m/s");

    // Slope limit: the 60 degree wall is never climbed (the foot stays at the top of the ramp).
    // (Standing heights: the jump below is measured on its own.)
    const highest = Math.max(...track.filter(sample => sample.grounded).map(sample => sample.foot));
    const farthest = Math.max(...track.map(sample => sample.position[0]));
    assert.ok(highest < RAMP_TOP + 0.6, `never climbs the wall: highest foot ${highest.toFixed(3)} (ramp top ${RAMP_TOP.toFixed(3)}, wall top ${profile(WALL.end).toFixed(3)})`);
    assert.ok(farthest < RAMP.end + 0.6, `stopped at the foot of the wall: x ${farthest.toFixed(3)}`);
    assert.ok(run.position[0] < RAMP.end + 0.6, "pushed against the wall while running");

    // Jump: about jumpHeight above the take-off point, back on the ground afterwards.
    const takeoff = track[379].foot;
    const peak = Math.max(...track.slice(380, 460).map(sample => sample.foot)) - takeoff;
    assert.ok(Math.abs(peak - 1.2) < 0.05, `jump height ${peak.toFixed(4)}`);
    assert.ok(track[379].grounded && !track[385].grounded && track[470].grounded, "leaves and lands");

    // Ran back down the ramp; idle at the end.
    assert.ok(final.position[0] < track[479].position[0] - 5 && final.grounded, `came back (${final.position[0].toFixed(3)})`);
    assert.ok(Math.hypot(final.velocity[0], final.velocity[2]) < 1e-9, "stopped");

    // Camera: never inside the terrain, looks at the pivot, orbited by the track.
    const clearance = Math.min(...track.map(sample => sample.camera[1] - sample.cameraGround));
    assert.ok(clearance >= 0.3 - 1e-9, `camera at least its radius above the terrain (min ${clearance.toFixed(4)})`);
    assert.ok(track.every(sample => Math.abs(sample.cameraTarget[1] - (sample.position[1] + 1.5)) < 1e-9), "looks at the pivot");
    const shortened = Math.min(...track.map(sample => sample.cameraDistance));
    const yawAfter = first.characters.cameras[0].yaw;
    assert.ok(Math.abs(yawAfter - (90 - 120)) < 1e-9, `orbited 120 degrees left (yaw ${yawAfter})`);
    console.log(`  10 s track: final (${final.position.map(value => value.toFixed(4)).join(", ")}), highest foot ${highest.toFixed(3)} m (ramp top ${RAMP_TOP.toFixed(3)}), farthest x ${farthest.toFixed(3)} (wall foot ${RAMP.end}), jump ${peak.toFixed(4)} m, min foot-terrain ${lowest.toExponential(2)}, min camera clearance ${clearance.toFixed(4)} m, closest camera ${shortened.toFixed(3)} m`);
});

test("FollowCamera: comes closer instead of entering a hill, and stays above the terrain", () => {
    const world = new PhysicsWorld3D();
    const level = new Level3D();
    level.physics = world;
    const data = { ramp: heights() };
    level.context = { assets: { jsons: {}, GetData: name => data[name] ?? null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    // The hero at the foot of the wall; the camera on the wall's side (+x), behind it at 8 m.
    const nodes = structuredClone(NODES);
    nodes[1].transform.position = [11, profile(11), 0];
    nodes[2].components.FollowCamera = { target: "hero", distance: 8, pitch: 10, yaw: 90, minPitch: -30 };
    const { characters } = level.BuildFromScene(scene(nodes));
    const camera = characters.cameras[0];
    camera.Step(DT);
    const terrain = world.bodies.find(body => body.collider.terrain).collider.terrain;
    assert.ok(camera.actualDistance < 8 - 1, `pulled in front of the wall (${camera.actualDistance.toFixed(3)} m)`);
    assert.ok(level.camera.position[1] - terrain.HeightAt(level.camera.position[0], level.camera.position[2]) >= 0.3 - 1e-9);
    // Pitched under the ground: clamped above it.
    camera.Orbit(-180, -60);
    camera.Step(DT);
    assert.ok(level.camera.position[1] - terrain.HeightAt(level.camera.position[0], level.camera.position[2]) >= 0.3 - 1e-9, "above the terrain");
    // Without collision the camera goes where it is told.
    camera.settings.collide = false;
    camera.Orbit(180, 0);
    camera.Step(DT);
    assert.ok(Math.abs(camera.actualDistance - 8) < 1e-9);
});

test("CharacterBody on colliders: steps onto a low box, is stopped by a tall one, follows layers", () => {
    const world = new PhysicsWorld3D();
    world.AddBody({ object: { transform: new Transform3D({ position: [0, -0.5, 0] }) }, collider: Collider.Create({ shape: "box", size: [40, 1, 40] }) });
    world.AddBody({ object: { transform: new Transform3D({ position: [3, 0.1, 0] }) }, collider: Collider.Create({ shape: "box", size: [2, 0.2, 4] }) }); // a 0.2 m step
    world.AddBody({ object: { transform: new Transform3D({ position: [8, 1, 0] }) }, collider: Collider.Create({ shape: "box", size: [2, 2, 4] }) }); // a 2 m wall
    world.AddBody({ object: { transform: new Transform3D({ position: [-3, 1, 0] }) }, collider: Collider.Create({ shape: "box", size: [2, 2, 4], layer: 5 }) }); // a ghost wall
    const transform = new Transform3D({ position: [0, 0, 0] });
    const collider = Collider.Create({ ...DEFAULT_CHARACTER_COLLIDER, mask: ~(1 << 5) >>> 0 });
    const record = world.AddBody({ object: { transform }, collider });
    const body = new CharacterBody({}, { transform, collider, world, body: record });
    const input = { value: {}, GetActionValue(action) { return this.value[action] ?? 0; } };
    const controller = new CharacterController({ relativeTo: "world" }, { body, input });
    const step = () => { world.Step(DT); controller.Step(DT); body.Step(DT); };
    for (let i = 0; i < 10; i++) step();
    assert.ok(body.grounded && Math.abs(body.footY) < 1e-9, `stands on the floor (${body.footY})`);
    input.value = { MoveRight: 1 };
    let onStep = false;
    for (let i = 0; i < 180; i++) { step(); if (Math.abs(transform.position[0] - 3) < 0.5) onStep ||= Math.abs(body.footY - 0.2) < 1e-9; }
    assert.ok(onStep, "stepped up onto the 0.2 m box");
    assert.ok(transform.position[0] <= 7 - 0.4 + 1e-6 && transform.position[0] > 6, `stopped by the wall (x ${transform.position[0]})`);
    assert.ok(Math.abs(body.footY) < 1e-9 && body.grounded, "back on the floor");
    input.value = { MoveLeft: 1, Run: 1 };
    for (let i = 0; i < 120; i++) step();
    assert.ok(transform.position[0] < -4, `walks through the wall on a masked-out layer (x ${transform.position[0]})`);
    assert.ok(Math.abs(transform.rotation.y + Math.PI / 2) < 1e-9, "faces where it goes (-x)");
    assert.throws(() => new CharacterBody({}, { transform, collider: Collider.Create({ shape: "box" }), world }), /capsule or a sphere/);
});

test("SceneCharacters3D: a CharacterBody without a Collider gets the default capsule; warnings for incomplete setups", () => {
    const warnings = [];
    const warn = console.warn;
    console.warn = message => warnings.push(String(message));
    try {
        const world = new PhysicsWorld3D();
        const set = SceneCharacters3D.Attach(world, scene([
            { id: "a", type: "Node3D", components: { CharacterBody: {}, CharacterController: {} } },
            { id: "b", type: "Node3D", components: { CharacterController: {} } },
            { id: "c", type: "Camera3D", components: { FollowCamera: { target: "nobody", mode: "chase" } } },
        ]), { target: node => new Transform3D(node.transform) });
        assert.equal(set.characters.length, 1);
        assert.ok(set.Find("a").character.collider instanceof CapsuleCollider3D && set.Find("a").controller);
        assert.equal(world.bodies.length, 1, "its collider is a body others collide with");
        assert.equal(set.cameras.length, 0);
    } finally {
        console.warn = warn;
    }
    const text = warnings.join("\n");
    assert.match(text, /"b" has a CharacterController but no CharacterBody/);
    assert.match(text, /target "nobody"/);
});

test("CharacterBody: dropped on ground steeper than maxSlope, it slides down to walkable ground", () => {
    const level = new Level3D();
    level.physics = new PhysicsWorld3D();
    const data = { ramp: heights() };
    level.context = { assets: { jsons: {}, GetData: name => data[name] ?? null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    const nodes = structuredClone(NODES.slice(0, 2));
    nodes[1].transform.position = [13.5, profile(13.5) + 0.5, 0];
    const { characters } = level.BuildFromScene(scene(nodes));
    const body = characters.Find("hero").character;
    let steepSteps = 0;
    for (let step = 0; step < 300; step++) {
        level.OnFixedUpdate(DT);
        if (body.groundNormal && body.groundNormal[1] < body.minGroundNormalY) steepSteps++;
    }
    const x = body.transform.position[0];
    assert.ok(steepSteps > 0, "touched the steep face");
    assert.ok(body.grounded && x < RAMP.end + 0.6, `slid down to the ramp (x ${x.toFixed(3)}, foot ${body.footY.toFixed(3)})`);
    assert.ok(body.footY < RAMP_TOP + 0.6);
});

test("a walking CharacterBody is seen by a Trigger (SC1-29): enter, then exit", () => {
    const level = new Level3D();
    level.physics = new PhysicsWorld3D();
    const data = { ramp: heights() };
    level.context = { assets: { jsons: {}, audios: {}, GetData: name => data[name] ?? null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    const nodes = [...structuredClone(NODES.slice(0, 2)), { id: "gate", name: "Gate", type: "Node3D", transform: { position: [-7, 1, 0] }, components: { Trigger: { shape: "box", size: [1, 2, 4] } } }];
    const input = { MoveRight: 1 };
    const { characters, triggers } = level.BuildFromScene(scene(nodes));
    characters.controllers[0].input = { GetActionValue: action => input[action] ?? 0 };
    triggers.log = [];
    for (let step = 0; step < 120; step++) level.OnFixedUpdate(DT);
    const events = triggers.log.filter(entry => entry.other === "hero").map(entry => entry.event);
    assert.equal(events[0], "enter");
    assert.ok(events.includes("exit"), events.join());
});
