import test from "node:test";
import assert from "node:assert/strict";
import { CRC32 } from "../src/core/Binary/Binary.js";
import { SceneContainer } from "../src/core/Scene/SceneContainer.js";

// Independent GFSC v2 vectors, including integrity-correct malformed payloads.
function fixture(payload, { encoding = 0, compression = 0, decoded = 10, records = 2, type = 2 } = {}) {
    const bytes = new Uint8Array(56 + payload.length);
    bytes.set([71,70,83,67,2,0,0,0,24,0,0,0,32,0,0,0,1]);
    bytes.set([type,0,encoding,compression], 24);
    const view = new DataView(bytes.buffer);
    for (const [i, value] of [56,payload.length,decoded,records].entries()) view.setUint32(36 + i * 4, value, true);
    bytes.set(payload, 56);
    view.setUint32(52, CRC32(bytes.subarray(56)), true);
    view.setUint32(20, CRC32(bytes.subarray(24,56)), true);
    return bytes;
}

async function decode(bytes, options) {
    const file = await SceneContainer.Open(bytes, options);
    try { return [...await file.ReadBlock(file.entries[0])]; }
    finally { file.Close(); }
}

test("raw, packed, sparse delta, dictionary runs and overlapping LZ restore bounded bytes", async () => {
    const pair = [1,0,0,0,48,1,0,0,0,48];
    assert.deepEqual(await decode(fixture(pair)), pair);
    assert.deepEqual(await decode(fixture([1,48,1,48], { encoding: 1 })), pair);
    assert.deepEqual(await decode(fixture([1,1,48,2,0], { encoding: 2 })), pair);
    assert.deepEqual(await decode(fixture([4,1,0,0,0,48,130,5], { compression: 1 })), pair);
    assert.deepEqual(await decode(fixture([0,7,134,1], { compression: 1 })), Array(10).fill(7));
    const sparse = { encoding: 1, decoded: 18, type: 3 };
    assert.deepEqual(await decode(fixture([128,1,1,48,2,1,48], sparse)),
        [128,0,0,0,1,0,0,0,48,131,0,0,0,1,0,0,0,48]);
    assert.deepEqual(await decode(fixture([1,1,48,2,0,128,1], { ...sparse, encoding: 2 })),
        [128,0,0,0,1,0,0,0,48,129,0,0,0,1,0,0,0,48]);
});

test("invalid v2 tags and decoded budgets fail before any payload read", async () => {
    for (const options of [{ encoding: 3 }, { compression: 2 }, { encoding: 1, compression: 1 }]) {
        await assert.rejects(SceneContainer.Open(fixture([1], options)), /codec/);
    }
    let reads = 0;
    const bytes = fixture([0,1,134,1], { compression: 1 });
    await assert.rejects(SceneContainer.Open({
        Size: () => bytes.length,
        Read(at, size) { reads++; return bytes.subarray(at, at + size); },
    }, { maxDecodedBytes: 9 }), /budget/);
    assert.equal(reads, 2);
    bytes[56]++;
    await assert.rejects(decode(bytes), /Checksum/);
});

test("invalid runs, offsets, varints, references, trailing input and output lengths fail closed", async () => {
    for (const [options, inputs] of [
        [{ compression: 1 }, [[128,1], [0,42,134,0], [0,42,135,1], [0,42,133,1], [5,1]]],
        [{ encoding: 1 }, [[129,0,48,1,48], [128,128,128,128,16], [1,48,1,48,1], [1,48], [0,1,48]]],
        [{ encoding: 2 }, [[0], [3], [1,1,48,0,0], [1,1,48,3,0], [1,1,48,2,1], [1,1,48,2,0,0]]],
        [{ encoding: 2, type: 3, decoded: 18 }, [[1,1,48,2,0,255,255,255,255,15]]],
    ]) for (const payload of inputs) await assert.rejects(decode(fixture(payload, options)), /block 0/);
});
