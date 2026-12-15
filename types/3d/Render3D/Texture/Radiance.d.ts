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
export function DecodeRadiance(input: ArrayBuffer | Uint8Array): {
    width: number;
    height: number;
    data: Float32Array;
};
/**
 * HDR pixel data made safe for a half-float texture: float values are clamped to
 * [-HALF_FLOAT_SAFE_MAX, HALF_FLOAT_SAFE_MAX] (NaN to 0); half-float data (`Uint16Array`) has its
 * Infinity / NaN codes replaced by the largest safe half (NaN by 0). Returns `data` itself when
 * nothing needs clamping (every HDRI under the limit uploads exactly as before), else a copy.
 * @template {Float32Array|Float64Array|Uint16Array} T
 * @param {T} data
 * @returns {T}
 */
export function ClampHalfFloat<T extends Float32Array | Float64Array | Uint16Array>(data: T): T;
/**
 * Fetches and decodes a `.hdr` file.
 * @param {string} url
 * @returns {Promise<{width: number, height: number, data: Float32Array}>}
 */
export function LoadRadiance(url: string): Promise<{
    width: number;
    height: number;
    data: Float32Array;
}>;
/**
 * Largest value written into a half-float (RGBA16F / RGB16F) texture from HDR data: under the
 * half-float maximum (65504) with a margin, so filtering and blending stay finite. A brighter texel
 * (e.g. the sun of a real HDRI, often 1e5..1e6) would otherwise become +Infinity on upload, and
 * Infinity x 0 (fog transmittance, a black texel in a filter) turns into NaN.
 */
export const HALF_FLOAT_SAFE_MAX: 65000;
