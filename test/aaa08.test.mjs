// AAA-08 motion blur, depth of field, lens flare: settings, CPU references, per-camera overrides,
// the pass order, and the frame left call-for-call unchanged when they are off.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, OrthographicCamera, Mesh, PrimitiveMesh, StandardMaterial, DirectionalLight, PointLight, SpotLight, AmbientLight,
    Transform3D, SceneRenderSettings, LightSchema, CameraLens, CAMERA_LENS_COMPONENT, MOTION_BLUR_DEFAULTS, MOTION_BLUR_FIELDS, DOF_DEFAULTS, DOF_FIELDS,
    LENS_FLARE_DEFAULTS, LENS_FLARE_FIELDS, DofCircleOfConfusion, DofFocalLength, FlareGhostPositions, FlareSpritePositions, MotionBlurVector, Level3D,
} from "../src/3d/index.js";
import { NODE_COMPONENT_SCHEMAS } from "../src/3d/NodeComponents.js";
import { ResolveMotionBlur, ValidateMotionBlur, MotionBlurTile } from "../src/3d/Render3D/Post/MotionBlur.js";
import { DofLens, DofTaps, ResolveDof, ValidateDof } from "../src/3d/Render3D/Post/DepthOfField.js";
import { LensDirtPixels, ResolveLensFlare, ValidateLensFlare, FLARE_SPRITES } from "../src/3d/Render3D/Post/LensFlare.js";
import { OverrideFields } from "../src/3d/Render3D/Post/PostSettings.js";
import { RENDER_PASSES, GPU_SCOPES } from "../src/3d/Render3D/Renderer/RenderProfiler.js";

/** A WebGL2 stand-in that logs every call (as test/taa.test.mjs). */
function LoggingGL({ extensions = ["EXT_color_buffer_float"] } = {}) {
    const log = [];
    let id = 0;
    const show = value => value && typeof value === "object"
        ? (value.id !== undefined ? `#${value.id}` : ArrayBuffer.isView(value) ? `[${value.constructor.name}:${Array.from(value).map(v => Math.round(v * 1e4) / 1e4).join(" ")}]` : JSON.stringify(value))
        : String(value);
    const programs = new Map();
    return new Proxy({ log, programs, drawingBufferWidth: 640, drawingBufferHeight: 360 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            return (...args) => {
                log.push(/(Time|uWindForce)$/.test(args[0]?.id ?? "") ? `${key}(${show(args[0])},<time>)` : `${key}(${args.map(show).join(",")})`);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "shaderSource") programs.set(args[0].id, args[1]);
                if (key === "getExtension") return extensions.includes(args[0]) ? { name: args[0] } : null;
                if (key === "getShaderParameter" || key === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
                if (key === "getUniformLocation") return { id: `u:${args[1]}` };
                if (key === "checkFramebufferStatus") return "FRAMEBUFFER_COMPLETE";
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias: true };
                return null;
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        has(target, key) { return key in target; },
    });
}

function setup({ options = {}, gl = LoggingGL(), flare = 0 } = {}) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, ...options });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true, flare }));
    scene.Add(new AmbientLight({ intensity: 0.4 }));
    scene.Add(new PointLight({ position: [1, 2, 1], flare }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(20, 20), material: new StandardMaterial({ albedoColor: [0.5, 0.5, 0.5, 1] }) }));
    const box = scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial(), transform: new Transform3D({ position: [0, 0.5, 0] }) }));
    const camera = new PerspectiveCamera({ position: [6, 5, 9], target: [0, 0.5, 0], fov: 50, near: 0.1, far: 100 });
    const render = (frames = 1) => { const start = gl.log.length; for (let i = 0; i < frames; i++) renderer.Render(scene, camera); return gl.log.slice(start); };
    return { gl, renderer, scene, camera, render, box };
}
const programLabels = gl => [...gl.programs.values()];

/* Settings --------------------------------------------------------------------------------- */

