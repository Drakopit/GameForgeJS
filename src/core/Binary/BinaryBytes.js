/** @param {ArrayBuffer | ArrayBufferView} input */
export function Bytes(input) {
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    throw new TypeError("Expected an ArrayBuffer or view.");
}

export function unsigned(value, max) {
    if (!Number.isInteger(value) || value < 0 || value > max) throw new RangeError("Binary value out of range: " + value);
    return value;
}
