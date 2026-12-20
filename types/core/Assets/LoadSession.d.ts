/**
 * Load sessions: one cancellable, observable, rate-limited load (a game's boot, a level, an editor
 * opening a project). Opt-in and additive: nothing in the engine uses a session unless one is given
 * (`AssetManager.UseLoadSession`, `ModelLoader.Load(url, { session })`), and without one every
 * loader keeps its own `fetch` exactly as before.
 *
 * - Priorities: `critical` (the manifest, the camera, what is visible), `next` (what is near, likely
 *   prefabs), `background` (galleries, optional audio). Waiting work ages: every `ageMs` it waits it
 *   counts one priority higher, so background work cannot starve.
 * - Limits (shared by the sessions of a `LoadContext`): concurrent reads (6, one of them reserved
 *   for critical work), concurrent decodes (2) and bytes in flight (64 MiB). A read whose size is
 *   known (Content-Length) waits for room; one larger than the cap goes alone; one of unknown size
 *   is never held back. Only actual reads and decodes take a slot: an asset waiting for its
 *   children (a glTF for its buffers) holds none.
 * - Shared reads: the same URL read by two subscribers (two names, two sessions) is fetched once.
 *   Cancelling one subscriber does not abort a read another one still waits for; the fetch is
 *   aborted when its last subscriber leaves. Finished reads stay in a small byte cache.
 * - Generations: `Cancel()` / `Dispose()` abort the session and bump its generation, so a load that
 *   finishes late cannot publish its result (`Commit`, `live`). Temporaries a load registered with
 *   `Track` (object URLs, decoded bitmaps) are freed on cancel.
 * - Observation: `Observe(listener)` gets one event per step: `{ sessionId, assetId, parentId,
 *   phase, state, completed, total, bytesRead, bytesExpected, cacheStatus, durationMs, errorCode }`.
 *   `completed` / `total` count the phase's items so far: totals grow while work is discovered.
 *   `Counters()` sums them up. Phases: discover, read, decode, cpu-prepare, upload, assemble,
 *   first-frame, ready.
 * - Upload: `Upload(task)` queues GPU work that `RunUploads(budgetMs = 3)`, called once a frame by
 *   the app's render loop, runs cooperatively (at least one task a call).
 */
/** Priority names, most urgent first. */
export const LoadPriority: Readonly<{
    critical: 0;
    next: 1;
    background: 2;
}>;
/** The phases of a load, in order. */
export const LoadPhases: readonly string[];
/** Error codes events and `LoadError` carry. */
export const LoadErrorCodes: readonly string[];
/** A failed or cancelled load step; `code` is one of `LoadErrorCodes`. */
export class LoadError extends Error {
    constructor(message: any, code?: string, { status, cause }?: {
        status?: any;
        cause?: any;
    });
    code: string;
    status: any;
}
/**
 * Slots for reads and decodes, and the bytes-in-flight budget, shared by the sessions of a context.
 */
