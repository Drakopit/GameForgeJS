// SC1-11: the canonical Scatter3D node. Packed Float32 instances (a `data` sidecar or inline
// base64), one InstancedMesh per variant part, wind / alpha test / shadows on every part,
// exclude[] areas, and the scene pipeline (SceneDocument -> SceneManifest3D) with primitive,
// model-less prefab and missing-data cases.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    Scatter3D, SCATTER_NODE_TYPE, SCATTER_COMPONENT, SCATTER_STRIDE, SCATTER_EXTENDED_STRIDE, SCATTER_LAYOUTS, SceneManifest3D, WebGL3DRenderer, Scene3D,
    PerspectiveCamera, DirectionalLight, StandardMaterial, PrimitiveMesh, InstancedMesh, Transform3D,
} from "../src/3d/index.js";
import { AssetManager, SceneComponents, SceneDocument, SceneNodeTypes } from "../src/core/index.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

/* Fixtures ---------------------------------------------------------------------------------- */

/** mulberry32: a seeded 0..1 stream (integer arithmetic: the same values everywhere). */
function random(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** `count` packed instances over a `size`² square from a seed, `variants` variants. */
function instances(count, seed, { size = 200, variants = 2 } = {}) {
    const next = random(seed), data = new Float32Array(count * SCATTER_STRIDE);
    for (let index = 0; index < count; index++) {
        const o = index * SCATTER_STRIDE;
        data[o] = (next() - 0.5) * size; data[o + 1] = next() * 2; data[o + 2] = (next() - 0.5) * size;
        data[o + 3] = next() * Math.PI * 2; data[o + 4] = 0.5 + next();
        data[o + 5] = (next() - 0.5) * 0.4; data[o + 6] = (next() - 0.5) * 0.4;
        data[o + 7] = Math.floor(next() * variants);
    }
    return data;
}

const part = (geometry, matrix = undefined) => ({ geometry, material: new StandardMaterial({ albedoColor: [0.2, 0.6, 0.2] }), ...(matrix ? { matrix } : {}) });
/** Two variants: a tree (a trunk and a crown 1.5 up: two parts) and a rock (one part). */
function variants() {
    return [
        { parts: [part(PrimitiveMesh.Cube(0.3)), part(PrimitiveMesh.Sphere(1), new Transform3D({ position: [0, 1.5, 0] }).GetMatrix())] },
        { parts: [part(PrimitiveMesh.Sphere(0.5))] },
    ];
}

const sha = typed => createHash("sha256").update(Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength)).digest("hex");

function render(meshes, { shadows = false } = {}) {
    const gl = RecordingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: shadows }));
    for (const mesh of meshes) scene.Add(mesh);
    renderer.Render(scene, new PerspectiveCamera({ position: [0, 120, 160], target: [0, 0, 0], far: 1000, aspect: 16 / 9 }));
    return renderer;
}

/* Schema and packed data ------------------------------------------------------------------- */

test("Scatter3D: the Scatter component schema is in the SceneComponents format; the node type creates it", () => {
    const keys = Scatter3D.schema.fields.map(field => field.key);
    assert.deepEqual(keys, ["variants", "instances", "inline", "layout", "seed", "rules", "wind", "alphaTest", "castShadow", "receiveShadow", "cull", "lodHysteresis", "exclude"]);
    for (const field of Scatter3D.schema.fields) assert.ok(["json", "string", "number", "boolean", "select"].includes(field.type), field.key);
    assert.equal(Scatter3D.Resolve().layout, "basic");
    assert.deepEqual(Scatter3D.Resolve().rules, []);
    assert.equal(Scatter3D.schema.fields.find(field => field.key === "instances").resource, "data");
    const resolved = Scatter3D.Resolve({ alphaTest: 3, castShadow: 0 });
    assert.equal(resolved.alphaTest, 1);
    assert.equal(resolved.castShadow, false);
    assert.deepEqual(resolved.exclude, []);
    assert.deepEqual(SceneComponents.ResolveFields(Scatter3D.schema.fields, {}), Scatter3D.Resolve());
    assert.equal(SCATTER_NODE_TYPE, "Scatter3D");
    assert.deepEqual(SceneNodeTypes.Components(SCATTER_NODE_TYPE), { [SCATTER_COMPONENT]: {} });
});

