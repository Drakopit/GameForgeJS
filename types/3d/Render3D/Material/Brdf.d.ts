/**
 * GGX alpha (roughness², after the minimum).
 * @param {number} roughness
 * @returns {number}
 */
export function BrdfAlpha(roughness: number): number;
/**
 * D: GGX / Trowbridge-Reitz normal distribution.
 * @param {number} NoH
 * @param {number} alpha
 * @returns {number}
 */
export function DistributionGGX(NoH: number, alpha: number): number;
/**
 * V: Smith GGX height-correlated visibility, G / (4 N·L N·V).
 * @param {number} NoV
 * @param {number} NoL
 * @param {number} alpha
 * @returns {number}
 */
export function VisibilitySmithGGXCorrelated(NoV: number, NoL: number, alpha: number): number;
/**
 * F: Schlick Fresnel, per channel of `f0` (a number or an RGB array).
 * @overload
 * @param {number} f0
 * @param {number} cosTheta
 * @returns {number}
 */
export function FresnelSchlick(f0: number, cosTheta: number): number;
/**
 * @overload
 * @param {number[]} f0
 * @param {number} cosTheta
 * @returns {number[]}
 */
export function FresnelSchlick(f0: number[], cosTheta: number): number[];
/**
 * F0 = mix(0.04, albedo, metallic).
 * @param {number[]} albedo
 * @param {number} metallic
 * @returns {number[]}
 */
export function BrdfF0(albedo: number[], metallic: number): number[];
/**
 * Lambert diffuse colour: albedo x (1 - metallic).
 * @param {number[]} albedo
 * @param {number} metallic
 * @returns {number[]}
 */
export function BrdfDiffuseColor(albedo: number[], metallic: number): number[];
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
export function BrdfDirect(N: number[], V: number[], L: number[], light: number[], albedo: number[], roughness: number, metallic: number): number[];
/**
 * Ambient without IBL (gfBrdfAmbient): irradiance x diffuse colour x occlusion.
 * @param {number[]} irradiance
 * @param {number[]} albedo
 * @param {number} metallic
 * @param {number} [ao=1]
 * @returns {number[]}
 */
export function BrdfAmbient(irradiance: number[], albedo: number[], metallic: number, ao?: number): number[];
/**
 * CPU reference of gf_brdf (M2, `brdf: "ggx"`), term for term: GGX distribution, Smith
 * height-correlated visibility, Schlick Fresnel, Lambert diffuse x (1 - metallic), F0 =
 * mix(0.04, albedo, metallic). Used by the tests and the material chart check
 * (scripts/brdf-chart-check.mjs); the renderer does not call it.
 *
 * Vectors are [x, y, z] arrays; colours are linear RGB arrays.
 */
/** Smallest perceptual roughness (GF_BRDF_MIN_ROUGHNESS). */
export const BRDF_MIN_ROUGHNESS: 0.045;
/** Dielectric reflectance at normal incidence. */
export const BRDF_DIELECTRIC_F0: 0.04;
