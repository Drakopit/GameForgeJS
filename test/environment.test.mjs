// Environment foundation: profile contract, curves, time model, quality levels, sky rays, scene hooks.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Environment, EnvironmentProfile, EnvironmentProfileError, ENVIRONMENT_SCHEMA, SharedTimeProvider, EnvironmentRandom,
    CompileCurve, EvaluateCurve, ParseColor, SkyRayMatrix, Sky, RegisterSkyType, RegisterEnvironmentLayer,
    Scene3D, PerspectiveCamera, OrthographicCamera, DirectionalLight, AmbientLight, HemisphereLight, SceneManifest3D,
    WebGL3DRenderer, Mesh, PrimitiveMesh, StandardMaterial, UnlitMaterial, Transform3D,
} from "../src/3d/index.js";
import { SceneDocument } from "../src/core/index.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

/** A full profile touching every block and layer group. */
const SAMPLE = Object.freeze({
    schema: ENVIRONMENT_SCHEMA,
    name: "valley-day",
    description: "Test profile",
    time: { mode: "cycle", phase: 0.3, dayLength: 600, speed: 2, seed: 7 },
    sky: {
        type: "procedural",
        zenith: [[0, "#0b1230"], [0.5, [0.25, 0.47, 0.78]]],
        horizon: [[0, "#1d2440"], [0.5, "#b7d3e8"]],
        ground: "#4a4f44",
        exponent: 0.7, sunGlow: [[0.25, 0.8], [0.5, 0.3]], haze: 0.7, exposure: 1.1, rotation: 30,
        orthographic: { fov: 70, pitch: 8 },
        sun: { azimuth: 140, maxElevation: 55, color: "#ffe3b0", intensity: { keys: [[0.2, 0], [0.5, 1.4], [0.8, 0]], interpolation: "smooth" } },
        bodies: [{ type: "stars", id: "stars", minQuality: 2, density: 0.5 }, { type: "moon", phase: 0.5 }],
    },
    atmosphere: {
        fog: { mode: "exp", color: "sky", density: 0.02, near: 4, height: { density: 0.08, base: 0, falloff: 0.6 } },
        wind: { direction: [1, 1], strength: [[0, 0.2], [0.5, 0.6]], gust: 0.3 },
        layers: [{ type: "clouds", coverage: 0.4, minQuality: 2 }, { type: "weather", kind: "rain", minQuality: 1 }],
    },
    distant: { layers: [{ type: "parallax", image: "hills", parallax: 0.2 }] },
    lighting: {
        sun: { drive: true, minElevation: 15 },
        ambient: { intensity: [[0, 0.08], [0.5, 0.25]] },
        hemisphere: { sky: "#9ec3e6", ground: "#4a5a3a", intensity: 0.3 },
    },
});

const clone = value => structuredClone(value);
const near = (a, b, epsilon = 1e-6) => Math.abs(a - b) < epsilon;

function sceneWithLights() {
    const scene = new Scene3D({ backgroundColor: [0.1, 0.2, 0.3, 1], fog: { color: [0.5, 0.5, 0.5], near: 10, far: 50 } });
    const sun = scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.3], color: [1, 1, 1], intensity: 1 }));
    const ambient = scene.Add(new AmbientLight({ intensity: 0.2 }));
    const hemisphere = scene.Add(new HemisphereLight({ intensity: 0.1 }));
    return { scene, sun, ambient, hemisphere };
}

test("profile: a full profile and the default are valid; warnings for unknown keys and unregistered types", () => {
    const report = EnvironmentProfile.Validate(SAMPLE);
    assert.deepEqual(report.errors, []);
    assert.ok(report.valid);
    assert.ok(EnvironmentProfile.Validate(EnvironmentProfile.Default()).valid);
    const extended = { ...clone(SAMPLE), futureBlock: { x: 1 }, atmosphere: { layers: [{ type: "fireflies" }] } };
    const loose = EnvironmentProfile.Validate(extended);
    assert.ok(loose.valid, "unknown keys and layer types are forward compatible");
    assert.deepEqual(loose.warnings.map(w => w.path).sort(), ["atmosphere.layers[0].type", "futureBlock"]);
});

