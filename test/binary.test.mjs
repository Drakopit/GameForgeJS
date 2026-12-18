import test from "node:test";
import assert from "node:assert/strict";
import { BinaryReader, BinaryWriter, CRC32 } from "../src/core/Binary/Binary.js";

test("binary primitives use little-endian bytes and bounded views", () => {
    const writer = new BinaryWriter(0);
    writer.WriteUInt8(255);
    writer.WriteUInt16(513);
    writer.WriteUInt32(0xfedcba98);
    writer.WriteFloat64(-0);
    writer.WriteUTF8("ç");
    const bytes = new Uint8Array(writer.Finish());
    assert.deepEqual([...bytes], [255,1,2,152,186,220,254,0,0,0,0,0,0,0,128,195,167]);
    const padded = new Uint8Array([0,...bytes,0]);
    const r = new BinaryReader(new DataView(padded.buffer, 1, bytes.length));
    assert.equal(r.ReadUInt8(), 255);
    assert.equal(r.ReadUInt16(), 513);
    assert.equal(r.ReadUInt32(), 0xfedcba98);
    assert.equal(r.ReadFloat64(), -0);
    assert.equal(r.ReadUTF8(2), "ç");
    assert.throws(() => r.ReadUInt8(), RangeError);
    assert.equal(r.remaining, 0);
    r.Seek(0);
    assert.throws(() => r.ReadUTF8(1), TypeError);
    for (const n of [-1, NaN, Infinity, 0.1, 2**32]) {
        assert.throws(() => r.Seek(n), RangeError);
        assert.throws(() => writer.WriteUInt32(n), RangeError);
    }
    assert.equal(CRC32(new TextEncoder().encode("123456789")), 0xcbf43926);
    assert.equal(CRC32(new ArrayBuffer(0)), 0);
});
