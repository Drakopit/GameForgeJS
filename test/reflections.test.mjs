// AAA-02 (G12 reflection probes, G14 screen-space reflections): settings and schema, the CPU
// twins (box weight and projection, probe selection and blend, octahedral normals, roughness fade),
// the GLSL variants (GF_PROBES / GF_SSR / GF_SSR_GBUFFER), the passes (probe capture and prefilter,
// SSR pre-pass, trace, resolve and history), and the default path: without `ssr` and probes the GL
// calls are the ones master drew (hashes recorded on master 9c3d971 with fixtures/reflection-scene.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as E from "../src/3d/index.js";
import { SceneDocument } from "../src/core/index.js";
import {
    ResolveSsr, ValidateSsr, SsrSize, SsrRoughnessFade, SsrEncodeNormal, SsrDecodeNormal, SsrTraceFragment, SSR_RESOLVE_FRAGMENT, SSR_OPAQUE_FRAGMENT,
} from "../src/3d/Render3D/Post/Ssr.js";
import { BoxProjectDirection, ProbeBoxWeight, ProbeBlendWeights, SelectProbes } from "../src/3d/Render3D/Light/ReflectionProbe.js";
import { ReflectionFragment, SsrGbufferFragment, REFLECTION_GLSL } from "../src/3d/Render3D/Shader/ReflectionVariant.js";
import { PbrFragment, WetFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";
import { GPU_SCOPES, RENDER_PASSES } from "../src/3d/Render3D/Renderer/RenderProfiler.js";
import { LoggingGL, MODES, ReflectionScene } from "./fixtures/reflection-scene.mjs";

const hash = lines => createHash("sha256").update(lines.join("\n")).digest("hex");
const near = (actual, expected, epsilon = 1e-9, message = "") => assert.ok(Math.abs(actual - expected) <= epsilon, `${message} ${actual} != ${expected}`);

/** Two frames of ReflectionScene per mode, recorded on master 9c3d971 (before AAA-02). */
const MASTER = Object.freeze({
    ldr: { calls: 2110, hash: "9857113e26df8595350c68e1c9f9db5bbc25ed4308d22ba9196d19f70ef481d0" },
    hdrBloomFxaa: { calls: 2556, hash: "ec639e092ede0b423c8d9a5a9e3ec511f6dba2ec025c131afe7a4af3c11585cf" },
    msaa: { calls: 2024, hash: "b77e8505731e89a137ac111138559e63f1b42722ca1c1f8e501f46b78cac0bf8" },
    ao: { calls: 2612, hash: "117915213a001405e8eaa2c7445c07e4134eccf81268629e903fb4dcd6488dcc" },
    volumetric: { calls: 2371, hash: "eb35655e611052f5938754a12759f562a10c340d5bddbe37725bdf439c9ce75d" },
});

/** The fragment sources a log compiled (shaderSource of a stage without gl_Position). */
function fragments(log) {
    const out = [];
    for (const line of log) {
        const m = /^shaderSource\(#\d+,(.*)\)$/s.exec(line);
        if (m && !/\bgl_Position\b/.test(m[1])) out.push(m[1]);
    }
    return out;
}

test("off: no ssr, ssr false / null / { enabled: false } and no probes draw the GL calls of master (LDR, HDR + bloom + FXAA, MSAA, AO, volumetric)", () => {
    for (const [mode, options] of Object.entries(MODES)) {
        for (const ssr of [undefined, false, null, { enabled: false }]) {
            const { gl, render, renderer } = ReflectionScene(E, { options: ssr === undefined ? options : { ...options, ssr } });
            render(2);
            renderer.Dispose();
            assert.deepEqual({ calls: gl.log.length, hash: hash(gl.log) }, MASTER[mode], `${mode}, ssr ${JSON.stringify(ssr)}`);
            assert.equal(gl.log.some(line => /uSsr|uProbe|GF_SSR|GF_PROBES/.test(line)), false);
        }
    }
});

test("ssr settings: resolve, validate, fields; renderer option and setter; settings.render.ssr", () => {
    assert.equal(ResolveSsr(undefined), null);
    assert.equal(ResolveSsr(false), null);
    assert.deepEqual(ResolveSsr(true), { ...E.SSR_DEFAULTS });
    assert.deepEqual(ResolveSsr({ steps: 64, maxRoughness: 0.4 }), { ...E.SSR_DEFAULTS, steps: 64, maxRoughness: 0.4 });
    assert.throws(() => ResolveSsr({ steps: 7 }), /steps/);
    assert.deepEqual(ValidateSsr({ maxRoughness: 0, thickness: -1, refine: 9, edgeFade: 0.6, intensity: 2, bogus: 1 }, "ssr").errors.map(issue => issue.path),
        ["ssr.intensity", "ssr.maxRoughness", "ssr.thickness", "ssr.edgeFade", "ssr.refine"]);
    assert.deepEqual(ValidateSsr({ bogus: 1 }, "ssr").warnings.map(issue => issue.path), ["ssr.bogus"]);
    assert.deepEqual(E.SSR_FIELDS.map(field => field.key), Object.keys(E.SSR_DEFAULTS));
    for (const field of E.SSR_FIELDS) assert.equal(field.default, E.SSR_DEFAULTS[field.key], field.key);
    assert.deepEqual(SsrSize(1281, 721), [641, 361]);
    // Renderer: validated before any GL work, writable.
    assert.throws(() => new E.WebGL3DRenderer({ width: 1, height: 1, getContext: () => { throw new Error("GL touched"); } }, { assets: null, ssr: { steps: 1 } }), /Invalid ssr/);
    const { renderer } = ReflectionScene(E, { options: { ssr: true } });
    assert.deepEqual(renderer.ssr, { ...E.SSR_DEFAULTS });
    renderer.ssr = { thickness: 1 };
    assert.equal(renderer.ssr.thickness, 1);
    renderer.ssr = null;
    assert.equal(renderer.ssr, null);
    // settings.render.ssr: in the schema (with SSR_FIELDS), validated, applied in place.
    const field = E.SceneRenderSettings.Fields().find(item => item.key === "ssr");
    assert.equal(field.fields, E.SSR_FIELDS);
    assert.deepEqual(E.SceneRenderSettings.Validate({ ssr: { steps: 3 } }).errors.map(issue => issue.path), ["settings.render.ssr.steps"]);
    const { settings } = E.SceneRenderSettings.Parse({ ssr: { maxDistance: 25 } });
    const applied = E.SceneRenderSettings.Apply(renderer, settings);
    assert.equal(applied.recreated, false);
    assert.equal(renderer.ssr.maxDistance, 25);
    assert.deepEqual(applied.status.ssr, { requested: { maxDistance: 25 }, active: true });
    // A change of hdr recreates the renderer: ssr and the probe budget carry over.
    renderer.probeBudget = 2;
    const recreated = E.SceneRenderSettings.Apply(renderer, { hdr: true });
    assert.equal(recreated.recreated, true);
    assert.equal(recreated.renderer.ssr.maxDistance, 25);
    assert.equal(recreated.renderer.probeBudget, 2);
    recreated.renderer.Dispose();
});

test("CPU twins: box weight and projection, probe selection and blend, octahedral normals, roughness fade", () => {
    const min = [-5, 0, -4], max = [5, 4, 4];
    assert.equal(ProbeBoxWeight(min, max, 1, [0, 2, 0]), 1);
    near(ProbeBoxWeight(min, max, 1, [4.5, 2, 0]), 0.5);
    assert.equal(ProbeBoxWeight(min, max, 1, [5.5, 2, 0]), 0);
    assert.equal(ProbeBoxWeight(min, max, 0, [4.99, 2, 0]), 1, "blend 0: a hard edge");
    // A floor point reflecting towards the far wall: the projected direction points at where the
    // ray meets the wall, seen from the capture point (not the ray's own direction).
    const R = [0.6, 0.48, -0.64];
    const origin = [1, 0, 1], capture = [0, 1.5, 0];
    const direction = BoxProjectDirection(origin, R, min, max, capture);
    const t = Math.min((4 - 0) / R[1], (-4 - 1) / R[2], (5 - 1) / R[0]);
    direction.forEach((value, i) => near(value, origin[i] + R[i] * t - capture[i], 1e-9));
    assert.deepEqual(BoxProjectDirection([9, 0, 0], R, min, max, capture), R, "outside the box: the ray itself");
    // Selection: the 2 heaviest at the sphere's centre, the smaller box first; touching-only ones after.
    const room = new E.ReflectionProbe({ position: [0, 1, 0], size: [6, 3, 6], blendDistance: 0.5 });
    const street = new E.ReflectionProbe({ position: [0, 1, 0], size: [40, 10, 40], blendDistance: 2 });
    const far = new E.ReflectionProbe({ position: [30, 1, 0], size: [4, 4, 4] });
    assert.deepEqual(SelectProbes([street, far, room], [0.5, 1, 0, 1]), [room, street]);
    assert.deepEqual(SelectProbes([street, far, room], [29, 1, 0, 1]), [far]);
    assert.deepEqual(SelectProbes([street, far], [20.5, 1, 0, 1]), [street], "touching only");
    assert.deepEqual(SelectProbes([far], [0, 1, 0, 1]), []);
    assert.deepEqual(SelectProbes([room, street], [0, 1, 0, 1], probe => probe !== room), [street], "only usable (captured) probes");
    room.enabled = false;
    assert.deepEqual(SelectProbes([room, street], [0, 1, 0, 1]), [street]);
    const [a, b, environment] = ProbeBlendWeights(0.75, 1);
    near(a + b + environment, 1, 1e-12); near(b, 0.25, 1e-12); near(environment, 0, 1e-12);
    // Octahedral normals round-trip (all octants).
    for (const n of [[0, 1, 0], [0, 0, -1], [0.6, -0.48, -0.64], [-0.36, 0.48, 0.8], [-1, 0, 0]]) {
        const back = SsrDecodeNormal(SsrEncodeNormal(n));
        n.forEach((value, i) => near(back[i], value, 1e-9));
    }
    const settings = { fadeStart: 0.3, maxRoughness: 0.6 };
    assert.equal(SsrRoughnessFade(0.1, settings), 1);
    near(SsrRoughnessFade(0.45, settings), 0.5, 1e-12);
    assert.equal(SsrRoughnessFade(0.6, settings), 0);
});

test("ReflectionProbe: options, schema, scene membership, document → manifest → scene", () => {
    assert.throws(() => new E.ReflectionProbe({ resolution: 100 }), /power of two/);
    assert.throws(() => new E.ReflectionProbe({ mode: "always" }), /mode/);
    const probe = new E.ReflectionProbe({ position: [1, 2, 3], size: [4, 2, 6], center: [0, 1, 0] });
    assert.deepEqual(probe.Bounds(), { min: [-1, 2, 0], max: [3, 4, 6] });
    assert.equal(probe.Levels(), 6);
    assert.equal(new E.ReflectionProbe({ resolution: 16 }).Levels(), 3);
    assert.ok(probe.FarPlane() >= 100);
    probe.Invalidate();
    assert.equal(probe.version, 1);
    assert.equal(E.NODE_COMPONENT_SCHEMAS.ReflectionProbe, E.ReflectionProbe.schema);
    assert.deepEqual(E.REFLECTION_PROBE_FIELDS.map(field => field.key), ["enabled", "size", "center", "blendDistance", "resolution", "mode", "boxProjection", "intensity", "irradiance", "near", "far"]);
    assert.deepEqual(E.ReflectionProbe.Resolve({ resolution: 100, blendDistance: -1 }).resolution, 128);
    const scene = new E.Scene3D();
    assert.equal(scene.Add(probe), probe);
    assert.deepEqual([scene.reflectionProbes, scene.objects, scene.lights], [[probe], [], []]);
    scene.Remove(probe);
    assert.deepEqual(scene.reflectionProbes, []);
    // A scene document node with a ReflectionProbe component (any node type) becomes a probe at its world position.
    const document = new SceneDocument({
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "s", name: "s", settings: {},
        nodes: [
            { id: "room", type: "Node3D", transform: { position: [10, 0, 0] } },
            { id: "probe", type: "Node3D", parent: "room", transform: { position: [0, 1.5, 0] }, components: { ReflectionProbe: { size: [8, 3, 6], mode: "onChange", resolution: 64 } } },
        ],
    });
    const manifest = document.ToManifest3D();
    assert.deepEqual(manifest.reflectionProbes, [{ id: "probe", name: "probe", size: [8, 3, 6], mode: "onChange", resolution: 64, position: [10, 1.5, 0] }]);
    const built = E.SceneManifest3D.Create(manifest);
    assert.equal(built.reflectionProbes.length, 1);
    const [made] = built.scene.reflectionProbes;
    assert.deepEqual([made.position, made.size, made.mode, made.resolution, made.blendDistance, made.name], [[10, 1.5, 0], [8, 3, 6], "onChange", 64, 1, "probe"]);
    assert.equal(new SceneDocument({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "s", name: "s", settings: {}, nodes: [] }).ToManifest3D().reflectionProbes, undefined);
});

test("GLSL variants: GF_PROBES / GF_SSR rewrite gf_ibl's lookups (and the puddle's); GF_SSR_GBUFFER cuts the lighting", () => {
    const standard = E.ResolveShaderIncludes(E.BuiltinShaders.standard.fragment);
    const ibl = IblFragment(PbrFragment(standard));
    const reflection = ReflectionFragment(ibl);
    assert.ok(reflection.includes("vec3 prefiltered = gfReflectionRadiance(R, r);"));
    assert.ok(reflection.includes("* gfReflectionIrradiance(N);"));
    assert.ok(reflection.indexOf(REFLECTION_GLSL) < reflection.indexOf("vec3 gfIblLighting("));
    assert.equal(ReflectionFragment(reflection), null, "not twice");
    assert.equal(ReflectionFragment(PbrFragment(standard)), null, "GF_IBL programs only");
    const wet = ReflectionFragment(WetFragment(ibl));
    assert.ok(wet.includes("reflected -= gfReflectionRadiance(reflect(-V, N), 0.0) * uIblParams.x * ao;"));
    assert.equal(wet.includes("reflected -= textureLod(uIblSpecular"), false);
    const gbuffer = SsrGbufferFragment(WetFragment(PbrFragment(standard)));
    const cut = gbuffer.indexOf("outColor = vec4(gfSsrEncodeNormal(normalize(normal)), clamp(roughness, 0.0, 1.0), 1.0);");
    assert.ok(cut > gbuffer.indexOf("gfPuddle = gfWetSurface(") && cut < gbuffer.indexOf("vec3 litColor = gfLightingPbr("), "after the wet surface, before the lighting");
    assert.ok(SsrGbufferFragment(standard).includes("gfSsrEncodeNormal(normalize(normal)), 1.0, 1.0)"), "legacy: roughness 1 (no rays)");
    assert.equal(SsrGbufferFragment(gbuffer), null);
    for (const source of [SsrTraceFragment(16, 2), SSR_RESOLVE_FRAGMENT, SSR_OPAQUE_FRAGMENT]) assert.ok(/^#version 300 es/.test(source));
    assert.ok(SsrTraceFragment(16, 2).includes("#define GF_SSR_STEPS 16\n#define GF_SSR_REFINE 2"));
    // New lit uniforms keep their own prefixes (gf_lights' uniform interface is unchanged).
    for (const name of REFLECTION_GLSL.match(/uniform \w+ (\w+)/g).map(line => line.split(" ")[2])) assert.match(name, /^u(Probe|Ssr)/);
    assert.equal(E.ShaderLibrary.gf_lights.includes("uProbe") || E.ShaderLibrary.gf_lights.includes("uSsr"), false);
});

test("ssr: no trace on the first frame (no previous colour); then pre-pass, trace and resolve at half resolution before the colour pass, read by opaque GF_IBL programs", () => {
    const { gl, renderer, render } = ReflectionScene(E, { options: { ssr: true, hdr: true } });
    renderer.EnableProfiling({ ledger: true });
    const first = render(1);
    assert.equal(renderer.stats.ssr, 0);
    assert.equal(fragments(first).some(source => source.includes("#define GF_SSR\n")), false);
    assert.ok(first.some(line => /^texStorage2D\(TEXTURE_2D,9,RGBA16F,320,180\)$/.test(line)), "the half-resolution history with its mips");
    assert.ok(first.some(line => /^blitFramebuffer\(0,0,640,360,0,0,320,180,COLOR_BUFFER_BIT,LINEAR\)$/.test(line)));
    const second = render(1);
    assert.equal(renderer.stats.ssr, 1);
    const sources = fragments(gl.log);
    assert.ok(sources.some(source => source.includes("#define GF_SSR_GBUFFER\n") && source.includes("gfSsrEncodeNormal(normalize(normal)), clamp(roughness")));
    assert.ok(sources.some(source => source.includes("#define GF_SSR\n") && source.includes("vec3 prefiltered = gfReflectionRadiance(R, r);")));
    assert.ok(sources.some(source => source.includes("GF_SSR_STEPS 32")));
    // Half-resolution viewport before the colour pass; the map at unit 20; the resolve's texel.
    const traced = second.indexOf("uniform4fv(#u:uSsrRay,[Float32Array:4])");
    assert.ok(traced > 0 && second.lastIndexOf("viewport(0,0,320,180)", traced) > 0);
    assert.ok(second.includes("uniform1i(#u:uSsrMap,20)"));
    assert.ok(second.includes("uniform2fv(#u:uSsrTexel,[Float32Array:2])") || second.some(line => line.startsWith("uniform2f(#u:uSsrTexel")));
    assert.ok(second.indexOf("uniform1i(#u:uSsrMap,20)") > traced);
    assert.deepEqual([...renderer.renderTargets.keys()].filter(name => /^ssr/.test(name)).sort(), ["ssr", "ssrHistory"]);
    assert.ok(RENDER_PASSES.includes("ssr") && GPU_SCOPES.includes("ssr") && RENDER_PASSES.includes("probes"));
    assert.ok(renderer.stats.passes.ssr.drawCalls >= 2, "trace and resolve (and the pre-pass meshes)");
    // Off again: nothing of it in the frame, the history is dropped.
    renderer.ssr = false;
    const off = render(1);
    assert.equal(off.some(line => /uSsr|GF_SSR/.test(line)), false);
    assert.equal(renderer.ssrHistory.valid, false);
    renderer.Dispose();
    assert.equal(renderer.ssrTarget, null);
});

test("ssr needs environment lighting: without an EnvironmentLight it draws nothing", () => {
    const { gl, renderer, render } = ReflectionScene(E, { options: { ssr: true }, environment: false });
    render(3);
    assert.equal(renderer.stats.ssr, 0);
    assert.equal(gl.log.some(line => /uSsr|GF_SSR/.test(line)), false);
    renderer.Dispose();
});

test("probes: captured once (6 faces, prefilter with the IBL program, SH9), applied by GF_PROBES with units 18 / 19; Invalidate, onChange, realtime budget, Bake", () => {
    const { gl, renderer, render, probe, scene, camera } = ReflectionScene(E, { probe: true, probeOptions: { irradiance: true } });
    const first = render(1);
    assert.deepEqual(renderer.stats.probes, { probes: 1, ready: 1, faces: 6, captures: 1, ms: renderer.stats.probes.ms });
    assert.ok(first.includes("texStorage2D(TEXTURE_CUBE_MAP,5,RGBA16F,16,16)") && first.includes("texStorage2D(TEXTURE_CUBE_MAP,3,RGBA16F,16,16)"), "capture (full chain) and prefiltered (3 levels) cubes");
    for (const face of ["POSITIVE_X", "NEGATIVE_X", "POSITIVE_Y", "NEGATIVE_Y", "POSITIVE_Z", "NEGATIVE_Z"])
        assert.ok(first.some(line => line.startsWith(`framebufferTexture2D(FRAMEBUFFER,COLOR_ATTACHMENT0,TEXTURE_CUBE_MAP_${face},`)), face);
    assert.equal(probe.bake.state, "ready");
    assert.equal(probe.bake.irradiance.length, 27);
    assert.ok(first.filter(line => line.startsWith("readPixels(0,0,16,16,RGBA,FLOAT")).length >= 6, "SH9 read-back");
    assert.ok(first.includes("uniform1i(#u:uProbeCube0,18)") && first.includes("uniform1i(#u:uProbeCube1,19)"));
    assert.ok(fragments(gl.log).some(source => source.includes("#define GF_PROBES\n") && source.includes("gfReflectionIrradiance(N)")));
    // The capture happens after the shadow pass and leaves the main view's queue as it was.
    const colour = first.lastIndexOf("uniform1i(#u:uProbeCube0,18)");
    assert.ok(colour > first.findIndex(line => line.includes("TEXTURE_CUBE_MAP_NEGATIVE_Z")));
    // "once": not again; Invalidate: all 6 faces again.
    render(1);
    assert.equal(renderer.stats.probes.faces, 0);
    probe.Invalidate();
    render(1);
    assert.deepEqual([renderer.stats.probes.faces, renderer.stats.probes.captures, probe.bake.captures], [6, 1, 2]);
    // "once" ignores moves; "onChange" captures when the probe moves or its box changes.
    probe.position[0] += 1;
    render(1);
    assert.equal(renderer.stats.probes.faces, 0);
    probe.mode = "onChange";
    render(1);
    assert.equal(renderer.stats.probes.faces, 6);
    render(1);
    assert.equal(renderer.stats.probes.faces, 0);
    probe.size[1] = 9;
    render(1);
    assert.equal(renderer.stats.probes.faces, 6);
    // "realtime": within the budget (12 steps: 6 faces drawn, 6 prefiltered into a second cube that
    // replaces the drawn one when complete).
    probe.mode = "realtime";
    renderer.probeBudget = 4;
    const drawn = () => gl.log.filter(line => line.startsWith("uniform1i(#u:uProbeCube0,18)")).length;
    const faces = [];
    for (let i = 0; i < 6; i++) { render(1); faces.push([renderer.stats.probes.faces, renderer.stats.probes.captures]); }
    assert.deepEqual(faces, [[4, 0], [2, 0], [0, 1], [4, 0], [2, 0], [0, 1]]);
    assert.ok(gl.log.some(line => line === "texStorage2D(TEXTURE_CUBE_MAP,3,RGBA16F,16,16)"));
    assert.ok(drawn() > 0);
    renderer.probeBudget = 0;
    render(1);
    assert.equal(renderer.stats.probes.faces, 0);
    // Bake: every probe again, now (one frame drawn).
    probe.mode = "once";
    const bakes = renderer.BakeReflectionProbes(scene, camera);
    assert.equal(bakes[0], probe.bake);
    assert.equal(renderer.stats.probes.faces, 6);
    assert.ok([...renderer.renderTargets.keys()].some(name => /^reflectionProbe\d+$/.test(name)));
    renderer.Dispose();
});

test("probes without environment lighting or the float extension: no capture", () => {
    const plain = ReflectionScene(E, { probe: true, environment: false });
    plain.render(2);
    assert.equal(plain.gl.log.some(line => /TEXTURE_CUBE_MAP|uProbe/.test(line)), false);
    assert.equal(plain.probe.bake, null);
    plain.renderer.Dispose();
    const noFloat = ReflectionScene(E, { probe: true, gl: LoggingGL({ extensions: [] }) });
    noFloat.render(2);
    assert.equal(noFloat.gl.log.some(line => /uProbe/.test(line)), false);
    noFloat.renderer.Dispose();
});

test("worst-case lit program (ggx, IBL, wet, CSM, GTAO, SSR, probes) stays within WebGL2's 16 fragment samplers", () => {
    const { gl, renderer, render, scene } = ReflectionScene(E, { probe: true, options: { ssr: true, ao: true, hdr: true } });
    scene.lights.find(light => light.type === "directional").shadowCascades = 3;
    render(3);
    const full = fragments(gl.log).filter(source => ["GF_SSR", "GF_PROBES", "GF_GTAO", "GF_WET", "GF_IBL", "GF_SHADOW_CSM"].every(name => source.includes(`#define ${name}\n`)));
    assert.ok(full.length >= 1, "the variant was compiled");
    for (const source of full) {
        const samplers = new Set([...source.matchAll(/uniform\s+(?:\w+\s+)?(?:sampler\w+)\s+(\w+)/g)].map(match => match[1]));
        assert.ok(samplers.size <= 16, `${samplers.size} samplers: ${[...samplers].join(", ")}`);
    }
    // Terrain splats, foliage and water never take them.
    renderer.Dispose();
});
