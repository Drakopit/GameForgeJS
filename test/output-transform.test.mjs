// H3: exposure and output transform in the HDR resolve (`hdr: true, exposure, outputTransform`),
// fused with grading when both are on. Defaults stay call-for-call identical to the #60 container.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    WebGL3DRenderer, Scene3D, OrthographicCamera, Mesh, PrimitiveMesh, StandardMaterial, ShaderMaterial, ShaderAsset,
    DirectionalLight, AmbientLight, Transform3D, ColorGrading,
} from "../src/3d/index.js";
import { GradingFragment } from "../src/3d/Render3D/Grading/ColorGrading.js";
import {
    OUTPUT_TRANSFORMS, OutputTransformDefines, OutputTransformFragment, AcesFit, SrgbOetf, ApplyOutputTransform,
} from "../src/3d/Render3D/Grading/OutputTransform.js";

/** A WebGL2 stand-in that logs every call with its arguments (as in hdr-target.test.mjs). */
function LoggingGL({ extensions = ["EXT_color_buffer_float"] } = {}) {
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

function setup({ gl = LoggingGL(), options = {}, grading = false, post = false, ledger = false } = {}) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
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

const VARIANTS = [{}, { grading: true }, { post: true }, { grading: true, post: true }];
const sha = text => createHash("sha256").update(text).digest("hex");

test("the grading shader source is unchanged (hash of master's GradingFragment, with and without LUT)", () => {
    assert.equal(sha(GradingFragment({ lut: false })), "530a0f6e78bdcd3625fca2a114e36cb99efa3d1e3cf497392ad169522c08f874");
    assert.equal(sha(GradingFragment({ lut: true })), "f3f94e4294ab98c73976cd752d6034f2557fd091fe04076ba58fcefe3cda182f");
});

test("hdr: true with the options unset or at their defaults: identical calls and ledger, container program only", () => {
    for (const variant of VARIANTS) {
        const unset = setup({ ...variant, ledger: true, options: { hdr: true } });
        const defaults = setup({ ...variant, ledger: true, options: { hdr: true, exposure: 1, outputTransform: "none" } });
        unset.render(); defaults.render();
        assert.deepEqual(unset.gl.log, defaults.gl.log, JSON.stringify(variant));
        assert.deepEqual(unset.renderer.profiler.Snapshot().ledger, defaults.renderer.profiler.Snapshot().ledger);
        assert.equal(unset.gl.log.some(line => /uExposure|GF_OUTPUT|gfAcesFit/.test(line)), false, "no transform code or uniform");
        assert.deepEqual([...unset.renderer.materialPrograms.keys()].filter(key => key.startsWith("hdr-")), ["hdr-resolve"]);
        assert.equal(unset.renderer.outputTransform, "none");
        assert.equal(unset.renderer.exposure, 1);
    }
});

test("hdr off, or the LDR fallback: exposure and outputTransform change no GL call", () => {
    const options = { exposure: 2.5, outputTransform: "aces-fit-srgb" };
    for (const variant of VARIANTS) {
        const plain = setup({ ...variant, ledger: true });
        const off = setup({ ...variant, ledger: true, options });
        plain.render(); off.render();
        assert.deepEqual(off.gl.log, plain.gl.log, JSON.stringify(variant));
        assert.deepEqual(off.renderer.profiler.Snapshot().ledger, plain.renderer.profiler.Snapshot().ledger);
        // Fallback (no float extension): only the probe differs from the LDR path.
        const fallback = setup({ ...variant, gl: LoggingGL({ extensions: [] }), options: { hdr: true, ...options } });
        const ldr = setup(variant);
        fallback.render(); ldr.render();
        assert.equal(fallback.renderer.hdrActive, false);
        assert.deepEqual(fallback.gl.log.filter(line => !line.startsWith("getExtension(")), ldr.gl.log, JSON.stringify(variant));
    }
});

test("an unknown outputTransform throws before any GL work; the setter validates too", () => {
    let contexts = 0;
    const canvas = { width: 4, height: 4, getContext: () => { contexts++; return LoggingGL(); } };
    assert.throws(() => new WebGL3DRenderer(canvas, { assets: null, hdr: true, outputTransform: "aces" }), TypeError);
    assert.equal(contexts, 0);
    const { renderer } = setup({ options: { hdr: true } });
    assert.throws(() => { renderer.outputTransform = "filmic"; }, TypeError);
    renderer.outputTransform = "aces-fit-gamma22";
    assert.equal(renderer.outputTransform, "aces-fit-gamma22");
});

test("each transform compiles with its defines and the #49 constants; exposure is a uniform", () => {
    const expected = {
        "none": [],
        "aces-fit-gamma22": ["GF_OUTPUT_ACES_FIT", "GF_OUTPUT_GAMMA22"],
        "aces-fit-srgb": ["GF_OUTPUT_ACES_FIT", "GF_OUTPUT_SRGB"],
        // #181: curves that keep saturated colour.
        "agx-srgb": ["GF_OUTPUT_AGX", "GF_OUTPUT_SRGB"],
        "agx-punchy-srgb": ["GF_OUTPUT_AGX", "GF_OUTPUT_AGX_PUNCHY", "GF_OUTPUT_SRGB"],
        "pbr-neutral-srgb": ["GF_OUTPUT_PBR_NEUTRAL", "GF_OUTPUT_SRGB"],
    };
    assert.deepEqual([...OUTPUT_TRANSFORMS], Object.keys(expected));
    for (const transform of OUTPUT_TRANSFORMS) {
        assert.deepEqual([...OutputTransformDefines(transform)], expected[transform]);
        // "none" only gets a program of its own when exposure is not 1.
        const { gl, renderer, render } = setup({ options: { hdr: true, outputTransform: transform, exposure: 1.5 } });
        render(1);
        assert.equal(renderer.hdrActive, true, transform);
        const entry = renderer.materialPrograms.get(`hdr-output:${transform}`);
        assert.ok(entry?.shader && !entry.error, `${transform} compiled`);
        const source = OutputTransformFragment(transform);
        const logged = gl.log.find(line => line.startsWith("shaderSource(") && line.includes("gfOutputTransform"));
        assert.ok(logged?.includes(source), "the generated source is what was compiled");
        for (const name of ["GF_OUTPUT_ACES_FIT", "GF_OUTPUT_GAMMA22", "GF_OUTPUT_SRGB", "GF_OUTPUT_AGX", "GF_OUTPUT_AGX_PUNCHY", "GF_OUTPUT_PBR_NEUTRAL"]) {
            assert.equal(source.includes(`#define ${name}\n`), expected[transform].includes(name), `${transform}: ${name}`);
        }
        assert.match(source, /\(x \* \(2\.51 \* x \+ 0\.03\)\) \/ \(x \* \(2\.43 \* x \+ 0\.59\) \+ 0\.14\)/);
        // #181: the AgX / PBR Neutral functions only in their own programs.
        assert.equal(source.includes("gfAgx("), transform.startsWith("agx"), `${transform}: gfAgx`);
        assert.equal(source.includes("gfPbrNeutral("), transform === "pbr-neutral-srgb", `${transform}: gfPbrNeutral`);
        assert.ok(gl.log.includes("uniform1f(#u:uExposure,1.5)"));
        // The resolve is the last draw, to the canvas.
        assert.equal(drawTargets(gl.log).at(-1), "null");
    }
});

test("exposure is read every frame", () => {
    const { gl, renderer, render } = setup({ options: { hdr: true, outputTransform: "aces-fit-srgb" } });
    render(1);
    renderer.exposure = 0.25;
    render(1);
    const uniforms = gl.log.filter(line => line.startsWith("uniform1f(#u:uExposure,"));
    assert.deepEqual(uniforms, ["uniform1f(#u:uExposure,1)", "uniform1f(#u:uExposure,0.25)"]);
});

test("transform + grading without post: one fused pass from the HDR target to the canvas, no grade target", () => {
    const { gl, renderer, render } = setup({ options: { hdr: true, outputTransform: "aces-fit-srgb" }, grading: true, ledger: true });
    render(1);
    assert.equal(renderer.gradeTarget, null, "no RGBA8 grade target");
    assert.ok(renderer.materialPrograms.has("hdr-output:aces-fit-srgb:grading"));
    assert.equal(renderer.materialPrograms.has("grading"), false, "the LDR grading program is not used");
    const targets = drawTargets(gl.log);
    assert.equal(targets.at(-1), "null");
    assert.equal(targets.at(-2), `#${renderer.sceneHdrTarget.framebuffer.id}`, "the scene's last draw; nothing in between");
    assert.equal(renderer.stats.grading, 1);
    assert.equal(renderer.stats.passes.grading.drawCalls, 1);
    assert.equal(renderer.stats.passes.post.drawCalls, 0);
    const source = gl.log.find(line => line.startsWith("shaderSource(") && line.includes("uGrade[4]") && line.includes("gfOutputTransform"));
    assert.ok(source, "the fused program reads the HDR texel through the transform and grades it");
    assert.ok(gl.log.includes("uniform1f(#u:uExposure,1)"));
    assert.ok(gl.log.some(line => line.startsWith("uniform4fv(#u:uGrade,")));
});

test("transform + grading + post: separate passes (transform → post → unchanged grading program)", () => {
    const { gl, renderer, render } = setup({ options: { hdr: true, outputTransform: "aces-fit-gamma22" }, grading: true, post: true });
    render(1);
    const targets = drawTargets(gl.log);
    assert.deepEqual(targets.slice(-3), [`#${renderer.ldrTarget.framebuffer.id}`, `#${renderer.gradeTarget.resolveFramebuffer.id}`, "null"]);
    assert.ok(renderer.materialPrograms.has("hdr-output:aces-fit-gamma22"));
    assert.ok(renderer.materialPrograms.has("grading"));
    assert.equal([...renderer.materialPrograms.keys()].some(key => key.endsWith(":grading")), false);
});

test("container mode + grading keeps #60's separate clamp and grading passes; \"none\" at another exposure fuses", () => {
    const container = setup({ options: { hdr: true }, grading: true });
    container.render(1);
    assert.ok(container.renderer.gradeTarget, "grade target as in #60");
    assert.deepEqual(drawTargets(container.gl.log).slice(-2), [`#${container.renderer.gradeTarget.resolveFramebuffer.id}`, "null"]);
    const exposed = setup({ options: { hdr: true, exposure: 2 }, grading: true });
    exposed.render(1);
    assert.equal(exposed.renderer.gradeTarget, null);
    assert.ok(exposed.renderer.materialPrograms.has("hdr-output:none:grading"));
});

test("CPU reference: ACES fit (Narkowicz, #49 constants) at known values", () => {
    assert.equal(AcesFit(0), 0);
    // x(2.51x + 0.03) / (x(2.43x + 0.59) + 0.14), worked by hand.
    assert.ok(Math.abs(AcesFit(1) - 2.54 / 3.16) < 1e-12);
    assert.ok(Math.abs(AcesFit(0.18) - 0.086724 / 0.324932) < 1e-12);
    assert.ok(Math.abs(AcesFit(0.18) - 0.266898) < 1e-6);
    assert.ok(Math.abs(AcesFit(1e6) - 2.51 / 2.43) < 1e-5, "asymptote 1.0329 (clamped to 1)");
    for (let x = 0; x < 16; x += 0.05) assert.ok(AcesFit(x + 0.05) > AcesFit(x), "monotonic");
});

test("CPU reference: exact sRGB OETF at known values", () => {
    assert.equal(SrgbOetf(0), 0);
    assert.ok(Math.abs(SrgbOetf(1) - 1) < 1e-12);
    assert.ok(Math.abs(SrgbOetf(0.0031308) - 0.040449936) < 1e-6, "the linear/power joint");
    assert.ok(Math.abs(SrgbOetf(0.001) - 0.01292) < 1e-12, "linear segment");
    assert.ok(Math.abs(SrgbOetf(0.5) - 0.735356983) < 1e-6);
    assert.ok(Math.abs(SrgbOetf(0.18) - 0.461356129) < 1e-6);
    assert.equal(Math.round(SrgbOetf(0.5) * 255), 188);
    assert.equal(Math.round(SrgbOetf(0.215861) * 255), 128);
});

test("CPU reference: aces-fit-gamma22 equals the pilot's in-material curve; srgb and none differ as documented", () => {
    // GameForgeJS.Demos examples/arcanist-arena-3d/material.js: pow(clamp(mapped, 0, 1), 0.454545).
    const pilot = x => Math.pow(Math.min(Math.max(AcesFit(x), 0), 1), 0.454545);
    for (let x = 0; x <= 16; x += 1 / 64) {
        assert.ok(Math.abs(ApplyOutputTransform(x, "aces-fit-gamma22") - pilot(x)) < 1e-5, `x=${x}`);
        assert.equal(ApplyOutputTransform(x, "aces-fit-srgb"), SrgbOetf(Math.min(AcesFit(x), 1)));
        assert.equal(ApplyOutputTransform(x, "none"), Math.min(x, 1));
    }
    assert.equal(ApplyOutputTransform(0.5, "none", 4), 1, "exposure before the clamp");
    assert.equal(ApplyOutputTransform(4, "aces-fit-srgb", 0.25), SrgbOetf(AcesFit(1)), "exposure before the curve");
    assert.equal(ApplyOutputTransform(-1, "aces-fit-srgb"), 0);
});

test("#181: AgX and PBR Neutral CPU references: grey ramp monotonic, saturated colour keeps its hue", async () => {
    const { ApplyOutputTransformRgb, Agx, PbrNeutral } = await import("../src/3d/Render3D/Grading/OutputTransform.js");
    for (const transform of ["agx-srgb", "agx-punchy-srgb", "pbr-neutral-srgb"]) {
        let last = -1;
        for (let k = -8; k <= 6; k += 0.25) {
            const value = ApplyOutputTransformRgb([2 ** k, 2 ** k, 2 ** k], transform)[1];
            assert.ok(value >= last - 1e-9 && value <= 1, `${transform}: monotonic at 2^${k}`);
            last = value;
        }
        assert.equal(ApplyOutputTransform(0.5, transform), ApplyOutputTransformRgb([0.5, 0.5, 0.5], transform)[0]);
    }
    // PBR Neutral: identity (minus the toe offset) below 0.76; channels scale together above it.
    assert.deepEqual(PbrNeutral([0.5, 0.3, 0.2]).map(v => +v.toFixed(6)), [0.46, 0.26, 0.16]);
    const bright = PbrNeutral([4, 0.8, 2]);
    assert.ok(bright[0] > bright[2] && bright[2] > bright[1] && bright[0] <= 1);
    // AgX: middle grey to about 0.5 display.
    const grey = ApplyOutputTransformRgb([0.18, 0.18, 0.18], "agx-srgb")[0];
    assert.ok(grey > 0.45 && grey < 0.55, `${grey}`);
    assert.ok(Agx([0, 0, 0]).every(v => v >= 0 && v < 1e-3));
});
