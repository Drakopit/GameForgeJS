/**
 * @typedef {Object} PbdClothBuild
 * @property {number} first - First particle of the cloth in the solver.
 * @property {number} count - Its particles.
 * @property {Int32Array} vertexParticle - Particle (absolute index) of each source vertex (welded by position).
 * @property {Int32Array} triangles - Triangles in particle indices (3 per triangle; degenerate ones dropped).
 * @property {Int32Array} triangleSource - The source triangle of each kept triangle.
 * @property {Int32Array} edges - Stretch constraint of each edge: [constraint, triangle, triangle or -1] per edge.
 * @property {Int32Array} bends - Bend constraint of each interior edge: [constraint, edge] per bend.
 * @property {number} firstTriangle - First solver triangle.
 */
/**
 * Builders of PBD systems shared by the 2D and 3D components (PHY-01): a cloth from any triangle
 * mesh (vertices welded by position, so UV seams do not split it), a chain (rope, strand), and
 * long-range attachments over a mesh's edges. All allocation happens here, at build time.
 */
export class PbdBuild {
    /**
     * Adds a cloth: one particle per distinct position, a stretch constraint per edge, a bending
     * constraint across each interior edge (the distance between the two opposite corners), and
     * the triangles (wind lift, normals).
     * @param {PbdSolver} solver
     * @param {ArrayLike<number>} positions - XYZ per vertex (world space).
     * @param {ArrayLike<number>|null} indices - Triangles (null: every 3 vertices).
     * @param {Object} [options]
     * @param {number} [options.density=0.3] - Mass per area (kg/m²).
     * @param {number} [options.stretchCompliance=0] - Compliance of the edges.
     * @param {number} [options.bendCompliance=0.01] - Compliance of the bending constraints (-1: none).
     * @param {number} [options.radius=0.01] - Collision radius of the particles.
     * @param {number} [options.weld=1e-5] - Vertices closer than this share a particle.
     * @param {boolean} [options.tearable=false] - Edges may tear (`PbdSolver.tearFactor`).
     * @param {(vertex: number) => boolean} [options.pinned] - Source vertices that are kinematic.
     * @returns {PbdClothBuild}
     */
    static Cloth(solver: PbdSolver, positions: ArrayLike<number>, indices: ArrayLike<number> | null, { density, stretchCompliance, bendCompliance, radius, weld, tearable, pinned }?: {
        density?: number;
        stretchCompliance?: number;
        bendCompliance?: number;
        radius?: number;
        weld?: number;
        tearable?: boolean;
        pinned?: (vertex: number) => boolean;
    }): PbdClothBuild;
    /**
     * A regular grid of vertices (rows × columns) spanning `origin + u·i/(columns-1) + v·j/(rows-1)`
     * with two triangles per cell (alternating diagonals) and UVs.
     * @param {number} columns @param {number} rows
     * @param {number[]} origin @param {number[]} u @param {number[]} v
     * @returns {{ positions: Float32Array, uvs: Float32Array, indices: Uint32Array }}
     */
    static Grid(columns: number, rows: number, origin: number[], u: number[], v: number[]): {
        positions: Float32Array;
        uvs: Float32Array;
        indices: Uint32Array;
    };
    /**
     * Adds a chain of particles along a polyline (a rope, a strand): stretch constraints between
     * neighbours and bending constraints between every other particle.
     * @param {PbdSolver} solver
     * @param {ArrayLike<number>} points - XYZ per particle.
     * @param {Object} [options]
     * @param {number} [options.mass=0.05] - Mass of each particle (kg).
     * @param {number} [options.radius=0.01]
     * @param {number} [options.stretchCompliance=0]
     * @param {number} [options.bendCompliance=0.001] - (-1: no bending constraints)
     * @param {number} [options.bendSpan=2] - Bending constraints from each particle to the next `2..bendSpan`.
     * @param {boolean} [options.tearable=false]
     * @returns {{ first: number, count: number, stretch: number, bend: number }} First constraint indices.
     */
    static Chain(solver: PbdSolver, points: ArrayLike<number>, { mass, radius, stretchCompliance, bendCompliance, bendSpan, tearable }?: {
        mass?: number;
        radius?: number;
        stretchCompliance?: number;
        bendCompliance?: number;
        bendSpan?: number;
        tearable?: boolean;
    }): {
        first: number;
        count: number;
        stretch: number;
        bend: number;
    };
    /**
     * Long-range attachments: each dynamic particle of a range is tethered to the closest (along
     * the stretch constraints) kinematic particle, at that geodesic length × `slack`.
     * @param {PbdSolver} solver
     * @param {number} first @param {number} count - The particle range.
     * @param {number} [slack=1.02]
     * @returns {number} Tethers added.
     */
    static Tethers(solver: PbdSolver, first: number, count: number, slack?: number): number;
    /**
     * Area-weighted vertex normals of a triangle list over the solver's positions (or `positions`).
     * @param {Float64Array|Float32Array} positions - 3 per particle.
     * @param {Int32Array} triangles - Particle indices (absolute).
     * @param {number} first - Subtracted from the indices (the range's first particle).
     * @param {number} count - Particles in the range.
     * @param {Float32Array|Float64Array} out - 3 per particle of the range.
     * @param {Uint8Array|null} [hidden=null] - 1 = triangle skipped (torn).
     * @returns {Float32Array|Float64Array}
     */
    static Normals(positions: Float64Array | Float32Array, triangles: Int32Array, first: number, count: number, out: Float32Array | Float64Array, hidden?: Uint8Array | null): Float32Array | Float64Array;
}
export type PbdClothBuild = {
    /**
     * - First particle of the cloth in the solver.
     */
    first: number;
    /**
     * - Its particles.
     */
    count: number;
    /**
     * - Particle (absolute index) of each source vertex (welded by position).
     */
    vertexParticle: Int32Array;
    /**
     * - Triangles in particle indices (3 per triangle; degenerate ones dropped).
     */
    triangles: Int32Array;
    /**
     * - The source triangle of each kept triangle.
     */
    triangleSource: Int32Array;
    /**
     * - Stretch constraint of each edge: [constraint, triangle, triangle or -1] per edge.
     */
    edges: Int32Array;
    /**
     * - Bend constraint of each interior edge: [constraint, edge] per bend.
     */
    bends: Int32Array;
    /**
     * - First solver triangle.
     */
    firstTriangle: number;
};
import type { PbdSolver } from "./PbdSolver.js";
