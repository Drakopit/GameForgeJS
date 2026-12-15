// ED-07: the project scripts a scene's nodes use (SceneScripts). BootstrapGame / Game import the
// scripts the loaded scenes list and register their Component classes; Level3D.BuildFromScene (and
// a 2D level through `Attach`) creates them on the nodes with the Inspector's values: constructor
// options first, then the instance's fields of the same name (vector / colour objects keep their
// type), and node references `{ "$node": id }` set to the node's live entity before any OnStart.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.Image ??= class { };
const { Component, SceneDocument, SceneEntity, SceneScripts, SceneScriptsSet, Vector3D, Level } = await import("../src/core/index.js");
const { GameObject } = await import("../src/2d/index.js");
const { Level3D, PhysicsWorld3D } = await import("../src/3d/index.js");

class Patrol extends Component {
    speed = 3;
    label = "idle";
    offset = new Vector3D(0, 0, 0);
    tint = { r: 1, g: 1, b: 1, a: 1 };
    target = null;
    constructor({ jump = 2, screen = null, ...options } = {}) {
        super(options);
        this.jump = jump;
        this.screen = screen;
        this.seen = null;
    }
    OnStart() { this.seen = { speed: this.speed, target: this.target?.name ?? null }; }
}
class Spinner extends Component { rate = 1; }
class Helper { }

const scene = (dimension, nodes, extra = {}) => ({ format: "gameforgejs.scene", version: 1, dimension, id: "s", name: "S", settings: {}, nodes, ...extra });

/** Captures console.warn / console.error while `body` runs. */
async function captured(body) {
    const warn = console.warn, error = console.error, lines = [];
    console.warn = (...args) => lines.push(["warn", args.map(String).join(" ")]);
    console.error = (...args) => lines.push(["error", args.map(String).join(" ")]);
    try { return { result: await body(), lines }; } finally { console.warn = warn; console.error = error; }
}

/** A project's importScript for Load: project-relative path -> module (the paths it was asked for in `asked`). */
const modules = (map, asked = []) => path => {
    asked.push(path);
    if (!(path in map)) return Promise.reject(new Error(`404 ${path}`));
    return Promise.resolve(map[path]);
};

test("Load imports the scripts scene and prefab nodes list (.ts as .js) and registers their components", async () => {
    SceneScripts.Clear();
    const assets = { jsons: {
        main: scene("2d", [
            { id: "a", type: "Actor2D", scripts: ["src/components/Patrol.ts"] },
            { id: "b", type: "Actor2D", scripts: ["src/components/Missing.js"] },
        ], { prefabs: { enemy: { type: "Actor2D", scripts: ["src/components/Spinner.js"] } } }),
        crate: { format: "gameforgejs.prefab", version: 1, dimension: "2d", id: "crate", nodes: [{ id: "root", type: "Actor2D", scripts: ["src/components/Spinner.js"] }] },
        data: { format: "other", nodes: [{ scripts: ["src/never.js"] }] },
    } };
    assert.deepEqual(SceneScripts.Paths(assets).sort(), ["src/components/Missing.js", "src/components/Patrol.ts", "src/components/Spinner.js"]);
    const asked = [];
    const { lines } = await captured(() => SceneScripts.Load(assets, modules({
        "src/components/Patrol.js": { Patrol, Helper, VALUE: 1 },
        "src/components/Spinner.js": { default: Spinner },
    }, asked)));
    assert.deepEqual(asked.sort(), ["src/components/Missing.js", "src/components/Patrol.js", "src/components/Spinner.js"], "a .ts script is asked for as its .js, each once");
    assert.equal(SceneScripts.Get("Patrol"), Patrol);
    assert.equal(SceneScripts.Get("Spinner"), Spinner);
    assert.equal(SceneScripts.Get("Helper"), null, "only Component subclasses");
    assert.deepEqual(SceneScripts.Exports("src/components/Patrol.ts"), ["Patrol"]);
    assert.deepEqual(SceneScripts.Exports("src/components/Missing.js"), []);
    assert.equal(lines.length, 1);
    assert.match(lines[0][1], /Script src\/components\/Missing\.js could not be loaded/);
});

