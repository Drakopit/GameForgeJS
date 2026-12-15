// CAN-01: the canonical node type registry. Every node type the Demos example scenes use is known,
// an unknown type is kept as written, and `Names()` is stable.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SceneComponents, SceneDocument, SceneNodeTypes } from "../src/core/index.js";
import { LIGHT_COMPONENT, LIGHT_NODE_TYPE, LIGHT_TYPES, NODE_COMPONENT_SCHEMAS } from "../src/3d/index.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// The node types (nodes, layers and inline prefabs) of GameForgeJS.Demos examples/*/scenes at 202691e.
const DEMO_TYPES = [
    "Node3D", "MeshInstance3D", "Light3D", "UICanvas", "UIElement",
    "Node2D", "Actor2D", "Platform2D", "Prop2D", "Area2D", "ParallaxLayer2D", "TileMap2D",
];

// Append-only: a new type goes at the end of its block, never renames or reorders these.
const NAMES = [
    "Node3D", "MeshInstance3D", "Light3D", "Camera3D", "Terrain3D", "Water3D", "Scatter3D", "Path3D", "River3D", "Waterfall3D",
    "UICanvas", "UIElement",
    "Node2D", "Actor2D", "Platform2D", "Prop2D", "Area2D", "ParallaxLayer2D", "TileMap2D",
];

/** Every `type` a scene document gives a node: its nodes, layers and inline prefabs. */
function sceneTypes(scene) {
    return [
        ...(scene.nodes ?? []).map(node => node.type),
        ...(scene.layers ?? []).map(layer => layer.type),
        ...Object.values(scene.prefabs ?? {}).map(prefab => prefab.type),
    ].filter(type => type !== undefined);
}

test("Names() is the canonical catalogue, in a stable order", () => {
    assert.deepEqual(SceneNodeTypes.Names(), NAMES);
    assert.deepEqual(SceneNodeTypes.Names(), SceneNodeTypes.Names());
    assert.ok(Object.isFrozen(SceneNodeTypes.TYPES));
});

test("every node type of the Demos example scenes is recognized", () => {
    for (const type of DEMO_TYPES) {
        assert.ok(SceneNodeTypes.Has(type), type);
        assert.equal(SceneNodeTypes.Info(type).known, true, type);
    }
});

// Also checks the live Demos checkout when it sits next to this repository (skipped in CI).
const demos = resolve(process.env.GAMEFORGE_DEMOS ?? join(root, "..", "GameForgeJS.Demos"), "examples");
test("every node type in a sibling GameForgeJS.Demos checkout is recognized", { skip: !existsSync(demos) && "no GameForgeJS.Demos checkout" }, () => {
    const unknown = new Set();
    let scenes = 0;
    for (const example of readdirSync(demos)) {
        const dir = join(demos, example, "scenes");
        if (!existsSync(dir)) continue;
        for (const file of readdirSync(dir).filter(name => name.endsWith(".gfscene.json"))) {
            scenes++;
            for (const type of sceneTypes(JSON.parse(readFileSync(join(dir, file), "utf8")))) {
                if (!SceneNodeTypes.Has(type)) unknown.add(`${example}/${file}: ${type}`);
            }
        }
    }
    assert.ok(scenes > 0);
    assert.deepEqual([...unknown], []);
});

test("an unknown type is kept as written", () => {
    assert.equal(SceneNodeTypes.Has("Spaceship3D"), false);
    assert.equal(SceneNodeTypes.Canonical("Spaceship3D"), "Spaceship3D");
    const info = SceneNodeTypes.Info("Spaceship3D");
    assert.equal(info.known, false);
    assert.equal(info.name, "Spaceship3D");
    assert.equal(info.label, "Spaceship3D");
    assert.equal(SceneNodeTypes.DisplayName({ type: "Spaceship3D" }), "Spaceship3D");
    assert.deepEqual(SceneNodeTypes.Components("Spaceship3D"), {});

    const json = { format: "gameforgejs.scene", version: 1, dimension: "3d", nodes: [{ id: "ship", type: "Spaceship3D", components: { Thruster: { power: 3 } } }] };
    const text = JSON.stringify(json, null, 2);
    const doc = new SceneDocument(JSON.parse(text), { copy: true });
    assert.equal(doc.Node("ship").type, "Spaceship3D");
    assert.equal(JSON.stringify(doc.ToJSON(), null, 2), text);
});

test("each entry is complete; categories and aliases are consistent", () => {
    const aliases = new Set();
    for (const name of SceneNodeTypes.Names()) {
        const spec = SceneNodeTypes.TYPES[name];
        assert.ok(SceneNodeTypes.CATEGORIES.includes(spec.category), `${name} category`);
        assert.ok(["2d", "3d", "any"].includes(spec.dimension), `${name} dimension`);
        for (const key of ["label", "icon", "description"]) assert.equal(typeof spec[key], "string", `${name}.${key}`);
        assert.equal(SceneNodeTypes.Canonical(name), name);
        for (const alias of spec.aliases) {
            assert.ok(!SceneNodeTypes.Names().includes(alias), `${alias} shadows a canonical name`);
            assert.ok(!aliases.has(alias), `${alias} is declared twice`);
            aliases.add(alias);
            assert.equal(SceneNodeTypes.Canonical(alias), name);
        }
        for (const component of Object.keys(spec.components)) {
            // A default component is either schema-driven or one the engine reads by name.
            assert.ok(SceneComponents.Has(component) || ["Mesh", "Material", LIGHT_COMPONENT].includes(component) || Object.hasOwn(NODE_COMPONENT_SCHEMAS, component), `${name}.${component}`);
        }
    }
    const byCategory = SceneNodeTypes.CATEGORIES.flatMap(category => SceneNodeTypes.InCategory(category));
    assert.deepEqual(byCategory.slice().sort(), SceneNodeTypes.Names().slice().sort());
});

test("default components are fresh copies over the schema defaults", () => {
    const light = SceneNodeTypes.Components(LIGHT_NODE_TYPE);
    assert.deepEqual(light, { Light: { type: "directional" } });
    light.Light.type = "spot";
    assert.deepEqual(SceneNodeTypes.Components(LIGHT_NODE_TYPE), { Light: { type: "directional" } });
    assert.deepEqual(SceneNodeTypes.Components("UICanvas"), { UICanvas: {} });
    assert.deepEqual(SceneComponents.Resolve("UICanvas", SceneNodeTypes.Components("UICanvas").UICanvas), SceneComponents.Defaults("UICanvas"));
});

test("a Light3D shows under its Light.type name", () => {
    const subtype = SceneNodeTypes.TYPES.Light3D.subtype;
    assert.deepEqual(Object.keys(subtype.names), [...LIGHT_TYPES]);
    assert.equal(SceneNodeTypes.DisplayName({ type: "Light3D" }), "DirectionalLight");
    assert.equal(SceneNodeTypes.DisplayName({ type: "Light3D", components: { Light: { type: "spot" } } }), "SpotLight");
    assert.equal(SceneNodeTypes.DisplayName({ type: "Light3D", components: { Light: { type: "point" } } }), "PointLight");
    assert.equal(SceneNodeTypes.DisplayName({ type: "Light3D", components: { Light: { type: "laser" } } }), "Light3D");
    assert.equal(SceneNodeTypes.DisplayName({ type: "MeshInstance3D" }), "MeshInstance3D");
});
