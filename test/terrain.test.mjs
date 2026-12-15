// SC1-07: the canonical Terrain3D node. Heights from `data` sidecars (16-bit PNG or Float32),
// chunked meshes, bilinear HeightAt / NormalAt, Raycast, SetHeights and SetWeights by region, the splat material
// (GF_SPLAT over the lit program) and the scene pipeline (SceneDocument -> SceneManifest3D).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import {
    Terrain3D, TerrainMaterial, TERRAIN_NODE_TYPE, TERRAIN_COMPONENT, SceneManifest3D, WebGL3DRenderer, Scene3D,
    PerspectiveCamera, DirectionalLight, Transform3D, StandardMaterial, Mesh, PrimitiveMesh, BuiltinShaders,
} from "../src/3d/index.js";
import { SplatFragment } from "../src/3d/Render3D/Shader/SplatVariant.js";
import { PbrFragment, WetFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";
import { AssetManager, PngDecoder, SceneComponents, SceneDocument, SceneNodeTypes } from "../src/core/index.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

/* Fixtures ---------------------------------------------------------------------------------- */

/** A deterministic 0..1 value per integer cell (no transcendental functions: same bits everywhere). */
function hash01(i, j) {
    let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h ^= h >>> 12;
    return (h >>> 0) / 4294967295;
}

/** A side x side map from f(u, v) on 0..1. */
function map(side, f) {
    const data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = f(i / (side - 1), j / (side - 1), i, j);
    return { width: side, height: side, data };
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = bytes => { let c = 0xffffffff; for (const byte of bytes) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, body) {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0); out.write(type, 4, "latin1"); Buffer.from(body).copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
}
/** An unfiltered PNG: 16-bit gray or 8-bit RGBA samples. */
function png({ width, height, channels, bitDepth, samples }) {
    const stride = width * channels * (bitDepth / 8);
    const raw = Buffer.alloc(height * (stride + 1));
    samples.forEach((value, index) => {
        const row = Math.floor(index / (width * channels)), offset = row * (stride + 1) + 1 + (index % (width * channels)) * (bitDepth / 8);
        if (bitDepth === 16) raw.writeUInt16BE(value, offset); else raw[offset] = value;
    });
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = bitDepth; header[9] = { 1: 0, 4: 6 }[channels];
    return new Uint8Array(Buffer.concat([Buffer.from(PngDecoder.SIGNATURE), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

/** The reference bilinear height (Float64), independent of Terrain3D. */
function reference(heights, size, scale, x, z) {
    const { width, height, data } = heights;
    const fx = Math.min(width - 1, Math.max(0, (x / size[0] + 0.5) * (width - 1)));
    const fz = Math.min(height - 1, Math.max(0, (z / size[1] + 0.5) * (height - 1)));
    const i = Math.min(width - 2, Math.floor(fx)), j = Math.min(height - 2, Math.floor(fz)), tx = fx - i, tz = fz - j;
    const at = (a, b) => data[b * width + a];
    return ((at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - tz) + (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * tz) * scale;
}

/** A seeded point sequence (LCG). */
function points(count, seed = 7) {
    let state = seed >>> 0;
    const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
    return Array.from({ length: count }, () => [next(), next()]);
}

/** sha256 of the 257² hash map's chunk positions (Float32 products only: the same bits on every platform). */
const PINNED_HASH = "bad0e8c10888d539bd9ca78009996b0966080e6ae8fbabed497bc8641482815f";

const positionsHash = terrain => {
    const hash = createHash("sha256");
    for (const mesh of terrain.meshes) hash.update(Buffer.from(mesh.geometry.positions.buffer));
    return hash.digest("hex");
};

/* Schema and node type ------------------------------------------------------------------------ */

test("Terrain3D: the Terrain component schema is in the SceneComponents format and resolves like it", () => {
    assert.equal(TERRAIN_NODE_TYPE, "Terrain3D");
    assert.equal(TERRAIN_COMPONENT, "Terrain");
    assert.equal(Terrain3D.schema.label, "Terrain");
    const keys = Terrain3D.schema.fields.map(field => field.key);
    assert.deepEqual(keys, ["heightmap", "size", "heightScale", "resolution", "chunkSize", "splat", "layers", "castShadow", "receiveShadow",
        "heightBlend", "antiTiling", "hexScale", "detailFade", "triplanarSharpness", "layerAnisotropy", "modifiers", "generator",
        "wetness", "puddleMask", "puddleScale", "wetBand", "wetBandHeight", "wetDarken", "wetRoughness", "wetBreakup", "wetSources"]);
    for (const field of Terrain3D.schema.fields) {
        assert.equal(typeof field.type, "string");
        assert.ok(Object.isFrozen(field));
        assert.equal(typeof field.description, "string");
    }
    assert.equal(Terrain3D.schema.fields.find(field => field.key === "heightmap").resource, "data");
    const resolved = Terrain3D.Resolve({ heightScale: -4, chunkSize: 1000, extra: 1 });
    assert.equal(resolved.heightScale, 0);
    assert.equal(resolved.chunkSize, 255);
    assert.equal(resolved.extra, 1, "unknown keys are kept");
    assert.deepEqual(resolved.size, [64, 64]);
    assert.deepEqual(Terrain3D.Resolve(), SceneComponents.ResolveFields(Terrain3D.schema.fields, {}));
    // The canonical node type creates a node with the component (all defaults).
    assert.deepEqual(SceneNodeTypes.Components("Terrain3D"), { Terrain: {} });
    assert.equal(SceneNodeTypes.Info("Terrain3D").category, "world");
});

/* Heights --------------------------------------------------------------------------------------- */

test("Terrain3D.Heights: a 16-bit PNG keeps 65,536 levels; Float32 bytes are little-endian; a raw map must be square", async () => {
    const samples = Array.from({ length: 256 * 256 }, (_, index) => index);
    const decoded = await PngDecoder.Decode(png({ width: 256, height: 256, channels: 1, bitDepth: 16, samples }));
    const heights = Terrain3D.Heights(decoded);
    assert.equal(heights.width, 256);
    assert.equal(new Set(heights.data).size, 65536, "every level is a distinct height");
    assert.equal(heights.data[0], 0);
    assert.equal(heights.data[65535], 1);
    assert.equal(heights.data[12345], Math.fround(12345 / 65535));

    const bytes = new ArrayBuffer(9 * 4), view = new DataView(bytes);
    for (let index = 0; index < 9; index++) view.setFloat32(index * 4, index * 0.25 - 1, true);
    const raw = Terrain3D.Heights(bytes);
    assert.deepEqual([raw.width, raw.height], [3, 3]);
    assert.deepEqual([...raw.data], Array.from({ length: 9 }, (_, index) => index * 0.25 - 1));
    assert.throws(() => Terrain3D.Heights(new ArrayBuffer(8 * 4)), /must be square/);
    assert.throws(() => Terrain3D.Heights(new ArrayBuffer(10)), /whole number/);
    assert.throws(() => Terrain3D.Heights("nope"), TypeError);
    assert.throws(() => Terrain3D.Heights({ width: 1, height: 1, data: new Float32Array(1) }), /2 x 2/);
});

/* Mesh ---------------------------------------------------------------------------------------- */

test("Terrain3D: a 257² hash map builds deterministic chunks (16 of 64²) whose shared edges match", () => {
    const heights = map(257, (u, v, i, j) => hash01(i, j));
    const build = () => Terrain3D.FromData(heights, { size: [128, 128], heightScale: 20, chunkSize: 64 });
    const a = build(), b = build();
    assert.equal(a.meshes.length, 16);
    assert.equal(positionsHash(a), positionsHash(b));
    assert.equal(positionsHash(a), PINNED_HASH, "same bits as when this test was written");
    const vertices = a.meshes.reduce((sum, mesh) => sum + mesh.geometry.vertexCount, 0);
    const triangles = a.meshes.reduce((sum, mesh) => sum + mesh.geometry.indices.length / 3, 0);
    assert.equal(vertices, 16 * 65 * 65);
    assert.equal(triangles, 256 * 256 * 2);
    for (const mesh of a.meshes) {
        assert.ok(mesh.geometry.indices instanceof Uint16Array);
        assert.equal(mesh.transform, a.transform, "every chunk follows the node's transform");
        assert.equal(mesh.material, a.material);
        for (let vertex = 0; vertex < mesh.geometry.vertexCount; vertex++) {
            const n = mesh.geometry.normals.subarray(vertex * 3, vertex * 3 + 3);
            assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-5 && n[1] > 0);
        }
    }
    // Chunk (0,0) and (1,0) share the column x = i 64: same positions and normals there.
    const [first, second] = a.chunks;
    for (let row = 0; row <= 64; row++) {
        const left = row * 65 + 64, right = row * 65;
        assert.deepEqual([...first.mesh.geometry.positions.subarray(left * 3, left * 3 + 3)], [...second.mesh.geometry.positions.subarray(right * 3, right * 3 + 3)]);
        assert.deepEqual([...first.mesh.geometry.normals.subarray(left * 3, left * 3 + 3)], [...second.mesh.geometry.normals.subarray(right * 3, right * 3 + 3)]);
    }
    // Every sample is a vertex at its height.
    const sample = a.chunks[5];
    const at = (i, j) => sample.mesh.geometry.positions[((j - sample.j0) * 65 + (i - sample.i0)) * 3 + 1];
    assert.equal(at(70, 80), Math.fround(Math.fround(hash01(70, 80)) * 20));
    // Odd sizes: the last chunk row and column are shorter.
    const odd = Terrain3D.FromData(map(100, () => 0), { chunkSize: 32 });
    assert.equal(odd.meshes.length, 16);
    assert.equal(odd.chunks.at(-1).i1 - odd.chunks.at(-1).i0, 99 - 96);
});

test("Terrain3D.HeightAt: bilinear between samples; error vs an analytic function", () => {
    const size = [128, 96], scale = 24;
    // A bilinear function is reproduced exactly (up to Float32 storage of the samples).
    const bilinear = (u, v) => 0.2 + 0.3 * u + 0.25 * v + 0.2 * u * v;
    const flat = Terrain3D.FromData(map(257, bilinear), { size, heightScale: scale });
    let exact = 0;
    for (const [s, t] of points(2000)) {
        const x = (s - 0.5) * size[0], z = (t - 0.5) * size[1];
        exact = Math.max(exact, Math.abs(flat.HeightAt(x, z) - bilinear(s, t) * scale));
    }
    assert.ok(exact < 1e-4, `bilinear field error ${exact}`);

    // A smooth field: the error is the interpolation error, bounded by h²/8 max|f''|.
    const f = (u, v) => 0.5 + 0.25 * Math.sin(u * 2 * Math.PI) * Math.cos(v * 3 * Math.PI);
    const hashed = map(257, (u, v, i, j) => hash01(i, j));
    const smooth = Terrain3D.FromData(map(257, f), { size, heightScale: scale });
    const noisy = Terrain3D.FromData(hashed, { size, heightScale: scale });
    let analytic = 0, bilinearError = 0;
    for (const [s, t] of points(5000, 11)) {
        const x = (s - 0.5) * size[0], z = (t - 0.5) * size[1];
        analytic = Math.max(analytic, Math.abs(smooth.HeightAt(x, z) - f(s, t) * scale));
        bilinearError = Math.max(bilinearError, Math.abs(noisy.HeightAt(x, z) - reference(hashed, size, scale, x, z)));
    }
    const h = 1 / 256, bound = (h * h / 8) * (0.25 * (2 * Math.PI) ** 2 + 0.25 * (3 * Math.PI) ** 2) * scale;
    assert.ok(analytic <= bound, `analytic error ${analytic} > bound ${bound}`);
    assert.ok(bilinearError < 1e-4, `HeightAt vs reference bilinear: ${bilinearError}`);
    console.log(`  HeightAt max error: bilinear field ${exact.toExponential(2)}, reference bilinear ${bilinearError.toExponential(2)}, smooth field ${analytic.toExponential(2)} (bound ${bound.toExponential(2)})`);
    // At the samples HeightAt is the sample; outside it clamps to the edge.
    assert.equal(smooth.HeightAt(-64, -48), Math.fround(f(0, 0)) * scale);
    assert.equal(smooth.HeightAt(-1000, -1000), smooth.HeightAt(-64, -48));
});

test("Terrain3D.NormalAt: unit, continuous, close to the analytic normal of a smooth field", () => {
    const size = [128, 128], scale = 16;
    const f = (u, v) => 0.5 + 0.2 * Math.sin(u * 2 * Math.PI) * Math.sin(v * 2 * Math.PI);
    const terrain = Terrain3D.FromData(map(257, f), { size, heightScale: scale });
    let worst = 0;
    for (const [s, t] of points(3000, 5)) {
        const x = (s - 0.5) * size[0], z = (t - 0.5) * size[1];
        const dfdx = 0.2 * 2 * Math.PI * Math.cos(s * 2 * Math.PI) * Math.sin(t * 2 * Math.PI) * scale / size[0];
        const dfdz = 0.2 * 2 * Math.PI * Math.sin(s * 2 * Math.PI) * Math.cos(t * 2 * Math.PI) * scale / size[1];
        const expected = [-dfdx, 1, -dfdz].map(value => value / Math.hypot(dfdx, 1, dfdz));
        const normal = terrain.NormalAt(x, z);
        assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-9);
        const cos = Math.min(1, normal.reduce((sum, value, k) => sum + value * expected[k], 0));
        worst = Math.max(worst, Math.acos(cos));
    }
    console.log(`  NormalAt max angle vs analytic: ${(worst * 180 / Math.PI).toFixed(4)}°`);
    assert.ok(worst < 0.2 * Math.PI / 180, `normal error ${worst} rad`);
    // A plane tilted 30° along x has that normal everywhere.
    const tilt = Math.tan(Math.PI / 6);
    const slope = Terrain3D.FromData(map(33, u => u * tilt * 32 / 10), { size: [32, 32], heightScale: 10 });
    const n = slope.NormalAt(3.3, -7.1);
    assert.ok(Math.abs(n[0] + 0.5) < 1e-6 && Math.abs(n[1] - Math.cos(Math.PI / 6)) < 1e-6 && Math.abs(n[2]) < 1e-9, String(n));
});

test("Terrain3D: queries follow the node transform (position, yaw, scale)", () => {
    const heights = map(65, (u, v) => 0.5 + 0.3 * u - 0.2 * v);
    const plain = Terrain3D.FromData(heights, { size: [32, 32], heightScale: 10 });
    const transform = new Transform3D({ position: [100, 5, -40], rotation: [0, Math.PI / 2, 0], scale: [2, 3, 2] });
    const moved = Terrain3D.FromData(heights, { size: [32, 32], heightScale: 10, transform });
    for (const [s, t] of points(200, 3)) {
        const lx = (s - 0.5) * 32, lz = (t - 0.5) * 32;
        // Yaw 90°: local (x, z) -> world (z, -x), scaled by 2, then moved.
        const wx = 100 + 2 * lz, wz = -40 - 2 * lx;
        assert.ok(Math.abs(moved.HeightAt(wx, wz) - (5 + 3 * plain.HeightAt(lx, lz))) < 1e-4);
        assert.ok(moved.Contains(wx, wz));
        const local = moved.ToLocal(wx, wz);
        assert.ok(Math.abs(local[0] - lx) < 1e-4 && Math.abs(local[1] - lz) < 1e-4);
        const hit = moved.Raycast([wx, 500, wz], [0, -1, 0]);
        assert.ok(hit && Math.abs(hit.point[1] - moved.HeightAt(wx, wz)) < 1e-4);
        assert.ok(Math.abs(hit.uv[0] - s) < 1e-6 && Math.abs(hit.uv[1] - t) < 1e-6);
    }
    assert.equal(moved.Contains(0, 0), false);
});

test("Terrain3D.Raycast: hits lie on the HeightAt surface; misses are null", () => {
    const size = [128, 128];
    const terrain = Terrain3D.FromData(map(129, (u, v, i, j) => 0.3 + 0.4 * hash01(i, j) * 0.25 + 0.2 * Math.sin(u * 6)), { size, heightScale: 20 });
    let worst = 0, hits = 0;
    for (const [s, t] of points(500, 9)) {
        const origin = [(s - 0.5) * 200, 60, (t - 0.5) * 200];
        const target = [(t - 0.5) * 100, 0, (s - 0.5) * 100];
        const direction = target.map((value, k) => value - origin[k]);
        const hit = terrain.Raycast(origin, direction);
        if (!hit) continue;
        hits++;
        worst = Math.max(worst, Math.abs(hit.point[1] - terrain.HeightAt(hit.point[0], hit.point[2])));
        // The hit is on the ray, at `distance` from the origin.
        const length = Math.hypot(...direction);
        hit.point.forEach((value, k) => assert.ok(Math.abs(value - (origin[k] + direction[k] / length * hit.distance)) < 1e-4));
        // Nothing nearer: the surface is below the ray before the hit.
        for (let k = 1; k < 20; k++) {
            const p = origin.map((value, axis) => value + direction[axis] / length * hit.distance * k / 20);
            assert.ok(p[1] >= terrain.HeightAt(p[0], p[2]) - 1e-6 || Math.abs(p[0]) > 64 || Math.abs(p[2]) > 64);
        }
    }
    console.log(`  Raycast: ${hits} hits of 500 rays, max |y - HeightAt| ${worst.toExponential(2)}`);
    assert.ok(hits > 300);
    assert.ok(worst < 1e-5, `raycast error ${worst}`);
    assert.equal(terrain.Raycast([0, 100, 0], [0, 1, 0]), null, "pointing away");
    assert.equal(terrain.Raycast([500, 100, 0], [0, -1, 0]), null, "outside the terrain");
    assert.equal(terrain.Raycast([0, 100, 0], [0, -1, 0], 10), null, "beyond maxDistance");
    assert.equal(terrain.Raycast([0, -5, 0], [0, -1, 0]), null, "from below");
    assert.equal(terrain.Raycast([0, -5, 0], [0, 1, 0]), null, "from below, upwards");
});

test("Terrain3D.SetHeights: a region refreshes only its chunks and equals a rebuild", () => {
    const heights = map(257, (u, v, i, j) => hash01(i, j) * 0.2);
    const terrain = Terrain3D.FromData(heights, { size: [128, 128], heightScale: 20, chunkSize: 64 });
    const versions = terrain.meshes.map(mesh => mesh.geometry.version);
    const next = new Float32Array(terrain.heights);
    for (let j = 100; j <= 110; j++) for (let i = 10; i <= 20; i++) next[j * 257 + i] = 0.9;
    const refreshed = terrain.SetHeights(next, { i0: 10, j0: 100, i1: 20, j1: 110 });
    assert.equal(refreshed, 1, "only chunk (0, 1) holds samples 9..21 x 99..111");
    assert.deepEqual(terrain.meshes.map((mesh, index) => mesh.geometry.version - versions[index]).filter(Boolean), [1]);
    const rebuilt = Terrain3D.FromData({ width: 257, height: 257, data: next }, { size: [128, 128], heightScale: 20, chunkSize: 64 });
    assert.equal(positionsHash(terrain), positionsHash(rebuilt));
    terrain.meshes.forEach((mesh, index) => assert.deepEqual(mesh.geometry.normals, rebuilt.meshes[index].geometry.normals));
    assert.ok(Math.abs(terrain.HeightAt(-64 + 15 * 0.5, -64 + 105 * 0.5) - 18) < 1e-5);
    assert.deepEqual(terrain.range, rebuilt.range);
    assert.throws(() => terrain.SetHeights(new Float32Array(4)), RangeError);
});

test("Terrain3D.SetWeights: a region refreshes only its chunks' colours and equals a rebuild", () => {
    const heights = map(257, (u, v, i, j) => hash01(i, j) * 0.2);
    const settings = { size: [128, 128], heightScale: 20, chunkSize: 64 };
    const terrain = Terrain3D.FromData(heights, settings);
    const versions = terrain.meshes.map(mesh => mesh.geometry.version);
    const data = new Uint8Array(257 * 257 * 4);
    for (let index = 0; index < 257 * 257; index++) data[index * 4] = 255;
    for (let j = 100; j <= 110; j++) for (let i = 10; i <= 20; i++) data.set([0, 0, 255, 0], (j * 257 + i) * 4);
    const splat = { width: 257, height: 257, channels: 4, bitDepth: 8, data };
    const refreshed = terrain.SetWeights(splat, { i0: 10, j0: 100, i1: 20, j1: 110 });
    assert.equal(refreshed, 1, "only chunk (0, 1) holds samples 10..20 x 100..110");
    assert.deepEqual(terrain.meshes.map((mesh, index) => mesh.geometry.version - versions[index]).filter(Boolean), [1]);
    const rebuilt = Terrain3D.FromData(heights, { ...settings, splat });
    assert.deepEqual(terrain.weights, rebuilt.weights);
    terrain.meshes.forEach((mesh, index) => assert.deepEqual(mesh.geometry.colors, rebuilt.meshes[index].geometry.colors));
    assert.deepEqual([...terrain.weights.subarray((105 * 257 + 15) * 4, (105 * 257 + 15) * 4 + 4)], [0, 0, 1, 0]);
    // Another size is resampled whole; null is layer 0 everywhere.
    assert.equal(terrain.SetWeights({ width: 2, height: 2, channels: 4, bitDepth: 8, data: new Uint8Array(16).fill(0).map((_, k) => (k % 4 === 1 ? 255 : 0)) }), terrain.chunks.length);
    assert.deepEqual([...terrain.weights.subarray(0, 4)], [0, 1, 0, 0]);
    terrain.SetWeights(null);
    assert.deepEqual(terrain.weights, Terrain3D.FromData(heights, settings).weights);
});

/* Material and renderer ------------------------------------------------------------------------- */

function TracingGL() {
    const gl = RecordingGL();
    const sources = [];
    return new Proxy(gl, {
        get(target, key) {
            if (key === "sources") return sources;
            if (key === "shaderSource") return (_, source) => sources.push(source);
            return target[key];
        },
    });
}

function render(meshes, view = { position: [0, 40, 70], target: [0, 0, 0], far: 400 }) {
    const gl = TracingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35] }));
    for (const mesh of meshes) scene.Add(mesh);
    const camera = new PerspectiveCamera({ ...view, aspect: 16 / 9 });
    renderer.Render(scene, camera);
    return { gl, renderer, scene, camera };
}

