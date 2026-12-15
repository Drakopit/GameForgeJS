/**
 * The GF_PBR form of a built-in lit fragment source (its #defines already added), or null when the
 * source lacks one of the edit points (a project's own `standard_fs` override): the caller then
 * draws with the legacy program.
 * @param {string} fragment - Lit fragment GLSL with includes expanded.
 * @returns {string|null}
 */
export function PbrFragment(fragment: string): string | null;
/**
 * The GF_WET form of a GF_PBR (or GF_IBL) fragment: gf_wet before main() and the two edits, or
 * null when the source lacks an edit point (a project's own `standard_fs`): the renderer then
 * draws it dry.
 * @param {string} fragment - GF_PBR fragment GLSL.
 * @returns {string|null}
 */
export function WetFragment(fragment: string): string | null;
/**
 * DEM-02: the GF_PUDDLE_RIPPLES form of a GF_WET fragment (see WetFragment): gf_ripples before
 * main() and the edit after the wet response, or null without that line (the renderer then draws
 * still puddles). Only drawn for a material with `puddleRipples` above 0.
 * @param {string} fragment - GF_WET fragment GLSL.
 * @returns {string|null}
 */
export function RipplesFragment(fragment: string): string | null;
/**
 * SHD-01: the GF_PBR form of a `surface` ShaderMaterial fragment (a `.gfshader` with
 * `render.brdf: "ggx"`): gfShade() lights the GFSurface through gfLightingPbr() (GGX / Smith /
 * Schlick, the lighting of a `brdf: "ggx"` StandardMaterial) instead of gfLighting(), so the
 * GF_IBL, GF_PROBES and GF_SSR variants (IblFragment, ReflectionFragment) apply to it too: a
 * graph's metal and mirror reflect the environment, the probes around it and the screen. Null when
 * the source does not shade through gf_surface (a hand-written stage): the renderer then draws it
 * with its own lighting.
 * @param {string} fragment - A surface fragment with its includes expanded.
 * @returns {string|null}
 */
export function SurfacePbrFragment(fragment: string): string | null;
/** @typedef {"legacy"|"ggx"} BrdfModel A material `brdf`: the default lit model or the opt-in microfacet one (M2). */
/**
 * Material `brdf` values: the default lit model and the opt-in microfacet one (M2).
 * @type {readonly BrdfModel[]}
 */
export const BRDF_MODELS: readonly BrdfModel[];
/**
 * Edits that turn the built-in lit fragment into its GF_PBR variant. The legacy program's source
 * stays byte-for-byte what it was: the variant is derived from it at compile time, so a material
 * without `brdf: "ggx"` compiles exactly the GLSL it compiled before.
 *
 * - lighting through gf_pbr (GGX / Smith / Schlick, diffuse ambient) instead of gfLighting();
 * - glTF map semantics: metallic = metallic x ORM.b, emissive = emissiveColor x emissiveMap,
 *   and ORM.r is read as occlusion only when `ormOcclusion` (uOrmOcclusion) says so.
 */
export const PBR_EDITS: readonly (Readonly<{
    find: "    float metallic = uHasOrmMap ? orm.b : uMetallic;";
    replace: "    float metallic = uHasOrmMap ? orm.b * uMetallic : uMetallic;";
}> | Readonly<{
    find: "    float ao = uHasAoMap ? texture(uAoMap, surfaceUv).r : (uHasOrmMap ? orm.r : 1.0);";
    replace: "    float ao = uHasAoMap ? texture(uAoMap, surfaceUv).r : (uHasOrmMap && uOrmOcclusion ? orm.r : 1.0);";
}> | Readonly<{
    find: "    vec3 litColor = gfLighting(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);";
    replace: "    vec3 litColor = gfLightingPbr(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);";
}> | Readonly<{
    find: "        emissive += texture(uEmissiveMap, surfaceUv).rgb;";
    replace: "        emissive *= texture(uEmissiveMap, surfaceUv).rgb;";
}>)[];
/**
 * The edits that turn a GF_PBR (or GF_IBL) fragment into its GF_WET form (SC1-05, SC2-10: a
 * `brdf: "ggx"` StandardMaterial whose drawn wetness is above 0): gf_wet's wet film (albedo x
 * (1 - 0.22 w), roughness toward 0.1 by 0.75 w, SurfaceMaterial's response) and its puddles
 * (`puddleMask`: flat, dielectric, roughness 0, darker base; mirrored by the IBL and by the planar
 * reflection when the scene has one). Only drawn when wetness > 0, so a dry material compiles
 * exactly the GF_PBR program it did before. SurfaceMaterial keeps its own (uSurface > 0): the
 * response is skipped there.
 */
export const WET_EDIT: Readonly<{
    find: "    applySurface(baseColor.rgb,normal,roughness);";
    replace: string;
}>;
/** The GF_WET edit that adds the planar reflection seen in puddles to the lit colour. */
export const WET_REFLECTION_EDIT: Readonly<{
    find: "    vec3 litColor = gfLightingPbr(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);";
    replace: string;
}>;
/** DEM-02: the GF_PUDDLE_RIPPLES edit: rain ripples bend the normal over the puddles (after gfWetSurface). */
export const RIPPLES_EDIT: Readonly<{
    find: "    if (uSurface < 0.5) gfPuddle = gfWetSurface(baseColor.rgb, normal, roughness, metallic);";
    replace: string;
}>;
/**
 * A material `brdf`: the default lit model or the opt-in microfacet one (M2).
 */
export type BrdfModel = "legacy" | "ggx";
