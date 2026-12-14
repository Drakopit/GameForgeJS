// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Mat4 } from "../../core/Math/Mat4.js";

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

/** The modifier types a `Terrain3D`'s `modifiers[]` stack accepts. */
export const TERRAIN_MODIFIER_TYPES = Object.freeze(["flattenPath"]);

/** Most polyline frames one `flattenPath` samples along its path. */
const MAX_FRAMES = 200000;

/**
 * The fields of each terrain modifier type, in the `SceneComponents` format (an editor's
 * inspector builds the form of one `modifiers[]` entry from them, by its `type`).
 * @type {Readonly<Record<string, { label: string, fields: readonly any[] }>>}
 */
export const TERRAIN_MODIFIER_SCHEMAS = Object.freeze({
    flattenPath: Object.freeze({
        label: "Flatten along path",
        fields: Object.freeze([
            field({ key: "type", type: "select", options: TERRAIN_MODIFIER_TYPES, default: "flattenPath", description: "Modifier type." }),
            field({ key: "path", type: "string", node: "Path3D", default: "", description: "Id of the Path3D node to flatten along." }),
            field({ key: "width", type: "number", min: 0, step: 0.5, default: 0, description: "Width of the flat band (world units); 0 follows the path's own width at each point." }),
            field({ key: "falloff", type: "number", min: 0, step: 0.5, default: 4, description: "Distance beyond each edge over which the terrain blends back to its sculpted height (smoothstep)." }),
            field({ key: "offset", type: "number", step: 0.01, default: 0, description: "Height of the flat band relative to the path (negative: just under a road mesh)." }),
            field({ key: "enabled", type: "boolean", default: true, description: "The modifier applies." }),
        ]),
    }),
});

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
 */

