// Generates a tiny synthetic glTF for the morph-target tests: a 6-vertex skinned strip with two
// joints and two morph targets (one dense, one sparse), with normals, weights animations
// (LINEAR, STEP, CUBICSPLINE) and a joint animation. `morph: false` builds the same model
// without morph targets or weights tracks (the legacy skinned path).
//
//   node 0 "Body"  mesh 0, skin 0 (identity)
//   node 1 "Hip"   joint 0, translation (0, 0.5, 0), child node 2
//   node 2 "Spine" joint 1, translation (0, 1, 0)
//
//   v4 (0,2,0) - v5 (1,2,0)    joint 1 (Spine)
//   v2 (0,1,0) - v3 (1,1,0)    half joint 0, half joint 1
//   v0 (0,0,0) - v1 (1,0,0)    joint 0 (Hip)
//
// Target 0 "Smile" (dense):  ΔP v2 (0.5,0,0), v3 (-0.5,0,0), v4 (0.5,0,0), v5 (0,0,1);
//                            ΔN v4, v5 (0,1,0).
// Target 1 "Blink" (sparse, no bufferView): ΔP v3 (0,-0.5,0), v5 (0,0,0.5); ΔN v5 (1,0,0).
//
// Run directly to write it as a GLB: node test/fixtures/morph-fixture.mjs out.glb
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FLOAT = 5126, UBYTE = 5121, USHORT = 5123;
const S = Math.SQRT1_2;

