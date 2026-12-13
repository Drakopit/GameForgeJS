// CAN-16: the `data` group of resources.json (dense data in binary sidecars) and PngDecoder
// (PNG samples read exactly: a 16-bit PNG keeps all 65,536 levels).
import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { PngDecoder } from "../src/core/Assets/PngDecoder.js";
import { AssetManager } from "../src/core/Assets/AssetManager.js";
import { ResourceManifestLoader } from "../src/core/Assets/ResourceManifestLoader.js";

/* A small PNG encoder (node:zlib), with a chosen filter per row ------------------------------ */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
const crc32 = bytes => { let c = 0xffffffff; for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, body) {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, "latin1");
    Buffer.from(body).copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
}
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };

/** Encodes samples (row by row, channels interleaved) as a PNG; row r uses filter r % 5. */
function encodePng({ width, height, channels, bitDepth, samples }) {
    const colorType = { 1: 0, 2: 4, 3: 2, 4: 6 }[channels];
    const bytesPerSample = bitDepth / 8, pixelBytes = channels * bytesPerSample, stride = width * pixelBytes;
    const packed = Buffer.alloc(height * stride);
    samples.forEach((value, index) => { if (bitDepth === 16) packed.writeUInt16BE(value, index * 2); else packed[index] = value; });
    const raw = Buffer.alloc(height * (stride + 1));
    for (let row = 0; row < height; row += 1) {
        const filter = row % 5;
        raw[row * (stride + 1)] = filter;
        for (let index = 0; index < stride; index += 1) {
            const value = packed[row * stride + index];
            const left = index >= pixelBytes ? packed[row * stride + index - pixelBytes] : 0;
            const up = row > 0 ? packed[(row - 1) * stride + index] : 0;
            const upLeft = row > 0 && index >= pixelBytes ? packed[(row - 1) * stride + index - pixelBytes] : 0;
            const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];
            raw[row * (stride + 1) + 1 + index] = (value - predicted) & 0xff;
        }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = bitDepth;
    header[9] = colorType;
    const compressed = deflateSync(raw);
    // Two IDAT chunks: the decoder joins them.
    const half = compressed.length >> 1;
    return new Uint8Array(Buffer.concat([Buffer.from(PngDecoder.SIGNATURE), chunk("IHDR", header), chunk("IDAT", compressed.subarray(0, half)), chunk("IDAT", compressed.subarray(half)), chunk("IEND", Buffer.alloc(0))]));
}

test("PngDecoder: a 16-bit grayscale PNG keeps all 65,536 levels, every filter type unfiltered", async () => {
    // 256 x 256: the sample at (x, y) is y * 256 + x, so every level 0..65535 appears once.
    const samples = Array.from({ length: 65536 }, (_, index) => index);
    const png = encodePng({ width: 256, height: 256, channels: 1, bitDepth: 16, samples });
    const image = await PngDecoder.Decode(png.buffer);
    assert.deepEqual([image.width, image.height, image.channels, image.bitDepth], [256, 256, 1, 16]);
    assert.ok(image.data instanceof Uint16Array);
    assert.equal(new Set(image.data).size, 65536, "65,536 distinct levels");
    assert.deepEqual(Array.from(image.data), samples);
});

test("PngDecoder: 8- and 16-bit RGB / RGBA / gray-alpha samples come back exactly; unsupported PNGs say why", async () => {
    for (const [channels, bitDepth] of [[3, 8], [4, 8], [2, 8], [4, 16], [3, 16]]) {
        const width = 7, height = 6, max = bitDepth === 16 ? 65535 : 255;
        const samples = Array.from({ length: width * height * channels }, (_, index) => (index * 7919 + 13) % (max + 1));
        const image = await PngDecoder.Decode(encodePng({ width, height, channels, bitDepth, samples }));
        assert.equal(image.channels, channels);
        assert.deepEqual(Array.from(image.data), samples, `${channels} channels, ${bitDepth} bits`);
    }
    const png = encodePng({ width: 2, height: 2, channels: 1, bitDepth: 8, samples: [1, 2, 3, 4] });
    const palette = png.slice();
    palette[8 + 8 + 9] = 3; // IHDR colour type → palette (the CRC is not checked)
    await assert.rejects(PngDecoder.Decode(palette), /colour type 3/);
    const interlaced = png.slice();
    interlaced[8 + 8 + 12] = 1;
    await assert.rejects(PngDecoder.Decode(interlaced), /interlaced/);
    await assert.rejects(PngDecoder.Decode(new Uint8Array([1, 2, 3])), /not a PNG/);
    assert.equal(PngDecoder.IsPng(png), true);
});

