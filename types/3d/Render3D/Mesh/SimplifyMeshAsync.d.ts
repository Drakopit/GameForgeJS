/**
 * `SimplifyMeshLevels` (same arguments, same results) in a worker when the platform has them,
 * else inline in a later task.
 *
 * @example
 * const [half, tenth] = await SimplifyMeshLevelsAsync(geometry.positions, geometry.indices, [{ targetRatio: 0.5 }, { targetRatio: 0.1 }]);
 * @param {ArrayLike<number>} positions
 * @param {ArrayLike<number>|null} indices
 * @param {SimplifyLevel[]} levels
 * @param {{ lockBorder?: boolean }} [options]
 * @returns {Promise<SimplifyResult[]>}
 */
export function SimplifyMeshLevelsAsync(positions: ArrayLike<number>, indices: ArrayLike<number> | null, levels: SimplifyLevel[], options?: {
    lockBorder?: boolean;
}): Promise<SimplifyResult[]>;
/** The worker pool of `SimplifyMeshLevelsAsync`. */
export const SimplifyWorkers: Readonly<{
    /** True where decimation can run in workers (false in Node and after a worker failed to load). */
    readonly available: boolean;
    /** Workers started so far. */
    readonly size: number;
    /** Stops the workers (queued and running jobs finish inline); later jobs start new ones. */
    Terminate(): void;
}>;
export type SimplifyResult = import("./SimplifyMesh.js").SimplifyResult;
export type SimplifyLevel = {
    targetRatio?: number;
    targetCount?: number;
    maxError?: number;
};
export type SimplifyJob = {
    id: number;
    positions: ArrayLike<number>;
    indices: ArrayLike<number> | null;
    levels: SimplifyLevel[];
    options: {
        lockBorder?: boolean;
    };
    resolve: (results: SimplifyResult[]) => void;
    reject: (error: Error) => void;
};
