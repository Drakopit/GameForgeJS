/**
 * The GF_PBR form of a built-in lit fragment source (its #defines already added), or null when the
 * source lacks one of the edit points (a project's own `standard_fs` override): the caller then
 * draws with the legacy program.
 * @param {string} fragment - Lit fragment GLSL with includes expanded.
 * @returns {string|null}
 */
export function PbrFragment(fragment: string): string | null;
/**
 * The GF_WET form of a GF_PBR fragment, or null when the source lacks the edit point (a project's
 * own `standard_fs`): the renderer then draws it dry.
 * @param {string} fragment - GF_PBR fragment GLSL.
 * @returns {string|null}
 */
export function WetFragment(fragment: string): string | null;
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
 * The edit that turns a GF_PBR fragment into its GF_WET form (SC1-05, `wetness` > 0 on a
 * `brdf: "ggx"` StandardMaterial): the surface darkens and gets glossier, the same response
 * SurfaceMaterial applies to its presets (albedo x (1 - 0.22 w), roughness toward 0.1 by 0.75 w).
 * Only drawn when wetness > 0, so a dry material compiles exactly the GF_PBR program it did before.
 * SurfaceMaterial keeps its own (uSurface > 0): the edit is skipped there.
 */
export const WET_EDIT: Readonly<{
    find: "    applySurface(baseColor.rgb,normal,roughness);";
    replace: string;
}>;
/**
 * A material `brdf`: the default lit model or the opt-in microfacet one (M2).
 */
export type BrdfModel = "legacy" | "ggx";