test("TerrainMaterial: GGX, four layers at most, values clamped", () => {
    const material = new TerrainMaterial({ layers: [{ color: [1, 0, 0], roughness: 5 }, { metallic: -1 }, {}, {}, { color: [0, 0, 1] }] });
    assert.equal(material.brdf, "ggx");
    assert.equal(material.type, "standard");
    assert.equal(material.vertexColors, true);
    assert.equal(material.splatLayers.length, 4);
    assert.deepEqual([...material.splatColors.subarray(0, 4)], [1, 0, 0, 1]);
    assert.equal(material.splatMetallic[1], 0);
    assert.deepEqual([...material.splatTiling], [0, 0, 0, 0], "no maps: no tiling");
    const map = { isTexture: true };
    assert.equal(new TerrainMaterial({ layers: [{ tiling: 8 }], textures: [map] }).splatTiling[0], 8);
});

test("GF_SPLAT: terrain chunks draw with the splat variant; a scene without a terrain compiles no new program", () => {
    const terrain = Terrain3D.FromData(map(129, (u, v, i, j) => hash01(i, j) * 0.1), { size: [128, 128], heightScale: 10, chunkSize: 32 });
    // A view into one corner: only some chunks are in the frustum.
    const { gl, renderer } = render(terrain.meshes, { position: [-70, 12, -70], target: [-40, 0, -40], far: 60 });
    const splat = gl.sources.filter(source => source.includes("#define GF_SPLAT\n"));
    assert.equal(splat.length, 2, "one vertex + one fragment program");
    const fragment = splat.find(source => source.includes("gfSplat("));
    assert.ok(fragment.includes("#define GF_PBR") && fragment.includes("#define GF_VERTEX_COLOR"));
    assert.ok(fragment.includes("gfLightingPbr("), "GGX lighting");
    // Draws = visible chunks.
    const visible = renderer.stats.visible;
    assert.ok(visible > 0 && visible < 16, `visible chunks ${visible}`);
    assert.equal(renderer.stats.drawCalls, visible);

    // Without a terrain: the same programs as before (no GF_SPLAT, no gfSplat anywhere).
    const plain = render([new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial({ brdf: "ggx" }) })]);
    assert.ok(plain.gl.sources.every(source => !source.includes("GF_SPLAT") && !source.includes("gfSplat")));
});

