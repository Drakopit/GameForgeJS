// M1: opt-in texture colour space (SRGB8_ALPHA8) and explicit mip levels. Defaults stay the
// exact upload of before (same GL calls, same ledger bytes). Recording WebGL2 stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { Texture } from "../src/3d/Render3D/Texture/Texture.js";
import { ResourceLedger } from "../src/3d/Render3D/Renderer/RenderProfiler.js";
import { ModelMeshFactory } from "../src/3d/Model/ModelMeshFactory.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

const LOGGED = /^(tex|generateMipmap|pixelStorei|bindTexture|createTexture|deleteTexture)/;

/** RecordingGL that also logs texture calls in order as [name, ...args] (attach ledgers to `raw`). */
function TextureGL() {
    const gl = RecordingGL();
    const calls = [];
    return new Proxy(gl, {
        get(target, key) {
            if (key === "calls") return calls;
            if (key === "raw") return gl;
            const value = target[key];
            if (typeof key === "string" && LOGGED.test(key) && typeof value === "function") {
                return (...args) => { calls.push([key, ...args.map(arg => (arg?.kind ? arg.kind : arg))]); return value(...args); };
            }
            return value;
        },
    });
}

const IMAGE = { width: 256, height: 64 };

function upload(options) {
    const gl = TextureGL();
    const ledger = ResourceLedger.Attach(gl.raw);
    const texture = new Texture(IMAGE, options);
    const glTexture = texture.Upload(gl, IMAGE);
    return { gl, ledger, texture, glTexture };
}

/** The upload before M1 (master), as recorded calls. */
const LEGACY_CALLS = [
    ["createTexture"],
    ["bindTexture", "TEXTURE_2D", "createTexture"],
    ["pixelStorei", "UNPACK_FLIP_Y_WEBGL", true],
    ["texImage2D", "TEXTURE_2D", 0, "RGBA", "RGBA", "UNSIGNED_BYTE", IMAGE],
    ["texParameteri", "TEXTURE_2D", "TEXTURE_WRAP_S", "REPEAT"],
    ["texParameteri", "TEXTURE_2D", "TEXTURE_WRAP_T", "REPEAT"],
    ["texParameteri", "TEXTURE_2D", "TEXTURE_MIN_FILTER", "LINEAR_MIPMAP_LINEAR"],
    ["texParameteri", "TEXTURE_2D", "TEXTURE_MAG_FILTER", "LINEAR"],
    ["generateMipmap", "TEXTURE_2D"],
    ["bindTexture", "TEXTURE_2D", null],
];

/** Sum of w*h over a mip chain of `levels` levels. */
function chainTexels(width, height, levels) {
    let sum = 0;
    for (let level = 0; level < levels; level++, width = Math.max(1, width >> 1), height = Math.max(1, height >> 1)) sum += width * height;
    return sum;
}

test("default upload: same GL calls and the same ledger bytes as before", () => {
    for (const options of [undefined, {}, { colorSpace: undefined, mips: undefined }]) {
        const { gl, ledger, texture, glTexture } = upload(options);
        assert.deepEqual(gl.calls, LEGACY_CALLS);
        assert.equal(texture.mipLevels, null);
        const snapshot = ledger.Snapshot();
        assert.equal(snapshot.textures.bytes, Math.round(256 * 64 * 4 * 4 / 3), "level 0 plus the 4/3 mip estimate");
        assert.deepEqual(snapshot.total, { bytes: 87381, peakBytes: 87381 });
        assert.equal(snapshot.uploadBytes, 256 * 64 * 4);
        assert.deepEqual(ledger.Describe(glTexture), { internalFormat: "RGBA", colorSpace: "linear", width: 256, height: 64, levels: 9, bytes: 87381 });
        ledger.Detach();
    }
    // generateMipmaps: false keeps its old (single texImage2D, no generateMipmap) calls too.
    const { gl } = upload({ generateMipmaps: false });
    assert.deepEqual(gl.calls, LEGACY_CALLS.filter(call => call[0] !== "generateMipmap"));
});

test("colorSpace srgb: immutable SRGB8_ALPHA8 storage, level 0 as RGBA / UNSIGNED_BYTE, generated mips", () => {
    const { gl, ledger, texture, glTexture } = upload({ colorSpace: "srgb" });
    const calls = gl.calls.map(call => call[0]);
    assert.ok(!calls.includes("texImage2D"));
    assert.deepEqual(gl.calls.find(call => call[0] === "texStorage2D"), ["texStorage2D", "TEXTURE_2D", 9, "SRGB8_ALPHA8", 256, 64]);
    assert.deepEqual(gl.calls.find(call => call[0] === "texSubImage2D"), ["texSubImage2D", "TEXTURE_2D", 0, 0, 0, "RGBA", "UNSIGNED_BYTE", IMAGE]);
    assert.ok(calls.indexOf("generateMipmap") > calls.indexOf("texSubImage2D"));
    assert.equal(texture.mipLevels, 9);
    const bytes = chainTexels(256, 64, 9) * 4;
    assert.equal(bytes, 87388);
    assert.deepEqual(ledger.Describe(glTexture), { internalFormat: "SRGB8_ALPHA8", colorSpace: "srgb", width: 256, height: 64, levels: 9, bytes });
    assert.equal(ledger.textures.bytes, bytes, "generateMipmap on immutable storage adds nothing");
    assert.equal(ledger.uploadBytes, 256 * 64 * 4, "only level 0 is uploaded");
});

