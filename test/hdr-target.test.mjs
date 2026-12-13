// Opt-in HDR scene target (`hdr: true`): extension probe, RGBA16F target, clamp resolve, silent LDR
// fallback, named ledger targets, and a default path that is call-for-call unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, OrthographicCamera, Mesh, PrimitiveMesh, StandardMaterial, ShaderMaterial, ShaderAsset,
    DirectionalLight, AmbientLight, Transform3D, ColorGrading,
} from "../src/3d/index.js";
import { ResourceLedger } from "../src/3d/Render3D/Renderer/RenderProfiler.js";

/**
 * A WebGL2 stand-in that logs every call with its arguments. `extensions` lists the extensions
 * getExtension returns; `floatIncomplete: true` reports a framebuffer incomplete when an RGBA16F
 * image was allocated since the previous status check (an RGBA16F target).
 */
function LoggingGL({ extensions = [], floatIncomplete = false } = {}) {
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
                // Time uniforms change between runs; everything else must match exactly.
                log.push(/Time$/.test(args[0]?.id ?? "") ? `${key}(${show(args[0])},<time>)` : `${key}(${args.map(show).join(",")})`);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "getExtension") return extensions.includes(args[0]) ? { name: args[0] } : null;
                if (key === "getShaderParameter" || key === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
                if (key === "getUniformLocation") return { id: `u:${args[1]}` };
                if (key === "checkFramebufferStatus") {
                    const since = log.slice(0, -1).findLastIndex(line => line.startsWith("checkFramebufferStatus("));
                    const float = log.slice(since + 1).some(line => line.includes(",RGBA16F,"));
                    return floatIncomplete && float ? "FRAMEBUFFER_INCOMPLETE_ATTACHMENT" : "FRAMEBUFFER_COMPLETE";
                }
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias: true };
                return null;
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        deleteProperty(target, key) { delete target[key]; return true; },
        has(target, key) { return key in target; },
    });
}

const POST_SHADER = {
    format: ShaderAsset.FORMAT, version: ShaderAsset.VERSION, domain: "post",
    glsl: { fragment: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nuniform sampler2D uSceneColor;\nout vec4 outColor;\nvoid main() { outColor = texture(uSceneColor, vUv); }" },
};

function setup({ gl = LoggingGL(), options = {}, width = 640, height = 360, grading = false, post = false, ledger = false } = {}) {
    const canvas = { width, height, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null, ...options }); // #113: the pre-FXAA-default frames
    if (ledger) renderer.EnableProfiling({ ledger: true });
    if (post) renderer.SetPostProcess(new ShaderMaterial({ shader: POST_SHADER }));
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new AmbientLight());
    if (grading) scene.grading = new ColorGrading({ contrast: 1.1 });
    const cube = PrimitiveMesh.Cube(1);
    for (let x = -6; x <= 6; x += 3) scene.Add(new Mesh({ geometry: cube, material: new StandardMaterial(), transform: new Transform3D({ position: [x, 0, 0] }) }));
    const camera = new OrthographicCamera({ position: [20, 14, 20], target: [0, 0, 0], viewHeight: 10, far: 100 });
    const render = (frames = 2) => { for (let i = 0; i < frames; i++) renderer.Render(scene, camera); };
    return { gl, renderer, scene, camera, render };
}

/** The framebuffer bound for drawing when each draw call was made, in order. */
function drawTargets(log) {
    let bound = "null";
    const targets = [];
    for (const line of log) {
        const bind = /^bindFramebuffer\((FRAMEBUFFER|DRAW_FRAMEBUFFER),(.*)\)$/.exec(line);
        if (bind) bound = bind[2];
        else if (/^draw(Arrays|Elements)/.test(line)) targets.push(bound);
    }
    return targets;
}

const quietConsole = t => {
    const said = [];
    for (const level of ["log", "info", "warn", "error"]) t.mock.method(console, level, (...args) => said.push([level, ...args]));
    return said;
};

test("hdr unset: identical GL calls and ledger to hdr: false, nothing probed or allocated", () => {
    for (const variant of [{}, { grading: true }, { post: true }, { grading: true, post: true }]) {
        const plain = setup({ ...variant, ledger: true });
        const off = setup({ ...variant, ledger: true, options: { hdr: false } });
        plain.render(); off.render();
        assert.deepEqual(plain.gl.log, off.gl.log, JSON.stringify(variant));
        assert.deepEqual(plain.renderer.profiler.Snapshot().ledger, off.renderer.profiler.Snapshot().ledger);
        assert.equal(plain.gl.log.some(line => line.startsWith("getExtension(EXT_color_buffer")), false, "no HDR probe");
        assert.equal(plain.gl.log.some(line => /RGBA16F|HALF_FLOAT/.test(line)), false, "no float target");
        assert.equal(Object.hasOwn(plain.renderer.profiler.Snapshot().ledger, "targets"), false, "ledger snapshot keeps its shape");
        assert.equal(plain.renderer.hdrActive, false);
        assert.equal(plain.renderer.renderTargets.size, 0);
        assert.equal(Object.hasOwn(plain.renderer.stats, "hdr"), false);
    }
});

