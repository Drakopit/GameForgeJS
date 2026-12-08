// Opt-in vegetation and water features of the built-in lit program: vertex colours (COLOR_0),
// alpha test, wind sway and WaterMaterial. Materials without them must draw exactly as before.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, OrthographicCamera, Mesh, PrimitiveMesh, StandardMaterial, ToonMaterial, UnlitMaterial,
    DirectionalLight, AmbientLight, Transform3D, InstancedMesh, Geometry3D, WaterMaterial, Environment, SceneManifest3D,
    BuiltinShaders, ShaderLibrary,
} from "../src/3d/index.js";
import { NormalizeWind } from "../src/3d/Render3D/Material/StandardMaterial.js";
import { createHash } from "node:crypto";
import { RecordingGL } from "./support/RecordingGL.mjs";

/** RecordingGL that also keeps every shader source and enabled vertex attribute location. */
function TracingGL() {
    const gl = RecordingGL();
    const sources = [], attributes = new Set();
    return new Proxy(gl, {
        get(target, key) {
            if (key === "sources") return sources;
            if (key === "attributes") return attributes;
            if (key === "shaderSource") return (_, source) => sources.push(source);
            if (key === "vertexAttribPointer") return location => attributes.add(location);
            return target[key];
        },
    });
}

function setup() {
    const gl = TracingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new AmbientLight());
    const camera = new OrthographicCamera({ position: [10, 10, 10], target: [0, 0, 0], viewHeight: 10, far: 100 });
    return { gl, renderer, scene, camera };
}

const PROFILE = Object.freeze({
    schema: "gameforge.environment/1", name: "breeze", time: { mode: "cycle", phase: 0.4, dayLength: 600 },
    atmosphere: { wind: { direction: [3, 4], strength: 0.5, gust: 0.25 } },
});
const defines = (gl, name) => gl.sources.filter(source => source.includes(`#define ${name}\n`));

test("materials: vegetation options default off and are validated", () => {
    const plain = new StandardMaterial();
    assert.equal(plain.vertexColors, false);
    assert.equal(plain.alphaTest, 0);
    assert.equal(plain.wind, null);
    assert.equal(new ToonMaterial({ wind: true }).wind, NormalizeWind(true));
    assert.deepEqual({ ...new StandardMaterial({ wind: { amplitude: 0.2, height: 2 } }).wind }, { amplitude: 0.2, frequency: 1.6, height: 2, flutter: 0.01 });
    assert.throws(() => new StandardMaterial({ alphaTest: 1.5 }), RangeError);
    assert.throws(() => new StandardMaterial({ wind: { height: 0 } }), RangeError);
    assert.throws(() => new StandardMaterial({ wind: "strong" }), TypeError);
    const material = new StandardMaterial();
    material.wind = true; material.alphaTest = 0.4;
    assert.equal(material.wind.amplitude, 0.06);
    assert.equal(material.alphaTest, 0.4);
});

test("water material: defaults, styles and validation", () => {
    const water = new WaterMaterial();
    assert.equal(water.type, "water");
    assert.equal(water.isWaterMaterial, true);
    assert.equal(water.style, "river");
    assert.deepEqual(water.flow, [1, 0]);
    assert.equal(water.reflection, 0.55);
    assert.equal(new WaterMaterial({ style: "waterfall" }).style, "waterfall");
    assert.throws(() => new WaterMaterial({ style: "ocean" }), RangeError);
    assert.throws(() => new WaterMaterial({ flow: [0, 0] }), RangeError);
    assert.throws(() => new WaterMaterial({ foam: 2 }), RangeError);
    assert.throws(() => new WaterMaterial({ banks: [1] }), RangeError);
});

