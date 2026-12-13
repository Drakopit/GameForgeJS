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
    constructor({ capacity, cullInstances, lod, lodLevel, ...options }?: any);
    isInstancedMesh: boolean;
    capacity: any;
    count: number;
    matrices: Float32Array<ArrayBuffer>;
    colors: Float32Array<ArrayBuffer>;
    version: number;
    boundsCache: {
        geometry: any;
        bounds: {
            x: number;
            y: number;
            z: number;
            ex: number;
            ey: number;
            ez: number;
        };
    };
    /** Cull instances one by one against each pass's frustum (opt-in). */
    cullInstances: boolean;
    /** @type {import("./InstanceCulling.js").InstanceLod|null} Shared level selection (null: no LOD). */
    lod: import("./InstanceCulling.js").InstanceLod | null;
    /** @type {number} The `lod` level this mesh draws. */
    lodLevel: number;
    /**
     * Appends an instance and returns its index.
     * @param {ArrayLike<number>} matrix - Column-major 4x4 matrix.
     * @param {number[]} [color=[1,1,1,1]] - RGBA tint.
     * @returns {number}
     */
    Add(matrix: ArrayLike<number>, color?: number[]): number;
    /** Grows the instance storage to at least `capacity` (existing instances are kept). */
    Reserve(capacity: any): this;
    SetMatrixAt(index: any, matrix: any): this;
    GetMatrixAt(index: any, out?: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer>;
    SetColorAt(index: any, color: any): this;
    /** Places an instance from position / Euler rotation (radians) / scale. */
    SetTransformAt(index: any, { position, rotation, scale }?: {
        position?: number[];
        rotation?: number[];
        scale?: number[];
    }): this;
    /** Draws no instances (storage is kept). */
    Clear(): this;
    /** Tells the renderer that matrices, colours or `count` changed. */
    MarkUpdated(): this;
    /**
     * Mesh-local AABB of the drawn instances, from the geometry's own bounds
     * (`{ x, y, z, ex, ey, ez }`: centre and half extents), or null without instances.
     */
    GetLocalBounds(geometryBounds: any): {
        x: number;
        y: number;
        z: number;
        ex: number;
        ey: number;
        ez: number;
    };
    #private;
}
import { Mesh } from "./Mesh.js";