test("profile: invalid profiles report every problem with its path", () => {
    const cases = [
        [null, ""],
        [{ name: "x" }, "schema"],
        [{ schema: "gameforge.ui-theme/1" }, "schema"],
        [{ ...clone(SAMPLE), time: { mode: "sometimes", phase: 2 } }, "time.mode"],
        [{ ...clone(SAMPLE), time: { phase: 2 } }, "time.phase"],
        [{ ...clone(SAMPLE), sky: { type: "gradient", zenith: [[0.5, "#000000"], [0.2, "#ffffff"]] } }, "sky.zenith"],
        [{ ...clone(SAMPLE), sky: { type: "gradient", horizon: "blue" } }, "sky.horizon"],
        [{ ...clone(SAMPLE), sky: { type: "cubemap" } }, "sky"],
        [{ ...clone(SAMPLE), sky: { type: "cubemap", images: { px: "a" } } }, "sky.images"],
        [{ ...clone(SAMPLE), sky: { type: "equirect" } }, "sky.image"],
        [{ ...clone(SAMPLE), sky: { type: "shader", source: "void main() {}" } }, "sky.source"],
        [{ ...clone(SAMPLE), world: { grid: [] } }, "world"],
        [{ ...clone(SAMPLE), atmosphere: { layers: [{ type: "parallax" }] } }, "atmosphere.layers[0].type"],
        [{ ...clone(SAMPLE), atmosphere: { layers: [{ type: "clouds", id: "a" }, { type: "clouds", id: "a" }] } }, "atmosphere.layers[1].id"],
        [{ ...clone(SAMPLE), atmosphere: { fog: { mode: "linear", near: 30, far: 10 } } }, "atmosphere.fog.far"],
        [{ ...clone(SAMPLE), distant: { layers: [{ type: "parallax", minQuality: 5 }] } }, "distant.layers[0].minQuality"],
    ];
    for (const [json, path] of cases) {
        const report = EnvironmentProfile.Validate(json);
        assert.equal(report.valid, false, `invalid: ${JSON.stringify(json)?.slice(0, 80)}`);
        assert.ok(report.errors.some(issue => issue.path === path), `${path} in ${JSON.stringify(report.errors)}`);
    }
    assert.throws(() => EnvironmentProfile.Parse({ schema: ENVIRONMENT_SCHEMA, time: { phase: -1 } }), EnvironmentProfileError);
});

test("profile: versioning — other major versions are refused with a clear message", () => {
    const report = EnvironmentProfile.Validate({ ...clone(SAMPLE), schema: "gameforge.environment/2" });
    assert.equal(report.valid, false);
    assert.match(report.errors[0].message, /version 2 is not supported \(this engine reads version 1\)/);
});

test("profile: serialization round trip keeps the JSON exactly (value forms and unknown keys)", () => {
    const json = { ...clone(SAMPLE), futureBlock: { keep: [1, 2] } };
    const text = JSON.stringify(json);
    const profile = EnvironmentProfile.Parse(JSON.parse(text));
    assert.equal(JSON.stringify(EnvironmentProfile.Serialize(profile)), text);
    const environment = new Environment({ profile });
    environment.Update(3);
    assert.equal(JSON.stringify(EnvironmentProfile.Serialize(environment.profile)), text, "running it does not change the document");
    const merged = EnvironmentProfile.Merge(json, { time: { phase: 0.8 }, sky: { bodies: [] } });
    assert.equal(merged.time.phase, 0.8);
    assert.equal(merged.time.dayLength, 600);
    assert.deepEqual(merged.sky.bodies, []);
    assert.equal(json.time.phase, 0.3, "Merge does not touch its input");
    const fields = EnvironmentProfile.Fields();
    assert.ok(fields.some(field => field.path === "sky.zenith" && field.type === "gradient"));
    assert.ok(fields.some(field => field.path === "time.mode" && field.type === "select" && field.options.includes("shared")));
    assert.ok(fields.some(field => field.path === "atmosphere.layers" && field.layers === "atmosphere"));
    // The editor's inspector vocabulary (component-form.js) plus "code"; time-of-day fields are marked.
    const vocabulary = ["string", "number", "range", "select", "boolean", "vec2", "color", "curve", "gradient", "image", "json", "code"];
    assert.deepEqual(fields.filter(field => !vocabulary.includes(field.type)), []);
    assert.deepEqual(fields.find(field => field.path === "sky.zenith"), { path: "sky.zenith", type: "gradient", kind: "curve", constantType: "color" });
    assert.deepEqual(fields.find(field => field.path === "sky.sun.intensity"), { path: "sky.sun.intensity", type: "curve", kind: "curve", constantType: "number", min: 0, max: 64 });
    assert.equal(fields.find(field => field.path === "lighting.sun.drive").type, "boolean");
    assert.equal(fields.find(field => field.path === "atmosphere.wind.direction").type, "vec2");
    assert.equal(fields.find(field => field.path === "name").type, "string");
    assert.equal(fields.find(field => field.path === "sky.exponent").kind, "value");
    assert.ok(fields.find(field => field.path === "atmosphere.fog.color").allowsSky);
    assert.ok(fields.find(field => field.path === "sky.orthographic.pitch").nullable);
});

