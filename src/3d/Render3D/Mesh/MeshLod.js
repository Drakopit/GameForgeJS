// @ts-check
import { Geometry3D } from "./Geometry3D.js";
import { GeometrySphere, InstanceLod } from "./InstanceCulling.js";
import { SimplifyMeshLevels } from "./SimplifyMesh.js";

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
     */
    constructor({ geometries, screenSizes = [], hysteresis = 0.1 }) {
        if (!Array.isArray(geometries) || !geometries.length || !geometries.every(geometry => geometry instanceof Geometry3D)) {
            throw new TypeError("MeshLod: geometries must be a non-empty array of Geometry3D.");
        }
        if (geometries.length !== screenSizes.length && geometries.length !== screenSizes.length + 1) {
            throw new RangeError("MeshLod: give one geometry per level (screenSizes + 1), or one fewer to stop drawing below the last size.");
        }
        /** @type {Geometry3D[]} */
        this.geometries = geometries;
        const sphere = GeometrySphere(geometries[0]);
        this.selector = new InstanceLod({ screenSizes, hysteresis, spheres: Float32Array.of(sphere.x, sphere.y, sphere.z, sphere.r) });
        /** The level drawn after the last `Select` (`geometries.length`: not drawn). */
        this.level = 0;
        /** The renderer frame that last selected. */
        this.frame = -1;
        /** True when the last `Select` changed the level. */
        this.changed = false;
    }

    /** The thresholds (descending). */
    get screenSizes() { return Array.from(this.selector.screenSizes); }

    /**
     * The geometry of the selected level, or null when the mesh is not drawn at this size.
     * @returns {Geometry3D|null}
     */
    get geometry() { return this.geometries[this.level] ?? null; }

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
        this.changed = this.level !== before;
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
     * @param {{ hysteresis?: number }} [options]
     * @returns {MeshLod|null}
     */
    static FromLevels(geometry, lods, { hysteresis = 0.1 } = {}) {
        const { levels, screenSizes } = this.Resolve(lods);
        if (!screenSizes.length) return null;
        return new MeshLod({ geometries: [geometry, ...this.Geometries(geometry, levels)], screenSizes, hysteresis });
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
        if (!cache || cache.version !== geometry.version) Simplified.set(geometry, cache = { version: geometry.version, levels: new Map() });
        const key = level => `${level.ratio}|${level.maxError ?? Infinity}`;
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
 * @param {Uint32Array} indices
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
