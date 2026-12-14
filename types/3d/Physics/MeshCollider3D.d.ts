/**
 * Closest point of triangle abc to p (Ericson, Real-Time Collision Detection 5.1.5).
 * @param {number[]} p @param {number[]} a @param {number[]} b @param {number[]} c
 * @returns {number[]}
 */
export function closestOnTriangle(p: number[], a: number[], b: number[], c: number[]): number[];
/**
 * Static triangle-mesh collision shape (the canonical `Collider { shape: "mesh" }`): a road, a
 * ramp, a building shell. Triangles are given in the body's local space and placed by its
 * transform (rotation and scale included); a bounding-volume tree over them answers box queries
 * and rays. Only static bodies use it (a rotating body needs a closed convex shape).
 *
 * Triangles are two-sided for rays and round bodies; for a box (or convex) body only the front side
 * (counter-clockwise winding, normal `(b - a) x (c - a)`) collides, so a body that went under a
 * ground mesh comes back up through it. Moving or editing the transform rebuilds the world
 * triangles at the next query.
 *
 * @example
 * const road = new MeshCollider3D({ positions: geometry.positions, indices: geometry.indices });
 * world.AddBody({ object: { transform }, collider: road });
 */
export class MeshCollider3D extends Collider3D {
    /**
     * Builds a mesh collider from Render3D meshes (their geometry and transforms), in the local
     * space of `root` (the node's transform): what `Collider.Create({ shape: "mesh" })` uses.
     * @param {Array<{ geometry: { positions: ArrayLike<number>, indices?: ArrayLike<number>|null }, transform: { GetMatrix: () => ArrayLike<number> } }>} meshes
     * @param {{ GetMatrix: () => ArrayLike<number> }|null} root - The body's transform (null: world space).
     * @param {Object} [options] - The other `MeshCollider3D` options.
     * @returns {MeshCollider3D}
     */
    static FromMeshes(meshes: Array<{
        geometry: {
            positions: ArrayLike<number>;
            indices?: ArrayLike<number> | null;
        };
        transform: {
            GetMatrix: () => ArrayLike<number>;
        };
    }>, root: {
        GetMatrix: () => ArrayLike<number>;
    } | null, options?: any): MeshCollider3D;
    /**
     * @param {Object} options - Collider settings.
     * @param {ArrayLike<number>} options.positions - XYZ vertex positions (local space).
     * @param {ArrayLike<number>|null} [options.indices=null] - Triangle indices (null: every 3 vertices).
     * @param {boolean} [options.isTrigger=false] - Trigger-only marker for games.
     * @param {number} [options.friction=0.6] - Coulomb friction coefficient.
     * @param {number} [options.restitution=0] - Share of the impact speed returned on contact.
     * @param {number} [options.layer=0] - Collision layer, 0..31.
     * @param {number} [options.mask=0xFFFFFFFF] - Layers it collides with (bit n = layer n).
     */
    constructor({ positions, indices, isTrigger, friction, restitution, layer, mask }?: {
        positions: ArrayLike<number>;
        indices?: ArrayLike<number> | null;
        isTrigger?: boolean;
        friction?: number;
        restitution?: number;
        layer?: number;
        mask?: number;
    });
    /** Local vertex positions. */
    positions: Float64Array<ArrayBuffer>;
    /** Triangle vertex indices (3 per triangle). */
    indices: Uint32Array<ArrayBuffer>;
    /** Number of triangles. */
    triangleCount: number;
    /** @type {Float64Array} World triangle corners, 9 per triangle. */
    world: Float64Array;
    /** @type {Float64Array} World unit normals, 3 per triangle. */
    normals: Float64Array;
    /** @type {Float32Array|Float64Array} The tree's node boxes, 6 per node (min xyz, max xyz). */
    nodeBounds: Float32Array | Float64Array;
    /** @type {Int32Array} Per node: [left child or -1, right child or first triangle, triangle count]. */
    nodes: Int32Array;
    /** @type {Uint32Array} Triangles in tree order. */
    order: Uint32Array;
    /** @type {number[]|null} The transform matrix the world triangles were built for. */
    builtFor: number[] | null;
    /**
     * Makes the world triangles and the tree current for a transform (no work when it is unchanged).
     * Every ray, shape cast and contact query calls it, so the unchanged case allocates nothing:
     * the transform's matrix goes to a scratch array (of the type its `GetMatrix` makes) and is
     * compared with the one the triangles were built for.
     * @param {{ GetMatrix?: (out?: any) => ArrayLike<number>, position?: number[] }|null} transform - The body's transform.
     * @returns {void}
     */
    Update(transform: {
        GetMatrix?: (out?: any) => ArrayLike<number>;
        position?: number[];
    } | null): void;
    /**
     * Triangles whose bounds overlap a world box (call `Update` first).
     * @param {number[]} min - World box minimum.
     * @param {number[]} max - World box maximum.
     * @param {number[]} [out] - Receives triangle indices.
     * @returns {number[]}
     */
    Query(min: number[], max: number[], out?: number[]): number[];
    /**
     * World corners of a triangle.
     * @param {number} t - Triangle index.
     * @returns {number[][]} `[a, b, c]`.
     */
    Triangle(t: number): number[][];
    /**
     * World unit normal of a triangle (its front side).
     * @param {number} t - Triangle index.
     * @returns {number[]}
     */
    Normal(t: number): number[];
    /**
     * The first triangle a world ray (unit direction) meets, either side (call `Update` first).
     * @param {number[]} origin
     * @param {number[]} direction - Unit direction.
     * @param {number} [maxDistance=Infinity]
     * @returns {{ point: number[], normal: number[], distance: number, triangle: number }|null} The
     *   normal faces the ray.
     */
    Raycast(origin: number[], direction: number[], maxDistance?: number): {
        point: number[];
        normal: number[];
        distance: number;
        triangle: number;
    } | null;
    /**
     * The closest point of the mesh to a world point within `reach` (call `Update` first), or a
     * lower bound of the distance when none is that close (`point` null).
     * @param {number[]} p
     * @param {number} reach
     * @returns {{ point: number[]|null, normal: number[]|null, distance: number, triangle: number }}
     */
    Closest(p: number[], reach: number): {
        point: number[] | null;
        normal: number[] | null;
        distance: number;
        triangle: number;
    };
    #private;
}
import { Collider3D } from "./Collider3D.js";
