// H5 bloom and H6 anti-aliasing (`bloom`, `aa` on WebGL3DRenderer): settings, pass order, targets,
// the AA-with-post fix, and the default path (no option) left call-for-call unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, OrthographicCamera, Mesh, PrimitiveMesh, StandardMaterial, ShaderMaterial, ShaderAsset,
    DirectionalLight, AmbientLight, Transform3D, ColorGrading, BLOOM_DEFAULTS, BLOOM_FIELDS, FXAA_DEFAULTS,
} from "../src/3d/index.js";
import { BloomLevelSizes, BloomThresholdWeight, ResolveBloom, ValidateBloom } from "../src/3d/Render3D/Post/Bloom.js";

/** A WebGL2 stand-in that logs every call (as test/hdr-target.test.mjs). */
function LoggingGL({ extensions = [], antialias = true, incomplete = null } = {}) {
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
                if (key === "checkFramebufferStatus") {
                    const since = log.slice(0, -1).findLastIndex(line => line.startsWith("checkFramebufferStatus("));
                    return incomplete && log.slice(since + 1).some(line => line.includes(incomplete)) ? "FRAMEBUFFER_INCOMPLETE_ATTACHMENT" : "FRAMEBUFFER_COMPLETE";
                }
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias };
                return null;
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        has(target, key) { return key in target; },
    });
}

const POST_SHADER = {
    format: ShaderAsset.FORMAT, version: ShaderAsset.VERSION, domain: "post",
    glsl: { fragment: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nuniform sampler2D uSceneColor;\nout vec4 outColor;\nvoid main() { outColor = texture(uSceneColor, vUv); }" },
};
const FLOAT = ["EXT_color_buffer_float"];

function setup({ gl = LoggingGL(), options = {}, grading = false, post = false, profile = false } = {}) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null, ...options }); // #113: pre-H6 AA unless a test sets aa
    if (profile) renderer.EnableProfiling({ ledger: true });
    if (post) renderer.SetPostProcess(new ShaderMaterial({ shader: POST_SHADER }));
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new AmbientLight());
    if (grading) scene.grading = new ColorGrading({ contrast: 1.1 });
    const cube = PrimitiveMesh.Cube(1);
    for (let x = -6; x <= 6; x += 3) scene.Add(new Mesh({ geometry: cube, material: new StandardMaterial({ emissiveColor: [1, 0.5, 0.2], emissiveIntensity: 4 }), transform: new Transform3D({ position: [x, 0, 0] }) }));
    const camera = new OrthographicCamera({ position: [20, 14, 20], target: [0, 0, 0], viewHeight: 10, far: 100 });
    const render = (frames = 2) => { const start = gl.log.length; for (let i = 0; i < frames; i++) renderer.Render(scene, camera); return gl.log.slice(start); };
    /** A frame after two warm-up frames (targets and programs exist): its calls only. */
    const steady = () => { render(2); return render(1); };
    return { gl, renderer, scene, camera, render, steady };
}

