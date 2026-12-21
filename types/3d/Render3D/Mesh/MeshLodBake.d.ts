/** Levels of detail baked into a file, and the reading and writing of that file. */
export class MeshLodBake {
    /** The format version written. */
    static get VERSION(): number;
    /**
     * A 64-bit hash (16 hex digits) of a mesh's geometry: its positions (as 32-bit floats) and
     * its indices (null: unindexed). Two meshes with the same values have the same hash.
     * @param {ArrayLike<number>} positions
     * @param {ArrayLike<number>|null} indices
     * @returns {string}
     */
    static Hash(positions: ArrayLike<number>, indices: ArrayLike<number> | null): string;
    /**
     * Writes a `.lods.bin`.
     * @param {Array<BakedPart|null>} parts - One per model part, in order (null: none baked).
     * @returns {ArrayBuffer}
     */
    static Encode(parts: Array<BakedPart | null>): ArrayBuffer;
    /**
     * Reads a `.lods.bin`. Throws on a file that is not one (or of a later version).
     * @param {ArrayBuffer} buffer
     * @returns {Array<BakedPart|null>}
     */
    static Decode(buffer: ArrayBuffer): Array<BakedPart | null>;
    /**
     * Bakes the levels of a model's parts: one `SimplifyMeshLevels` pass per part, in workers
     * when `async` (and the platform has them).
     * @param {Array<{ positions: ArrayLike<number>, indices: ArrayLike<number>|null, skin?: unknown, morphTargets?: unknown[] }>} parts -
     *   A loaded model's parts (`AssetManager.GetModel`). Skinned and morphing parts are skipped
     *   (they keep their full geometry at runtime).
     * @param {Array<{ ratio: number, maxError?: number }>} levels - Every level any node draws
     *   (duplicates are dropped).
     * @param {{ async?: boolean }} [options]
     * @returns {Promise<ArrayBuffer>}
     */
    static Bake(parts: Array<{
        positions: ArrayLike<number>;
        indices: ArrayLike<number> | null;
        skin?: unknown;
        morphTargets?: unknown[];
    }>, levels: Array<{
        ratio: number;
        maxError?: number;
    }>, { async }?: {
        async?: boolean;
    }): Promise<ArrayBuffer>;
    /**
     * Fetches and decodes a `.lods.bin`; null (with a warning) when it is missing or unreadable.
     * @param {string} url
     * @returns {Promise<Array<BakedPart|null>|null>}
     */
    static Load(url: string): Promise<Array<BakedPart | null> | null>;
    /**
     * Attaches decoded levels to a loaded model (its parts array), for `PartLevels`.
     * @param {object} model - The parts array `AssetManager.GetModel` returns.
     * @param {Array<BakedPart|null>} parts
     */
    static Attach(model: object, parts: Array<BakedPart | null>): void;
    /**
     * The baked levels of part `index` of a model, when the file has them and the part's geometry
     * is the one baked (same hash); else null.
     * @param {object} model - The parts array `AssetManager.GetModel` returns.
     * @param {number} index
     * @param {{ positions: ArrayLike<number>, indices: ArrayLike<number>|null }} geometry
     * @returns {BakedLevel[]|null}
     */
    static PartLevels(model: object, index: number, geometry: {
        positions: ArrayLike<number>;
        indices: ArrayLike<number> | null;
    }): BakedLevel[] | null;
}
export type BakedLevel = {
    ratio: number;
    maxError: number;
    /**
     * - The decimation error reached (relative to the part's size).
     */
    error: number;
    /**
     * - Into the part's own vertices.
     */
    indices: Uint16Array | Uint32Array;
};
export type BakedPart = {
    /**
     * - `MeshLodBake.Hash` of the part's positions and indices.
     */
    hash: string;
    vertexCount: number;
    levels: BakedLevel[];
};
