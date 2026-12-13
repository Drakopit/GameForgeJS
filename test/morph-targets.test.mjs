// glTF morph targets: loader (dense + sparse POSITION/NORMAL deltas, defaults, names), weights
// tracks, the CPU reference (morph before skinning) and the streams both render passes draw.
import test from "node:test";
import assert from "node:assert/strict";
import { BuildMorphFixture, ToGLB } from "./fixtures/morph-fixture.mjs";
import { AssetManager } from "../src/core/Assets/AssetManager.js";
import { ModelLoader } from "../src/3d/Assets/ModelLoader.js";
import { ModelMeshFactory } from "../src/3d/Model/ModelMeshFactory.js";
import { SkeletalAnimator } from "../src/3d/Animation/SkeletalAnimator.js";
import { CpuSkinDeformer } from "../src/3d/Animation/CpuSkinDeformer.js";
import { CpuMorphDeformer } from "../src/3d/Animation/CpuMorphDeformer.js";
import { GpuSkin } from "../src/3d/Animation/GpuSkin.js";
import { SampleWeights } from "../src/3d/Animation/ClipSampler.js";
import { WebGL3DRenderer, Scene3D, OrthographicCamera, DirectionalLight, AmbientLight } from "../src/3d/index.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

const assets = new AssetManager();
let serial = 0;

async function load({ morph = true, edit = null } = {}) {
    const fixture = BuildMorphFixture({ morph });
    edit?.(fixture.gltf);
    return ModelLoader.Parse(fixture.gltf, [fixture.buffer]);
}

function instantiate(parts) {
    const name = `morph_fixture_${serial++}`;
    assets.models[name] = parts;
    return ModelMeshFactory.FromAsset(name);
}

async function create({ morph = true, skinning = "cpu", clips = [], edit = null } = {}) {
    const parts = await load({ morph, edit });
    const model = instantiate(parts);
    const animator = new SkeletalAnimator(model, { skinning });
    clips.forEach(clip => animator.AddClip(clip));
    return { parts, model, animator, mesh: model.meshes[0], part: parts[0] };
}

const bits = array => Array.from(new Uint32Array(Float32Array.from(array).buffer));
const hex = array => bits(array).map(value => value.toString(16).padStart(8, "0")).join("");
const vertex = (array, index) => Array.from(array.subarray(index * 3, index * 3 + 3));
function close(actual, expected, message, epsilon = 1e-6) {
    assert.equal(actual.length, expected.length, message);
    actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= epsilon, `${message}: [${actual}] vs [${expected}]`));
}
const unit = vector => { const length = Math.hypot(...vector); return vector.map(value => value / length); };

// Skinned output of the no-morph fixture under the "Bend" clip, captured from master (feda9dd)
// before morph support: float32 bit patterns of positions, normals and tangents.
const LEGACY_SKIN = {
    "0": {
        p: "0000000000000000000000003f8000000000000000000000000000003f800000000000003f8000003f800000000000000000000040000000000000003f8000004000000000000000",
        n: "00000000000000003f80000000000000000000003f80000000000000000000003f80000000000000000000003f80000000000000000000003f80000000000000000000003f800000",
        t: "3f80000000000000000000003f8000003f80000000000000000000003f8000003f80000000000000000000003f8000003f80000000000000000000003f8000003f80000000000000000000003f8000003f80000000000000000000003f800000",
    },
    "0.3": {
        p: "0000000000000000000000003f80000000000000000000003de871723f837ce0000000003f878d573fa08b0e00000000be6871703ff90640000000003f29fca54019914e00000000",
        n: "00000000000000003f80000000000000000000003f80000000000000000000003f80000000000000000000003f80000000000000000000003f80000000000000000000003f800000",
        t: "3f80000000000000000000003f8000003f80000000000000000000003f8000003f78ed3c3e6f0c4d000000003f8000003f78ed3c3e6f0c4d000000003f8000003f6419013ee87171000000003f8000003f6419013ee87171000000003f800000",
    },
    "1": {
        p: "0000000000000000000000003f80000000000000000000003e7ffffe3fa00000000000003f4000003fe0000000000000bf0000003fc0000100000000beffffff4020000000000000",
        n: "00000000000000003f80000000000000000000003f80000000000000000000003f80000000000000000000003f80000000000000000000003f80000000000000000000003f800000",
        t: "3f80000000000000000000003f8000003f80000000000000000000003f8000003f3504f43f3504f3000000003f8000003f3504f43f3504f3000000003f800000331302af3f800000000000003f800000331302af3f800000000000003f800000",
    },
};

