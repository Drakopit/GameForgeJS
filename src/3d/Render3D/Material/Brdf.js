/**
 * CPU reference of gf_brdf (M2, `brdf: "ggx"`), term for term: GGX distribution, Smith
 * height-correlated visibility, Schlick Fresnel, Lambert diffuse x (1 - metallic), F0 =
 * mix(0.04, albedo, metallic). Used by the tests and the material chart check
 * (scripts/brdf-chart-check.mjs); the renderer does not call it.
 *
 * Vectors are [x, y, z] arrays; colours are linear RGB arrays.
 */

/** Smallest perceptual roughness (GF_BRDF_MIN_ROUGHNESS). */
export const BRDF_MIN_ROUGHNESS = 0.045;
/** Dielectric reflectance at normal incidence. */
export const BRDF_DIELECTRIC_F0 = 0.04;

const clamp01 = value => Math.min(Math.max(value, 0), 1);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/**
 * GGX alpha (roughness², after the minimum).
 * @param {number} roughness
 * @returns {number}
 */
export function BrdfAlpha(roughness) {
    const r = Math.min(Math.max(roughness, BRDF_MIN_ROUGHNESS), 1);
    return r * r;
}

/**
 * D: GGX / Trowbridge-Reitz normal distribution.
 * @param {number} NoH
 * @param {number} alpha
 * @returns {number}
 */
export function DistributionGGX(NoH, alpha) {
    const a2 = alpha * alpha;
    const d = NoH * NoH * (a2 - 1) + 1;
    return a2 / (Math.PI * d * d);
}

/**
 * V: Smith GGX height-correlated visibility, G / (4 N·L N·V).
 * @param {number} NoV
 * @param {number} NoL
 * @param {number} alpha
 * @returns {number}
 */
export function VisibilitySmithGGXCorrelated(NoV, NoL, alpha) {
    const a2 = alpha * alpha;
    const lambdaV = NoL * Math.sqrt(NoV * NoV * (1 - a2) + a2);
    const lambdaL = NoV * Math.sqrt(NoL * NoL * (1 - a2) + a2);
    return 0.5 / Math.max(lambdaV + lambdaL, 1e-7);
}

/**
 * F: Schlick Fresnel, per channel of `f0` (a number or an RGB array).
 * @overload
 * @param {number} f0
 * @param {number} cosTheta
 * @returns {number}
 */
/**
 * @overload
 * @param {number[]} f0
 * @param {number} cosTheta
 * @returns {number[]}
 */
/**
 * @param {number|number[]} f0
 * @param {number} cosTheta
 * @returns {number|number[]}
 */
export function FresnelSchlick(f0, cosTheta) {
    const k = Math.pow(1 - clamp01(cosTheta), 5);
    return Array.isArray(f0) ? f0.map(f => f + (1 - f) * k) : f0 + (1 - f0) * k;
}

/**
 * F0 = mix(0.04, albedo, metallic).
 * @param {number[]} albedo
 * @param {number} metallic
 * @returns {number[]}
 */
export function BrdfF0(albedo, metallic) {
    const m = clamp01(metallic);
    return albedo.map(a => BRDF_DIELECTRIC_F0 + (a - BRDF_DIELECTRIC_F0) * m);
}

/**
 * Lambert diffuse colour: albedo x (1 - metallic).
 * @param {number[]} albedo
 * @param {number} metallic
 * @returns {number[]}
 */
export function BrdfDiffuseColor(albedo, metallic) {
    const k = 1 - clamp01(metallic);
    return albedo.map(a => a * k);
}

/**
 * Radiance towards V from one light (gfBrdfDirect): (diffuse + π·D·V·F) · light · N·L, in the
 * engine's light units (a white Lambert surface returns light · N·L).
 * @param {number[]} N - Unit normal.
 * @param {number[]} V - Unit direction to the viewer.
 * @param {number[]} L - Unit direction to the light.
 * @param {number[]} light - Light colour x intensity (x shadow, attenuation).
 * @param {number[]} albedo
 * @param {number} roughness
 * @param {number} metallic
 * @returns {number[]} Linear RGB.
 */
export function BrdfDirect(N, V, L, light, albedo, roughness, metallic) {
    const NoL = clamp01(dot(N, L));
    if (NoL <= 0) return [0, 0, 0];
    const NoV = Math.max(dot(N, V), 1e-4);
    const H = normalize([L[0] + V[0], L[1] + V[1], L[2] + V[2]]);
    const NoH = clamp01(dot(N, H)), VoH = clamp01(dot(V, H));
    const alpha = BrdfAlpha(roughness);
    const F = FresnelSchlick(BrdfF0(albedo, metallic), VoH);
    const DV = DistributionGGX(NoH, alpha) * VisibilitySmithGGXCorrelated(NoV, NoL, alpha);
    const diffuse = BrdfDiffuseColor(albedo, metallic);
    return diffuse.map((d, c) => (d + Math.PI * DV * F[c]) * light[c] * NoL);
}

/**
 * Ambient without IBL (gfBrdfAmbient): irradiance x diffuse colour x occlusion.
 * @param {number[]} irradiance
 * @param {number[]} albedo
 * @param {number} metallic
 * @param {number} [ao=1]
 * @returns {number[]}
 */
export function BrdfAmbient(irradiance, albedo, metallic, ao = 1) {
    return BrdfDiffuseColor(albedo, metallic).map((d, c) => irradiance[c] * d * ao);
}
