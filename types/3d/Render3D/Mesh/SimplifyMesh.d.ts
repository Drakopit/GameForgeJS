/**
 * @typedef {Object} SimplifyOptions
 * @property {number} [targetRatio=0.5] - Fraction of the input's triangles to keep (0..1).
 * @property {number} [targetCount] - Triangles to keep (overrides `targetRatio`).
 * @property {number} [maxError=Infinity] - Largest error allowed, relative to the mesh's extent
 *   (0.01: 1% of its size); simplification stops before a collapse would exceed it.
 * @property {boolean} [lockBorder=false] - Keep the vertices of open borders where they are.
 */
/**
 * @typedef {Object} SimplifyResult
 * @property {Uint32Array} indices - Triangles of the simplified mesh (into the input's vertices).
 * @property {number} triangleCount
 * @property {number} error - Largest collapse error reached, relative to the mesh's extent.
 */
/**
 * Simplifies an indexed triangle mesh to about `targetRatio` of its triangles.
 *
 * @example
 * const { indices, error } = SimplifyMesh(geometry.positions, geometry.indices, { targetRatio: 0.25, maxError: 0.02 });
 * @param {ArrayLike<number>} positions - XYZ per vertex.
 * @param {ArrayLike<number>|null} indices - Triangle indices (null: unindexed triangles, welded by
 *   position: without shared vertices there are no seams to keep, the result indexes the first
 *   vertex at each position).
 * @param {SimplifyOptions} [options]
 * @returns {SimplifyResult}
 */
export function SimplifyMesh(positions: ArrayLike<number>, indices: ArrayLike<number> | null, options?: SimplifyOptions): SimplifyResult;
/**
 * Several levels of one mesh in a single pass: the collapses run once, from the full mesh, and
 * each level is a snapshot taken when the triangle count reaches its target (levels sorted by
 * descending target; each still stops at its own `maxError`, the coarser levels then stay there).
 *
 * @param {ArrayLike<number>} positions - XYZ per vertex.
 * @param {ArrayLike<number>|null} indices - Triangle indices (null: unindexed triangles).
 * @param {Array<{ targetRatio?: number, targetCount?: number, maxError?: number }>} levels
 * @param {{ lockBorder?: boolean }} [options]
 * @returns {SimplifyResult[]} One result per level, in the order given.
 */
export function SimplifyMeshLevels(positions: ArrayLike<number>, indices: ArrayLike<number> | null, levels: Array<{
    targetRatio?: number;
    targetCount?: number;
    maxError?: number;
}>, { lockBorder }?: {
    lockBorder?: boolean;
}): SimplifyResult[];
export type SimplifyOptions = {
    /**
     * - Fraction of the input's triangles to keep (0..1).
     */
    targetRatio?: number;
    /**
     * - Triangles to keep (overrides `targetRatio`).
     */
    targetCount?: number;
    /**
     * - Largest error allowed, relative to the mesh's extent
     * (0.01: 1% of its size); simplification stops before a collapse would exceed it.
     */
    maxError?: number;
    /**
     * - Keep the vertices of open borders where they are.
     */
    lockBorder?: boolean;
};
export type SimplifyResult = {
    /**
     * - Triangles of the simplified mesh (into the input's vertices).
     */
    indices: Uint32Array;
    triangleCount: number;
    /**
     * - Largest collapse error reached, relative to the mesh's extent.
     */
    error: number;
};
