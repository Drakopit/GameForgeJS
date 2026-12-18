import { BinaryReader, Bytes, CRC32 } from "../Binary/Binary.js";
import { Compression, DecodeBlock, Encoding } from "./SceneCodec.js";

export const HEADER = 24, ENTRY = 32, VERSION = 3;
export const Block = Object.freeze({ Metadata: 1, Nodes: 2, Transforms: 3, Component: 4, Spatial: 5 });
export const MAX_BLOCKS = 65536;

/**
 * @typedef {{Size: () => number | Promise<number>,
 * Read: (offset: number, size: number, signal?: AbortSignal) => ArrayBuffer | ArrayBufferView | Promise<ArrayBuffer | ArrayBufferView>,
 * Close?: () => void}} ByteSource
 * @typedef {ArrayBuffer | ArrayBufferView | Blob | ByteSource} SceneSource
 */

function sourceFor(input) {
    if (typeof Blob !== "undefined" && input instanceof Blob) {
        return { Size: () => input.size, Read: (at, size) => input.slice(at, at + size).arrayBuffer() };
    }
    if (typeof input?.Read === "function" && typeof input.Size === "function") return input;
    const bytes = Bytes(input);
    return { Size: () => bytes.length, Read: (at, size) => bytes.subarray(at, at + size) };
}

function check(condition, message) {
    if (!condition) throw new RangeError(message);
}

/** Internal GFSC directory. All offsets are relative to the input, even for views. */
export class SceneContainer {
    #source;
    #controller = new AbortController();
    #entries = new Set();

    constructor(source) { this.#source = source; }

    /** @param {SceneSource} input */
    static async Open(input, { maxBytes = 256 * 1024 * 1024, maxDecodedBytes = maxBytes, label = "GFSC" } = {}) {
        const file = new SceneContainer(sourceFor(input));
        file.label = label;
        try {
            await file.#open(maxBytes, maxDecodedBytes);
            return file;
        } catch (error) {
            file.Close();
            throw new Error(label + ": " + error.message, { cause: error });
        }
    }

    async #read(at, size, signal = this.#controller.signal) {
        this.AssertOpen();
        signal.throwIfAborted();
        const bytes = Bytes(await this.#source.Read(at, size, signal));
        this.AssertOpen();
        signal.throwIfAborted();
        check(bytes.length === size, "Short or oversized read at " + at);
        return bytes;
    }

    async #open(maxBytes, maxDecodedBytes) {
        const length = await this.#source.Size();
        check(Number.isSafeInteger(maxBytes) && Number.isInteger(length) && length >= HEADER &&
            length <= Math.min(maxBytes, 0xffffffff), "Invalid file size or byte budget exceeded");
        const head = new BinaryReader(await this.#read(0, HEADER));
        check(head.ReadUTF8(4) === "GFSC", "Invalid signature");
        const version = head.ReadUInt16();
        check(version >= 1 && version <= VERSION, "Unsupported version");
        this.version = version;
        check(head.ReadUInt16() === 0, "Unsupported flags");
        const at = head.ReadUInt32(), size = head.ReadUInt32(), count = head.ReadUInt32();
        check(count > 0 && count <= MAX_BLOCKS && size === ENTRY * count, "Invalid directory size");
        check(at >= HEADER && at + size <= length, "Directory outside file");
        const bytes = await this.#read(at, size);
        check(CRC32(bytes) === head.ReadUInt32(), "Directory checksum mismatch");
        const dir = new BinaryReader(bytes);
        const keys = new Set();
        let budget = maxDecodedBytes;
        check(Number.isSafeInteger(budget) && budget >= 0, "Invalid decoded byte budget");
        const ranges = [{ start: at, end: at + size }];
        for (let index = 0; index < count; index++) {
            const type = dir.ReadUInt16(), encoding = dir.ReadUInt8(), compression = dir.ReadUInt8();
            const region = dir.ReadUInt32(), column = dir.ReadUInt32();
            const offset = dir.ReadUInt32(), stored = dir.ReadUInt32(), decoded = dir.ReadUInt32();
            const records = dir.ReadUInt32(), crc = dir.ReadUInt32();
            const where = "Block " + index + ": ";
            const raw = encoding === Encoding.Raw && compression === Compression.None;
            const compact = version >= 2 && (
                (encoding === Encoding.Raw && compression === Compression.LZ) ||
                (compression === Compression.None && [Encoding.Packed, Encoding.Dictionary].includes(encoding)));
            const validRegion = type === Block.Spatial ? version === 3 && region === 0 && records === 1
                : region === 0 || (version === 3 && region < count);
            check(Object.values(Block).includes(type) && validRegion && (raw || compact),
                where + "unsupported type, region or codec");
            check(type === Block.Component ? column > 0 : column === 0, where + "invalid column");
            const key = region + "/" + type + "/" + column;
            check(!keys.has(key), where + "duplicate block");
            keys.add(key);
            check(offset >= HEADER && offset + stored <= length &&
                (raw ? decoded === stored : stored > 0 && stored < decoded), where + "invalid extent");
            check(decoded <= budget, where + "decoded byte budget exceeded");
            budget -= decoded;
            const sparse = type === Block.Transforms || type === Block.Component;
            check(records <= Math.floor(decoded / (sparse ? 9 : 5)) && (records > 0 || decoded === 0), where + "invalid record count");
            if (stored) ranges.push({ start: offset, end: offset + stored });
            this.#entries.add(Object.freeze({ index, type, region, column, offset, stored, decoded, records, crc, encoding, compression }));
        }
        check(version !== 3 || keys.has("0/5/0"), "Missing spatial index");
        ranges.sort((a, b) => a.start - b.start);
        for (let i = 1; i < ranges.length; i++) check(ranges[i].start >= ranges[i-1].end, "Overlapping blocks");
        this.entries = Object.freeze([...this.#entries]);
    }

    async ReadBlock(entry, signal = undefined) {
        try {
            check(this.#entries.has(entry), "Unknown block");
            const bytes = await this.#read(entry.offset, entry.stored, signal);
            check(CRC32(bytes) === entry.crc, "Checksum mismatch");
            return DecodeBlock(bytes, entry, entry.type === Block.Transforms || entry.type === Block.Component);
        } catch (error) {
            throw new Error(this.label + " block " + entry?.index + ": " + error.message, { cause: error });
        }
    }

    AssertOpen() { this.#controller.signal.throwIfAborted(); }

    get signal() { return this.#controller.signal; }

    Close() {
        if (this.#controller.signal.aborted) return;
        this.#controller.abort();
        this.spatial = null;
        this.#source.Close?.();
        this.#source = null;
    }
}