test("curves: constants, keyed values, wrap-around midnight, step and smooth", () => {
    assert.deepEqual(ParseColor("#ff8000"), [1, 128 / 255, 0]);
    assert.deepEqual(ParseColor("#f80"), [1, 136 / 255, 0]);
    assert.equal(ParseColor("orange"), null);
    const out = [0, 0, 0];
    assert.equal(EvaluateCurve(CompileCurve(0.7, "number"), 0.123, out)[0], 0.7);
    const keyed = CompileCurve([[0.25, 0], [0.5, 1], [0.75, 0]], "number");
    assert.equal(EvaluateCurve(keyed, 0.375, out)[0], 0.5);
    assert.equal(EvaluateCurve(keyed, 0.5, out)[0], 1);
    assert.ok(near(EvaluateCurve(keyed, 1.375, out)[0], 0.5), "phase wraps");
    // Between the last key (0.75) and the first (0.25 next day): halfway at 0 (midnight).
    const wrap = CompileCurve([[0.25, 10], [0.75, 20]], "number");
    assert.ok(near(EvaluateCurve(wrap, 0, out)[0], 15));
    assert.ok(near(EvaluateCurve(wrap, 0.875, out)[0], 17.5));
    assert.equal(EvaluateCurve(CompileCurve({ keys: [[0, 1], [0.5, 3]], interpolation: "step" }, "number"), 0.49, out)[0], 1);
    assert.ok(near(EvaluateCurve(CompileCurve({ keys: [[0, 0], [0.5, 1]], interpolation: "smooth" }, "number"), 0.125, out)[0], 0.15625));
    const colors = CompileCurve([[0, "#000000"], [0.5, [1, 0.5, 0]]], "color");
    assert.deepEqual(EvaluateCurve(colors, 0.25, out), [0.5, 0.25, 0]);
});

test("time: fixed stays, cycle advances with frame time, shared follows the provider", () => {
    const fixed = new Environment({ profile: { schema: ENVIRONMENT_SCHEMA, time: { mode: "fixed", phase: 0.6 } } });
    fixed.Update(1000);
    assert.equal(fixed.state.phase, 0.6);
    const cycle = new Environment({ profile: { schema: ENVIRONMENT_SCHEMA, time: { mode: "cycle", phase: 0.9, dayLength: 100, speed: 2 } } });
    cycle.Update(10);
    assert.ok(near(cycle.state.phase, 0.1) && cycle.state.day === 1, `cycle wraps into the next day: ${cycle.state.phase}`);
    let now = 1_000_000;
    const provider = new SharedTimeProvider({ epoch: 1_000_000, seed: 42, clock: () => now });
    const shared = new Environment({ profile: { schema: ENVIRONMENT_SCHEMA, time: { mode: "shared", phase: 0.25, dayLength: 1000 } }, provider });
    now += 250_000; // a quarter of a 1000 s day
    shared.Update(0.016);
    assert.ok(near(shared.state.phase, 0.5));
    assert.equal(shared.state.seed, 42);
    shared.SetPhase(0.9);
    assert.ok(near(shared.state.phase, 0.5), "shared time is not moved locally");
});

