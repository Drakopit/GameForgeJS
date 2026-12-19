import { Bytes } from "./BinaryBytes.js";

export { Bytes };
export { BinaryReader } from "./BinaryReader.js";
export { BinaryWriter } from "./BinaryWriter.js";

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
