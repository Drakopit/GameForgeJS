/**
 * A convex polytope in world space with its face planes, side planes and edges.
 * @param {number[][]} verts - World vertices.
 * @param {Array<{ normal: number[], loop: number[] }>} faces - Outward unit normals and vertex loops.
 * @param {number[][]} edges - Vertex index pairs.
 * @returns {Object}
 */
export function MakePoly(verts: number[][], faces: Array<{
    normal: number[];
    loop: number[];
}>, edges: number[][]): any;
/**
 * A box as a world polytope.
 * @param {number[]} center @param {number[]|null} rotation - Row-major 3x3, null = axis-aligned.
 * @param {number[]} half - Half extents.
 */
export function BoxPoly(center: number[], rotation: number[] | null, half: number[]): any;
/** A triangle as a polytope with a front (`n`) and a back face. @param {number[][]} corners @param {number[]} n */
export function TrianglePoly(corners: number[][], n: number[]): any;
/**
 * The world shape view of a body's collider, or null when it has none it can collide with.
 * @param {Object} body - A `PhysicsWorld3D` body record.
 * @param {number[]|null} rotation - The body's rotation when it rotates.
 * @returns {Object|null}
 */
export function ShapeOf(body: any, rotation: number[] | null): any | null;
/**
 * World bounds of a shape view (null for a heightfield: it is tested by its x/z extent).
 * @param {Object} shape
 * @returns {{ min: number[], max: number[] }|null}
 */
export function BoundsOf(shape: any): {
    min: number[];
    max: number[];
} | null;
/**
 * Contacts of shape `a` (a rotating body's) with shape `b`; normals point from b to a.
 * @param {Object} a - `round` or `poly`.
 * @param {Object} b - Any shape view.
 * @param {number} [margin=CONTACT_MARGIN]
 * @returns {Array<{ point: number[], normal: number[], depth: number }>}
 */
export function Collide(a: any, b: any, margin?: number): Array<{
    point: number[];
    normal: number[];
    depth: number;
}>;
/** @param {number[]} p @param {number[]} a @param {number[]} b */
export function ClosestOnSegment(p: number[], a: number[], b: number[]): number[];
/**
 * Closest point of a polytope's surface to p: `distance` signed (negative inside), `normal`
 * outward (from the polytope towards p).
 * @param {Object} poly @param {number[]} p
 * @returns {{ point: number[], normal: number[], distance: number }}
 */
export function ClosestOnPoly(poly: any, p: number[]): {
    point: number[];
    normal: number[];
    distance: number;
};
/**
 * A terrain's transform and inverse, computed once, with the same `HeightAt` / `NormalAt` /
 * `Contains` arithmetic as `Terrain3D` (which recomputes them per call): bit-identical results.
 * @param {Object} terrain - A `Terrain3D`.
 */
export function TerrainFrame(terrain: any): {
    terrain: any;
    matrix: any;
    inverse: Float32Array<ArrayBuffer>;
    local: (x: any, z: any) => number[];
    contains(x: any, z: any): boolean;
    heightAt(x: any, z: any): any;
    normalAt(x: any, z: any): number[];
};
/**
 * The terrain's closest surface point to c (PhysicsWorld3D's heightfield contacts): the foot of
 * the perpendicular, iterated on `HeightAt` / `NormalAt`. `frame` (a `TerrainFrame`) saves the
 * terrain's matrix work.
 */
export function SurfaceContact(terrain: any, c: any, reach: any, frame?: any): {
    point: any[];
    normal: number[];
    distance: number;
};
/** World horizontal distance (a lower bound) from x/z of `c` to the terrain's extent; 0 inside. */
export function EdgeGap(terrain: any, c: any, frame?: any): number;
/**
 * The deepest contact and the three that span the largest area with it.
 * @param {Array<{ point: number[], normal: number[], depth: number }>} contacts
 */
export function Reduce(contacts: Array<{
    point: number[];
    normal: number[];
    depth: number;
}>): {
    point: number[];
    normal: number[];
    depth: number;
}[];
/**
 * Contact generation (narrow phase) of physics v2 (SC2-05), internal to `PhysicsWorld3D`.
 *
 * A body's collider becomes a world-space shape view (`ShapeOf`): `round` (a sphere or a capsule:
 * a core segment and a radius), `poly` (a convex polytope: a box, a triangle, a convex hull),
 * `heightfield` or `mesh`. `Collide(a, b)` lists the contacts of a rotating body's shape `a` with
 * another shape `b`: `{ point, normal, depth }`, the normal pointing from `b` to `a` and `depth`
 * > 0 for penetration (down to `-margin`: speculative contacts that keep resting manifolds alive).
 *
 * - round x round: closest points of the core segments, plus each end against the other segment
 *   (two contacts for parallel capsules);
 * - round x poly / heightfield / mesh: the closest surface point to each core point (a sphere's
 *   centre; a capsule's ends and points at most a radius apart);
 * - poly x poly (box-box, box-triangle, hull-hull): separating axes (face normals and edge
 *   cross products, preferring faces), then the incident face clipped against the reference
 *   face's sides (Sutherland-Hodgman), or the closest points of the two edges;
 * - poly x heightfield: each vertex against the terrain's bilinear surface (its plane at the
 *   vertex's x/z), plus every terrain sample inside the polytope (a peak under a box's face);
 * - poly x mesh: poly x triangle for the triangles in its bounds, front side only.
 *
 * Manifolds of more than four points are reduced to the deepest and the three that span the
 * largest area.
 */
/** Default speculative distance (m): contacts this far apart are kept. */
export const CONTACT_MARGIN: 0.02;