test("Scatter3D.Instances: Float32 little-endian bytes, base64 and arrays read the same; Encode and Hash are stable", () => {
    const data = instances(37, 5);
    const bytes = Scatter3D.Encode(data);
    assert.equal(bytes.byteLength, 37 * SCATTER_STRIDE * 4);
    const view = new DataView(bytes);
    assert.equal(view.getFloat32(4, true), data[1], "little-endian");
    assert.deepEqual(Scatter3D.Instances(bytes), data);
    assert.deepEqual(Scatter3D.Instances(new Uint8Array(bytes)), data);
    assert.deepEqual(Scatter3D.Instances(Scatter3D.EncodeBase64(data)), data);
    assert.equal(Scatter3D.EncodeBase64(data), Buffer.from(bytes).toString("base64"), "standard base64");
    assert.deepEqual(Scatter3D.Instances([...data]), data);
    assert.equal(Scatter3D.Instances(null).length, 0);
    assert.throws(() => Scatter3D.Instances(new ArrayBuffer(6)), /whole number/);
    assert.throws(() => Scatter3D.Instances(new Float32Array(9)), /8-value instances/);
    // Same seed = same bytes = same hash; another seed differs.
    assert.equal(Scatter3D.Hash(instances(1000, 9)), Scatter3D.Hash(instances(1000, 9)));
    assert.notEqual(Scatter3D.Hash(instances(1000, 9)), Scatter3D.Hash(instances(1000, 10)));
    assert.match(Scatter3D.Hash(data), /^[0-9a-f]{8}$/);
});

test("Scatter3D.InstanceMatrix: translate, tilt the up axis to (upX, upZ), yaw about it, scale", () => {
    const apply = (m, v, w = 0) => [0, 1, 2].map(r => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * w);
    const close = (a, b, message) => a.forEach((value, k) => assert.ok(Math.abs(value - b[k]) < 1e-5, `${message}: ${a} vs ${b}`));
    // Upright, no yaw: a pure scale and translation.
    close([...Scatter3D.InstanceMatrix([1, 2, 3, 0, 2, 0, 0, 0], 0)], [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1], "identity");
    // Yaw only: +x turns towards -z by a positive yaw (right-handed about +y).
    close(apply(Scatter3D.InstanceMatrix([0, 0, 0, Math.PI / 2, 1, 0, 0, 0], 0), [1, 0, 0]), [0, 0, -1], "yaw");
    // Tilted: +y goes to the stored up axis whatever the yaw; the basis stays orthonormal x scale.
    const up = [0.3, Math.sqrt(1 - 0.09 - 0.16), -0.4];
    for (const yaw of [0, 1, 2.5, -2]) {
        const m = Scatter3D.InstanceMatrix([5, 0, 5, yaw, 1.5, up[0], up[2], 0], 0);
        close(apply(m, [0, 1, 0]), up.map(v => v * 1.5), `up at yaw ${yaw}`);
        const axes = [apply(m, [1, 0, 0]), apply(m, [0, 1, 0]), apply(m, [0, 0, 1])];
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
            const dot = axes[i].reduce((sum, value, k) => sum + value * axes[j][k], 0);
            assert.ok(Math.abs(dot - (i === j ? 2.25 : 0)) < 1e-5, `orthogonal ${i}${j}`);
        }
        close(apply(m, [0, 0, 0], 1), [5, 0, 5], "position");
    }
    // An up axis longer than 1 horizontally is normalised (lying flat), never NaN.
    assert.ok([...Scatter3D.InstanceMatrix([0, 0, 0, 0, 1, 3, 4, 0], 0)].every(Number.isFinite));
});

