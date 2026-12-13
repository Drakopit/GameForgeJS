/**
 * The six inward planes (a, b, c, d; normalised: a point's signed distance is a x + b y + c z + d)
 * of a clip matrix (projection x view, column-major, OpenGL clip space).
 * @param {ArrayLike<number>} clip
 * @param {Float64Array} [out]
 */
export function FrustumPlanes(clip: ArrayLike<number>, out?: Float64Array): Float64Array<ArrayBufferLike>;
/**
 * The tight bounding sphere of a geometry's positions: centre of their box, radius to the
 * farthest vertex (`{ x, y, z, r }`, cached per geometry version).
 * @param {{ positions: ArrayLike<number>, version?: number }} geometry
 */
export function GeometrySphere(geometry: {
    positions: ArrayLike<number>;
    version?: number;
}): any;
/** Largest column length of the upper 3x3 of a column-major matrix (the scale a radius takes). */
export function MaxScale(m: any, o?: number): number;
/**
 * Per-instance spheres (x, y, z, r in the mesh's space) of `count` instance matrices around a
 * local sphere, their Z-order permutation (`order`) and the spheres of its chunks of
 * `INSTANCE_CHUNK`.
 * @param {ArrayLike<number>} matrices
 * @param {number} count
 * @param {{ x: number, y: number, z: number, r: number }} sphere
 * @param {Float32Array} [spheres]
 * @param {Float32Array} [chunks]
 */
export function InstanceSpheres(matrices: ArrayLike<number>, count: number, sphere: {
    x: number;
    y: number;
    z: number;
    r: number;
}, spheres?: Float32Array, chunks?: Float32Array): {
    spheres: Float32Array<ArrayBufferLike>;
    order: Uint32Array<ArrayBuffer>;
    chunks: Float32Array<ArrayBufferLike>;
};
/**
 * Instance indices sorted along a Z-order (Morton) curve of their sphere centres' x and z (ties
 * by index): neighbours on the curve are neighbours on the ground.
 * @param {Float32Array} spheres
 * @param {number} count
 */
export function ZOrder(spheres: Float32Array, count: number): Uint32Array<ArrayBuffer>;
/**
 * Bounding spheres of each run of `INSTANCE_CHUNK` instances of `order` (box centre, farthest reach).
 * @param {Float32Array} spheres
 * @param {ArrayLike<number>} order
 * @param {number} count
 * @param {Float32Array} [chunks]
 * @returns {Float32Array}
 */
export function ChunkSpheres(spheres: Float32Array, order: ArrayLike<number>, count: number, chunks?: Float32Array): Float32Array;
/**
 * World planes taken to a mesh's space (`model` column-major): a local point's value is its
 * world signed distance. Returns the scale a local radius takes (the model's largest).
 * @param {Float64Array} planes - World planes (`FrustumPlanes`).
 * @param {ArrayLike<number>} model
 * @param {Float64Array} out
 */
export function LocalPlanes(planes: Float64Array, model: ArrayLike<number>, out: Float64Array): number;
/** Instances per culling chunk (neighbours along a Z-order curve of their centres). */
export const INSTANCE_CHUNK: 64;
/**
 * Levels of detail by projected size, shared by the meshes that draw the same instances (same
 * count and order: the parts of a scatter variant at every level). `screenSizes[k]` is the size
 * below which an instance moves from level k to level k + 1 (descending): the size is the
 * diameter of the instance's sphere over the viewport height, `2 r / (2 d tan(fov / 2))` at
 * distance d from the camera. An instance only leaves its level once the size is past the
 * threshold by `hysteresis` (a fraction: 0.1 moves coarser below 0.9 x and finer above 1.1 x), so
 * a camera that hovers on a threshold does not flip it frame to frame; the first selection of an
 * instance uses the plain thresholds.
 *
 * @example
 * const lod = new InstanceLod({ screenSizes: [0.3, 0.08], hysteresis: 0.1 });
 * high.lod = lod; high.lodLevel = 0; low.lod = lod; low.lodLevel = 1; // levels >= 2: not drawn
 */
export class InstanceLod {
    /**
     * @param {Object} [options]
     * @param {number[]} [options.screenSizes=[]] - Thresholds, descending (level count = length + 1).
     * @param {number} [options.hysteresis=0.1]
     * @param {Float32Array|null} [options.spheres] - Instance spheres (x, y, z, r in the meshes' space).
     */
    constructor({ screenSizes, hysteresis, spheres }?: {
        screenSizes?: number[];
        hysteresis?: number;
        spheres?: Float32Array | null;
    });
    screenSizes: Float64Array<ArrayBuffer>;
    hysteresis: number;
    /** @type {Float32Array} */
    spheres: Float32Array;
    /** Level of each instance (255: not selected yet). */
    levels: Uint8Array<ArrayBuffer>;
    /** Instances per level after the last `Select` (`levels` + 1 entries). */
    counts: Uint32Array<ArrayBuffer>;
    /** Instances whose level changed in the last `Select` (first selections not counted). */
    changes: number;
    /** Bumped by every `Select`. */
    serial: number;
    /** The renderer frame that last selected (a group is selected once per frame). */
    frame: number;
    bounds: Float64Array<ArrayBuffer>;
    /** Replaces the instance spheres; levels are selected afresh. @param {Float32Array} spheres */
    SetSpheres(spheres: Float32Array): this;
    /**
     * Picks the level of every instance for a camera.
     * @param {ArrayLike<number>} model - The meshes' world matrix.
     * @param {ArrayLike<number>} cameraPosition - World position.
     * @param {ArrayLike<number>} projection - The camera's projection (element 5: 1 / tan(fov / 2);
     *   element 11 = 0: orthographic, the size does not fall with distance).
     */
    Select(model: ArrayLike<number>, cameraPosition: ArrayLike<number>, projection: ArrayLike<number>): this;
}
/**
 * Per-mesh culling state: the instance spheres (rebuilt when the mesh, its geometry or its
 * count change) and the scratch planes.
 */
export class InstanceCuller {
    meshes: WeakMap<object, any>;
    localPlanes: Float64Array<ArrayBuffer>;
    /** Survivor flags of the last `Compact`, by instance index. */
    flags: Uint8Array<ArrayBuffer>;
    /** Instances tested one by one and chunks tested in the last `Compact` (for profiling). */
    tested: number;
    /** The cached spheres of a mesh. @param {any} mesh */
    Spheres(mesh: any): any;
    /**
     * Packs the instances of `mesh` that one pass draws into `out` (matrices, then tints from
     * `out.colors`), in the mesh's own order: those inside `planes` (null: all) and, with
     * `mesh.lod`, of `mesh.lodLevel`.
     * @param {any} mesh - An InstancedMesh.
     * @param {ArrayLike<number>} model - Its world matrix.
     * @param {Float64Array|null} planes - World planes (`FrustumPlanes`), null for no frustum test.
     * @param {{ matrices: Float32Array, colors: Float32Array }} out - Grown as needed.
     * @returns {number} Instances packed.
     */
    Compact(mesh: any, model: ArrayLike<number>, planes: Float64Array | null, out: {
        matrices: Float32Array;
        colors: Float32Array;
    }): number;
    #private;
}