/* The `data` group ---------------------------------------------------------------------- */

function withFetch(files, run) {
    const saved = globalThis.fetch;
    const requested = [];
    globalThis.fetch = async url => {
        requested.push(String(url));
        const body = files[String(url)];
        const bytes = body instanceof Uint8Array ? body : null;
        return {
            ok: body !== undefined, url: String(url),
            json: async () => structuredClone(body),
            arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        };
    };
    return Promise.resolve(run(requested)).finally(() => { globalThis.fetch = saved; });
}

test("data resources: a 1 MiB .bin loads byte for byte; a 16-bit height PNG loads as its samples", async () => {
    const bin = new Uint8Array(1 << 20);
    for (let index = 0; index < bin.length; index += 1) bin[index] = (index * 2654435761 >>> 24) & 0xff;
    const heights = encodePng({ width: 256, height: 256, channels: 1, bitDepth: 16, samples: Array.from({ length: 65536 }, (_, index) => 65535 - index) });
    const manifest = {
        schemaVersion: 1,
        data: [
            { name: "meadow-scatter", path: "../scatter/meadow.inst.bin" },
            { name: "meadow-height", path: "../terrain/meadow.height.png" },
            { name: "later", path: "../scatter/later.inst.bin", lazy: true },
        ],
    };
    await withFetch({
        "http://game/config/resources.json": manifest,
        "http://game/scatter/meadow.inst.bin": bin,
        "http://game/terrain/meadow.height.png": heights,
        "http://game/scatter/later.inst.bin": bin.subarray(0, 32),
    }, async requested => {
        const assets = new AssetManager({ shared: false });
        await ResourceManifestLoader.Load("http://game/config/resources.json", assets);
        const loaded = assets.GetData("meadow-scatter");
        assert.ok(loaded instanceof ArrayBuffer);
        assert.equal(loaded.byteLength, 1 << 20);
        assert.ok(Buffer.from(loaded).equals(Buffer.from(bin)), "the same bytes");
        const height = assets.GetData("meadow-height");
        assert.deepEqual([height.width, height.height, height.bitDepth, height.channels], [256, 256, 16, 1]);
        assert.equal(new Set(height.data).size, 65536);
        assert.equal(height.data[0], 65535);
        // A lazy entry loads on request; a Float32 LE sidecar is read through a typed view.
        assert.equal(requested.includes("http://game/scatter/later.inst.bin"), false);
        assert.equal((await assets.GetDataAsync("later")).byteLength, 32);
        assert.equal(new Float32Array(loaded, 0, 8).length, 8);
    });
});

test("data resources: the group is validated like the others; a missing required file fails, an optional one is null", async () => {
    assert.throws(() => ResourceManifestLoader.Validate({ data: {} }), /'data' must be an array/);
    assert.throws(() => ResourceManifestLoader.Validate({ data: [{ name: "a" }] }), /name and path/);
    assert.throws(() => ResourceManifestLoader.Validate({ data: [{ name: "a", path: "a.bin" }, { name: "a", path: "b.bin" }] }), /Duplicate 'data' resource 'a'/);
    const warn = console.warn;
    console.warn = () => {};
    try {
        await withFetch({}, async () => {
            const assets = new AssetManager({ shared: false });
            assets.QueueData("gone", "http://game/gone.bin");
            await assert.rejects(assets.LoadAll(), /failed to load data/);
            const optional = new AssetManager({ shared: false });
            optional.QueueData("gone", "http://game/gone.bin", { optional: true });
            await optional.LoadAll();
            assert.equal(optional.GetData("gone"), null);
            assert.equal(optional.IsMissing("gone", "data"), true);
        });
    } finally {
        console.warn = warn;
    }
});