test("Scatter3D extended layout (ED-06): 14 values per instance, per-axis scale along the instance's axes, a tint per instance", () => {
    assert.equal(SCATTER_EXTENDED_STRIDE, 14);
    assert.deepEqual(SCATTER_LAYOUTS, ["basic", "extended"]);
    assert.equal(Scatter3D.Stride("extended"), 14);
    assert.equal(Scatter3D.Stride("basic"), 8);
    assert.equal(Scatter3D.Stride(undefined), 8);
    const apply = (m, v) => [0, 1, 2].map(r => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2]);
    const close = (a, b, message) => a.forEach((value, k) => assert.ok(Math.abs(value - b[k]) < 1e-5, `${message}: ${a} vs ${b}`));
    // Upright, no yaw: scale x (2, 3, 0.5) along x, y, z; then yawed by 90 degrees the x axis goes to -z.
    const one = [1, 2, 3, 0, 2, 0, 0, 0, 1, 1.5, 0.25, 0.5, 0.6, 0.7];
    close(apply(Scatter3D.InstanceMatrix(one, 0, undefined, 14), [1, 1, 1]), [2, 3, 0.5], "per-axis");
    close(apply(Scatter3D.InstanceMatrix([0, 0, 0, Math.PI / 2, 1, 0, 0, 0, 2, 1, 1, 1, 1, 1], 0, undefined, 14), [1, 0, 0]), [0, 0, -2], "local x after yaw");
    // Factors of 1 give the basic matrix exactly.
    const basic = [5, 1, -2, 0.7, 1.3, 0.2, -0.1, 1];
    assert.deepEqual([...Scatter3D.InstanceMatrix([...basic, 1, 1, 1, 0.3, 0.3, 0.3], 0, undefined, 14)], [...Scatter3D.InstanceMatrix(basic, 0)]);
    // Packed data checks the stride; the codec round-trips.
    const data = new Float32Array([...one, ...one.map((v, k) => (k === 0 ? 9 : v))]);
    assert.deepEqual(Scatter3D.Instances(Scatter3D.Encode(data, 14), 14), data);
    assert.throws(() => Scatter3D.Instances(new Float32Array(16), 14), /14-value instances/);
    assert.throws(() => Scatter3D.Encode(new Float32Array(16), 14), /whole number/);
    // A layer: two instances of one variant carry their tints into the mesh colours; basic stays white.
    const layer = new Scatter3D({ layout: "extended", instances: data, variants: [{ parts: [part(PrimitiveMesh.Cube(1))] }] });
    assert.equal(layer.stride, 14);
    assert.equal(layer.count, 2);
    assert.equal(layer.drawn, 2);
    const mesh = layer.meshes[0];
    assert.deepEqual([...mesh.colors.subarray(0, 8)].map(v => Math.round(v * 100) / 100), [0.5, 0.6, 0.7, 1, 0.5, 0.6, 0.7, 1]);
    close([...mesh.matrices.subarray(0, 3)], [2, 0, 0], "first matrix column");
    layer.SetInstances(new Float32Array([...one.slice(0, 11), 0.1, 0.2, 0.3]));
    assert.deepEqual([...mesh.colors.subarray(0, 4)].map(v => Math.round(v * 100) / 100), [0.1, 0.2, 0.3, 1]);
    const plain = new Scatter3D({ instances: basic, variants: [null, { parts: [part(PrimitiveMesh.Cube(1))] }] });
    assert.deepEqual([...plain.meshes[0].colors.subarray(0, 4)], [1, 1, 1, 1]);
    // Through the scene pipeline: `layout` picks the stride of the data sidecar.
    const manager = new AssetManager({ shared: false });
    const manifest = new SceneDocument(scatterScene({ layout: "extended", inline: Scatter3D.EncodeBase64(data, 14), variants: [{ primitive: { type: "cube" } }] }), { prefabs: {} }).ToManifest3D();
    const built = SceneManifest3D.Create(manifest, { assets: manager }).nodes.get("grass").scatter;
    assert.equal(built.stride, 14);
    assert.equal(built.drawn, 2);
    assert.deepEqual([...built.meshes[0].colors.subarray(0, 3)].map(v => Math.round(v * 100) / 100), [0.5, 0.6, 0.7]);
});

