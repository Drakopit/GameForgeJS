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
export const OUTPUT_TRANSFORMS = Object.freeze(["none", "aces-fit-gamma22", "aces-fit-srgb", "agx-srgb", "agx-punchy-srgb", "pbr-neutral-srgb"]);

/**
 * GLSL defines per transform: GF_OUTPUT_ACES_FIT / GF_OUTPUT_AGX (+ GF_OUTPUT_AGX_PUNCHY) /
 * GF_OUTPUT_PBR_NEUTRAL select the curve, GF_OUTPUT_SRGB / GF_OUTPUT_GAMMA22 the encode.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
const DEFINES = Object.freeze({
    "none": Object.freeze([]),
    "aces-fit-gamma22": Object.freeze(["GF_OUTPUT_ACES_FIT", "GF_OUTPUT_GAMMA22"]),
    "aces-fit-srgb": Object.freeze(["GF_OUTPUT_ACES_FIT", "GF_OUTPUT_SRGB"]),
    "agx-srgb": Object.freeze(["GF_OUTPUT_AGX", "GF_OUTPUT_SRGB"]),
    "agx-punchy-srgb": Object.freeze(["GF_OUTPUT_AGX", "GF_OUTPUT_AGX_PUNCHY", "GF_OUTPUT_SRGB"]),
    "pbr-neutral-srgb": Object.freeze(["GF_OUTPUT_PBR_NEUTRAL", "GF_OUTPUT_SRGB"]),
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
    const defines = OutputTransformDefines(transform);
    // #181: the AgX / PBR Neutral functions only in their own programs (the others keep their bytes).
    const extra = defines.includes("GF_OUTPUT_AGX") ? AGX_GLSL : defines.includes("GF_OUTPUT_PBR_NEUTRAL") ? PBR_NEUTRAL_GLSL : "";
    return `${defines.map(name => `#define ${name}\n`).join("")}uniform highp sampler2D uSceneHdr;
uniform float uExposure;
vec3 gfAcesFit(vec3 x) {
    return (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
}${extra}
vec3 gfSrgbOetf(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec4 gfOutputTransform(vec4 hdr) {
    vec3 c = max(hdr.rgb * uExposure, vec3(0.0));
#ifdef GF_OUTPUT_ACES_FIT
    c = gfAcesFit(c);
#endif${extra === AGX_GLSL ? "\n    c = gfAgx(c);" : extra ? "\n    c = gfPbrNeutral(c);" : ""}
    c = clamp(c, 0.0, 1.0);
#if defined(GF_OUTPUT_SRGB)
    c = gfSrgbOetf(c);
#elif defined(GF_OUTPUT_GAMMA22)
    c = pow(c, vec3(1.0 / 2.2));
#endif
    return vec4(c, clamp(hdr.a, 0.0, 1.0));
}`;
}

/** #181: AgX (base, optional punchy look) in GLSL; `Agx` is its CPU reference. */
const AGX_GLSL = `
// AgX (#181): Rec.2020 inset, log2 encode, sigmoid fit, outset; linear sRGB out.
vec3 gfAgxContrast(vec3 x) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 gfAgx(vec3 color) {
    const mat3 toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
    const mat3 fromRec2020 = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
    const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
        vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
    const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
        vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
    const float minEv = -12.47393, maxEv = 4.026069;
    vec3 c = inset * (toRec2020 * color);
    c = clamp((log2(max(c, 1e-10)) - minEv) / (maxEv - minEv), 0.0, 1.0);
    c = gfAgxContrast(c);
#ifdef GF_OUTPUT_AGX_PUNCHY
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = pow(max(c, 0.0), vec3(1.35));
    c = luma + 1.4 * (c - luma);
#endif
    c = outset * c;
    return fromRec2020 * pow(max(c, 0.0), vec3(2.2));
}`;

/** #181: Khronos PBR Neutral in GLSL; `PbrNeutral` is its CPU reference. */
const PBR_NEUTRAL_GLSL = `
// Khronos PBR Neutral (#181): linear below 0.76, the peak compressed above it (hue kept).
vec3 gfPbrNeutral(vec3 color) {
    const float start = 0.8 - 0.04;
    const float desaturation = 0.15;
    float x = min(color.r, min(color.g, color.b));
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    color -= offset;
    float peak = max(color.r, max(color.g, color.b));
    if (peak < start) return color;
    const float d = 1.0 - start;
    float newPeak = 1.0 - d * d / (peak + d - start);
    color *= newPeak / peak;
    float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
    return mix(color, vec3(newPeak), g);
}`;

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