export class LoadScheduler {
    /**
     * @param {Object} [options]
     * @param {number} [options.reads=6] - Concurrent reads (one reserved for critical work when > 1).
     * @param {number} [options.decodes=2] - Concurrent decodes.
     * @param {number} [options.bytesInFlight=67108864] - Bytes of reads of known size in flight.
     * @param {number} [options.ageMs=2000] - Waiting this long raises a request one priority.
     */
    constructor({ reads, decodes, bytesInFlight, ageMs }?: {
        reads?: number;
        decodes?: number;
        bytesInFlight?: number;
        ageMs?: number;
    });
    limits: {
        read: number;
        decode: number;
    };
    bytesLimit: number;
    ageMs: number;
    active: {
        read: number;
        decode: number;
    };
    bytes: number;
    /** @type {{ kind: string, priority: number, enqueued: number, bytes: number, resolve: Function, reject: Function, signal: AbortSignal|null, onAbort: Function|null }[]} */
    waiting: {
        kind: string;
        priority: number;
        enqueued: number;
        bytes: number;
        resolve: Function;
        reject: Function;
        signal: AbortSignal | null;
        onAbort: Function | null;
    }[];
    order: number;
    /** The priority a waiting request has now (ageing). */
    Effective(request: any, at?: number): number;
    /**
     * Waits for a slot of `kind` ("read" or "decode"), or for room for `bytes` ("bytes").
     * Resolves to a release function (call it once, when the work ends).
     * @param {"read"|"decode"|"bytes"} kind
     * @param {{ priority?: string|number, bytes?: number, signal?: AbortSignal|null }} [options]
     * @returns {Promise<Function> & { request?: Object }}
     */
    Acquire(kind: "read" | "decode" | "bytes", { priority, bytes, signal }?: {
        priority?: string | number;
        bytes?: number;
        signal?: AbortSignal | null;
    }): Promise<Function> & {
        request?: any;
    };
    /** Raises a waiting request's priority (a critical subscriber joined a shared read). */
    Raise(request: any, priority: any): void;
    CanStart(request: any): boolean;
    Pump(): void;
}
/**
 * Where sessions read from (a `source` function, default `fetch`), their scheduler, their shared
 * in-flight reads and a small cache of finished reads.
 */