test("settings: resolve, validate, fields and the render settings schema", () => {
    for (const [resolve, validate, defaults, fields, key] of [[ResolveMotionBlur, ValidateMotionBlur, MOTION_BLUR_DEFAULTS, MOTION_BLUR_FIELDS, "motionBlur"],
        [ResolveDof, ValidateDof, DOF_DEFAULTS, DOF_FIELDS, "dof"], [ResolveLensFlare, ValidateLensFlare, LENS_FLARE_DEFAULTS, LENS_FLARE_FIELDS, "lensFlare"]]) {
        assert.equal(resolve(undefined), null);
        assert.equal(resolve(null), null);
        assert.equal(resolve(false), null);
        assert.deepEqual(resolve(true), { ...defaults });
        assert.deepEqual(fields.map(field => field.key), Object.keys(defaults), key);
        for (const field of fields) assert.deepEqual(field.default, defaults[field.key], `${key}.${field.key}`);
        assert.deepEqual(validate({ glow: 1 }, "x").warnings, [{ path: "x.glow", message: "unknown key (kept, ignored)" }]);
        assert.ok(validate("on", "x").errors.length);
        const schema = SceneRenderSettings.Fields().find(field => field.key === key);
        assert.ok(schema && schema.fields === fields && schema.default === false, key);
    }
    assert.deepEqual(ResolveMotionBlur({ shutterAngle: 90 }), { ...MOTION_BLUR_DEFAULTS, shutterAngle: 90 });
    assert.throws(() => ResolveMotionBlur({ samples: 3 }), /motionBlur\.samples/);
    assert.throws(() => ResolveMotionBlur({ samples: 7.5 }), /integer/);
    assert.throws(() => ResolveDof({ shape: "octagon" }), /dof\.shape/);
    assert.throws(() => ResolveDof({ focusTarget: 4 }), /focusTarget/);
    assert.deepEqual(ResolveDof({ autoFocus: "target", focusTarget: [1, 2, 3] }).focusTarget, [1, 2, 3]);
    assert.throws(() => ResolveLensFlare({ ghosts: 9 }), /lensFlare\.ghosts/);
    const result = SceneRenderSettings.Validate({ motionBlur: { shutterAngle: 400 }, dof: { fStop: 0.1 }, lensFlare: { dirt: -1 } });
    assert.deepEqual(result.errors.map(issue => issue.path), ["settings.render.motionBlur.shutterAngle", "settings.render.dof.fStop", "settings.render.lensFlare.dirt"]);
    assert.ok(SceneRenderSettings.Validate({ motionBlur: true, dof: { focusDistance: 3, autoFocus: "center" }, lensFlare: { sprites: true } }).valid);
    assert.deepEqual(SceneRenderSettings.Parse({ dof: { fStop: 2 } }).settings, { dof: { fStop: 2 } });
});

test("SceneRenderSettings.Apply writes the three in place and reports them", () => {
    const { renderer } = setup();
    const { settings } = SceneRenderSettings.Parse({ motionBlur: { shutterAngle: 90 }, dof: true, lensFlare: { enabled: false } });
    const { status, recreated } = SceneRenderSettings.Apply(renderer, settings);
    assert.equal(recreated, false);
    assert.equal(renderer.motionBlur.shutterAngle, 90);
    assert.deepEqual(renderer.dof, { ...DOF_DEFAULTS });
    assert.equal(renderer.lensFlare.enabled, false);
    assert.deepEqual([status.motionBlur.active, status.dof.active, status.lensFlare.active], [true, true, false]);
    const hdr = SceneRenderSettings.Apply(renderer, SceneRenderSettings.Parse({ hdr: true }).settings);
    assert.ok(hdr.recreated);
    assert.equal(hdr.renderer.motionBlur.shutterAngle, 90, "carried over to the new renderer");
    assert.equal(hdr.renderer.dof.fStop, DOF_DEFAULTS.fStop);
});

/* CPU references --------------------------------------------------------------------------- */

