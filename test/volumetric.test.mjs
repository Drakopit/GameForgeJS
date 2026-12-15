// G15 volumetric fog (`volumetric` on WebGL3DRenderer, `scene.volumetric`, `settings.render.volumetric`,
// `.gfenv` `atmosphere.volumetric`): settings, the passes between the opaque and transparent meshes
// (depth copy, half-resolution march, two blur passes, full-resolution composite), the shadow and
// light uniforms, the CPU twin of the medium (= gf_fog's exp + height fog), and the default path
// (no option, or off) left call-for-call unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, Mesh, PrimitiveMesh, StandardMaterial, InstancedMesh, DirectionalLight, AmbientLight,
    PointLight, SpotLight, Transform3D, SceneRenderSettings, VOLUMETRIC_DEFAULTS, VOLUMETRIC_FIELDS, Environment, EnvironmentProfile,
} from "../src/3d/index.js";
import {
    HenyeyGreenstein4Pi, ResolveVolumetric, ValidateVolumetric, VolumetricMarchFragment, VolumetricSize, VolumetricTransmittance,
    VOLUMETRIC_BLUR_FRAGMENT, VOLUMETRIC_COMPOSITE_FRAGMENT,
} from "../src/3d/Render3D/Post/Volumetric.js";
import { GPU_SCOPES, RENDER_PASSES } from "../src/3d/Render3D/Renderer/RenderProfiler.js";

/** A WebGL2 stand-in that logs every call (as test/gtao.test.mjs). */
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

function setup({ gl = LoggingGL(), options = {}, profile = false, transparent = true, cascades = 0, lights = 0, scene: sceneOptions = {} } = {}) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, ...options });
    if (profile) renderer.EnableProfiling({ ledger: true });
    const scene = new Scene3D(sceneOptions);
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], color: [1, 0.5, 0.25], intensity: 2, castShadow: true, ...(cascades ? { shadowCascades: cascades } : {}) }));
    scene.Add(new AmbientLight({ intensity: 0.4 }));
    for (let i = 0; i < lights; i++) scene.Add(new PointLight({ position: [i * 3, 2, 0], color: [1, 1, 1], intensity: 1 + i, range: 6 }));
    if (lights) scene.Add(new SpotLight({ position: [0, 4, 2], direction: [0, -1, 0], intensity: 3, range: 8 }));
    const cube = PrimitiveMesh.Cube(1);
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(20, 20), material: new StandardMaterial({ albedoColor: [0.5, 0.5, 0.5, 1] }) }));
    for (let x = -4; x <= 4; x += 2) scene.Add(new Mesh({ geometry: cube, material: new StandardMaterial({ brdf: x > 0 ? "ggx" : "legacy" }), transform: new Transform3D({ position: [x, 0.5, 0] }) }));
    if (transparent) scene.Add(new Mesh({ geometry: cube, material: new StandardMaterial({ transparent: true, albedoColor: [1, 1, 1, 0.5] }), transform: new Transform3D({ position: [0, 0.5, 2] }) }));
    const grass = new InstancedMesh({ geometry: PrimitiveMesh.Plane(0.5, 0.5), material: new StandardMaterial({ alphaTest: 0.5, wind: true }) });
    for (let i = 0; i < 4; i++) grass.SetTransformAt(grass.Add(new Float32Array(16)), { position: [i - 2, 0.25, 3] });
    scene.Add(grass);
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
        if (/^draw(Arrays|Elements)/.test(line)) out.push([program, bound, line]);
    }
    return out;
}
/** Program id -> its fragment source. */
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
const uniform = (frame, name) => frame.filter(line => line.includes(`#u:${name},`) || line.includes(`#u:${name})`));

