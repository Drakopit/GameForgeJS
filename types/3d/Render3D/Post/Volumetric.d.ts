/**
 * Checks a volumetric value: `undefined`, `null`, `false`, `true` or an object of VOLUMETRIC_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.volumetric`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateVolumetric(value: unknown, path: string): {
    errors: {
        path: string;
        message: string;
    }[];
    warnings: {
        path: string;
        message: string;
    }[];
};
/**
 * A volumetric value as the renderer keeps it: null for `undefined` / `null` / `false`, the
 * defaults for `true`, the defaults overlaid with an object's keys otherwise (a fresh object;
 * `color` copied as `[r, g, b]`).
 * @param {unknown} value
 * @returns {VolumetricSettings|null}
 * @throws {TypeError} When the value is invalid (see ValidateVolumetric).
 */
export function ResolveVolumetric(value: unknown): VolumetricSettings | null;
/**
 * The half-resolution size of the volumetric targets for a frame (rounded up).
 * @param {number} width
 * @param {number} height
 * @returns {[number, number]}
 */
export function VolumetricSize(width: number, height: number): [number, number];
/**
 * Henyey-Greenstein phase × 4π (1 everywhere for g = 0), the CPU twin of the shader's.
 * @param {number} g - Anisotropy (-1, 1).
 * @param {number} cosTheta - Cosine of the scattering angle (1: straight on, the light behind the medium).
 * @returns {number}
 */
export function HenyeyGreenstein4Pi(g: number, cosTheta: number): number;
/**
 * Transmittance and in-scattered radiance of a ray through the medium without shadows or noise,
 * lit by a constant radiance `L` (the reference the shader integrates exactly): the analytic `exp`
 * fog with height fog of gf_fog for the same density, height density, base and falloff.
 * @param {{density: number, heightDensity: number, height: number, heightFalloff: number}} medium
 * @param {number[]} origin - Ray origin (world).
 * @param {number[]} direction - Unit ray direction.
 * @param {number} distance - Ray length.
 * @returns {{transmittance: number, opticalDepth: number}} `scatter = L · (1 − transmittance)`.
 */
export function VolumetricTransmittance(medium: {
    density: number;
    heightDensity: number;
    height: number;
    heightFalloff: number;
}, origin: number[], direction: number[], distance: number): {
    transmittance: number;
    opticalDepth: number;
};
/**
 * The raymarch fragment (half resolution, RGBA: in-scattered radiance, transmittance).
 * AAA-09: with `localShadows` (and `lights`), the point and spot lights' shafts are shadowed by
 * their local shadow maps (one depth test per march point: GF_VOL_LOCAL_SHADOWS).
 * #181: with `clustered` (and `lights`), every point and spot light of each march point's cluster
 * scatters (GF_VOL_CLUSTERED: the lit programs' cluster data, `uVolLightScattering` scales them).
 * @param {{steps: number, csm?: boolean, noise?: boolean, lights?: boolean, localShadows?: boolean, clustered?: boolean}} options
 * @returns {string}
 */
