// @ts-check
import { Geometry3D } from "./Geometry3D.js";
import { GeometrySphere, InstanceLod } from "./InstanceCulling.js";
import { SimplifyMeshLevels } from "./SimplifyMesh.js";
import { SimplifyMeshLevelsAsync, SimplifyWorkers } from "./SimplifyMeshAsync.js";

/**
 * @typedef {Object} LodLevel - One coarser level of a `lods` list (a model node's `Data.lods`, a
 *   scatter variant's `lods` entry without a model).
 * @property {number} screenSize - Projected size (bounding sphere diameter over viewport height)
 *   below which this level is used. Descending along the list.
 * @property {number} [ratio] - Fraction of the full mesh's triangles this level keeps (0..1),
 *   decimated by `SimplifyMesh`. Without it the level draws nothing (it must be the last one).
 * @property {number} [maxError] - Largest decimation error allowed, relative to the mesh's size
 *   (0.01: 1%); the level keeps more triangles than `ratio` asks when it would be exceeded.
 */

/** Decimated levels of a geometry, by `ratio|maxError`, shared by every mesh that draws it. */
const Simplified = new WeakMap();
/** The decimation error of each decimated geometry, relative to the full mesh's size. */
const Errors = new WeakMap();
/** Decimations in flight (`GeometriesAsync`), for `Settled`. @type {Set<Promise<unknown>>} */
const InFlight = new Set();
/** @param {{ ratio: number, maxError?: number }} level */
const LevelKey = level => `${level.ratio}|${level.maxError ?? Infinity}`;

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
     * @param {Object} options
     * @param {Geometry3D[]} options.geometries - Level 0 (the full mesh) first. One more than
     *   `screenSizes` draws something at every size; as many as `screenSizes` stops drawing below the last.
     * @param {number[]} [options.screenSizes=[]] - Thresholds, strictly descending.
     * @param {number} [options.hysteresis=0.1]
     * @param {Promise<Geometry3D[]>|null} [options.pending=null] - The levels after the first,
     *   still being made: `geometries` then holds level 0 and `null` for each of them (drawn as
     *   level 0 until the promise resolves with them, in order).
     */
    constructor({ geometries, screenSizes = [], hysteresis = 0.1, pending = null }) {
        if (!Array.isArray(geometries) || !(geometries[0] instanceof Geometry3D)
            || !geometries.every((geometry, index) => geometry instanceof Geometry3D || (pending && index > 0 && geometry === null))) {
            throw new TypeError("MeshLod: geometries must be a non-empty array of Geometry3D (null for pending levels).");
        }
        if (geometries.length !== screenSizes.length && geometries.length !== screenSizes.length + 1) {
            throw new RangeError("MeshLod: give one geometry per level (screenSizes + 1), or one fewer to stop drawing below the last size.");
        }
        /** Level 0 first; `null` for a level still pending (drawn as level 0). @type {Array<Geometry3D|null>} */
        this.geometries = geometries;
        const sphere = GeometrySphere(geometries[0]);
        this.selector = new InstanceLod({ screenSizes, hysteresis, spheres: Float32Array.of(sphere.x, sphere.y, sphere.z, sphere.r) });
        /** The level drawn after the last `Select` (`geometries.length`: not drawn). */
        this.level = 0;
        /** The renderer frame that last selected. */
        this.frame = -1;
        /** True when the last `Select` changed the level (or its geometry arrived). */
        this.changed = false;
        /** Set when pending levels arrived, until the next `Select`. */
        this.refreshed = false;
        /**
         * While levels are pending: resolves once they are in (or failed: the chain keeps drawing
         * level 0). Null when every level is there.
         * @type {Promise<void>|null}
         */
        this.pending = null;
        if (pending) {
            this.pending = pending.then(levels => {
                levels.forEach((geometry, index) => { if (index + 1 < this.geometries.length) this.geometries[index + 1] = geometry; });
            }, error => {
                console.warn(`MeshLod: levels of detail not made (${error?.message ?? error}); drawing the full mesh.`);
            }).finally(() => { this.pending = null; this.refreshed = true; });
        }
    }

    /** The thresholds (descending). */
    get screenSizes() { return Array.from(this.selector.screenSizes); }

    /**
     * The geometry of the selected level, or null when the mesh is not drawn at this size.
     * @returns {Geometry3D|null}
     */
    get geometry() {
        const geometry = this.geometries[this.level];
        return geometry === undefined ? null : geometry ?? this.geometries[0];
    }

    /**
     * Picks the level for a camera.
     * @param {ArrayLike<number>} model - The mesh's world matrix.
     * @param {ArrayLike<number>} cameraPosition - World position.
     * @param {ArrayLike<number>} projection - The camera's projection matrix.
     * @returns {number} The level (`geometries.length` when nothing is drawn).
     */
    Select(model, cameraPosition, projection) {
        const before = this.level;
        this.selector.Select(model, cameraPosition, projection);
        this.level = this.selector.levels[0];
        this.changed = this.level !== before || this.refreshed;
        this.refreshed = false;
        return this.level;
    }

    /**
     * The decimation error of a geometry made by `Geometries` (relative to the full mesh's size:
     * 0.01 is 1%), 0 for any other geometry.
     * @param {Geometry3D} geometry
     * @returns {number}
     */
    static ErrorOf(geometry) {
        return Errors.get(geometry) ?? 0;
    }

    /**
     * A `lods` list (`LodLevel[]`) checked and split: the decimation of each drawn level and the
     * thresholds. Throws a RangeError for a bad list (sizes not positive and descending, a ratio
     * outside 0..1, a level without ratio before the last).
     * @param {LodLevel[]} lods
     * @returns {{ levels: Array<{ ratio: number, maxError: number }>, screenSizes: number[], cull: boolean }}
     */
    static Resolve(lods) {
        if (!Array.isArray(lods)) throw new RangeError("lods must be an array of { ratio, screenSize }.");
        const levels = [], screenSizes = [];
        let cull = false;
        lods.forEach((level, index) => {
            const screenSize = Number(level?.screenSize);
            if (!(screenSize > 0)) throw new RangeError(`lods[${index}]: screenSize must be a positive number (got ${JSON.stringify(level?.screenSize)}).`);
            if (screenSizes.length && !(screenSize < screenSizes[screenSizes.length - 1])) throw new RangeError(`lods[${index}]: screenSize must be below the previous level's.`);
            if (cull) throw new RangeError(`lods[${index}]: only the last level may leave out ratio (it stops drawing).`);
            screenSizes.push(screenSize);
            if (level.ratio === undefined || level.ratio === null) { cull = true; return; }
            const ratio = Number(level.ratio);
            if (!(ratio > 0 && ratio <= 1)) throw new RangeError(`lods[${index}]: ratio must be in (0, 1] (got ${JSON.stringify(level.ratio)}).`);
            const maxError = level.maxError === undefined || level.maxError === null ? Infinity : Number(level.maxError);
            if (!(maxError >= 0)) throw new RangeError(`lods[${index}]: maxError must be a non-negative number.`);
            levels.push({ ratio, maxError });
        });
        return { levels, screenSizes, cull };
    }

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
    static FromLevels(geometry, lods, { hysteresis = 0.1, async = false } = {}) {
        const { levels, screenSizes } = this.Resolve(lods);
        if (!screenSizes.length) return null;
        const cached = this.Cached(geometry, levels);
        if (cached || !async || !SimplifyWorkers.available) {
            return new MeshLod({ geometries: [geometry, ...(cached ?? this.Geometries(geometry, levels))], screenSizes, hysteresis });
        }
        return new MeshLod({ geometries: [geometry, ...levels.map(() => null)], screenSizes, hysteresis, pending: this.GeometriesAsync(geometry, levels) });
    }

    /**
     * The decimated levels of a geometry if all of them are made (cached), else null.
     * @param {Geometry3D} geometry
     * @param {Array<{ ratio: number, maxError?: number }>} levels
     * @returns {Geometry3D[]|null}
     */
    static Cached(geometry, levels) {
        const cache = Simplified.get(geometry);
        if (!cache || cache.version !== geometry.version) return levels.length ? null : [];
        const found = levels.map(level => cache.levels.get(LevelKey(level)));
        return found.every(Boolean) ? found : null;
    }

    /**
     * Levels made elsewhere (a baked `.lods.bin`, see `MeshLodBake`): each `indices` (into the
     * geometry's vertices, as `SimplifyMesh` returns them) becomes the cached level of its
     * `ratio` / `maxError`, so `Geometries` and `FromLevels` use it instead of decimating.
     * @param {Geometry3D} geometry
     * @param {Array<{ ratio: number, maxError?: number, indices: ArrayLike<number>, error?: number }>} levels
     */
    static Provide(geometry, levels) {
        let cache = Simplified.get(geometry);
        if (!cache || cache.version !== geometry.version) Simplified.set(geometry, cache = { version: geometry.version, levels: new Map(), jobs: new Map() });
        for (const level of levels) {
            const key = LevelKey(level);
            if (!cache.levels.has(key)) cache.levels.set(key, Compact(geometry, level.indices, level.error ?? 0));
        }
    }

    /**
     * `Geometries`, decimated in a worker (`SimplifyMeshLevelsAsync`; inline in a later task
     * without workers). Levels already made resolve at once; levels in flight are shared.
     * @param {Geometry3D} geometry
     * @param {Array<{ ratio: number, maxError?: number }>} levels
     * @returns {Promise<Geometry3D[]>}
     */
    static GeometriesAsync(geometry, levels) {
        let cache = Simplified.get(geometry);
        if (!cache || cache.version !== geometry.version) Simplified.set(geometry, cache = { version: geometry.version, levels: new Map(), jobs: new Map() });
        const current = cache;
        const missing = [...new Map(levels.filter(level => !current.levels.has(LevelKey(level)) && !current.jobs.has(LevelKey(level))).map(level => [LevelKey(level), level])).values()];
        if (missing.length) {
            const job = SimplifyMeshLevelsAsync(geometry.positions, geometry.indices, missing.map(level => ({ targetRatio: level.ratio, maxError: level.maxError ?? Infinity })))
                .then(results => missing.forEach((level, index) => {
                    if (!current.levels.has(LevelKey(level))) current.levels.set(LevelKey(level), Compact(geometry, results[index].indices, results[index].error));
                }))
                .finally(() => { for (const level of missing) current.jobs.delete(LevelKey(level)); InFlight.delete(job); });
            InFlight.add(job);
            for (const level of missing) current.jobs.set(LevelKey(level), job);
        }
        return Promise.all(levels.map(async level => {
            const key = LevelKey(level);
            if (!current.levels.has(key)) await current.jobs.get(key);
            return /** @type {Geometry3D} */ (current.levels.get(key));
        }));
    }

    /**
     * Resolves once no decimation started by `GeometriesAsync` (and `FromLevels`' `async`) is in
     * flight and the chains and scatter levels waiting on them have their geometry: a capture or
     * a test waits for every level.
     * @returns {Promise<void>}
     */
    static async Settled() {
        do {
            await Promise.allSettled([...InFlight]);
            // A task boundary: the chains and meshes waiting on those jobs take their levels first.
            await new Promise(resolve => setTimeout(resolve, 0));
        } while (InFlight.size);
    }

    /**
     * Decimated copies of a geometry (`SimplifyMesh`, one pass for every level not cached yet),
     * each with only the vertices it uses (positions, normals, UVs, tangents and colours copied
     * exactly). Cached per geometry and `ratio` / `maxError`: every mesh that draws the geometry
     * shares them. A geometry whose positions change (`version`) is decimated again.
     * @param {Geometry3D} geometry
     * @param {Array<{ ratio: number, maxError?: number }>} levels
     * @returns {Geometry3D[]}
     */
    static Geometries(geometry, levels) {
        let cache = Simplified.get(geometry);
        if (!cache || cache.version !== geometry.version) Simplified.set(geometry, cache = { version: geometry.version, levels: new Map(), jobs: new Map() });
        const key = LevelKey;
        const missing = [...new Map(levels.filter(level => !cache.levels.has(key(level))).map(level => [key(level), level])).values()];
        if (missing.length) {
            const results = SimplifyMeshLevels(geometry.positions, geometry.indices,
                missing.map(level => ({ targetRatio: level.ratio, maxError: level.maxError ?? Infinity })));
            missing.forEach((level, index) => cache.levels.set(key(level), Compact(geometry, results[index].indices, results[index].error)));
        }
        return levels.map(level => cache.levels.get(key(level)));
    }
}