const AGX_TO_REC2020 = [[0.6274, 0.3293, 0.0433], [0.0691, 0.9195, 0.0113], [0.0164, 0.0880, 0.8956]];
const AGX_FROM_REC2020 = [[1.6605, -0.5876, -0.0728], [-0.1246, 1.1329, -0.0083], [-0.0182, -0.1006, 1.1187]];
const AGX_INSET = [[0.856627153315983, 0.0951212405381588, 0.0482516061458583], [0.137318972929847, 0.761241990602591, 0.101439036467562], [0.11189821299995, 0.0767994186031903, 0.811302368396859]];
const AGX_OUTSET = [[1.1271005818144368, -0.11060664309660323, -0.016493938717834573], [-0.1413297634984383, 1.157823702216272, -0.016493938717834257], [-0.14132976349843826, -0.11060664309660294, 1.2519364065950405]];
const multiply = (m, v) => m.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);

/**
 * CPU reference of AgX (#181): scene-linear sRGB in, display-linear sRGB out (before the clamp and the encode).
 * @param {ArrayLike<number>} rgb
 * @param {boolean} [punchy=false] - The punchy look.
 * @returns {number[]}
 */
export function Agx(rgb, punchy = false) {
    const minEv = -12.47393, maxEv = 4.026069;
    let c = multiply(AGX_INSET, multiply(AGX_TO_REC2020, rgb));
    c = c.map(v => Math.min(Math.max((Math.log2(Math.max(v, 1e-10)) - minEv) / (maxEv - minEv), 0), 1));
    c = c.map(x => { const x2 = x * x, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; });
    if (punchy) {
        const luma = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        c = c.map(v => luma + 1.4 * (Math.pow(Math.max(v, 0), 1.35) - luma));
    }
    c = multiply(AGX_OUTSET, c);
    return multiply(AGX_FROM_REC2020, c.map(v => Math.pow(Math.max(v, 0), 2.2)));
}

/**
 * CPU reference of Khronos PBR Neutral (#181): scene-linear in, display-linear out (before the clamp and the encode).
 * @param {ArrayLike<number>} rgb
 * @returns {number[]}
 */
export function PbrNeutral(rgb) {
    const start = 0.8 - 0.04, desaturation = 0.15;
    const x = Math.min(rgb[0], rgb[1], rgb[2]);
    const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    let c = [rgb[0] - offset, rgb[1] - offset, rgb[2] - offset];
    const peak = Math.max(c[0], c[1], c[2]);
    if (peak < start) return c;
    const d = 1 - start;
    const newPeak = 1 - d * d / (peak + d - start);
    c = c.map(v => v * newPeak / peak);
    const g = 1 - 1 / (desaturation * (peak - newPeak) + 1);
    return c.map(v => v + (newPeak - v) * g);
}

/**
 * CPU reference of the whole transform for an RGB triple (#181; every transform): exposure, curve,
 * clamp, encode. AgX and PBR Neutral mix the channels, so they need this form.
 * @param {ArrayLike<number>} rgb - Scene-linear colour.
 * @param {string} transform
 * @param {number} [exposure=1]
 * @returns {number[]} Display values in [0, 1].
 */
export function ApplyOutputTransformRgb(rgb, transform, exposure = 1) {
    const defines = OutputTransformDefines(transform);
    let c = [0, 1, 2].map(i => Math.max(rgb[i] * exposure, 0));
    if (defines.includes("GF_OUTPUT_ACES_FIT")) c = c.map(AcesFit);
    else if (defines.includes("GF_OUTPUT_AGX")) c = Agx(c, defines.includes("GF_OUTPUT_AGX_PUNCHY"));
    else if (defines.includes("GF_OUTPUT_PBR_NEUTRAL")) c = PbrNeutral(c);
    return c.map(v => {
        v = Math.min(Math.max(v, 0), 1);
        if (defines.includes("GF_OUTPUT_SRGB")) return SrgbOetf(v);
        if (defines.includes("GF_OUTPUT_GAMMA22")) return Math.pow(v, 1 / 2.2);
        return v;
    });
}

/**
 * CPU reference of the whole transform for one channel: exposure, curve, clamp, encode.
 * (AgX and PBR Neutral mix channels: here the value is taken as a grey, see `ApplyOutputTransformRgb`.)
 * @param {number} value - Scene-linear value.
 * @param {string} transform
 * @param {number} [exposure=1]
 * @returns {number} Display value in [0, 1].
 */
export function ApplyOutputTransform(value, transform, exposure = 1) {
    const defines = OutputTransformDefines(transform);
    if (defines.includes("GF_OUTPUT_AGX") || defines.includes("GF_OUTPUT_PBR_NEUTRAL")) return ApplyOutputTransformRgb([value, value, value], transform, exposure)[0];
    let c = Math.max(value * exposure, 0);
    if (defines.includes("GF_OUTPUT_ACES_FIT")) c = AcesFit(c);
    c = Math.min(Math.max(c, 0), 1);
    if (defines.includes("GF_OUTPUT_SRGB")) c = SrgbOetf(c);
    else if (defines.includes("GF_OUTPUT_GAMMA22")) c = Math.pow(c, 1 / 2.2);
    return c;
}
