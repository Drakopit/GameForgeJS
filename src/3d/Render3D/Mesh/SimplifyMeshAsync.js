// @ts-check
/*
 * `SimplifyMeshLevels` off the main thread: a small pool of module workers (SimplifyWorker.js,
 * built from the engine's own module, no dependencies), started on first use. Where workers are
 * not available (Node, a page whose policy refuses them, a host that cannot load the worker
 * module) the same decimation runs inline in a later task, so callers get the same results either
 * way: the levels of one mesh are identical in a worker and inline.
 */
import { SimplifyMeshLevels } from "./SimplifyMesh.js";

/** @typedef {import("./SimplifyMesh.js").SimplifyResult} SimplifyResult */
/** @typedef {{ targetRatio?: number, targetCount?: number, maxError?: number }} SimplifyLevel */

/**
 * @typedef {Object} SimplifyJob
 * @property {number} id
 * @property {ArrayLike<number>} positions
 * @property {ArrayLike<number>|null} indices
 * @property {SimplifyLevel[]} levels
 * @property {{ lockBorder?: boolean }} options
 * @property {(results: SimplifyResult[]) => void} resolve
 * @property {(error: Error) => void} reject
 */

/** Most workers the pool starts (each decimates one mesh at a time). */
const MAX_WORKERS = 4;

const pool = {
    /** @type {Array<{ worker: Worker, job: SimplifyJob|null }>} */
    workers: [],
    /** @type {SimplifyJob[]} */
    queue: [],
    nextId: 1,
    /** Set once a worker failed to start or crashed: every later job runs inline. */
    broken: false,
};

/** True where module workers can be tried (a browser); false in Node and once a worker failed. */
function WorkersUsable() {
    return !pool.broken && typeof Worker === "function" && typeof URL === "function";
}

/** Pool size: the cores left after the main thread, 1..MAX_WORKERS. */
function PoolSize() {
    const cores = Number(globalThis.navigator?.hardwareConcurrency) || 2;
    return Math.max(1, Math.min(MAX_WORKERS, cores - 1));
}

/**
 * Runs a job inline, in a later task (the caller's frame or build is not held up by it).
 * @param {SimplifyJob} job
 */
function RunInline(job) {
    setTimeout(() => {
        try { job.resolve(SimplifyMeshLevels(job.positions, job.indices, job.levels, job.options)); } catch (error) { job.reject(/** @type {Error} */ (error)); }
    }, 0);
}

/** The pool cannot be used: its workers go, their jobs and the queued ones run inline. */
function Break() {
    pool.broken = true;
    const jobs = [...pool.workers.map(slot => slot.job).filter(job => job !== null), ...pool.queue];
    for (const slot of pool.workers) slot.worker.terminate();
    pool.workers = [];
    pool.queue = [];
    for (const job of /** @type {SimplifyJob[]} */ (jobs)) RunInline(job);
}

/** @returns {{ worker: Worker, job: SimplifyJob|null }|null} */
function StartWorker() {
    let worker;
    try {
        worker = new Worker(new URL("./SimplifyWorker.js", import.meta.url), { type: "module", name: "gameforge-simplify" });
    } catch {
        return null;
    }
    const slot = { worker, job: /** @type {SimplifyJob|null} */ (null) };
    worker.onmessage = ({ data }) => {
        const job = slot.job;
        slot.job = null;
        if (job && data?.id === job.id) {
            if (data.error) job.reject(new Error(`SimplifyMesh (worker): ${data.error}`));
            else job.resolve(data.results);
        }
        Pump();
    };
    // A worker module that does not load (no module workers, a CSP, a missing file) or a crash.
    worker.onerror = event => { event.preventDefault?.(); Break(); };
    worker.onmessageerror = () => Break();
    pool.workers.push(slot);
    return slot;
}

/** Hands queued jobs to idle workers, starting workers up to the pool size. */
function Pump() {
    while (pool.queue.length && !pool.broken) {
        let slot = pool.workers.find(candidate => candidate.job === null) ?? null;
        if (!slot && pool.workers.length < PoolSize()) slot = StartWorker();
        if (!slot) {
            if (!pool.workers.length) { Break(); return; }
            return;
        }
        const job = /** @type {SimplifyJob} */ (pool.queue.shift());
        slot.job = job;
        // Copies (structured clone): the caller keeps drawing its full geometry meanwhile.
        slot.worker.postMessage({ id: job.id, positions: job.positions, indices: job.indices, levels: job.levels, options: job.options });
    }
}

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
export function SimplifyMeshLevelsAsync(positions, indices, levels, options = {}) {
    return new Promise((resolve, reject) => {
        /** @type {SimplifyJob} */
        const job = { id: pool.nextId++, positions, indices, levels: levels.map(level => ({ ...level })), options: { ...options }, resolve, reject };
        if (!WorkersUsable()) { RunInline(job); return; }
        pool.queue.push(job);
        Pump();
    });
}

/** The worker pool of `SimplifyMeshLevelsAsync`. */
export const SimplifyWorkers = Object.freeze({
    /** True where decimation can run in workers (false in Node and after a worker failed to load). */
    get available() { return WorkersUsable(); },
    /** Workers started so far. */
    get size() { return pool.workers.length; },
    /** Stops the workers (queued and running jobs finish inline); later jobs start new ones. */
    Terminate() {
        const jobs = [...pool.workers.map(slot => slot.job).filter(job => job !== null), ...pool.queue];
        for (const slot of pool.workers) slot.worker.terminate();
        pool.workers = [];
        pool.queue = [];
        for (const job of /** @type {SimplifyJob[]} */ (jobs)) RunInline(job);
    },
});
