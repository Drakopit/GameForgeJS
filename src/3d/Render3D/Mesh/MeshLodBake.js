// @ts-check
/*
 * Baked levels of detail (`.lods.bin`): the decimated index lists of a model's parts, made ahead
 * (an editor, a build step) so the runtime reads them instead of decimating at load.
 *
 * A model entry of resources.json opts in with `lods`, a file next to the model (relative to it):
 *
 *     { "name": "roots", "path": "../assets/roots/roots.gltf", "lods": "roots.lods.bin" }
 *
 * Each part's levels are kept with a hash of the part's geometry (positions and indices): a part
 * whose geometry changed since the bake, and any level the file does not have (another `ratio` or
 * `maxError`), is decimated as without the file. A missing or unreadable file warns and changes
 * nothing else.
 *
 * Format (little-endian): "GFLD", version (u32, 1), part count (u32); per part (in the model's
 * part order): hash (2 x u32), vertex count (u32), level count (u32); per level: ratio, maxError,
 * error (f64 each; maxError may be Infinity), index count (u32), index size (u32: 2 or 4), the
 * indices, padded to 4 bytes.
 */
import { SimplifyMeshLevels } from "./SimplifyMesh.js";
import { SimplifyMeshLevelsAsync } from "./SimplifyMeshAsync.js";

const MAGIC = 0x444c4647; // "GFLD"
const VERSION = 1;

/**
 * @typedef {Object} BakedLevel
 * @property {number} ratio
 * @property {number} maxError
 * @property {number} error - The decimation error reached (relative to the part's size).
 * @property {Uint16Array|Uint32Array} indices - Into the part's own vertices.
 */

/**
 * @typedef {Object} BakedPart
 * @property {string} hash - `MeshLodBake.Hash` of the part's positions and indices.
 * @property {number} vertexCount
 * @property {BakedLevel[]} levels
 */

/** @param {ArrayLike<number>} values */
function AsFloat32(values) {
    return values instanceof Float32Array ? values : Float32Array.from(values);
}

/** Model parts the bake reads (decoded on first use). @type {WeakMap<object, Array<BakedPart|null>>} */
const Decoded = new WeakMap();

/** Levels of detail baked into a file, and the reading and writing of that file. */
export class MeshLodBake {
    /** The format version written. */
    static get VERSION() { return VERSION; }

    /**
     * A 64-bit hash (16 hex digits) of a mesh's geometry: its positions (as 32-bit floats) and
     * its indices (null: unindexed). Two meshes with the same values have the same hash.
     * @param {ArrayLike<number>} positions
     * @param {ArrayLike<number>|null} indices
     * @returns {string}
     */
    static Hash(positions, indices) {
        const floats = AsFloat32(positions);
        const bits = new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
        // FNV-1a and a multiply-xorshift hash, 32 bits each, over the same words.
        let a = 0x811c9dc5 ^ floats.length, b = 0x9e3779b9 ^ (indices ? indices.length : 0xffffffff);
        const step = (/** @type {number} */ word) => {
            a = Math.imul(a ^ word, 0x01000193);
            b = Math.imul(b ^ word, 0x85ebca6b); b ^= b >>> 13; b = Math.imul(b, 0xc2b2ae35);
        };
        for (let i = 0; i < bits.length; i++) step(bits[i]);
        if (indices) for (let i = 0; i < indices.length; i++) step(indices[i] >>> 0);
        b ^= b >>> 16;
        return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
    }

    /**
     * Writes a `.lods.bin`.
     * @param {Array<BakedPart|null>} parts - One per model part, in order (null: none baked).
     * @returns {ArrayBuffer}
     */
    static Encode(parts) {
        let size = 12;
        for (const part of parts) {
            size += 16;
            for (const level of part?.levels ?? []) size += 32 + ((level.indices.length * (level.indices instanceof Uint16Array ? 2 : 4) + 3) & ~3);
        }
        const buffer = new ArrayBuffer(size), view = new DataView(buffer), bytes = new Uint8Array(buffer);
        let offset = 0;
        const u32 = (/** @type {number} */ value) => { view.setUint32(offset, value, true); offset += 4; };
        const f64 = (/** @type {number} */ value) => { view.setFloat64(offset, value, true); offset += 8; };
        u32(MAGIC); u32(VERSION); u32(parts.length);
        for (const part of parts) {
            const hash = part?.hash ?? "0000000000000000";
            u32(parseInt(hash.slice(0, 8), 16) >>> 0); u32(parseInt(hash.slice(8, 16), 16) >>> 0);
            u32(part?.vertexCount ?? 0); u32(part?.levels.length ?? 0);
            for (const level of part?.levels ?? []) {
                const small = level.indices instanceof Uint16Array;
                f64(level.ratio); f64(level.maxError ?? Infinity); f64(level.error ?? 0);
                u32(level.indices.length); u32(small ? 2 : 4);
                for (let i = 0; i < level.indices.length; i++) {
                    if (small) view.setUint16(offset + i * 2, level.indices[i], true);
                    else view.setUint32(offset + i * 4, level.indices[i], true);
                }
                offset += (level.indices.length * (small ? 2 : 4) + 3) & ~3;
            }
        }
        if (offset !== bytes.length) throw new Error("MeshLodBake: size mismatch while encoding.");
        return buffer;
    }

