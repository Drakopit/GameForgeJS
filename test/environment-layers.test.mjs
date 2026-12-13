// Environment E2 layers: sun / moon / stars, clouds, distant parallax bands and colour grading.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Environment, EnvironmentProfile, ENVIRONMENT_SCHEMA, EnvironmentLayerTypes, Sky, ColorGrading, CreateSkyLayer, RegisterSkyLayerType,
    Scene3D, PerspectiveCamera, OrthographicCamera, DirectionalLight, WebGL3DRenderer, Mesh, PrimitiveMesh, StandardMaterial,
} from "../src/3d/index.js";
import { ComposeSkyLayers, SkyLayersKey } from "../src/3d/Render3D/Sky/SkyLayers.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

const BASE = Object.freeze({
    schema: ENVIRONMENT_SCHEMA, name: "layers",
    time: { mode: "fixed", phase: 0.4 },
    sky: { type: "procedural", zenith: "#3d6fb6", horizon: "#e8d2a8", sun: { azimuth: 120, maxElevation: 55 } },
    atmosphere: { wind: { direction: [1, 0], strength: 0.5 } },
});
const LAYERED = Object.freeze({
    ...BASE,
    sky: { ...BASE.sky, bodies: [{ type: "stars", id: "stars" }, { type: "moon", id: "moon" }, { type: "sun", id: "sun", size: 2 }] },
    atmosphere: { ...BASE.atmosphere, layers: [{ type: "clouds", id: "clouds", coverage: [[0.3, 0.2], [0.6, 0.6]], speed: 0.05 }] },
    distant: { layers: [{ type: "parallax", id: "hills", height: 6, frequency: 11, color: "#5b6e57" }, { type: "parallax", id: "near", minQuality: 2 }] },
    grading: { tint: "#fff0dc", contrast: 1.1, saturation: 1.2, lift: 0.02, vignette: 0.2 },
});
const D5 = ["string", "number", "range", "select", "boolean", "vec2", "color", "curve", "gradient", "image", "json", "code"];
const clone = value => structuredClone(value);

test("layers validate through Validate: their own fields, ranges and the grading block", () => {
    assert.deepEqual(EnvironmentProfile.Validate(LAYERED).errors, []);
    assert.deepEqual(EnvironmentProfile.Validate(LAYERED).warnings, []);
    const bad = clone(LAYERED);
    bad.atmosphere.layers[0].coverage = 2;
    bad.sky.bodies[2].size = "big";
    bad.distant.layers[0].height = 120;
    bad.grading.gamma = 0;
    bad.grading.minQuality = 5;
    bad.sky.bodies[0].sparkle = true;
    const report = EnvironmentProfile.Validate(bad);
    assert.deepEqual(report.errors.map(issue => issue.path).sort(), [
        "atmosphere.layers[0].coverage", "distant.layers[0].height", "grading.gamma", "grading.minQuality", "sky.bodies[2].size",
    ]);
    assert.deepEqual(report.warnings.map(issue => issue.path), ["sky.bodies[0].sparkle"], "unknown layer keys are kept, with a warning");
    const misplaced = { ...clone(BASE), distant: { layers: [{ type: "clouds" }] } };
    assert.match(EnvironmentProfile.Validate(misplaced).errors[0].message, /atmosphere layer, not a distant one/);
    const implemented = Object.fromEntries(EnvironmentLayerTypes().map(entry => [entry.type, entry.implemented]));
    for (const type of ["sun", "moon", "stars", "clouds", "parallax"]) assert.equal(implemented[type], true, type);
    assert.equal(implemented.weather, false);
});