test("time: shared clocks are deterministic — same epoch + seed + time give the same state everywhere", () => {
    const profile = { ...clone(SAMPLE), time: { mode: "shared", phase: 0.2, dayLength: 2880 } };
    const serverTime = Date.UTC(2026, 11, 7, 18, 30);
    // Two machines whose local clocks disagree by 37 s, both resynced to the same server time.
    const a = new SharedTimeProvider({ epoch: Date.UTC(2026, 0, 1), seed: 99, serverTime, localTime: 5_000, clock: () => 5_000 + 1_234 });
    const b = new SharedTimeProvider({ epoch: 0, seed: 1, clock: () => 42_000 + 1_234 });
    b.Resync({ serverTime, localTime: 42_000, epoch: Date.UTC(2026, 0, 1), seed: 99, state: { weather: "rain" } });
    a.Resync({ state: { weather: "rain" } });
    const first = new Environment({ profile, provider: a }), second = new Environment({ profile, provider: b });
    first.Update(0.016); second.Update(0.5);
    assert.deepEqual(JSON.parse(JSON.stringify(first.state)), JSON.parse(JSON.stringify(second.state)));
    assert.deepEqual(first.state.shared, { weather: "rain" });
    assert.equal(EnvironmentRandom(99, first.state.day, 3), EnvironmentRandom(99, second.state.day, 3));
    assert.notEqual(EnvironmentRandom(99, 10, 3), EnvironmentRandom(99, 11, 3));
    // Without a provider, shared mode runs on the local clock with the profile's epoch and seed.
    const local = new Environment({ profile: { schema: ENVIRONMENT_SCHEMA, time: { mode: "shared", epoch: 0, seed: 5 } } });
    local.Update(0);
    assert.equal(local.state.seed, 5);
});

test("quality: level 0 is flat and frozen, 1 is a gradient, 2-3 the profile's sky; layers by minQuality", () => {
    RegisterEnvironmentLayer("test-counter", { group: "atmosphere", Create: () => ({ updates: 0, Update() { this.updates++; } }) });
    const profile = { ...clone(SAMPLE), atmosphere: { ...clone(SAMPLE.atmosphere), layers: [...SAMPLE.atmosphere.layers, { type: "test-counter", minQuality: 1 }] } };
    const { scene } = sceneWithLights();
    const environment = new Environment({ profile, quality: 0 }).Attach(scene);
    environment.Update(100);
    assert.equal(scene.sky, null, "no sky pass");
    assert.deepEqual(scene.backgroundColor.slice(0, 3), environment.state.skyHorizon, "background is the horizon");
    assert.equal(environment.state.phase, 0.3, "time fixed at time.phase");
    assert.equal(scene.fog.height.density, 0, "no height fog");
    assert.deepEqual(environment.layers.map(layer => layer.definition.type), ["parallax"], "only static layers with minQuality 0");
    environment.SetQuality(1);
    assert.equal(scene.sky.type, "gradient", "procedural falls back to the gradient");
    assert.ok(scene.fog.height.density > 0);
    assert.deepEqual(environment.layers.map(layer => layer.definition.type).sort(), ["moon", "parallax", "test-counter", "weather"]);
    environment.Update(1);
    assert.ok(environment.state.phase > 0.3, "time runs from level 1");
    assert.equal(environment.layers.find(layer => layer.definition.type === "test-counter").instance.updates, 1);
    environment.SetQuality(3);
    assert.equal(scene.sky.type, "procedural");
    assert.equal(environment.layers.length, 6);
    assert.equal(environment.layers.find(layer => layer.definition.type === "clouds").instance.implemented, true, "clouds are drawn in the sky pass (E2)");
    assert.equal(environment.layers.find(layer => layer.definition.type === "weather").instance.implemented, false, "weather is still a declared no-op");
});

test("environment: drives sky, fog and lights, and Detach restores the scene", () => {
    const { scene, sun, ambient, hemisphere } = sceneWithLights();
    const before = { fog: scene.fog, background: [...scene.backgroundColor], direction: [...sun.direction], ambient: ambient.intensity, hemi: [...hemisphere.skyColor] };
    const environment = new Environment({ profile: clone(SAMPLE) }).Attach(scene);
    environment.SetPhase(0.5);
    assert.equal(scene.environment, environment);
    assert.ok(scene.sky?.isSky);
    assert.equal(scene.fog.mode, "exp");
    assert.deepEqual(scene.fog.color, environment.state.skyHorizon, "fog colour follows the sky");
    assert.ok(sun.direction[1] < 0 && near(sun.intensity, 1.4), "the sun light follows the profile at noon");
    assert.ok(near(ambient.intensity, 0.25));
    assert.deepEqual(hemisphere.skyColor, ParseColor("#9ec3e6"));
    environment.SetPhase(0.0);
    assert.ok(environment.state.sunDirection[1] > 0, "the true sun is below the horizon at midnight");
    assert.ok(-Math.asin(sun.direction[1] / Math.hypot(...sun.direction)) * 180 / Math.PI >= 15 - 1e-6, "the driven light keeps minElevation");
    environment.Detach();
    assert.equal(scene.environment, null);
    assert.equal(scene.sky, null);
    assert.equal(scene.fog, before.fog);
    assert.deepEqual([...scene.backgroundColor], before.background);
    assert.deepEqual(sun.direction, before.direction);
    assert.equal(ambient.intensity, before.ambient);
    assert.deepEqual(hemisphere.skyColor, before.hemi);
});