/** [program label or "-", framebuffer] of every full-screen or mesh draw, in order. */
function draws(calls) {
    let bound = "null", program = "-";
    const out = [];
    for (const line of calls) {
        const bind = /^bindFramebuffer\((FRAMEBUFFER|DRAW_FRAMEBUFFER),(.*)\)$/.exec(line);
        if (bind) bound = bind[2];
        const use = /^useProgram\((#\d+)\)$/.exec(line);
        if (use) program = use[1];
        if (/^draw(Arrays|Elements)/.test(line)) out.push([program, bound]);
    }
    return out;
}
/** Uniform names looked up per program id (getUniformLocation(program, name)): tells the full-screen programs apart. */
function programsBy(gl) {
    const names = new Map();
    for (const line of gl.log) {
        const match = /^getUniformLocation\((#\d+),(\w+)\)$/.exec(line);
        if (match) names.set(match[1], [...(names.get(match[1]) ?? []), match[2]]);
    }
    return names;
}

/* Settings ------------------------------------------------------------------------------- */

test("bloom settings: resolve, validate, level sizes, the soft threshold", () => {
    assert.equal(ResolveBloom(undefined), null);
    assert.equal(ResolveBloom(false), null);
    assert.equal(ResolveBloom(null), null);
    assert.deepEqual(ResolveBloom(true), { ...BLOOM_DEFAULTS });
    assert.deepEqual(ResolveBloom({ intensity: 0.8 }), { ...BLOOM_DEFAULTS, intensity: 0.8 });
    assert.throws(() => ResolveBloom({ levels: 0 }), /bloom\.levels/);
    assert.throws(() => ResolveBloom("on"), TypeError);
    assert.deepEqual(ValidateBloom({ glow: 1 }, "x").warnings, [{ path: "x.glow", message: "unknown key (kept, ignored)" }]);
    assert.deepEqual(BLOOM_FIELDS.map(field => field.key), Object.keys(BLOOM_DEFAULTS));
    for (const field of BLOOM_FIELDS) assert.equal(field.default, BLOOM_DEFAULTS[field.key], field.key);

    assert.deepEqual(BloomLevelSizes(1280, 720, 6), [[640, 360], [320, 180], [160, 90], [80, 45], [40, 22], [20, 11]]);
    assert.deepEqual(BloomLevelSizes(16, 8, 8), [[8, 4], [4, 2]], "no level under 2 pixels");
    assert.deepEqual(BloomLevelSizes(1, 1, 4), [[1, 1]], "a 1-pixel frame still gets level 0");

    // Below threshold − knee: nothing; above threshold + knee: the excess (b − t) / b; continuous in between.
    assert.equal(BloomThresholdWeight(0.4, 1, 0.5), 0);
    assert.ok(Math.abs(BloomThresholdWeight(3, 1, 0.5) - 2 / 3) < 1e-9);
    for (const b of [0.5, 1, 1.5]) {
        const left = BloomThresholdWeight(b - 1e-6, 1, 0.5) * (b - 1e-6), right = BloomThresholdWeight(b + 1e-6, 1, 0.5) * (b + 1e-6);
        assert.ok(Math.abs(left - right) < 1e-4, `continuous at ${b}`);
    }
    assert.ok(BloomThresholdWeight(1, 1, 0) === 0 && BloomThresholdWeight(2, 1, 0) === 0.5, "knee 0: a hard cut");
    assert.deepEqual(FXAA_DEFAULTS, { subpix: 0.75, edgeThreshold: 0.166, edgeThresholdMin: 0.0833 });
});

test("renderer options: aa and bloom are validated before any GL work and writable", () => {
    const gl = LoggingGL();
    const canvas = { width: 64, height: 64, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    assert.throws(() => new WebGL3DRenderer(canvas, { assets: null, aa: "smaa" }), TypeError);
    assert.throws(() => new WebGL3DRenderer(canvas, { assets: null, bloom: { radius: -1 } }), TypeError);
    assert.equal(gl.log.length, 0);
    assert.equal(new WebGL3DRenderer(canvas, { assets: null }).aa, "fxaa", "#113: FXAA by default");
    assert.equal(new WebGL3DRenderer(canvas, { assets: null, antialias: false }).aa, "none", "antialias: false without aa: none");
    assert.equal(new WebGL3DRenderer(canvas, { assets: null, antialias: false, aa: "msaa" }).aa, "msaa", "an explicit aa wins");
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null });
    assert.equal(renderer.aa, null, "an explicit null: the pre-H6 behaviour");
    assert.equal(renderer.bloom, null);
    renderer.bloom = { threshold: 2 };
    assert.equal(renderer.bloom.threshold, 2);
    renderer.bloom.intensity = 0.7; // read every frame
    assert.equal(renderer.bloom.intensity, 0.7);
    renderer.bloom = false;
    assert.equal(renderer.bloom, null);
    renderer.aa = "fxaa";
    assert.equal(renderer.antialias, false);
    renderer.aa = "msaa";
    assert.equal(renderer.antialias, true);
    renderer.aa = null;
    assert.equal(renderer.antialias, true, "back to the canvas's own multisampling");
    assert.throws(() => { renderer.aa = "smaa"; }, TypeError);
});

test("no option, bloom off or disabled: the same GL calls (and aa \"msaa\" on an antialiased canvas without post / HDR too)", () => {
    for (const variant of [{}, { grading: true }, { post: true }, { post: true, grading: true }, { options: { hdr: true }, gl: FLOAT }, { options: { hdr: true }, post: true, gl: FLOAT }]) {
        const make = extra => setup({ ...variant, gl: LoggingGL({ extensions: variant.gl ?? [] }), options: { ...variant.options, ...extra }, profile: true });
        const plain = make({});
        const expected = plain.render();
        for (const extra of [{ bloom: false }, { bloom: null }, { bloom: { enabled: false } }, { aa: null }]) {
            assert.deepEqual(make(extra).render(), expected, `${JSON.stringify(variant)} ${JSON.stringify(extra)}`);
        }
        if (!variant.post && !variant.options?.hdr) assert.deepEqual(make({ aa: "msaa" }).render().filter(line => !line.startsWith("getContextAttributes")),
            expected.filter(line => !line.startsWith("getContextAttributes")), `${JSON.stringify(variant)} aa msaa`);
        assert.equal(plain.renderer.stats.bloom, undefined);
        assert.equal(plain.renderer.stats.aa, undefined);
    }
});

test("#113: FXAA is the default; antialias: false without aa is \"none\"; an explicit aa is unchanged", () => {
    const strip = calls => calls.filter(line => !line.startsWith("getContextAttributes"));
    for (const variant of [{}, { grading: true }, { post: true }, { post: true, grading: true }, { options: { hdr: true }, gl: FLOAT }, { options: { hdr: true, bloom: true }, gl: FLOAT }]) {
        const make = (extra, gl = LoggingGL({ extensions: variant.gl ?? [] })) => setup({ ...variant, gl, options: { ...variant.options, ...extra }, profile: true });
        const label = JSON.stringify(variant);
        // `aa` left out (the helper pins null for the other tests: undefined lifts it).
        const byDefault = make({ aa: undefined });
        const calls = byDefault.render();
        assert.equal(byDefault.renderer.aa, "fxaa", label);
        assert.equal(byDefault.renderer.stats.aa, "fxaa", label);
        assert.deepEqual(calls, make({ aa: "fxaa" }).render(), `${label}: default = explicit "fxaa", call for call`);
        assert.ok(calls.some(line => line.startsWith("uniform3f(#u:uFxaa")), `${label}: the FXAA pass draws`);
        // The canvas is asked for without multisampling (FXAA does not need it).
        const requested = [];
        const gl = LoggingGL({ extensions: variant.gl ?? [] });
        const canvas = { width: 64, height: 64, clientWidth: 0, clientHeight: 0, getContext: (kind, attributes) => { requested.push(attributes); return gl; } };
        new WebGL3DRenderer(canvas, { assets: null, ...variant.options });
        assert.deepEqual(requested, [{ antialias: false }], label);
        // antialias: false (no aa) is "none", as explicit "none"; the legacy single-sampled frame
        // (aa: null) draws the same thing on a canvas without multisampling.
        const none = make({ aa: undefined, antialias: false }, LoggingGL({ extensions: variant.gl ?? [], antialias: false }));
        assert.equal(none.renderer.aa, "none", label);
        const noneCalls = none.render();
        assert.deepEqual(noneCalls, make({ aa: "none" }, LoggingGL({ extensions: variant.gl ?? [], antialias: false })).render(), `${label}: antialias false = "none"`);
        assert.deepEqual(strip(noneCalls), strip(make({ aa: null, antialias: false }, LoggingGL({ extensions: variant.gl ?? [], antialias: false })).render()), `${label}: "none" = the pre-H6 antialias: false frame`);
    }
});

/* Bloom ----------------------------------------------------------------------------------- */

test("HDR bloom: prefilter, downsamples, upsamples and an additive composite into the HDR target before the resolve", () => {
    const { gl, renderer, render, steady } = setup({ gl: LoggingGL({ extensions: FLOAT }), options: { hdr: true, outputTransform: "aces-fit-srgb", exposure: 2, bloom: { levels: 4, threshold: 1, knee: 0.5 } } });
    const frame = steady();
    const uniforms = programsBy(gl);
    const target = `#${renderer.sceneHdrTarget.framebuffer.id}`;
    const all = draws(frame);
    const bloomStart = all.findIndex(([program]) => uniforms.get(program)?.includes("uThreshold"));
    assert.ok(bloomStart > 0, "the prefilter runs after the scene");
    const chain = all.slice(bloomStart, bloomStart + 4 + 3 + 1);
    const levels = renderer.bloomTarget.levels.map(level => `#${level.framebuffer.id}`);
    assert.deepEqual(chain.map(([, framebuffer]) => framebuffer), [...levels, levels[2], levels[1], levels[0], target], "down 0..3, up 2..0, composite into sceneHdr");
    assert.equal(all.length, bloomStart + 8 + 1, "then the resolve, the last draw");
    assert.equal(all.at(-1)[1], "null");
    assert.equal(renderer.stats.bloom, 4);
    assert.equal(renderer.bloomTarget.format, "RGBA16F");
    assert.deepEqual(renderer.bloomTarget.levels.map(level => [level.width, level.height]), [[320, 180], [160, 90], [80, 45], [40, 22]]);
    // Threshold in exposed units: 1 / exposure 2, knee 0.5 / 2.
    assert.ok(frame.includes(`uniform4f(#u:uThreshold,0.5,0.25,0.5,1)`));
    assert.ok(frame.includes("blendFunc(ONE,ONE)"));
    assert.ok(frame.includes("colorMask(true,true,true,false)"), "the composite keeps alpha");
    assert.ok(frame.some(line => line.startsWith("uniform1f(#u:uScale,0.075")), "intensity 0.3 / 4 levels");
    assert.ok(frame.some(line => /^bindSampler\(0,#\d+\)$/.test(line)) && frame.includes("bindSampler(0,null)"), "read through a linear sampler, then unbound");
    assert.ok(renderer.renderTargets.has("bloom"));
    renderer.bloom.enabled = false;
    render(1);
    assert.equal(renderer.stats.bloom, 0);
});

test("LDR bloom: the frame is drawn offscreen, bloomed there and shown; levels are RGBA8 without a half-float extension", () => {
    const { gl, renderer, render, steady } = setup({ options: { bloom: { threshold: 0.8 } } });
    const frame = steady();
    const present = `#${renderer.gradeTarget.framebuffer.id}`;
    const resolve = `#${renderer.gradeTarget.resolveFramebuffer.id}`;
    assert.notEqual(present, resolve, "the offscreen frame keeps the canvas's MSAA");
    const all = draws(frame);
    const uniforms = programsBy(gl);
    const composite = all.findLastIndex(([program]) => uniforms.get(program)?.includes("uScale"));
    assert.equal(all[composite][1], resolve, "the composite goes into the resolved offscreen frame");
    assert.equal(all.at(-1)[1], "null", "then the frame is shown on the canvas");
    assert.equal(renderer.bloomTarget.format, "RGBA8");
    // The MSAA resolve happens once (before bloom), not again when the frame is shown.
    const blits = frame.filter(line => line.startsWith("blitFramebuffer("));
    assert.equal(blits.length, 1);
    assert.ok(gl.log.includes("getExtension(EXT_color_buffer_float)"), "the half-float probe runs only with bloom");
    const floatRenderer = setup({ gl: LoggingGL({ extensions: ["EXT_color_buffer_half_float"] }), options: { bloom: true } });
    floatRenderer.render(1);
    assert.equal(floatRenderer.renderer.bloomTarget.format, "RGBA16F");
});

test("bloom with post and grading: bloom before the post shader and the grade", () => {
    const { gl, renderer, render, steady } = setup({ post: true, grading: true, options: { bloom: { threshold: 0.8 } } });
    const all = draws(steady());
    const uniforms = programsBy(gl);
    const composite = all.findLastIndex(([program]) => uniforms.get(program)?.includes("uScale"));
    assert.equal(all[composite][1], `#${renderer.postTarget.framebuffer.id}`, "composited into the post target");
    assert.equal(all[composite + 1][1], `#${renderer.gradeTarget.resolveFramebuffer.id}`, "then the post shader, into the grade target");
    assert.equal(all[composite + 2][1], "null", "then the grade, to the canvas");
});

/* AA ---------------------------------------------------------------------------------------- */

test("aa msaa fixes AA with post and HDR: multisampled twins, resolved (colour and depth) before the post shader / resolve", () => {
    for (const variant of [{ post: true }, { options: { hdr: true }, gl: FLOAT }, { options: { hdr: true }, gl: FLOAT, post: true }]) {
        const { renderer, render, steady } = setup({ ...variant, gl: LoggingGL({ extensions: variant.gl ?? [] }), options: { ...variant.options, aa: "msaa" } });
        const frame = steady();
        const target = variant.options?.hdr ? renderer.sceneHdrTarget : renderer.postTarget;
        const format = variant.options?.hdr ? "RGBA16F" : "RGBA8";
        assert.ok(target.msaa, JSON.stringify(variant));
        assert.equal(target.msaa.samples, 4);
        assert.equal(target.msaa.format, format);
        assert.ok(renderer.renderTargets.has(variant.options?.hdr ? "sceneHdrMsaa" : "postMsaa"));
        const all = draws(frame);
        const meshDraws = all.filter(([, framebuffer]) => framebuffer === `#${target.msaa.framebuffer.id}`);
        assert.ok(meshDraws.length >= 5, "the main pass draws into the multisampled twin");
        const resolveIndex = frame.findIndex((line, index) => line.startsWith("blitFramebuffer(") && frame[index - 2] === `bindFramebuffer(READ_FRAMEBUFFER,#${target.msaa.framebuffer.id})`);
        assert.ok(resolveIndex > 0, "a blit from the twin");
        assert.equal(renderer.stats.aa, "msaa");
    }
    // Without aa (pre-H6) the same frames stay single-sampled.
    const legacy = setup({ post: true });
    legacy.render(1);
    assert.equal(legacy.renderer.postTarget.msaa, undefined);
});

test("aa msaa: a format that cannot be multisampled stays single-sampled with one warning", t => {
    const warnings = [];
    t.mock.method(console, "warn", message => warnings.push(message));
    const { renderer, render, steady } = setup({ gl: LoggingGL({ extensions: FLOAT, incomplete: "renderbufferStorageMultisample(RENDERBUFFER,4,RGBA16F" }), options: { hdr: true, aa: "msaa" } });
    render(3);
    assert.equal(renderer.hdrActive, true);
    assert.equal(renderer.sceneHdrTarget.msaa, undefined);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /RGBA16F cannot be multisampled/);
});

test("aa msaa on a context without antialias, aa none on one with it: drawn offscreen with the asked sampling", () => {
    const msaa = setup({ gl: LoggingGL({ antialias: false }), options: { aa: "msaa" } });
    msaa.render();
    assert.equal(msaa.renderer.gradeTarget.samples, 4);
    const none = setup({ options: { aa: "none" } });
    const frame = none.steady();
    assert.equal(none.renderer.gradeTarget.samples, 0);
    assert.equal(draws(frame).at(-1)[1], "null", "shown on the canvas");
    assert.ok(!frame.some(line => line.startsWith("renderbufferStorageMultisample")));
});

test("aa fxaa is the last pass, to the canvas, after post and grading (and reads an offscreen frame directly)", () => {
    const cases = [
        { name: "plain", expectTarget: "present" },
        { name: "post + grading", post: true, grading: true, expectTarget: "fxaa" },
        { name: "hdr fused grading", options: { hdr: true, outputTransform: "aces-fit-srgb" }, grading: true, gl: FLOAT, expectTarget: "fxaa" },
        { name: "hdr + post", options: { hdr: true }, post: true, gl: FLOAT, expectTarget: "fxaa" },
    ];
    for (const { name, expectTarget, ...variant } of cases) {
        const { gl, renderer, render, steady } = setup({ ...variant, gl: LoggingGL({ extensions: variant.gl ?? [] }), options: { ...variant.options, aa: "fxaa", bloom: false }, profile: true });
        const frame = steady();
        const all = draws(frame);
        const uniforms = programsBy(gl);
        const [program, framebuffer] = all.at(-1);
        assert.ok(uniforms.get(program)?.includes("uFxaa"), `${name}: FXAA last`);
        assert.equal(framebuffer, "null", `${name}: to the canvas`);
        assert.equal(all.at(-2)[1], `#${expectTarget === "fxaa" ? renderer.fxaaTarget.framebuffer.id : renderer.gradeTarget.resolveFramebuffer.id}`, `${name}: the previous pass wrote FXAA's input`);
        assert.equal(expectTarget === "fxaa", Boolean(renderer.fxaaTarget), name);
        assert.ok(!frame.some(line => line.startsWith("renderbufferStorageMultisample")), `${name}: no MSAA with FXAA`);
        assert.equal(renderer.stats.aa, "fxaa");
        assert.equal(renderer.profiler.passes.aa.drawCalls, 1, `${name}: counted in the profiler's aa pass`);
        assert.ok(frame.includes(`uniform3f(#u:uFxaa,${FXAA_DEFAULTS.subpix},${FXAA_DEFAULTS.edgeThreshold},${FXAA_DEFAULTS.edgeThresholdMin})`));
    }
});

test("Dispose releases the bloom chain, the FXAA target, MSAA renderbuffers and the sampler", () => {
    const { gl, renderer, render, steady } = setup({ gl: LoggingGL({ extensions: FLOAT }), post: true, options: { hdr: true, aa: "msaa", bloom: true } });
    render(1);
    renderer.aa = "fxaa";
    render(1);
    assert.ok(renderer.fxaaTarget && renderer.bloomTarget && renderer.linearSampler);
    const created = { renderbuffers: gl.log.filter(line => line.startsWith("createRenderbuffer")).length, samplers: gl.log.filter(line => line.startsWith("createSampler")).length };
    const start = gl.log.length;
    renderer.Dispose();
    const disposed = gl.log.slice(start);
    // The twin was released when aa switched to fxaa; the shadow map's depth is a texture.
    assert.equal(gl.log.filter(line => line.startsWith("deleteRenderbuffer")).length, created.renderbuffers);
    assert.equal(disposed.filter(line => line.startsWith("deleteSampler")).length, created.samplers);
    assert.equal(renderer.renderTargets.size, 0);
});
