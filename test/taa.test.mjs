// AAA-07 temporal anti-aliasing (`aa: "taa"`, `taa` settings): settings, jitter, the velocity
// vertex stage, the pass order (velocity, resolve, output before bloom), previous-frame state
// (world matrices, CPU-deformed positions, instance matrices), the FXAA fallback, and the other
// modes left call-for-call unchanged by the `taa` settings.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, OrthographicCamera, Mesh, PrimitiveMesh, StandardMaterial, InstancedMesh, FoliageMaterial,
    DirectionalLight, AmbientLight, Transform3D, Geometry3D, SceneRenderSettings, TAA_DEFAULTS, TAA_FIELDS, BuiltinShaders, ResolveShaderIncludes,
} from "../src/3d/index.js";
import {
    ClipToBox, Halton, JitterProjection, ResolveTaa, RgbToYCoCg, TaaJitter, TaaNoise, TaaNoiseFragment, ValidateTaa, VelocityVertex, YCoCgToRgb,
    TAA_RESOLVE_FRAGMENT, VELOCITY_FRAGMENT,
} from "../src/3d/Render3D/Post/Taa.js";
import { FoliageVertex } from "../src/3d/Render3D/Shader/FoliageVariant.js";
import { GtaoFragment } from "../src/3d/Render3D/Post/Gtao.js";
import { SsrTraceFragment } from "../src/3d/Render3D/Post/Ssr.js";
import { VolumetricMarchFragment } from "../src/3d/Render3D/Post/Volumetric.js";
import { Mat4 } from "../src/core/Math/Mat4.js";

/** A WebGL2 stand-in that logs every call (as test/gtao.test.mjs). */
function LoggingGL({ extensions = [], antialias = true } = {}) {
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
                // Clock uniforms (performance.now) differ between renderers: logged without their value.
                log.push(/(Time|uWindForce)$/.test(args[0]?.id ?? "") ? `${key}(${show(args[0])},<time>)` : `${key}(${args.map(show).join(",")})`);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "shaderSource") programs.set(args[0].id, args[1]);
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