test("SplatFragment: applies on the legacy, GF_PBR, GF_IBL and GF_WET fragments; refuses a foreign one", () => {
    const fragment = BuiltinShaders.standard.fragment;
    const pbr = PbrFragment(fragment);
    const variants = { legacy: fragment, pbr, ibl: IblFragment(pbr), wet: WetFragment(pbr), iblWet: WetFragment(IblFragment(pbr)) };
    for (const [name, source] of Object.entries(variants)) {
        assert.ok(source, name);
        const splat = SplatFragment(source);
        assert.ok(splat, `${name} has the splat edit points`);
        assert.ok(splat.includes("gfSplat(vInstanceColor)") && splat.includes("roughness = clamp(gfSplatRoughness"), name);
        assert.equal(SplatFragment(splat), null, "applied once");
    }
    assert.ok(SplatFragment(variants.wet).indexOf("metallic = gfSplatMetallic") < SplatFragment(variants.wet).indexOf("GF_WET: wet surface"), "wetness still applies on top");
    assert.equal(SplatFragment("#version 300 es\nvoid main() {}"), null);
});

/* Scene pipeline -------------------------------------------------------------------------------- */

function terrainScene(component) {
    return {
        format: "gameforgejs.scene", version: 1, id: "valley", dimension: "3d", name: "Valley",
        nodes: [
            { id: "sun", type: "Light3D", components: { Light: { type: "directional" } } },
            { id: "ground", type: "Terrain3D", name: "Ground", transform: { position: [10, 0, 0] }, components: { Terrain: component } },
        ],
    };
}