test("thin lens: CoC formula, focal length from the field of view, the GLSL lens uniform", () => {
    const lens = { focusDistance: 4, fStop: 2, focalLength: 50, sensorHeight: 24 };
    assert.equal(DofCircleOfConfusion(4, lens, { fov: 40, height: 1000 }), 0, "in focus");
    // c = A f / (S − f) · |z − S| / z on the sensor, A = f / N; radius in px = c / 2 / sensor × height.
    const f = 0.05, A = f / 2, S = 4;
    for (const z of [1, 2, 8, 100]) {
        const expected = A * f / (S - f) * (z - S) / z / 2 / 0.024 * 1000;
        assert.ok(Math.abs(DofCircleOfConfusion(z, lens, { fov: 40, height: 1000 }) - expected) < 1e-9, `${z}`);
    }
    assert.ok(DofCircleOfConfusion(2, lens, { fov: 40, height: 1000 }) < 0 && DofCircleOfConfusion(8, lens, { fov: 40, height: 1000 }) > 0, "signed: near < 0 < far");
    // Far field saturates at A f / (S − f).
    assert.ok(DofCircleOfConfusion(1e9, lens, { fov: 40, height: 1000 }) < A * f / (S - f) / 2 / 0.024 * 1000 + 1e-6);
    // Focal length 0: the one the sensor needs for the field of view (24 mm sensor, 2·atan(12 / 50) ≈ 26.99°).
    assert.ok(Math.abs(DofFocalLength({ focalLength: 0, sensorHeight: 24 }, 2 * Math.atan(12 / 50) * 180 / Math.PI) - 50) < 1e-9);
    assert.equal(DofFocalLength({ focalLength: 85, sensorHeight: 24 }, 60), 85);
    const [scale, focal] = DofLens(lens, 40, 1000);
    for (const z of [1, 3, 9]) assert.ok(Math.abs(scale / (S - focal) * (z - S) / z - DofCircleOfConfusion(z, lens, { fov: 40, height: 1000 })) < 1e-9);
    // Taps: 1 + 8 + 16 + 24 (medium), on the unit disk, uniform density.
    const taps = DofTaps(3);
    assert.equal(taps.length, 49);
    for (const [x, y, r] of taps) assert.ok(Math.abs(Math.hypot(x, y) - r) < 1e-9 && r <= 1);
});

test("motion blur vector: shutter share, clamp, tile size", () => {
    assert.deepEqual(MotionBlurVector([20, 0], { shutterAngle: 180, maxBlur: 32 }), [5, 0]);
    assert.deepEqual(MotionBlurVector([0, -40], { shutterAngle: 360, maxBlur: 32 }), [0, -20]);
    const clamped = MotionBlurVector([300, 400], { shutterAngle: 360, maxBlur: 10 });
    assert.ok(Math.abs(Math.hypot(...clamped) - 10) < 1e-9 && Math.abs(clamped[0] / clamped[1] - 0.75) < 1e-9);
    assert.equal(MotionBlurTile(24), 24);
    assert.equal(MotionBlurTile(1), 4);
});

test("lens flare: ghosts on the line through the centre (ghost 0 the mirror image), sprites, generated dirt", () => {
    const light = [0.2, 0.7];
    const ghosts = FlareGhostPositions(light, 4, 0.3);
    assert.deepEqual(ghosts[0].map(v => Math.round(v * 1e9) / 1e9), [0.8, 0.3]);
    for (const g of ghosts) {
        const cross = (g[0] - 0.5) * (light[1] - 0.5) - (g[1] - 0.5) * (light[0] - 0.5);
        assert.ok(Math.abs(cross) < 1e-9, `${g} on the line`);
        // The shader reads ghost i of pixel p at (1 − p) + (p − ½)·s·i (Chapman): that is the light.
    }
    ghosts.forEach((g, i) => { const k = 0.3 * i; g.forEach((p, a) => assert.ok(Math.abs((1 - p) + (p - 0.5) * k - light[a]) < 1e-9)); });
    assert.equal(FlareGhostPositions(light, 5, 0.25).length, 4, "s·i = 1 has no ghost");
    const sprites = FlareSpritePositions(light);
    assert.equal(sprites.length, FLARE_SPRITES.length);
    assert.deepEqual(sprites[0], light);
    const dirt = LensDirtPixels(64);
    assert.equal(dirt.length, 64 * 64 * 4);
    assert.deepEqual(dirt, LensDirtPixels(64), "deterministic");
    assert.ok(dirt.some((v, i) => i % 4 === 0 && v > 0) && dirt.some((v, i) => i % 4 === 0 && v === 0));
});

/* Per-camera overrides --------------------------------------------------------------------- */

