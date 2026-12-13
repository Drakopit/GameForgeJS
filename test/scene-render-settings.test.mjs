// SC1-02: a scene's `settings.render` ({ hdr, exposure, outputTransform, batch, aa }), validated with
// paths and applied by Level3D.BuildFromScene. A scene without `render` draws call for call as before.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    Level3D, WebGL3DRenderer, SceneManifest3D, SceneRenderSettings, SceneRenderSettingsError, InstancedMesh,
} from "../src/3d/index.js";
import { SceneDocument } from "../src/core/index.js";

/**
 * A WebGL2 stand-in that logs every call (as test/hdr-target.test.mjs does). `extensions` lists what
 * getExtension returns; `antialias` is the context attribute.
 */
function LoggingGL({ extensions = [], antialias = true } = {}) {
    const log = [];
    let id = 0;
    const show = value => value && typeof value === "object"
        ? (value.id !== undefined ? `#${value.id}` : ArrayBuffer.isView(value) ? `[${value.constructor.name}:${value.length}]` : JSON.stringify(value))
        : String(value);
    return new Proxy({ log, drawingBufferWidth: 640, drawingBufferHeight: 360 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            return (...args) => {
                log.push(/Time$/.test(args[0]?.id ?? "") ? `${key}(${show(args[0])},<time>)` : `${key}(${args.map(show).join(",")})`);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "getExtension") return extensions.includes(args[0]) ? { name: args[0] } : null;
                if (key === "getShaderParameter" || key === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
                if (key === "getUniformLocation") return { id: `u:${args[1]}` };
                if (key === "checkFramebufferStatus") return "FRAMEBUFFER_COMPLETE";
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias };
                return null;
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        has(target, key) { return key in target; },
    });
}

const hash = lines => createHash("sha256").update(lines.join("\n")).digest("hex");

/** A 3D scene: a sun and three cubes that share a primitive and material (batchable). */
function sceneJson(render) {
    const cube = x => ({ id: `cube${x}`, type: "Node3D", transform: { position: [x, 0, 0] }, components: { Mesh: "cube", Material: { color: [0.8, 0.6, 0.4, 1] } } });
    return {
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "s", name: "s",
        settings: { backgroundColor: [0.1, 0.2, 0.3, 1], camera: { position: [6, 5, 8], target: [0, 0, 0] }, ...(render === undefined ? {} : { render }) },
        nodes: [
            { id: "sun", type: "Light3D", transform: { position: [0, 5, 0] }, components: { Light: { type: "directional", direction: [-0.4, -1, -0.3], castShadow: true } } },
            cube(-2), cube(0), cube(2),
        ],
    };
}

/** A Level3D as OnStart leaves it (renderer on a canvas), without the DOM. */
function level(gl, rendererOptions = {}) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const instance = new Level3D({ width: 640, height: 360, useUI: false, usePhysics: false });
    instance.context = { assets: null, services: new Map() };
    instance.renderer = new WebGL3DRenderer(canvas, { clearColor: instance.clearColor, assets: null, ...rendererOptions });
    return instance;
}

/** Builds the scene, then logs two frames; returns the frame calls only. */
function frames(instance, source) {
    const content = instance.BuildFromScene(source);
    const start = instance.renderer.gl.log.length;
    for (let frame = 0; frame < 2; frame++) instance.renderer.Render(instance.scene, instance.camera);
    return { content, calls: instance.renderer.gl.log.slice(start), all: instance.renderer.gl.log };
}

