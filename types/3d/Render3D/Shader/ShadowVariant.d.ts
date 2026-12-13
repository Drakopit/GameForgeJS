/**
 * The GF_SHADOW_* form of a lit fragment source (includes expanded, #defines already added), or
 * null when it does not hold gf_lights' shadow code exactly once (a fragment without gf_lights, or
 * a project's own override): the caller then draws it with its own shadow code.
 * @param {string} fragment
 * @returns {string|null}
 */
export function ShadowFragment(fragment: string): string | null;
/**
 * G4 / G5: the edits that give a lit fragment (built-in or a ShaderMaterial that includes
 * gf_lights) the opt-in shadow filter and cascades of the frame's shadow-casting light
 * (`DirectionalLight.shadowFilter`, `shadowCascades`). The variant is derived from the source at
 * compile time, so a program without GF_SHADOW_POISSON / GF_SHADOW_PCSS / GF_SHADOW_CSM compiles
 * exactly the GLSL it compiled before.
 *
 * - gf_lights' 3x3 PCF `readShadow()` is replaced by gf_shadow's (Poisson, PCSS or 3x3 per cascade);
 * - with GF_SHADOW_CSM, `uShadowMap` is a `sampler2DArray` (one layer per cascade).
 */
export const SHADOW_DECLARATION: "uniform sampler2D uShadowMap;";