test("camera overrides: merged over the renderer's settings, never throwing; CameraLens and Level3D.FollowShot", () => {
    const out = {};
    assert.equal(OverrideFields(DOF_FIELDS, DOF_DEFAULTS, null, null, out), null);
    assert.equal(OverrideFields(DOF_FIELDS, DOF_DEFAULTS, null, { focusDistance: 3 }, out), null, "no renderer dof: an override without enabled: true keeps it off");
    assert.equal(OverrideFields(DOF_FIELDS, DOF_DEFAULTS, null, { enabled: true, focusDistance: 3 }, out).focusDistance, 3);
    const base = ResolveDof({ fStop: 4 });
    const merged = OverrideFields(DOF_FIELDS, DOF_DEFAULTS, base, { focusDistance: 2.5, fStop: "wide", shape: "star", maxRadius: 1000 }, out);
    assert.deepEqual([merged.focusDistance, merged.fStop, merged.shape, merged.maxRadius], [2.5, 4, "circle", 48], "invalid values ignored, numbers clamped");
    assert.equal(base.focusDistance, DOF_DEFAULTS.focusDistance, "the renderer's settings are not written");
    assert.equal(OverrideFields(MOTION_BLUR_FIELDS, MOTION_BLUR_DEFAULTS, ResolveMotionBlur(true), { enabled: false }, {}).enabled, false);

    assert.ok(NODE_COMPONENT_SCHEMAS[CAMERA_LENS_COMPONENT] === CameraLens.schema);
    const target = new Transform3D({ position: [0, 1, -3] });
    const lens = new CameraLens({ dof: "on", focusDistance: 2, fStop: 1.4, autoFocus: "target", focusTarget: "hero", motionBlur: "off" }, { node: id => (id === "hero" ? target : null) });
    assert.deepEqual(lens.Dof(), { enabled: true, focusDistance: 2, fStop: 1.4, focalLength: 0, autoFocus: "target", focusTarget: target });
    assert.deepEqual(lens.MotionBlur(), { enabled: false });
    assert.equal(new CameraLens().Dof(), null);
    assert.deepEqual(new CameraLens({ dof: "off", motionBlur: "on", shutterAngle: 90 }).MotionBlur(), { enabled: true, shutterAngle: 90 });
    // A shot through a lensed camera node sets the overrides; a shot without one clears them.
    const camera = new PerspectiveCamera();
    const node = new Transform3D({ position: [0, 2, 5] });
    Level3D.FollowShot(camera, node, { start: 0, camera: "close" }, { lens });
    assert.equal(camera.dof.fStop, 1.4);
    lens.fStop = 2.8; // a property track keys CameraLens.fStop
    Level3D.FollowShot(camera, node, { start: 0, camera: "close" }, { lens });
    assert.equal(camera.dof.fStop, 2.8);
    Level3D.FollowShot(camera, node, { start: 5, camera: "wide" });
    assert.equal(camera.dof, null);
    assert.equal(camera.motionBlur, null);
});

test("lights: flare field in the schema and on the classes (0 by default)", () => {
    for (const type of ["directional", "point", "spot"]) {
        const field = LightSchema.Fields(type).find(item => item.key === "flare");
        assert.ok(field && field.default === 0, type);
    }
    assert.equal(new DirectionalLight().flare, 0);
    assert.equal(new PointLight({ flare: 2 }).flare, 2);
    assert.equal(new SpotLight({ flare: 1 }).flare, 1);
});

/* Renderer --------------------------------------------------------------------------------- */

test("off: the frame is call-for-call the one without the settings (false, { enabled: false }, camera overrides off, flare 0 lights)", () => {
    for (const options of [{}, { hdr: true, bloom: true }, { aa: "taa", hdr: true }]) {
        const reference = setup({ options }).render(3);
        for (const own of [{ motionBlur: false, dof: null, lensFlare: false }, { motionBlur: { enabled: false }, dof: { enabled: false }, lensFlare: { enabled: false } }]) {
            const run = setup({ options: { ...options, ...own } });
            run.camera.dof = { enabled: false };
            assert.deepEqual(run.render(3), reference, JSON.stringify({ options, own }));
        }
        const lights = setup({ options, flare: 0 });
        assert.deepEqual(lights.render(3), reference, "flare 0");
    }
});

