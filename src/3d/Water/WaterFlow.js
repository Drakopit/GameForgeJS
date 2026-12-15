// @ts-check
/**
 * AAA-10: CPU twins and helpers of the flowing water (GF_FLOW, see Shader/FlowVariant.js) and of
 * the wet band along it (GF_WET_BAND, see Shader/WetBandVariant.js). The tests and
 * scripts/water3-check.mjs use them as references; River3D, Waterfall3D and Terrain3D use the
 * distance helpers.
 */

const smoothstep = (edge0, edge1, x) => {
    const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
    return t * t * (3 - 2 * t);
};

/**
 * The two phases of the advection at a time (gfFlowWater without the spatial jitter): each
 * phase's offset along the flow (in seconds of travel) and its blend weight.
 * @param {number} time - Seconds.
 * @param {number} period - Seconds per cycle.
 * @returns {{ phase0: number, phase1: number, w0: number, w1: number, travel0: number, travel1: number }}
 */
export function FlowPhases(time, period) {
    const fract = x => x - Math.floor(x);
    const phase0 = fract(time / period), phase1 = fract(phase0 + 0.5);
    const w0 = 1 - Math.abs(2 * phase0 - 1);
    return { phase0, phase1, w0, w1: 1 - w0, travel0: phase0 * period, travel1: phase1 * period };
}

/**
 * The blend of the two phases' deviations from the mean (gfFlowWater): with `energy` the result
 * keeps the variance of one sample (÷ √(w0² + w1²)); without it, the plain linear blend.
 * @param {number} a - Deviation of phase 0's sample.
 * @param {number} b - Deviation of phase 1's sample.
 * @param {number} w0
 * @param {number} w1
 * @param {boolean} [energy=true]
 */
export function FlowBlend(a, b, w0, w1, energy = true) {
    const norm = energy ? 1 / Math.sqrt(w0 * w0 + w1 * w1) : 1;
    return (a * w0 + b * w1) * norm;
}

/**
 * The wet band's wetness at a distance to the water (gfWetBandAmount without the breakup noise).
 * @param {number} distance - Metres (≤ 0: at or under the water).
 * @param {number} width - The band's width.
 */
export function WetBandAmount(distance, width) {
    return 1 - smoothstep(0, Math.max(width, 1e-3), distance);
}

/**
 * The `wetBand` settings of a terrain (`Terrain` component fields `wetBand`, `wetBandHeight`,
 * `wetDarken`, `wetRoughness`, `wetBreakup`) as the material and the distance bake read them, or
 * null when the band is off (width 0).
 * @param {Record<string, any>} settings
 * @returns {{ width: number, height: number, darken: number, roughness: number, breakup: number } | null}
 */
export function WetBandSettings(settings) {
    const width = Number(settings?.wetBand) || 0;
    if (!(width > 0)) return null;
    return {
        width,
        height: Math.max(0.01, Number(settings.wetBandHeight) || 0.5),
        darken: Math.min(1, Math.max(0, Number(settings.wetDarken ?? 0.35))),
        roughness: Math.min(1, Math.max(0, Number(settings.wetRoughness ?? 0.45))),
        breakup: Math.max(0, Number(settings.wetBreakup ?? 0.6)),
    };
}

/**
 * The distance a wet band bakes from a water source's answer: the horizontal distance outside the
 * water's edge, or the height above the water level scaled so `height` above it counts as `width`
 * out, whichever is larger (wet ground is both near the water and not far above it).
 * @param {{ edge: number, above: number } | null} answer
 * @param {{ width: number, height: number }} band
 */
export function WetBandDistance(answer, band) {
    if (!answer) return Infinity;
    return Math.max(answer.edge, answer.above * (band.width / band.height));
}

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
    constructor(xs, zs, levels, halves, reach = 8) {
        const count = xs.length;
        this.x = Float64Array.from(xs); this.z = Float64Array.from(zs);
        this.level = Float64Array.from(levels); this.half = Float64Array.from(halves);
        this.reach = reach;
        let maxHalf = 0;
        for (let i = 0; i < count; i++) maxHalf = Math.max(maxHalf, this.half[i]);
        this.cell = Math.max(2, maxHalf + reach);
        /** @type {Map<string, number[]>} */
        this.buckets = new Map();
        /** The x-z box of every bucketed segment (a query outside it answers null at once). */
        this.box = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i + 1 < count; i++) {
            const pad = Math.max(this.half[i], this.half[i + 1]) + reach;
            const x0 = Math.floor((Math.min(this.x[i], this.x[i + 1]) - pad) / this.cell), x1 = Math.floor((Math.max(this.x[i], this.x[i + 1]) + pad) / this.cell);
            const z0 = Math.floor((Math.min(this.z[i], this.z[i + 1]) - pad) / this.cell), z1 = Math.floor((Math.max(this.z[i], this.z[i + 1]) + pad) / this.cell);
            this.box[0] = Math.min(this.box[0], x0 * this.cell); this.box[1] = Math.min(this.box[1], z0 * this.cell);
            this.box[2] = Math.max(this.box[2], (x1 + 1) * this.cell); this.box[3] = Math.max(this.box[3], (z1 + 1) * this.cell);
            for (let a = x0; a <= x1; a++) for (let b = z0; b <= z1; b++) {
                const key = `${a},${b}`;
                let list = this.buckets.get(key);
                if (!list) this.buckets.set(key, list = []);
                list.push(i);
            }
        }
    }

    /**
     * The nearest segment's answer for a world point, or null when no segment is within reach.
     * @param {number} x @param {number} y @param {number} z
     * @returns {{ edge: number, above: number, gap: number, level: number, half: number, segment: number, u: number } | null}
     */
    Query(x, y, z) {
        if (x < this.box[0] || z < this.box[1] || x > this.box[2] || z > this.box[3]) return null;
        const list = this.buckets.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`);
        if (!list) return null;
        let best = Infinity, result = null;
        for (const i of list) {
            const ax = this.x[i], az = this.z[i], dx = this.x[i + 1] - ax, dz = this.z[i + 1] - az, dd = dx * dx + dz * dz;
            const u = dd > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / dd)) : 0;
            const px = ax + dx * u, pz = az + dz * u, gap = Math.hypot(x - px, z - pz);
            const half = this.half[i] + (this.half[i + 1] - this.half[i]) * u;
            const edge = gap - half;
            if (edge < best) {
                best = edge;
                const level = this.level[i] + (this.level[i + 1] - this.level[i]) * u;
                result = { edge, above: y - level, gap, level, half, segment: i, u };
            }
        }
        return result && result.edge <= this.reach ? result : null;
    }
}
