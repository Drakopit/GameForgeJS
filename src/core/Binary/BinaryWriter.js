import { Bytes, unsigned } from "./BinaryBytes.js";

const encoder = new TextEncoder();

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
