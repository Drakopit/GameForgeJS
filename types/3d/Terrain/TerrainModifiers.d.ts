/** The modifier types a `Terrain3D`'s `modifiers[]` stack accepts. */
export const TERRAIN_MODIFIER_TYPES: readonly string[];
/**
 * The fields of each terrain modifier type, in the `SceneComponents` format (an editor's
 * inspector builds the form of one `modifiers[]` entry from them, by its `type`).
 * @type {Readonly<Record<string, { label: string, fields: readonly any[] }>>}
 */
export const TERRAIN_MODIFIER_SCHEMAS: Readonly<Record<string, {
    label: string;
    fields: readonly any[];
}>>;
/**
 * What one modifier does to the samples of a box of the terrain: the height it pulls each sample
 * to and how much (1: exactly the target; 0: untouched).
 * @typedef {Object} TerrainModifierCoverage
 * @property {number} i0 - First sample column (inclusive).
 * @property {number} j0 - First sample row (inclusive).
 * @property {number} i1 - Last sample column (inclusive).
 * @property {number} j1 - Last sample row (inclusive).
 * @property {Float32Array} target - Target sample value per sample of the box (row by row), in
 *   heightmap units (a world height / `heightScale`).
 * @property {Float32Array} weight - Blend weight per sample of the box, 0..1.
 * @property {boolean} [lower] - The blend only lowers a sample (a `carveRiver` with `lowerOnly`).
 */
/**
 * The non-destructive modifier stack of a `Terrain3D` (`components.Terrain.modifiers`): each entry
 * changes the effective surface over the stored (sculpted) heights, which stay as they are.
 * `flattenPath` flattens the terrain along a `Path3D` (a road bed); `carveRiver` (AAA-10) cuts a
 * river's bed under a `River` (see `CarveRiver`):
 *
 * ```json
 * "modifiers": [{ "type": "flattenPath", "path": "road", "width": 0, "falloff": 6, "offset": -0.05 }]
 * ```
 *
 * `flattenPath`. Within half the band's width of the path's centre line (measured in the x-z
 * plane) a sample is set to the road's surface height there: the path's height plus the cross
 * slope of its frame (a `tilt` banks the flat band with the road) plus `offset`. Over the next
 * `falloff` units it blends back to the height below it by a smoothstep; beyond that it is not
 * touched at all (bit for bit). The path is sampled into a polyline of frames half a terrain cell
 * apart (arc length), each sample takes the nearest polyline segment (ties: the earlier one), so
 * the result is deterministic and an open path's ends are rounded. Widths, `falloff` and `offset`
 * are terrain units (world units for an unscaled terrain).
 */
export class TerrainModifiers {
    /**
     * A modifier entry over its type's defaults (numbers clamped); null for an unknown type.
     * @param {any} value
     * @returns {Record<string, any> | null}
     */
    static Resolve(value: any): Record<string, any> | null;
    /**
     * The coverage of a `flattenPath` over a terrain, or null when it changes nothing (disabled,
     * no path, a path of no length, a terrain of `heightScale` 0, or a band off the terrain).
     * @param {{ width: number, depth: number, size: number[], heightScale: number }} terrain - The grid.
     * @param {Record<string, any>} modifier - A resolved `flattenPath`.
     * @param {any} path - The `Path3D` (its `transform` places it in the world).
     * @param {Float32Array|number[]} toTerrain - World to terrain-space matrix (the terrain's inverse).
     * @returns {TerrainModifierCoverage | null}
     */
    static FlattenPath(terrain: {
        width: number;
        depth: number;
        size: number[];
        heightScale: number;
    }, modifier: Record<string, any>, path: any, toTerrain: Float32Array | number[]): TerrainModifierCoverage | null;
    /**
     * AAA-10: the coverage of a `carveRiver` over a terrain, or null when it changes nothing. Across
     * the river (half width h = the path's width / 2 at the nearest point, measured in the x-z
     * plane) the bed is the water level (the path's height) minus `depth` × (1 − (d / h)²): exactly
     * the level at the water's edge, so the waterline sits on the edge; beyond it the bank rises by
     * `bankSlope` per unit and blends back to the sculpted height over `bank` (smoothstep); an open
     * path's ends are cut square (nothing past the first and last point changes). The
     * depth is the modifier's, else the river's on the path (`path.river.DepthAtDistance`), else 1.
     * With `lowerOnly` a sample only goes down (the lower of its height and the blend): ground
     * already under the bank or the bed (a pond, a slough that meets the river) is left as it is
     * instead of being raised into a levee along the water's edge.
     * @param {{ width: number, depth: number, size: number[], heightScale: number }} terrain - The grid.
     * @param {Record<string, any>} modifier - A resolved `carveRiver`.
     * @param {any} path - The `Path3D` (its `transform` places it in the world; `river` its River3D).
     * @param {Float32Array|number[]} toTerrain - World to terrain-space matrix.
     * @returns {TerrainModifierCoverage | null}
     */
    static CarveRiver(terrain: {
        width: number;
        depth: number;
        size: number[];
        heightScale: number;
    }, modifier: Record<string, any>, path: any, toTerrain: Float32Array | number[]): TerrainModifierCoverage | null;
    /**
     * Applies a coverage to the samples of a region (inclusive) of `heights` in place.
     * @param {Float32Array} heights - `columns`-wide samples.
     * @param {number} columns
     * @param {TerrainModifierCoverage} coverage
     * @param {{ i0: number, j0: number, i1: number, j1: number }} region
     */
    static Apply(heights: Float32Array, columns: number, coverage: TerrainModifierCoverage, region: {
        i0: number;
        j0: number;
        i1: number;
        j1: number;
    }): void;
}
/**
 * What one modifier does to the samples of a box of the terrain: the height it pulls each sample
 * to and how much (1: exactly the target; 0: untouched).
 */
export type TerrainModifierCoverage = {
    /**
     * - First sample column (inclusive).
     */
    i0: number;
    /**
     * - First sample row (inclusive).
     */
    j0: number;
    /**
     * - Last sample column (inclusive).
     */
    i1: number;
    /**
     * - Last sample row (inclusive).
     */
    j1: number;
    /**
     * - Target sample value per sample of the box (row by row), in
     * heightmap units (a world height / `heightScale`).
     */
    target: Float32Array;
    /**
     * - Blend weight per sample of the box, 0..1.
     */
    weight: Float32Array;
    /**
     * - The blend only lowers a sample (a `carveRiver` with `lowerOnly`).
     */
    lower?: boolean;
};