test("Scatter3D.Excluded: polygons (even-odd) and paths with a width; malformed areas are ignored", () => {
    const exclude = [
        { polygon: [[0, 0], [10, 0], [10, 10], [0, 10]] },
        { path: [[-20, -20, 0], [-20, 0, 20]], width: 4 }, // [x, y, z] points read x and z
        { path: [[50, 50]], width: 2 }, // a single point: a disc
        null, { polygon: [[0, 0]] }, "road",
    ];
    assert.equal(Scatter3D.Excluded(5, 5, exclude), true);
    assert.equal(Scatter3D.Excluded(11, 5, exclude), false);
    assert.equal(Scatter3D.Excluded(-21.9, 0, exclude), true, "within width / 2 of the path");
    assert.equal(Scatter3D.Excluded(-22.1, 0, exclude), false);
    assert.equal(Scatter3D.Excluded(-20, 21.9, exclude), true, "round cap at the end");
    assert.equal(Scatter3D.Excluded(50.9, 50, exclude), true);
    assert.equal(Scatter3D.Excluded(5, 5, []), false);
    assert.equal(Scatter3D.Excluded(5, 5, undefined), false);
});

/* The layer ------------------------------------------------------------------------------------ */

test("Scatter3D: 10k instances draw in variants x parts calls; the same seed gives the same matrices", () => {
    const data = instances(10_000, 42);
    const layer = new Scatter3D({ instances: Scatter3D.Encode(data), variants: variants(), cull: false });
    assert.equal(layer.meshes.length, 3, "2 parts + 1 part");
    assert.ok(layer.meshes.every(mesh => mesh instanceof InstancedMesh));
    assert.equal(layer.count, 10_000);
    assert.equal(layer.drawn, 10_000);
    const perVariant = [0, 0];
    for (let index = 0; index < 10_000; index++) perVariant[data[index * SCATTER_STRIDE + 7]]++;
    assert.deepEqual(layer.meshes.map(mesh => mesh.count), [perVariant[0], perVariant[0], perVariant[1]]);
    // A part sits at its own matrix under the instance's.
    const first = [...data.subarray(0, 8)];
    const variant = first[7];
    const trunk = layer.meshes[variant === 0 ? 1 : 2].GetMatrixAt(0);
    const expected = variant === 0 ? [0, 1.5, 0] : [0, 0, 0];
    const instance = Scatter3D.InstanceMatrix(first, 0);
    const position = [0, 1, 2].map(r => instance[r] * expected[0] + instance[4 + r] * expected[1] + instance[8 + r] * expected[2] + instance[12 + r]);
    position.forEach((value, k) => assert.ok(Math.abs(value - trunk[12 + k]) < 1e-4));

    const renderer = render(layer.meshes);
    assert.equal(renderer.stats.drawCalls, 3, "draws = variants x parts");
    assert.equal(renderer.stats.instances, perVariant[0] * 2 + perVariant[1]);

    // Same seed: identical sidecar bytes and identical instance matrices.
    const again = new Scatter3D({ instances: Scatter3D.Encode(instances(10_000, 42)), variants: variants() });
    assert.equal(Scatter3D.Hash(again.data), Scatter3D.Hash(layer.data));
    layer.meshes.forEach((mesh, index) => assert.equal(sha(mesh.matrices.subarray(0, mesh.count * 16)), sha(again.meshes[index].matrices.subarray(0, again.meshes[index].count * 16))));
});

test("Scatter3D: wind, alphaTest and shadows apply to every part; off keeps the variants' own materials", () => {
    const on = new Scatter3D({ instances: instances(10, 1), variants: variants(), wind: true, alphaTest: 0.4, castShadow: false, receiveShadow: false });
    for (const mesh of on.meshes) {
        assert.ok(mesh.material.wind, "wind");
        assert.equal(mesh.material.alphaTest, 0.4);
        assert.equal(mesh.castShadow, false);
        assert.equal(mesh.receiveShadow, false);
    }
    const custom = new Scatter3D({ instances: instances(10, 1), variants: variants(), wind: { amplitude: 0.3 } });
    assert.equal(custom.meshes[0].material.wind.amplitude, 0.3);
    const off = new Scatter3D({ instances: instances(10, 1), variants: variants() });
    for (const mesh of off.meshes) {
        assert.equal(mesh.material.wind, null);
        assert.equal(mesh.material.alphaTest, 0);
        assert.equal(mesh.castShadow, true);
    }
    // A part that does not cast keeps not casting.
    const leaves = variants();
    leaves[1].parts[0].castShadow = false;
    assert.equal(new Scatter3D({ instances: instances(10, 1), variants: leaves }).meshes[2].castShadow, false);
});