/**
 * A geometry with only the vertices `indices` use (renumbered in first-use order).
 * @param {Geometry3D} geometry
 * @param {ArrayLike<number>} indices
 * @param {number} error
 * @returns {Geometry3D}
 */
function Compact(geometry, indices, error) {
    const remap = new Int32Array(geometry.vertexCount).fill(-1);
    const out = new Uint32Array(indices.length);
    let count = 0;
    for (let i = 0; i < indices.length; i++) {
        const v = indices[i];
        if (remap[v] < 0) remap[v] = count++;
        out[i] = remap[v];
    }
    const copy = (values, size) => {
        if (!values || values.length !== geometry.vertexCount * size) return values && values.length ? null : values;
        const result = new Float32Array(count * size);
        for (let v = 0; v < geometry.vertexCount; v++) {
            const r = remap[v];
            if (r >= 0) for (let k = 0; k < size; k++) result[r * size + k] = values[v * size + k];
        }
        return result;
    };
    const colorSize = geometry.colors ? Math.round(geometry.colors.length / Math.max(1, geometry.vertexCount)) : 0;
    const simplified = new Geometry3D({
        positions: copy(geometry.positions, 3),
        normals: copy(geometry.normals, 3) ?? [],
        uvs: copy(geometry.uvs, 2) ?? [],
        tangents: copy(geometry.tangents, 4) ?? [],
        colors: colorSize ? copy(geometry.colors, colorSize) : null,
        indices: count > 65535 ? out : Uint16Array.from(out),
    });
    Errors.set(simplified, error);
    return simplified;
}
