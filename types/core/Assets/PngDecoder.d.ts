/**
 * Decodes a PNG into its exact samples, without the browser's 8-bit image path: 16-bit
 * channels keep all 65,536 levels (terrain heights, CAN-16). Zero dependencies: the zlib
 * stream is inflated with the platform's `DecompressionStream("deflate")` (browsers, Node 18+).
 *
 * Supported: bit depth 8 or 16; grayscale, gray + alpha, RGB and RGBA; not interlaced. Other
 * PNGs (palette, 1/2/4-bit, Adam7) are refused with an error that says why.
 */
export class PngDecoder {
    static SIGNATURE: number[];
    /** Channels per pixel by PNG colour type. */
    static CHANNELS: {
        0: number;
        2: number;
        4: number;
        6: number;
    };
    /** True when the bytes start with the PNG signature. @param {ArrayBuffer|ArrayBufferView} bytes */
    static IsPng(bytes: ArrayBuffer | ArrayBufferView): boolean;
    /**
     * @param {ArrayBuffer|ArrayBufferView} bytes - The whole .png file.
     * @returns {Promise<{ width: number, height: number, channels: number, bitDepth: 8|16, data: Uint8Array|Uint16Array }>}
     *   `data` holds `width * height * channels` samples, row by row (top first), channels interleaved.
     */
    static Decode(bytes: ArrayBuffer | ArrayBufferView): Promise<{
        width: number;
        height: number;
        channels: number;
        bitDepth: 8 | 16;
        data: Uint8Array | Uint16Array;
    }>;
    /** The concatenated IDAT chunks inflated (zlib). @param {Uint8Array[]} parts */
    static Inflate(parts: Uint8Array[]): Promise<Uint8Array<ArrayBuffer>>;
    /** Reverses the per-row filters (None, Sub, Up, Average, Paeth) into packed pixel bytes. */
    static Unfilter(raw: any, height: any, stride: any, pixelBytes: any): Uint8Array<ArrayBuffer>;
    static Paeth(a: any, b: any, c: any): any;
    /** @param {ArrayBuffer|ArrayBufferView} bytes */
    static Bytes(bytes: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBufferLike>;
}