    /**
     * Reads a `.lods.bin`. Throws on a file that is not one (or of a later version).
     * @param {ArrayBuffer} buffer
     * @returns {Array<BakedPart|null>}
     */
    static Decode(buffer) {
        const view = new DataView(buffer);
        let offset = 0;
        const need = (/** @type {number} */ bytes) => { if (offset + bytes > buffer.byteLength) throw new RangeError("MeshLodBake: the file is truncated."); };
        const u32 = () => { need(4); const value = view.getUint32(offset, true); offset += 4; return value; };
        const f64 = () => { need(8); const value = view.getFloat64(offset, true); offset += 8; return value; };
        if (buffer.byteLength < 12 || u32() !== MAGIC) throw new TypeError("MeshLodBake: not a .lods.bin file.");
        const version = u32();
        if (version !== VERSION) throw new RangeError(`MeshLodBake: unsupported version ${version}.`);
        const count = u32();
        /** @type {Array<BakedPart|null>} */
        const parts = [];
        for (let p = 0; p < count; p++) {
            const hash = u32().toString(16).padStart(8, "0") + u32().toString(16).padStart(8, "0");
            const vertexCount = u32(), levelCount = u32();
            /** @type {BakedLevel[]} */
            const levels = [];
            for (let l = 0; l < levelCount; l++) {
                const ratio = f64(), maxError = f64(), error = f64(), length = u32(), size = u32();
                if (size !== 2 && size !== 4) throw new RangeError("MeshLodBake: bad index size.");
                need(length * size);
                const indices = size === 2 ? new Uint16Array(length) : new Uint32Array(length);
                for (let i = 0; i < length; i++) {
                    const index = size === 2 ? view.getUint16(offset + i * 2, true) : view.getUint32(offset + i * 4, true);
                    if (index >= vertexCount) throw new RangeError("MeshLodBake: an index is out of range.");
                    indices[i] = index;
                }
                offset += (length * size + 3) & ~3;
                levels.push({ ratio, maxError, error, indices });
            }
            parts.push(levelCount ? { hash, vertexCount, levels } : null);
        }
        return parts;
    }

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
    static async Bake(parts, levels, { async = true } = {}) {
        const unique = [...new Map(levels.map(level => [`${level.ratio}|${level.maxError ?? Infinity}`, { ratio: Number(level.ratio), maxError: level.maxError ?? Infinity }])).values()];
        const baked = await Promise.all(parts.map(async part => {
            if (!unique.length || part.skin || part.morphTargets?.length) return null;
            const wanted = unique.map(level => ({ targetRatio: level.ratio, maxError: level.maxError }));
            const results = async ? await SimplifyMeshLevelsAsync(part.positions, part.indices, wanted) : SimplifyMeshLevels(part.positions, part.indices, wanted);
            const vertexCount = part.positions.length / 3 | 0;
            return {
                hash: this.Hash(part.positions, part.indices),
                vertexCount,
                levels: unique.map((level, index) => ({
                    ratio: level.ratio, maxError: level.maxError, error: results[index].error,
                    indices: vertexCount <= 65536 ? Uint16Array.from(results[index].indices) : results[index].indices,
                })),
            };
        }));
        return this.Encode(baked);
    }

    /**
     * Fetches and decodes a `.lods.bin`; null (with a warning) when it is missing or unreadable.
     * @param {string} url
     * @returns {Promise<Array<BakedPart|null>|null>}
     */
    static async Load(url) {
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return this.Decode(await response.arrayBuffer());
        } catch (error) {
            console.warn(`MeshLodBake: ${url} not used (${/** @type {Error} */ (error)?.message ?? error}); levels of detail are decimated at load.`);
            return null;
        }
    }

    /**
     * Attaches decoded levels to a loaded model (its parts array), for `PartLevels`.
     * @param {object} model - The parts array `AssetManager.GetModel` returns.
     * @param {Array<BakedPart|null>} parts
     */
    static Attach(model, parts) {
        Decoded.set(model, parts);
    }

    /**
     * The baked levels of part `index` of a model, when the file has them and the part's geometry
     * is the one baked (same hash); else null.
     * @param {object} model - The parts array `AssetManager.GetModel` returns.
     * @param {number} index
     * @param {{ positions: ArrayLike<number>, indices: ArrayLike<number>|null }} geometry
     * @returns {BakedLevel[]|null}
     */
    static PartLevels(model, index, geometry) {
        const baked = Decoded.get(model)?.[index];
        if (!baked) return null;
        if (baked.vertexCount !== geometry.positions.length / 3 || baked.hash !== this.Hash(geometry.positions, geometry.indices)) {
            console.warn(`MeshLodBake: part ${index}'s geometry changed since its levels were baked; decimating it at load.`);
            return null;
        }
        return baked.levels;
    }
}
