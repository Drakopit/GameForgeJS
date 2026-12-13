// @ts-check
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
export const OUTPUT_TRANSFORMS = Object.freeze(["none", "aces-fit-gamma22", "aces-fit-srgb"]);

/**
 * GLSL defines per transform: GF_OUTPUT_ACES_FIT selects the curve, GF_OUTPUT_SRGB / GF_OUTPUT_GAMMA22 the encode.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
const DEFINES = Object.freeze({
    "none": Object.freeze([]),
    "aces-fit-gamma22": Object.freeze(["GF_OUTPUT_ACES_FIT", "GF_OUTPUT_GAMMA22"]),
    "aces-fit-srgb": Object.freeze(["GF_OUTPUT_ACES_FIT", "GF_OUTPUT_SRGB"]),
});

/**
 * The GLSL defines of a transform (throws on an unknown name).
 * @param {string} transform
 * @returns {readonly string[]}
 */
export function OutputTransformDefines(transform) {
    const defines = Object.hasOwn(DEFINES, transform) ? DEFINES[transform] : null;
    if (!defines) throw new TypeError(`Unknown outputTransform "${transform}" (expected ${OUTPUT_TRANSFORMS.map(name => `"${name}"`).join(", ")}).`);
    return defines;
}

/**
 * Declarations and functions of the transform: `uSceneHdr`, `uExposure` and `gfOutputTransform(hdr)`,
 * which returns the display-encoded colour in [0, 1] (alpha clamped).
 * @param {string} transform
 * @returns {string}
 */
export function OutputTransformChunk(transform) {
    return `${OutputTransformDefines(transform).map(name => `#define ${name}\n`).join("")}uniform highp sampler2D uSceneHdr;
uniform float uExposure;
vec3 gfAcesFit(vec3 x) {
    return (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
}
vec3 gfSrgbOetf(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec4 gfOutputTransform(vec4 hdr) {
    vec3 c = max(hdr.rgb * uExposure, vec3(0.0));
#ifdef GF_OUTPUT_ACES_FIT
    c = gfAcesFit(c);
#endif
    c = clamp(c, 0.0, 1.0);
#if defined(GF_OUTPUT_SRGB)
    c = gfSrgbOetf(c);
#elif defined(GF_OUTPUT_GAMMA22)
    c = pow(c, vec3(1.0 / 2.2));
#endif
    return vec4(c, clamp(hdr.a, 0.0, 1.0));
}`;
}

/** The scene texel under the fragment, through the transform (the full-screen pass reads texel for texel). */
const READ = "gfOutputTransform(texelFetch(uSceneHdr, ivec2(gl_FragCoord.xy), 0))";

/**
 * The resolve fragment shader with a transform (no grading).
 * @param {string} transform
 * @returns {string}
 */
export function OutputTransformFragment(transform) {
    return `#version 300 es
precision highp float;
${OutputTransformChunk(transform)}
out vec4 outColor;
void main() {
    outColor = ${READ};
}`;
}

/**
 * The scene input of the fused tone map + grading pass (see `GradingFragment({ input })`): grading
 * reads the transformed HDR texel instead of an RGBA8 target.
 * @param {string} transform
 * @returns {{declarations: string, read: string}}
 */
export function OutputTransformInput(transform) {
    return { declarations: OutputTransformChunk(transform), read: READ };
}

/**
 * CPU reference of the ACES fit (one channel, unclamped).
 * @param {number} x - Scene-linear value (after exposure).
 * @returns {number}
 */
export function AcesFit(x) {
    return (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
}

/**
 * CPU reference of the exact sRGB OETF (IEC 61966-2-1), linear [0, 1] to encoded [0, 1].
 * @param {number} c
 * @returns {number}
 */
export function SrgbOetf(c) {
    return c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/**
 * CPU reference of the whole transform for one channel: exposure, curve, clamp, encode.
 * @param {number} value - Scene-linear value.
 * @param {string} transform
 * @param {number} [exposure=1]
 * @returns {number} Display value in [0, 1].
 */
export function ApplyOutputTransform(value, transform, exposure = 1) {
    const defines = OutputTransformDefines(transform);
    let c = Math.max(value * exposure, 0);
    if (defines.includes("GF_OUTPUT_ACES_FIT")) c = AcesFit(c);
    c = Math.min(Math.max(c, 0), 1);
    if (defines.includes("GF_OUTPUT_SRGB")) c = SrgbOetf(c);
    else if (defines.includes("GF_OUTPUT_GAMMA22")) c = Math.pow(c, 1 / 2.2);
    return c;
}