test("Scatter3D: with shadows every part also draws once in the shadow pass", () => {
    const layer = new Scatter3D({ instances: instances(2000, 3, { size: 40 }), variants: variants() });
    const renderer = render(layer.meshes, { shadows: true });
    assert.equal(renderer.stats.shadowCasters, 3);
    assert.equal(renderer.stats.drawCalls, 6, "3 main + 3 shadow");
});

test("Scatter3D: exclude[] hides instances in its areas; out-of-range variants are not drawn; SetInstances refills", () => {
    const data = instances(4000, 11, { variants: 3 }); // variant 2 has no entry
    const exclude = [{ polygon: [[-50, -50], [50, -50], [50, 50], [-50, 50]] }, { path: [[-100, 80], [100, 80]], width: 10 }];
    const layer = new Scatter3D({ instances: data, variants: variants(), exclude });
    let expected = 0;
    for (let index = 0; index < 4000; index++) {
        const o = index * SCATTER_STRIDE;
        if (data[o + 7] < 2 && !Scatter3D.Excluded(data[o], data[o + 2], exclude)) expected++;
    }
    assert.ok(expected > 1000 && expected < 2700, `drawn ${expected}`);
    assert.equal(layer.drawn, expected);
    assert.equal(layer.count, 4000, "the sidecar is untouched");
    for (const mesh of layer.meshes) {
        for (let index = 0; index < mesh.count; index++) {
            const m = mesh.GetMatrixAt(index);
            // Every drawn instance origin (part 0 sits at the instance origin) is outside the areas.
            if (mesh === layer.meshes[0] || mesh === layer.meshes[2]) assert.equal(Scatter3D.Excluded(m[12], m[14], exclude), false);
        }
    }
    const version = layer.meshes[0].version;
    const few = Float32Array.from([0, 0, 0, 0, 1, 0, 0, 0, 90, 0, 0, 0, 1, 0, 0, 0, 90, 0, 90, 0, 1, 0, 0, 0]); // 1 excluded, 2 drawn
    assert.equal(layer.SetInstances(few), 2);
    assert.equal(layer.meshes[0].count, 2);
    assert.ok(layer.meshes[0].version > version);
    assert.equal(layer.meshes[2].count, 0);
    assert.equal(layer.SetInstances(null), 0);
    assert.ok(layer.meshes.every(mesh => mesh.count === 0));
});

/* Scene pipeline -------------------------------------------------------------------------------- */

function scatterScene(component, extra = []) {
    return {
        format: "gameforgejs.scene", version: 1, id: "meadow", dimension: "3d", name: "Meadow",
        nodes: [
            { id: "sun", type: "Light3D", components: { Light: { type: "directional" } } },
            { id: "grass", type: "Scatter3D", name: "Grass", transform: { position: [10, 0, 0] }, components: { Scatter: component } },
            ...extra,
        ],
    };
}

const PREFAB = {
    format: "gameforgejs.prefab", version: 1, dimension: "3d", id: "bush", name: "Bush",
    nodes: [
        { id: "root", type: "Node3D", transform: { position: [0, 0, 0] } },
        { id: "stem", type: "MeshInstance3D", parent: "root", transform: { position: [0, 0.5, 0] }, components: { Mesh: { type: "cube" }, Material: { color: [0.4, 0.3, 0.2] } } },
        { id: "top", type: "MeshInstance3D", parent: "root", transform: { position: [0, 1.25, 0], scale: [2, 1, 2] }, components: { Mesh: { type: "sphere" } } },
    ],
};

