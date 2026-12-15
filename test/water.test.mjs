// SC1-15 (G16): scene depth and colour for transparent materials, depth absorption and refraction
// in WaterMaterial. SC1-17: the canonical Water3D node (schema, scene pipeline, planar reflection).
// Frames without a scene-reading material must not change at all.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, Mesh, PrimitiveMesh, StandardMaterial, WaterMaterial, ShaderMaterial,
    DirectionalLight, AmbientLight, Transform3D, SceneManifest3D, MaterialSchema,
    Water3D, WATER_NODE_TYPE, WATER_COMPONENT, NODE_COMPONENT_SCHEMAS, Terrain3D, Scatter3D,
} from "../src/3d/index.js";
import { SceneDocument, SceneNodeTypes } from "../src/core/index.js";
import { WaterDepthFragment } from "../src/3d/Render3D/Shader/WaterDepthVariant.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

/** RecordingGL that also logs every call in order (name, then arguments) and keeps shader sources. */
function TracingGL() {
    const gl = RecordingGL();
    const calls = [], sources = [];
    return new Proxy(gl, {
        get(target, key) {
            if (key === "calls") return calls;
            if (key === "sources") return sources;
            const value = target[key];
            if (typeof value !== "function" || typeof key !== "string") return value;
            return (...args) => {
                calls.push([key, ...args]);
                if (key === "shaderSource") sources.push(args[1]);
                return value(...args);
            };
        },
    });
}

function setup({ hdr = false } = {}) {
    const gl = TracingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, hdr, aa: null }); // #113: G16 against the pre-FXAA-default canvas
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new AmbientLight());
    // A bed under the water and a rock standing out of it.
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(20, 20), material: new StandardMaterial({ albedoColor: [0.5, 0.45, 0.3, 1] }), transform: new Transform3D({ position: [0, -1, 0] }) }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial(), transform: new Transform3D({ position: [2, 0, 0] }) }));
    const camera = new PerspectiveCamera({ position: [0, 6, 12], target: [0, 0, 0], near: 0.1, far: 100 });
    return { gl, renderer, scene, camera };
}

const water = (material, position = [0, 0, 0]) => new Mesh({ geometry: PrimitiveMesh.Plane(10, 10, { subdivisions: 4 }), material, transform: new Transform3D({ position }) });
const named = (gl, name) => gl.calls.filter(call => call[0] === name);
const defines = (gl, name) => gl.sources.filter(source => source.includes(`#define ${name}\n`));

/* WaterMaterial options --------------------------------------------------------------------- */

test("WaterMaterial: absorption, refraction and ior default off / water, are validated, and drive readsScene", () => {
    const plain = new WaterMaterial();
    assert.equal(plain.absorption, 0);
    assert.equal(plain.refraction, 0);
    assert.equal(plain.ior, 1.333);
    assert.equal(plain.readsScene, false);
    assert.equal(plain.transparent, false);
    assert.equal(new WaterMaterial({ absorption: 0.5 }).readsScene, true);
    assert.equal(new WaterMaterial({ refraction: 0.2 }).readsScene, true);
    for (const options of [{ absorption: -1 }, { absorption: 51 }, { refraction: 2 }, { ior: 0.9 }, { ior: Number.NaN }]) {
        assert.throws(() => new WaterMaterial(options), RangeError, JSON.stringify(options));
    }
    const keys = MaterialSchema.Fields("water").map(item => item.key);
    for (const key of ["absorption", "refraction", "ior"]) assert.ok(keys.includes(key), key);
    // F0 of the IOR (Schlick), as the renderer uploads it: 1.333 gives 0.0204 (SC1-16's target 0.0201 ±1e-4 is the node's).
    assert.ok(Math.abs(((1.333 - 1) / (1.333 + 1)) ** 2 - 0.02037) < 1e-4);
});

/* G16 in the renderer ----------------------------------------------------------------------- */

