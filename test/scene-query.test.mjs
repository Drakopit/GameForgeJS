import test from "node:test";
import assert from "node:assert/strict";
import { SceneBinary, CRC32 } from "../src/core/index.js";

// Frozen GFSC v1 output of compileScene. The runtime tests never import Tools.
const original = JSON.parse('{"format":"gameforgejs.scene","version":1,"dimension":"2d","nodes":[{"id":"z","layer":"near","transform":{"position":[1,2]},"components":{"Meter":{"v":0,"flag":false},"Visual":{"path":"ignore"},"M.x":{"field":null},"__proto__":{"tag":"safe"}}},{"id":"a","layer":"far","transform":{"position":[9,1]},"components":{"Meter":{"v":8},"Audio":{}}},{"id":"b","layer":"near","transform":{"position":[3,2]},"components":{"Meter":{"v":5},"Visual":null}},{"id":"c","layer":"near","parent":"a"}]}');
const fixture = Buffer.from([
    "R0ZTQwEAAAAYAAAAAAEAAAgAAAC7jmKTAQAAAAAAAAAAAAAAGAEAAH8AAAB/AAAAAQAAAJwwmUECAAAAAAAAAAAAAA",
    "CXAQAAvQAAAL0AAAAEAAAAL5spswMAAAAAAAAAAAAAAFQCAABOAAAATgAAAAMAAADQamneBAAAAAAAAAABAAAAogIA",
    "ADoAAAA6AAAAAwAAAFc9cfcEAAAAAAAAAAIAAADcAgAAJQAAACUAAAACAAAAJxMvngQAAAAAAAAAAwAAAAEDAAAWAA",
    "AAFgAAAAEAAAB9Ka7TBAAAAAAAAAAEAAAAFwMAABYAAAAWAAAAAQAAAAc/x1IEAAAAAAAAAAUAAAAtAwAACgAAAAoA",
    "AAABAAAA/w//o3sAAAB7InJvb3QiOnsiZm9ybWF0IjoiZ2FtZWZvcmdlanMuc2NlbmUiLCJ2ZXJzaW9uIjoxLCJkaW",
    "1lbnNpb24iOiIyZCJ9LCJjb2x1bW5zIjpbIk1ldGVyIiwiVmlzdWFsIiwiTS54IiwiX19wcm90b19fIiwiQXVkaW8i",
    "XX0wAAAAeyJpZCI6InoiLCJsYXllciI6Im5lYXIiLCJjb21wb25lbnRzIjpbMSwyLDMsNF19KwAAAHsiaWQiOiJhIi",
    "wibGF5ZXIiOiJmYXIiLCJjb21wb25lbnRzIjpbMSw1XX0sAAAAeyJpZCI6ImIiLCJsYXllciI6Im5lYXIiLCJjb21w",
    "b25lbnRzIjpbMSwyXX0mAAAAeyJpZCI6ImMiLCJsYXllciI6Im5lYXIiLCJwYXJlbnQiOiJhIn0AAAAAEgAAAHsicG",
    "9zaXRpb24iOlsxLDJdfQEAAAASAAAAeyJwb3NpdGlvbiI6WzksMV19AgAAABIAAAB7InBvc2l0aW9uIjpbMywyXX0A",
    "AAAAFAAAAHsidiI6MCwiZmxhZyI6ZmFsc2V9AQAAAAcAAAB7InYiOjh9AgAAAAcAAAB7InYiOjV9AAAAABEAAAB7In",
    "BhdGgiOiJpZ25vcmUifQIAAAAEAAAAbnVsbAAAAAAOAAAAeyJmaWVsZCI6bnVsbH0AAAAADgAAAHsidGFnIjoic2Fm",
    "ZSJ9AQAAAAIAAAB7fQ==",
].join(""), "base64");
const names = ["metadata", "nodes", "transform", "Meter", "Visual", "M.x", "__proto__", "Audio"];
const offsets = names.map((_, i) => fixture.readUInt32LE(24 + 32 * i + 12));

test("Inspect validates payloads and reports storage by block", async () => {
    const file = await SceneBinary.Open(fixture);
    const info = await file.Inspect();
    assert.equal(info.version, 1);
    assert.equal(info.stored, fixture.length - offsets[0]);
    assert.equal(info.decoded, info.stored);
    assert.equal(info.blocks[3].kind, "Component");
    assert.equal(info.blocks[3].codec, "Raw");
    file.Close();
    const bad = Buffer.from(fixture);
    bad[offsets[3]] ^= 1;
    const damaged = await SceneBinary.Open(bad, { label:"broken.bin" });
    await assert.rejects(damaged.Inspect(), /broken.bin block 3: Checksum mismatch/);
    damaged.Close();
});

