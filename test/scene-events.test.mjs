// CAN-09: the Event → Action runtime. `SceneActions` is the extensible registry of declarative
// actions (schema per action, in the SceneComponents field format); any component may carry an
// `on` list; `SceneEvents` runs them (fixed order, FIFO `sendEvent` between nodes, game-time
// `delay`) and reports unknown actions with their path. Acceptance: a scripted 10 s track with 3
// trigger volumes fires the expected sequence of actions, with an identical log on every run.
import test from "node:test";
import assert from "node:assert/strict";
import { Level3D, PhysicsWorld3D, SphereCollider3D } from "../src/3d/index.js";
import { SceneActions, SceneComponents, SceneDocument, SceneEvents, SceneSystems } from "../src/core/index.js";

const DT = 1 / 60;

const scene = (nodes, dimension = "3d") => ({ format: "gameforgejs.scene", version: 1, dimension, id: "events", name: "Events", settings: {}, nodes });
const group = (id, on, extra = {}) => ({ id, name: id, type: "Node3D", transform: { position: [0, 0, 0] }, components: on ? { Events: { on } } : {}, ...extra });

/** A runtime with a log, quiet unless a test wants its warnings. */
function runtime(nodes, options = {}) {
    return new SceneEvents(scene(nodes), { log: true, ...options });
}

/** Runs `body` with console.warn captured. */
function quiet(body) {
    const warn = console.warn, warnings = [];
    console.warn = message => warnings.push(String(message));
    try { return { result: body(), warnings }; } finally { console.warn = warn; }
}

const brief = log => log.map(entry => `${entry.node}:${entry.event}->${entry.action}(${entry.target ?? "-"})`);

test("SceneActions: built-ins and their schemas in the SceneComponents field format", () => {
    assert.deepEqual(SceneActions.Names().slice(0, 6), ["sendEvent", "playVfx", "playAudio", "showText", "setEnabled", "loadScene"]);
    for (const [name, schema] of Object.entries(SceneActions.Schemas())) {
        assert.equal(typeof schema.label, "string", name);
        assert.ok(schema.target === "node" || schema.target === "none", name);
        for (const item of schema.fields) {
            assert.equal(typeof item.key, "string", `${name}.${item.key}`);
            assert.equal(typeof item.type, "string", `${name}.${item.key}`);
            assert.ok("default" in item, `${name}.${item.key}`);
            assert.ok(Object.isFrozen(item));
        }
        // Defaults resolve, and are plain JSON.
        assert.deepEqual(JSON.parse(JSON.stringify(SceneActions.Resolve(name))), SceneActions.Resolve(name));
    }
    assert.equal(SceneActions.Schema("loadScene")?.target, "none");
    assert.equal(SceneActions.Schema("nope"), null);
    const handler = SceneActions.HandlerSchema();
    assert.deepEqual(handler.fields.map(item => item.key), ["event", "action", "target", "params", "delay"]);
    assert.deepEqual(handler.fields.find(item => item.key === "action")?.options, SceneActions.Names());
    assert.deepEqual(SceneComponents.ResolveFields(handler.fields, { event: "enter", action: "playAudio", delay: -3 }),
        { event: "enter", action: "playAudio", target: "", params: {}, delay: 0 });
    assert.deepEqual(SceneActions.Resolve("showText", { text: "Hi", duration: -1 }), { text: "Hi", duration: 0 });
});

test("SceneActions: Register / Unregister a game's action; bad names and duplicates throw", () => {
    const seen = [];
    SceneActions.Register("test.addScore", {
        label: "Add score", target: "none",
        fields: [{ key: "points", type: "number", min: 0, step: 1, default: 1 }],
        run: (context, params) => seen.push({ node: context.node.id, target: context.target, payload: context.event.payload, points: params.points }),
    });
    try {
        assert.ok(SceneActions.Has("test.addScore"));
        assert.ok(SceneActions.HandlerSchema().fields.find(item => item.key === "action")?.options.includes("test.addScore"));
        assert.throws(() => SceneActions.Register("test.addScore", { run() {} }), /already registered/);
        assert.throws(() => SceneActions.Register("1bad", { run() {} }), /invalid action name/);
        assert.throws(() => SceneActions.Register("noRun", /** @type {any} */ ({})), /run\(context, params\)/);
        const events = runtime([group("coin", [{ event: "collect", action: "test.addScore", params: { points: 5 } }])]);
        events.Emit("coin", "collect", { by: "player" });
        assert.deepEqual(seen, [{ node: "coin", target: null, payload: { by: "player" }, points: 5 }]);
    } finally {
        SceneActions.Unregister("test.addScore");
    }
    assert.equal(SceneActions.Has("test.addScore"), false);
});