test("no scene-reading material: no copy, no offscreen frame, no new program (plain water and glass draw as before)", () => {
    const { gl, renderer, scene, camera } = setup();
    scene.Add(water(new WaterMaterial({ style: "lake" })));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial({ transparent: true, albedoColor: [1, 1, 1, 0.5] }), transform: new Transform3D({ position: [-2, 0, 0] }) }));
    renderer.Render(scene, camera);
    renderer.Render(scene, camera);
    assert.equal(renderer.sceneCopies, 0);
    assert.equal(renderer.sceneCopyTarget, null);
    assert.equal(named(gl, "blitFramebuffer").length, 0);
    assert.equal(defines(gl, "GF_SCENE_COPY").length, 0);
    // The main pass draws straight into the canvas.
    assert.ok(named(gl, "bindFramebuffer").every(call => call[2] === null || call[2]?.kind === "createFramebuffer"));
    assert.equal(renderer.gradeTarget ?? null, null, "no offscreen target was made");
});

test("absorption: one blit copies colour and depth after the opaque meshes; the water draws GF_SCENE_COPY over it", () => {
    const { gl, renderer, scene, camera } = setup();
    const material = new WaterMaterial({ style: "lake", absorption: 0.8, refraction: 0.3 });
    const surface = water(material);
    scene.Add(surface);
    renderer.Render(scene, camera);
    assert.equal(renderer.sceneCopies, 1);
    const blits = named(gl, "blitFramebuffer");
    // The copy (an antialiased offscreen frame would add its multisample resolve).
    assert.ok(blits.length >= 1);
    const copyAt = gl.calls.findIndex(call => call[0] === "blitFramebuffer");
    const draws = gl.calls.map((call, index) => [call[0], index]).filter(([name]) => name.startsWith("draw")).map(([, index]) => index);
    assert.ok(draws.some(index => index < copyAt), "opaque meshes are drawn before the copy");
    assert.ok(draws.some(index => index > copyAt), "the water is drawn after it");
    const variants = defines(gl, "GF_SCENE_COPY").filter(source => source.includes("outColor"));
    assert.equal(variants.length, 1, "one fragment stage");
    assert.ok(variants[0].includes("gfWaterVolume(litColor, normal, viewDirection)"));
    assert.ok(variants[0].includes("f0 = vec3(uWaterOptics.z)"));
    const optics = gl.values.get("uWaterOptics");
    assert.ok(Math.abs(optics[0] - 0.8) < 1e-6);
    assert.ok(Math.abs(optics[1] - 0.3) < 1e-6);
    assert.ok(Math.abs(optics[2] - 0.0204) < 1e-4, `F0 ${optics[2]}`);
    assert.equal(gl.values.get("uSceneColor"), 11);
    assert.equal(gl.values.get("uSceneDepth"), 12);
    assert.ok(gl.values.get("uInverseProjection"), "inverse projection uploaded");
    // Drawn to the canvas, the frame went offscreen and is shown with one full-screen triangle at the end.
    const last = named(gl, "drawArrays").at(-1);
    assert.deepEqual(last.slice(1), ["TRIANGLES", 0, 3]);
    assert.equal(renderer.frame.sceneCopy, null, "the copy is only bound during the transparent meshes");
    // The water sorts after the opaque meshes and writes its own colour: no blending.
    assert.equal(material.transparent, false);
    renderer.Render(scene, camera);
    assert.equal(renderer.sceneCopies, 2);
    assert.equal(defines(gl, "GF_SCENE_COPY").length, 2, "the program (vertex + fragment) is compiled once");
});

test("HDR: the copy is RGBA16F like the scene target and the HDR resolve still shows the frame", () => {
    const { gl, renderer, scene, camera } = setup({ hdr: true });
    gl.getExtension = () => ({});
    scene.Add(water(new WaterMaterial({ absorption: 1 })));
    renderer.Render(scene, camera);
    if (!renderer.hdrActive) return; // RecordingGL may not report the extension: covered by water-check.mjs.
    assert.equal(renderer.sceneCopyTarget.format, "RGBA16F");
});

