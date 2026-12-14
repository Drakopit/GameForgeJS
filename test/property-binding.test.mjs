// SC2-12: `PropertyBinding` (HUD, audio, emitters and lights reading the outputs components publish)
// and `LapTimer` (laps over Trigger checkpoints or Path3D progress). Acceptance: the speed text is
// `vehicle.speedKmh` +-1 every frame; a lap time is exact to +-1 frame; the engine's `pitch`
// follows the rpm through the `map`. Also: the published-outputs registry an editor lists,
// shortcut and wrong-way rejection, determinism, and the cost per binding per frame.
// Every test prints what it measured (`node --test` diagnostics).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    Level3D, PhysicsWorld3D, NODE_COMPONENT_SCHEMAS, LapTimer, LAP_TIMER_COMPONENT, LAP_TIMER_EVENTS, LAP_TIMER_MODES,
    VehicleBody, VehicleWheel, Path3D, SceneLapTimers3D,
} from "../src/3d/index.js";
import {
    SceneComponents, SceneOutputs, PropertyBinding, PROPERTY_BINDING_COMPONENT, PROPERTY_BINDING_CURVES, SceneBindings, UICanvas,
} from "../src/core/index.js";

const DT = 1 / 60;
const scene = (id, nodes) => ({ format: "gameforgejs.scene", version: 1, dimension: "3d", id, name: id, settings: {}, nodes });

/** A fake AudioManager: PlaySound returns a handle whose source has a playbackRate, as Web Audio's. */
function fakeAudio() {
    const activeSources = new Set();
    return {
        activeSources,
        PlaySound(buffer, { volume = 1, pitch = 1 } = {}) {
            const source = { playbackRate: { value: pitch } };
            activeSources.add(source);
            return { source, gain: { gain: { value: volume } }, SetVolume() {}, SetPosition() {}, Stop: () => activeSources.delete(source) };
        },
    };
}

/** A Level3D with a physics world, a do-nothing renderer and a fake audio service (no GPU, no Web Audio). */
function level() {
    const result = new Level3D();
    result.physics = new PhysicsWorld3D();
    const audio = fakeAudio();
    result.context = {
        services: { get: name => (name === "audio" ? audio : null) },
        assets: { jsons: {}, audios: { engine: {} }, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null },
    };
    return result;
}

/** One game frame as Game.tick runs it: OnUpdate, the fixed step, then OnDrawn (bindings, then the do-nothing render). */
function frame(game) {
    game.OnUpdate(DT);
    game.OnFixedUpdate(DT);
    game.OnDrawn();
}

function start(game, source) {
    const built = game.BuildFromScene(source);
    game.renderer = { Render() {}, Dispose() {} };
    for (const entity of game.entities) game.StartEntity(entity);
    return built;
}

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/* ------------------------------------------------------------------------------------------ */
/* Schemas and the published-outputs registry                                                   */
/* ------------------------------------------------------------------------------------------ */

