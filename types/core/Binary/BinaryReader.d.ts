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