test("Attach: constructor options, then same-named fields; vectors / colours keep their type; extra options go to the constructor only", () => {
    SceneScripts.Clear();
    SceneScripts.Register(Patrol, Spinner);
    const doc = new SceneDocument(scene("3d", [
        { id: "hero", name: "Hero", type: "Node3D", components: { Patrol: { speed: 7, jump: 5, label: "run", offset: [1, 2, 3], tint: [0.5, 0.25, 0, 1], screen: "scene" } } },
        { id: "spin", name: "Spin", type: "Node3D", components: { Spinner: { rate: 4 } } },
        { id: "plain", type: "Node3D", components: { Unknown: { x: 1 } } },
    ]), { prefabs: {} });
    const level = new Level();
    const screen = { id: "screen" };
    const set = SceneScripts.Attach(level, doc, { options: name => (name === "Patrol" ? { screen } : null) });
    assert.ok(set instanceof SceneScriptsSet);
    assert.deepEqual([...set.entities.keys()], ["hero", "spin"], "only nodes with components get an entity");
    const hero = set.Find("hero");
    assert.ok(hero instanceof SceneEntity);
    assert.equal(hero.name, "Hero");
    assert.equal(hero.nodeId, "hero");
    assert.ok(level.entities.includes(hero));
    const patrol = hero.GetComponent(Patrol);
    assert.equal(patrol.speed, 7);
    assert.equal(patrol.jump, 5, "a constructor option");
    assert.equal(patrol.label, "run");
    assert.ok(patrol.offset instanceof Vector3D, "a Vector3D field stays a Vector3D");
    assert.deepEqual([patrol.offset.x, patrol.offset.y, patrol.offset.z], [1, 2, 3]);
    assert.deepEqual(patrol.tint, { r: 0.5, g: 0.25, b: 0, a: 1 });
    assert.equal(patrol.screen, screen, "an extra option wins over the scene value and is not reassigned");
    assert.equal(patrol.owner, hero);
    assert.equal(set.Find("spin").GetComponent("Spinner").rate, 4);
    assert.equal(set.components.length, 2);
    assert.equal(SceneScripts.Attach(new Level(), doc, { skip: ["Patrol"] }).Find("hero"), null, "skip: the level creates it itself");
});

test("Attach: a { $node } reference is the node's live entity before OnStart; a missing node gives null and a warning", async () => {
    SceneScripts.Clear();
    SceneScripts.Register(Patrol);
    const doc = new SceneDocument(scene("3d", [
        { id: "guard", name: "Guard", type: "Node3D", components: { Patrol: { target: { $node: "door" } } } },
        { id: "door", name: "Door", type: "Node3D" },
        { id: "lost", type: "Node3D", components: { Patrol: { target: { $node: "nowhere" } } } },
    ]), { prefabs: {} });
    const level = new Level();
    const objects = { door: { meshes: ["door-mesh"] } };
    const { result: set, lines } = await captured(() => SceneScripts.Attach(level, doc, { object: node => objects[node.id] ?? null }));
    const guard = set.Find("guard").GetComponent(Patrol);
    const door = set.Find("door");
    assert.ok(door, "a referenced node gets an entity even without components");
    assert.equal(guard.target, door);
    assert.equal(door.object, objects.door);
    assert.equal(door.mesh, "door-mesh");
    assert.equal(set.Find("lost").GetComponent(Patrol).target, null);
    assert.deepEqual(lines, [["warn", '[GameForgeJS] Patrol.target: no node "nowhere" in the scene.']]);
    level.OnStart({});
    assert.deepEqual(guard.seen, { speed: 3, target: "Door" }, "resolved before OnStart");
});

