// SC1-19: image-based lighting from the environment profile (`lighting.ibl: { image, intensity,
// rotation }`). The Environment adds an EnvironmentLight (source: the profile's sky or a `.hdr`
// from resources.json `images`), Level3D.BuildFromScene bakes it, and a profile without `ibl`
// draws call for call as master did.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    Environment, EnvironmentProfile, EnvironmentLight, Level3D, WebGL3DRenderer, Scene3D, DecodeRadiance, SceneManifest3D,
    DirectionalLight, module3D,
} from "../src/3d/index.js";
import { AssetManager, SceneDocument } from "../src/core/index.js";
import { LoggingGL } from "./support/LegacyScene.mjs";
import { GenerateHdr } from "./fixtures/hdr-fixture.mjs";

const hash = lines => createHash("sha256").update(lines.join("\n")).digest("hex");
const near = (actual, expected, epsilon = 1e-9) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);

/** A profile: a procedural sky, a sun, and `ibl` when given. */
const profile = ibl => ({
    schema: "gameforge.environment/1", name: "ibl-test", time: { mode: "fixed", phase: 0.4 },
    sky: { type: "gradient", zenith: "#3d6fb6", horizon: "#b9d1e4", ground: "#5b6152", sun: { azimuth: 140 } },
    ...(ibl === undefined ? {} : { lighting: { ibl } }),
});

/** A 3D scene with a ggx sphere, a sun and the profile inline in settings.environment. */
const sceneJson = environment => ({
    format: "gameforgejs.scene", version: 1, dimension: "3d", id: "s", name: "s",
    settings: { backgroundColor: [0.1, 0.2, 0.3, 1], camera: { position: [0, 1, 4], target: [0, 0, 0] }, ...(environment ? { environment } : {}) },
    nodes: [
        { id: "sun", type: "Light3D", transform: { position: [0, 5, 0] }, components: { Light: { type: "directional", direction: [-0.4, -1, -0.3] } } },
        { id: "ball", type: "Node3D", components: { Mesh: "sphere", Material: { type: "standard", brdf: "ggx", color: [0.9, 0.9, 0.9, 1], roughness: 0.3, metallic: 1 } } },
    ],
});

/** A Level3D as OnStart leaves it (renderer on a canvas), with an asset resolver. */
function level(gl, assets = null) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const instance = new Level3D({ width: 640, height: 360, useUI: false, usePhysics: false });
    instance.context = { assets, services: new Map() };
    instance.renderer = new WebGL3DRenderer(canvas, { clearColor: instance.clearColor, assets: null, aa: null }); // #113: master's (pre-FXAA-default) frames
    return instance;
}

/** The HDR panorama as the AssetManager stores a `.hdr` image. */
const PANORAMA = DecodeRadiance(GenerateHdr());

/**
 * The GL hash of BuildFromScene plus two frames of `sceneJson(profile())` (no ibl), recorded on
 * master 9b6e2ae with this file's scene and LoggingGL (before lighting.ibl existed).
 */
const MASTER_NO_IBL = { calls: 457, hash: "f1d550f4fb1aeb38b452dd53851ffa87fc106f5aaa0c51864058fcd4b0742968" };