test("colorSpace linear: RGBA8 storage", () => {
    const { gl, ledger, glTexture } = upload({ colorSpace: "linear" });
    assert.deepEqual(gl.calls.find(call => call[0] === "texStorage2D"), ["texStorage2D", "TEXTURE_2D", 9, "RGBA8", 256, 64]);
    assert.equal(ledger.Describe(glTexture).colorSpace, "linear");
});

test("explicit mips: counts, filters and mip-chain bytes", () => {
    const cases = [
        [{ mips: "auto" }, 9],
        [{ mips: "none" }, 1],
        [{ mips: 3 }, 3],
        [{ mips: 99 }, 9],
        [{ colorSpace: "srgb", generateMipmaps: false }, 1],
        [{ colorSpace: "srgb", mips: 4 }, 4],
    ];
    for (const [options, levels] of cases) {
        const { gl, ledger, texture, glTexture } = upload(options);
        assert.equal(texture.mipLevels, levels, JSON.stringify(options));
        assert.equal(gl.calls.find(call => call[0] === "texStorage2D")[2], levels);
        const generated = gl.calls.some(call => call[0] === "generateMipmap");
        assert.equal(generated, levels > 1);
        const minFilter = gl.calls.find(call => call[2] === "TEXTURE_MIN_FILTER")[3];
        assert.equal(minFilter, levels > 1 ? "LINEAR_MIPMAP_LINEAR" : "LINEAR", "one level must not use a mipmap filter");
        const description = ledger.Describe(glTexture);
        assert.equal(description.levels, levels);
        assert.equal(description.bytes, chainTexels(256, 64, levels) * 4);
        assert.equal(ledger.textures.bytes, chainTexels(256, 64, levels) * 4);
    }
    assert.equal(Texture.MipLevels(1, 1), 1);
    assert.equal(Texture.MipLevels(1024, 3), 11);
    assert.equal(Texture.MipLevels(300, 200, 2.7), 2);
    assert.throws(() => new Texture(IMAGE, { colorSpace: "sRGB" }), /colorSpace/);
    assert.throws(() => new Texture(IMAGE, { mips: 0 }), /mips/);
});

/** Analytic sRGB transfer function (IEC 61966-2-1), code 0..255 -> linear 0..1. */
function srgbToLinear(code) {
    const c = code / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * What sampling returns for an 8-bit texel `code` stored in `internalFormat`: the GLES 3.0
 * §3.8.16 sRGB conversion for SRGB8_ALPHA8 (written from the spec, not from srgbToLinear),
 * the unorm value itself for RGBA / RGBA8. Then quantized as an 8-bit readback would be.
 */
function sampled(internalFormat, code) {
    const cs = code / 255;
    const value = internalFormat === "SRGB8_ALPHA8"
        ? (cs <= 0.04045 ? cs * (1 / 12.92) : Math.pow((cs + 0.055) * (1 / 1.055), 2.4))
        : cs;
    return Math.round(value * 255) / 255;
}

test("sRGB ramp: the srgb upload decodes within 1/255 of the analytic curve; the default does not", () => {
    const ramp = { width: 256, height: 1 };
    const format = options => {
        const gl = TextureGL();
        new Texture(ramp, options).Upload(gl, ramp);
        const storage = gl.calls.find(call => call[0] === "texStorage2D");
        return storage ? storage[3] : gl.calls.find(call => call[0] === "texImage2D")[3];
    };
    const maxError = internalFormat => {
        let max = 0;
        for (let code = 0; code < 256; code++) max = Math.max(max, Math.abs(sampled(internalFormat, code) - srgbToLinear(code)));
        return max;
    };
    const srgb = format({ colorSpace: "srgb", mips: "none" });
    assert.equal(srgb, "SRGB8_ALPHA8");
    assert.ok(maxError(srgb) <= 1 / 255, `srgb max error ${maxError(srgb) * 255} levels`);
    const legacy = format(undefined);
    assert.equal(legacy, "RGBA");
    assert.ok(maxError(legacy) > 40 / 255, "the default treats sRGB texels as linear (large error)");
});

test("glTF import: per-map colour spaces only behind textureColorSpaces", () => {
    const info = () => ({ source: { image: { width: 4, height: 4 } }, sampler: null });
    const part = {
        material: {
            baseColorTexture: info(), emissiveTexture: info(), normalTexture: info(),
            occlusionTexture: info(), metallicRoughnessTexture: info(),
        },
    };
    const spaces = material => ({
        albedo: material.albedoMap?.colorSpace, emissive: material.emissiveMap?.colorSpace,
        normal: material.normalMap?.colorSpace, ao: material.aoMap?.colorSpace,
        metallicRoughness: material.metallicRoughnessTexture?.colorSpace,
    });
    assert.deepEqual(spaces(ModelMeshFactory.CreateMaterial(part, 0, "m")), {
        albedo: undefined, emissive: undefined, normal: undefined, ao: undefined, metallicRoughness: undefined,
    });
    assert.deepEqual(spaces(ModelMeshFactory.CreateMaterial(part, 0, "m", { textureColorSpaces: true })), {
        albedo: "srgb", emissive: "srgb", normal: "linear", ao: "linear", metallicRoughness: "linear",
    });
});
