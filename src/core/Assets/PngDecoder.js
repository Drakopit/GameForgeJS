/**
 * Decodes a PNG into its exact samples, without the browser's 8-bit image path: 16-bit
 * channels keep all 65,536 levels (terrain heights, CAN-16). Zero dependencies: the zlib
 * stream is inflated with the platform's `DecompressionStream("deflate")` (browsers, Node 18+).
 *
 * Supported: bit depth 8 or 16; grayscale, gray + alpha, RGB and RGBA; not interlaced. Other
 * PNGs (palette, 1/2/4-bit, Adam7) are refused with an error that says why.
 */
export class PngDecoder {
    static SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
    /** Channels per pixel by PNG colour type. */
    static CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

    /** True when the bytes start with the PNG signature. @param {ArrayBuffer|ArrayBufferView} bytes */
    static IsPng(bytes) {
        const view = PngDecoder.Bytes(bytes);
        return view.length >= 8 && PngDecoder.SIGNATURE.every((value, index) => view[index] === value);
    }

    /**
     * @param {ArrayBuffer|ArrayBufferView} bytes - The whole .png file.
     * @returns {Promise<{ width: number, height: number, channels: number, bitDepth: 8|16, data: Uint8Array|Uint16Array }>}
     *   `data` holds `width * height * channels` samples, row by row (top first), channels interleaved.
     */
    static async Decode(bytes) {
        const view = PngDecoder.Bytes(bytes);
        if (!PngDecoder.IsPng(view)) throw new Error("PngDecoder: not a PNG file.");
        const reader = new DataView(view.buffer, view.byteOffset, view.byteLength);
        let header = null;
        const compressed = [];
        for (let offset = 8; offset + 8 <= view.length;) {
            const length = reader.getUint32(offset);
            const type = String.fromCharCode(...view.subarray(offset + 4, offset + 8));
            const body = view.subarray(offset + 8, offset + 8 + length);
            if (body.length !== length) throw new Error(`PngDecoder: truncated ${type} chunk.`);
            if (type === "IHDR") {
                const data = new DataView(body.buffer, body.byteOffset, body.byteLength);
                header = { width: data.getUint32(0), height: data.getUint32(4), bitDepth: body[8], colorType: body[9], interlace: body[12] };
            } else if (type === "IDAT") compressed.push(body);
            else if (type === "IEND") break;
            offset += 12 + length;
        }
        if (!header) throw new Error("PngDecoder: no IHDR chunk.");
        const { width, height, bitDepth, colorType, interlace } = header;
        const channels = PngDecoder.CHANNELS[colorType];
        if (!channels) throw new Error(`PngDecoder: colour type ${colorType} is not supported (palette PNGs are not dense data).`);
        if (bitDepth !== 8 && bitDepth !== 16) throw new Error(`PngDecoder: bit depth ${bitDepth} is not supported (8 or 16).`);
        if (interlace) throw new Error("PngDecoder: interlaced PNGs are not supported.");
        if (!compressed.length) throw new Error("PngDecoder: no IDAT chunk.");

        const raw = await PngDecoder.Inflate(compressed);
        const pixelBytes = channels * (bitDepth / 8);
        const stride = width * pixelBytes;
        if (raw.length < height * (stride + 1)) throw new Error("PngDecoder: image data is shorter than its size.");
        const pixels = PngDecoder.Unfilter(raw, height, stride, pixelBytes);
        if (bitDepth === 8) return { width, height, channels, bitDepth, data: pixels };
        // 16-bit samples are big-endian in the file.
        const data = new Uint16Array(width * height * channels);
        for (let index = 0; index < data.length; index += 1) data[index] = (pixels[index * 2] << 8) | pixels[index * 2 + 1];
        return { width, height, channels, bitDepth, data };
    }

    /** The concatenated IDAT chunks inflated (zlib). @param {Uint8Array[]} parts */
    static async Inflate(parts) {
        if (typeof DecompressionStream !== "function") throw new Error("PngDecoder: this platform has no DecompressionStream.");
        const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }

    /** Reverses the per-row filters (None, Sub, Up, Average, Paeth) into packed pixel bytes. */
    static Unfilter(raw, height, stride, pixelBytes) {
        const out = new Uint8Array(height * stride);
        for (let row = 0; row < height; row += 1) {
            const filter = raw[row * (stride + 1)];
            const source = row * (stride + 1) + 1;
            const at = row * stride;
            const previous = row > 0 ? at - stride : -1;
            for (let index = 0; index < stride; index += 1) {
                const value = raw[source + index];
                const left = index >= pixelBytes ? out[at + index - pixelBytes] : 0;
                const up = previous >= 0 ? out[previous + index] : 0;
                const upLeft = previous >= 0 && index >= pixelBytes ? out[previous + index - pixelBytes] : 0;
                let predicted;
                switch (filter) {
                    case 0: predicted = 0; break;
                    case 1: predicted = left; break;
                    case 2: predicted = up; break;
                    case 3: predicted = (left + up) >> 1; break;
                    case 4: predicted = PngDecoder.Paeth(left, up, upLeft); break;
                    default: throw new Error(`PngDecoder: unknown filter ${filter} on row ${row}.`);
                }
                out[at + index] = (value + predicted) & 0xff;
            }
        }
        return out;
    }

    static Paeth(a, b, c) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        if (pa <= pb && pa <= pc) return a;
        return pb <= pc ? b : c;
    }

    /** @param {ArrayBuffer|ArrayBufferView} bytes */
    static Bytes(bytes) {
        if (bytes instanceof Uint8Array) return bytes;
        if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        return new Uint8Array(bytes);
    }
}