test("validate: undefined is valid, every field is checked with its path, unknown keys warn", () => {
    assert.deepEqual(SceneRenderSettings.Validate(undefined), { valid: true, errors: [], warnings: [] });
    const full = { hdr: true, exposure: 1.2, outputTransform: "aces-fit-srgb", batch: { layers: ["props"], chunkSize: 16 }, aa: "msaa" };
    assert.deepEqual(SceneRenderSettings.Validate(full), { valid: true, errors: [], warnings: [] });
    assert.ok(SceneRenderSettings.Validate({ batch: true }).valid);

    const bad = SceneRenderSettings.Validate({ hdr: "yes", exposure: 0, outputTransform: "filmic", batch: { layers: [3], chunkSize: -1, extra: 1 }, aa: "taa", bloom: 1 });
    assert.equal(bad.valid, false);
    assert.deepEqual(bad.errors.map(issue => issue.path), [
        "settings.render.hdr", "settings.render.exposure", "settings.render.outputTransform", "settings.render.aa",
        "settings.render.bloom", "settings.render.batch.layers", "settings.render.batch.chunkSize",
    ]);
    assert.deepEqual(bad.warnings.map(issue => issue.path), ["settings.render.batch.extra"]);
    assert.deepEqual(SceneRenderSettings.Validate(null).errors, [{ path: "settings.render", message: "expected an object" }]);
    assert.deepEqual(SceneRenderSettings.Validate({ batch: "all" }).errors.map(issue => issue.path), ["settings.render.batch"]);
    assert.deepEqual(SceneRenderSettings.Validate({ exposure: Number.NaN }).errors.map(issue => issue.path), ["settings.render.exposure"]);

    assert.deepEqual(SceneRenderSettings.Validate({ aa: "fxaa" }), { valid: true, errors: [], warnings: [] }, "fxaa is implemented (H6)");
    // H5: bloom is true, false, null or an object of known keys; every bad key has its path.
    for (const bloom of [true, false, null, {}, { threshold: 0.8, knee: 0, intensity: 0.5, radius: 2, levels: 8, enabled: false }])
        assert.deepEqual(SceneRenderSettings.Validate({ bloom }), { valid: true, errors: [], warnings: [] }, JSON.stringify(bloom));
    const badBloom = SceneRenderSettings.Validate({ bloom: { threshold: -1, knee: "x", intensity: Infinity, radius: 0, levels: 9, enabled: 1, glow: 2 } });
    assert.deepEqual(badBloom.errors.map(issue => issue.path), ["settings.render.bloom.enabled", "settings.render.bloom.threshold",
        "settings.render.bloom.knee", "settings.render.bloom.intensity", "settings.render.bloom.radius", "settings.render.bloom.levels"]);
    assert.deepEqual(badBloom.warnings.map(issue => issue.path), ["settings.render.bloom.glow"]);
    assert.deepEqual(SceneRenderSettings.Validate({ bloom: "on" }).errors.map(issue => issue.path), ["settings.render.bloom"]);
});

test("parse: an invalid outputTransform throws an error that names its path; valid input is copied", () => {
    assert.throws(() => SceneRenderSettings.Parse({ outputTransform: "filmic" }), error => {
        assert.ok(error instanceof SceneRenderSettingsError);
        assert.ok(error instanceof TypeError);
        assert.deepEqual(error.errors.map(issue => issue.path), ["settings.render.outputTransform"]);
        assert.match(error.message, /settings\.render\.outputTransform: expected one of "none", "aces-fit-gamma22", "aces-fit-srgb", got "filmic"/);
        return true;
    });
    const source = { batch: { layers: ["a"] }, future: 1 };
    const { settings, warnings } = SceneRenderSettings.Parse(source);
    assert.deepEqual(settings, { batch: { layers: ["a"] } });
    assert.notEqual(settings.batch, source.batch);
    assert.deepEqual(warnings.map(issue => issue.path), ["settings.render.future"]);
});

test("BuildFromScene: a scene without render draws exactly what master drew (same calls, same hash)", () => {
    // Master: BuildFromScene was SceneManifest3D.Create(document.ToManifest3D(), { aspect, assets }).
    const baselineGL = LoggingGL();
    const baseline = level(baselineGL);
    const document = new SceneDocument(sceneJson());
    const content = SceneManifest3D.Create(document.ToManifest3D(), { aspect: 640 / 360, assets: null });
    for (let frame = 0; frame < 2; frame++) baseline.renderer.Render(content.scene, content.camera);

    const plain = level(LoggingGL());
    const renderer = plain.renderer;
    const built = frames(plain, sceneJson());
    assert.equal(plain.renderer, renderer, "the renderer is kept");
    assert.equal(built.content.render, null);
    assert.equal(plain.renderStatus, null);
    assert.equal(hash(built.all), hash(baselineGL.log), "every GL call, construction included, matches");
    assert.equal(built.content.batches.length, 0, "no batching unless asked");
    assert.equal(renderer.stats.hdr, undefined);

    // An empty render object (e.g. written by an editor) changes nothing either.
    const empty = level(LoggingGL());
    const emptyRenderer = empty.renderer;
    const emptyBuilt = frames(empty, sceneJson({}));
    assert.equal(empty.renderer, emptyRenderer);
    assert.equal(emptyBuilt.content.render.recreated, false);
    assert.equal(hash(emptyBuilt.all), hash(baselineGL.log));
});

