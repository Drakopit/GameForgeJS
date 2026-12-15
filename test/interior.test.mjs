// #181: interior mapping (Material/Interior.js) and per-instance emissive in batches (SceneManifest3D batch.instanceTints).
import test from "node:test";
import assert from "node:assert/strict";
import { StandardMaterial, BuiltinShaders, MaterialSchema, SceneManifest3D, Scene3D, SceneRenderSettings } from "../src/3d/index.js";
import { InteriorFragment, InteriorVertex, InteriorRoomPoint, InteriorImageUv, NormalizeInterior, ValidateInterior, INTERIOR_FIELDS } from "../src/3d/Render3D/Material/Interior.js";

test("interior settings: null by default, normalized over the defaults, in the standard material schema", () => {
    assert.equal(new StandardMaterial().interior, null);
    const material = new StandardMaterial({ interior: { cells: [8, 4], depth: 2.5, backWall: 2 } });
    assert.deepEqual(material.interior, { map: null, cells: [8, 4], roomSize: [3, 3], depth: 2.5, backWall: 0.95, intensity: 1, transmission: 0.85, seed: 0 });
    assert.equal(NormalizeInterior(true), null);
    assert.deepEqual(ValidateInterior({ cells: [0, 2], depth: "x", extra: 1 }, "i").errors.map(e => e.path), ["i.cells", "i.depth"]);
    const field = MaterialSchema.Fields("standard").find(f => f.key === "interior");
    assert.equal(field.type, "json");
    assert.equal(field.fields, INTERIOR_FIELDS);
    assert.deepEqual(INTERIOR_FIELDS.map(f => f.key), ["map", "cells", "roomSize", "depth", "backWall", "intensity", "transmission", "seed"]);
});

test("room box: the ray leaves through the face it points at; the image is a one-point perspective", () => {
    assert.equal(InteriorRoomPoint([0.5, 0.5], [0, 0, 1]).face, "back");
    assert.deepEqual(InteriorRoomPoint([0.5, 0.5], [0, 0, 1]).point, [0.5, 0.5, 1]);
    assert.equal(InteriorRoomPoint([0.5, 0.5], [0, -1, 0.5]).face, "floor");
    assert.equal(InteriorRoomPoint([0.9, 0.5], [1, 0, 0.5]).face, "right");
    assert.equal(InteriorRoomPoint([0.1, 0.9], [-0.1, 2, 0.5]).face, "ceiling");
    // The back wall fills the central backWall share; the pane plane maps 1:1.
    assert.deepEqual(InteriorImageUv([0, 0, 1], 0.5).map(v => +v.toFixed(6)), [0.25, 0.25]);
    assert.deepEqual(InteriorImageUv([0.2, 0.7, 0], 0.5), [0.2, 0.7]);
});

test("GF_INTERIOR edits: the vertex stage passes the object origin, the fragment moves the instance colour to the room light", () => {
    const vertex = InteriorVertex(BuiltinShaders.standard.vertex);
    assert.match(vertex, /vInteriorOrigin = deform\[3\]\.xyz;/);
    const fragment = InteriorFragment(BuiltinShaders.standard.fragment);
    assert.match(fragment, /vec4 baseColor = uAlbedoColor \* albedoSample \* vec4\(1\.0, 1\.0, 1\.0, vInstanceColor\.a\);/);
    assert.match(fragment, /vec3 emissive = uEmissiveColor \* vInstanceColor\.rgb \* gfInterior\(vWorldPosition, viewDirection, vNormal\);/);
    assert.equal(InteriorFragment(fragment), null, "applied once");
    assert.equal(InteriorFragment("void main() {}"), null);
});

test("batch instanceTints: interior objects that differ only in emissive share one batch, their emissive as instance colours", () => {
    const window = (x, color, intensity) => ({ id: `w${x}`, layer: "buildings", primitive: { type: "plane", width: 2, depth: 2 },
        material: { brdf: "ggx", roughness: 0.1, interior: { cells: [2, 2] }, emissiveColor: color, emissiveIntensity: intensity }, transform: { position: [x, 0, 0] } });
    const plain = (x, color) => ({ id: `p${x}`, layer: "buildings", primitive: { type: "cube" }, material: { emissiveColor: color }, transform: { position: [x, 0, 5] } });
    const manifest = { objects: [window(0, [1, 0.5, 0.2], 2), window(3, [0.2, 0.6, 1], 1), window(6, [1, 0.5, 0.2], 0), plain(0, [1, 0, 0]), plain(3, [0, 1, 0])] };
    const off = SceneManifest3D.Populate(new Scene3D(), manifest, { batch: { layers: ["buildings"] } });
    assert.equal(off.batches.length, 0, "without instanceTints every object differs: nothing batches");
    const on = SceneManifest3D.Populate(new Scene3D(), manifest, { batch: { layers: ["buildings"], instanceTints: true } });
    const windows = on.batches.find(mesh => mesh.material.interior);
    assert.equal(windows.count, 3);
    assert.deepEqual(windows.material.emissiveColor, [1, 1, 1]);
    assert.equal(windows.material.emissiveIntensity, 1);
    assert.deepEqual(Array.from(windows.colors.subarray(0, 12)).map(v => +v.toFixed(4)), [2, 1, 0.4, 1, 0.2, 0.6, 1, 1, 0, 0, 0, 1]);
    // Plain emissive materials are not folded (their emissive is not a room light).
    assert.equal(on.batches.filter(mesh => !mesh.material.interior).length, 0);
    assert.deepEqual(SceneRenderSettings.Validate({ batch: { instanceTints: true } }), { valid: true, errors: [], warnings: [] });
    assert.equal(SceneRenderSettings.Validate({ batch: { instanceTints: 1 } }).valid, false);
});

test("batch instanceTints: model parts entries keep their own emissive (the manifest is not changed)", () => {
    const material = { import: "pbr", parts: { glass: { interior: { cells: [2, 2] }, emissiveColor: [1, 0.5, 0.2], emissiveIntensity: 2, roughness: 0.1 } } };
    const copy = structuredClone(material);
    const untinted = SceneManifest3D.UntintedMaterial(material);
    assert.deepEqual(material, copy);
    assert.deepEqual(untinted.parts.glass, { interior: { cells: [2, 2] }, roughness: 0.1 });
    assert.deepEqual(SceneManifest3D.UntintedMaterial({ albedoColor: [1, 0, 0, 1] }), { albedoColor: [1, 0, 0, 1] });
});