test("profile: lighting.ibl validates with paths, round-trips, and Fields() describes it for editors", () => {
    for (const ibl of [{}, { image: "sky" }, { image: "night_sky", intensity: 0.6, rotation: -90 }, { intensity: [[0, 0.1], [0.5, 1.5]] }]) {
        const report = EnvironmentProfile.Validate(profile(ibl));
        assert.deepEqual([report.errors, report.warnings], [[], []], JSON.stringify(ibl));
    }
    const bad = EnvironmentProfile.Validate(profile({ image: "", intensity: 20, rotation: 400, size: 64 }));
    assert.deepEqual(bad.errors.map(issue => issue.path), ["lighting.ibl.image", "lighting.ibl.intensity", "lighting.ibl.rotation"]);
    assert.deepEqual(bad.warnings.map(issue => issue.path), ["lighting.ibl.size"]);
    assert.deepEqual(EnvironmentProfile.Validate(profile({ image: 3 })).errors.map(issue => issue.path), ["lighting.ibl.image"]);
    const text = JSON.stringify(profile({ image: "night_sky", intensity: 0.6, rotation: -90 }));
    assert.equal(JSON.stringify(EnvironmentProfile.Serialize(EnvironmentProfile.Parse(JSON.parse(text)))), text);

    const fields = EnvironmentProfile.Fields().filter(field => field.path.startsWith("lighting.ibl."));
    assert.deepEqual(fields, [
        {
            path: "lighting.ibl.image", type: "image", kind: "value", allowsSky: true, accept: [".hdr"], default: "sky",
            description: 'Image-based lighting source: "sky" (the profile\'s sky) or a resources.json image of an equirect .hdr panorama',
        },
        { path: "lighting.ibl.intensity", type: "curve", kind: "curve", constantType: "number", min: 0, max: 16, default: 1, description: 'Multiplier of the environment\'s radiance (brdf: "ggx" materials)' },
        { path: "lighting.ibl.rotation", type: "range", kind: "value", min: -360, max: 360, default: 0, unit: "deg", description: "Rotation of the environment about the world up axis" },
    ]);
    // Fields without these keys are described as before.
    assert.deepEqual(EnvironmentProfile.Fields().find(field => field.path === "sky.image"), { path: "sky.image", type: "image", kind: "value" });
});

test("Environment: lighting.ibl adds an EnvironmentLight while attached (sky or .hdr source); none without it", () => {
    const plain = new Scene3D();
    plain.Add(new DirectionalLight());
    const none = new Environment({ profile: profile() }).Attach(plain);
    assert.equal(none.ibl, null);
    assert.deepEqual(plain.lights.map(light => light.type), ["directional"]);

    const scene = new Scene3D();
    const sky = new Environment({ profile: profile({ intensity: [[0, 0.5], [0.5, 1.5]], rotation: 90 }) }).Attach(scene);
    assert.ok(sky.ibl instanceof EnvironmentLight);
    assert.equal(sky.ibl.source, "sky");
    assert.ok(scene.lights.includes(sky.ibl));
    near(sky.ibl.intensity, 0.5 + (0.4 / 0.5) * 1.0, 1e-6);
    near(sky.ibl.rotation, Math.PI / 2);
    const light = sky.ibl, version = light.version;
    sky.Update(1);
    assert.equal(light.version, version, "Update does not re-bake");
    sky.SetPhase(0.25);
    assert.equal(light.version, version + 1, "a seek re-bakes a sky source");
    near(light.intensity, 0.5 + (0.25 / 0.5) * 1.0, 1e-6);
    sky.SetQuality(0);
    assert.equal(sky.ibl, null, "off at quality 0");
    assert.equal(scene.lights.length, 0);
    sky.SetQuality(3);
    assert.ok(scene.lights.includes(sky.ibl));
    sky.Detach();
    assert.equal(scene.lights.length, 0, "Detach removes it");

    // A .hdr image: the light waits for it, then uses its data; a different image makes a new light.
    let loaded = null;
    const assets = { image: name => (name === "studio" ? loaded : null) };
    const hdrScene = new Scene3D();
    const hdr = new Environment({ profile: profile({ image: "studio", intensity: 2 }), assets }).Attach(hdrScene);
    assert.equal(hdr.ibl, null, "not loaded yet");
    loaded = PANORAMA;
    hdr.Update(0);
    assert.equal(hdr.ibl.source, PANORAMA);
    assert.equal(hdr.ibl.intensity, 2);
    const first = hdr.ibl;
    hdr.SetProfile(profile({ image: "sky" }));
    assert.notEqual(hdr.ibl, first);
    assert.equal(hdrScene.lights.includes(first), false);
    assert.equal(hdr.ibl.source, "sky");
    hdr.SetProfile(profile());
    assert.equal(hdr.ibl, null);
    assert.equal(hdrScene.lights.length, 0);
    // Not an HDR (an Image, a string): no light.
    const image = new Environment({ profile: profile({ image: "studio" }), assets: { image: () => ({ width: 4, height: 4 }) } }).Attach(new Scene3D());
    assert.equal(image.ibl, null);
});