test("sky rays: perspective rays match the camera's picking rays; orthographic uses a virtual perspective", () => {
    const camera = new PerspectiveCamera({ fov: 50, position: [3, 2, 6], target: [0, 1, 0] });
    camera.UpdateProjection(16 / 9);
    const ray = SkyRayMatrix(new Float32Array(9), camera.projectionMatrix, camera.viewMatrix);
    const direction = (m, x, y) => { const d = [0, 1, 2].map(i => m[i] * x + m[3 + i] * y + m[6 + i]); const l = Math.hypot(...d); return d.map(v => v / l); };
    for (const [x, y] of [[0, 0], [1, 1], [-1, 0.5], [0.3, -1]]) {
        const pick = camera.ScreenRay((x + 1) * 800, (1 - y) * 450, 1600, 900).direction;
        const sky = direction(ray, x, y);
        assert.ok(near(sky[0], pick.x, 1e-4) && near(sky[1], pick.y, 1e-4) && near(sky[2], pick.z, 1e-4), `ray at ${x},${y}`);
    }
    // Isometric orthographic camera looking down 35°: all its real rays are parallel and point at
    // the ground; the virtual perspective (pitch 12° up, 60° fov) shows a horizon.
    const iso = new OrthographicCamera({ position: [20, 14, 20], target: [0, 0, 0], viewHeight: 13, far: 100 });
    iso.UpdateProjection(16 / 9);
    const virtual = SkyRayMatrix([], iso.projectionMatrix, iso.viewMatrix, { fov: 60, pitch: 12 });
    const center = direction(virtual, 0, 0);
    assert.ok(near(Math.asin(center[1]) * 180 / Math.PI, 12, 1e-4), "centre ray at the virtual pitch");
    assert.ok(near(Math.atan2(center[0], center[2]), Math.atan2(-20, -20), 1e-6), "same heading as the camera");
    assert.ok(direction(virtual, 0, -1)[1] < 0 && direction(virtual, 0, 1)[1] > 0, "a horizon crosses the screen");
    const own = SkyRayMatrix([], iso.projectionMatrix, iso.viewMatrix, { fov: 60, pitch: null });
    assert.ok(direction(own, 0, 0)[1] < 0, "pitch null keeps the camera's own (downward) pitch");
    // A rotated sky samples the direction turned the other way about the up axis.
    const turned = SkyRayMatrix([], camera.projectionMatrix, camera.viewMatrix, { rotation: Math.PI / 2 });
    const a = direction(ray, 0, 0), b = direction(turned, 0, 0);
    assert.ok(near(b[0], -a[2], 1e-5) && near(b[2], a[0], 1e-5) && near(b[1], a[1], 1e-6));
});

test("scene path: settings.environment reaches the runtime (named, overridden, inline); invalid is skipped", () => {
    const document = new SceneDocument({ format: "gameforgejs.scene", version: 1, dimension: "3d", name: "s", nodes: [],
        settings: { backgroundColor: [0.1, 0.1, 0.1, 1], environment: { profile: "valley", overrides: { time: { phase: 0.75 } } } } });
    const manifest = document.ToManifest3D();
    assert.deepEqual(manifest.environment, { profile: "valley", overrides: { time: { phase: 0.75 } } });
    const assets = { image: () => null, texture: () => null, shader: () => null, model: () => false, json: name => (name === "valley" ? clone(SAMPLE) : null) };
    const content = SceneManifest3D.Create(manifest, { assets, environment: { quality: 2 } });
    assert.ok(content.environment instanceof Environment);
    assert.equal(content.scene.environment, content.environment);
    assert.equal(content.environment.state.phase, 0.75);
    assert.equal(content.environment.quality, 2);
    assert.ok(content.scene.sky?.isSky);
    const inline = SceneManifest3D.Create({ environment: EnvironmentProfile.Default() }, { assets });
    assert.equal(inline.scene.sky.type, "gradient");
    const warn = console.warn; const warnings = [];
    console.warn = message => warnings.push(message);
    try {
        const missing = SceneManifest3D.Create({ backgroundColor: [0, 0, 0, 1], environment: "nowhere" }, { assets });
        const invalid = SceneManifest3D.Create({ environment: { schema: "gameforge.environment/9" } }, { assets });
        assert.equal(missing.environment, null);
        assert.equal(missing.scene.sky, null);
        assert.equal(invalid.environment, null);
        assert.equal(warnings.length, 2);
    } finally { console.warn = warn; }
    const plain = SceneManifest3D.Create({}, { assets });
    assert.equal(plain.environment, null, "no environment: the scene is as before");
    assert.equal(plain.scene.sky, null);
});

