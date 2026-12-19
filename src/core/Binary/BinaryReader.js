import { Bytes, unsigned } from "./BinaryBytes.js";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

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