test("loader: dense and sparse POSITION/NORMAL deltas, default weights and target names", async () => {
    const [part] = await load();
    assert.equal(part.morphTargets.length, 2);
    assert.deepEqual(part.morphTargetNames, ["Smile", "Blink"]);
    assert.deepEqual(Array.from(part.morphWeights), [0, 0]);
    const [smile, blink] = part.morphTargets;
    assert.equal(smile.name, "Smile");
    assert.equal(smile.sparse, false);
    assert.deepEqual(Array.from(smile.positions), [0, 0, 0, 0, 0, 0, 0.5, 0, 0, -0.5, 0, 0, 0.5, 0, 0, 0, 0, 1]);
    assert.deepEqual(Array.from(smile.normals), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0]);
    assert.deepEqual(Array.from(smile.vertices), [2, 3, 4, 5]);
    // Sparse without a bufferView: zeros except the listed vertices.
    assert.equal(blink.sparse, true);
    assert.deepEqual(Array.from(blink.positions), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -0.5, 0, 0, 0, 0, 0, 0, 0.5]);
    assert.deepEqual(Array.from(blink.normals), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]);
    assert.deepEqual(Array.from(blink.vertices), [3, 5]);
    assert.ok(smile.positions instanceof Float32Array && blink.normals instanceof Float32Array);

    const weighted = await load({ edit: gltf => { gltf.meshes[0].weights = [0.25, 1]; delete gltf.meshes[0].extras; } });
    assert.deepEqual(Array.from(weighted[0].morphWeights), [0.25, 1]);
    assert.deepEqual(weighted[0].morphTargetNames, ["target_0", "target_1"]);
});

test("loader: a GLB with morph targets loads through LoadGLB", async () => {
    const glb = ToGLB(BuildMorphFixture());
    const previous = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => glb.buffer.slice(0) });
    try {
        const [part] = await ModelLoader.Load("fixture/morph.glb");
        assert.deepEqual(part.morphTargetNames, ["Smile", "Blink"]);
        assert.deepEqual(Array.from(part.morphTargets[1].vertices), [3, 5]);
    } finally {
        globalThis.fetch = previous;
    }
});

test("loader: parts without morph targets keep exactly the pre-morph shape", async () => {
    const [part] = await load({ morph: false });
    assert.deepEqual(Object.keys(part), [
        "name", "meshName", "nodeName", "positions", "normals", "uvs", "tangents", "colors", "joints", "weights",
        "indices", "material", "materialIndex", "node", "skin", "skinIndex", "targets", "extensions", "extras",
    ]);
    assert.equal(part.targets, null);
});

test("loader: unreadable morph targets are reported and the part loads without them", async () => {
    const warnings = [];
    const warn = console.warn;
    console.warn = message => warnings.push(message);
    try {
        const parts = await load({ edit: gltf => { gltf.meshes[0].weights = [1]; } });
        const [part] = parts;
        assert.equal(part.morphTargets, undefined);
        assert.equal(part.targets.length, 2, "the raw glTF targets are kept, as before");
        assert.match(warnings[0], /morph targets of mesh 'Strip' were not loaded/);
        const model = instantiate(parts);
        assert.throws(() => new SkeletalAnimator(model), /morph targets parsed by ModelLoader/);
    } finally {
        console.warn = warn;
    }
});

test("weights sampling: LINEAR, STEP and CUBICSPLINE are pure functions of time", () => {
    const linear = { interpolation: "LINEAR", input: [0, 1, 2], output: [0, 0, 1, 0.5, 0, 1] };
    assert.deepEqual(Array.from(SampleWeights(linear, 2, 0.5)), [0.5, 0.25]);
    assert.deepEqual(Array.from(SampleWeights(linear, 2, 1.5)), [0.5, 0.75]);
    assert.deepEqual(Array.from(SampleWeights(linear, 2, -1)), [0, 0]);
    assert.deepEqual(Array.from(SampleWeights(linear, 2, 9)), [0, 1]);
    assert.deepEqual(Array.from(SampleWeights({ ...linear, interpolation: "STEP" }, 2, 1.99)), [1, 0.5]);
    // Values 0 at both keys, out-tangent 1 at the first: h10(t) = t³ - 2t² + t.
    const cubic = { interpolation: "CUBICSPLINE", input: [0, 1], output: [0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0] };
    assert.deepEqual(Array.from(SampleWeights(cubic, 2, 0.5)), [0.125, 0.125]);
    assert.deepEqual(Array.from(SampleWeights(cubic, 2, 1)), [0, 0]);
    assert.throws(() => SampleWeights({ ...linear, interpolation: "BEZIER" }, 2, 0), /interpolation/);
});