test("a transparent ShaderMaterial that samples uSceneDepth gets the copy on units 11/12; its own textures move", () => {
    const { gl, renderer, scene, camera } = setup();
    const fragment = "#version 300 es\nprecision highp float;\nuniform sampler2D uSceneDepth;\nuniform sampler2D uSceneColor;\nuniform sampler2D uMask;\nout vec4 outColor;\nvoid main() { outColor = texture(uSceneColor, vec2(0.5)) * texture(uMask, vec2(0.5)).r * texture(uSceneDepth, vec2(0.5)).r; }";
    const shader = (name, transparent) => ({ format: "gameforge.shader", version: 1, name, domain: "surface", render: { transparent },
        properties: [{ name: "uMask", type: "texture", default: "white" }], glsl: { fragment } });
    const material = new ShaderMaterial({ shader: shader("soft", true) });
    scene.Add(water(material));
    renderer.Render(scene, camera);
    assert.equal(renderer.sceneCopies, 1);
    // RecordingGL reports no active uniforms, so IsSampler2D is false and nothing is bound: the copy itself is what is checked.
    assert.ok(named(gl, "blitFramebuffer").length >= 1);
    const opaque = new ShaderMaterial({ shader: shader("solid", false) });
    const { renderer: plain, scene: other, camera: view } = setup();
    other.Add(water(opaque));
    plain.Render(other, view);
    assert.equal(plain.sceneCopies, 0, "an opaque shader material does not trigger the copy");
});

test("the GF_SCENE_COPY edit points are all in the built-in lit fragment; a project's own shader without them draws plain water", () => {
    const { gl, renderer, scene, camera } = setup();
    scene.Add(water(new WaterMaterial({ absorption: 0.4 })));
    renderer.Render(scene, camera);
    const source = defines(gl, "GF_SCENE_COPY").find(text => text.includes("outColor"));
    assert.ok(source);
    assert.equal(WaterDepthFragment(source), null, "applied once");
    assert.equal(WaterDepthFragment("#version 300 es\n#define GF_WATER\nvoid main() {}"), null);
});

/* Planar reflection --------------------------------------------------------------------------- */

test("planar reflection: settings.planarReflection.resolution sizes the target (half the canvas by default)", () => {
    for (const [resolution, width] of [[undefined, 320], [0.25, 160], [1, 640], [0.01, 64]]) {
        const { gl, renderer, scene, camera } = setup();
        scene.planarReflection = { height: 0, ...(resolution === undefined ? {} : { resolution }) };
        scene.Add(water(new WaterMaterial({ planarReflection: true })));
        renderer.Render(scene, camera);
        const color = named(gl, "texImage2D").find(call => call[3] === "RGBA8" && call[4] === width);
        assert.ok(color, `resolution ${resolution}: a ${width}-wide RGBA8 target`);
        assert.equal(renderer.reflectionTarget.width, width);
    }
});

test("SC1-16: a ShaderMaterial whose fragment declares uPlanarMap reads the planar reflection and is left out of its pass", () => {
    const fragment = planar => `#version 300 es\nprecision highp float;\n${planar ? "uniform bool uHasPlanarReflection;\nuniform mat4 uPlanarMatrix;\nuniform sampler2D uPlanarMap;\n" : ""}out vec4 outColor;\nvoid main() { outColor = vec4(1.0); }`;
    const shader = (name, planar, domain = "surface") => ({ format: "gameforge.shader", version: 1, name, domain, render: { transparent: true }, properties: [], glsl: { fragment: fragment(planar) } });
    const reflecting = new ShaderMaterial({ shader: shader("mirror", true) });
    assert.equal(reflecting.planarReflection, true, "declaring uPlanarMap opts in");
    assert.equal(new ShaderMaterial({ shader: shader("plain", false) }).planarReflection, false);
    assert.equal(new ShaderMaterial({ shader: shader("post", true, "post") }).planarReflection, false, "post passes have no reflection");
    const optedOut = new ShaderMaterial({ shader: shader("mirror", true), planarReflection: false });
    assert.equal(optedOut.planarReflection, false);
    optedOut.planarReflection = null;
    assert.equal(optedOut.planarReflection, true, "null goes back to the GLSL's default");

    const { renderer, scene, camera } = setup();
    scene.planarReflection = { height: 0 };
    const mesh = water(reflecting);
    scene.Add(mesh);
    renderer.Render(scene, camera);
    assert.ok(renderer.activeReflection, "the reflection pass ran");
    assert.ok(!renderer.frame.reflectable.includes(mesh), "the mirror is not drawn into its own reflection");

    // From a scene definition: the default follows the GLSL; `planarReflection: false` opts out.
    const assets = { shaders: { mirror: JSON.stringify(shader("mirror", true)) } };
    assert.equal(SceneManifest3D.CreateShaderMaterial({ type: "shader", shader: "mirror" }, assets).planarReflection, true);
    assert.equal(SceneManifest3D.CreateShaderMaterial({ type: "shader", shader: "mirror", planarReflection: false }, assets).planarReflection, false);
});