test("SC2-12: PropertyBinding and LapTimer schemas are in NODE_COMPONENT_SCHEMAS; outputs are published in SceneOutputs", () => {
    assert.equal(NODE_COMPONENT_SCHEMAS[PROPERTY_BINDING_COMPONENT], PropertyBinding.schema);
    assert.equal(NODE_COMPONENT_SCHEMAS[LAP_TIMER_COMPONENT], LapTimer.schema);
    assert.deepEqual(PropertyBinding.schema.fields.map(field => field.key), ["source", "target", "map", "format", "enabled"]);
    assert.deepEqual(LapTimer.schema.fields.map(field => field.key), ["racer", "mode", "checkpoints", "path", "sectors", "margin", "range", "laps", "minLapTime"]);
    assert.deepEqual(LAP_TIMER_MODES, ["triggers", "path"]);
    assert.equal(LapTimer.schema.events, LAP_TIMER_EVENTS);
    assert.deepEqual([...LAP_TIMER_EVENTS], ["checkpoint", "lapCompleted", "finished", "wrongWay"]);
    assert.deepEqual(PROPERTY_BINDING_CURVES, ["linear", "smooth", "easeIn", "easeOut"]);
    const types = new Set(["number", "range", "boolean", "string", "select", "color", "vec2", "vec3", "json"]);
    for (const schema of [PropertyBinding.schema, LapTimer.schema]) {
        assert.ok(Object.isFrozen(schema) && Object.isFrozen(schema.fields));
        for (const field of schema.fields) {
            assert.ok(types.has(field.type), field.key);
            assert.ok("default" in field && typeof field.description === "string", field.key);
            assert.ok(Object.isFrozen(field), field.key);
        }
        const defaults = SceneComponents.ResolveFields(schema.fields, {});
        assert.deepEqual(JSON.parse(JSON.stringify(defaults)), defaults, "defaults are plain JSON");
    }
    // The source / target fields tell an editor which picker to show.
    assert.equal(PropertyBinding.schema.fields[0].picker, "output");
    assert.equal(PropertyBinding.schema.fields[1].picker, "property");

    // Components declare their outputs (static outputs + schema.outputs); the registry has them.
    for (const Type of [VehicleBody, VehicleWheel, LapTimer]) {
        assert.equal(Type.schema.outputs, Type.outputs);
        for (const output of Type.outputs) {
            assert.ok(typeof output.key === "string" && ["number", "boolean", "string"].includes(output.type), output.key);
            assert.ok(typeof output.description === "string" && Object.isFrozen(output), output.key);
        }
    }
    const keys = component => SceneOutputs.Outputs(component).map(output => output.key);
    for (const key of ["speedKmh", "speed", "rpm", "gear", "driftAngle", "lateralG"]) assert.ok(keys("VehicleBody").includes(key), key);
    for (const key of ["slip", "compression", "grounded", "load"]) assert.ok(keys("VehicleWheel").includes(key), key);
    for (const key of ["lap", "lapTime", "bestLap", "lastLap", "checkpoint", "position"]) assert.ok(keys("LapTimer").includes(key), key);
    assert.deepEqual(SceneOutputs.Find("VehicleBody", "speedKmh"), { key: "speedKmh", type: "number", unit: "km/h", label: "Speed", description: "Speed (|velocity|).", min: 0, max: 300 });
    assert.equal(SceneOutputs.Find("VehicleBody", "nope"), null);
    // Every declared output is a real property of the runtime object.
    const world = new PhysicsWorld3D();
    const wheel = new VehicleWheel({});
    const car = new VehicleBody({}, { world, body: world.AddBody({ object: { transform: { position: [0, 1, 0], rotation: { x: 0, y: 0, z: 0 } } }, collider: null }), wheels: [wheel] });
    for (const key of keys("VehicleBody")) assert.notEqual(car[key], undefined, key);
    for (const key of keys("VehicleWheel")) assert.notEqual(wheel[key], undefined, key);
    const timer = new LapTimer();
    for (const key of keys("LapTimer")) assert.notEqual(timer[key], undefined, key);

    // A source picker lists every output of a scene's nodes, in node order.
    const listed = SceneOutputs.List(scene("list", [
        { id: "car", name: "Car", type: "Node3D", components: { VehicleBody: {} } },
        { id: "fl", type: "Node3D", parent: "car", components: { VehicleWheel: {} } },
        { id: "race", type: "Node3D", components: { LapTimer: {} } },
    ]));
    assert.equal(listed.length, keys("VehicleBody").length + keys("VehicleWheel").length + keys("LapTimer").length);
    assert.deepEqual(listed[0], { node: "car", name: "Car", component: "VehicleBody", output: SceneOutputs.Find("VehicleBody", "speedKmh") });
    assert.equal(listed.at(-1).component, "LapTimer");
    // ... and a property picker lists a target's bindable properties.
    assert.deepEqual(PropertyBinding.Properties("UIElement").map(item => item.key), ["text", "value", "max", "visible"]);
    assert.deepEqual(PropertyBinding.Properties("AudioSource").map(item => item.key), ["pitch", "volume"]);
    assert.deepEqual(PropertyBinding.Properties("ParticleEmitter").map(item => item.key), ["rate", "emissive"]);
    assert.ok(PropertyBinding.HasProperty("UICanvas", "anyDataKey") && PropertyBinding.HasProperty("Light", "intensity"));
    // A game registers its own outputs.
    SceneOutputs.Register("Boost", [{ key: "charge", unit: "%" }]);
    assert.deepEqual(SceneOutputs.Find("Boost", "charge"), { type: "number", key: "charge", unit: "%" });
});

test("SC2-12: map (range, clamp, curves) and format ({value}, {value:N}, {value:time})", () => {
    const map = { inMin: 900, inMax: 7000, outMin: 0.8, outMax: 2 };
    assert.equal(PropertyBinding.Map(900, map), 0.8);
    assert.equal(PropertyBinding.Map(7000, map), 2);
    assert.ok(Math.abs(PropertyBinding.Map(3950, map) - 1.4) < 1e-12);
    assert.equal(PropertyBinding.Map(9000, map), 2, "clamped by default");
    assert.ok(Math.abs(PropertyBinding.Map(9000, { ...map, clamp: false }) - (0.8 + 1.2 * 8100 / 6100)) < 1e-12);
    assert.equal(PropertyBinding.Map(0.5, { curve: "smooth" }), 0.5);
    assert.equal(PropertyBinding.Map(0.25, { curve: "easeIn" }), 0.0625);
    assert.equal(PropertyBinding.Map(0.5, { curve: "easeOut" }), 0.75);
    assert.equal(PropertyBinding.Map(0.75, { curve: [[0, 0], [0.5, 0], [1, 1]] }), 0.5, "points: a dead zone then linear");
    assert.equal(PropertyBinding.Map(1, { inMin: 1, inMax: 1 }), 1, "an empty input range is a step");
    assert.equal(PropertyBinding.Format(83.5, "{value:0} km/h"), "84 km/h");
    assert.equal(PropertyBinding.Format(-0.2, "{value:0}"), "0", "no negative zero");
    assert.equal(PropertyBinding.Format(3.14159, "{value:2}"), "3.14");
    assert.equal(PropertyBinding.Format(83.4567), "83.46");
    assert.equal(PropertyBinding.Format(65.4321, "Lap {value:time}"), "Lap 1:05.432");
    assert.equal(PropertyBinding.Format(3, "Lap {value}/3"), "Lap 3/3");
    assert.equal(PropertyBinding.Format(true, "{value}"), "true");

    // A binding converts to its property's type; booleans map as 0 / 1; it writes only on change.
    const canvas = new UICanvas({}, { elements: [{ id: "t", settings: { kind: "text" } }, { id: "m", settings: { kind: "meter", max: 8000 } }] });
    const source = { speedKmh: 0, grounded: false };
    const text = new PropertyBinding({ source: { component: "VehicleBody", output: "speedKmh" }, target: { component: "UIElement", property: "text" }, format: "{value:0} km/h" },
        { source, target: canvas.Element("t") });
    const visible = new PropertyBinding({ source: { component: "VehicleBody", output: "grounded" }, target: { component: "UIElement", property: "visible" } },
        { source, target: canvas.Element("m") });
    const data = new PropertyBinding({ source: { component: "VehicleBody", output: "speedKmh" }, target: { component: "UICanvas", property: "speed" }, map: { inMin: 0, inMax: 100, outMin: 0, outMax: 1 } },
        { source, target: canvas });
    assert.ok(text.Evaluate() && visible.Evaluate() && data.Evaluate());
    assert.equal(canvas.Element("t").settings.text, "0 km/h");
    assert.equal(canvas.Element("m").settings.visible, false);
    const version = canvas.version;
    assert.equal(text.Evaluate(), false, "unchanged source: no write");
    assert.equal(canvas.version, version);
    source.speedKmh = 57.4; source.grounded = true;
    text.Evaluate(); visible.Evaluate(); data.Evaluate();
    assert.equal(canvas.Element("t").Label(), "57 km/h");
    assert.equal(canvas.Element("m").settings.visible, true);
    assert.ok(Math.abs(canvas.Get("speed") - 0.574) < 1e-12);
    assert.equal(text.writes, 2);
});