test("volumetric settings: resolve, validate, fields, sizes", () => {
    assert.equal(ResolveVolumetric(undefined), null);
    assert.equal(ResolveVolumetric(false), null);
    assert.equal(ResolveVolumetric(null), null);
    assert.deepEqual(ResolveVolumetric(true), { ...VOLUMETRIC_DEFAULTS });
    const color = [0.2, 0.3, 0.4];
    const resolved = ResolveVolumetric({ density: 0.05, color, steps: 48 });
    assert.deepEqual(resolved, { ...VOLUMETRIC_DEFAULTS, density: 0.05, color: [0.2, 0.3, 0.4], steps: 48 });
    assert.notEqual(resolved.color, color, "the colour is copied");
    assert.throws(() => ResolveVolumetric({ steps: 2 }), /volumetric\.steps/);
    assert.throws(() => ResolveVolumetric("on"), TypeError);
    const bad = ValidateVolumetric({ enabled: 1, density: -1, heightDensity: NaN, height: "0", heightFalloff: 0, anisotropy: 1, lightScattering: -2,
        color: [1, 2], noise: 2, noiseScale: 0, noiseSpeed: -1, steps: 4.5, maxDistance: 0, localLights: "yes", glow: 1 }, "x");
    assert.deepEqual(bad.errors.map(issue => issue.path).sort(), ["x.anisotropy", "x.color", "x.density", "x.enabled", "x.height", "x.heightDensity", "x.heightFalloff",
        "x.lightScattering", "x.localLights", "x.maxDistance", "x.noise", "x.noiseScale", "x.noiseSpeed", "x.steps"]);
    assert.deepEqual(bad.warnings, [{ path: "x.glow", message: "unknown key (kept, ignored)" }]);
    assert.deepEqual(ValidateVolumetric({ color: null, anisotropy: -0.95, steps: 128, noise: 1 }, "x"), { errors: [], warnings: [] });
    assert.deepEqual(VOLUMETRIC_FIELDS.map(field => field.key), Object.keys(VOLUMETRIC_DEFAULTS));
    for (const field of VOLUMETRIC_FIELDS) {
        assert.deepEqual(field.default, VOLUMETRIC_DEFAULTS[field.key], field.key);
        assert.ok(Object.isFrozen(field) && field.description.length > 8, field.key);
    }
    assert.deepEqual(VolumetricSize(1280, 720), [640, 360]);
    assert.deepEqual(VolumetricSize(1281, 1), [641, 1]);
    // settings.render.volumetric: the same rules, with its path; Apply writes the renderer in place.
    assert.deepEqual(SceneRenderSettings.Validate({ volumetric: { density: 0.01, steps: 16 } }), { valid: true, errors: [], warnings: [] });
    assert.deepEqual(SceneRenderSettings.Validate({ volumetric: { maxDistance: -1 } }).errors.map(issue => issue.path), ["settings.render.volumetric.maxDistance"]);
    assert.deepEqual(SceneRenderSettings.Validate({ volumetric: 3 }).errors.map(issue => issue.path), ["settings.render.volumetric"]);
    const { renderer } = setup();
    const { status } = SceneRenderSettings.Apply(renderer, SceneRenderSettings.Parse({ volumetric: { density: 0.04 } }).settings);
    assert.equal(renderer.volumetric.density, 0.04);
    assert.deepEqual(status.volumetric, { requested: { density: 0.04 }, active: true });
    assert.equal(SceneRenderSettings.Apply(renderer, { volumetric: false }).status.volumetric.active, false);
    assert.equal(renderer.volumetric, null);
});

