/**
 * Radiance RGBE (`.hdr`) decoding (M4): the linear float data `EnvironmentLight` and the
 * `equirect` sky take as an HDR panorama. Ported from the hdr-studio demo's loader
 * (GameForgeJS.Demos examples/hdr-studio-3d/assets.js) and extended to flat (non-RLE) scanlines.
 *
 * Supported: `FORMAT=32-bit_rle_rgbe`, the standard `-Y <height> +X <width>` orientation, new-style
 * run-length scanlines and flat ones. Row 0 is the top of the image (the panorama's zenith).
 */

/**
 * Decodes an RGBE file.
 * @param {ArrayBuffer|Uint8Array} input - The file's bytes.
 * @returns {{width: number, height: number, data: Float32Array}} Linear RGBA (alpha 1), row 0 at the top.
 * @throws {Error} For a file that is not a supported Radiance image.
 */
export function DecodeRadiance(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    let offset = 0;
    const line = () => {
        const start = offset;
        while (offset < bytes.length && bytes[offset] !== 10) offset++;
        if (offset >= bytes.length) throw new Error("Radiance: truncated header.");
        let text = "";
        for (let i = start; i < offset; i++) text += String.fromCharCode(bytes[i]);
        offset++;
        return text.trim();
    };
    let header = line();
    if (!header.startsWith("#?")) throw new Error("Radiance: invalid signature.");
    let format = false;
    while ((header = line())) format ||= header === "FORMAT=32-bit_rle_rgbe";
    const shape = /^-Y (\d+) \+X (\d+)$/.exec(line());
    if (!format || !shape) throw new Error("Radiance: unsupported format or orientation (32-bit_rle_rgbe, -Y h +X w).");
    const height = Number(shape[1]), width = Number(shape[2]);
    if (width < 1 || width > 16384 || height < 1 || height > 8192) throw new Error("Radiance: unsupported size.");
    const data = new Float32Array(width * height * 4);
    const scan = new Uint8Array(width * 4);
    const need = count => { if (offset + count > bytes.length) throw new Error("Radiance: truncated pixel data."); };
    for (let y = 0; y < height; y++) {
        need(4);
        const rle = width >= 8 && width < 0x8000 && bytes[offset] === 2 && bytes[offset + 1] === 2 && (bytes[offset + 2] & 0x80) === 0;
        if (rle) {
            if (((bytes[offset + 2] << 8) | bytes[offset + 3]) !== width) throw new Error("Radiance: invalid scanline width.");
            offset += 4;
            for (let c = 0; c < 4; c++) {
                for (let x = 0; x < width;) {
                    need(1);
                    const code = bytes[offset++];
                    const run = code > 128;
                    const count = run ? code - 128 : code;
                    if (!count || count > width - x) throw new Error("Radiance: invalid run.");
                    need(run ? 1 : count);
                    if (run) scan.fill(bytes[offset++], c * width + x, c * width + x + count);
                    else { for (let i = 0; i < count; i++) scan[c * width + x + i] = bytes[offset + i]; offset += count; }
                    x += count;
                }
            }
        } else {
            // Flat scanline: RGBE quadruples.
            need(width * 4);
            for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) scan[c * width + x] = bytes[offset++];
        }
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4, exponent = scan[3 * width + x];
            const scale = exponent ? 2 ** (exponent - 136) : 0;
            data[i] = scan[x] * scale;
            data[i + 1] = scan[width + x] * scale;
            data[i + 2] = scan[2 * width + x] * scale;
            data[i + 3] = 1;
        }
    }
    return { width, height, data };
}

/**
 * Largest value written into a half-float (RGBA16F / RGB16F) texture from HDR data: under the
 * half-float maximum (65504) with a margin, so filtering and blending stay finite. A brighter texel
 * (e.g. the sun of a real HDRI, often 1e5..1e6) would otherwise become +Infinity on upload, and
 * Infinity x 0 (fog transmittance, a black texel in a filter) turns into NaN.
 */
export const HALF_FLOAT_SAFE_MAX = 65000;

/** Half-float bits of HALF_FLOAT_SAFE_MAX rounded down (64992): replaces +/-Infinity and NaN in half data. */
const HALF_SAFE_BITS = 0x7bef;

/**
 * HDR pixel data made safe for a half-float texture: float values are clamped to
 * [-HALF_FLOAT_SAFE_MAX, HALF_FLOAT_SAFE_MAX] (NaN to 0); half-float data (`Uint16Array`) has its
 * Infinity / NaN codes replaced by the largest safe half (NaN by 0). Returns `data` itself when
 * nothing needs clamping (every HDRI under the limit uploads exactly as before), else a copy.
 * @template {Float32Array|Float64Array|Uint16Array} T
 * @param {T} data
 * @returns {T}
 */
export function ClampHalfFloat(data) {
    if (data instanceof Uint16Array) {
        let i = 0;
        while (i < data.length && (data[i] & 0x7c00) !== 0x7c00) i++;
        if (i === data.length) return data;
        const out = /** @type {T} */ (data.slice());
        for (; i < out.length; i++) {
            const bits = out[i];
            if ((bits & 0x7c00) === 0x7c00) out[i] = bits & 0x3ff ? 0 : (bits & 0x8000) | HALF_SAFE_BITS;
        }
        return out;
    }
    const max = HALF_FLOAT_SAFE_MAX;
    let i = 0;
    // `!(|v| <= max)` is also true for NaN.
    while (i < data.length && data[i] <= max && data[i] >= -max) i++;
    if (i === data.length) return data;
    const out = /** @type {T} */ (data.slice());
    for (; i < out.length; i++) {
        const value = out[i];
        out[i] = value > max ? max : value < -max ? -max : value === value ? value : 0;
    }
    return out;
}

/**
 * Fetches and decodes a `.hdr` file.
 * @param {string} url
 * @returns {Promise<{width: number, height: number, data: Float32Array}>}
 */
export async function LoadRadiance(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Radiance: ${url}: HTTP ${response.status}.`);
    return DecodeRadiance(await response.arrayBuffer());
}