/* ------------------------------------------------------------------------------------------ */
/* A driven vehicle: HUD text and meter, engine pitch, tyre smoke rate, light                   */
/* ------------------------------------------------------------------------------------------ */

const wheelNode = (id, x, z, front) => ({
    id, name: id, type: "Node3D", parent: "car", transform: { position: [x, -0.5, z] },
    components: { VehicleWheel: { position: [x, 0, z], steer: front ? 1 : 0, drive: !front, handbrake: !front } },
});
const RPM_TO_PITCH = Object.freeze({ inMin: 900, inMax: 7000, outMin: 0.8, outMax: 2.2 });
const SLIP_TO_RATE = Object.freeze({ inMin: 1, inMax: 2.5, outMin: 0, outMax: 300 });
const SPEED_TO_LIGHT = Object.freeze({ inMin: 0, inMax: 120, outMin: 0.5, outMax: 3, curve: "easeIn" });

/** A car on a flat ground with a HUD, an engine sound, a smoke emitter, a light, a start line and a lap timer. */
const DRIVE = scene("drive", [
    { id: "ground", name: "Ground", type: "Node3D", transform: { position: [0, -1, 0] }, components: { Collider: { shape: "box", size: [2000, 2, 2000], friction: 1 } } },
    { id: "car", name: "Car", type: "Node3D", transform: { position: [0, 0.7, 0] }, components: {
        Collider: { shape: "box", size: [1.8, 0.5, 4.2] }, VehicleBody: { mass: 1200 } } },
    wheelNode("fl", 0.8, 1.3, true), wheelNode("fr", -0.8, 1.3, true), wheelNode("rl", 0.8, -1.3, false), wheelNode("rr", -0.8, -1.3, false),
    { id: "engine", name: "Engine", type: "Node3D", parent: "car", components: {
        AudioSource: { clip: "engine", loop: true },
        PropertyBinding: { source: { node: "car", component: "VehicleBody", output: "rpm" }, target: { component: "AudioSource", property: "pitch" }, map: RPM_TO_PITCH } } },
    { id: "smoke", name: "Smoke", type: "Effect3D", parent: "rl", components: {
        ParticleEmitter: { rate: 0, maxParticles: 500 },
        PropertyBinding: { source: { node: "rl", component: "VehicleWheel", output: "slip" }, target: { component: "ParticleEmitter", property: "rate" }, map: SLIP_TO_RATE } } },
    { id: "lamp", name: "Lamp", type: "Light3D", transform: { position: [0, 5, 0] }, components: {
        Light: { type: "point", intensity: 1 },
        PropertyBinding: { source: { node: "car", component: "VehicleBody", output: "speedKmh" }, target: { component: "Light", property: "intensity" }, map: SPEED_TO_LIGHT } } },
    { id: "start", name: "Start", type: "Node3D", transform: { position: [0, 0.5, 40] }, components: { Trigger: { shape: "box", size: [30, 4, 1] } } },
    { id: "race", name: "Race", type: "Node3D", components: { LapTimer: { racer: "car", checkpoints: ["start"], laps: 3 } } },
    { id: "hud", name: "HUD", type: "UICanvas", components: { UICanvas: {} } },
    { id: "speed", name: "Speed", type: "UIElement", parent: "hud", components: {
        UIElement: { kind: "text", text: "-" },
        PropertyBinding: { source: { node: "car", component: "VehicleBody", output: "speedKmh" }, target: { component: "UIElement", property: "text" }, format: "{value:0} km/h" } } },
    { id: "tacho", name: "Tacho", type: "UIElement", parent: "hud", components: {
        UIElement: { kind: "meter", max: 8000 },
        PropertyBinding: [
            { source: { node: "car", component: "VehicleBody", output: "rpm" }, target: { component: "UIElement", property: "value" } },
            { source: { node: "car", component: "VehicleBody", output: "gear" }, target: { node: "hud", component: "UICanvas", property: "gear" } },
        ] } },
    { id: "lap", name: "Lap", type: "UIElement", parent: "hud", components: {
        UIElement: { kind: "text" },
        PropertyBinding: { source: { node: "race", component: "LapTimer", output: "lap" }, target: { component: "UIElement", property: "text" }, format: "Lap {value}/3" } } },
    { id: "laptime", name: "LapTime", type: "UIElement", parent: "hud", components: {
        UIElement: { kind: "text" },
        PropertyBinding: { source: { node: "race", component: "LapTimer", output: "lapTime" }, target: { component: "UIElement", property: "text" }, format: "{value:time}" } } },
]);

