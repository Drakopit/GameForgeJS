import { ShaderLibrary } from "./ShaderLibrary.js";
import { ResolveShaderIncludes } from "./ShaderIncludes.js";

/** Material `brdf` values: the default lit model and the opt-in microfacet one (M2). */
export const BRDF_MODELS = Object.freeze(["legacy", "ggx"]);

/**
 * Edits that turn the built-in lit fragment into its GF_PBR variant. The legacy program's source
 * stays byte-for-byte what it was: the variant is derived from it at compile time, so a material
 * without `brdf: "ggx"` compiles exactly the GLSL it compiled before.
 *
 * - lighting through gf_pbr (GGX / Smith / Schlick, diffuse ambient) instead of gfLighting();
 * - glTF map semantics: metallic = metallic x ORM.b, emissive = emissiveColor x emissiveMap,
 *   and ORM.r is read as occlusion only when `ormOcclusion` (uOrmOcclusion) says so.
 */
export const PBR_EDITS = Object.freeze([
    Object.freeze({
        find: "    float metallic = uHasOrmMap ? orm.b : uMetallic;",
        replace: "    float metallic = uHasOrmMap ? orm.b * uMetallic : uMetallic;",
    }),
    Object.freeze({
        find: "    float ao = uHasAoMap ? texture(uAoMap, surfaceUv).r : (uHasOrmMap ? orm.r : 1.0);",
        replace: "    float ao = uHasAoMap ? texture(uAoMap, surfaceUv).r : (uHasOrmMap && uOrmOcclusion ? orm.r : 1.0);",
    }),
    Object.freeze({
        find: "    vec3 litColor = gfLighting(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);",
        replace: "    vec3 litColor = gfLightingPbr(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);",
    }),
    Object.freeze({
        find: "        emissive += texture(uEmissiveMap, surfaceUv).rgb;",
        replace: "        emissive *= texture(uEmissiveMap, surfaceUv).rgb;",
    }),
]);

const MAIN = "\nvoid main() {";
const PBR_HEADER = `
// GF_PBR (brdf: "ggx"): microfacet lighting, see gf_pbr / gf_brdf.
uniform bool uOrmOcclusion;
#include <gf_pbr>
`;
/** gf_pbr's dependencies the lit program already holds (its includes were expanded at build time). */
const PRESENT = Object.freeze({ gf_lights: "", gf_fragment: "", gf_fog: "", gf_normal: "" });

/**
 * The GF_PBR form of a built-in lit fragment source (its #defines already added), or null when the
 * source lacks one of the edit points (a project's own `standard_fs` override): the caller then
 * draws with the legacy program.
 * @param {string} fragment - Lit fragment GLSL with includes expanded.
 * @returns {string|null}
 */
export function PbrFragment(fragment) {
    const text = String(fragment ?? "");
    const main = text.lastIndexOf(MAIN);
    if (main < 0 || text.includes("gfLightingPbr")) return null;
    let body = text.slice(main);
    for (const { find, replace } of PBR_EDITS) {
        const at = body.indexOf(find);
        if (at < 0 || body.indexOf(find, at + 1) >= 0) return null;
        body = body.slice(0, at) + replace + body.slice(at + find.length);
    }
    const header = ResolveShaderIncludes(PBR_HEADER, { ...ShaderLibrary, ...PRESENT });
    return text.slice(0, main) + "\n" + header + body;
}