test("BuildFromScene: hdr true recreates the renderer and HDR is active when the extension exists", () => {
    const gl = LoggingGL({ extensions: ["EXT_color_buffer_float"] });
    const instance = level(gl);
    const old = instance.renderer;
    old.pixelRatio = 1.5;
    const { content, calls } = frames(instance, sceneJson({ hdr: true, exposure: 1.4, outputTransform: "aces-fit-srgb" }));
    assert.notEqual(instance.renderer, old);
    assert.ok(old.disposed, "the previous renderer is disposed");
    assert.equal(instance.renderer.canvas, old.canvas, "same canvas and context");
    assert.equal(instance.renderer.pixelRatio, 1.5, "renderer settings carry over");
    assert.equal(instance.renderer.hdrActive, true);
    assert.equal(instance.renderer.stats.hdr, "rgba16f");
    assert.deepEqual(instance.renderer.hdrStatus, { active: true, extension: "EXT_color_buffer_float", reason: null });
    assert.equal(instance.renderer.exposure, 1.4);
    assert.equal(instance.renderer.outputTransform, "aces-fit-srgb");
    assert.deepEqual(content.render.hdr, { requested: true, active: true, reason: null });
    assert.equal(content.render.recreated, true);
    assert.deepEqual(content.render.warnings, []);
    assert.ok(calls.some(line => line.includes(",RGBA16F,")), "the scene renders into an RGBA16F target");
});

test("BuildFromScene: hdr true without the extension falls back to LDR and reports why", () => {
    const instance = level(LoggingGL());
    const warn = console.warn;
    const warned = [];
    console.warn = message => warned.push(message);
    try {
        const { content, calls } = frames(instance, sceneJson({ hdr: true, outputTransform: "aces-fit-gamma22" }));
        assert.equal(instance.renderer.hdrActive, false);
        assert.equal(instance.renderer.stats.hdr, "unavailable");
        assert.deepEqual(content.render.hdr, { requested: true, active: false, reason: "no-extension" });
        assert.equal(instance.renderer.hdrStatus.reason, "no-extension");
        assert.deepEqual(content.render.warnings.map(issue => issue.path), ["settings.render.hdr", "settings.render.outputTransform"]);
        assert.match(content.render.warnings[0].message, /unavailable \(no-extension\); drawing LDR/);
        assert.ok(warned.some(message => message.includes("settings.render.hdr")));
        assert.ok(!calls.some(line => line.includes(",RGBA16F,")));
    } finally {
        console.warn = warn;
    }
});

test("BuildFromScene: exposure and outputTransform are written in place (no recreate)", () => {
    const instance = level(LoggingGL({ extensions: ["EXT_color_buffer_float"] }), { hdr: true });
    const renderer = instance.renderer;
    const { content } = frames(instance, sceneJson({ hdr: true, exposure: 0.6, outputTransform: "aces-fit-gamma22" }));
    assert.equal(instance.renderer, renderer, "hdr already as asked: same renderer");
    assert.equal(renderer.exposure, 0.6);
    assert.equal(renderer.outputTransform, "aces-fit-gamma22");
    assert.equal(content.render.recreated, false);

    // hdr false on an HDR renderer recreates it without the HDR path.
    const { content: off } = frames(instance, sceneJson({ hdr: false }));
    assert.equal(off.render.recreated, true);
    assert.equal(instance.renderer.hdrStatus, null);
    assert.equal(instance.renderer.exposure, 0.6, "exposure carries over");
});