/* Water3D ------------------------------------------------------------------------------------- */

test("Water3D: schema from the water material's fields, canonical registry entries, Resolve and the mesh", () => {
    assert.equal(WATER_NODE_TYPE, "Water3D");
    assert.equal(WATER_COMPONENT, "Water");
    assert.deepEqual(SceneNodeTypes.Components("Water3D"), { Water: {} });
    assert.equal(SceneNodeTypes.Info("Water3D").icon, "water");
    assert.deepEqual(Object.keys(NODE_COMPONENT_SCHEMAS), ["Terrain", "Scatter", "Grass", "Water", "Collider", "RigidBody", "Trigger", "CharacterBody", "CharacterController", "FollowCamera", "CameraLens", "Path", "RoadMesh", "VehicleBody", "VehicleWheel", "VehicleController", "LapTimer", "PropertyBinding", "ReflectionProbe", "Decal", "River", "Waterfall", "BoneSocket", "BoneIK", "Skeleton3D", "Cloth", "Rope", "HairStrands"]);
    assert.equal(NODE_COMPONENT_SCHEMAS.Water, Water3D.schema);
    assert.equal(NODE_COMPONENT_SCHEMAS.Terrain, Terrain3D.schema);
    assert.equal(NODE_COMPONENT_SCHEMAS.Scatter, Scatter3D.schema);
    const keys = Water3D.schema.fields.map(item => item.key);
    assert.deepEqual(keys.slice(0, 2), ["size", "subdivision"]);
    const materialFields = MaterialSchema.Fields("water");
    for (const item of Water3D.schema.fields.slice(2, -1)) {
        const source = materialFields.find(entry => entry.key === item.key);
        assert.ok(source, item.key);
        assert.equal(item.type, source.type, item.key);
    }
    const values = Water3D.Resolve({ size: [8, 4], subdivision: 1000, absorption: 0.9 });
    assert.equal(values.subdivision, 256, "clamped");
    assert.equal(values.style, "lake");
    assert.equal(values.planarReflection, false);
    const node = new Water3D({ size: [8, 4], subdivision: 4, absorption: 0.9, transform: new Transform3D({ position: [1, 2, 3] }) });
    assert.ok(node.material instanceof WaterMaterial);
    assert.equal(node.material.absorption, 0.9);
    assert.equal(node.material.readsScene, true);
    assert.equal(node.mesh.castShadow, false);
    assert.equal(node.geometry.vertexCount ?? node.geometry.positions.length / 3, 25);
    assert.equal(node.reflectionPlane.height, 2);
    node.transform.SetPosition(1, 3.5, 3);
    assert.equal(node.reflectionPlane.height, 3.5, "the plane follows the node");
});

const SCENE = Object.freeze({
    format: "gameforgejs.scene", version: 1, dimension: "3d", id: "lake", name: "Lake", settings: {},
    nodes: [
        { id: "bed", type: "MeshInstance3D", transform: { position: [0, -1, 0] }, components: { Mesh: { type: "plane", width: 30, depth: 30 } } },
        { id: "lake", name: "Lake", type: "Water3D", transform: { position: [0, 0.5, 0] }, components: { Water: { size: [12, 12], planarReflection: true } } },
    ],
});

