// @ts-check
/**
 * AAA-05: the rules of a layered terrain material (`TerrainMaterial` layers with `rules`), shared by
 * the GPU variant (GF_TERRAIN_LAYERS, see `TerrainLayerVariant.js`) and the CPU (`Terrain3D`
 * `layerWeights`, which `Grass3D` reads).
 *
 * A layer's rule coverage is, per point, the product of bands over the slope (degrees from flat),
 * the height (terrain units over the node), how much the surface faces a direction (dot of the
 * normal with it) and a value-noise mask; times the rule `strength`. Coverages combine with the
 * painted splat weights in layer order: starting from the painted weights (normalised; layer 0
 * where nothing is painted), each layer with rules covers what is below it,
 * `w = w × (1 − c) + c × layer` — so a later layer with rules paints over the earlier ones, and
 * layers without rules keep their painted weight where no rule covers them.
 */

/** A rule bound that is not set (no fade on that side). */
export const TERRAIN_RULE_OPEN = 1e9;

/** Default softness (half width of each band edge): slope in degrees, height in terrain units, facing in dot units. */
const SOFTNESS = Object.freeze({ slope: 4, height: 1, facing: 0.1 });
const NOISE = Object.freeze({ scale: 8, threshold: 0.5, softness: 0.15, seed: 0 });

/**
 * The resolved rules of a layer.
 * @typedef {Object} TerrainLayerRules
 * @property {number[]} slope - [min, max] degrees from flat; ±TERRAIN_RULE_OPEN when that side is open.
 * @property {number[]} height - [min, max] terrain units above the node; ±TERRAIN_RULE_OPEN when open.
 * @property {{ direction: number[], min: number }|null} facing - Unit direction and the dot it must reach.
 * @property {{ scale: number, threshold: number, softness: number, seed: number }|null} noise - Value-noise mask.
 * @property {{ slope: number, height: number, facing: number }} softness - Half widths of the band edges.
 * @property {number} strength - 0..1, multiplies the coverage.
 */

const finite = (value, fallback) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * A layer's `rules` over the defaults, or null when there are none (`rules` missing, not an object,
 * or `enabled: false`). Slope bounds of 0 / 90 and missing height bounds are open.
 * @param {any} rules - `{ slope: [min, max], height: [min, max], facing: { direction, min },
 *   noise: { scale, threshold, softness, seed }, softness: { slope, height, facing }, strength }`.
 * @returns {TerrainLayerRules|null}
 */
export function ResolveTerrainRules(rules) {
    if (!rules || typeof rules !== "object" || Array.isArray(rules) || rules.enabled === false) return null;
    const pair = (value, low, high) => {
        const list = Array.isArray(value) ? value : [];
        return [finite(list[0], low), finite(list[1], high)];
    };
    const [slopeMin, slopeMax] = pair(rules.slope, 0, 90);
    const [heightMin, heightMax] = pair(rules.height, -Infinity, Infinity);
    let facing = null;
    if (rules.facing && Array.isArray(rules.facing.direction) && rules.facing.direction.length >= 3) {
        const d = rules.facing.direction.slice(0, 3).map(value => finite(value, 0));
        const length = Math.hypot(d[0], d[1], d[2]);
        if (length > 1e-6) facing = { direction: d.map(value => value / length), min: clamp(finite(rules.facing.min, 0), -1, 1) };
    }
    let noise = null;
    if (rules.noise && typeof rules.noise === "object") {
        const scale = finite(rules.noise.scale, NOISE.scale);
        if (scale > 0) noise = {
            scale,
            threshold: clamp(finite(rules.noise.threshold, NOISE.threshold), 0, 1),
            softness: clamp(finite(rules.noise.softness, NOISE.softness), 0.001, 1),
            seed: finite(rules.noise.seed, NOISE.seed),
        };
    }
    const soft = rules.softness && typeof rules.softness === "object" ? rules.softness : {};
    return {
        slope: [slopeMin > 0 ? slopeMin : -TERRAIN_RULE_OPEN, slopeMax < 90 ? slopeMax : TERRAIN_RULE_OPEN],
        height: [Number.isFinite(heightMin) ? heightMin : -TERRAIN_RULE_OPEN, Number.isFinite(heightMax) ? heightMax : TERRAIN_RULE_OPEN],
        facing,
        noise,
        softness: {
            slope: Math.max(0.001, finite(soft.slope, SOFTNESS.slope)),
            height: Math.max(0.001, finite(soft.height, SOFTNESS.height)),
            facing: Math.max(0.001, finite(soft.facing, SOFTNESS.facing)),
        },
        strength: clamp(finite(rules.strength, 1), 0, 1),
    };
}