test("SceneDocument + SceneManifest3D: a Terrain3D node builds its terrain from resources.json data", async () => {
    const manager = new AssetManager({ shared: false });
    const samples = Array.from({ length: 33 * 33 }, (_, index) => (index * 37) % 65536);
    manager.data.valley_height = await PngDecoder.Decode(png({ width: 33, height: 33, channels: 1, bitDepth: 16, samples }));
    manager.data.valley_splat = await PngDecoder.Decode(png({ width: 2, height: 2, channels: 4, bitDepth: 8, samples: [0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0] }));
    const document = new SceneDocument(terrainScene({ heightmap: "valley_height", splat: "valley_splat", size: [32, 32], heightScale: 8, chunkSize: 16 }));
    const manifest = document.ToManifest3D();
    const object = manifest.objects.find(item => item.id === "ground");
    assert.equal(object.nodeType, "Terrain3D");
    assert.deepEqual(object.components, { Terrain: { heightmap: "valley_height", splat: "valley_splat", size: [32, 32], heightScale: 8, chunkSize: 16 } });
    const { scene, nodes } = SceneManifest3D.Create(manifest, { assets: manager });
    const node = nodes.get("ground");
    assert.equal(node.meshes.length, 4);
    assert.ok(node.terrain instanceof Terrain3D);
    assert.equal(node.terrain.transform, node.root);
    for (const mesh of node.meshes) assert.ok(scene.objects.includes(mesh));
    // Heights from the PNG16, moved by the node.
    assert.ok(Math.abs(node.terrain.HeightAt(10 - 16, -16) - (samples[0] / 65535) * 8) < 1e-6);
    assert.ok(Math.abs(node.terrain.HeightAt(10 + 16, 16) - (samples.at(-1) / 65535) * 8) < 1e-6);
    // Splat: layer 1 everywhere.
    assert.deepEqual([...node.meshes[0].geometry.colors.subarray(0, 4)], [0, 1, 0, 0]);
});