function setup({ gl = LoggingGL({ extensions: FLOAT }), options = {}, foliage = false, orthographic = false } = {}) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, ...options });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new AmbientLight({ intensity: 0.4 }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(20, 20), material: new StandardMaterial({ albedoColor: [0.5, 0.5, 0.5, 1] }) }));
    const box = scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial(), transform: new Transform3D({ position: [0, 0.5, 0] }) }));
    const source = PrimitiveMesh.Cube(1);
    const deformed = new Geometry3D({ positions: source.positions.slice(), normals: source.normals, uvs: source.uvs, tangents: source.tangents, indices: source.indices });
    const cpu = scene.Add(new Mesh({ geometry: deformed, material: new StandardMaterial(), transform: new Transform3D({ position: [2, 0.5, 0] }) }));
    const instances = new InstancedMesh({ geometry: PrimitiveMesh.Cube(0.5), material: new StandardMaterial() });
    for (let i = 0; i < 3; i++) instances.SetTransformAt(instances.Add(new Float32Array(16)), { position: [i - 1, 0.25, 3] });
    scene.Add(instances);
    if (foliage) {
        scene.environment = { state: { time: 1, phase: 0.5, sunDirection: [-0.4, -1, -0.35], sunLight: [1, 1, 1], wind: [0.8, 0, 0.4, 0.3], wetness: 0 } };
        scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(1, 1), material: new FoliageMaterial({ alphaTest: 0.5, height: 1 }), transform: new Transform3D({ position: [-3, 0.5, 0] }) }));
    }
    const camera = orthographic
        ? new OrthographicCamera({ position: [6, 5, 9], target: [0, 0.5, 0], viewHeight: 10, far: 100 })
        : new PerspectiveCamera({ position: [6, 5, 9], target: [0, 0.5, 0], fov: 50, near: 0.1, far: 100 });
    const render = (frames = 1) => { const start = gl.log.length; for (let i = 0; i < frames; i++) renderer.Render(scene, camera); return gl.log.slice(start); };
    return { gl, renderer, scene, camera, render, box, cpu, deformed, source, instances };
}
/** The uniform names a frame set (`uniform*(#u:<name>,...)`). */
const uniforms = calls => new Set(calls.map(line => /^uniform\w+\(#u:([\w[\]]+)/.exec(line)?.[1]).filter(Boolean));

/* Settings, jitter, colour space ----------------------------------------------------------- */

test("taa settings: resolve, validate, the schema fields", () => {
    assert.deepEqual(ResolveTaa(undefined), { ...TAA_DEFAULTS });
    assert.deepEqual(ResolveTaa(null), { ...TAA_DEFAULTS });
    assert.deepEqual(ResolveTaa(true), { ...TAA_DEFAULTS });
    assert.deepEqual(ResolveTaa(false), { ...TAA_DEFAULTS }, "false: the defaults (aa decides whether TAA runs)");
    assert.deepEqual(ResolveTaa({ sharpness: 0, samples: 16 }), { ...TAA_DEFAULTS, sharpness: 0, samples: 16 });
    assert.throws(() => ResolveTaa({ blend: 0 }), /taa\.blend/);
    assert.throws(() => ResolveTaa("on"), TypeError);
    assert.deepEqual(ValidateTaa({ glow: 1 }, "x").warnings, [{ path: "x.glow", message: "unknown key (kept, ignored)" }]);
    assert.deepEqual(TAA_FIELDS.map(field => field.key), Object.keys(TAA_DEFAULTS));
    for (const field of TAA_FIELDS) assert.equal(field.default, TAA_DEFAULTS[field.key], field.key);
    assert.ok(SceneRenderSettings.Fields().some(field => field.key === "taa" && field.fields === TAA_FIELDS));
    assert.ok(SceneRenderSettings.Fields().find(field => field.key === "aa").options.includes("taa"));
});

test("jitter: Halton(2, 3) sub-pixel offsets, cycling over `samples`, inside (−½, ½)", () => {
    assert.deepEqual([1, 2, 3, 4].map(i => Halton(i, 2)), [0.5, 0.25, 0.75, 0.125]);
    assert.ok(Math.abs(Halton(1, 3) - 1 / 3) < 1e-12 && Math.abs(Halton(2, 3) - 2 / 3) < 1e-12 && Math.abs(Halton(3, 3) - 1 / 9) < 1e-12);
    const offsets = Array.from({ length: 8 }, (_, frame) => TaaJitter(frame, 8));
    assert.deepEqual(TaaJitter(8, 8), offsets[0], "the sequence repeats after `samples`");
    for (const [x, y] of offsets) assert.ok(Math.abs(x) < 0.5 && Math.abs(y) < 0.5);
    const mean = offsets.reduce((sum, [x, y]) => [sum[0] + x / 8, sum[1] + y / 8], [0, 0]);
    assert.ok(Math.abs(mean[0]) < 0.07 && Math.abs(mean[1]) < 0.07, `centred: ${mean}`);
    assert.ok(TaaNoise(0) === 0 && TaaNoise(1) > 0.6 && TaaNoise(1) < 0.62 && TaaNoise(5) >= 0 && TaaNoise(5) < 1);
});

test("JitterProjection moves the image by exactly the offset (NDC), perspective and orthographic, depth unchanged", () => {
    const perspective = Mat4.perspective(Mat4.create(), 0.9, 16 / 9, 0.1, 100);
    const orthographic = Mat4.orthographic(Mat4.create(), -8, 8, -4.5, 4.5, 0.1, 100);
    const project = (m, p) => {
        const c = [0, 1, 2, 3].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
        return [c[0] / c[3], c[1] / c[3], c[2] / c[3]];
    };
    for (const projection of [perspective, orthographic]) {
        const jittered = JitterProjection(new Float32Array(16), projection, 0.003, -0.002);
        for (const point of [[1, 2, -5], [-3, 0.5, -40], [0.2, -1, -0.5]]) {
            const a = project(projection, point), b = project(jittered, point);
            assert.ok(Math.abs(b[0] - a[0] - 0.003) < 1e-6 && Math.abs(b[1] - a[1] + 0.002) < 1e-6 && Math.abs(b[2] - a[2]) < 1e-6, `${a} -> ${b}`);
        }
    }
});

test("YCoCg round trip and the history clip (inside: unchanged; outside: onto the box towards its centre)", () => {
    for (const rgb of [[1, 0, 0], [0.2, 0.7, 0.4], [3, 2, 1]]) {
        const back = YCoCgToRgb(RgbToYCoCg(rgb));
        rgb.forEach((value, k) => assert.ok(Math.abs(back[k] - value) < 1e-12));
    }
    assert.deepEqual(ClipToBox([0, 0, 0], [1, 1, 1], [0.5, 0.2, 0.9]), [0.5, 0.2, 0.9]);
    const clipped = ClipToBox([0, 0, 0], [1, 1, 1], [2, 0.5, 0.5]);
    assert.ok(Math.abs(clipped[0] - 1) < 1e-5 && Math.abs(clipped[1] - 0.5) < 1e-5, `${clipped}`);
    assert.match(TAA_RESOLVE_FRAGMENT, /gfTaaClip\(/);
    assert.match(TAA_RESOLVE_FRAGMENT, /uTaaJitter/);
});

/* Shader edits ------------------------------------------------------------------------------ */

test("VelocityVertex: the standard stage (every deformation variant, foliage) runs with the previous and the current state", () => {
    const vertex = ResolveShaderIncludes(BuiltinShaders.standard.vertex);
    for (const defines of ["", "#define GF_SKINNED\n", "#define GF_INSTANCED\n#define GF_WIND\n", "#define GF_INSTANCED\n#define GF_FOLIAGE\n#define GF_GRASS\n"]) {
        let source = vertex.replace("\n", `\n${defines}`);
        if (defines.includes("GF_FOLIAGE")) source = FoliageVertex(source);
        const velocity = VelocityVertex(source);
        assert.ok(velocity, defines);
        for (const name of ["uVelPrevModel", "aVelPrevInstance", "uVelPrevJoints", "uVelWind[2]", "gfVelPrevious = true", "vVelPrevDepth"]) assert.ok(velocity.includes(name), `${defines}${name}`);
        assert.ok(!/uniform vec4 uWindForce;/.test(velocity), "the wind force is a variable main() sets");
        assert.ok(velocity.includes("gfEmitVertex(previousPosition, ") && velocity.includes("gfEmitVertex(aPosition, "), "called with the previous, then the current state");
        assert.equal(VelocityVertex(velocity), null, "applied once");
    }
    assert.equal(VelocityVertex("#version 300 es\nvoid main() {}"), null, "an override without the edit points");
    assert.match(VELOCITY_FRAGMENT, /discard/);
});

test("TaaNoiseFragment rotates the fixed noise of GTAO, the SSR trace and the volumetric march by uTaaNoise", () => {
    for (const [fragment, effect] of [[GtaoFragment("medium"), "gtao"], [SsrTraceFragment(32, 5), "ssr"], [VolumetricMarchFragment({ steps: 24 }), "volumetric"]]) {
        const edited = TaaNoiseFragment(fragment, effect);
        assert.ok(edited, effect);
        assert.match(edited, /uniform float uTaaNoise;/);
        assert.ok(edited.indexOf("uniform float uTaaNoise;") < edited.indexOf("\nvoid main() {"), `${effect}: declared before main`);
        assert.equal(edited.length > fragment.length, true);
    }
    assert.equal(TaaNoiseFragment("void main() {}", "ssr"), null);
});

/* The renderer -------------------------------------------------------------------------------- */

test("aa: \"taa\": velocity, resolve and output before bloom; the projection loses its jitter after the frame", () => {
    const { renderer, camera, render } = setup({ options: { aa: "taa", bloom: true, hdr: true, outputTransform: "aces-fit-srgb" } });
    const calls = render(2);
    const names = uniforms(calls);
    for (const name of ["uVelReproject", "uVelJitter", "uTaaBlend", "uTaaJitter", "uTaaDepthParams", "uTaaSharpness"]) assert.ok(names.has(name), name);
    assert.ok(!names.has("uFxaa"), "no FXAA pass");
    const resolve = calls.findIndex(line => line.startsWith("uniform4fv(#u:uTaaBlend"));
    const bloom = calls.findIndex((line, index) => index > resolve && line.includes("uBloom"));
    assert.ok(resolve > 0 && (bloom < 0 || bloom > resolve), "the resolve comes before bloom");
    assert.equal(renderer.stats.aa, "taa");
    assert.equal(renderer.stats.taa.active, true);
    assert.equal(renderer.stats.taa.reset, false, "the second frame keeps the history");
    const plain = Mat4.perspective(Mat4.create(), 50 * Math.PI / 180, 640 / 360, 0.1, 100);
    assert.deepEqual([...camera.projectionMatrix], [...plain], "the camera's projection is restored");
    assert.ok(["taaHistory", "taaVelocity"].every(name => renderer.renderTargets.has(name)));
});

test("aa: \"taa\" without a renderable RGBA16F draws FXAA (stats say so)", () => {
    const { renderer, render } = setup({ gl: LoggingGL(), options: { aa: "taa" } });
    const names = uniforms(render(2));
    assert.ok(names.has("uFxaa") && !names.has("uTaaBlend"));
    assert.equal(renderer.aa, "taa");
    assert.equal(renderer.stats.aa, "fxaa");
    assert.equal(renderer.stats.taa.active, false);
});

test("the velocity pass draws only what moved: a world matrix, CPU-deformed positions, instance matrices, wind", () => {
    const { gl, renderer, render, box, deformed, source, instances } = setup({ options: { aa: "taa" } });
    render(2);
    assert.equal(renderer.stats.taa.moving, 0, "a still scene: the camera's motion only");
    box.transform.position = [0.3, 0.5, 0];
    let calls = render(1);
    assert.equal(renderer.stats.taa.moving, 1);
    assert.ok(calls.some(line => line.startsWith("uniformMatrix4fv(#u:uVelPrevModel")), "the previous world matrix");
    render(1);
    assert.equal(renderer.stats.taa.moving, 0, "stopped");

    for (let i = 0; i < source.positions.length; i += 3) deformed.positions[i] = source.positions[i] + 0.2;
    deformed.MarkUpdated();
    calls = render(1);
    assert.ok(calls.some(line => line.startsWith("copyBufferSubData(COPY_READ_BUFFER,COPY_WRITE_BUFFER")), "the previous positions are kept");
    assert.ok(calls.some(line => line.startsWith("vertexAttribPointer(12,3,FLOAT")), "and read by the velocity stage");
    assert.equal(renderer.stats.taa.moving, 1);
    assert.ok([...gl.programs.values()].some(source => source.includes("#define GF_VEL_PREV_POSITION")));

    instances.SetTransformAt(0, { position: [-1, 0.6, 3] });
    instances.MarkUpdated();
    calls = render(1);
    assert.equal(renderer.stats.taa.moving, 1);
    assert.ok(calls.some(line => line.startsWith("vertexAttribPointer(15,4,FLOAT,false,64,48)")), "the previous instance matrices");

    const windy = setup({ foliage: true, options: { aa: "taa" } });
    windy.render(2);
    assert.equal(windy.renderer.stats.taa.moving, 0, "a frozen clock: no wind motion");
    windy.scene.environment.state.time += 1 / 60;
    windy.render(1);
    assert.equal(windy.renderer.stats.taa.moving, 1, "the clock moved: the foliage is drawn with the previous wind");
});

test("a GPU skin whose pose changed draws with its previous palette (uVelPrevJoints)", () => {
    const { scene, renderer, render } = setup({ options: { aa: "taa" } });
    const source = PrimitiveMesh.Cube(1);
    const count = source.positions.length / 3;
    const geometry = new Geometry3D({ positions: source.positions, normals: source.normals, uvs: source.uvs, tangents: source.tangents, indices: source.indices });
    geometry.skinJoints = new Float32Array(count * 4);
    geometry.skinWeights = new Float32Array(count * 4).fill(0).map((_, k) => (k % 4 === 0 ? 1 : 0));
    const skin = { jointCount: 1, palette: Mat4.create(), version: 0 };
    const skinned = scene.Add(new Mesh({ geometry, material: new StandardMaterial(), transform: new Transform3D({ position: [-2, 0.5, -2] }) }));
    skinned.skin = skin; // a GpuSkin's interface: jointCount, palette (a mat4 per joint), version
    render(2);
    assert.equal(renderer.stats.taa.moving, 0);
    skin.palette[13] = 0.25; skin.version++;
    const calls = render(1);
    assert.equal(renderer.stats.taa.moving, 1);
    assert.ok(calls.some(line => line.startsWith("uniform1i(#u:uVelPrevJoints,14)")));
    assert.ok(calls.some(line => line.startsWith("texImage2D(TEXTURE_2D,0,RGBA32F,4,1,0,RGBA,FLOAT,[Float32Array:1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1]")), "the previous pose uploaded");
    render(1);
    assert.equal(renderer.stats.taa.moving, 0, "the same pose again: still");
});

test("the history restarts with a new camera, a new size or ResetTaaHistory; an orthographic camera works too", () => {
    const { renderer, scene, render } = setup({ options: { aa: "taa" } });
    render(2);
    assert.equal(renderer.stats.taa.reset, false);
    renderer.Render(scene, new PerspectiveCamera({ position: [1, 2, 3], target: [0, 0, 0] }));
    assert.equal(renderer.stats.taa.reset, true);
    renderer.ResetTaaHistory();
    render(1);
    assert.equal(renderer.stats.taa.reset, true);
    render(1);
    assert.equal(renderer.stats.taa.reset, false);
    const ortho = setup({ orthographic: true, options: { aa: "taa" } });
    ortho.render(2);
    assert.equal(ortho.renderer.stats.taa.active, true);
});

test("effects: GTAO, SSR and volumetric fog rotate their noise only in TAA frames with `effects`", () => {
    const sources = gl => [...gl.programs.values()].join("\n");
    const on = setup({ options: { aa: "taa", ao: true, volumetric: { density: 0.02 } } });
    on.render(2);
    assert.match(sources(on.gl), /uniform float uTaaNoise;/);
    assert.ok(uniforms(on.gl.log).has("uTaaNoise"));
    const off = setup({ options: { aa: "taa", ao: true, volumetric: { density: 0.02 }, taa: { effects: false } } });
    off.render(2);
    assert.doesNotMatch(sources(off.gl), /uTaaNoise/);
    const fxaa = setup({ gl: LoggingGL({ extensions: FLOAT }), options: { aa: "fxaa", ao: true, volumetric: { density: 0.02 } } });
    fxaa.render(2);
    assert.doesNotMatch(sources(fxaa.gl), /uTaaNoise|uVel|uTaa/);
});

test("other aa modes: the taa settings change no GL call", () => {
    for (const options of [{}, { aa: "msaa" }, { aa: "none" }, { hdr: true, bloom: true, aa: "fxaa" }, { ao: true, ssr: true }]) {
        const a = setup({ options });
        const b = setup({ options: { ...options, taa: { sharpness: 1, samples: 4, effects: false } } });
        assert.deepEqual(b.render(3), a.render(3), JSON.stringify(options));
    }
});

test("settings.render: aa \"taa\" and taa apply in place (no recreate) and carry over a recreate", () => {
    const { renderer } = setup();
    const { settings } = SceneRenderSettings.Parse({ aa: "taa", taa: { sharpness: 0 } });
    const applied = SceneRenderSettings.Apply(renderer, settings);
    assert.equal(applied.recreated, false);
    assert.equal(renderer.aa, "taa");
    assert.equal(renderer.taa.sharpness, 0);
    assert.deepEqual(applied.status.taa, { requested: { sharpness: 0 }, active: true });
    const recreated = SceneRenderSettings.Apply(renderer, SceneRenderSettings.Parse({ hdr: true }).settings);
    assert.equal(recreated.recreated, true);
    assert.equal(recreated.renderer.aa, "taa");
    assert.equal(recreated.renderer.taa.sharpness, 0);
});
