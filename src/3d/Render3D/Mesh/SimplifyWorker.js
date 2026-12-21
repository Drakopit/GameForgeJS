// @ts-check
/*
 * Module worker of `SimplifyMeshLevelsAsync` (SimplifyMeshAsync.js): runs `SimplifyMeshLevels`
 * off the main thread. A message `{ id, positions, indices, levels, options }` is answered with
 * `{ id, results }` (each result's indices transferred) or `{ id, error }`. Imported anywhere
 * else (a page, Node) it does nothing.
 */
import { SimplifyMeshLevels } from "./SimplifyMesh.js";

const scope = /** @type {any} */ (globalThis);
if (typeof scope.WorkerGlobalScope === "function" && scope instanceof scope.WorkerGlobalScope) {
    scope.onmessage = (/** @type {MessageEvent} */ { data }) => {
        const { id, positions, indices, levels, options } = data;
        try {
            const results = SimplifyMeshLevels(positions, indices, levels, options);
            scope.postMessage({ id, results }, results.map(result => result.indices.buffer));
        } catch (error) {
            scope.postMessage({ id, error: String(/** @type {any} */ (error)?.message ?? error) });
        }
    };
}
