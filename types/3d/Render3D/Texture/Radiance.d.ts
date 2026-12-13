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
 * Fetches and decodes a `.hdr` file.
 * @param {string} url
 * @returns {Promise<{width: number, height: number, data: Float32Array}>}
 */
export function LoadRadiance(url: string): Promise<{
    width: number;
    height: number;
    data: Float32Array;
}>;