/**
 * The non-destructive modifier stack of a `Terrain3D` (`components.Terrain.modifiers`): each entry
 * changes the effective surface over the stored (sculpted) heights, which stay as they are. The
 * only type so far is `flattenPath`, which flattens the terrain along a `Path3D` (a road bed):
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
    static Resolve(value) {
        const type = value && typeof value === "object" ? (value.type ?? "flattenPath") : null;
        const schema = type ? TERRAIN_MODIFIER_SCHEMAS[type] : null;
        return schema ? SceneComponents.ResolveFields(schema.fields, { ...value, type }) : null;
    }

    /**
     * The coverage of a `flattenPath` over a terrain, or null when it changes nothing (disabled,
     * no path, a path of no length, a terrain of `heightScale` 0, or a band off the terrain).
     * @param {{ width: number, depth: number, size: number[], heightScale: number }} terrain - The grid.
     * @param {Record<string, any>} modifier - A resolved `flattenPath`.
     * @param {any} path - The `Path3D` (its `transform` places it in the world).
     * @param {Float32Array|number[]} toTerrain - World to terrain-space matrix (the terrain's inverse).
     * @returns {TerrainModifierCoverage | null}
     */
    static FlattenPath(terrain, modifier, path, toTerrain) {
        if (!modifier.enabled || !path || typeof path.FrameAtDistance !== "function") return null;
        const length = path.Length();
        if (!(length > 0) || !(terrain.heightScale > 0)) return null;
        const { width: columns, depth: rows, size, heightScale } = terrain;
        const cellX = size[0] / (columns - 1), cellZ = size[1] / (rows - 1);
        // Path space -> terrain space.
        const pathMatrix = path.transform && typeof path.transform.GetMatrix === "function" ? path.transform.GetMatrix() : Mat4.create();
        const m = Mat4.multiply(Mat4.create(), /** @type {any} */ (toTerrain), pathMatrix);
        const scale = Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[8], m[9], m[10]), 1e-9);
        const step = (0.5 * Math.min(cellX, cellZ)) / scale;
        const count = Math.min(MAX_FRAMES, Math.max(2 * Math.max(1, path.segments), Math.ceil(length / step)));
        const falloff = Math.max(0, modifier.falloff), offset = modifier.offset;
        // Frames in terrain space: centre, unit lateral (x-z), half width, cross slope.
        const frames = count + 1;
        const cx = new Float64Array(frames), cy = new Float64Array(frames), cz = new Float64Array(frames);
        const lx = new Float64Array(frames), lz = new Float64Array(frames), half = new Float64Array(frames), slope = new Float64Array(frames);
        const point = (x, y, z, k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
        let frame;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let k = 0; k < frames; k++) {
            frame = path.FrameAtDistance((length * k) / count, frame);
            const [px, py, pz] = frame.position, [bx, by, bz] = frame.binormal;
            const w = (modifier.width > 0 ? modifier.width : frame.width) / 2;
            cx[k] = point(px, py, pz, 0); cy[k] = point(px, py, pz, 1); cz[k] = point(px, py, pz, 2);
            // The edges' offset from the centre in terrain space (a linear map of the binormal).
            const ex = m[0] * bx + m[4] * by + m[8] * bz, ey = m[1] * bx + m[5] * by + m[9] * bz, ez = m[2] * bx + m[6] * by + m[10] * bz;
            const planar = Math.hypot(ex, ez);
            if (planar > 1e-12) {
                lx[k] = ex / planar; lz[k] = ez / planar;
                half[k] = w * planar; slope[k] = ey / planar;
            } else {
                // A vertical binormal: the lateral direction from the tangent, no cross slope.
                const [tx, ty, tz] = frame.tangent;
                const ax = m[0] * tx + m[4] * ty + m[8] * tz, az = m[2] * tx + m[6] * ty + m[10] * tz, along = Math.hypot(ax, az) || 1;
                lx[k] = -az / along; lz[k] = ax / along; half[k] = w * scale; slope[k] = 0;
            }
            const reach = half[k] + falloff;
            minX = Math.min(minX, cx[k] - reach); maxX = Math.max(maxX, cx[k] + reach);
            minZ = Math.min(minZ, cz[k] - reach); maxZ = Math.max(maxZ, cz[k] + reach);
        }
        const toI = x => (x + size[0] / 2) / cellX, toJ = z => (z + size[1] / 2) / cellZ;
        const i0 = Math.max(0, Math.ceil(toI(minX))), i1 = Math.min(columns - 1, Math.floor(toI(maxX)));
        const j0 = Math.max(0, Math.ceil(toJ(minZ))), j1 = Math.min(rows - 1, Math.floor(toJ(maxZ)));
        if (i0 > i1 || j0 > j1) return null;
        const boxWidth = i1 - i0 + 1, boxCount = boxWidth * (j1 - j0 + 1);
        const best = new Float64Array(boxCount).fill(Infinity);
        const target = new Float32Array(boxCount), weight = new Float32Array(boxCount);
        const x0 = -size[0] / 2, z0 = -size[1] / 2;
        for (let k = 0; k < count; k++) {
            const ax = cx[k], az = cz[k], bx = cx[k + 1], bz = cz[k + 1];
            const reach = Math.max(half[k], half[k + 1]) + falloff;
            const si0 = Math.max(i0, Math.ceil(toI(Math.min(ax, bx) - reach))), si1 = Math.min(i1, Math.floor(toI(Math.max(ax, bx) + reach)));
            const sj0 = Math.max(j0, Math.ceil(toJ(Math.min(az, bz) - reach))), sj1 = Math.min(j1, Math.floor(toJ(Math.max(az, bz) + reach)));
            const dx = bx - ax, dz = bz - az, dd = dx * dx + dz * dz;
            for (let j = sj0; j <= sj1; j++) {
                const qz = z0 + j * cellZ;
                for (let i = si0; i <= si1; i++) {
                    const qx = x0 + i * cellX;
                    const u = dd > 0 ? Math.min(1, Math.max(0, ((qx - ax) * dx + (qz - az) * dz) / dd)) : 0;
                    const px = ax + dx * u, pz = az + dz * u;
                    const d2 = (qx - px) * (qx - px) + (qz - pz) * (qz - pz);
                    const index = (j - j0) * boxWidth + (i - i0);
                    if (!(d2 < best[index])) continue;
                    best[index] = d2;
                    // The frame at the nearest point of the segment.
                    const h = half[k] + (half[k + 1] - half[k]) * u, s0 = slope[k] + (slope[k + 1] - slope[k]) * u;
                    let nx = lx[k] + (lx[k + 1] - lx[k]) * u, nz = lz[k] + (lz[k + 1] - lz[k]) * u;
                    const nl = Math.hypot(nx, nz) || 1;
                    nx /= nl; nz /= nl;
                    const y = cy[k] + (cy[k + 1] - cy[k]) * u;
                    const lateral = Math.min(h, Math.max(-h, (qx - px) * nx + (qz - pz) * nz));
                    target[index] = (y + lateral * s0 + offset) / heightScale;
                    const d = Math.sqrt(d2);
                    if (d <= h) weight[index] = 1;
                    else if (falloff > 0 && d < h + falloff) {
                        const t = (d - h) / falloff;
                        weight[index] = 1 - t * t * (3 - 2 * t);
                    } else weight[index] = 0;
                }
            }
        }
        return { i0, j0, i1, j1, target, weight };
    }

    /**
     * Applies a coverage to the samples of a region (inclusive) of `heights` in place.
     * @param {Float32Array} heights - `columns`-wide samples.
     * @param {number} columns
     * @param {TerrainModifierCoverage} coverage
     * @param {{ i0: number, j0: number, i1: number, j1: number }} region
     */
    static Apply(heights, columns, coverage, region) {
        const i0 = Math.max(region.i0, coverage.i0), i1 = Math.min(region.i1, coverage.i1);
        const j0 = Math.max(region.j0, coverage.j0), j1 = Math.min(region.j1, coverage.j1);
        const boxWidth = coverage.i1 - coverage.i0 + 1;
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                const index = (j - coverage.j0) * boxWidth + (i - coverage.i0), w = coverage.weight[index];
                if (w === 0) continue;
                const sample = j * columns + i;
                heights[sample] = w === 1 ? coverage.target[index] : heights[sample] + (coverage.target[index] - heights[sample]) * w;
            }
        }
    }
}