test("morph + skin: two targets blend at w = (0.5, 0.25), normals renormalized", async () => {
    const { animator, mesh } = await create();
    animator.SetMorphWeight("Smile", 0.5).SetMorphWeight("Blink", 0.25);
    assert.equal(animator.GetMorphWeight("Smile"), 0.5);
    assert.equal(animator.GetMorphWeight(1), 0.25);
    // At rest every joint matrix is world * inverse bind = identity: the output is the morph.
    const { positions, normals } = mesh.geometry;
    assert.deepEqual(vertex(positions, 0), [0, 0, 0]);
    assert.deepEqual(vertex(positions, 2), [0.25, 1, 0]);
    assert.deepEqual(vertex(positions, 3), [0.75, 0.875, 0]);
    assert.deepEqual(vertex(positions, 4), [0.25, 2, 0]);
    assert.deepEqual(vertex(positions, 5), [1, 2, 0.625]);
    close(vertex(normals, 4), unit([0, 0.5, 1]), "normal v4");
    close(vertex(normals, 5), unit([0.25, 0.5, 1]), "normal v5");
    for (let index = 0; index < 6; index++) close([Math.hypot(...vertex(normals, index))], [1], `unit normal ${index}`);
    assert.deepEqual(vertex(normals, 0), [0, 0, 1], "vertices no target moves keep their normal");
    // Per node and errors.
    animator.SetMorphWeight("Blink", 0.5, { node: "Body" });
    assert.equal(animator.GetMorphWeight("Blink", { node: "Body" }), 0.5);
    assert.deepEqual(animator.GetMorphTargets(), [{ node: "Body", targets: ["Smile", "Blink"] }]);
    assert.throws(() => animator.SetMorphWeight("Frown", 1), /not found/);
    assert.throws(() => animator.SetMorphWeight("Smile", 1, { node: "Hip" }), /not found on 'Hip'/);
    assert.throws(() => animator.SetMorphWeight("Smile", NaN), /finite/);
    animator.ResetMorphWeights();
    assert.deepEqual([animator.GetMorphWeight(0), animator.GetMorphWeight(1)], [0, 0]);
    assert.deepEqual(vertex(mesh.geometry.positions, 5), [1, 2, 0]);
});

test("morph + skin: zero weights are bitwise identical to the same model without morph targets", async () => {
    const morphed = await create({ clips: ["Bend"] });
    const plain = await create({ morph: false, clips: ["Bend"] });
    const deformer = morphed.animator.deformers[0];
    let blends = 0;
    const blend = deformer.morph.Blend.bind(deformer.morph);
    deformer.morph.Blend = (...args) => { const result = blend(...args); if (result) blends++; return result; };
    for (const animator of [morphed.animator, plain.animator]) animator.Play("Bend", { loop: false });
    for (const time of [0, 0.3, 0.7, 1]) {
        morphed.animator.Seek(time);
        plain.animator.Seek(time);
        for (const stream of ["positions", "normals", "tangents"]) {
            assert.deepEqual(bits(morphed.mesh.geometry[stream]), bits(plain.mesh.geometry[stream]), `${stream} at ${time}`);
        }
    }
    assert.equal(blends, 0, "all-zero weights skip the morph step");
    morphed.animator.SetMorphWeight("Smile", 0.5);
    morphed.animator.SetMorphWeight("Smile", 0);
    assert.deepEqual(bits(morphed.mesh.geometry.positions), bits(plain.mesh.geometry.positions), "back to zero");
});

test("morph + skin: the morph is in bind space, before the inverse bind and joint matrices", async () => {
    const { animator, mesh } = await create({ clips: ["Bend"] });
    animator.SetMorphWeight("Smile", 0.5);
    animator.Play("Bend", { loop: false });
    animator.Seek(1); // Spine (joint 1, at (0, 1.5, 0)) turned 90° about Z.
    // v4 morphed (0.25, 2, 0); Spine * inverse bind = T(0,1.5) Rz(90°) T(0,-1.5) → (-0.5, 1.75, 0).
    // Morphing after skinning would give skin(0,2,0) + (0.25,0,0) = (-0.25, 1.5, 0).
    close(vertex(mesh.geometry.positions, 4), [-0.5, 1.75, 0], "v4");
    // v5 morphed (1, 2, 0.5) → (-0.5, 2.5, 0.5).
    close(vertex(mesh.geometry.positions, 5), [-0.5, 2.5, 0.5], "v5");
    // The morphed normal of v4 (0, 0.5, 1)/|·| is skinned by the same rotation: (-0.5, 0, 1)/|·|.
    close(vertex(mesh.geometry.normals, 4), unit([-0.5, 0, 1]), "normal v4");
    // Base (bind) streams of the deformer and the loaded asset are never modified.
    assert.deepEqual(vertex(animator.deformers[0].positions, 4), [0, 2, 0]);
    assert.deepEqual(vertex(mesh.modelPart.positions, 4), [0, 2, 0]);
});