test("BuildFromScene: an invalid outputTransform throws with its path before anything is built", () => {
    const instance = level(LoggingGL());
    const renderer = instance.renderer;
    const scene = instance.scene;
    assert.throws(() => instance.BuildFromScene(sceneJson({ outputTransform: "filmic" })), error => {
        assert.ok(error instanceof SceneRenderSettingsError);
        assert.equal(error.errors[0].path, "settings.render.outputTransform");
        assert.match(error.message, /settings\.render\.outputTransform/);
        return true;
    });
    assert.equal(instance.renderer, renderer);
    assert.equal(renderer.disposed, undefined);
    assert.equal(instance.scene, scene, "no scene was built");
});

test("BuildFromScene: batch goes to SceneManifest3D.Create", () => {
    const { content } = frames(level(LoggingGL()), sceneJson({ batch: true }));
    assert.equal(content.batches.length, 1);
    assert.ok(content.batches[0] instanceof InstancedMesh);
    assert.equal(content.render.batch, true);
    const layered = frames(level(LoggingGL()), sceneJson({ batch: { layers: ["props"] } }));
    assert.equal(layered.content.batches.length, 0, "only the named layers are batched");
});

test("BuildFromScene: aa and bloom are written in place (no recreate) and reported", () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
        const instance = level(LoggingGL());
        const renderer = instance.renderer;
        assert.equal(renderer.aa, null, "no aa: the pre-H6 behaviour");
        const { content } = frames(instance, sceneJson({ aa: "none" }));
        assert.equal(content.render.recreated, false);
        assert.equal(instance.renderer, renderer);
        assert.equal(renderer.aa, "none");
        assert.equal(renderer.antialias, false);
        assert.deepEqual(content.render.aa, { requested: "none", mode: "none", canvas: true });
        assert.deepEqual(content.render.warnings, []);

        const fxaa = frames(instance, sceneJson({ aa: "fxaa" }));
        assert.equal(fxaa.content.render.recreated, false);
        assert.equal(renderer.aa, "fxaa");
        assert.ok(fxaa.calls.some(line => line.startsWith("uniform3f(#u:uFxaa")), "the FXAA pass draws");

        // "msaa" on a context created without antialias: the frame is multisampled offscreen.
        const plain = level(LoggingGL({ antialias: false }));
        const msaa = frames(plain, sceneJson({ aa: "msaa" }));
        assert.deepEqual(msaa.content.render.aa, { requested: "msaa", mode: "msaa", canvas: false });
        assert.deepEqual(msaa.content.render.warnings, []);
        assert.ok(msaa.calls.some(line => line.startsWith("renderbufferStorageMultisample(RENDERBUFFER,4,RGBA8,")), "a 4x offscreen frame");

        // bloom: in place; LDR with the default threshold is reported (nothing above 1 to bloom).
        const glow = frames(level(LoggingGL()), sceneJson({ bloom: true }));
        assert.equal(glow.content.render.recreated, false);
        assert.deepEqual(glow.content.render.bloom, { requested: true, active: true, hdr: false });
        assert.match(glow.content.render.warnings[0].message, /threshold ≥ 1 blooms nothing/);
        const hdrGlow = frames(level(LoggingGL({ extensions: ["EXT_color_buffer_float"] })), sceneJson({ hdr: true, bloom: { intensity: 0.5 }, aa: "fxaa" }));
        assert.equal(hdrGlow.content.render.recreated, true);
        assert.deepEqual(hdrGlow.content.render.bloom, { requested: { intensity: 0.5 }, active: true, hdr: true });
        assert.equal(hdrGlow.content.render.aa.mode, "fxaa", "aa carries into the recreated renderer");
        assert.equal(hdrGlow.content.render.warnings.length, 0);
    } finally {
        console.warn = warn;
    }
});

test("renderer.hdrStatus: null without hdr, a copy otherwise", () => {
    const canvas = gl => ({ width: 64, height: 64, clientWidth: 0, clientHeight: 0, getContext: () => gl });
    assert.equal(new WebGL3DRenderer(canvas(LoggingGL()), { assets: null }).hdrStatus, null);
    const renderer = new WebGL3DRenderer(canvas(LoggingGL()), { assets: null, hdr: true });
    const status = renderer.hdrStatus;
    status.active = true;
    assert.equal(renderer.hdrActive, false, "the status is a copy");
});