test("SceneDocument + SceneManifest3D: a Scatter3D node builds its layer from resources.json data, primitives and prefabs", () => {
    const manager = new AssetManager({ shared: false });
    const data = instances(500, 4);
    manager.data.grass_instances = Scatter3D.Encode(data);
    manager.jsons.bush = PREFAB;
    const component = {
        instances: "grass_instances", wind: true, alphaTest: 0.5,
        variants: [{ primitive: { type: "sphere" }, material: { color: [0.2, 0.7, 0.2] }, weight: 3 }, { prefab: "bush", weight: 1 }],
    };
    const manifest = new SceneDocument(scatterScene(component), { prefabs: {} }).ToManifest3D();
    const object = manifest.objects.find(item => item.id === "grass");
    assert.equal(object.nodeType, "Scatter3D");
    assert.deepEqual(object.components, { Scatter: component });
    const { scene, nodes } = SceneManifest3D.Create(manifest, { assets: manager });
    const node = nodes.get("grass");
    assert.ok(node.scatter instanceof Scatter3D);
    assert.equal(node.scatter.transform, node.root);
    assert.equal(node.meshes.length, 3, "a sphere + the prefab's two meshes");
    for (const mesh of node.meshes) {
        assert.ok(scene.objects.includes(mesh));
        assert.equal(mesh.transform, node.root, "instances live in the node's space");
        assert.ok(mesh.material.wind);
        assert.equal(mesh.material.alphaTest, 0.5);
    }
    assert.equal(node.scatter.drawn, 500);
    // The prefab's parts keep their place in the prefab (the top is scaled 2 x 1 x 2 at y = 1.25).
    const top = node.scatter.parts.find(entry => entry.variant === 1 && entry.part === 1);
    assert.deepEqual([...top.matrix].map(v => Math.round(v * 100) / 100), [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1.25, 0, 1]);
    // The same layer from inline base64.
    const inline = SceneManifest3D.Create(new SceneDocument(scatterScene({ ...component, instances: "", inline: Scatter3D.EncodeBase64(data) }), { prefabs: {} }).ToManifest3D(), { assets: manager });
    assert.deepEqual(inline.nodes.get("grass").meshes.map(mesh => sha(mesh.matrices.subarray(0, mesh.count * 16))), node.meshes.map(mesh => sha(mesh.matrices.subarray(0, mesh.count * 16))));
});

test("SceneManifest3D: missing scatter data or variants throw for games and are pending for a lenient resolver", () => {
    const manager = new AssetManager({ shared: false });
    const missingData = new SceneDocument(scatterScene({ instances: "missing", variants: [{ primitive: { type: "cube" } }] }), { prefabs: {} }).ToManifest3D();
    assert.throws(() => SceneManifest3D.Create(missingData, { assets: manager }), /scatter instances "missing" are not loaded/);
    const lenient = { ...SceneManifest3D.Assets(manager), lenient: true };
    assert.equal(SceneManifest3D.Create(missingData, { assets: lenient }).nodes.get("grass").pending, true);
    manager.data.some = Scatter3D.Encode(instances(20, 1));
    const missingModel = new SceneDocument(scatterScene({ instances: "some", variants: [{ model: "tree" }, { primitive: { type: "cube" } }] }), { prefabs: {} }).ToManifest3D();
    assert.throws(() => SceneManifest3D.Create(missingModel, { assets: manager }), /scatter model "tree" is not loaded/);
    const pending = SceneManifest3D.Create(missingModel, { assets: lenient }).nodes.get("grass");
    assert.equal(pending.pending, true);
    assert.equal(pending.meshes.length, 1, "the loaded variant draws meanwhile");
    assert.throws(() => SceneManifest3D.Create(new SceneDocument(scatterScene({ variants: [{ prefab: "nope" }] }), { prefabs: {} }).ToManifest3D(), { assets: manager }), /scatter prefab "nope"/);
    // A Scatter3D with no component builds an empty layer: no meshes, no draws.
    const empty = SceneManifest3D.Create(new SceneDocument(scatterScene(undefined), { prefabs: {} }).ToManifest3D(), { assets: manager }).nodes.get("grass");
    assert.equal(empty.meshes.length, 0);
    assert.equal(empty.scatter.count, 0);
});

test("SceneDocument: a scene without Scatter3D nodes gives the same manifest as before", () => {
    const scene = { format: "gameforgejs.scene", version: 1, id: "s", dimension: "3d", nodes: [
        { id: "box", type: "MeshInstance3D", components: { Mesh: { type: "cube" } } },
        { id: "group", type: "Node3D" },
    ] };
    const manifest = new SceneDocument(scene, { prefabs: {} }).ToManifest3D();
    assert.deepEqual(manifest.objects.map(object => Object.keys(object)), [["id", "name", "primitive", "transform"]]);
});
