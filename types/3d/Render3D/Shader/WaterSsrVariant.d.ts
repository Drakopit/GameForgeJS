/**
 * The GLSL of the water's ray (inserted before surfaceReflection()).
 * @param {boolean} sceneCopy - March over the scene copy (else the SSR pre-pass depth and the colour history).
 * @returns {string}
 */
export function WaterSsrGlsl(sceneCopy: boolean): string;
/**
 * The GF_SSR form of a GF_WATER lit fragment (after GF_SCENE_COPY / GF_FLOW when drawn with them),
 * or null when the source lacks an edit point (a project's own `standard_fs`) or already has it:
 * the renderer then draws the water without SSR.
 * @param {string} fragment - Lit fragment GLSL with includes expanded and GF_WATER defined.
 * @returns {string|null}
 */
export function WaterSsrFragment(fragment: string): string | null;
