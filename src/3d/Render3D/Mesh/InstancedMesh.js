import { Mesh } from "./Mesh.js";
import { Transform3D } from "../Core/Transform3D.js";

/**
 * Many copies of one geometry and material drawn with a single instanced draw call. Each instance
 * has a 4x4 matrix (relative to the mesh's own transform) and an RGBA tint that multiplies the
 * material colour. Only the first `count` instances are drawn; edit them in place and call
 * `MarkUpdated()` (the setters do it) so the renderer re-uploads them.
 *
 * Use it for repeated static props, terrain tiles and grid overlays. Skinned meshes are not
 * instanced.
 *
 * Opt-in per-instance visibility (SC1-12, see `InstanceCulling.js`): `cullInstances` tests every
 * instance's bounding sphere against each pass's frustum (shadow, reflection, colour) and draws
 * only the survivors; `lod` (an `InstanceLod` shared by the meshes of each level of the same
 * instances) with `lodLevel` draws only the instances at that level for the main camera. Either
 * packs the drawn instances anew each pass; without them every instance is drawn, as before.
 *
 * @example
 * const tiles = new InstancedMesh({ geometry: PrimitiveMesh.Cube(1), material, capacity: 600 });
 * tiles.Add(new Transform3D({ position: [x, y, z], scale: [1, h, 1] }).GetMatrix());
 * scene.Add(tiles);
 */
export class InstancedMesh extends Mesh {
    /**
     * @param {Object} [options] - Mesh options plus `capacity` (initial instance storage, grows as
     *   needed), `cullInstances` (false), `lod` (null) and `lodLevel` (0).
     */
    constructor({ capacity = 16, cullInstances = false, lod = null, lodLevel = 0, ...options } = {}) {
        super(options);
        if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError("InstancedMesh capacity must be a positive integer.");
        this.isInstancedMesh = true;
        this.capacity = capacity;
        this.count = 0;
        this.matrices = new Float32Array(capacity * 16);
        this.colors = new Float32Array(capacity * 4).fill(1);
        this.version = 0;
        this.boundsCache = null;
        /** Cull instances one by one against each pass's frustum (opt-in). */
        this.cullInstances = Boolean(cullInstances);
        /** @type {import("./InstanceCulling.js").InstanceLod|null} Shared level selection (null: no LOD). */
        this.lod = lod;
        /** @type {number} The `lod` level this mesh draws. */
        this.lodLevel = lodLevel;
    }

    /**
     * Appends an instance and returns its index.
     * @param {ArrayLike<number>} matrix - Column-major 4x4 matrix.
     * @param {number[]} [color=[1,1,1,1]] - RGBA tint.
     * @returns {number}
     */
    Add(matrix, color = [1, 1, 1, 1]) {
        if (this.count === this.capacity) this.Reserve(this.capacity * 2);
        const index = this.count++;
        this.SetMatrixAt(index, matrix);
        this.SetColorAt(index, color);
        return index;
    }

    /** Grows the instance storage to at least `capacity` (existing instances are kept). */
    Reserve(capacity) {
        if (capacity <= this.capacity) return this;
        const matrices = new Float32Array(capacity * 16);
        const colors = new Float32Array(capacity * 4).fill(1);
        matrices.set(this.matrices);
        colors.set(this.colors);
        Object.assign(this, { matrices, colors, capacity });
        return this.MarkUpdated();
    }

    SetMatrixAt(index, matrix) {
        this.#check(index);
        this.matrices.set(matrix, index * 16);
        return this.MarkUpdated();
    }

    GetMatrixAt(index, out = new Float32Array(16)) {
        this.#check(index);
        out.set(this.matrices.subarray(index * 16, index * 16 + 16));
        return out;
    }

    SetColorAt(index, color) {
        this.#check(index);
        this.colors.set([color[0], color[1], color[2], color[3] ?? 1], index * 4);
        return this.MarkUpdated();
    }

    /** Places an instance from position / Euler rotation (radians) / scale. */
    SetTransformAt(index, { position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = {}) {
        return this.SetMatrixAt(index, new Transform3D({ position, rotation, scale }).GetMatrix());
    }

    /** Draws no instances (storage is kept). */
    Clear() {
        this.count = 0;
        return this.MarkUpdated();
    }

    /** Tells the renderer that matrices, colours or `count` changed. */
    MarkUpdated() {
        this.version++;
        this.boundsCache = null;
        return this;
    }

    /**
     * Mesh-local AABB of the drawn instances, from the geometry's own bounds
     * (`{ x, y, z, ex, ey, ez }`: centre and half extents), or null without instances.
     */
    GetLocalBounds(geometryBounds) {
        if (!this.count) return null;
        if (this.boundsCache?.geometry === geometryBounds) return this.boundsCache.bounds;
        const { x, y, z, ex, ey, ez } = geometryBounds;
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        const m = this.matrices;
        for (let index = 0; index < this.count; index++) {
            const o = index * 16;
            const cx = m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12];
            const cy = m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13];
            const cz = m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14];
            const hx = Math.abs(m[o]) * ex + Math.abs(m[o + 4]) * ey + Math.abs(m[o + 8]) * ez;
            const hy = Math.abs(m[o + 1]) * ex + Math.abs(m[o + 5]) * ey + Math.abs(m[o + 9]) * ez;
            const hz = Math.abs(m[o + 2]) * ex + Math.abs(m[o + 6]) * ey + Math.abs(m[o + 10]) * ez;
            minX = Math.min(minX, cx - hx); maxX = Math.max(maxX, cx + hx);
            minY = Math.min(minY, cy - hy); maxY = Math.max(maxY, cy + hy);
            minZ = Math.min(minZ, cz - hz); maxZ = Math.max(maxZ, cz + hz);
        }
        const bounds = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2,
            ex: (maxX - minX) / 2, ey: (maxY - minY) / 2, ez: (maxZ - minZ) / 2 };
        this.boundsCache = { geometry: geometryBounds, bounds };
        return bounds;
    }

    #check(index) {
        if (!Number.isInteger(index) || index < 0 || index >= this.capacity) throw new RangeError(`InstancedMesh index ${index} is out of range.`);
    }
}
