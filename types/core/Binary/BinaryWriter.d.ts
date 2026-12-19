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
