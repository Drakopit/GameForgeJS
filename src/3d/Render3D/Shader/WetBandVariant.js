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
export const WET_BAND_ATTRIBUTE = 13;

const MAIN = "\nvoid main() {";
const SURFACE_LINE = "    applySurface(baseColor.rgb,normal,roughness);";

/**
 * The GF_WET_BAND form of the standard vertex stage, or null without `void main() {`.
 * @param {string} vertex
 * @returns {string|null}
 */
export function WetBandVertex(vertex) {
    const text = String(vertex ?? "");
    const main = text.lastIndexOf(MAIN);
    if (main < 0 || text.includes("aGfWetDistance")) return null;
    return text.slice(0, main)
        + `\n// GF_WET_BAND (AAA-10): distance to the water per vertex.\nlayout(location = ${WET_BAND_ATTRIBUTE}) in float aGfWetDistance;\nout float vGfWetDistance;`
        + MAIN + "\n    vGfWetDistance = aGfWetDistance;" + text.slice(main + MAIN.length);
}

export const WET_BAND_GLSL = `
// GF_WET_BAND (AAA-10): wet band along the water (see WetBandVariant.js).
in float vGfWetDistance;
uniform vec4 uWetBand;   // x: width (m), y: darkening at full wetness, z: roughness it moves to, w: edge breakup (m)
float gfWetBandAmount() {
    float d = vGfWetDistance + (surfaceNoise(vWorldPosition.xz * 0.45) - 0.5) * uWetBand.w;
    return 1.0 - smoothstep(0.0, max(uWetBand.x, 1e-3), d);
}
void gfWetBand(inout vec3 albedo, inout float roughness) {
    float w = gfWetBandAmount();
    albedo *= 1.0 - uWetBand.y * w;
    roughness = mix(roughness, uWetBand.z, w);
}
`;

/**
 * The GF_WET_BAND form of a built-in lit fragment (any variant), or null when it lacks the
 * surface line (a project's own `standard_fs`) or `surfaceNoise`.
 * @param {string} fragment
 * @returns {string|null}
 */
export function WetBandFragment(fragment) {
    const text = String(fragment ?? "");
    const main = text.lastIndexOf(MAIN);
    if (main < 0 || text.includes("gfWetBand(") || !text.includes("float surfaceNoise(vec2 p)")) return null;
    let body = text.slice(main);
    const at = body.indexOf(SURFACE_LINE);
    if (at < 0 || body.indexOf(SURFACE_LINE, at + 1) >= 0) return null;
    body = body.slice(0, at) + "    gfWetBand(baseColor.rgb, roughness);\n" + body.slice(at);
    return text.slice(0, main) + "\n" + WET_BAND_GLSL + body;
}