test("renderer option: volumetric is validated before any GL work and writable", () => {
    const gl = LoggingGL();
    const canvas = { width: 64, height: 64, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    assert.throws(() => new WebGL3DRenderer(canvas, { assets: null, volumetric: { anisotropy: 2 } }), TypeError);
    assert.equal(gl.log.length, 0);
    const renderer = new WebGL3DRenderer(canvas, { assets: null });
    assert.equal(renderer.volumetric, null);
    renderer.volumetric = true;
    assert.deepEqual(renderer.volumetric, { ...VOLUMETRIC_DEFAULTS });
    renderer.volumetric.density = 0.1; // read every frame
    assert.equal(renderer.volumetric.density, 0.1);
    renderer.volumetric = false;
    assert.equal(renderer.volumetric, null);
    assert.throws(() => { renderer.volumetric = { noise: -1 }; }, TypeError);
});

test("no volumetric, or off: the same GL calls (LDR, HDR + bloom + FXAA, MSAA, AO, profiling)", () => {
    const variants = [{}, { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" }, { aa: "msaa" }, { ao: true }];
    for (const variant of variants) {
        const make = (extra, scene) => {
            const built = setup({ gl: LoggingGL({ extensions: FLOAT }), options: { ...variant, ...extra }, profile: true, scene });
            return built;
        };
        const plain = make({});
        const expected = plain.render();
        const offs = [[{ volumetric: false }], [{ volumetric: null }], [{ volumetric: { enabled: false } }], [{ volumetric: { density: 0, heightDensity: 0 } }],
            [{ volumetric: { enabled: false } }, { volumetric: true }], [{}, { volumetric: null }], [{}, { volumetric: { enabled: false } }], [{}, { volumetric: { density: 0 } }]];
        for (const [extra, scene] of offs) {
            const other = make(extra, scene);
            assert.deepEqual(other.render(), expected, `${JSON.stringify(variant)} ${JSON.stringify(extra)} ${JSON.stringify(scene)}`);
            assert.equal(other.renderer.renderTargets.has("volumetric"), false);
            assert.equal(other.renderer.volumetricTarget, null);
        }
        assert.equal(plain.renderer.stats.volumetric, undefined);
        assert.ok(!expected.some(line => line.includes("GF_VOL")));
        assert.deepEqual(plain.renderer.stats.passes.volumetric, { drawCalls: 0, triangles: 0, vertices: 0 });
    }
    assert.ok(RENDER_PASSES.includes("volumetric") && GPU_SCOPES.includes("volumetric"));
});

test("volumetric: depth copy, march, two blurs at half resolution and the composite between the opaque and transparent meshes", () => {
    const { gl, renderer, render } = setup({ options: { volumetric: { density: 0.03, steps: 20, anisotropy: 0.5, lightScattering: 2, color: [0.1, 0.2, 0.3] } }, profile: true });
    render(2);
    const frame = render(1);
    const target = renderer.volumetricTarget;
    assert.deepEqual([target.width, target.height, target.format], [320, 180, "RGBA8"], "RGBA8 without a half-float colour buffer");
    assert.ok(renderer.renderTargets.has("volumetric") && renderer.renderTargets.has("sceneCopy"));
    const all = draws(frame);
    const at = framebuffer => all.map(([, bound], index) => bound === `#${framebuffer.id}` ? index : -1).filter(index => index >= 0);
    const [first, second] = target.framebuffers.map(at);
    assert.equal(first.length, 2, "march and vertical blur");
    assert.equal(second.length, 1, "horizontal blur");
    assert.ok(first[0] < second[0] && second[0] < first[1]);
    const composite = first[1] + 1;
    // The frame is drawn offscreen (FXAA's input): ground, 5 cubes, the grass and the sky (none here) before; the transparent cube after.
    const main = all[composite][1];
    assert.notEqual(main, "null");
    const before = all.slice(0, first[0]).filter(([, bound]) => bound === main);
    assert.equal(before.length, 1 + 5 + 1, "the opaque meshes");
    const after = all.slice(composite + 1).filter(([, bound]) => bound === main);
    assert.equal(after.length, 1, "the transparent cube");
    // One depth blit into the scene copy, right before the march.
    const blit = frame.findIndex(line => line.startsWith("blitFramebuffer("));
    assert.ok(frame[blit].endsWith(",DEPTH_BUFFER_BIT,NEAREST)"), frame[blit]);
    assert.equal(renderer.sceneCopies, 0, "not offered to the transparent meshes");
    // The march program: 20 steps, single shadow map, no noise, no local lights.
    const fragments = fragmentsBy(gl);
    const march = fragments.get(all[first[0]][0]);
    assert.match(march, /#define GF_VOL_STEPS 20\n/);
    assert.ok(!/#define GF_VOL_(CSM|NOISE|LIGHTS)/.test(march));
    assert.equal(fragments.get(all[composite][0]), VOLUMETRIC_COMPOSITE_FRAGMENT);
    assert.equal(fragments.get(all[second[0]][0]), VOLUMETRIC_BLUR_FRAGMENT);
    // Uniforms: medium, march, ambient (the colour), sun (colour × intensity × lightScattering), direction (unit), shadow on.
    assert.deepEqual(uniform(frame, "uMedium"), ["uniform4f(#u:uMedium,0.03,0,0,0.5)"]);
    assert.deepEqual(uniform(frame, "uMarch"), ["uniform4f(#u:uMarch,64,0.5,0,0.1)"]);
    assert.deepEqual(uniform(frame, "uVolAmbient"), ["uniform3f(#u:uVolAmbient,0.1,0.2,0.3)"]);
    assert.deepEqual(uniform(frame, "uVolSun"), ["uniform3f(#u:uVolSun,4,2,1)"]);
    const [dx, dy, dz] = uniform(frame, "uVolSunDirection")[0].slice("uniform3f(#u:uVolSunDirection,".length, -1).split(",").map(Number);
    assert.ok(Math.abs(Math.hypot(dx, dy, dz) - 1) < 1e-9 && dy < 0);
    assert.deepEqual(uniform(frame, "uVolUseShadow"), ["uniform1i(#u:uVolUseShadow,1)"]);
    assert.ok(frame.some(line => line.startsWith("uniformMatrix4fv(#u:uVolShadowWorld")));
    assert.deepEqual(uniform(frame, "uAxis"), ["uniform2i(#u:uAxis,1,0)", "uniform2i(#u:uAxis,0,1)"]);
    // Composite blending: colour × transmittance + scatter, the destination's alpha kept.
    assert.ok(frame.includes("blendFuncSeparate(ONE,SRC_ALPHA,ZERO,ONE)"));
    assert.equal(renderer.stats.volumetric, 1);
    assert.equal(renderer.stats.passes.volumetric.drawCalls, 4);
    // Off again: nothing drawn, the targets kept.
    renderer.volumetric.enabled = false;
    const off = render(1);
    assert.equal(renderer.stats.volumetric, 0);
    assert.ok(!draws(off).some(([, bound]) => bound === `#${target.framebuffers[0].id}`));
});

test("volumetric: RGBA16F targets with a half-float colour buffer (and in HDR); the scene fog's colour when none is set", () => {
    const { renderer, render, gl } = setup({ gl: LoggingGL({ extensions: FLOAT }), options: { hdr: true, outputTransform: "aces-fit-srgb", volumetric: true },
        scene: { fog: { mode: "exp", color: [0.7, 0.6, 0.5], density: 0.01, near: 0, far: 0 } } });
    const frame = render(1);
    assert.equal(renderer.volumetricTarget.format, "RGBA16F");
    assert.ok(frame.some(line => line.startsWith("texImage2D(TEXTURE_2D,0,RGBA16F,320,180")));
    assert.deepEqual(uniform(frame, "uVolAmbient"), ["uniform3f(#u:uVolAmbient,0.7,0.6,0.5)"]);
    // The composite draws into the HDR target (before the resolve).
    const all = draws(frame);
    const composite = all.findIndex(([program]) => fragmentsBy(gl).get(program) === VOLUMETRIC_COMPOSITE_FRAGMENT);
    assert.equal(all[composite][1], `#${renderer.sceneHdrTarget.framebuffer.id}`);
});

test("volumetric with cascades, noise and local lights: the GF_VOL_CSM / NOISE / LIGHTS march", () => {
    const { gl, renderer, render } = setup({ cascades: 3, lights: 6, options: { volumetric: { noise: 0.5, noiseSpeed: 2, localLights: true, lightScattering: 0.5 } } });
    render(1);
    const frame = render(1);
    const fragments = fragmentsBy(gl);
    const program = draws(frame).find(([, bound]) => bound === `#${renderer.volumetricTarget.framebuffers[0].id}`)[0];
    const source = fragments.get(program);
    for (const define of ["GF_VOL_CSM", "GF_VOL_NOISE", "GF_VOL_LIGHTS"]) assert.ok(source.includes(`#define ${define}\n`), define);
    assert.ok(source.includes("uniform highp sampler2DArray uVolShadowMap;"));
    assert.ok(frame.some(line => line.startsWith("uniformMatrix4fv(#u:uVolCascadeWorld,false,[Float32Array:64])")));
    assert.deepEqual(uniform(frame, "uVolCascadeCount"), ["uniform1i(#u:uVolCascadeCount,3)"]);
    assert.ok(frame.includes("bindTexture(TEXTURE_2D_ARRAY,null)"), "the array is unbound after the march");
    // The 4 most relevant of the 6 point lights at the eye (6, 5, 9): the scores rank 6/1 · 36/(36 + d²).
    assert.deepEqual(uniform(frame, "uPointCount"), ["uniform1i(#u:uPointCount,4)"]);
    assert.deepEqual(uniform(frame, "uSpotCount"), ["uniform1i(#u:uSpotCount,1)"]);
    assert.ok(frame.some(line => line.startsWith("uniform3fv(#u:uPointColor,[Float32Array:12])")));
    assert.equal(uniform(frame, "uNoiseOffset").length, 1);
});

test("VolumetricMarchFragment: steps are clamped; the medium's CPU twin is gf_fog's exp + height fog", () => {
    assert.match(VolumetricMarchFragment({ steps: 1000 }), /#define GF_VOL_STEPS 128\n/);
    assert.match(VolumetricMarchFragment({ steps: 1 }), /#define GF_VOL_STEPS 4\n/);
    const code = [VolumetricMarchFragment({ steps: 8, csm: true, noise: true, lights: true }), VOLUMETRIC_BLUR_FRAGMENT, VOLUMETRIC_COMPOSITE_FRAGMENT].join("\n").replace(/\/\/[^\n]*/g, "");
    assert.ok(!/\b(half|sample|input|output|filter|sizeof|cast|namespace|using|fixed|long|short|double)\b/.test(code), "no GLSL ES 3.00 reserved word");
    // gfHeightFogAmount: startDensity · distance · (1 − e^(−k)) / k, k = falloff · rise; gfFogAmount (exp): 1 − e^(−density · d).
    const medium = { density: 0.03, heightDensity: 0.06, height: 0.5, heightFalloff: 0.35 };
    const origin = [0, 1.6, 4], end = [7, 0.2, -30];
    const d = end.map((v, k) => v - origin[k]), distance = Math.hypot(...d), dir = d.map(v => v / distance);
    const distanceFog = 1 - Math.exp(-medium.density * distance);
    const k = medium.heightFalloff * (end[1] - origin[1]);
    const heightFog = 1 - Math.exp(-medium.heightDensity * Math.exp(-medium.heightFalloff * (origin[1] - medium.height)) * distance * (1 - Math.exp(-k)) / k);
    const amount = 1 - (1 - distanceFog) * (1 - heightFog);
    assert.ok(Math.abs(1 - VolumetricTransmittance(medium, origin, dir, distance).transmittance - amount) < 1e-12);
    // Henyey-Greenstein × 4π integrates to 4π over the sphere; 1 everywhere for g = 0.
    assert.equal(HenyeyGreenstein4Pi(0, 0.3), 1);
    let sum = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) sum += HenyeyGreenstein4Pi(0.7, -1 + (i + 0.5) * 2 / n) * 2 / n;
    assert.ok(Math.abs(sum / 2 - 1) < 1e-3, `mean ${sum / 2}`);
});

test("scene.volumetric and an Environment's atmosphere.volumetric (from quality 2), restored by Detach", () => {
    const profile = {
        schema: "gameforge.environment/1", name: "misty",
        atmosphere: { fog: { mode: "exp", color: "#8899aa", density: 0.01 }, volumetric: { density: [[0, 0.08], [0.5, 0.02]], heightDensity: 0.3, height: 1, steps: 16, color: "#405060" } },
    };
    assert.deepEqual(EnvironmentProfile.Validate(profile).errors, []);
    assert.deepEqual(EnvironmentProfile.Validate({ ...profile, atmosphere: { volumetric: { steps: 2, anisotropy: 3, glow: 1 } } }).errors.map(issue => issue.path).sort(),
        ["atmosphere.volumetric.anisotropy", "atmosphere.volumetric.steps"]);
    const fields = EnvironmentProfile.Fields().filter(field => field.path.startsWith("atmosphere.volumetric."));
    assert.deepEqual(fields.map(field => field.path.slice("atmosphere.volumetric.".length)),
        ["enabled", "minQuality", "density", "heightDensity", "height", "heightFalloff", "anisotropy", "lightScattering", "color", "noise", "noiseScale", "noiseSpeed", "steps", "maxDistance", "localLights"]);
    assert.ok(fields.every(field => field.description));
    const { renderer, scene, render } = setup();
    const environment = new Environment({ profile, quality: 3 });
    environment.SetPhase?.(0);
    environment.Attach(scene);
    assert.equal(scene.volumetric, environment.state.volumetric);
    assert.equal(scene.volumetric.steps, 16);
    assert.equal(scene.volumetric.heightDensity, 0.3);
    assert.ok(scene.volumetric.density > 0.02 - 1e-9 && scene.volumetric.density <= 0.08);
    assert.equal(scene.volumetric.color.length, 3);
    const frame = render(1);
    assert.equal(renderer.stats.volumetric, 1, "drawn from the scene");
    assert.ok(frame.some(line => line.startsWith("uniform4f(#u:uMedium,")));
    // The renderer's own value wins ({ enabled: false } turns the scene's off).
    renderer.volumetric = { enabled: false };
    render(1);
    assert.equal(renderer.stats.volumetric, 0);
    renderer.volumetric = null;
    environment.Detach();
    assert.equal(scene.volumetric, null);
    render(1);
    assert.equal(renderer.stats.volumetric, undefined);
    // Below minQuality (2 by default): none.
    const low = new Environment({ profile, quality: 1 });
    low.Attach(scene);
    assert.equal(scene.volumetric, null);
    low.Detach();
    // A scene's own `volumetric: true` draws the defaults.
    scene.volumetric = true;
    const own = render(1);
    assert.deepEqual(uniform(own, "uMedium"), [`uniform4f(#u:uMedium,${VOLUMETRIC_DEFAULTS.density},0,0,0.5)`]);
});

test("Dispose releases the volumetric targets", () => {
    const { gl, renderer, render } = setup({ options: { volumetric: true }, profile: true });
    render(1);
    const target = renderer.volumetricTarget;
    const start = gl.log.length;
    renderer.Dispose();
    const disposed = gl.log.slice(start);
    for (const framebuffer of target.framebuffers) assert.ok(disposed.includes(`deleteFramebuffer(#${framebuffer.id})`));
    for (const texture of target.textures) assert.ok(disposed.includes(`deleteTexture(#${texture.id})`));
    assert.equal(renderer.volumetricTarget, null);
    assert.equal(renderer.renderTargets.size, 0);
});