/** Drives DRIVE for 10 s: full throttle 5 s, then handbrake and full lock 2 s (tyre smoke), then brakes. */
function driveScene({ check = null } = {}) {
    const game = level();
    const { vehicles, bindings, laps, systems } = start(game, DRIVE);
    const car = vehicles.Find("car").vehicle;
    const hud = systems.Find("hud").canvas;
    const engine = systems.Find("engine").audio;
    const smoke = systems.Find("smoke").emitter;
    const timeline = [];
    for (let i = 0; i < 600; i++) {
        const t = i * DT;
        car.throttle = t < 5 ? 1 : 0;
        car.handbrake = t >= 5 && t < 7 ? 1 : 0;
        car.steerAngle = t >= 5 && t < 7 ? 30 : 0;
        car.brake = t >= 7 ? 1 : 0;
        frame(game);
        const state = {
            speedKmh: car.speedKmh, rpm: car.rpm, slip: car.wheels[2].slip,
            text: hud.Element("speed").settings.text, meter: hud.Element("tacho").settings.value, gear: hud.Get("gear"),
            pitch: engine.settings.pitch, playbackRate: engine.handle?.source.playbackRate.value, rate: smoke.settings.rate,
            intensity: game.sceneBindings.bindings.find(binding => binding.property === "intensity").target.intensity,
            lap: hud.Element("lap").settings.text, lapTime: hud.Element("laptime").settings.text,
        };
        check?.(state, { car, laps, i });
        timeline.push(state);
    }
    return { timeline, bindings, laps, game };
}

test("SC2-12: speed text = vehicle.speedKmh +-1 every frame; rpm meter, engine pitch (map), smoke rate (slip) and light follow exactly", t => {
    let maxText = 0, maxPitch = 0, maxRate = 0, maxLight = 0, maxSlip = 0, maxKmh = 0, frames = 0, smokeFrames = 0;
    const { bindings } = driveScene({
        check(state) {
            frames++;
            const shown = Number.parseFloat(state.text);
            assert.ok(state.text.endsWith(" km/h") && Number.isFinite(shown), state.text);
            maxText = Math.max(maxText, Math.abs(shown - state.speedKmh));
            assert.equal(state.meter, state.rpm);
            const pitch = PropertyBinding.Map(state.rpm, RPM_TO_PITCH);
            maxPitch = Math.max(maxPitch, Math.abs(state.pitch - pitch), Math.abs(state.playbackRate - pitch));
            maxRate = Math.max(maxRate, Math.abs(state.rate - PropertyBinding.Map(state.slip, SLIP_TO_RATE)));
            maxLight = Math.max(maxLight, Math.abs(state.intensity - PropertyBinding.Map(state.speedKmh, SPEED_TO_LIGHT)));
            if (state.rate > 0) smokeFrames++;
            maxSlip = Math.max(maxSlip, state.slip);
            maxKmh = Math.max(maxKmh, state.speedKmh);
        },
    });
    assert.deepEqual(bindings.issues, []);
    assert.equal(bindings.bindings.length, 8);
    assert.ok(maxText <= 0.5 + 1e-9, `speed text error ${maxText}`);
    assert.equal(maxPitch, 0);
    assert.equal(maxRate, 0);
    assert.equal(maxLight, 0);
    assert.ok(maxKmh > 60, `${maxKmh}`);
    assert.ok(smokeFrames > 10 && maxSlip > 1, `smoke frames ${smokeFrames}, max slip ${maxSlip}`);
    t.diagnostic(`${frames} frames, top ${maxKmh.toFixed(1)} km/h: max |text - speedKmh| = ${maxText.toFixed(3)} km/h; pitch error ${maxPitch}, playbackRate error ${maxPitch}; smoke rate error ${maxRate} (${smokeFrames} frames smoking, max slip ${maxSlip.toFixed(2)}); light error ${maxLight}`);
});