test("motion blur without TAA: the velocity pass runs without jitter, then tiles and the reconstruction; stats", () => {
    const { gl, renderer, camera, render, box } = setup({ options: { hdr: true, motionBlur: { shutterAngle: 180 } } });
    render(1);
    const projection = [...camera.projectionMatrix];
    box.transform.position = [0.5, 0.5, 0];
    box.transform.MarkDirty?.();
    const calls = render(1);
    assert.deepEqual([...camera.projectionMatrix], projection, "no jitter");
    const sources = programLabels(gl).join("\n");
    assert.match(sources, /uVelReproject/, "camera velocity program");
    assert.match(sources, /gfMbVelocity/);
    assert.match(sources, /gfMbCylinder/);
    assert.ok(calls.some(line => line.startsWith("uniform4fv(#u:uMbScale")) || calls.some(line => line.includes("uMbScale")));
    assert.equal(renderer.stats.motionBlur, 1);
    assert.equal(renderer.stats.taa, undefined);
    assert.ok(renderer.profiler === null);
    // The TAA noise rotation is TAA's own: motion blur alone keeps the effects' fixed noise.
    assert.ok(!calls.some(line => line.includes("uTaaNoise")));
});

test("depth of field and lens flare: their passes, the camera override, dirt only with dirt > 0", () => {
    const { gl, renderer, camera, render } = setup({ options: { hdr: true, bloom: true, dof: { focusDistance: 5 }, lensFlare: { sprites: true } }, flare: 1 });
    render(1);
    const sources = programLabels(gl).join("\n");
    for (const name of ["gfDofCoc", "outFar", "uDofTiles", "uFlareGhosts", "uFlareComposite", "uFlareElements"]) assert.ok(sources.includes(name), name);
    assert.ok(!sources.includes("uFlareDirtAmount"), "the bloom composite keeps its own program without dirt");
    assert.deepEqual(renderer.stats.dof, { drawn: 1, focus: 5, focalLength: renderer.stats.dof.focalLength });
    assert.ok(Math.abs(renderer.stats.dof.focalLength - DofFocalLength({ focalLength: 0, sensorHeight: 24 }, 50)) < 1e-3);
    assert.equal(renderer.stats.lensFlare.drawn, 1);
    camera.dof = { focusDistance: 2.5 };
    render(1);
    assert.equal(renderer.stats.dof.focus, 2.5);
    camera.dof = { enabled: false };
    render(1);
    assert.equal(renderer.stats.dof.drawn, 0);
    renderer.lensFlare = { dirt: 2 };
    render(1);
    assert.ok(programLabels(gl).join("\n").includes("uFlareDirtAmount"));
    // Orthographic: no depth of field (tilt-shift still).
    const ortho = setup({ options: { hdr: true, dof: true } });
    const view = new OrthographicCamera({ position: [6, 5, 9], target: [0, 0, 0], viewHeight: 8 });
    ortho.renderer.Render(ortho.scene, view);
    assert.equal(ortho.renderer.stats.dof.drawn, 0);
    ortho.renderer.dof = { tiltShift: 0.6 };
    ortho.renderer.Render(ortho.scene, view);
    assert.equal(ortho.renderer.stats.dof.drawn, 1);
});

test("without a renderable half float: no motion blur nor depth of field (nothing drawn, no error)", () => {
    const { renderer, render } = setup({ gl: LoggingGL({ extensions: [] }), options: { motionBlur: true, dof: true } });
    render(2);
    assert.equal(renderer.stats.motionBlur, 0);
    assert.equal(renderer.stats.dof.drawn, 0);
});

test("profiler passes: dof and motionBlur after taa, lensFlare after bloom", () => {
    const at = name => RENDER_PASSES.indexOf(name);
    assert.ok(at("taa") < at("dof") && at("dof") < at("motionBlur") && at("motionBlur") < at("bloom") && at("bloom") < at("lensFlare") && at("lensFlare") < at("post"));
    for (const name of ["dof", "motionBlur", "lensFlare"]) assert.ok(GPU_SCOPES.includes(name));
});