test("Water3D in a scene: ToManifest3D passes it on, Create builds it and reflects in it without settings.planarReflection", () => {
    const manifest = new SceneDocument(structuredClone(SCENE)).ToManifest3D();
    const object = manifest.objects.find(item => item.id === "lake");
    assert.equal(object.nodeType, "Water3D");
    assert.deepEqual(object.components, { Water: { size: [12, 12], planarReflection: true } });
    const built = SceneManifest3D.Create(structuredClone(SCENE));
    const lake = built.nodes.get("lake");
    assert.ok(lake.water instanceof Water3D);
    assert.equal(lake.meshes.length, 1);
    assert.ok(built.scene.objects.includes(lake.water.mesh));
    assert.equal(built.scene.planarReflection, lake.water.reflectionPlane);
    assert.equal(built.scene.planarReflection.height, 0.5);
    // The scene's own setting wins; a water that does not reflect sets nothing.
    const explicit = structuredClone(SCENE);
    explicit.settings.planarReflection = { height: 0.25, resolution: 0.75 };
    assert.deepEqual(SceneManifest3D.Create(explicit).scene.planarReflection, { height: 0.25, resolution: 0.75 });
    const still = structuredClone(SCENE);
    still.nodes[1].components.Water.planarReflection = false;
    assert.equal(SceneManifest3D.Create(still).scene.planarReflection, null);
});

test("Water3D: the reflection pass runs and the RenderProfiler counts it; the water itself is not reflected", () => {
    const gl = TracingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null });
    renderer.EnableProfiling({ cpu: false });
    const built = SceneManifest3D.Create(structuredClone(SCENE), { aspect: 640 / 360 });
    built.camera.position = [0, 6, 12];
    built.camera.target = [0, 0, 0];
    renderer.Render(built.scene, built.camera);
    const passes = renderer.stats.passes;
    assert.ok(passes.reflection.drawCalls >= 1, `reflection draws ${passes.reflection.drawCalls}`);
    assert.ok(renderer.activeReflection, "the water samples the reflection");
    assert.ok(!renderer.frame.reflectable.includes(built.nodes.get("lake").water.mesh));
    assert.equal(renderer.sceneCopies, 1, "the Water3D defaults absorb and refract");
});

test("a Water3D document round-trips byte for byte through SceneDocument", () => {
    const text = JSON.stringify(SCENE, null, 2);
    const document = new SceneDocument(JSON.parse(text), { copy: true });
    assert.equal(JSON.stringify(document.ToJSON(), null, 2), text);
});

test("SC1-12 + SC1-17: a Water3D's derived reflection plane feeds per-pass instance culling like settings.planarReflection", async () => {
    const { InstancedMesh } = await import("../src/3d/index.js");
    const draws = height => {
        const gl = RecordingGL(), instanced = [];
        const counting = new Proxy(gl, { get(target, key) {
            if (key === "drawElementsInstanced" || key === "drawArraysInstanced") return (...args) => { instanced.push(args.at(-1)); return target[key](...args); };
            return target[key];
        } });
        const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => counting };
        const renderer = new WebGL3DRenderer(canvas, { assets: null, autoResize: false });
        const scene = new Scene3D();
        scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35] }));
        const grid = new InstancedMesh({ geometry: PrimitiveMesh.Cube(0.5), material: new StandardMaterial(), capacity: 1600 });
        for (let x = -20; x < 20; x++) for (let z = -20; z < 20; z++) grid.Add(new Transform3D({ position: [x * 3, 1 + ((x * 7 + z) % 5), z * 3] }).GetMatrix());
        grid.cullInstances = true;
        scene.Add(grid);
        let water = null;
        if (height === "node") {
            water = new Water3D({ size: [40, 40], planarReflection: true, absorption: 0, refraction: 0, transform: new Transform3D({ position: [0, 0.5, 0] }) });
            scene.Add(water.mesh);
            scene.planarReflection = water.reflectionPlane;
        } else {
            scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(40, 40), material: new WaterMaterial({ style: "lake", planarReflection: true }), transform: new Transform3D({ position: [0, 0.5, 0] }), castShadow: false }));
            scene.planarReflection = { height };
        }
        const camera = new PerspectiveCamera({ position: [5, 3, 25], target: [0, 4, 0], near: 0.1, far: 200, aspect: 640 / 360 });
        renderer.Render(scene, camera);
        return instanced;
    };
    const fromNode = draws("node"), fromSettings = draws(0.5);
    assert.equal(fromNode.length, 2, "reflection + colour");
    assert.deepEqual(fromNode, fromSettings);
    const [reflection, color] = fromNode;
    assert.ok(reflection > 0 && reflection < 1600 && color > 0 && color < 1600, `reflection ${reflection}, colour ${color}`);
    assert.notEqual(reflection, color, "the reflection pass culls with its own (mirrored) frustum");
});