test("SC2-12: the HUD reads the lap timer: the car crossing the start line starts lap 1 and its clock", t => {
    let startedAt = -1;
    const { timeline, laps } = driveScene({ check(state, { laps, i }) { if (startedAt < 0 && laps.Find("race").started) startedAt = i; } });
    const timer = laps.Find("race");
    assert.ok(startedAt > 0, "the car reached the start line");
    assert.equal(timeline[startedAt - 1].lap, "Lap 0/3");
    assert.equal(timeline[startedAt].lap, "Lap 1/3");
    assert.equal(timeline.at(-1).lapTime, PropertyBinding.Format(timer.lapTime, "{value:time}"));
    assert.ok(Math.abs(timer.lapTime - (600 - startedAt - 1) * DT) < 1e-9, `${timer.lapTime}`);
    t.diagnostic(`start line crossed at frame ${startedAt} (${(startedAt * DT).toFixed(3)} s); HUD lap time at the end ${timeline.at(-1).lapTime}`);
});

test("SC2-12: deterministic: the same drive gives bit-identical bindings and lap events", t => {
    const run = () => {
        const { timeline, laps } = driveScene();
        return hash({ timeline, lap: laps.Find("race").lapTime });
    };
    const a = run(), b = run();
    assert.equal(a, b);
    t.diagnostic(`two runs of 600 frames: ${a} = ${b}`);
});

/* ------------------------------------------------------------------------------------------ */
/* LapTimer on Trigger checkpoints                                                              */
/* ------------------------------------------------------------------------------------------ */

/** A 100 x 60 m rectangle driven counter-clockwise from (0, 0): its point at arc length s. */
const PERIMETER = 320;
function rectangle(s) {
    s = ((s % PERIMETER) + PERIMETER) % PERIMETER;
    if (s < 100) return [s, 0, 0];
    if (s < 160) return [100, 0, s - 100];
    if (s < 260) return [100 - (s - 160), 0, 60];
    return [0, 0, 60 - (s - 260)];
}
/** Checkpoint arc lengths: the start line on the bottom straight, then one per side. */
const CHECKPOINTS = [50, 130, 210, 290];
const RADIUS = 0.5;
/** The car first touches a 1 m thick gate when its centre is 0.5 m + RADIUS before the gate's centre. */
const ENTRY = 0.5 + RADIUS;

const gate = (id, s) => {
    const along = s < 100 || (s >= 160 && s < 260);
    return { id, name: id, type: "Node3D", transform: { position: rectangle(s) }, components: {
        Trigger: { shape: "box", size: along ? [1, 4, 10] : [10, 4, 1] } } };
};

function raceScene(timer = {}) {
    return scene("race", [
        { id: "car", name: "Car", type: "Node3D", transform: { position: rectangle(40) }, components: {
            Collider: { shape: "sphere", radius: RADIUS }, RigidBody: { isKinematic: true, useGravity: false } } },
        { id: "rival", name: "Rival", type: "Node3D", transform: { position: [50, 0, -30] }, components: {
            Collider: { shape: "sphere", radius: RADIUS }, RigidBody: { isKinematic: true, useGravity: false } } },
        ...CHECKPOINTS.map((s, index) => gate(`cp${index}`, s)),
        { id: "race", name: "Race", type: "Node3D", components: { LapTimer: { racer: "car", checkpoints: ["cp0", "cp1", "cp2", "cp3"], laps: 3, ...timer } } },
    ]);
}

/** Runs a race scene with the car at `position(stepTime)` before each fixed step. */
function runRace(source, position, steps) {
    const game = level();
    const built = start(game, source);
    built.laps.log = [];
    const car = built.physics.Find("car").object.transform;
    for (let step = 1; step <= steps; step++) {
        const p = position(step * DT, step);
        car.position[0] = p[0]; car.position[1] = p[1]; car.position[2] = p[2];
        game.OnFixedUpdate(DT);
    }
    return { timer: built.laps.Find("race"), log: built.laps.log, events: built.systems.events, laps: built.laps };
}

test("SC2-12: LapTimer on Triggers: each lap time = the analytic crossing interval +-1 frame (an accelerating car, 3 laps)", t => {
    // s(t) = s0 + v0 t + a t^2 / 2 along the rectangle; the start gate is first touched at s = 50 - ENTRY + k P.
    const s0 = 40, v0 = 20, a = 0.6;
    const at = time => s0 + v0 * time + a * time * time / 2;
    const crossing = s => (-v0 + Math.sqrt(v0 * v0 + 2 * a * (s - s0))) / a;
    const { timer, log } = runRace(raceScene(), time => rectangle(at(time)), 60 * 60);
    const laps = log.filter(entry => entry.event === "lapCompleted");
    assert.equal(laps.length, 3);
    assert.equal(timer.finished, true);
    assert.equal(timer.lap, 3);
    assert.deepEqual(log.filter(entry => entry.event === "checkpoint").map(entry => entry.payload.index), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 0]);
    assert.equal(log.filter(entry => entry.event === "finished").length, 1);
    let worst = 0;
    const errors = [];
    for (let k = 1; k <= 3; k++) {
        const analytic = crossing(CHECKPOINTS[0] - ENTRY + k * PERIMETER) - crossing(CHECKPOINTS[0] - ENTRY + (k - 1) * PERIMETER);
        const measured = laps[k - 1].payload.time;
        const error = Math.abs(measured - analytic) / DT;
        errors.push(`lap ${k}: ${measured.toFixed(4)} s vs ${analytic.toFixed(4)} s (${error.toFixed(3)} frames)`);
        worst = Math.max(worst, error);
    }
    assert.ok(worst <= 1, errors.join("; "));
    const best = Math.min(...laps.map(entry => entry.payload.time));
    assert.equal(timer.bestLap, best);
    assert.equal(timer.lastLap, laps[2].payload.time);
    // The race time is the start-line-to-finish interval, also +-1 frame.
    const total = crossing(CHECKPOINTS[0] - ENTRY + 3 * PERIMETER) - crossing(CHECKPOINTS[0] - ENTRY);
    assert.ok(Math.abs(timer.totalTime - total) <= DT, `${timer.totalTime} vs ${total}`);
    t.diagnostic(`${errors.join("; ")}; race ${timer.totalTime.toFixed(4)} s vs ${total.toFixed(4)} s; worst ${worst.toFixed(3)} frames`);
});

