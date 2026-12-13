/** CPU reference of gf_brdf (M2), term for term. Vectors are [x, y, z]; colours linear RGB. */
export const BRDF_MIN_ROUGHNESS: number;
export const BRDF_DIELECTRIC_F0: number;
/** GGX alpha (roughness², after the minimum). */
export function BrdfAlpha(roughness: number): number;
/** D: GGX normal distribution. */
export function DistributionGGX(NoH: number, alpha: number): number;
/** V: Smith GGX height-correlated visibility. */
export function VisibilitySmithGGXCorrelated(NoV: number, NoL: number, alpha: number): number;
/** F: Schlick Fresnel (per channel for an RGB f0). */
export function FresnelSchlick(f0: number, cosTheta: number): number;
export function FresnelSchlick(f0: number[], cosTheta: number): number[];
/** F0 = mix(0.04, albedo, metallic). */
export function BrdfF0(albedo: number[], metallic: number): number[];
/** albedo x (1 - metallic). */
export function BrdfDiffuseColor(albedo: number[], metallic: number): number[];
/** Radiance towards V from one light: (diffuse + π·D·V·F) · light · N·L. */
export function BrdfDirect(N: number[], V: number[], L: number[], light: number[], albedo: number[], roughness: number, metallic: number): number[];
/** irradiance x diffuse colour x occlusion. */
export function BrdfAmbient(irradiance: number[], albedo: number[], metallic: number, ao?: number): number[];