test("weights tracks: clip weights take precedence; seek and reset are deterministic", async () => {
    const { animator, mesh } = await create({ clips: ["Act", "Face", "FaceStep", "FaceCubic", "Bend"] });
    animator.SetMorphWeight("Smile", 0.9);
    animator.Play("Face", { loop: false });
    animator.Seek(0.5);
    assert.deepEqual([animator.GetMorphWeight(0), animator.GetMorphWeight(1)], [0.5, 0.25], "the clip wins");
    animator.SetMorphWeight("Smile", 0.75);
    assert.equal(animator.GetMorphWeight(0), 0.5, "set weights wait while the clip animates the node");
    animator.Play("Bend");
    assert.equal(animator.GetMorphWeight("Smile"), 0.75, "a clip without weights uses the set weights");
    animator.Play("FaceStep", { loop: false });
    animator.Seek(1.99);
    assert.deepEqual([animator.GetMorphWeight(0), animator.GetMorphWeight(1)], [1, 0.5]);
    animator.Play("FaceCubic", { loop: false });
    animator.Seek(0.5);
    assert.deepEqual([animator.GetMorphWeight(0), animator.GetMorphWeight(1)], [0.125, 0.125]);

    // Same time, different playback histories: identical output.
    const snapshot = () => [hex(mesh.geometry.positions), hex(mesh.geometry.normals), animator.GetMorphWeight(0), animator.GetMorphWeight(1)];
    animator.Play("Act", { loop: true });
    for (let step = 0; step < 37; step++) animator.Update(0.037);
    const time = animator.time;
    const played = snapshot();
    animator.Seek(time);
    assert.deepEqual(snapshot(), played, "Update steps vs one Seek");
    animator.Seek(1.9);
    animator.Seek(0.2);
    animator.Play("Act", { restart: true });
    animator.Seek(time);
    assert.deepEqual(snapshot(), played, "after reset and seeking again");
    animator.ResetMorphWeights();
    animator.Seek(time);
    assert.deepEqual(snapshot(), played, "after ResetMorphWeights");
    const fresh = await create({ clips: ["Act"] });
    fresh.animator.Play("Act");
    fresh.animator.Seek(time);
    assert.deepEqual([hex(fresh.mesh.geometry.positions), hex(fresh.mesh.geometry.normals)], played.slice(0, 2), "a fresh instance");
    assert.equal(fresh.animator.current.duration, 2);
});

test("weights tracks: binding validates the target and the track size", async () => {
    const { animator } = await create();
    const parts = await load({ edit: gltf => {
        gltf.animations.find(clip => clip.name === "Face").channels[0].target.node = 2;
    } });
    assert.throws(() => animator.AddClip("Face", parts), /'Spine' has no morph targets/);
    const short = await load({ edit: gltf => {
        const clip = gltf.animations.find(animation => animation.name === "Face");
        const accessor = gltf.accessors[clip.samplers[0].output];
        accessor.count = 4;
    } });
    assert.throws(() => animator.AddClip("Face", short), /Unsupported animation sampler/);
});

test("routing: morph meshes use the CPU deformer even with GPU skinning; others keep GpuSkin", async () => {
    const morphed = await create({ skinning: "gpu" });
    assert.ok(morphed.animator.deformers[0] instanceof CpuSkinDeformer);
    assert.equal(morphed.mesh.skin, undefined, "no GPU palette: the renderer draws the CPU stream");
    const plain = await create({ morph: false, skinning: "gpu" });
    assert.ok(plain.animator.deformers[0] instanceof GpuSkin);
    // A mesh with targets but no skin is morphed on the CPU, its geometry rewritten only on change.
    const rigid = await create({ edit: gltf => { delete gltf.nodes[0].skin; }, clips: ["Face"] });
    const deformer = rigid.animator.deformers[0];
    assert.ok(deformer instanceof CpuMorphDeformer);
    rigid.animator.Play("Face", { loop: false });
    rigid.animator.Seek(1);
    assert.deepEqual(vertex(rigid.mesh.geometry.positions, 5), [1, 2, 1.25]);
    const version = rigid.mesh.geometry.version;
    rigid.animator.Seek(1);
    assert.equal(rigid.mesh.geometry.version, version, "unchanged weights: no rewrite");
    rigid.animator.Seek(0);
    assert.deepEqual(Array.from(rigid.mesh.geometry.positions), Array.from(rigid.part.positions));
});