test("SC2-12: LapTimer rejects shortcuts (a skipped checkpoint), driving backwards, and laps under minLapTime", t => {
    // Shortcut: start -> cp1, then across the infield along z = 30 to the left side (skipping cp2), down to the start.
    const v = 25;
    const legs = [[40, 0, 0], [100, 0, 0], [100, 0, 30], [0, 0, 30], [0, 0, 0], [100, 0, 0], [100, 0, 60], [0, 0, 60], [0, 0, 0], [60, 0, 0]];
    const lengths = legs.slice(1).map((p, i) => Math.hypot(p[0] - legs[i][0], p[2] - legs[i][2]));
    const polyline = time => {
        let d = v * time;
        for (let i = 0; i < lengths.length; i++) {
            if (d <= lengths[i]) { const f = d / lengths[i]; return legs[i].map((x, k) => x + (legs[i + 1][k] - x) * f); }
            d -= lengths[i];
        }
        return legs.at(-1);
    };
    const shortcut = runRace(raceScene(), polyline, 60 * 40);
    const sequence = shortcut.log.map(entry => `${entry.event}${entry.payload.index ?? ""}`);
    // The shortcut lap (cp0 -> cp1 -> cp3 -> cp0) counts nothing; the next full loop completes lap 1.
    const firstLap = shortcut.log.find(entry => entry.event === "lapCompleted");
    const viaShortcut = lengths.slice(0, 4).reduce((sum, length) => sum + length, 0);
    assert.ok(firstLap, sequence.join(" "));
    assert.ok(firstLap.step * DT > (viaShortcut + PERIMETER - 40) / v, "the shortcut lap was not counted");
    assert.equal(shortcut.timer.lapsCompleted, 1);
    assert.ok(shortcut.timer.rejected >= 2, `${shortcut.timer.rejected}`);
    assert.deepEqual(sequence, ["checkpoint0", "checkpoint1", "checkpoint2", "checkpoint3", "checkpoint0", "lapCompleted"], "a cut is not the wrong way");

    // Backwards: from past the start line, clockwise for two laps.
    const backwards = runRace(raceScene(), time => rectangle(60 - 20 * time), 60 * 32);
    assert.equal(backwards.timer.lapsCompleted, 0);
    assert.equal(backwards.timer.wrongWay, true);
    assert.ok(backwards.log.some(entry => entry.event === "wrongWay"));
    assert.ok(backwards.timer.rejected >= 4);

    // minLapTime: a 1-checkpoint timer on a gate the car crosses back and forth every 2 s.
    const bounce = runRace(raceScene({ checkpoints: ["cp0"], minLapTime: 5, laps: 0 }), time => [50 + 10 * Math.sin(Math.PI * time), 0, 0], 60 * 12);
    const valid = bounce.log.filter(entry => entry.event === "lapCompleted").map(entry => entry.payload.time);
    assert.ok(valid.length >= 1 && valid.every(time => time >= 5), `${valid}`);
    assert.ok(bounce.timer.rejected >= 2);
    t.diagnostic(`shortcut: ${sequence.join(" ")}, first valid lap at ${(firstLap.step * DT).toFixed(2)} s, rejected ${shortcut.timer.rejected}; backwards: 0 laps, rejected ${backwards.timer.rejected}, wrongWay; minLapTime 5 s: laps ${valid.map(x => x.toFixed(2)).join(", ")}, rejected ${bounce.timer.rejected}`);
});

test("SC2-12: LapTimer events run the node's `on` lists; the timers of a scene rank each other (position)", () => {
    const source = raceScene({ laps: 1, on: [{ event: "lapCompleted", action: "sendEvent", target: "flag", params: { event: "wave" } }] });
    source.nodes.push({ id: "flag", name: "Flag", type: "Node3D" });
    source.nodes.push({ id: "race2", name: "Race2", type: "Node3D", components: { LapTimer: { racer: "rival", checkpoints: ["cp0", "cp1", "cp2", "cp3"], laps: 1 } } });
    const game = level();
    const built = start(game, source);
    const waves = [];
    built.systems.events.On("flag", "wave", () => waves.push(built.laps.steps));
    const car = built.physics.Find("car").object.transform, rival = built.physics.Find("rival").object.transform;
    const positions = [];
    for (let step = 1; step <= 60 * 18; step++) {
        const time = step * DT;
        car.position.splice(0, 3, ...rectangle(40 + 22 * time));
        rival.position.splice(0, 3, ...rectangle(45 + 20 * time));
        game.OnFixedUpdate(DT);
        if (step % 60 === 0) positions.push([built.laps.Find("race").position, built.laps.Find("race2").position]);
    }
    assert.deepEqual(built.systems.events.issues, []);
    assert.equal(waves.length, 1, "lapCompleted ran the on list once");
    // The rival starts 5 m ahead; the faster car passes it, and finishes first.
    assert.deepEqual(positions[0], [2, 1]);
    assert.deepEqual(positions.at(-1), [1, 2]);
    assert.ok(built.laps.Find("race").finished && built.laps.Find("race2").finished);
});