test("Attach in a 2D level: scripts go on the level's own GameObjects, references too", () => {
    SceneScripts.Clear();
    SceneScripts.Register(Patrol);
    const doc = new SceneDocument(scene("2d", [
        { id: "player", name: "Player", type: "Actor2D", transform: { position: [10, 20] }, components: { Patrol: { speed: 9, target: { $node: "goal" } } } },
        { id: "goal", name: "Goal", type: "Area2D" },
    ]), { prefabs: {} });
    const level = new Level();
    const entities = new Map(doc.Nodes().map(node => {
        const entity = new GameObject();
        entity.name = node.name;
        return [node.id, level.AddEntity(entity)];
    }));
    const set = SceneScripts.Attach(level, doc, { entity: node => entities.get(node.id) });
    assert.equal(set.Find("player"), entities.get("player"));
    assert.equal(level.entities.length, 2, "no extra entity");
    const patrol = entities.get("player").GetComponent(Patrol);
    assert.equal(patrol.speed, 9);
    assert.equal(patrol.target, entities.get("goal"));
    assert.equal(entities.get("goal").nodeId, "goal");
    level.OnStart({});
    assert.deepEqual(patrol.seen, { speed: 9, target: "Goal" });
});

test("Level3D.BuildFromScene attaches the scene's scripts (scripts / sceneScripts), with the node's built object", () => {
    SceneScripts.Clear();
    SceneScripts.Register(Patrol);
    const level = new Level3D();
    level.physics = new PhysicsWorld3D();
    level.context = {
        services: { get: () => null },
        assets: { jsons: {}, audios: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null },
    };
    const built = level.BuildFromScene(scene("3d", [
        { id: "ball", name: "Ball", type: "Mesh3D", components: { Mesh: { primitive: "sphere" }, Patrol: { speed: 2, target: { $node: "pivot" } } } },
        { id: "pivot", name: "Pivot", type: "Node3D" },
    ]));
    assert.equal(built.scripts, level.sceneScripts);
    const ball = built.scripts.Find("ball");
    assert.equal(ball.GetComponent(Patrol).speed, 2);
    assert.equal(ball.object, built.nodes.get("ball"));
    assert.ok(ball.mesh, "the node's first mesh");
    assert.equal(ball.GetComponent(Patrol).target, built.scripts.Find("pivot"));
    assert.ok(level.entities.includes(ball));
});

test("Load without the project's importScript loads nothing (the engine never builds an import path itself)", async () => {
    SceneScripts.Clear();
    const assets = { jsons: { s: scene("2d", [{ id: "a", type: "Actor2D", scripts: ["src/A.js"] }]) } };
    const { lines } = await captured(() => SceneScripts.Load(assets));
    assert.deepEqual(lines, []);
    assert.deepEqual(SceneScripts.Exports("src/A.js"), []);
    // Loaded later with one, it is imported then.
    await SceneScripts.Load(assets, modules({ "src/A.js": { Spinner } }));
    assert.deepEqual(SceneScripts.Exports("src/A.js"), ["Spinner"]);
});

test("createGame loads the scripts its scenes list with importScript before beforeStart", async () => {
    SceneScripts.Clear();
    const level = new Level();
    let registered = null;
    const game = (await import("../src/core/index.js")).createGame({
        levels: [level], requestFrame: () => 1, cancelFrame: () => { },
        importScript: path => import(new URL(path, new URL("./fixtures/scene-scripts/", import.meta.url)).href),
        beforeStart: () => { registered = SceneScripts.Get("Mover"); },
    });
    game.context.assets.jsons.main_scene = scene("2d", [{ id: "a", type: "Actor2D", scripts: ["src/components/Mover.ts"] }]);
    await game.start();
    assert.equal(registered?.name, "Mover");
    assert.deepEqual(SceneScripts.Exports("src/components/Mover.ts"), ["Mover"]);
    await game.dispose();
});