const smoothstep = (edge0, edge1, x) => {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
};

/** A band [lo, hi] with soft edges (an open side does not fade). */
export function TerrainBand(value, lo, hi, soft) {
    const low = lo > -TERRAIN_RULE_OPEN * 0.1 ? smoothstep(lo - soft, lo + soft, value) : 1;
    const high = hi < TERRAIN_RULE_OPEN * 0.1 ? 1 - smoothstep(hi - soft, hi + soft, value) : 1;
    return low * high;
}

const fract = x => x - Math.floor(x);

/** gfTerrainHash: a 0..1 value per 2D point (Dave Hoskins' hash12, like the GLSL; float32 there, so close, not bit-equal). */
export function TerrainHash(x, y) {
    let a = fract(x * 0.1031), b = fract(y * 0.1031), c = a;
    const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
    a += d; b += d; c += d;
    return fract((a + b) * c);
}

/** Smooth value noise, 0..1. */
function valueNoise(x, y) {
    const i = Math.floor(x), j = Math.floor(y);
    let fx = x - i, fy = y - j;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = TerrainHash(i, j), b = TerrainHash(i + 1, j), c = TerrainHash(i, j + 1), d = TerrainHash(i + 1, j + 1);
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

/** gfTerrainFbm: two octaves of value noise, 0..1. */
export function TerrainNoise(x, y) {
    return 0.6 * valueNoise(x, y) + 0.4 * valueNoise(x * 2.13 + 19.7, y * 2.13 + 7.3);
}

/**
 * A layer's rule coverage at a point (the CPU form of the shader's gfTerrainCoverage).
 * @param {TerrainLayerRules} rules
 * @param {number[]|Float32Array} normal - Unit world normal.
 * @param {number} height - Terrain units above the node.
 * @param {number} x - World x (noise).
 * @param {number} z - World z (noise).
 * @returns {number} 0..1
 */
export function TerrainCoverage(rules, normal, height, x, z) {
    const slope = (Math.acos(clamp(normal[1], -1, 1)) * 180) / Math.PI;
    let c = rules.strength * TerrainBand(slope, rules.slope[0], rules.slope[1], rules.softness.slope);
    c *= TerrainBand(height, rules.height[0], rules.height[1], rules.softness.height);
    if (rules.facing) {
        const d = rules.facing.direction, dot = normal[0] * d[0] + normal[1] * d[1] + normal[2] * d[2];
        c *= smoothstep(rules.facing.min - rules.softness.facing, rules.facing.min + rules.softness.facing, dot);
    }
    if (rules.noise && c > 0) {
        const { scale, threshold, softness, seed } = rules.noise;
        c *= smoothstep(threshold - softness, threshold + softness, TerrainNoise(x / scale + seed * 17.13, z / scale + seed * 17.13));
    }
    return c;
}

/**
 * Painted weights with the layers' rules applied, in place (see the module comment).
 * @param {Float32Array|number[]} weights - Four painted weights (any scale), replaced by the result (sums to 1).
 * @param {(TerrainLayerRules|null)[]} rules - Per layer.
 * @param {number[]|Float32Array} normal
 * @param {number} height
 * @param {number} x
 * @param {number} z
 */
export function TerrainLayerWeights(weights, rules, normal, height, x, z) {
    let total = 0;
    for (let k = 0; k < 4; k++) { weights[k] = Math.max(0, weights[k] || 0); total += weights[k]; }
    if (total > 0.0001) for (let k = 0; k < 4; k++) weights[k] /= total;
    else { weights[0] = 1; weights[1] = weights[2] = weights[3] = 0; }
    for (let layer = 0; layer < 4; layer++) {
        const rule = rules[layer];
        if (!rule) continue;
        const c = TerrainCoverage(rule, normal, height, x, z);
        for (let k = 0; k < 4; k++) weights[k] *= 1 - c;
        weights[layer] += c;
    }
    return weights;
}
