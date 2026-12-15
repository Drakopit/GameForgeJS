/**
 * A layer's `rules` over the defaults, or null when there are none (`rules` missing, not an object,
 * or `enabled: false`). Slope bounds of 0 / 90 and missing height bounds are open.
 * @param {any} rules - `{ slope: [min, max], height: [min, max], facing: { direction, min },
 *   noise: { scale, threshold, softness, seed }, softness: { slope, height, facing }, strength }`.
 * @returns {TerrainLayerRules|null}
 */
export function ResolveTerrainRules(rules: any): TerrainLayerRules | null;
/** A band [lo, hi] with soft edges (an open side does not fade). */
export function TerrainBand(value: any, lo: any, hi: any, soft: any): number;
/** gfTerrainHash: a 0..1 value per 2D point (Dave Hoskins' hash12, like the GLSL; float32 there, so close, not bit-equal). */
export function TerrainHash(x: any, y: any): number;
/** gfTerrainFbm: two octaves of value noise, 0..1. */
export function TerrainNoise(x: any, y: any): number;
/**
 * A layer's rule coverage at a point (the CPU form of the shader's gfTerrainCoverage).
 * @param {TerrainLayerRules} rules
 * @param {number[]|Float32Array} normal - Unit world normal.
 * @param {number} height - Terrain units above the node.
 * @param {number} x - World x (noise).
 * @param {number} z - World z (noise).
 * @returns {number} 0..1
 */
export function TerrainCoverage(rules: TerrainLayerRules, normal: number[] | Float32Array, height: number, x: number, z: number): number;
/**
 * Painted weights with the layers' rules applied, in place (see the module comment).
 * @param {Float32Array|number[]} weights - Four painted weights (any scale), replaced by the result (sums to 1).
 * @param {(TerrainLayerRules|null)[]} rules - Per layer.
 * @param {number[]|Float32Array} normal
 * @param {number} height
 * @param {number} x
 * @param {number} z
 */
export function TerrainLayerWeights(weights: Float32Array | number[], rules: (TerrainLayerRules | null)[], normal: number[] | Float32Array, height: number, x: number, z: number): number[] | Float32Array<ArrayBufferLike>;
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
export const TERRAIN_RULE_OPEN: 1000000000;
/**
 * The resolved rules of a layer.
 */
export type TerrainLayerRules = {
    /**
     * - [min, max] degrees from flat; ±TERRAIN_RULE_OPEN when that side is open.
     */
    slope: number[];
    /**
     * - [min, max] terrain units above the node; ±TERRAIN_RULE_OPEN when open.
     */
    height: number[];
    /**
     * - Unit direction and the dot it must reach.
     */
    facing: {
        direction: number[];
        min: number;
    } | null;
    /**
     * - Value-noise mask.
     */
    noise: {
        scale: number;
        threshold: number;
        softness: number;
        seed: number;
    } | null;
    /**
     * - Half widths of the band edges.
     */
    softness: {
        slope: number;
        height: number;
        facing: number;
    };
    /**
     * - 0..1, multiplies the coverage.
     */
    strength: number;
};
