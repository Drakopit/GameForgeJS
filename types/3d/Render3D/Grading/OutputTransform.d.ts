/**
 * The GLSL defines of a transform (throws on an unknown name).
 * @param {string} transform
 * @returns {readonly string[]}
 */
export function OutputTransformDefines(transform: string): readonly string[];
/**
 * Declarations and functions of the transform: `uSceneHdr`, `uExposure` and `gfOutputTransform(hdr)`,
 * which returns the display-encoded colour in [0, 1] (alpha clamped).
 * @param {string} transform
 * @returns {string}
 */
export function OutputTransformChunk(transform: string): string;
/**
 * The resolve fragment shader with a transform (no grading).
 * @param {string} transform
 * @returns {string}
 */
export function OutputTransformFragment(transform: string): string;
/**
 * The scene input of the fused tone map + grading pass (see `GradingFragment({ input })`): grading
 * reads the transformed HDR texel instead of an RGBA8 target.
 * @param {string} transform
 * @returns {{declarations: string, read: string}}
 */
export function OutputTransformInput(transform: string): {
    declarations: string;
    read: string;
};
/**
 * CPU reference of the ACES fit (one channel, unclamped).
 * @param {number} x - Scene-linear value (after exposure).
 * @returns {number}
 */
export function AcesFit(x: number): number;
/**
 * CPU reference of the exact sRGB OETF (IEC 61966-2-1), linear [0, 1] to encoded [0, 1].
 * @param {number} c
 * @returns {number}
 */
export function SrgbOetf(c: number): number;
/**
 * CPU reference of the whole transform for one channel: exposure, curve, clamp, encode.
 * @param {number} value - Scene-linear value.
 * @param {string} transform
 * @param {number} [exposure=1]
 * @returns {number} Display value in [0, 1].
 */
export function ApplyOutputTransform(value: number, transform: string, exposure?: number): number;
/**
 * Output transform for the opt-in HDR path (`new WebGL3DRenderer(canvas, { hdr: true, outputTransform })`).
 *
 * The HDR resolve reads the linear RGBA16F scene target, multiplies it by `exposure` (scene-linear,
 * before the curve), applies the tone curve, clamps to [0, 1] and encodes for the display:
 *
 * | Transform            | Curve                                    | Encode                           |
 * | -------------------- | ---------------------------------------- | -------------------------------- |
 * | `"none"`             | none                                     | none (a clamp, HDR-container mode) |
 * | `"aces-fit-gamma22"` | Narkowicz ACES fit (the #49 pilot curve) | `pow(c, 1 / 2.2)`                |
 * | `"aces-fit-srgb"`    | Narkowicz ACES fit                       | the piecewise sRGB OETF          |
 *
 * The ACES-fit constants are the ones the Arcanist pilot applies in its material
 * (GameForgeJS.Demos `examples/arcanist-arena-3d/material.js`): x(2.51x + 0.03) / (x(2.43x + 0.59) + 0.14).
 * `AcesFit`, `SrgbOetf` and `ApplyOutputTransform` are the CPU references of the GLSL below.
 */
/** @typedef {"none"|"aces-fit-gamma22"|"aces-fit-srgb"} OutputTransform An `outputTransform` of the HDR resolve (see WebGL3DRenderer). */
/**
 * The accepted `outputTransform` values.
 * @type {readonly OutputTransform[]}
 */
export const OUTPUT_TRANSFORMS: readonly OutputTransform[];
/**
 * An `outputTransform` of the HDR resolve (see WebGL3DRenderer).
 */
export type OutputTransform = "none" | "aces-fit-gamma22" | "aces-fit-srgb";