test("hdr unset: the profiler's pass list and stats are unchanged (post stays 0 without a post shader)", () => {
    const { renderer, render } = setup({ grading: true });
    renderer.EnableProfiling();
    render();
    assert.deepEqual(Object.keys(renderer.stats), ["visible", "culled", "triangles", "instances", "drawCalls", "sky", "shadowCasters", "shadowCulled", "grading", "passes"]);
    assert.equal(renderer.stats.passes.post.drawCalls, 0);
    assert.equal(renderer.stats.passes.grading.drawCalls, 1);
});

test("hdr: true with EXT_color_buffer_float renders into an RGBA16F target and resolves it to the canvas", t => {
    const said = quietConsole(t);
    const gl = LoggingGL({ extensions: ["EXT_color_buffer_float"] });
    const { renderer, render } = setup({ gl, options: { hdr: true } });
    assert.equal(renderer.hdrActive, true);
    assert.equal(renderer.stats.hdr, "rgba16f");
    render(1);
    assert.ok(gl.log.includes("getExtension(EXT_color_buffer_float)"));
    assert.ok(gl.log.includes("texImage2D(TEXTURE_2D,0,RGBA16F,640,360,0,RGBA,HALF_FLOAT,null)"));
    const target = renderer.sceneHdrTarget;
    assert.ok(gl.log.includes(`framebufferTexture2D(FRAMEBUFFER,COLOR_ATTACHMENT0,TEXTURE_2D,#${target.color.id},0)`));
    assert.ok(gl.log.includes(`framebufferTexture2D(FRAMEBUFFER,DEPTH_ATTACHMENT,TEXTURE_2D,#${target.depth.id},0)`));
    // Every mesh draws into the HDR target; one last full-screen triangle resolves it to the canvas.
    const targets = drawTargets(gl.log);
    assert.equal(targets.at(-1), "null", "the resolve draws to the canvas");
    assert.ok(targets.slice(0, -1).every(bound => bound !== "null"), "nothing else reaches the canvas");
    assert.ok(targets.filter(bound => bound === `#${target.framebuffer.id}`).length >= 5, "scene meshes go to the HDR target");
    assert.equal(renderer.stats.grading, 0);
    // The second frame at the same size allocates nothing.
    const before = gl.log.length;
    render(1);
    assert.equal(gl.log.slice(before).some(line => line.includes("RGBA16F")), false);
    assert.deepEqual(said, [], "no console output");
});

test("hdr: true accepts EXT_color_buffer_half_float when the float extension is missing", () => {
    const gl = LoggingGL({ extensions: ["EXT_color_buffer_half_float"] });
    const { renderer, render } = setup({ gl, options: { hdr: true } });
    render(1);
    assert.equal(renderer.hdrActive, true);
    assert.ok(gl.log.some(line => line.startsWith("texImage2D(TEXTURE_2D,0,RGBA16F,")));
});

test("hdr: true registers named targets in the ledger with their bytes (1080p: sceneHdr 24,883,200 B)", () => {
    const gl = LoggingGL({ extensions: ["EXT_color_buffer_float"] });
    const { renderer, render } = setup({ gl, width: 1920, height: 1080, options: { hdr: true } });
    render(1);
    // A ledger attached after the target was made still lists it.
    const profiler = renderer.EnableProfiling({ ledger: true });
    render(1);
    const { targets } = profiler.Snapshot().ledger;
    assert.deepEqual(targets, {
        sceneHdr: {
            format: "RGBA16F", depthFormat: "DEPTH_COMPONENT24", samples: 0, scale: 1, colorSpace: "scene",
            width: 1920, height: 1080, colorBytes: 1920 * 1080 * 8, depthBytes: 1920 * 1080 * 4, bytes: 24_883_200,
        },
    });
    assert.equal(targets.sceneHdr.colorBytes, 16_588_800, "15.82 MiB, NEXT-STAGES §2.4");
    // The resolve is a full-screen pass in the post scope.
    assert.deepEqual(renderer.stats.passes.post, { drawCalls: 1, triangles: 1, vertices: 3 });

    // Attached before the first frame: the texture bytes are counted under textures as well.
    const fresh = setup({ gl: LoggingGL({ extensions: ["EXT_color_buffer_float"] }), width: 1920, height: 1080, options: { hdr: true }, ledger: true });
    const plain = setup({ width: 1920, height: 1080, ledger: true });
    fresh.render(1); plain.render(1);
    const hdrLedger = fresh.renderer.profiler.Snapshot().ledger, ldrLedger = plain.renderer.profiler.Snapshot().ledger;
    assert.equal(hdrLedger.textures.bytes - ldrLedger.textures.bytes, 24_883_200, "exactly the planned target");
    assert.equal(hdrLedger.renderbuffers.bytes, ldrLedger.renderbuffers.bytes);

    fresh.renderer.Dispose();
    assert.equal(ResourceLedger.Of(fresh.gl), null);
    assert.equal(fresh.renderer.renderTargets.size, 0);
});

