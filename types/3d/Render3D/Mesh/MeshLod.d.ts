/**
 * Levels of detail of one mesh (opt-in, `Mesh.meshLod`): the geometry of each level and the
 * projected sizes where it switches, with hysteresis. The renderer picks the level once per frame
 * for the main camera (before any pass, so shadows and reflections draw the same level) and draws
 * that level's geometry; below the last `screenSize` of a chain that ends without geometry the
 * mesh is not drawn at all.
 *
 * The selection is `InstanceLod`'s, for one sphere (the full geometry's tight bounding sphere):
 * a mesh leaves its level once its size is past a threshold by `hysteresis` (a fraction).
 *
 * A chain can be built before its levels exist (`pending`, see `FromLevels`' `async`): until they
 * arrive every drawn level draws level 0 (the full mesh), then the next frame switches.
 *
 * @example
 * const geometries = MeshLod.Geometries(geometry, [{ ratio: 0.5 }, { ratio: 0.1 }]);
 * mesh.meshLod = new MeshLod({ geometries: [geometry, ...geometries], screenSizes: [0.4, 0.1, 0.01] });
 */
export class MeshLod {
    /**
     * The decimation error of a geometry made by `Geometries` (relative to the full mesh's size:
     * 0.01 is 1%), 0 for any other geometry.
     * @param {Geometry3D} geometry
     * @returns {number}
     */
    static ErrorOf(geometry: Geometry3D): number;
    /**
     * A `lods` list (`LodLevel[]`) checked and split: the decimation of each drawn level and the
     * thresholds. Throws a RangeError for a bad list (sizes not positive and descending, a ratio
     * outside 0..1, a level without ratio before the last).
     * @param {LodLevel[]} lods
     * @returns {{ levels: Array<{ ratio: number, maxError: number }>, screenSizes: number[], cull: boolean }}
     */
    static Resolve(lods: LodLevel[]): {
        levels: Array<{
            ratio: number;
            maxError: number;
        }>;
        screenSizes: number[];
        cull: boolean;
    };
    /**
     * A mesh's LOD chain from a `lods` list (see `Resolve`): its geometry as level 0, then the
     * decimated levels (cached per geometry, see `Geometries`). Null for an empty list.
     * @param {Geometry3D} geometry
     * @param {LodLevel[]} lods
     * @param {{ hysteresis?: number, async?: boolean }} [options] - `async`: when the levels are
     *   not made yet (`Provide`, an earlier call) and workers are available, decimate them in a
     *   worker (`GeometriesAsync`) and return the chain now, drawing the full mesh until they
     *   arrive (`pending`). Without workers (Node) they are made now, as without `async`.
     * @returns {MeshLod|null}
     */
    static FromLevels(geometry: Geometry3D, lods: LodLevel[], { hysteresis, async }?: {
        hysteresis?: number;
        async?: boolean;
    }): MeshLod | null;
    /**
     * The decimated levels of a geometry if all of them are made (cached), else null.
     * @param {Geometry3D} geometry
     * @param {Array<{ ratio: number, maxError?: number }>} levels
     * @returns {Geometry3D[]|null}
     */
    static Cached(geometry: Geometry3D, levels: Array<{
        ratio: number;
        maxError?: number;
    }>): Geometry3D[] | null;
    /**
     * Levels made elsewhere (a baked `.lods.bin`, see `MeshLodBake`): each `indices` (into the
     * geometry's vertices, as `SimplifyMesh` returns them) becomes the cached level of its
     * `ratio` / `maxError`, so `Geometries` and `FromLevels` use it instead of decimating.
     * @param {Geometry3D} geometry
     * @param {Array<{ ratio: number, maxError?: number, indices: ArrayLike<number>, error?: number }>} levels
     */
    static Provide(geometry: Geometry3D, levels: Array<{
        ratio: number;
        maxError?: number;
        indices: ArrayLike<number>;
        error?: number;
    }>): void;
    /**
     * `Geometries`, decimated in a worker (`SimplifyMeshLevelsAsync`; inline in a later task
     * without workers). Levels already made resolve at once; levels in flight are shared.
     * @param {Geometry3D} geometry
     * @param {Array<{ ratio: number, maxError?: number }>} levels
     * @returns {Promise<Geometry3D[]>}
     */
    static GeometriesAsync(geometry: Geometry3D, levels: Array<{
        ratio: number;
        maxError?: number;
    }>): Promise<Geometry3D[]>;
    /**
     * Resolves once no decimation started by `GeometriesAsync` (and `FromLevels`' `async`) is in
     * flight and the chains and scatter levels waiting on them have their geometry: a capture or
     * a test waits for every level.
     * @returns {Promise<void>}
     */
    static Settled(): Promise<void>;
    /**
     * Decimated copies of a geometry (`SimplifyMesh`, one pass for every level not cached yet),
     * each with only the vertices it uses (positions, normals, UVs, tangents and colours copied
     * exactly). Cached per geometry and `ratio` / `maxError`: every mesh that draws the geometry
     * shares them. A geometry whose positions change (`version`) is decimated again.
     * @param {Geometry3D} geometry
     * @param {Array<{ ratio: number, maxError?: number }>} levels
     * @returns {Geometry3D[]}
     */
    static Geometries(geometry: Geometry3D, levels: Array<{
        ratio: number;
        maxError?: number;
    }>): Geometry3D[];
    /**
     * @param {Object} options
     * @param {Geometry3D[]} options.geometries - Level 0 (the full mesh) first. One more than
     *   `screenSizes` draws something at every size; as many as `screenSizes` stops drawing below the last.
     * @param {number[]} [options.screenSizes=[]] - Thresholds, strictly descending.
     * @param {number} [options.hysteresis=0.1]
     * @param {Promise<Geometry3D[]>|null} [options.pending=null] - The levels after the first,
     *   still being made: `geometries` then holds level 0 and `null` for each of them (drawn as
     *   level 0 until the promise resolves with them, in order).
     */
    constructor({ geometries, screenSizes, hysteresis, pending }: {
        geometries: Geometry3D[];
        screenSizes?: number[];
        hysteresis?: number;
        pending?: Promise<Geometry3D[]> | null;
    });
    /** Level 0 first; `null` for a level still pending (drawn as level 0). @type {Array<Geometry3D|null>} */
    geometries: Array<Geometry3D | null>;
    selector: InstanceLod;
    /** The level drawn after the last `Select` (`geometries.length`: not drawn). */
    level: number;
    /** The renderer frame that last selected. */
    frame: number;
    /** True when the last `Select` changed the level (or its geometry arrived). */
    changed: boolean;
    /** Set when pending levels arrived, until the next `Select`. */
    refreshed: boolean;
    /**
     * While levels are pending: resolves once they are in (or failed: the chain keeps drawing
     * level 0). Null when every level is there.
     * @type {Promise<void>|null}
     */
    pending: Promise<void> | null;
    /** The thresholds (descending). */
    get screenSizes(): number[];
    /**
     * The geometry of the selected level, or null when the mesh is not drawn at this size.
     * @returns {Geometry3D|null}
     */
    get geometry(): Geometry3D | null;
    /**
     * Picks the level for a camera.
     * @param {ArrayLike<number>} model - The mesh's world matrix.
     * @param {ArrayLike<number>} cameraPosition - World position.
     * @param {ArrayLike<number>} projection - The camera's projection matrix.
     * @returns {number} The level (`geometries.length` when nothing is drawn).
     */
    Select(model: ArrayLike<number>, cameraPosition: ArrayLike<number>, projection: ArrayLike<number>): number;
}
/**
 * - One coarser level of a `lods` list (a model node's `Data.lods`, a
 *   scatter variant's `lods` entry without a model).
 */
export type LodLevel = {
    /**
     * - Projected size (bounding sphere diameter over viewport height)
     * below which this level is used. Descending along the list.
     */
    screenSize: number;
    /**
     * - Fraction of the full mesh's triangles this level keeps (0..1),
     * decimated by `SimplifyMesh`. Without it the level draws nothing (it must be the last one).
     */
    ratio?: number;
    /**
     * - Largest decimation error allowed, relative to the mesh's size
     * (0.01: 1%); the level keeps more triangles than `ratio` asks when it would be exceeded.
     */
    maxError?: number;
};
import { Geometry3D } from "./Geometry3D.js";
import { InstanceLod } from "./InstanceCulling.js";
