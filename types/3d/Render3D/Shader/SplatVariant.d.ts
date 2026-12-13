/**
 * The GF_SPLAT form of a lit fragment (legacy, GF_PBR, GF_IBL or GF_WET), or null when the source
 * lacks an edit point (a project's own `standard_fs`): the renderer then draws without the splat.
 * @param {string} fragment - Lit fragment GLSL with includes expanded.
 * @returns {string|null}
 */
export function SplatFragment(fragment: string): string | null;
/**
 * GF_SPLAT (SC1-07): the terrain splat of a `TerrainMaterial`, derived from the built-in lit
 * fragment at compile time like GF_PBR / GF_IBL / GF_WET, so no other program changes.
 *
 * The weights are the vertex colour (GF_VERTEX_COLOR's COLOR_0, RGBA = layers 0-3), normalised;
 * each layer is a linear colour times an optional sRGB albedo map repeated every `tiling` world
 * units on x/z. The blend replaces the vertex-colour tint of the base colour and sets roughness
 * and metallic before the surface response, so GGX, IBL, shadows, wetness and fog apply as usual.
 */
export const SPLAT_EDITS: readonly (Readonly<{
    find: "    vec4 baseColor = uAlbedoColor * albedoSample * vInstanceColor;";
    replace: "    vec4 baseColor = uAlbedoColor * albedoSample * gfSplat(vInstanceColor);";
}> | Readonly<{
    find: "    applySurface(baseColor.rgb,normal,roughness);";
    replace: "    roughness = clamp(gfSplatRoughness, 0.02, 1.0);\n    metallic = gfSplatMetallic;\n    applySurface(baseColor.rgb,normal,roughness);";
}>)[];
/** Texture units of the four layer maps (free in the lit program: 7 shadow, 8 planar, 9-10 IBL, 15 joints). */
export const SPLAT_UNITS: readonly number[];
