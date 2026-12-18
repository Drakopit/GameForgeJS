const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** @param {ArrayBuffer | ArrayBufferView} input */
export function Bytes(input) {
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    throw new TypeError("Expected an ArrayBuffer or view.");
}

function unsigned(value, max) {
    if (!Number.isInteger(value) || value < 0 || value > max) throw new RangeError("Binary value out of range: " + value);
    return value;
}

/** Little-endian, bounded reads relative to the supplied view. */
export class BinaryReader {
    #view;
    #offset = 0;

    /** @param {ArrayBuffer | ArrayBufferView} input */
    constructor(input) {
        const bytes = Bytes(input);
        this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    get offset() { return this.#offset; }
    get remaining() { return this.#view.byteLength - this.#offset; }
    /** @param {number} offset */
    Seek(offset) { this.#offset = unsigned(offset, this.#view.byteLength); }
    #take(size) {
        const start = this.#offset;
        this.#offset += unsigned(size, this.remaining);
        return start;
    }
    ReadUInt8() { return this.#view.getUint8(this.#take(1)); }
    ReadUInt16() { return this.#view.getUint16(this.#take(2), true); }
    ReadUInt32() { return this.#view.getUint32(this.#take(4), true); }
    ReadFloat64() { return this.#view.getFloat64(this.#take(8), true); }
    /** Borrowed bytes. @param {number} size */
    ReadBytes(size) { return new Uint8Array(this.#view.buffer, this.#view.byteOffset + this.#take(size), size); }
    /** @param {number} size UTF-8 byte count. */
    ReadUTF8(size) { return decoder.decode(this.ReadBytes(size)); }
}

/** Growable little-endian output. Finish returns an independent buffer. */
export class BinaryWriter {
    #view;
    #length = 0;
    constructor(capacity = 256) {
        this.#view = new DataView(new ArrayBuffer(unsigned(capacity, 0xffffffff)));
    }
    get length() { return this.#length; }
    #reserve(size) {
        const offset = this.#length;
        const length = unsigned(offset + size, 0xffffffff);
        if (length > this.#view.byteLength) {
            const next = new Uint8Array(Math.max(length, Math.min(0xffffffff, this.#view.byteLength * 2)));
            next.set(new Uint8Array(this.#view.buffer));
            this.#view = new DataView(next.buffer);
        }
        this.#length = length;
        return offset;
    }
    /** @param {number} value */
    WriteUInt8(value) { unsigned(value, 255); const at = this.#reserve(1); this.#view.setUint8(at, value); }
    /** @param {number} value */
    WriteUInt16(value) { unsigned(value, 65535); const at = this.#reserve(2); this.#view.setUint16(at, value, true); }
    /** @param {number} value */
    WriteUInt32(value) { unsigned(value, 0xffffffff); const at = this.#reserve(4); this.#view.setUint32(at, value, true); }
    /** @param {number} value */
    WriteFloat64(value) { const at = this.#reserve(8); this.#view.setFloat64(at, value, true); }
    /** @param {ArrayBuffer | ArrayBufferView} input */
    WriteBytes(input) {
        const bytes = Bytes(input);
        const at = this.#reserve(bytes.length);
        new Uint8Array(this.#view.buffer).set(bytes, at);
    }
    /** @param {string} value */
    WriteUTF8(value) { this.WriteBytes(encoder.encode(value)); }
    Finish() { return this.#view.buffer.slice(0, this.#length); }
}

const table = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value;
});

/** IEEE CRC-32. @param {ArrayBuffer | ArrayBufferView} input */
export function CRC32(input) {
    let crc = 0xffffffff;
    for (const byte of Bytes(input)) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255];
    return (crc ^ 0xffffffff) >>> 0;
}