test("Fields() describes grading and LayerFields() each layer type, in the editor's field type names (D5)", () => {
    const fields = EnvironmentProfile.Fields();
    const byPath = Object.fromEntries(fields.map(field => [field.path, field]));
    for (const field of fields) assert.ok(D5.includes(field.type), `${field.path}: ${field.type}`);
    assert.equal(byPath["grading.tint"].type, "gradient");
    assert.equal(byPath["grading.tint"].kind, "curve");
    assert.equal(byPath["grading.contrast"].constantType, "number");
    assert.equal(byPath["grading.lut"].type, "image");
    assert.deepEqual([byPath["grading.minQuality"].min, byPath["grading.minQuality"].max], [0, 3]);
    assert.deepEqual(byPath["sky.bodies"].layerTypes, ["sun", "moon", "stars", "aurora"]);
    assert.deepEqual(byPath["distant.layers"].layerTypes, ["parallax"]);
    for (const type of ["sun", "moon", "stars", "clouds", "parallax"]) {
        const layerFields = EnvironmentProfile.LayerFields(type);
        assert.deepEqual(layerFields.slice(0, 6).map(field => field.path), ["type", "id", "name", "enabled", "minQuality", "seed"]);
        for (const field of layerFields) assert.ok(D5.includes(field.type), `${type}.${field.path}: ${field.type}`);
    }
    const clouds = Object.fromEntries(EnvironmentProfile.LayerFields("clouds").map(field => [field.path, field]));
    assert.equal(clouds.coverage.kind, "curve");
    assert.deepEqual([clouds.coverage.min, clouds.coverage.max], [0, 1]);
    assert.equal(clouds.color.type, "gradient");
    assert.equal(clouds.direction.type, "vec2");
    assert.equal(EnvironmentProfile.LayerFields("parallax").find(field => field.path === "image").type, "image");
    assert.deepEqual(EnvironmentProfile.LayerFields("no-such-layer"), []);
});

test("absent by default: no sky layers and no grading, and the scene's own grading is left alone", () => {
    const scene = new Scene3D();
    const own = new ColorGrading({ saturation: 0.5 });
    scene.grading = own;
    const environment = new Environment({ profile: clone(BASE) }).Attach(scene);
    environment.Update(1);
    assert.deepEqual(scene.sky.layers, []);
    assert.equal(environment.state.grading, null);
    assert.equal(scene.grading, own, "a profile without grading does not touch scene.grading");
    environment.Detach();
    assert.equal(scene.grading, own);
});

test("quality: off at 0 (no sky pass, no grading), GLSL scaled 1..3, minQuality respected", () => {
    const scene = new Scene3D();
    const environment = new Environment({ profile: clone(LAYERED), quality: 0 }).Attach(scene);
    assert.equal(scene.sky, null);
    assert.equal(scene.grading, null, "grading defaults to minQuality 1");
    environment.SetQuality(1);
    assert.deepEqual(scene.sky.layers.map(layer => layer.type), ["stars", "body", "body", "clouds", "parallax"]);
    assert.equal(scene.sky.quality, 1);
    assert.equal(scene.grading, environment.grading);
    assert.equal(scene.grading.vignette, 0, "quality 1: no vignette");
    environment.SetQuality(3);
    assert.equal(scene.sky.layers.length, 6, "the minQuality 2 band joins");
    assert.equal(scene.grading.vignette, 0.2);
    const q1 = ComposeSkyLayers(scene.sky.layers, 1).declarations, q3 = ComposeSkyLayers(scene.sky.layers, 3).declarations;
    assert.match(q1, /i < 3;/, "clouds: 3 octaves at quality 1");
    assert.match(q3, /i < 5;/, "clouds: 5 octaves at quality 3");
    assert.notEqual(SkyLayersKey(scene.sky.layers, 1), SkyLayersKey(scene.sky.layers, 3));
    const grading = { ...clone(LAYERED), grading: { ...LAYERED.grading, minQuality: 0 } };
    environment.SetProfile(grading).SetQuality(0);
    assert.equal(scene.grading, environment.grading, "grading can opt into quality 0 (it is static)");
    environment.Detach();
    assert.equal(scene.grading, null);
});

