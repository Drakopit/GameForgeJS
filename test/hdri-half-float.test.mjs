// HDRI half-float overflow: an HDRI texel brighter than the half-float maximum (65504), e.g. the
// sun of a real panorama (1e5..1e6), became +Infinity in the RGBA16F sky / IBL source texture, and
// Infinity x 0 (volumetric fog's transmittance, a black filter tap) turned the sun into a NaN
// (cyan) blob. HDR data is clamped to HALF_FLOAT_SAFE_MAX at upload; an HDRI under the limit
// uploads the very same array (frames unchanged).
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, Sky, EnvironmentLight, DecodeRadiance, ClampHalfFloat, HALF_FLOAT_SAFE_MAX,
    Mesh, PrimitiveMesh, StandardMaterial,
} from "../src/3d/index.js";
import { LoggingGL } from "./support/LegacyScene.mjs";
import { GenerateHdr } from "./fixtures/hdr-fixture.mjs";

/** IEEE half-float conversion (round to nearest, overflow to Infinity), as the GPU does on upload. */
function toHalf(value) {
    const f32 = new Float32Array([value]), bits = new Uint32Array(f32.buffer)[0];
    const sign = (bits >>> 16) & 0x8000, exponent = ((bits >>> 23) & 0xff) - 127 + 15, mantissa = bits & 0x7fffff;
    if (((bits >>> 23) & 0xff) === 0xff) return sign | 0x7c00 | (mantissa ? 0x200 : 0);
    if (exponent >= 0x1f) return sign | 0x7c00;
    if (exponent <= 0) return sign; // (subnormals: not needed here)
    let half = sign | (exponent << 10) | (mantissa >>> 13);
    if (mantissa & 0x1000) half++; // round (may carry into Infinity)
    return half;
}
const halfIsFinite = bits => (bits & 0x7c00) !== 0x7c00;

/** A 16 x 8 panorama with a 1e6 "sun" texel (row 2, column 5) over the fixture's sky. */
const SUN = { x: 5, y: 2 };
const sunHdr = () => GenerateHdr({ pixel: (u, v) => (Math.floor(u * 16) === SUN.x && Math.floor(v * 8) === SUN.y ? [1e6, 9e5, 7e5] : v < 0.5 ? [4 - 6 * v, 2.5 - 3 * v, 1 + u] : [0.05, 0.08, 0.3]) });

/** Renders `scene` once (HDR target) and returns every HDR array uploaded with texImage2D. */
function uploads(build) {
    const gl = LoggingGL();
    const arrays = [];
    gl.texImage2D = (...args) => { gl.log.push("texImage2D"); if (ArrayBuffer.isView(args[8])) arrays.push({ type: args[7], data: args[8] }); };
    const canvas = { width: 320, height: 180, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null, hdr: true, outputTransform: "aces-fit-srgb" });
    const scene = new Scene3D();
    const camera = new PerspectiveCamera({ fov: 60, aspect: 16 / 9, near: 0.1, far: 100 });
    build(scene);
    renderer.Render(scene, camera);
    renderer.Dispose();
    return arrays.filter(entry => entry.type === "FLOAT" || entry.type === "HALF_FLOAT");
}

test("DecodeRadiance keeps the 1e6 texel; ClampHalfFloat clamps it (copy) and leaves the rest bit for bit", () => {
    const image = DecodeRadiance(sunHdr());
    const i = (SUN.y * image.width + SUN.x) * 4;
    assert.ok(image.data[i] > 9e5 && image.data[i] <= 1e6, `decoded sun ${image.data[i]}`);
    assert.equal(halfIsFinite(toHalf(image.data[i])), false, "as uploaded before the fix: Infinity");
    const safe = ClampHalfFloat(image.data);
    assert.notEqual(safe, image.data, "a copy: the decoded data is not modified");
    assert.ok(image.data[i] > 9e5);
    assert.deepEqual(Array.from(safe.subarray(i, i + 4)), [HALF_FLOAT_SAFE_MAX, HALF_FLOAT_SAFE_MAX, HALF_FLOAT_SAFE_MAX, 1]);
    for (let k = 0; k < safe.length; k++) {
        assert.ok(halfIsFinite(toHalf(safe[k])), `texel ${k} finite as a half`);
        if (k < i || k >= i + 3) assert.equal(safe[k], image.data[k]);
    }
    assert.ok(HALF_FLOAT_SAFE_MAX < 65504 && halfIsFinite(toHalf(HALF_FLOAT_SAFE_MAX)));
});

test("ClampHalfFloat: data under the limit is returned as is; NaN, -Infinity and half-float Infinity codes are fixed", () => {
    const plain = DecodeRadiance(GenerateHdr());
    assert.equal(ClampHalfFloat(plain.data), plain.data, "under the limit: the same array (identical upload)");
    const edge = new Float32Array([HALF_FLOAT_SAFE_MAX, -HALF_FLOAT_SAFE_MAX, 0, 1]);
    assert.equal(ClampHalfFloat(edge), edge);
    assert.deepEqual(Array.from(ClampHalfFloat(new Float32Array([NaN, -Infinity, Infinity, 2]))), [0, -HALF_FLOAT_SAFE_MAX, HALF_FLOAT_SAFE_MAX, 2]);
    const halves = new Uint16Array([0x3c00, 0x7bff, 0x7c00, 0xfc00, 0x7e00]);
    const fixed = ClampHalfFloat(halves);
    assert.notEqual(fixed, halves);
    assert.deepEqual(Array.from(fixed), [0x3c00, 0x7bff, 0x7bef, 0xfbef, 0]);
    assert.ok(Array.from(fixed).every(halfIsFinite));
    const finite = new Uint16Array([0x3c00, 0x7bff]);
    assert.equal(ClampHalfFloat(finite), finite);
});

test("the sky panorama and the IBL source upload finite half floats; an HDRI under the limit uploads its own array", () => {
    const sun = DecodeRadiance(sunHdr());
    // The equirect sky.
    const sky = uploads(scene => { scene.sky = new Sky({ type: "equirect", params: { image: sun } }); });
    assert.equal(sky.length, 1);
    assert.ok(sky[0].data.every(value => halfIsFinite(toHalf(value))), "sky panorama: no Infinity after the half conversion");
    assert.notEqual(sky[0].data, sun.data);
    // The IBL prefilter source (an EnvironmentLight from HDR data) — and a ggx mesh so it bakes.
    const ibl = uploads(scene => {
        scene.Add(new Mesh({ geometry: PrimitiveMesh.Sphere(0.5), material: new StandardMaterial({ brdf: "ggx" }) }));
        scene.Add(new EnvironmentLight({ source: sun, size: 16, levels: 3 }));
    });
    assert.ok(ibl.length >= 1);
    for (const entry of ibl) assert.ok(entry.data.every(value => halfIsFinite(toHalf(value))), "IBL source: finite");
    // Under the limit: the decoded array itself is uploaded (byte-identical frames).
    const plain = DecodeRadiance(GenerateHdr());
    const same = uploads(scene => { scene.sky = new Sky({ type: "equirect", params: { image: plain } }); });
    assert.equal(same[0].data, plain.data);
});