export function BuildMorphFixture({ morph = true } = {}) {
    const chunks = [];
    const bufferViews = [];
    const accessors = [];
    let byteLength = 0;
    const view = (typed, target) => {
        const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
        chunks.push({ offset: byteLength, bytes });
        bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
        byteLength += Math.ceil(bytes.byteLength / 4) * 4;
        return bufferViews.length - 1;
    };
    const accessor = (typed, componentType, type, count, extra = {}) => {
        accessors.push({ bufferView: view(typed), componentType, type, count, ...extra });
        return accessors.length - 1;
    };
    const vec3 = values => accessor(new Float32Array(values), FLOAT, "VEC3", values.length / 3);

    const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 2, 0, 1, 2, 0];
    const POSITION = vec3(positions);
    accessors[POSITION].min = [0, 0, 0];
    accessors[POSITION].max = [1, 2, 0];
    const NORMAL = vec3(Array.from({ length: 6 }, () => [0, 0, 1]).flat());
    const JOINTS_0 = accessor(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), UBYTE, "VEC4", 6);
    const WEIGHTS_0 = accessor(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), FLOAT, "VEC4", 6);
    const indices = accessor(new Uint16Array([0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4]), USHORT, "SCALAR", 12);
    const inverseBindMatrices = accessor(new Float32Array([
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.5, 0, 1,
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.5, 0, 1,
    ]), FLOAT, "MAT4", 2);

    const primitive = { attributes: { POSITION, NORMAL, JOINTS_0, WEIGHTS_0 }, indices };
    const mesh = { name: "Strip", primitives: [primitive] };
    if (morph) {
        const smile = {
            POSITION: vec3([0, 0, 0, 0, 0, 0, 0.5, 0, 0, -0.5, 0, 0, 0.5, 0, 0, 0, 0, 1]),
            NORMAL: vec3([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0]),
        };
        const sparse = (vertices, values) => ({
            count: vertices.length,
            indices: { bufferView: view(new Uint8Array(vertices)), componentType: UBYTE },
            values: { bufferView: view(new Float32Array(values)) },
        });
        accessors.push({ componentType: FLOAT, type: "VEC3", count: 6, sparse: sparse([3, 5], [0, -0.5, 0, 0, 0, 0.5]) });
        const blinkPosition = accessors.length - 1;
        accessors.push({ componentType: FLOAT, type: "VEC3", count: 6, sparse: sparse([5], [1, 0, 0]) });
        primitive.targets = [smile, { POSITION: blinkPosition, NORMAL: accessors.length - 1 }];
        mesh.weights = [0, 0];
        mesh.extras = { targetNames: ["Smile", "Blink"] };
    }

    const scalar = values => accessor(new Float32Array(values), FLOAT, "SCALAR", values.length);
    const animations = [];
    const bendTimes = scalar([0, 1]);
    const bendValues = accessor(new Float32Array([0, 0, 0, 1, 0, 0, S, S]), FLOAT, "VEC4", 2);
    const bend = { sampler: 0, target: { node: 2, path: "rotation" } };
    animations.push({ name: "Bend", channels: [bend], samplers: [{ input: bendTimes, output: bendValues, interpolation: "LINEAR" }] });
    if (morph) {
        const faceTimes = scalar([0, 1, 2]);
        const weights = (values, interpolation = "LINEAR", input = faceTimes) => ({
            input, interpolation, output: accessor(new Float32Array(values), FLOAT, "SCALAR", values.length),
        });
        const face = weights([0, 0, 1, 0.5, 0, 1]);
        const channel = { sampler: 0, target: { node: 0, path: "weights" } };
        animations.push({ name: "Face", channels: [channel], samplers: [face] });
        animations.push({ name: "FaceStep", channels: [channel], samplers: [weights([0, 0, 1, 0.5, 0, 1], "STEP")] });
        // CUBICSPLINE: per key in-tangents (2), values (2), out-tangents (2).
        animations.push({
            name: "FaceCubic", channels: [channel],
            samplers: [weights([0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0], "CUBICSPLINE", scalar([0, 1]))],
        });
        animations.push({
            name: "Act",
            channels: [{ ...bend }, { sampler: 1, target: { node: 0, path: "weights" } }],
            samplers: [{ input: bendTimes, output: bendValues, interpolation: "LINEAR" }, face],
        });
    }

    const buffer = new Uint8Array(byteLength);
    for (const chunk of chunks) buffer.set(chunk.bytes, chunk.offset);
    const gltf = {
        asset: { version: "2.0", generator: "GameForgeJS morph fixture" },
        scene: 0,
        scenes: [{ nodes: [0, 1] }],
        nodes: [
            { name: "Body", mesh: 0, skin: 0 },
            { name: "Hip", translation: [0, 0.5, 0], children: [2] },
            { name: "Spine", translation: [0, 1, 0] },
        ],
        meshes: [mesh],
        skins: [{ joints: [1, 2], inverseBindMatrices, skeleton: 1 }],
        animations,
        accessors,
        bufferViews,
        buffers: [{ byteLength }],
    };
    return { gltf, buffer: buffer.buffer };
}

/** Packs a fixture as a GLB (JSON chunk + BIN chunk). */
export function ToGLB({ gltf, buffer }) {
    const json = new TextEncoder().encode(JSON.stringify(gltf));
    const jsonLength = Math.ceil(json.length / 4) * 4;
    const binLength = Math.ceil(buffer.byteLength / 4) * 4;
    const glb = new Uint8Array(12 + 8 + jsonLength + 8 + binLength);
    const data = new DataView(glb.buffer);
    data.setUint32(0, 0x46546C67, true);
    data.setUint32(4, 2, true);
    data.setUint32(8, glb.length, true);
    data.setUint32(12, jsonLength, true);
    data.setUint32(16, 0x4E4F534A, true);
    glb.fill(0x20, 20, 20 + jsonLength);
    glb.set(json, 20);
    data.setUint32(20 + jsonLength, binLength, true);
    data.setUint32(24 + jsonLength, 0x004E4942, true);
    glb.set(new Uint8Array(buffer), 28 + jsonLength);
    return glb;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const out = process.argv[2] ?? "morph-fixture.glb";
    writeFileSync(out, ToGLB(BuildMorphFixture({ morph: !process.argv.includes("--no-morph") })));
    console.log(`wrote ${out}`);
}
