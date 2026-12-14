/**
 * Convex-hull collision shape (the canonical `Collider { shape: "convex" }`): the smallest convex
 * polyhedron around a set of points, for a car body, a rock or a crate that is not a box. It
 * collides like a box (separating axes and face clipping against boxes, other hulls, mesh
 * triangles and the heightfield's surface; closest points for spheres and capsules), and a rotating
 * body gets its inertia tensor and centre of mass from the hull's volume (uniform density).
 *
 * Points are in the body's local space (the collider's `offset` is added). On a rotating body the
 * hull turns with the body; on a static or translating one it is placed by the transform's position
 * and Euler rotation (unlike the axis-aligned `BoxCollider3D`). Scale is not applied: bake it into
 * the points (`FromMeshes` does). Coplanar triangles of the hull are merged into polygon faces.
 *
 * @example
 * const hull = new ConvexCollider3D({ points: [[-1, 0, -2], [1, 0, -2], [0, 1, 2], [0, -0.5, 2]] });
 * world.AddBody({ object: { transform }, rigidbody: new Rigidbody3D({ rotates: true }), collider: hull });
 */
export class ConvexCollider3D extends Collider3D {
    /**
     * A convex hull around Render3D meshes' vertices, in the frame of `root` (position and rotation;
     * the scale stays in the points): what `Collider.Create({ shape: "convex" })` uses.
     * @param {Array<{ geometry: { positions: ArrayLike<number> }, transform: { GetMatrix: () => ArrayLike<number> } }>} meshes
     * @param {{ position: number[], rotation: { x: number, y: number, z: number } }|null} root - The body's transform.
     * @param {Object} [options] - The other `ConvexCollider3D` options.
     * @returns {ConvexCollider3D}
     */
    static FromMeshes(meshes: Array<{
        geometry: {
            positions: ArrayLike<number>;
        };
        transform: {
            GetMatrix: () => ArrayLike<number>;
        };
    }>, root: {
        position: number[];
        rotation: {
            x: number;
            y: number;
            z: number;
        };
    } | null, options?: any): ConvexCollider3D;
    /**
     * The convex hull of points (incremental, deterministic): unique vertices, polygon faces
     * (coplanar triangles merged; loops counter-clockwise seen from outside) and edges.
     * @param {Array<number[]>|ArrayLike<number>} points
     * @returns {{ vertices: number[][], faces: Array<{ normal: number[], loop: number[] }>, edges: number[][] }}
     */
    static Hull(points: Array<number[]> | ArrayLike<number>): {
        vertices: number[][];
        faces: Array<{
            normal: number[];
            loop: number[];
        }>;
        edges: number[][];
    };
    /**
     * @param {Object} options - Collider settings.
     * @param {Array<number[]>|ArrayLike<number>} options.points - Local points: `[x, y, z]` triples or a flat XYZ array (at least 4, not coplanar).
     * @param {number[]} [options.offset] - Local offset added to every point.
     * @param {boolean} [options.isTrigger=false] - Trigger-only marker for games.
     * @param {number} [options.friction=0.6] - Coulomb friction coefficient.
     * @param {number} [options.restitution=0] - Share of the impact speed returned on contact (rotating bodies).
     * @param {number} [options.layer=0] - Collision layer, 0..31.
     * @param {number} [options.mask=0xFFFFFFFF] - Layers it collides with (bit n = layer n).
     */
    constructor({ points, offset, isTrigger, friction, restitution, layer, mask }?: {
        points: Array<number[]> | ArrayLike<number>;
        offset?: number[];
        isTrigger?: boolean;
        friction?: number;
        restitution?: number;
        layer?: number;
        mask?: number;
    });
    /** Hull vertices (local, offset not included). */
    vertices: number[][];
    /** Hull faces: outward unit normal and the loop of vertex indices. */
    faces: {
        normal: number[];
        loop: number[];
    }[];
    /** Hull edges (vertex index pairs). */
    edges: number[][];
    /** Volume (m^3). */
    volume: number;
    /** Centre of the hull's volume (local, offset not included). */
    centroid: number[];
    /** @type {number[]} Inertia per unit mass about the centroid (row-major 3x3). */
    unitInertia: number[];
    /** Radius of the largest sphere around the centroid inside the hull. @returns {number} */
    InnerRadius(): number;
    /**
     * The hull in world space as a polytope (`ContactGeneration3D`).
     * @param {{ position: number[], rotation: { x: number, y: number, z: number } }} transform
     * @param {number[]|null} rotation - A rotating body's rotation; null: the transform's Euler rotation.
     * @returns {Object}
     */
    WorldPoly(transform: {
        position: number[];
        rotation: {
            x: number;
            y: number;
            z: number;
        };
    }, rotation: number[] | null): any;
}
import { Collider3D } from "./Collider3D.js";