test("layers read the shared environment clock and the time of day", () => {
    const scene = new Scene3D();
    const environment = new Environment({ profile: clone(LAYERED) }).Attach(scene);
    const layer = type => environment.layers.find(entry => entry.definition.type === type).instance.sky.data;
    const clouds = layer("clouds");
    const before = [clouds[8], clouds[9]];
    environment.Update(10);
    assert.ok(Math.abs(clouds[8] - before[0] - 0.5) < 1e-4 && Math.abs(clouds[9] - before[1]) < 1e-6, "clouds drift with the wind: speed x clock seconds");
    assert.ok(Math.abs(clouds[3] - 0.2 - (0.4 - 0.3) / 0.3 * 0.4) < 1e-4, "coverage follows its curve over the day");
    const sun = layer("sun"), moon = layer("moon"), stars = layer("stars");
    const s = environment.state.sunDirection;
    assert.ok(Math.abs(sun[4] + s[0]) < 1e-6 && Math.abs(sun[5] + s[1]) < 1e-6 && Math.abs(sun[6] + s[2]) < 1e-6, "the sun disc is where the sun is");
    assert.ok(Math.abs(sun[3] - 2 * Math.PI / 180) < 1e-6);
    assert.ok(moon[5] < 0, "by day the moon is below the horizon (opposite the sun)");
    assert.equal(stars[3], 0, "no stars by day");
    environment.SetPhase(0.9);
    assert.ok(stars[3] > 0.9, "stars at night");
    assert.ok(moon[5] > 0, "the moon is up at night");
    const scaled = new Environment({ profile: { ...clone(LAYERED), sky: { ...LAYERED.sky, bodies: [{ type: "sun", elevationScale: 0.5 }] } } });
    scaled.Attach(new Scene3D());
    const disc = scaled.layers[0].instance.sky.data;
    assert.ok(Math.abs(Math.asin(disc[5]) * 180 / Math.PI - scaled.state.sunElevation * 0.5) < 1e-3, "elevationScale lowers the drawn disc only");
});

function renderSetup(camera) {
    const gl = RecordingGL();
    const canvas = { width: 320, height: 180, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null }); // #113: the pre-FXAA-default frames
    const scene = new Scene3D();
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial() }));
    scene.Add(new DirectionalLight({ direction: [-0.3, -1, -0.2] }));
    return { gl, renderer, scene, camera };
}

test("renderer: sky layers stay inside the one sky draw (either camera); grading is one extra full-screen pass", () => {
    for (const camera of [new PerspectiveCamera({ position: [0, 1, 5] }), new OrthographicCamera({ position: [5, 4, 5], viewHeight: 6 })]) {
        const { gl, renderer, scene } = renderSetup(camera);
        const environment = new Environment({ profile: clone(BASE) }).Attach(scene);
        renderer.Render(scene, camera);
        assert.equal(gl.values.has("gfSkyLayer0Data"), false, "no layers: the plain sky program");
        const plain = gl.draws.length;
        environment.SetProfile(clone(LAYERED));
        const before = gl.draws.length;
        renderer.Render(scene, camera);
        assert.equal(renderer.stats.sky, 1);
        assert.equal(renderer.stats.grading, 1);
        assert.equal(renderer.stats.drawCalls, 1, "no mesh draws added");
        assert.deepEqual(gl.draws.slice(before).map(draw => draw.call), ["drawElements", "drawArrays", "drawArrays"], "mesh, sky (with its layers), grading");
        assert.equal(gl.draws.length - before, plain + 1, "one more draw than without layers: the grading pass");
        for (let index = 0; index < 6; index++) assert.ok(gl.values.has(`gfSkyLayer${index}Data`), `layer ${index} uniforms`);
        assert.ok(gl.values.has("uGrade"));
        environment.Detach();
        renderer.Render(scene, camera);
        assert.equal(renderer.stats.grading, 0, "Detach removes the grade");
    }
});

test("sky layers register without engine changes; Sky.layers can be used without an Environment", () => {
    RegisterSkyLayerType("test-tint", { vec4s: 1, fragment: prefix => `uniform vec4 ${prefix}Data[1];\nvoid ${prefix}(vec3 d, inout vec3 color) { color *= ${prefix}Data[0].rgb; }\n` });
    const layer = CreateSkyLayer("test-tint");
    layer.data.set([1, 0.5, 0.5, 0]);
    const camera = new PerspectiveCamera({ position: [0, 1, 5] });
    const { gl, renderer, scene } = renderSetup(camera);
    scene.sky = new Sky({ type: "gradient", layers: [layer] });
    renderer.Render(scene, camera);
    assert.equal(renderer.stats.sky, 1);
    assert.deepEqual([...gl.values.get("gfSkyLayer0Data")], [1, 0.5, 0.5, 0]);
    assert.throws(() => RegisterSkyLayerType("broken", { vec4s: 0, fragment: () => "" }), TypeError);
    scene.grading = new ColorGrading({ contrast: 1.2 });
    renderer.Render(scene, camera);
    assert.equal(renderer.stats.grading, 1);
    assert.ok(Math.abs(gl.values.get("uGrade")[1] - 1.2) < 1e-6);
    scene.grading.enabled = false;
    renderer.Render(scene, camera);
    assert.equal(renderer.stats.grading, 0);
});