test("BuildFromScene: a profile without lighting.ibl draws exactly what master drew (same calls, same hash)", () => {
    const gl = LoggingGL();
    const instance = level(gl);
    const content = instance.BuildFromScene(sceneJson(profile()));
    for (let frame = 0; frame < 2; frame++) instance.renderer.Render(instance.scene, instance.camera);
    assert.equal(content.environment.ibl, null);
    assert.equal(gl.log.length, MASTER_NO_IBL.calls);
    assert.equal(hash(gl.log), MASTER_NO_IBL.hash);
    assert.equal(gl.log.some(line => /GF_IBL|uIbl/.test(line)), false);
    assert.equal(instance.renderer.environmentLighting, null);
});

test("BuildFromScene: lighting.ibl with the sky is baked at build time and lights ggx materials", () => {
    const gl = LoggingGL();
    const instance = level(gl);
    const content = instance.BuildFromScene(sceneJson(profile({ intensity: 1.2, rotation: 45 })));
    const light = content.environment.ibl;
    assert.ok(light instanceof EnvironmentLight);
    assert.equal(light.bake?.state, "ready", "baked before the first frame");
    const built = gl.log.length;
    instance.renderer.Render(instance.scene, instance.camera);
    const frame = gl.log.slice(built);
    assert.ok(frame.some(line => line.startsWith("shaderSource(") && line.includes("#define GF_IBL")));
    assert.equal(frame.some(line => line.startsWith("texStorage2D(TEXTURE_CUBE_MAP")), false, "no bake in the frame");
    assert.ok(frame.includes("uniform4fv(#u:uIblParams,[Float32Array:4])"));
    assert.equal(light.intensity, 1.2);
    near(light.rotation, Math.PI / 4);
});

test("BuildFromScene: a .hdr from resources.json images (loaded by the AssetManager) is the IBL source", async () => {
    const assets = new AssetManager({ shared: false });
    const cleanup = assets.RegisterLoader("image/hdr", async entry => {
        assert.equal(entry.path, "env/studio.hdr");
        return DecodeRadiance(GenerateHdr());
    });
    assets.QueueImage("studio", "env/studio.hdr");
    await assets.LoadAll();
    const loaded = assets.GetImage("studio");
    assert.deepEqual([loaded.width, loaded.height, loaded.data.constructor.name], [16, 8, "Float32Array"]);
    const gl = LoggingGL();
    const instance = level(gl, assets);
    const content = instance.BuildFromScene(sceneJson(profile({ image: "studio" })));
    const light = content.environment.ibl;
    assert.equal(light.source, loaded);
    assert.equal(light.bake.state, "ready");
    assert.ok(gl.log.includes("texImage2D(TEXTURE_2D,0,RGBA16F,16,8,0,RGBA,FLOAT,[Float32Array:512])"));
    cleanup();
    assets.Dispose();

    // Without the loader (no module3D): a clear error; module3D registers it.
    const bare = new AssetManager({ shared: false });
    bare.QueueImage("studio", "env/studio.hdr?v=2");
    await assert.rejects(bare.LoadAll(), /\.hdr images require module3D\(\)/);
    bare.Dispose();
    const registered = [];
    module3D().setup({ registerAssetLoader: (type, loader) => registered.push(type), onDispose() {}, services: new Map(), canvas: null, assets: null });
    assert.deepEqual(registered, ["model", "image/hdr"]);
    assert.equal(AssetManager.IsRadiancePath("a/b/Studio.HDR#x"), true);
    assert.equal(AssetManager.IsRadiancePath("a/hdr.png"), false);
});

test("scene document: settings.environment with lighting.ibl round-trips byte for byte", () => {
    const text = JSON.stringify(sceneJson(profile({ image: "studio", intensity: 0.8, rotation: 30 })), null, 2);
    assert.equal(JSON.stringify(new SceneDocument(JSON.parse(text)).ToJSON(), null, 2), text);
    const manifest = new SceneDocument(JSON.parse(text)).ToManifest3D();
    assert.deepEqual(manifest.environment.lighting.ibl, { image: "studio", intensity: 0.8, rotation: 30 });
    assert.equal(SceneManifest3D.Create(manifest, { assets: { image: () => null, texture: () => null, shader: () => null, model: () => false, json: () => null } }).environment.ibl, null, "the .hdr is not loaded: no light yet");
});