test("SceneEvents: unknown actions and malformed entries are reported with their path and skipped", () => {
    const nodes = [
        group("a", [
            { event: "start", action: "explode" },
            { event: "start", action: "sendEvent", target: "b", params: { event: "ping" } },
            { event: "", action: "playAudio" },
            { event: "start", action: "playAudio", target: "ghost" },
            { event: "start", action: "sendEvent", params: {} },
            { event: "start", action: "setEnabled", delay: -1 },
            "nope",
        ]),
        group("b", null, { components: { Collider: { shape: "box", on: { event: "enter" } } } }),
    ];
    const { issues } = SceneEvents.Compile(scene(nodes));
    assert.deepEqual(issues.map(issue => issue.path), [
        'nodes["a"].components.Events.on[0].action',
        'nodes["a"].components.Events.on[2].event',
        'nodes["a"].components.Events.on[3].target',
        'nodes["a"].components.Events.on[4]',
        'nodes["a"].components.Events.on[5].delay',
        'nodes["a"].components.Events.on[6]',
        'nodes["b"].components.Collider.on',
    ]);
    assert.match(issues[0].message, /unknown action "explode" \(registered: sendEvent, playVfx, playAudio, showText, setEnabled, loadScene/);
    assert.match(issues[2].message, /no node with id or name "ghost"/);
    assert.match(issues[3].message, /params\.event/);

    // Not strict: warns, keeps the valid entry, and the scene runs.
    const { result: events, warnings } = quiet(() => runtime(nodes));
    assert.equal(warnings.length, 7);
    assert.match(warnings[0], /nodes\["a"\]\.components\.Events\.on\[0\]\.action: unknown action "explode"/);
    assert.equal(events.Handlers("a").length, 1);
    events.Start();
    assert.deepEqual(brief(events.log), ["a:start->sendEvent(b)"]);

    // Strict: throws with the path.
    assert.throws(() => runtime(nodes, { strict: true }), /SceneEvents: nodes\["a"\]\.components\.Events\.on\[0\]\.action: unknown action "explode"/);
    // An action unregistered after the scene loaded is reported when it would run.
    SceneActions.Register("test.temp", { label: "Temp", run() {} });
    const late = runtime([group("c", [{ event: "go", action: "test.temp" }])]);
    SceneActions.Unregister("test.temp");
    const run = quiet(() => late.Emit("c", "go"));
    assert.match(run.warnings[0], /nodes\["c"\]\.components\.Events\.on\[0\]\.action: unknown action "test\.temp"/);
});

test("SceneEvents: fixed order (node, component, list) and FIFO sendEvent, never recursive", () => {
    const nodes = [
        { ...group("a", null), components: {
            First: { on: [{ event: "start", action: "sendEvent", target: "b", params: { event: "hello" } }, { event: "start", action: "setEnabled", target: "c", params: { enabled: true } }] },
            Second: { on: [{ event: "start", action: "sendEvent", target: "c", params: { event: "hello" } }] },
        } },
        group("b", [{ event: "hello", action: "sendEvent", target: "c", params: { event: "fromB" } }, { event: "start", action: "setEnabled", params: { enabled: true } }]),
        group("c", [{ event: "hello", action: "setEnabled", params: { enabled: true } }, { event: "fromB", action: "setEnabled", params: { enabled: true } }]),
    ];
    const events = runtime(nodes);
    events.Start();
    // Exact order: starts are queued for a, b, c up front; a's handlers queue b.hello, c.hello behind them.
    assert.deepEqual(brief(events.log), [
        "a:start->sendEvent(b)", "a:start->setEnabled(c)", "a:start->sendEvent(c)",
        "b:start->setEnabled(b)",
        "b:hello->sendEvent(c)",
        "c:hello->setEnabled(c)",
        "c:fromB->setEnabled(c)",
    ]);
    assert.deepEqual(events.log.filter(entry => entry.event === "hello").map(entry => entry.source), ["a", "a"]);
    assert.deepEqual(events.log.find(entry => entry.event === "fromB")?.source, "b");
    // Start runs once.
    events.Start();
    assert.equal(events.log.length, 7);
});

test("SceneEvents: an event loop is cut after MAX_EVENTS with a clear report", () => {
    const nodes = [
        group("ping", [{ event: "ball", action: "sendEvent", target: "pong", params: { event: "ball" } }]),
        group("pong", [{ event: "ball", action: "sendEvent", target: "ping", params: { event: "ball" } }]),
    ];
    const events = runtime(nodes);
    const { warnings } = quiet(() => events.Emit("ping", "ball"));
    assert.equal(events.log.length, SceneEvents.MAX_EVENTS);
    assert.match(warnings[0], /more than 1000 events in one dispatch, the rest dropped \(an event loop\?/);
    // The runtime still works afterwards.
    events.Emit("ping", "ball");
    assert.equal(events.log.length, 2 * SceneEvents.MAX_EVENTS);
    assert.throws(() => runtime(nodes, { strict: true }).Emit("ping", "ball"), /event loop/);
});

test("SceneEvents: delay counts game time (OnUpdate), same due time keeps the order", () => {
    const events = runtime([
        group("a", [
            { event: "go", action: "sendEvent", target: "b", params: { event: "late" }, delay: 0.5 },
            { event: "go", action: "sendEvent", target: "b", params: { event: "early" }, delay: 0.25 },
            { event: "go", action: "sendEvent", target: "b", params: { event: "same" }, delay: 0.5 },
        ]),
        group("b", [{ event: "late", action: "setEnabled" }, { event: "early", action: "setEnabled" }, { event: "same", action: "setEnabled" }]),
    ]);
    events.Emit("a", "go");
    assert.equal(events.log.length, 0);
    for (let step = 0; step < 14; step++) events.OnUpdate(DT); // 0.2333 s
    assert.equal(events.log.length, 0);
    events.OnUpdate(DT); // 0.25 s
    assert.deepEqual(brief(events.log), ["a:go->sendEvent(b)", "b:early->setEnabled(b)"]);
    for (let step = 0; step < 15; step++) events.OnUpdate(DT); // 0.5 s
    assert.deepEqual(brief(events.log).slice(2), ["a:go->sendEvent(b)", "b:late->setEnabled(b)", "a:go->sendEvent(b)", "b:same->setEnabled(b)"]);
    assert.deepEqual(events.log.map(entry => entry.time), [0.25, 0.25, 0.5, 0.5, 0.5, 0.5]);
});

test("SceneEvents: setEnabled mutes a node, hides its UI and stops its systems; showText hides after duration", () => {
    const stopped = [];
    const canvas = { visible: true, SetVisible(value) { this.visible = value; }, elements: {}, Element(id) { return this.elements[id] ?? null; } };
    const element = { settings: { text: "", visible: false }, Set(key, value) { if (typeof key === "object") Object.assign(this.settings, key); else this.settings[key] = value; } };
    canvas.elements.msg = element;
    const systems = { Find: id => ({ hud: { canvas }, fx: { effect: { Stop: () => stopped.push("fx") }, audio: { Stop: () => stopped.push("fx.audio") } } })[id] ?? {} };
    const meshes = [{ visible: true }, { visible: true }];
    const events = runtime([
        { id: "hud", name: "HUD", type: "UICanvas", components: { UICanvas: {} } },
        { id: "msg", name: "Message", type: "UIElement", parent: "hud", components: { UIElement: { kind: "text" } } },
        group("fx", [{ event: "poke", action: "showText", target: "Message", params: { text: "Poked", duration: 1 } }]),
        group("switch", [
            { event: "off", action: "setEnabled", target: "fx", params: { enabled: false } },
            { event: "on", action: "setEnabled", target: "fx", params: { enabled: true } },
            { event: "hideHud", action: "setEnabled", target: "hud", params: { enabled: false } },
        ]),
    ], { systems, target: node => (node.id === "fx" ? { meshes } : null) });
    events.Emit("fx", "poke");
    assert.deepEqual(element.settings, { text: "Poked", visible: true });
    for (let step = 0; step < 30; step++) events.OnUpdate(DT);
    events.Emit("fx", "poke"); // a second showText cancels the first hide
    for (let step = 0; step < 45; step++) events.OnUpdate(DT); // 1.25 s: the first hide is due, but cancelled
    assert.equal(element.settings.visible, true);
    for (let step = 0; step < 15; step++) events.OnUpdate(DT); // 1.5 s
    assert.equal(element.settings.visible, false);

    events.Emit("switch", "off");
    assert.equal(events.IsEnabled("fx"), false);
    assert.deepEqual(stopped, ["fx", "fx.audio"]);
    assert.deepEqual(meshes.map(mesh => mesh.visible), [false, false]);
    const before = events.log.length;
    events.Emit("fx", "poke");
    assert.equal(events.log.length, before, "a disabled node ignores events");
    events.Emit("switch", "on");
    assert.equal(events.IsEnabled("fx"), true);
    assert.deepEqual(meshes.map(mesh => mesh.visible), [true, true]);
    events.Emit("switch", "hideHud");
    assert.equal(canvas.visible, false);
    // A UIElement node toggles its element.
    events.SetEnabled("msg", true);
    assert.equal(element.settings.visible, true);
});

test("SceneEvents: on lists are plain component data: the scene round-trips byte for byte", () => {
    const json = scene([
        group("gate", null, { components: { Collider: { shape: "box", isTrigger: true, on: [{ event: "enter", action: "playAudio", target: "gate", params: {}, delay: 0 }] } } }),
    ]);
    const text = JSON.stringify(json, null, 2);
    const doc = new SceneDocument(JSON.parse(text), { copy: true });
    assert.equal(JSON.stringify(doc.ToJSON(), null, 2), text);
    assert.deepEqual(SceneEvents.Compile(doc).issues, []);
});

test("SceneSystems.Attach: systems.events runs the on lists; added to the level only when a node has one", () => {
    const added = [];
    const level = { AddEntity: entity => added.push(entity) };
    const none = SceneSystems.Attach(level, scene([group("a", null)]));
    assert.ok(none.events instanceof SceneEvents);
    assert.equal(none.events.active, false);
    assert.equal(added.length, 0);
    const some = SceneSystems.Attach(level, scene([group("a", [{ event: "start", action: "loadScene", params: { scene: "next" } }])]));
    assert.deepEqual(added, [some.events]);
    assert.equal(some.events.level, level);
});

// --- Acceptance: a 10 s track with 3 triggers --------------------------------------------------

const TRACK = scene([
    { id: "hud", name: "HUD", type: "UICanvas", components: { UICanvas: {} } },
    { id: "msg", name: "Message", type: "UIElement", parent: "hud", components: { UIElement: { kind: "text", visible: false } } },
    { id: "chime", name: "Chime", type: "Node3D", transform: { position: [20, 0, 0] }, components: { AudioSource: { clip: "chime", playOnStart: false } } },
    { id: "sparks", name: "Sparks", type: "Node3D", transform: { position: [50, 0, 0] }, components: { ParticleEmitter: { playOnStart: false, loop: false, seed: 7 } } },
    { id: "car", name: "Car", type: "Node3D", transform: { position: [0, 0, 0] }, components: { Events: { on: [
        { event: "start", action: "showText", target: "Message", params: { text: "Go!", duration: 1 } },
    ] } } },
    { id: "cp1", name: "Checkpoint 1", type: "Node3D", transform: { position: [20.2, 0, 0] }, components: { Collider: { shape: "box", size: [2, 4, 10], isTrigger: true, on: [
        { event: "enter", action: "playAudio", target: "chime" },
        { event: "enter", action: "showText", target: "msg", params: { text: "Checkpoint 1", duration: 2 } },
        { event: "enter", action: "setEnabled", params: { enabled: false } },
    ] } } },
    { id: "cp2", name: "Checkpoint 2", type: "Node3D", transform: { position: [50.2, 0, 0] }, components: { Collider: { shape: "box", size: [2, 4, 10], isTrigger: true, on: [
        { event: "enter", action: "playVfx", target: "sparks" },
        { event: "enter", action: "sendEvent", target: "gate", params: { event: "open" }, delay: 0.5 },
        { event: "exit", action: "showText", target: "msg", params: { text: "Checkpoint 2", duration: 2 } },
    ] } } },
    { id: "gate", name: "Gate", type: "Node3D", transform: { position: [70, 0, 0] }, components: { Events: { on: [
        { event: "start", action: "setEnabled", target: "finish", params: { enabled: false } },
        { event: "open", action: "setEnabled", target: "finish", params: { enabled: true } },
        { event: "open", action: "playAudio", target: "chime" },
    ] } } },
    { id: "finish", name: "Finish", type: "Node3D", transform: { position: [90.2, 0, 0] }, components: { Collider: { shape: "box", size: [2, 4, 10], isTrigger: true, on: [
        { event: "enter", action: "showText", target: "msg", params: { text: "Finish!" } },
        { event: "enter", action: "loadScene", params: { scene: "podium", params: { from: "track" } } },
    ] } } },
]);

/**
 * Drives a car 10 m/s along +x for 10 s at 60 Hz through a Level3D built from TRACK. The trigger
 * volumes are the scene's `isTrigger` Colliders; the overlap check below is what SC1-29's
 * `Trigger` will do (enter/exit to the node's `on` list).
 */
function driveTrack() {
    const plays = [], loads = [];
    const audio = { PlaySound: () => { plays.push("sound"); return { Stop() {} }; } };
    const level = new Level3D();
    level.physics = new PhysicsWorld3D();
    level.context = {
        services: { get: name => (name === "audio" ? audio : null) },
        scenes: { Load: (target, params) => { loads.push({ target, params }); return level; } },
        assets: { jsons: {}, audios: { chime: {} }, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null },
    };
    const { systems, physics } = level.BuildFromScene(TRACK);
    const events = systems.events;
    events.log = [];
    const sparks = systems.Find("sparks").emitter, restart = sparks.Restart.bind(sparks), bursts = [];
    sparks.Restart = () => { restart(); bursts.push(sparks.playing); };
    // Level3D.OnStart opens the screens (DOM); start the entities as Level.OnStart does.
    for (const entity of level.entities) level.StartEntity(entity);
    const element = events.UIElement("msg");
    const car = new SphereCollider3D({ radius: 0.5 });
    const nodeOf = new Map(physics.bodies.map(body => [body, [...physics.byId].find(([, value]) => value === body)?.[0]]));
    let inside = new Set();
    const texts = [];
    for (let step = 1; step <= 600; step++) {
        const position = [10 * step * DT, 0, 0];
        level.OnFixedUpdate(DT);
        const now = new Set(level.physics.Contacts(car, { position }, { includeTriggers: true }).map(hit => nodeOf.get(hit.body)));
        for (const id of [...physics.byId.keys()]) {
            if (now.has(id) && !inside.has(id)) events.Emit(id, "enter", { other: "car" });
            if (!now.has(id) && inside.has(id)) events.Emit(id, "exit", { other: "car" });
        }
        inside = now;
        level.OnUpdate(DT);
        const shown = element.settings.visible ? element.settings.text : "";
        if (texts.at(-1) !== shown) texts.push(shown);
    }
    return { log: events.log, plays, loads, texts, bursts, issues: events.issues };
}

test("CAN-09 acceptance: a 10 s track with 3 triggers fires the expected actions, with an identical log", () => {
    const first = driveTrack();
    assert.deepEqual(first.issues, []);
    assert.deepEqual(brief(first.log), [
        "car:start->showText(msg)",
        "gate:start->setEnabled(finish)",
        "cp1:enter->playAudio(chime)",
        "cp1:enter->showText(msg)",
        "cp1:enter->setEnabled(cp1)",
        "cp2:enter->playVfx(sparks)",
        "cp2:exit->showText(msg)",
        "cp2:enter->sendEvent(gate)", // delay 0.5: logged when it runs, after the exit
        "gate:open->setEnabled(finish)",
        "gate:open->playAudio(chime)",
        "finish:enter->showText(msg)",
        "finish:enter->loadScene(-)",
    ]);
    // Times (game seconds): the car's sphere (r 0.5) meets a 2 m box centred at x when 10 t >= x - 1.5.
    const at = (node, event, action) => first.log.find(entry => entry.node === node && entry.event === event && entry.action === action)?.time;
    const near = (value, expected) => assert.ok(Math.abs(value - expected) <= DT + 1e-9, `${value} vs ${expected}`);
    near(at("cp1", "enter", "playAudio"), 1.87);
    near(at("cp2", "enter", "playVfx"), 4.87);
    near(at("gate", "open", "setEnabled"), 5.37);
    near(at("cp2", "exit", "showText"), 5.17);
    near(at("finish", "enter", "showText"), 8.87);
    assert.deepEqual(first.plays, ["sound", "sound"]);
    assert.deepEqual(first.bursts, [true]);
    assert.deepEqual(first.loads, [{ target: "podium", params: { from: "track" } }]);
    assert.deepEqual(first.texts, ["Go!", "", "Checkpoint 1", "", "Checkpoint 2", "", "Finish!"]);

    const second = driveTrack();
    assert.equal(JSON.stringify(second.log), JSON.stringify(first.log), "identical log");
    assert.deepEqual(second.texts, first.texts);
});
