import test from "node:test";
import assert from "node:assert/strict";
import { CRC32 } from "../src/core/Binary/Binary.js";
import { SceneContainer } from "../src/core/Scene/SceneContainer.js";

// Independently construct a directory and two tiny payloads without the Tools writer.
function fixture(edit = () => {}) {
    const bytes = new Uint8Array(98);
    bytes.set([71,70,83,67,1,0,0,0,24,0,0,0,64,0,0,0,2]);
    const view = new DataView(bytes.buffer);
    for (const [index, at] of [24,56].entries()) {
        const offset = 88 + index * 5;
        bytes.set([1,0,0,0,48 + index], offset);
        bytes[at] = index + 1;
        bytes[at + 12] = offset;
        bytes[at + 16] = bytes[at + 20] = 5;
        bytes[at + 24] = 1;
        view.setUint32(at + 28, CRC32(bytes.subarray(offset, offset + 5)), true);
    }
    edit(bytes);
    view.setUint32(20, CRC32(bytes.subarray(24,88)), true);
    return bytes;
}

test("open reads only header and directory, then a single chosen block", async () => {
    const data = fixture();
    const reads = [];
    let closed = 0;
    const file = await SceneContainer.Open({
        Size: () => data.length,
        Read(at, size) { reads.push([at,size]); return data.subarray(at, at + size); },
        Close() { closed++; },
    });
    assert.deepEqual(reads, [[0,24],[24,64]]);
    assert.equal((await file.ReadBlock(file.entries[1]))[4], 49);
    assert.deepEqual(reads[2], [93,5]);
    file.Close();
    file.Close();
    assert.equal(closed, 1);
    await assert.rejects(file.ReadBlock(file.entries[0]));
});

test("invalid directories are rejected before payload reads", async () => {
    for (const [at, value, pattern] of [
        [0,0,/signature/], [4,4,/version/], [6,1,/flags/], [8,99,/outside/], [12,1,/size/],
        [26,1,/codec/], [27,1,/codec/], [36,24,/Overlapping/], [68,90,/Overlapping/],
        [68,99,/extent/], [44,9,/extent/], [48,2,/count/], [56,1,/duplicate/],
    ]) await assert.rejects(SceneContainer.Open(fixture(b => b[at] = value)), pattern);
    const bad = fixture();
    bad[24]++;
    await assert.rejects(SceneContainer.Open(bad), /checksum/);
    await assert.rejects(SceneContainer.Open(fixture().slice(0,97)), /extent/);
    await assert.rejects(SceneContainer.Open(fixture(), { maxBytes: 97 }), /budget/);
    await assert.rejects(SceneContainer.Open(fixture(), { maxDecodedBytes: 9 }), /Block 1: decoded byte budget/);
    await assert.rejects(SceneContainer.Open({ Size: () => 98, Read: () => new Uint8Array(1) }), /Short/);
});

test("Blob checks payload integrity on demand", async () => {
    const file = await SceneContainer.Open(new Blob([fixture(b => b[97]++)]), { label: "sample" });
    await file.ReadBlock(file.entries[0]);
    await assert.rejects(file.ReadBlock(file.entries[1]), /sample block 1: Checksum/);
    file.Close();
});
