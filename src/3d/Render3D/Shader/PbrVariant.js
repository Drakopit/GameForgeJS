import { ShaderLibrary } from "./ShaderLibrary.js";
import { ResolveShaderIncludes } from "./ShaderIncludes.js";

/** @typedef {"legacy"|"ggx"} BrdfModel A material `brdf`: the default lit model or the opt-in microfacet one (M2). */

/**
 * Material `brdf` values: the default lit model and the opt-in microfacet one (M2).
 * @type {readonly BrdfModel[]}
 */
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

/**
 * The edits that turn a GF_PBR (or GF_IBL) fragment into its GF_WET form (SC1-05, SC2-10: a
 * `brdf: "ggx"` StandardMaterial whose drawn wetness is above 0): gf_wet's wet film (albedo x
 * (1 - 0.22 w), roughness toward 0.1 by 0.75 w, SurfaceMaterial's response) and its puddles
 * (`puddleMask`: flat, dielectric, roughness 0, darker base; mirrored by the IBL and by the planar
 * reflection when the scene has one). Only drawn when wetness > 0, so a dry material compiles
 * exactly the GF_PBR program it did before. SurfaceMaterial keeps its own (uSurface > 0): the
 * response is skipped there.
 */
export const WET_EDIT = Object.freeze({
    find: "    applySurface(baseColor.rgb,normal,roughness);",
    replace: "    applySurface(baseColor.rgb,normal,roughness);\n"
        + "    // GF_WET: wet surface response (uWetness 0..1) and puddles, see gf_wet.\n"
        + "    float gfPuddle = 0.0;\n"
        + "    if (uSurface < 0.5) gfPuddle = gfWetSurface(baseColor.rgb, normal, roughness, metallic);",
});

/** The GF_WET edit that adds the planar reflection seen in puddles to the lit colour. */
export const WET_REFLECTION_EDIT = Object.freeze({
    find: "    vec3 litColor = gfLightingPbr(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);",
    replace: "    vec3 litColor = gfLightingPbr(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);\n"
        + "    litColor += gfPuddleReflection(gfPuddle, normal, viewDirection, baseColor.rgb, metallic, ao);",
});

/** gf_wet's dependencies a GF_PBR program already holds. */
const WET_PRESENT = Object.freeze({ gf_brdf: "" });

/**
 * The GF_WET form of a GF_PBR (or GF_IBL) fragment: gf_wet before main() and the two edits, or
 * null when the source lacks an edit point (a project's own `standard_fs`): the renderer then
 * draws it dry.
 * @param {string} fragment - GF_PBR fragment GLSL.
 * @returns {string|null}
 */
export function WetFragment(fragment) {
    const text = String(fragment ?? "");
    const main = text.lastIndexOf(MAIN);
    if (main < 0 || text.includes("gfWetSurface(")) return null;
    let body = text.slice(main);
    for (const { find, replace } of [WET_EDIT, WET_REFLECTION_EDIT]) {
        const at = body.indexOf(find);
        if (at < 0 || body.indexOf(find, at + 1) >= 0) return null;
        body = body.slice(0, at) + replace + body.slice(at + find.length);
    }
    const chunk = ResolveShaderIncludes(ShaderLibrary.gf_wet, { ...ShaderLibrary, ...WET_PRESENT });
    return text.slice(0, main) + "\n// GF_WET: wet film and puddles, see gf_wet.\n" + chunk + "\n" + body;
}

/** DEM-02: the GF_PUDDLE_RIPPLES edit: rain ripples bend the normal over the puddles (after gfWetSurface). */
export const RIPPLES_EDIT = Object.freeze({
    find: "    if (uSurface < 0.5) gfPuddle = gfWetSurface(baseColor.rgb, normal, roughness, metallic);",
    replace: "    if (uSurface < 0.5) gfPuddle = gfWetSurface(baseColor.rgb, normal, roughness, metallic);\n"
        + "    // GF_PUDDLE_RIPPLES: raindrop rings on the puddles, see gf_ripples.\n"
        + "    gfPuddleRipples(normal, gfPuddle);",
});

/**
 * DEM-02: the GF_PUDDLE_RIPPLES form of a GF_WET fragment (see WetFragment): gf_ripples before
 * main() and the edit after the wet response, or null without that line (the renderer then draws
 * still puddles). Only drawn for a material with `puddleRipples` above 0.
 * @param {string} fragment - GF_WET fragment GLSL.
 * @returns {string|null}
 */
export function RipplesFragment(fragment) {
    const text = String(fragment ?? "");
    const main = text.lastIndexOf(MAIN);
    if (main < 0 || text.includes("gfPuddleRipples(")) return null;
    let body = text.slice(main);
    const at = body.indexOf(RIPPLES_EDIT.find);
    if (at < 0 || body.indexOf(RIPPLES_EDIT.find, at + 1) >= 0) return null;
    body = body.slice(0, at) + RIPPLES_EDIT.replace + body.slice(at + RIPPLES_EDIT.find.length);
    return text.slice(0, main) + "\n// GF_PUDDLE_RIPPLES: rain ripples on the puddles, see gf_ripples.\n" + ShaderLibrary.gf_ripples + "\n" + body;
}

/** gf_surface's lighting line (gfShade) and the function it sits in. */
const SURFACE_LIGHTING = "    vec3 color = gfLighting(vWorldPosition, vShadowCoord, normal, viewDirection, s.albedo, roughness, s.metallic, s.ao);";
const SURFACE_SHADE = "\nvec3 gfShade(GFSurface s) {";
const SURFACE_PBR_HEADER = `
// GF_PBR (render.brdf: "ggx"): microfacet lighting of a shader graph surface, see gf_pbr / gf_brdf.
#include <gf_pbr>
`;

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
export function SurfacePbrFragment(fragment) {
    const text = String(fragment ?? "");
    const shade = text.indexOf(SURFACE_SHADE);
    if (shade < 0 || text.indexOf(SURFACE_SHADE, shade + 1) >= 0 || text.includes("gfLightingPbr")) return null;
    const at = text.indexOf(SURFACE_LIGHTING, shade);
    if (at < 0 || text.indexOf(SURFACE_LIGHTING, at + 1) >= 0) return null;
    const header = ResolveShaderIncludes(SURFACE_PBR_HEADER, { ...ShaderLibrary, ...PRESENT });
    return text.slice(0, shade) + "\n" + header + text.slice(shade, at)
        + SURFACE_LIGHTING.replace("gfLighting(", "gfLightingPbr(") + text.slice(at + SURFACE_LIGHTING.length);
}
