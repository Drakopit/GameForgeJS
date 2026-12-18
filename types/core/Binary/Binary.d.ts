/** @param {ArrayBuffer | ArrayBufferView} input */
export function Bytes(input: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBufferLike>;
/** IEEE CRC-32. @param {ArrayBuffer | ArrayBufferView} input */
export function CRC32(input: ArrayBuffer | ArrayBufferView): number;
/** Little-endian, bounded reads relative to the supplied view. */
export class BinaryReader {
    /** @param {ArrayBuffer | ArrayBufferView} input */
    constructor(input: ArrayBuffer | ArrayBufferView);
    get offset(): number;
    get remaining(): number;
    /** @param {number} offset */
    Seek(offset: number): void;
    ReadUInt8(): number;
    ReadUInt16(): number;
    ReadUInt32(): number;
    ReadFloat64(): number;
    /** Borrowed bytes. @param {number} size */
    ReadBytes(size: number): Uint8Array<ArrayBufferLike>;
    /** @param {number} size UTF-8 byte count. */
    ReadUTF8(size: number): string;
    #private;
}
/** Growable little-endian output. Finish returns an independent buffer. */
export class BinaryWriter {
    constructor(capacity?: number);
    get length(): number;
    /** @param {number} value */
    WriteUInt8(value: number): void;
    /** @param {number} value */
    WriteUInt16(value: number): void;
    /** @param {number} value */
    WriteUInt32(value: number): void;
    /** @param {number} value */
    WriteFloat64(value: number): void;
    /** @param {ArrayBuffer | ArrayBufferView} input */
    WriteBytes(input: ArrayBuffer | ArrayBufferView): void;
    /** @param {string} value */
    WriteUTF8(value: string): void;
    Finish(): ArrayBuffer;
    #private;
}