export function VolumetricMarchFragment({ steps, csm, noise, lights, localShadows, clustered }: {
    steps: number;
    csm?: boolean;
    noise?: boolean;
    lights?: boolean;
    localShadows?: boolean;
    clustered?: boolean;
}): string;
/**
 * G15 volumetric fog (opt-in, AAA-03): a raymarched participating medium at half resolution,
 * lit by the directional light through its shadow map (light shafts, "god rays"), by an ambient
 * in-scattered colour and optionally by the frame's point and spot lights; composited over the
 * opaque pass, before the transparent meshes, the bloom and the output transform.
 *
 * - **Medium.** Extinction `σ(p) = density + heightDensity · exp(−heightFalloff · (y − height))`,
 *   the same model as the analytic fog of gf_fog (`exp` mode with its height fog): each march
 *   segment's optical depth is integrated exactly (constant part × length, height part in closed
 *   form), so a homogeneous or height-only medium needs no steps to be right and does not change
 *   with `steps`. `noise` > 0 multiplies each segment by `1 + noise · (2·fbm − 1)` (two octaves of
 *   3D value noise at `noiseScale` per unit), scrolled by the scene's wind × `noiseSpeed`.
 * - **In-scattering.** Per segment `L = color + sun · lightScattering · 4π·HG(g, cosθ) · V(p)`
 *   (+ local lights): `color` is the ambient in-scattered radiance (left out: the scene fog's
 *   colour, so with no light the result *is* the analytic `exp` fog); `HG` is the
 *   Henyey-Greenstein phase with anisotropy `g` (`4π·HG` is 1 for g = 0); `V` the shadow map's
 *   visibility (1 sample per segment: the single fitted map, or with cascades the cascade the
 *   point's view depth falls in; outside the maps: lit). Energy-conserving segment integration
 *   (Hillaire 2015): `scatter += T · L · (1 − e^(−τ))`, `T ·= e^(−τ)`.
 * - **March.** `steps` segments from the camera to the opaque depth or `maxDistance`, spaced
 *   quadratically (finer near the camera); the light is sampled at a jittered point of each
 *   segment (interleaved gradient noise per pixel, fixed: a static camera sees a static image).
 *   Past `maxDistance` the rest of the ray to an opaque surface is integrated analytically, lit
 *   and unshadowed (no shafts there, the same fog as before it); the sky is marched to
 *   `maxDistance` only.
 * - **Blur and upsample.** Two separable 7-tap bilateral passes at half resolution (Gaussian ×
 *   view-depth weight), then a full-resolution composite whose four half-resolution taps are
 *   weighted by their depth difference to the pixel's own (joint bilateral upsample, as G7), drawn
 *   with `ONE, SRC_ALPHA` blending: `colour · T + scatter`. Scene-linear (RGBA16F half-resolution
 *   targets) in HDR; in LDR the display-referred frame is fogged the way gf_fog fogs it.
 *
 * The opaque depth is the main pass's own (one depth blit into the G16 scene-copy target, so a
 * frame that would be drawn on the canvas is drawn offscreen and shown at the end, as G16 does).
 * Transparent meshes, drawn after, keep their analytic fog only. The volumetric fog is a medium
 * of its own, *added to* the scene's analytic fog: with both on, a surface is fogged by both.
 *
 * Without `volumetric` (and no scene / profile value), nothing here runs and the frame is the
 * one drawn before G15. WebGL only (froxels on WebGPU are G21).
 */
/**
 * Defaults of `volumetric: true` (and of the keys an object leaves out).
 * @type {Readonly<VolumetricSettings>}
 */
export const VOLUMETRIC_DEFAULTS: Readonly<VolumetricSettings>;
/** Smallest and largest `steps`. */
export const VOLUMETRIC_MIN_STEPS: 4;
export const VOLUMETRIC_MAX_STEPS: 128;
/** Point and spot lights the medium is lit by at most (`localLights`): the most relevant at the camera. */
export const VOLUMETRIC_MAX_POINTS: 4;
export const VOLUMETRIC_MAX_SPOTS: 2;
/**
 * The volumetric settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.volumetric` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ volumetric })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const VOLUMETRIC_FIELDS: readonly Readonly<SchemaField>[];
/**
 * One separable bilateral blur pass (half resolution): 7 taps along `uAxis`, Gaussian (σ = 2 texels)
 * × a Gaussian of the view-depth difference over 10% of the centre's depth.
 */
export const VOLUMETRIC_BLUR_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2DArray;\nuniform highp sampler2D uDepth;     // full-resolution window depth of the opaque pass\nuniform vec4 uLinear;               // window depth -> view z: (x·zn + y) / (z·zn + w), zn the NDC depth\nout vec4 outColor;\n\nfloat gfVolViewZ(float depth) {\n    float zn = depth * 2.0 - 1.0;\n    return abs((uLinear.x * zn + uLinear.y) / (uLinear.z * zn + uLinear.w));\n}\n// The full-resolution texel a half-resolution texel stands for (its depth and its march).\nivec2 gfVolFull(ivec2 texel) {\n    return min(texel * 2, textureSize(uDepth, 0) - 1);\n}\nuniform sampler2D uSource;\nuniform ivec2 uAxis;\nvoid main() {\n    ivec2 texel = ivec2(gl_FragCoord.xy);\n    ivec2 size = textureSize(uSource, 0);\n    float z = gfVolViewZ(texelFetch(uDepth, gfVolFull(texel), 0).r);\n    float tolerance = max(z * 0.1, 0.05);\n    vec4 sum = vec4(0.0);\n    float total = 0.0;\n    for (int i = -3; i <= 3; i++) {\n        ivec2 tap = clamp(texel + uAxis * i, ivec2(0), size - 1);\n        float dz = (gfVolViewZ(texelFetch(uDepth, gfVolFull(tap), 0).r) - z) / tolerance;\n        float weight = exp(-float(i * i) / 8.0 - dz * dz);\n        sum += texelFetch(uSource, tap, 0) * weight;\n        total += weight;\n    }\n    outColor = sum / total;\n}";
/**
 * The full-resolution composite: joint bilateral upsample of the half-resolution result (four
 * texels, bilinear × depth weights; the nearest in depth when every one is off the surface),
 * blended `ONE, SRC_ALPHA` into the scene: `colour · transmittance + scatter`.
 */