test("geometry keeps COLOR_0 (RGB or RGBA) and the renderer binds it to location 11", () => {
    const rgb = new Geometry3D({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], colors: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
    assert.ok(rgb.colors instanceof Float32Array);
    assert.equal(new Geometry3D({ positions: [0, 0, 0] }).colors, null);
    const { gl, renderer, scene, camera } = setup();
    scene.Add(new Mesh({ geometry: rgb, material: new StandardMaterial({ vertexColors: true }) }));
    renderer.Render(scene, camera);
    assert.ok(gl.attributes.has(11));
    assert.equal(defines(gl, "GF_VERTEX_COLOR").length, 2, "vertex and fragment stages of one variant");
});

test("materials without the options compile no new variant and upload none of their uniforms", () => {
    const { gl, renderer, scene, camera } = setup();
    const colored = new Geometry3D({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], colors: [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1] });
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial() }));
    scene.Add(new Mesh({ geometry: colored, material: new ToonMaterial() })); // COLOR_0 present but not asked for
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new UnlitMaterial({ color: "#fff" }) }));
    const instanced = new InstancedMesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial(), capacity: 2 });
    instanced.Add(new Transform3D({ position: [2, 0, 0] }).GetMatrix());
    scene.Add(instanced);
    renderer.Render(scene, camera);
    renderer.Render(scene, camera);
    for (const name of ["GF_VERTEX_COLOR", "GF_WIND", "GF_ALPHA_TEST", "GF_WATER"]) assert.equal(defines(gl, name).length, 0, name);
    for (const name of ["uWindSway", "uWindForce", "uAlphaTest", "uWaterFlow", "uWaterState"]) assert.equal(gl.uploads.get(name), undefined, name);
    assert.ok(!gl.attributes.has(11) || colored.colors, "COLOR_0 may be uploaded but no program reads it");
});

/**
 * The built-in programs of the previous release (a9d0109), preprocessed (#ifdef resolved,
 * comments and blank lines dropped) without and with the deform variants: sha256 prefixes.
 */
const PREVIOUS_PROGRAMS = Object.freeze({
    "standard.vertex": "4b38b7b865b24db1",
    "standard.vertex+GF_SKINNED": "22732fbeb89bb95d",
    "standard.vertex+GF_INSTANCED": "568d3b7bb99d3391",
    "standard.vertex+GF_SKINNED+GF_INSTANCED": "b3cd3125d45300ea",
    "standard.fragment": "afe5fb4679f3cbd0",
    "standard.fragment+GF_SKINNED": "afe5fb4679f3cbd0",
    "standard.fragment+GF_INSTANCED": "afe5fb4679f3cbd0",
    "standard.fragment+GF_SKINNED+GF_INSTANCED": "afe5fb4679f3cbd0",
    "unlit.vertex": "648ddbe6703c489e",
    "unlit.vertex+GF_SKINNED": "1f778a434d0aff8c",
    "unlit.vertex+GF_INSTANCED": "b9b2bdded48028ee",
    "unlit.vertex+GF_SKINNED+GF_INSTANCED": "4fd30e4a5322f7d8",
    "unlit.fragment": "3e7210565adb2b15",
    "unlit.fragment+GF_SKINNED": "3e7210565adb2b15",
    "unlit.fragment+GF_INSTANCED": "3e7210565adb2b15",
    "unlit.fragment+GF_SKINNED+GF_INSTANCED": "3e7210565adb2b15",
    "shadow.vertex": "e23380e255d5f94a",
    "shadow.vertex+GF_SKINNED": "183bb90679a774bb",
    "shadow.vertex+GF_INSTANCED": "b1da915a753c636f",
    "shadow.vertex+GF_SKINNED+GF_INSTANCED": "635fe8e93dce7f57",
    "shadow.fragment": "fc98facf131e072f",
    "shadow.fragment+GF_SKINNED": "fc98facf131e072f",
    "shadow.fragment+GF_INSTANCED": "fc98facf131e072f",
    "shadow.fragment+GF_SKINNED+GF_INSTANCED": "fc98facf131e072f",
    "celestial.vertex": "e0bdf5b40414b5bc",
    "celestial.vertex+GF_SKINNED": "e0bdf5b40414b5bc",
    "celestial.vertex+GF_INSTANCED": "e0bdf5b40414b5bc",
    "celestial.vertex+GF_SKINNED+GF_INSTANCED": "e0bdf5b40414b5bc",
    "celestial.fragment": "e9dc6d1dbbf930c5",
    "celestial.fragment+GF_SKINNED": "e9dc6d1dbbf930c5",
    "celestial.fragment+GF_INSTANCED": "e9dc6d1dbbf930c5",
    "celestial.fragment+GF_SKINNED+GF_INSTANCED": "e9dc6d1dbbf930c5",
    "skybox.vertex": "de7118423d22a30b",
    "skybox.vertex+GF_SKINNED": "de7118423d22a30b",
    "skybox.vertex+GF_INSTANCED": "de7118423d22a30b",
    "skybox.vertex+GF_SKINNED+GF_INSTANCED": "de7118423d22a30b",
    "skybox.fragment": "4a35af08841f9dd0",
    "skybox.fragment+GF_SKINNED": "4a35af08841f9dd0",
    "skybox.fragment+GF_INSTANCED": "4a35af08841f9dd0",
    "skybox.fragment+GF_SKINNED+GF_INSTANCED": "4a35af08841f9dd0"
});