test("SceneManifest3D: a terrain's missing heightmap throws for games and is pending for a lenient resolver", () => {
    const manifest = new SceneDocument(terrainScene({ heightmap: "missing" })).ToManifest3D();
    assert.throws(() => SceneManifest3D.Create(manifest, { assets: new AssetManager({ shared: false }) }), /terrain heightmap "missing" is not loaded/);
    const lenient = { ...SceneManifest3D.Assets(new AssetManager({ shared: false })), lenient: true };
    const { nodes } = SceneManifest3D.Create(manifest, { assets: lenient });
    assert.equal(nodes.get("ground").pending, true);
    assert.equal(nodes.get("ground").meshes.length, 0);
    // No heightmap: a flat terrain of `resolution`² samples.
    const flat = SceneManifest3D.Create(new SceneDocument(terrainScene({ resolution: 17, chunkSize: 8 })).ToManifest3D(), { assets: new AssetManager({ shared: false }) });
    assert.equal(flat.nodes.get("ground").meshes.length, 4);
    assert.equal(flat.nodes.get("ground").terrain.HeightAt(3, 3), 0);
});

test("SceneDocument: a scene without Terrain3D nodes gives the same manifest as before", () => {
    const scene = { format: "gameforgejs.scene", version: 1, id: "s", dimension: "3d", nodes: [
        { id: "box", type: "MeshInstance3D", components: { Mesh: { type: "cube" } } },
        { id: "group", type: "Node3D" },
    ] };
    const manifest = new SceneDocument(scene).ToManifest3D();
    assert.deepEqual(manifest.objects.map(object => Object.keys(object)), [["id", "name", "primitive", "transform"]]);
});