async function guarded(allowed) {
    const reads = [];
    const file = await SceneBinary.Open({
        Size: () => fixture.length,
        Read(at, size) {
            if (at + size > offsets[0]) {
                const index = offsets.indexOf(at);
                assert.ok(index >= 0 && allowed.includes(names[index]), "Forbidden read: " + names[index]);
                assert.equal(size, fixture.readUInt32LE(24 + 32 * index + 16));
                reads.push(index);
            }
            return fixture.subarray(at, at + size);
        },
    });
    return { file, reads };
}

test("frozen GFSC v1 remains readable and filters require no component payloads", async () => {
    const full = await SceneBinary.Open(fixture);
    assert.deepEqual(await full.ReadJSON(), original);
    full.Close();
    const { file, reads } = await guarded(["metadata", "nodes"]);
    const result = await file.Query().HasComponent("Visual").Where("layer", "==", "near")
        .Select("id", "Audio").Execute();
    assert.deepEqual(result.rows, [{ id: "z" }, { id: "b" }]);
    assert.deepEqual(reads, [0,1]);
    assert.deepEqual(result.stats, { blocks: reads, bytesRead: offsets[2] - offsets[0], blocksRead: 2, recordsDecoded: 5 });
    file.Close();
});

test("filter first, decode only surviving rows and never reread a projected filter", async () => {
    const { file, reads } = await guarded(["metadata", "nodes", "Meter", "transform"]);
    const { rows, stats } = await file.Query().Where("Meter.v", ">=", 3).Where("layer", "==", "near")
        .Select("id", "transform.position.0", "Meter.v", "components.Meter").Execute();
    assert.deepEqual(rows, [{ id: "b", "transform.position.0": 3, "Meter.v": 5, "components.Meter": { v: 5 } }]);
    assert.deepEqual(reads, [0,1,3,2]);
    assert.deepEqual(stats.blocks, reads);
    assert.equal(stats.recordsDecoded, 8); // metadata + four nodes + two meters + one transform
    file.Close();
});

test("empty results stop before reading projection or unnecessary filters", async () => {
    const { file, reads } = await guarded(["metadata", "nodes"]);
    assert.deepEqual(await file.Query().HasComponent("Missing").Select("Visual").ToArray(), []);
    assert.deepEqual(reads, [0]);
    assert.deepEqual(await file.Query().Where("Meter.v", ">", 1).Where("layer", "==", "x")
        .Select("transform").ToArray(), []);
    assert.deepEqual(reads, [0,0,1]);
    file.Close();
});

test("queries branch independently and keep null, false, zero, escaped dots and literal own keys", async () => {
    const file = await SceneBinary.Open(fixture);
    const base = file.Query().Where("layer", "!=", "far");
    const [one, two, three] = await Promise.all([
        base.Where("Meter.flag", "==", false).Select("Meter.v", "M\\.x.field", "__proto__", "node.constructor").ToArray(),
        base.Where("Visual", "==", null).Select("id", "Visual").ToArray(),
        base.Where("transform.position.0", "<", 3).Select("id").ToArray(),
    ]);
    assert.deepEqual(one, [{ "Meter.v": 0, "M\\.x.field": null, ["__proto__"]: { tag: "safe" } }]);
    assert.deepEqual(two, [{ id: "b", Visual: null }]);
    assert.deepEqual(three, [{ id: "z" }]);
    assert.deepEqual(await base.Where("Meter.v", "==", "0").Select("id").ToArray(), []);
    assert.deepEqual(await base.Where("Meter.flag", "!=", true).Select("id").ToArray(), [{id:"z"}]);
    assert.deepEqual(await base.Select("id").ToArray(), [{id:"z"},{id:"b"},{id:"c"}]);
    assert.throws(() => file.Query({ view: "expanded" }), /Unsupported/);
    assert.throws(() => base.Where("x", "LIKE", 1), /operator/);
    assert.throws(() => base.Select("bad..path"), /path/);
    await assert.rejects(base.ToArray(), /Select/);
    file.Close();
    await assert.rejects(base.Select("id").Execute());
});

test("unselected corruption is isolated and selected corruption fails with block context", async () => {
    const bytes = Buffer.from(fixture);
    bytes[offsets[4] + 8] ^= 1;
    const file = await SceneBinary.Open(bytes, { label: "damaged" });
    assert.equal((await file.Query().Select("id").ToArray()).length, 4);
    await assert.rejects(file.Query().Select("Visual").ToArray(), /damaged block 4: Checksum/);
    file.Close();
    // A valid CRC cannot hide an invalid sparse record length, even for a filtered-out node.
    bytes.writeUInt32LE(0xffffffff, offsets[4] + 4);
    bytes.writeUInt32LE(CRC32(bytes.subarray(offsets[4], offsets[5])), 24 + 32 * 4 + 28);
    bytes.writeUInt32LE(CRC32(bytes.subarray(24, offsets[0])), 20);
    const malformed = await SceneBinary.Open(bytes);
    await assert.rejects(malformed.Query().Where("id", "==", "b").Select("Visual").ToArray(), /block 4/);
    malformed.Close();
});
