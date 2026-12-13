// A tiny generated Radiance (.hdr) panorama for IBL tests: no third-party pixels. Flat (non-RLE)
// RGBE scanlines, `-Y height +X width`, row 0 at the zenith.

/** One linear RGB value as RGBE bytes. */
export function EncodeRgbe(r, g, b) {
    const max = Math.max(r, g, b);
    if (max < 1e-32) return [0, 0, 0, 0];
    const exponent = Math.ceil(Math.log2(max));
    const scale = 256 / 2 ** exponent;
    return [Math.min(255, Math.floor(r * scale)), Math.min(255, Math.floor(g * scale)), Math.min(255, Math.floor(b * scale)), exponent + 128];
}

/**
 * The bytes of an equirect `.hdr`: `pixel(u, v)` gives linear [r, g, b] for u, v in [0, 1)
 * (v = 0 at the zenith). Default: a warm bright sky above a dark blue ground.
 * @returns {Uint8Array}
 */
export function GenerateHdr({ width = 16, height = 8, pixel = (u, v) => (v < 0.5 ? [4 - 6 * v, 2.5 - 3 * v, 1 + u] : [0.05, 0.08, 0.3]) } = {}) {
    const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
    const bytes = new Uint8Array(header.length + width * height * 4);
    for (let i = 0; i < header.length; i++) bytes[i] = header.charCodeAt(i);
    let offset = header.length;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        bytes.set(EncodeRgbe(...pixel((x + 0.5) / width, (y + 0.5) / height)), offset);
        offset += 4;
    }
    return bytes;
}
