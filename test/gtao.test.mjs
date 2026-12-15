// G7 ambient occlusion (`ao` on WebGL3DRenderer, `settings.render.ao`): settings, the pass order
// (pre-pass, GTAO, denoise before the colour pass), the GF_GTAO lit variant (ambient only), and the
// default path (no option, or off) left call-for-call unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, Mesh, PrimitiveMesh, StandardMaterial, ShaderMaterial, InstancedMesh,
    DirectionalLight, AmbientLight, Transform3D, SceneRenderSettings, AO_DEFAULTS, AO_FIELDS, AO_QUALITY, AO_QUALITIES,
    ShaderLibrary, ResolveShaderIncludes, BuiltinShaders,
} from "../src/3d/index.js";
import { AoSize, GtaoLitFragment, ResolveAo, ValidateAo } from "../src/3d/Render3D/Post/Gtao.js";
import { PbrFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";

/** A WebGL2 stand-in that logs every call (as test/bloom-fxaa.test.mjs). */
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
                // Clock uniforms (performance.now) differ between renderers: logged without their value.
                log.push(/(Time|uWindForce)$/.test(args[0]?.id ?? "") ? `${key}(${show(args[0])},<time>)` : `${key}(${args.map(show).join(",")})`);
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
const FLOAT = ["EXT_color_buffer_float"];
const SURFACE_SHADER = {
    format: "gameforge.shader", version: 1, name: "lit", domain: "surface", properties: [],
    glsl: { fragment: "#version 300 es\nprecision highp float;\n#include <gf_surface>\nvoid main() { GFSurface s = gfDefaultSurface(); gfWriteSurface(s); }" },
};

function setup({ gl = LoggingGL(), options = {}, profile = false, transparent = false, shader = false, instanced = false } = {}) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, ...options });
    if (profile) renderer.EnableProfiling({ ledger: true });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new AmbientLight({ intensity: 0.4 }));
    const cube = PrimitiveMesh.Cube(1);
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(20, 20), material: new StandardMaterial({ albedoColor: [0.5, 0.5, 0.5, 1] }) }));
    for (let x = -4; x <= 4; x += 2) scene.Add(new Mesh({ geometry: cube, material: new StandardMaterial({ brdf: x > 0 ? "ggx" : "legacy" }), transform: new Transform3D({ position: [x, 0.5, 0] }) }));
    if (transparent) scene.Add(new Mesh({ geometry: cube, material: new StandardMaterial({ transparent: true, albedoColor: [1, 1, 1, 0.5] }), transform: new Transform3D({ position: [0, 0.5, 2] }) }));
    if (shader) scene.Add(new Mesh({ geometry: cube, material: new ShaderMaterial({ shader: SURFACE_SHADER }), transform: new Transform3D({ position: [0, 0.5, -2] }) }));
    if (instanced) {
        const grass = new InstancedMesh({ geometry: PrimitiveMesh.Plane(0.5, 0.5), material: new StandardMaterial({ alphaTest: 0.5, wind: true }) });
        for (let i = 0; i < 4; i++) grass.SetTransformAt(grass.Add(new Float32Array(16)), { position: [i - 2, 0.25, 3] });
        scene.Add(grass);
    }
    const camera = new PerspectiveCamera({ position: [6, 5, 9], target: [0, 0.5, 0], fov: 50, near: 0.1, far: 100 });
    const render = (frames = 2) => { const start = gl.log.length; for (let i = 0; i < frames; i++) renderer.Render(scene, camera); return gl.log.slice(start); };
    return { gl, renderer, scene, camera, render };
}

