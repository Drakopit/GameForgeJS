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
 * CPU reference of AgX (#181): scene-linear sRGB in, display-linear sRGB out (before the clamp and the encode).
 * @param {ArrayLike<number>} rgb
 * @param {boolean} [punchy=false] - The punchy look.
 * @returns {number[]}
 */
export function Agx(rgb: ArrayLike<number>, punchy?: boolean): number[];
/**
 * CPU reference of Khronos PBR Neutral (#181): scene-linear in, display-linear out (before the clamp and the encode).
 * @param {ArrayLike<number>} rgb
 * @returns {number[]}
 */
export function PbrNeutral(rgb: ArrayLike<number>): number[];
/**
 * CPU reference of the whole transform for an RGB triple (#181; every transform): exposure, curve,
 * clamp, encode. AgX and PBR Neutral mix the channels, so they need this form.
 * @param {ArrayLike<number>} rgb - Scene-linear colour.
 * @param {string} transform
 * @param {number} [exposure=1]
 * @returns {number[]} Display values in [0, 1].
 */
export function ApplyOutputTransformRgb(rgb: ArrayLike<number>, transform: string, exposure?: number): number[];
/**
 * CPU reference of the whole transform for one channel: exposure, curve, clamp, encode.
 * (AgX and PBR Neutral mix channels: here the value is taken as a grey, see `ApplyOutputTransformRgb`.)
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
 * | `"agx-srgb"`         | AgX base (#181)                          | the piecewise sRGB OETF          |
 * | `"agx-punchy-srgb"`  | AgX with the "punchy" look (#181)        | the piecewise sRGB OETF          |
 * | `"pbr-neutral-srgb"` | Khronos PBR Neutral (#181)               | the piecewise sRGB OETF          |
 *
 * The ACES-fit constants are the ones the Arcanist pilot applies in its material
 * (GameForgeJS.Demos `examples/arcanist-arena-3d/material.js`): x(2.51x + 0.03) / (x(2.43x + 0.59) + 0.14).
 * `AcesFit`, `SrgbOetf` and `ApplyOutputTransform` are the CPU references of the GLSL below.
 *
 * #181: the ACES fit runs per channel, so a bright saturated colour (a neon tube's emissive, e.g.
 * (1, 0.2, 0.8) × 8) has every channel pushed towards 1: it turns white with a tint and its hue
 * skews. Two curves that keep colour were added (opt-in, the three above are unchanged):
 * - **AgX** (Troy Sobotka; the Blender 4 / Filament / three.js form): Rec.2020 inset, log2 encode
 *   over [−12.47, +4.03] EV around 0.18, a polynomial sigmoid fit, outset, back to linear sRGB.
 *   Hue-stable: bright colours go to white along their own hue (path to white) instead of skewing.
 *   `"agx-punchy-srgb"` adds the punchy look (power 1.35, saturation 1.4 on the encoded value).
 * - **Khronos PBR Neutral** (Khronos 3D Commerce, 2024): linear below 0.76 (base colours stay
 *   exact), above it the peak channel is compressed and the colour scaled with it (hue and
 *   saturation kept), with a gentle desaturation (0.15) of what is compressed.
 * They need the whole RGB triple: `ApplyOutputTransformRgb` is their CPU reference.
 */
/** @typedef {"none"|"aces-fit-gamma22"|"aces-fit-srgb"|"agx-srgb"|"agx-punchy-srgb"|"pbr-neutral-srgb"} OutputTransform An `outputTransform` of the HDR resolve (see WebGL3DRenderer). */
/**
 * The accepted `outputTransform` values.
 * @type {readonly OutputTransform[]}
 */
export const OUTPUT_TRANSFORMS: readonly OutputTransform[];
/**
 * An `outputTransform` of the HDR resolve (see WebGL3DRenderer).
 */
export type OutputTransform = "none" | "aces-fit-gamma22" | "aces-fit-srgb" | "agx-srgb" | "agx-punchy-srgb" | "pbr-neutral-srgb";
