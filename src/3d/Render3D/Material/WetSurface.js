// @ts-check
/**
 * CPU reference of gf_wet (SC1-05, SC2-10: the GF_WET variant of a `brdf: "ggx"`
 * StandardMaterial), term for term: the surface values a wet material is lit with. Used by the
 * tests and the wet-asphalt check (scripts/wet-check.mjs) together with Brdf.js and
 * IblReference.js; the renderer does not call it.
 *
 * - Wet film (wetness w): albedo x (1 - 0.22 w), roughness toward 0.1 by 0.75 w (the response
 *   SurfaceMaterial has).
 * - Puddles: where the puddle mask's red channel (1 = deepest) lies below the water level 1 - w
 *   (soft over `PUDDLE_EDGE`), standing water: albedo x (1 - 0.45 p), roughness and metallic
 *   toward 0 and the normal toward the geometric one, by the coverage p.
 */

/** Darkening of the albedo by the wet film at wetness 1. */
export const WET_DARKEN = 0.22;
/** The roughness a fully wet film moves toward, and by how much. */
export const WET_ROUGHNESS = 0.1;
export const WET_GLOSS = 0.75;
/** The band of mask values the water level rises through (soft puddle edges). */
export const PUDDLE_EDGE = 0.15;
/** Share of the base colour a puddle absorbs. */
export const PUDDLE_DARKEN = 0.45;

const smoothstep = (edge0, edge1, x) => {
    const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
    return t * t * (3 - 2 * t);
};

/**
 * Puddle coverage 0..1 of a mask value (red channel, 0..1) at a wetness (gfPuddleCoverage).
 * @param {number} mask
 * @param {number} wetness
 * @returns {number}
 */
export function PuddleCoverage(mask, wetness) {
    if (!(wetness > 0)) return 0;
    const level = 1 - wetness;
    return smoothstep(level, level + PUDDLE_EDGE, mask);
}

/**
 * The surface values a wet material is lit with (gfWetSurface). Without a mask there are no
 * puddles; `normal` and `geometricNormal` are optional unit vectors.
 * @param {{albedo: number[], roughness: number, metallic: number, wetness: number, mask?: number|null, normal?: number[], geometricNormal?: number[]}} surface
 * @returns {{albedo: number[], roughness: number, metallic: number, puddle: number, normal: number[]|null}}
 */
export function WetSurface({ albedo, roughness, metallic, wetness, mask = null, normal = undefined, geometricNormal = undefined }) {
    const film = 1 - wetness * WET_DARKEN;
    let r = roughness + (WET_ROUGHNESS - roughness) * wetness * WET_GLOSS;
    const puddle = mask === null || mask === undefined ? 0 : PuddleCoverage(mask, wetness);
    const darken = 1 - puddle * PUDDLE_DARKEN;
    r += (0 - r) * puddle;
    const m = metallic + (0 - metallic) * puddle;
    let n = null;
    if (normal) {
        const g = geometricNormal ?? normal;
        const mixed = [0, 1, 2].map(i => normal[i] + (g[i] - normal[i]) * puddle);
        const length = Math.hypot(...mixed) || 1;
        n = mixed.map(value => value / length);
    }
    return { albedo: albedo.map(value => value * film * darken), roughness: r, metallic: m, puddle, normal: n };
}

/**
 * The wetness a material is drawn with under a weather wetness `level` (the scene Environment's
 * `weather.wetness`, 0..1): its own `wetness`, or `wetResponse` x level when that is wetter.
 * A material without `wetResponse` (or 0) ignores the weather.
 * @param {{wetness?: number, wetResponse?: number}|null|undefined} material
 * @param {number} [level=0]
 * @returns {number}
 */
export function SurfaceWetness(material, level = 0) {
    const own = material?.wetness ?? 0;
    const response = material?.wetResponse ?? 0;
    if (!(response > 0) || !(level > 0)) return own;
    return Math.min(1, Math.max(own, response * level));
}
