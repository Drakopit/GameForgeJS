/**
 * The two phases of the advection at a time (gfFlowWater without the spatial jitter): each
 * phase's offset along the flow (in seconds of travel) and its blend weight.
 * @param {number} time - Seconds.
 * @param {number} period - Seconds per cycle.
 * @returns {{ phase0: number, phase1: number, w0: number, w1: number, travel0: number, travel1: number }}
 */
export function FlowPhases(time: number, period: number): {
    phase0: number;
    phase1: number;
    w0: number;
    w1: number;
    travel0: number;
    travel1: number;
};
/**
 * The blend of the two phases' deviations from the mean (gfFlowWater): with `energy` the result
 * keeps the variance of one sample (÷ √(w0² + w1²)); without it, the plain linear blend.
 * @param {number} a - Deviation of phase 0's sample.
 * @param {number} b - Deviation of phase 1's sample.
 * @param {number} w0
 * @param {number} w1
 * @param {boolean} [energy=true]
 */
export function FlowBlend(a: number, b: number, w0: number, w1: number, energy?: boolean): number;
/**
 * The wet band's wetness at a distance to the water (gfWetBandAmount without the breakup noise).
 * @param {number} distance - Metres (≤ 0: at or under the water).
 * @param {number} width - The band's width.
 */
export function WetBandAmount(distance: number, width: number): number;
/**
 * The `wetBand` settings of a terrain (`Terrain` component fields `wetBand`, `wetBandHeight`,
 * `wetDarken`, `wetRoughness`, `wetBreakup`) as the material and the distance bake read them, or
 * null when the band is off (width 0).
 * @param {Record<string, any>} settings
 * @returns {{ width: number, height: number, darken: number, roughness: number, breakup: number } | null}
 */
export function WetBandSettings(settings: Record<string, any>): {
    width: number;
    height: number;
    darken: number;
    roughness: number;
    breakup: number;
} | null;
/**
 * The distance a wet band bakes from a water source's answer: the horizontal distance outside the
 * water's edge, or the height above the water level scaled so `height` above it counts as `width`
 * out, whichever is larger (wet ground is both near the water and not far above it).
 * @param {{ edge: number, above: number } | null} answer
 * @param {{ width: number, height: number }} band
 */
export function WetBandDistance(answer: {
    edge: number;
    above: number;
} | null, band: {
    width: number;
    height: number;
}): number;
/**
 * A polyline of water along a centre line (a river's rings): for a point, the planar distance
 * outside its edge and the height above its level at the nearest segment. Segments are bucketed
 * on an x-z grid, so a query reads only the buckets within `reach`.
 */
export class WaterLine {
    /**
     * @param {ArrayLike<number>} xs - World x of each centre point.
     * @param {ArrayLike<number>} zs
     * @param {ArrayLike<number>} levels - Water level (world y) at each.
     * @param {ArrayLike<number>} halves - Half width at each.
     * @param {number} [reach=8] - How far from the edge a query still answers (beyond: null).
     */
    constructor(xs: ArrayLike<number>, zs: ArrayLike<number>, levels: ArrayLike<number>, halves: ArrayLike<number>, reach?: number);
    x: Float64Array<ArrayBuffer>;
    z: Float64Array<ArrayBuffer>;
    level: Float64Array<ArrayBuffer>;
    half: Float64Array<ArrayBuffer>;
    reach: number;
    cell: number;
    /** @type {Map<string, number[]>} */
    buckets: Map<string, number[]>;
    /** The x-z box of every bucketed segment (a query outside it answers null at once). */
    box: number[];
    /**
     * The nearest segment's answer for a world point, or null when no segment is within reach.
     * @param {number} x @param {number} y @param {number} z
     * @returns {{ edge: number, above: number, gap: number, level: number, half: number, segment: number, u: number } | null}
     */
    Query(x: number, y: number, z: number): {
        edge: number;
        above: number;
        gap: number;
        level: number;
        half: number;
        segment: number;
        u: number;
    } | null;
}