test("hdr: true without the extension falls back silently to the LDR path and reports it", t => {
    const said = quietConsole(t);
    const gl = LoggingGL();
    const { renderer, render } = setup({ gl, options: { hdr: true }, grading: true });
    assert.equal(renderer.hdrActive, false);
    assert.equal(renderer.stats.hdr, "unavailable");
    render();
    const plain = setup({ grading: true });
    plain.render();
    // Only the probe differs: what is drawn, allocated and bound is the LDR path's.
    assert.deepEqual(gl.log.filter(line => !line.startsWith("getExtension(")), plain.gl.log);
    assert.deepEqual(gl.log.filter(line => line.startsWith("getExtension(")), ["getExtension(EXT_color_buffer_float)", "getExtension(EXT_color_buffer_half_float)"]);
    assert.equal(renderer.sceneHdrTarget, null);
    assert.equal(renderer.renderTargets.size, 0);
    assert.deepEqual(said, [], "silent");
});

test("hdr: true falls back to LDR when the RGBA16F framebuffer is incomplete, before drawing into it", t => {
    const said = quietConsole(t);
    const gl = LoggingGL({ extensions: ["EXT_color_buffer_float"], floatIncomplete: true });
    const { renderer, render } = setup({ gl, options: { hdr: true }, ledger: true });
    render(1);
    assert.equal(renderer.hdrActive, false);
    assert.equal(renderer.stats.hdr, "unavailable");
    assert.equal(renderer.sceneHdrTarget, null);
    assert.equal(Object.hasOwn(renderer.profiler.Snapshot().ledger, "targets"), false);
    const plain = setup({ ledger: true });
    plain.render(1);
    assert.deepEqual(renderer.profiler.Snapshot().ledger.textures.live, plain.renderer.profiler.Snapshot().ledger.textures.live, "HDR textures deleted");
    assert.equal(renderer.profiler.Snapshot().ledger.textures.bytes, plain.renderer.profiler.Snapshot().ledger.textures.bytes);
    assert.ok(gl.log.some(line => line.includes(",RGBA16F,")), "the target was tried");
    assert.deepEqual(drawTargets(gl.log), drawTargets(plain.gl.log), "every draw goes where the LDR path's does");
    assert.deepEqual(said, []);
});

test("hdr: true keeps grading after the resolve with the unchanged grading program", () => {
    const gl = LoggingGL({ extensions: ["EXT_color_buffer_float"] });
    const { renderer, render } = setup({ gl, options: { hdr: true }, grading: true });
    render(1);
    const grade = renderer.gradeTarget;
    assert.equal(grade.direct, false, "the scene is not drawn into the grade target");
    assert.equal(grade.msaa, null);
    assert.equal(grade.depth, null);
    const targets = drawTargets(gl.log);
    assert.deepEqual(targets.slice(-2), [`#${grade.resolveFramebuffer.id}`, "null"], "resolve into the grade target, then grade to the canvas");
    assert.equal(renderer.stats.grading, 1);
    assert.ok(renderer.materialPrograms.has("grading"));
});

test("hdr: true with a post shader resolves into an RGBA8 ldr target that the post shader reads", () => {
    const gl = LoggingGL({ extensions: ["EXT_color_buffer_float"] });
    const { renderer, render } = setup({ gl, options: { hdr: true }, post: true, ledger: true });
    render(1);
    const ldr = renderer.ldrTarget;
    assert.equal(ldr.depth, renderer.sceneHdrTarget.depth, "post reads the HDR target's depth");
    assert.deepEqual(drawTargets(gl.log).slice(-2), [`#${ldr.framebuffer.id}`, "null"]);
    assert.equal(renderer.postTarget, undefined, "the LDR post target is not allocated");
    const { targets } = renderer.profiler.Snapshot().ledger;
    assert.deepEqual(Object.keys(targets), ["sceneHdr", "ldr"]);
    assert.equal(targets.ldr.bytes, 640 * 360 * 4);
    assert.equal(renderer.stats.passes.post.drawCalls, 2, "resolve + post shader");
});
