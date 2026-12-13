/**
 * The GF_IBL form of a GF_PBR lit fragment (see PbrVariant.js): gf_ibl's uniforms and functions
 * before gfLightingPbr(), which then adds gfIblLighting() to the scene lights. Derived at compile
 * time, so the GF_PBR program without an environment keeps its exact source. Null when the source
 * is not a GF_PBR fragment.
 * @param {string} fragment - A GF_PBR fragment (PbrFragment's output).
 * @returns {string|null}
 */
export function IblFragment(fragment: string): string | null;