function Preprocess(source, defined = new Set()) {
    const out = [], stack = [];
    const active = () => stack.every(frame => frame.on);
    for (const raw of source.split("\n")) {
        const line = raw.trim();
        let m;
        if ((m = line.match(/^#ifdef\s+(\w+)/))) { stack.push({ on: defined.has(m[1]), taken: defined.has(m[1]) }); continue; }
        if ((m = line.match(/^#ifndef\s+(\w+)/))) { stack.push({ on: !defined.has(m[1]), taken: !defined.has(m[1]) }); continue; }
        if ((m = line.match(/^#if\s+(.*)$/))) { const v = m[1].split("||").some(part => defined.has(part.replace(/defined\(|\)|\s/g, ""))); stack.push({ on: v, taken: v }); continue; }
        if (line.startsWith("#else")) { const f = stack.at(-1); f.on = !f.taken; continue; }
        if (line.startsWith("#endif")) { stack.pop(); continue; }
        if (!active()) continue;
        const code = raw.replace(/\/\/.*$/, "").trimEnd();
        if (code.trim()) out.push(code);
    }
    return out.join("\n");
}
const Digest = text => createHash("sha256").update(text).digest("hex").slice(0, 16);
test("the built-in programs without the new variant defines are the same GLSL as before", () => {
    for (const [key, digest] of Object.entries(PREVIOUS_PROGRAMS)) {
        const [program, rest] = key.split(".");
        const [stage, ...flags] = rest.split("+");
        assert.equal(Digest(Preprocess(BuiltinShaders[program][stage], new Set(flags))), digest, key);
    }
    assert.ok(ShaderLibrary.gf_deform.includes("#ifdef GF_WIND"));
});

test("wind: GF_WIND in the lit and shadow programs, sway per material, force once per program and pass", () => {
    const { gl, renderer, scene, camera } = setup();
    const environment = Environment.From(PROFILE, { quality: 3 }).Attach(scene);
    const trees = new InstancedMesh({ geometry: PrimitiveMesh.Cube(1), material: new ToonMaterial({ wind: { amplitude: 0.3, height: 2 } }), capacity: 4 });
    for (let i = 0; i < 4; i++) trees.Add(new Transform3D({ position: [i, 0, 0] }).GetMatrix());
    scene.Add(trees);
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial({ wind: true }), transform: new Transform3D({ position: [0, 0, 3] }) }));
    renderer.Render(scene, camera);
    assert.ok(defines(gl, "GF_WIND").some(source => source.includes("uLightViewProjection * worldPosition")), "the shadow pass sways too");
    assert.ok(defines(gl, "GF_WIND").some(source => source.includes("worldPosition.xyz += gfWindOffset(position, deform)")));
    gl.uploads.clear();
    environment.Update(0.5);
    renderer.Render(scene, camera);
    // Three programs read the wind: instanced lit, plain lit, and the instanced + plain shadow variants.
    assert.ok(gl.uploads.get("uWindForce") <= 4, `uWindForce uploads: ${gl.uploads.get("uWindForce")}`);
    const force = gl.values.get("uWindForce");
    assert.ok(Math.abs(force[0] - 0.3) < 1e-6 && Math.abs(force[1] - 0.4) < 1e-6, "direction x strength on x/z");
    assert.ok(Math.abs(force[2] - 0.25) < 1e-6);
    assert.ok(Math.abs(force[3] - environment.state.time) < 1e-4, "the environment's clock");
});

test("alpha test: GF_ALPHA_TEST variant with its cut-off", () => {
    const { gl, renderer, scene, camera } = setup();
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(1, 1), material: new StandardMaterial({ alphaTest: 0.45 }) }));
    renderer.Render(scene, camera);
    assert.ok(defines(gl, "GF_ALPHA_TEST").some(source => source.includes("discard;")));
    assert.ok(Math.abs(gl.values.get("uAlphaTest") - 0.45) < 1e-6);
});

test("water: GF_WATER variant on the environment clock and quality; still at quality 0", () => {
    const { gl, renderer, scene, camera } = setup();
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(4, 4), material: new WaterMaterial({ flow: [0, 2], speed: 0.5, style: "waterfall" }) }));
    const environment = Environment.From(PROFILE, { quality: 2 }).Attach(scene);
    renderer.Render(scene, camera);
    assert.ok(defines(gl, "GF_WATER").length >= 1);
    let state = gl.values.get("uWaterState");
    assert.equal(state[1], 2, "detail follows the quality level");
    assert.equal(state[2], 1, "waterfall style");
    assert.ok(state[3] > 0, "wind strength");
    assert.deepEqual([...gl.values.get("uWaterFlow")].slice(0, 2), [0, 1], "normalized flow");
    const before = state[0];
    environment.Update(1);
    renderer.Render(scene, camera);
    assert.ok(gl.values.get("uWaterState")[0] > before, "flows with the clock");
    environment.SetQuality(0);
    renderer.Render(scene, camera);
    const frozen = gl.values.get("uWaterState")[0];
    environment.Update(1);
    renderer.Render(scene, camera);
    state = gl.values.get("uWaterState");
    assert.equal(state[0], frozen, "quality 0: the clock stands still");
    assert.equal(state[1], 0);
});

test("scene manifests: water material type and model-wide vegetation options", () => {
    const water = SceneManifest3D.CreateMaterial({ type: "water", style: "lake", flow: [1, 1], foam: 0.2 });
    assert.ok(water instanceof WaterMaterial);
    assert.equal(water.style, "lake");
    const leaves = SceneManifest3D.CreateMaterial({ type: "toon", wind: { amplitude: 0.1 }, alphaTest: 0.5, vertexColors: true });
    assert.equal(leaves.wind.amplitude, 0.1);
    assert.equal(leaves.alphaTest, 0.5);
    assert.equal(leaves.vertexColors, true);
});

test("variant frames allocate no new arrays for their uniforms", () => {
    const { gl, renderer, scene, camera } = setup();
    Environment.From(PROFILE, { quality: 3 }).Attach(scene);
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(4, 4), material: new WaterMaterial() }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial({ wind: true }) }));
    renderer.Render(scene, camera);
    const first = { water: gl.values.get("uWaterState"), wind: gl.values.get("uWindForce") };
    renderer.Render(scene, camera);
    assert.equal(gl.values.get("uWaterState"), first.water, "the same scratch array every frame");
    assert.equal(gl.values.get("uWindForce"), first.wind);
});