export const VOLUMETRIC_COMPOSITE_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2DArray;\nuniform highp sampler2D uDepth;     // full-resolution window depth of the opaque pass\nuniform vec4 uLinear;               // window depth -> view z: (x·zn + y) / (z·zn + w), zn the NDC depth\nout vec4 outColor;\n\nfloat gfVolViewZ(float depth) {\n    float zn = depth * 2.0 - 1.0;\n    return abs((uLinear.x * zn + uLinear.y) / (uLinear.z * zn + uLinear.w));\n}\n// The full-resolution texel a half-resolution texel stands for (its depth and its march).\nivec2 gfVolFull(ivec2 texel) {\n    return min(texel * 2, textureSize(uDepth, 0) - 1);\n}\nuniform sampler2D uFog;\nvoid main() {\n    ivec2 pixel = ivec2(gl_FragCoord.xy);\n    float z = gfVolViewZ(texelFetch(uDepth, pixel, 0).r);\n    vec2 p = vec2(pixel) * 0.5;\n    ivec2 cell = ivec2(floor(p)), last = textureSize(uFog, 0) - 1;\n    vec2 f = p - floor(p);\n    ivec2 c0 = clamp(cell, ivec2(0), last), c1 = clamp(cell + 1, ivec2(0), last);\n    ivec2 t[4] = ivec2[4](c0, ivec2(c1.x, c0.y), ivec2(c0.x, c1.y), c1);\n    vec4 bilinear = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);\n    float tolerance = max(z * 0.05, 0.05);\n    vec4 sum = vec4(0.0);\n    float total = 0.0, best = 1e30;\n    vec4 nearest = vec4(0.0, 0.0, 0.0, 1.0);\n    for (int i = 0; i < 4; i++) {\n        vec4 value = texelFetch(uFog, t[i], 0);\n        float dz = abs(gfVolViewZ(texelFetch(uDepth, gfVolFull(t[i]), 0).r) - z) / tolerance;\n        float weight = bilinear[i] * exp(-dz * dz);\n        sum += value * weight;\n        total += weight;\n        if (dz < best) { best = dz; nearest = value; }\n    }\n    outColor = total > 0.02 ? sum / total : nearest;\n}";
/**
 * Volumetric fog as the renderer keeps it (`ResolveVolumetric`, `renderer.volumetric`).
 */
export type VolumetricSettings = {
    /**
     * - Draw it (false keeps the values for later).
     */
    enabled: boolean;
    /**
     * - Constant extinction per unit.
     */
    density: number;
    /**
     * - Extra extinction at `height`, thinning out above it.
     */
    heightDensity: number;
    /**
     * - World height of `heightDensity`.
     */
    height: number;
    /**
     * - Exponential falloff of the height part per unit.
     */
    heightFalloff: number;
    /**
     * - Henyey-Greenstein g, [-0.95, 0.95].
     */
    anisotropy: number;
    /**
     * - Multiplier of the scattered direct light.
     */
    lightScattering: number;
    /**
     * - Ambient in-scattered radiance (null: the scene fog's colour).
     */
    color: number[] | null;
    /**
     * - Density variation by 3D noise, [0, 1].
     */
    noise: number;
    /**
     * - Noise frequency per unit.
     */
    noiseScale: number;
    /**
     * - Multiplier of the wind scrolling the noise.
     */
    noiseSpeed: number;
    /**
     * - March segments per half-resolution pixel.
     */
    steps: number;
    /**
     * - Marched distance.
     */
    maxDistance: number;
    /**
     * - Point and spot lights scatter too.
     */
    localLights: boolean;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