/* ------------------------------------------------------------------------------------------ */
/* LapTimer on Path3D progress                                                                  */
/* ------------------------------------------------------------------------------------------ */

/** A figure-eight (self-crossing at the centre, same height), starting at the top of its right loop. */
function figureEight(n = 24) {
    const points = [];
    for (let i = 0; i < n; i++) {
        const theta = Math.PI / 2 + (2 * Math.PI * i) / n;
        points.push([80 * Math.sin(theta), 0, 40 * Math.sin(theta) * Math.cos(theta)]);
    }
    return { closed: true, width: 10, points };
}

test("SC2-12: LapTimer on a Path3D (a self-crossing figure eight, an offset node): lap time vs analytic, sub-frame; sectors in order", t => {
    const PATH = figureEight();
    const offset = [10, 2, -5];
    const path = new Path3D(PATH);
    const L = path.Length();
    const s0 = -5, v0 = 25, a = 0.8;
    const at = time => s0 + v0 * time + a * time * time / 2;
    const crossing = s => (-v0 + Math.sqrt(v0 * v0 + 2 * a * (s - s0))) / a;
    const source = scene("eight", [
        { id: "track", name: "Track", type: "Path3D", transform: { position: offset }, components: { Path: PATH } },
        { id: "car", name: "Car", type: "Node3D", transform: { position: [0, 0, 0] }, components: {
            Collider: { shape: "sphere", radius: 0.5 }, RigidBody: { isKinematic: true, useGravity: false } } },
        { id: "race", name: "Race", type: "Node3D", components: { LapTimer: { racer: "car", mode: "path", path: "track", sectors: 6, laps: 3 } } },
    ]);
    const where = (time, out = [0, 0, 0]) => {
        const p = path.SampleAtDistance(((at(time) % L) + L) % L);
        return [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]];
    };
    const steps = Math.ceil(crossing(3 * L + 1) / DT) + 10;
    const { timer, log } = runRace(source, time => where(time), steps);
    const laps = log.filter(entry => entry.event === "lapCompleted");
    assert.equal(laps.length, 3);
    assert.equal(timer.finished, true);
    // Every sector boundary is passed in order: the crossing at the centre never jumps the progress.
    assert.deepEqual(log.filter(entry => entry.event === "checkpoint").map(entry => entry.payload.index), [0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5, 0]);
    assert.equal(timer.rejected, 0);
    let worst = 0;
    const errors = [];
    for (let k = 1; k <= 3; k++) {
        const analytic = crossing(k * L) - crossing((k - 1) * L);
        const error = Math.abs(laps[k - 1].payload.time - analytic) / DT;
        worst = Math.max(worst, error);
        errors.push(`lap ${k}: ${laps[k - 1].payload.time.toFixed(6)} s vs ${analytic.toFixed(6)} s (${(error * DT * 1e6).toFixed(2)} us, ${error.toExponential(1)} frames)`);
    }
    assert.ok(worst <= 1, errors.join("; "));
    t.diagnostic(`figure eight, L = ${L.toFixed(1)} m: ${errors.join("; ")}; worst ${worst.toExponential(1)} frames (crossings interpolated within the step)`);
});