export class LoadContext {
    static Default(): LoadContext;
    /**
     * @param {Object} [options]
     * @param {LoadScheduler} [options.scheduler]
     * @param {(url: string, init: { signal: AbortSignal }) => Promise<any>} [options.source] - Returns a
     *   `Response`-like object (`ok`, `status`, `url`, `headers`, `arrayBuffer()`, optional `body`), or
     *   directly an `ArrayBuffer` / `Uint8Array` / string (a project file system).
     * @param {number} [options.cacheBytes=33554432] - Bytes of finished reads kept (0: none).
     */
    constructor({ scheduler, source, cacheBytes }?: {
        scheduler?: LoadScheduler;
        source?: (url: string, init: {
            signal: AbortSignal;
        }) => Promise<any>;
        cacheBytes?: number;
    });
    scheduler: LoadScheduler;
    source: (url: string, init: {
        signal: AbortSignal;
    }) => Promise<any>;
    cacheLimit: number;
    /** @type {Map<string, { bytes: ArrayBuffer, url: string }>} */
    cache: Map<string, {
        bytes: ArrayBuffer;
        url: string;
    }>;
    cacheSize: number;
    /** @type {Map<string, Object>} */
    reads: Map<string, any>;
    /** Forgets cached reads (one URL, or all). */
    Forget(url?: any): void;
    Remember(url: any, entry: any): void;
}
export namespace LoadContext {
    let shared: LoadContext | null;
}
export class LoadSession {
    /**
     * @param {Object} [options]
     * @param {string} [options.id] - Defaults to "load-<n>".
     * @param {LoadContext} [options.context] - Defaults to `LoadContext.Default()`.
     * @param {AbortSignal|null} [options.signal] - Cancels the session too.
     * @param {string|number} [options.priority="next"] - Default priority of its work.
     * @param {Function|null} [options.observer] - Same as `Observe(observer)`.
     */
    constructor({ id, context, signal, priority, observer }?: {
        id?: string;
        context?: LoadContext;
        signal?: AbortSignal | null;
        priority?: string | number;
        observer?: Function | null;
    });
    id: string;
    context: LoadContext;
    controller: AbortController;
    signal: AbortSignal;
    priority: any;
    generation: number;
    disposed: boolean;
    started: number;
    /** @type {Set<Function>} */
    listeners: Set<Function>;
    /** @type {Set<Function>} */
    temporaries: Set<Function>;
    uploads: any[];
    counters: {
        phases: {
            [k: string]: {
                completed: number;
                total: number;
                failed: number;
                durationMs: number;
            };
        };
        reads: number;
        hits: number;
        misses: number;
        shared: number;
        bytesRead: number;
        decodes: number;
        uploads: number;
        errors: number;
    };
    /** True until the session is cancelled or disposed. */
    get live(): boolean;
    /** Adds a listener of the session's events; returns the function that removes it. */
    Observe(listener: any): () => boolean;
    /** A copy of the counters (per phase: completed / total / failed / durationMs; reads, hits…). */
    Counters(): {
        elapsedMs: number;
        phases: {
            [k: string]: {
                completed: number;
                total: number;
                failed: number;
                durationMs: number;
            };
        };
        reads: number;
        hits: number;
        misses: number;
        shared: number;
        bytesRead: number;
        decodes: number;
        uploads: number;
        errors: number;
    };
    Emit(event: any): any;
    /**
     * Records one item of a phase: `Begin` counts it in the phase's total (totals grow while work is
     * discovered) and returns `end(extra)` / `fail(error)` to call when it finishes.
     * @param {string} phase - One of `LoadPhases`.
     * @param {{ assetId?: string|null, parentId?: string|null }} [ids]
     */
    Begin(phase: string, { assetId, parentId, ...extra }?: {
        assetId?: string | null;
        parentId?: string | null;
    }): {
        end: (more?: {}) => void;
        fail: (error: any) => void;
    };
    /** Marks a one-off phase (discover, assemble, first-frame, ready) as done for `assetId`. */
    Mark(phase: any, { assetId, parentId, ...extra }?: {
        assetId?: any;
        parentId?: any;
    }): void;
    ThrowIfCancelled(): void;
    /** Runs `commit` only while the session is live and of `generation`; returns whether it ran. */
    Commit(commit: any, generation?: number): boolean;
    /** Registers a temporary freed when the session is cancelled (returns a function that unregisters it). */
    Track(dispose: any): () => boolean;
    /** Cancels the session: waiting work rejects, shared reads it alone waited for abort, temporaries are freed. */
    Cancel(reason?: string): void;
    Dispose(): void;
    /** Waits for the signal of this session or rejects when it aborts. */
    Race(promise: any): Promise<any>;
    /**
     * Reads a URL (or a project path, with a context `source`) through the session's limits.
     * @param {string} url
     * @param {Object} [options]
     * @param {"arrayBuffer"|"text"|"json"} [options.as="arrayBuffer"]
     * @param {string|number} [options.priority] - Defaults to the session's.
     * @param {string|null} [options.assetId]
     * @param {string|null} [options.parentId]
     * @param {boolean} [options.withUrl=false] - Resolve to `{ data, url }` (the final URL after redirects).
     * @returns {Promise<any>}
     */
    Read(url: string, { as, priority, assetId, parentId, withUrl }?: {
        as?: "arrayBuffer" | "text" | "json";
        priority?: string | number;
        assetId?: string | null;
        parentId?: string | null;
        withUrl?: boolean;
    }): Promise<any>;
    /** Joins a shared read: leaves it (aborting it when last) if this session cancels. */
    Subscribe(shared: any): Promise<any>;
    StartSharedRead(url: any, priority: any): {
        controller: AbortController;
        subscribers: number;
        settled: boolean;
        slot: any;
        progress: Set<any>;
        promise: any;
    };
    /**
     * Runs a decode (`task()`, sync or async) in one of the context's decode slots.
     * @template T
     * @param {() => T|Promise<T>} task
     * @param {{ priority?: string|number, assetId?: string|null, parentId?: string|null, phase?: string }} [options]
     * @returns {Promise<T>}
     */
    Decode<T>(task: () => T | Promise<T>, { priority, assetId, parentId, phase }?: {
        priority?: string | number;
        assetId?: string | null;
        parentId?: string | null;
        phase?: string;
    }): Promise<T>;
    /** Queues GPU work for `RunUploads` (resolves with the task's value). */
    Upload(task: any, { assetId, parentId, priority }?: {
        assetId?: any;
        parentId?: any;
        priority?: any;
    }): Promise<any>;
    /** Runs queued uploads for up to `budgetMs` (at least one); returns how many ran. */
    RunUploads(budgetMs?: number): number;
}