/** [program, framebuffer] of every draw, in order. */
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
/** Program id -> its fragment source (shaderSource of the fragment shader attached to it). */
function fragmentsBy(gl) {
    const sources = new Map(), programs = new Map();
    let pending = [];
    for (const line of gl.log) {
        const source = /^shaderSource\((#\d+),([\s\S]*)\)$/.exec(line);
        if (source) sources.set(source[1], source[2]);
        const attach = /^attachShader\((#\d+),(#\d+)\)$/.exec(line);
        if (attach) { pending.push(attach[2]); if (pending.length === 2) { programs.set(attach[1], sources.get(pending[1])); pending = []; } }
    }
    return programs;
}

test("ao settings: resolve, validate, fields, sizes", () => {
    assert.equal(ResolveAo(undefined), null);
    assert.equal(ResolveAo(false), null);
    assert.equal(ResolveAo(null), null);
    assert.deepEqual(ResolveAo(true), { ...AO_DEFAULTS });
    assert.deepEqual(ResolveAo({ radius: 0.5, quality: "high" }), { ...AO_DEFAULTS, radius: 0.5, quality: "high" });
    assert.throws(() => ResolveAo({ quality: "ultra" }), /ao\.quality/);
    assert.throws(() => ResolveAo("on"), TypeError);
    const bad = ValidateAo({ enabled: 1, intensity: -1, radius: 0, falloff: 1.5, quality: 3, glow: 1 }, "x");
    assert.deepEqual(bad.errors.map(issue => issue.path), ["x.enabled", "x.intensity", "x.radius", "x.falloff", "x.quality"]);
    assert.deepEqual(bad.warnings, [{ path: "x.glow", message: "unknown key (kept, ignored)" }]);
    assert.deepEqual(AO_FIELDS.map(field => field.key), Object.keys(AO_DEFAULTS));
    for (const field of AO_FIELDS) assert.equal(field.default, AO_DEFAULTS[field.key], field.key);
    assert.deepEqual(AO_QUALITIES, ["low", "medium", "high"]);
    assert.deepEqual(AO_QUALITY.medium, { slices: 3, steps: 6 });
    assert.deepEqual(AoSize(1280, 720), [640, 360]);
    assert.deepEqual(AoSize(1281, 1), [641, 1]);
    // settings.render.ao: the same rules, with its path.
    assert.deepEqual(SceneRenderSettings.Validate({ ao: { radius: 0.5, quality: "low" } }), { valid: true, errors: [], warnings: [] });
    assert.deepEqual(SceneRenderSettings.Validate({ ao: { radius: -1 } }).errors.map(issue => issue.path), ["settings.render.ao.radius"]);
    assert.deepEqual(SceneRenderSettings.Validate({ ao: "yes" }).errors.map(issue => issue.path), ["settings.render.ao"]);
});

test("renderer option: ao is validated before any GL work and writable", () => {
    const gl = LoggingGL();
    const canvas = { width: 64, height: 64, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    assert.throws(() => new WebGL3DRenderer(canvas, { assets: null, ao: { radius: 0 } }), TypeError);
    assert.equal(gl.log.length, 0);
    const renderer = new WebGL3DRenderer(canvas, { assets: null });
    assert.equal(renderer.ao, null);
    renderer.ao = true;
    assert.deepEqual(renderer.ao, { ...AO_DEFAULTS });
    renderer.ao.radius = 2; // read every frame
    assert.equal(renderer.ao.radius, 2);
    renderer.ao = { intensity: 1.5 };
    assert.equal(renderer.ao.intensity, 1.5);
    renderer.ao = false;
    assert.equal(renderer.ao, null);
    assert.throws(() => { renderer.ao = { falloff: 0 }; }, TypeError);
});

test("no ao, ao off or intensity 0: the same GL calls (LDR, HDR, HDR + bloom + FXAA, profiling)", () => {
    for (const variant of [{}, { hdr: true, outputTransform: "aces-fit-srgb" }, { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }]) {
        const make = extra => setup({ gl: LoggingGL({ extensions: FLOAT }), options: { ...variant, ...extra }, profile: true, transparent: true, shader: true, instanced: true });
        const plain = make({});
        const expected = plain.render();
        for (const extra of [{ ao: false }, { ao: null }, { ao: { enabled: false } }, { ao: { intensity: 0 } }]) {
            const other = make(extra);
            assert.deepEqual(other.render(), expected, `${JSON.stringify(variant)} ${JSON.stringify(extra)}`);
            assert.equal(other.renderer.renderTargets.has("ao"), false);
        }
        assert.equal(plain.renderer.stats.ao, undefined);
        assert.equal(plain.renderer.aoTarget, null);
        assert.ok(!expected.some(line => line.includes("GF_GTAO")));
    }
});

test("ao: normal pre-pass, GTAO and denoise at half resolution before the colour pass; opaque lit programs read it", () => {
    const { gl, renderer, render } = setup({ options: { ao: { radius: 0.8, falloff: 0.5, intensity: 1.2 } }, profile: true, transparent: true, shader: true, instanced: true });
    render(2);
    const frame = render(1);
    const target = renderer.aoTarget;
    assert.deepEqual([target.width, target.height], [320, 180]);
    assert.ok(renderer.renderTargets.has("ao"));
    assert.equal(renderer.renderTargets.get("ao").depthFormat, "DEPTH_COMPONENT32F");
    const all = draws(frame);
    const at = framebuffer => all.map(([, bound], index) => bound === `#${framebuffer.id}` ? index : -1).filter(index => index >= 0);
    const prepass = at(target.prepass), raw = at(target.raw), result = at(target.result);
    // Ground + 5 cubes + the ShaderMaterial cube + the grass (instanced, alpha test): not the transparent cube.
    assert.equal(prepass.length, 8, "the opaque meshes");
    assert.deepEqual([raw.length, result.length], [1, 1]);
    assert.ok(prepass.at(-1) < raw[0] && raw[0] < result[0], "pre-pass, GTAO, denoise");
    // Then the main pass (offscreen for FXAA, the default) and FXAA to the canvas.
    const firstMain = result[0] + 1;
    assert.equal(all.length - firstMain, 1 + 5 + 1 + 1 + 1 + 1, "ground, cubes, ShaderMaterial, grass, transparent cube, FXAA");
    assert.ok(frame.includes(`viewport(0,0,320,180)`) && frame.includes(`viewport(0,0,640,360)`));
    // GTAO uniforms: radius, falloff over its last 0.4, largest radius 90 texels; denoise: tolerance, intensity, far.
    assert.ok(frame.some(line => /^uniform4f\(#u:uAo,0.8,-2.5,2,90\)$/.test(line)), frame.find(line => line.startsWith("uniform4f(#u:uAo")));
    assert.ok(frame.some(line => /^uniform3f\(#u:uDenoise,0.08\d*,1.2,(99\.99\d*|100)\)$/.test(line)), frame.find(line => line.startsWith("uniform3f(#u:uDenoise")));
    // The lit programs of the opaque meshes are GF_GTAO variants (built-in, ggx and the ShaderMaterial); the
    // transparent cube's program is not.
    const fragments = fragmentsBy(gl);
    const mainPrograms = new Set(all.slice(firstMain).map(([program]) => program));
    const gtaoPrograms = [...mainPrograms].filter(program => fragments.get(program)?.includes("ao *= gfGtao();"));
    assert.ok(gtaoPrograms.length >= 3, `GF_GTAO programs: ${gtaoPrograms.length}`);
    assert.ok([...mainPrograms].some(program => fragments.get(program)?.includes("gfLightingPbr") && fragments.get(program)?.includes("ao *= gfGtao();")), "the ggx variant too");
    assert.ok([...mainPrograms].some(program => /gfLighting\(/.test(fragments.get(program) ?? "") && !fragments.get(program).includes("gfGtao")), "the transparent cube draws without it");
    assert.ok(frame.some(line => line === "uniform1i(#u:uGtaoMap,17)"));
    assert.equal(renderer.stats.ao, 1);
    assert.equal(renderer.stats.passes.ao.drawCalls, 8 + 2, "the pre-pass draws and the two full-screen passes");
    // Off again: nothing drawn, the targets kept for the next time.
    renderer.ao.enabled = false;
    const off = render(1);
    assert.equal(renderer.stats.ao, 0);
    assert.ok(!draws(off).some(([, bound]) => bound === `#${target.prepass.id}`));
});

test("ao and a planar reflection: only the main view reads it", () => {
    const { gl, renderer, scene, render } = setup({ options: { ao: true } });
    scene.planarReflection = { height: 0 };
    render(2);
    const frame = render(1);
    const fragments = fragmentsBy(gl);
    const all = draws(frame);
    const reflection = renderer.reflectionTarget.framebuffer;
    const reflected = all.filter(([, bound]) => bound === `#${reflection.id}`).map(([program]) => program);
    assert.ok(reflected.length > 0);
    assert.ok(reflected.every(program => !fragments.get(program)?.includes("gfGtao")), "the reflection pass draws without AO");
});

test("GtaoLitFragment: ambient terms only, in gf_lights, gf_pbr (+ gf_ibl) and gf_surface; null elsewhere", () => {
    const standard = ResolveShaderIncludes(BuiltinShaders.standard.fragment);
    const lit = GtaoLitFragment(standard);
    assert.ok(lit.includes("uniform highp sampler2D uGtaoMap;"));
    assert.equal(lit.split("ao *= gfGtao();").length - 1, 1, "gfLighting only");
    // ao multiplies the ambient and hemisphere terms of gf_lights: the direct terms do not read it.
    const lighting = lit.slice(lit.indexOf("vec3 gfLighting("), lit.indexOf("// The strongest light direction"));
    assert.deepEqual(lighting.match(/[^\n]*\bao\b[^\n]*/g).map(line => line.trim()), [
        "vec3 gfLighting(vec3 worldPosition, vec4 shadowCoord, vec3 normal, vec3 viewDirection, vec3 albedo, float roughness, float metallic, float ao) {",
        "ao *= gfGtao();",
        "vec3 litColor = albedo * uAmbientColor * uAmbientIntensity * ao;",
        "litColor += albedo * hemisphere * uHemisphereIntensity * ao;",
    ]);
    const pbr = GtaoLitFragment(IblFragment(PbrFragment(standard)));
    assert.equal(pbr.split("ao *= gfGtao();").length - 1, 2, "gfLighting and gfLightingPbr");
    const surface = GtaoLitFragment(ResolveShaderIncludes(SURFACE_SHADER.glsl.fragment));
    assert.ok(surface?.includes("ao *= gfGtao();"));
    assert.equal(GtaoLitFragment(ResolveShaderIncludes(BuiltinShaders.unlit.fragment)), null);
    assert.equal(GtaoLitFragment(lit), null, "not twice");
    assert.ok(ShaderLibrary.gf_lights.includes("float ao) {"));
});

test("Dispose releases the AO targets", () => {
    const { gl, renderer, render } = setup({ options: { ao: true }, profile: true });
    render(1);
    const target = renderer.aoTarget;
    const start = gl.log.length;
    renderer.Dispose();
    const disposed = gl.log.slice(start);
    for (const framebuffer of [target.prepass, target.raw, target.result]) assert.ok(disposed.includes(`deleteFramebuffer(#${framebuffer.id})`));
    for (const texture of [target.normal, target.depth, target.rawColor, target.resultColor]) assert.ok(disposed.includes(`deleteTexture(#${texture.id})`));
    assert.equal(renderer.aoTarget, null);
    assert.equal(renderer.renderTargets.size, 0);
});