test("SC2-12: LapTimer on a Path3D rejects cutting across the infield; backwards sets wrongWay", t => {
    // An oval: two 200 m straights 60 m apart. The cheat drives the bottom straight, then cuts across to the top one.
    const OVAL = { closed: true, width: 12, points: [[0, 0, 0], [100, 0, 0], [200, 0, 0], [230, 0, 30], [200, 0, 60], [100, 0, 60], [0, 0, 60], [-30, 0, 30]] };
    const path = new Path3D(OVAL);
    const L = path.Length();
    const source = scene("oval", [
        { id: "track", name: "Track", type: "Path3D", components: { Path: OVAL } },
        { id: "car", name: "Car", type: "Node3D", components: { Collider: { shape: "sphere", radius: 0.5 }, RigidBody: { isKinematic: true, useGravity: false } } },
        { id: "race", name: "Race", type: "Node3D", components: { LapTimer: { racer: "car", mode: "path", path: "track", sectors: 4, laps: 0 } } },
    ]);
    const v = 30;
    // Honest: once round from just behind the start line.
    const honest = runRace(source, time => path.SampleAtDistance(((-10 + v * time) % L + L) % L), Math.ceil((L + 20) / v / DT));
    assert.equal(honest.timer.lapsCompleted, 1);
    // Cheat: behind the start, along the bottom straight to x = 100, straight across to (100, 60), then on along the track.
    const across = 60, toCut = 110, rejoin = path.ClosestT([100, 0, 60]) * L;
    const cheat = time => {
        const d = v * time;
        if (d <= toCut) return path.SampleAtDistance(((-10 + d) % L + L) % L);
        if (d <= toCut + across) return [100, 0, d - toCut];
        return path.SampleAtDistance(rejoin + (d - toCut - across));
    };
    const cheated = runRace(source, cheat, Math.ceil((toCut + across + (L - rejoin) + 20) / v / DT));
    assert.equal(cheated.timer.started, true);
    assert.equal(cheated.timer.lapsCompleted, 0, "crossing the line after the cut is no lap");
    assert.ok(cheated.timer.progress < 0.5, `${cheated.timer.progress}`);
    // Backwards from the start line.
    const back = runRace(source, time => path.SampleAtDistance(((10 - v * time) % L + L) % L), Math.ceil(L / v / DT));
    assert.equal(back.timer.lapsCompleted, 0);
    assert.equal(back.timer.wrongWay, true);
    t.diagnostic(`oval L = ${L.toFixed(1)} m: honest lap ${honest.timer.lastLap.toFixed(3)} s (analytic ${(L / v).toFixed(3)} s); cut across 60 m of infield (saves ${(rejoin - toCut + 10 - across).toFixed(0)} m): 0 laps, progress held at ${cheated.timer.progress.toFixed(3)}; backwards: wrongWay, 0 laps`);
});

/* ------------------------------------------------------------------------------------------ */
/* Validation and cost                                                                          */
/* ------------------------------------------------------------------------------------------ */

test("SC2-12: SceneBindings reports bad bindings with their path and skips them", () => {
    const source = scene("bad", [
        { id: "car", name: "Car", type: "Node3D", components: { VehicleBody: {} } },
        { id: "hud", type: "UICanvas" },
        { id: "a", type: "UIElement", parent: "hud", components: { UIElement: {}, PropertyBinding: [
            { source: { node: "car", component: "VehicleBody", output: "warp" }, target: { component: "UIElement", property: "text" } },
            { source: { node: "ghost", component: "VehicleBody", output: "rpm" }, target: { component: "UIElement", property: "text" } },
            { source: { node: "car", component: "VehicleBody", output: "rpm" }, target: { component: "UIElement", property: "colour" } },
            { source: { node: "car", component: "LapTimer", output: "lap" }, target: { component: "UIElement", property: "text" } },
            { source: { node: "car", component: "VehicleBody", output: "rpm" }, target: { component: "UIElement", property: "value" } },
        ] } },
    ]);
    const { entries, issues } = SceneBindings.Compile(source);
    assert.equal(entries.length, 1);
    assert.deepEqual(issues.map(issue => issue.path), [
        'nodes["a"].components.PropertyBinding[0].source.output',
        'nodes["a"].components.PropertyBinding[1].source.node',
        'nodes["a"].components.PropertyBinding[2].target.property',
        'nodes["a"].components.PropertyBinding[3].source.component',
    ]);
    assert.match(issues[0].message, /publishes no output "warp" \(outputs: speedKmh, speed, rpm/);
    assert.throws(() => SceneBindings.Attach(source, { resolve: () => ({}), strict: true }), /source\.output/);
});

test("SC2-12: cost per binding per frame (200 bindings: HUD texts with format, meters, pitch maps)", t => {
    const elements = [];
    for (let i = 0; i < 200; i++) elements.push({ id: `e${i}`, settings: { kind: i % 2 ? "meter" : "text" } });
    const canvas = new UICanvas({}, { elements });
    const sources = Array.from({ length: 4 }, () => ({ speedKmh: 0, rpm: 900 }));
    const bindings = elements.map((element, i) => new PropertyBinding(i % 2
        ? { source: { component: "VehicleBody", output: "rpm" }, target: { component: "UIElement", property: "value" }, map: RPM_TO_PITCH }
        : { source: { component: "VehicleBody", output: "speedKmh" }, target: { component: "UIElement", property: "text" }, format: "{value:0} km/h" },
    { source: sources[i % 4], target: canvas.Element(element.id) }));
    const evaluate = () => { for (let i = 0; i < bindings.length; i++) bindings[i].Evaluate(); };
    const measure = (frames, change) => {
        for (let f = 0; f < 200; f++) { change(f); evaluate(); }
        const begin = process.hrtime.bigint();
        for (let f = 0; f < frames; f++) { change(f); evaluate(); }
        return Number(process.hrtime.bigint() - begin) / frames / bindings.length;
    };
    const changing = measure(2000, f => { for (const source of sources) { source.speedKmh = 100 + Math.sin(f * 0.1) * 50; source.rpm = 4000 + Math.cos(f * 0.1) * 2000; } });
    const steady = measure(2000, () => {});
    const frameMs = changing * bindings.length / 1e6;
    assert.ok(frameMs < 2, `${frameMs} ms per frame for 200 bindings`);
    t.diagnostic(`200 bindings: ${changing.toFixed(0)} ns per binding per frame when every source changes (format + write), ${steady.toFixed(0)} ns when unchanged; ${(frameMs * 1000).toFixed(1)} us per frame for all 200`);
});