test("legacy: a no-morph skinned model deforms exactly as before morph support", async () => {
    const { animator, mesh } = await create({ morph: false, clips: ["Bend"] });
    animator.Play("Bend", { loop: false });
    for (const [time, expected] of Object.entries(LEGACY_SKIN)) {
        animator.Seek(Number(time));
        assert.equal(hex(mesh.geometry.positions), expected.p, `positions at ${time}`);
        assert.equal(hex(mesh.geometry.normals), expected.n, `normals at ${time}`);
        assert.equal(hex(mesh.geometry.tangents), expected.t, `tangents at ${time}`);
    }
});

/**
 * RecordingGL plus vertex-stream tracking: buffer contents (bufferData / bufferSubData), the
 * position attribute of each vertex array, and for every draw the bound framebuffer (shadow map or
 * canvas) and the position data it reads.
 */
function StreamGL() {
    const base = RecordingGL();
    const data = new Map(), attributes = new Map(), draws = [];
    let vao = null, arrayBuffer = null, framebuffer = null;
    const store = (buffer, source, offset = 0) => {
        const bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
        let target = data.get(buffer);
        if (!target || offset + bytes.length > target.length) {
            const grown = new Uint8Array(offset + bytes.length);
            if (target) grown.set(target);
            target = grown;
        }
        target.set(bytes, offset);
        data.set(buffer, target);
    };
    const hooks = {
        streamDraws: draws,
        bindVertexArray: value => { vao = value; },
        bindBuffer: (target, buffer) => { if (target === "ARRAY_BUFFER") arrayBuffer = buffer; },
        bindFramebuffer: (_, value) => { framebuffer = value; },
        bufferData: (target, source) => { if (target === "ARRAY_BUFFER" && ArrayBuffer.isView(source)) store(arrayBuffer, source); },
        bufferSubData: (target, offset, source) => { if (target === "ARRAY_BUFFER") store(arrayBuffer, source, offset); },
        vertexAttribPointer: location => { if (location === 0 && vao) attributes.set(vao, arrayBuffer); },
    };
    return new Proxy({}, {
        get(_, key) {
            if (key in hooks) return hooks[key];
            if (typeof key === "string" && /^draw(Arrays|Elements)/.test(key)) return (...args) => {
                const bytes = data.get(attributes.get(vao));
                draws.push({ shadow: framebuffer !== null, vao, positions: bytes ? new Float32Array(bytes.slice().buffer) : null });
                return base[key](...args);
            };
            return base[key];
        },
    });
}

test("render passes: the shadow (depth) and color passes both draw the morphed, skinned stream", async () => {
    const { animator, mesh, part } = await create({ clips: ["Act"] });
    const gl = StreamGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null }); // #113: the pre-FXAA-default frames
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true, shadowMapSize: 512, shadowDistance: 8 }));
    scene.Add(new AmbientLight());
    scene.Add(mesh);
    const camera = new OrthographicCamera({ position: [4, 3, 6], target: [0.5, 1, 0], viewHeight: 6, far: 50 });

    const check = label => {
        gl.streamDraws.length = 0;
        renderer.Render(scene, camera);
        const shadow = gl.streamDraws.filter(draw => draw.shadow);
        const color = gl.streamDraws.filter(draw => !draw.shadow);
        assert.equal(shadow.length, 1, `${label}: one shadow caster draw`);
        assert.equal(color.length, 1, `${label}: one color draw`);
        assert.equal(shadow[0].vao, color[0].vao, `${label}: both passes bind the same vertex array`);
        for (const draw of [shadow[0], color[0]]) {
            assert.deepEqual(bits(draw.positions), bits(mesh.geometry.positions), `${label}: ${draw.shadow ? "shadow" : "color"} positions are the deformed stream`);
        }
        return shadow[0].positions;
    };

    animator.Play("Act", { loop: false });
    animator.Seek(0.5);
    const first = check("first frame");
    assert.notDeepEqual(bits(first), bits(part.positions), "the deformed stream differs from the bind pose");
    animator.Seek(1.25); // bufferSubData path: the next frame re-uploads once, both passes see it.
    const second = check("after seek");
    assert.notDeepEqual(bits(second), bits(first));
    animator.AddClip("Bend").Play("Bend", { loop: false });
    animator.Seek(0.5);
    const bent = check("joint-only clip");
    animator.SetMorphWeight("Smile", 1);
    assert.notDeepEqual(bits(check("SetMorphWeight")), bits(bent));
});
