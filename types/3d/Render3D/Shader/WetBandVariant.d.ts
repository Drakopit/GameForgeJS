/**
 * The GF_WET_BAND form of the standard vertex stage, or null without `void main() {`.
 * @param {string} vertex
 * @returns {string|null}
 */
export function WetBandVertex(vertex: string): string | null;
/**
 * The GF_WET_BAND form of a built-in lit fragment (any variant), or null when it lacks the
 * surface line (a project's own `standard_fs`) or `surfaceNoise`.
 * @param {string} fragment
 * @returns {string|null}
 */
export function WetBandFragment(fragment: string): string | null;
/**
 * GF_WET_BAND (AAA-10, ENG-02 "terrain wetness"): a wet band along the water's edge, derived from
 * the built-in lit program at compile time (vertex and fragment), so no other program changes. A
 * mesh draws it when its material has a `wetBand` and its geometry a `wetDistances` attribute (one
 * float per vertex: the distance to the water in metres, see Terrain3D.SetWetBand), bound at
 * location 13.
 *
 * The band: `w = 1 − smoothstep(0, width, d + (noise − 0.5) × breakup)` (d ≤ 0 is under or at the
 * water: fully wet), applied before the surface response, so it comes after the splat / layered
 * terrain's albedo and roughness and before decals (a puddle decal composes over it), GF_WET's film
 * and the lighting: albedo × (1 − darken × w), roughness toward `roughness` by w. The CPU twin is
 * `WetBandAmount` in Water/WaterFlow.js. Uniforms `uWetBand*` (gf_lights is untouched).
 */
/** The vertex attribute location of the distances (free: 0-11 are the standard ones, 12-15 the TAA velocity pass's own). */
export const WET_BAND_ATTRIBUTE: 13;
export const WET_BAND_GLSL: "\n// GF_WET_BAND (AAA-10): wet band along the water (see WetBandVariant.js).\nin float vGfWetDistance;\nuniform vec4 uWetBand;   // x: width (m), y: darkening at full wetness, z: roughness it moves to, w: edge breakup (m)\nfloat gfWetBandAmount() {\n    float d = vGfWetDistance + (surfaceNoise(vWorldPosition.xz * 0.45) - 0.5) * uWetBand.w;\n    return 1.0 - smoothstep(0.0, max(uWetBand.x, 1e-3), d);\n}\nvoid gfWetBand(inout vec3 albedo, inout float roughness) {\n    float w = gfWetBandAmount();\n    albedo *= 1.0 - uWetBand.y * w;\n    roughness = mix(roughness, uWetBand.z, w);\n}\n";