function renderSetup(camera) {
    const gl = RecordingGL();
    const canvas = { width: 320, height: 180, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null }); // #113: the pre-FXAA-default frames
    const scene = new Scene3D();
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial() }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new UnlitMaterial({ transparent: true }), transform: new Transform3D({ position: [0, 0, 0.5] }) }));
    return { gl, renderer, scene, camera };
}

test("renderer: the sky is one full-screen draw between opaque and transparent meshes, with either camera", () => {
    for (const camera of [new PerspectiveCamera({ position: [0, 1, 5] }), new OrthographicCamera({ position: [5, 4, 5], viewHeight: 6 })]) {
        const { gl, renderer, scene } = renderSetup(camera);
        renderer.Render(scene, camera);
        assert.equal(renderer.stats.sky, 0, "no sky, no skybox: no sky pass (as before)");
        const before = gl.draws.length;
        scene.sky = new Sky({ type: "gradient", params: { zenith: [0, 0, 1] } });
        renderer.Render(scene, camera);
        const frame = gl.draws.slice(before).map(draw => draw.call);
        assert.deepEqual(frame, ["drawElements", "drawArrays", "drawElements"], "opaque, sky (full-screen triangle), transparent");
        assert.equal(renderer.stats.sky, 1);
        assert.equal(renderer.stats.drawCalls, 2, "the sky is not a mesh draw");
    }
});

test("renderer: fog modes and environment uniforms; custom sky types register without engine changes", () => {
    const camera = new PerspectiveCamera({ position: [0, 1, 5] });
    const { gl, renderer, scene } = renderSetup(camera);
    renderer.Render(scene, camera);
    assert.equal(gl.values.get("uFogMode"), 0);
    assert.deepEqual([...gl.values.get("uFogHeight")], [0, 0, 1], "without fog: linear mode, no height fog");
    scene.fog = { color: [1, 1, 1], near: 2, far: 0, mode: "exp2", density: 0.1, height: { density: 0.3, base: 1, falloff: 0.5 } };
    renderer.Render(scene, camera);
    assert.equal(gl.values.get("uFogMode"), 2);
    assert.equal(gl.values.get("uFogDensity"), 0.1);
    assert.deepEqual([...gl.values.get("uFogHeight")], [0.3, 1, 0.5]);
    new Environment({ profile: clone(SAMPLE) }).Attach(scene).SetPhase(0.5);
    renderer.Render(scene, camera);
    assert.equal(gl.values.get("uEnvDayPhase"), 0.5);
    assert.deepEqual([...gl.values.get("uEnvSunDirection")], scene.environment.state.sunDirection);
    RegisterSkyType("test-checker", {
        fragment: "uniform float uChecker; vec3 gfSky(vec3 direction) { return vec3(step(0.0, direction.y) * uChecker); }",
        Bind: (binder, sky) => binder.Uniform("uChecker", sky.params.checker ?? 1),
    });
    scene.environment.Detach();
    scene.sky = new Sky({ type: "test-checker", params: { checker: 0.5 } });
    renderer.Render(scene, camera);
    assert.equal(renderer.stats.sky, 1);
    scene.sky = new Sky({ type: "shader", params: { source: "vec3 gfSky(vec3 d) { return d * 0.5 + 0.5; }" } });
    renderer.Render(scene, camera);
    assert.equal(renderer.stats.sky, 1);
    scene.sky = new Sky({ type: "equirect", params: { image: null } });
    renderer.Render(scene, camera);
    assert.equal(renderer.stats.sky, 0, "an image sky whose image is not loaded is skipped (background shows)");
});
