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
export const LoadPriority = Object.freeze({ critical: 0, next: 1, background: 2 });

/** The phases of a load, in order. */
export const LoadPhases = Object.freeze(["discover", "read", "decode", "cpu-prepare", "upload", "assemble", "first-frame", "ready"]);

/** Error codes events and `LoadError` carry. */
export const LoadErrorCodes = Object.freeze(["aborted", "http", "network", "decode", "missing", "failed"]);

/** A failed or cancelled load step; `code` is one of `LoadErrorCodes`. */
export class LoadError extends Error {
    constructor(message, code = "failed", { status = null, cause = undefined } = {}) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = code === "aborted" ? "AbortError" : "LoadError";
        this.code = code;
        this.status = status;
    }
}

function priorityOf(value) {
    if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.min(2, Math.round(value)));
    return LoadPriority[value] ?? LoadPriority.next;
}

const now = () => globalThis.performance?.now?.() ?? Date.now();

function aborted(reason) {
    return reason instanceof LoadError ? reason : new LoadError(typeof reason === "string" ? reason : "Load cancelled", "aborted", { cause: reason });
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
    constructor({ reads = 6, decodes = 2, bytesInFlight = 64 * 1024 * 1024, ageMs = 2000 } = {}) {
        this.limits = { read: Math.max(1, reads), decode: Math.max(1, decodes) };
        this.bytesLimit = Math.max(1, bytesInFlight);
        this.ageMs = Math.max(1, ageMs);
        this.active = { read: 0, decode: 0 };
        this.bytes = 0;
        /** @type {{ kind: string, priority: number, enqueued: number, bytes: number, resolve: Function, reject: Function, signal: AbortSignal|null, onAbort: Function|null }[]} */
        this.waiting = [];
        this.order = 0;
    }

    /** The priority a waiting request has now (ageing). */
    Effective(request, at = now()) {
        return request.priority - Math.floor((at - request.enqueued) / this.ageMs);
    }

    /**
     * Waits for a slot of `kind` ("read" or "decode"), or for room for `bytes` ("bytes").
     * Resolves to a release function (call it once, when the work ends).
     * @param {"read"|"decode"|"bytes"} kind
     * @param {{ priority?: string|number, bytes?: number, signal?: AbortSignal|null }} [options]
     * @returns {Promise<Function> & { request?: Object }}
     */
    Acquire(kind, { priority = "next", bytes = 0, signal = null } = {}) {
        if (signal?.aborted) return Promise.reject(aborted(signal.reason));
        let request;
        const promise = new Promise((resolve, reject) => {
            request = { kind, priority: priorityOf(priority), enqueued: now(), seq: this.order++, bytes: Math.max(0, bytes || 0), resolve, reject, signal, onAbort: null };
        });
        if (signal) {
            request.onAbort = () => {
                const index = this.waiting.indexOf(request);
                if (index >= 0) { this.waiting.splice(index, 1); request.reject(aborted(signal.reason)); }
            };
            signal.addEventListener("abort", request.onAbort, { once: true });
        }
        this.waiting.push(request);
        this.Pump();
        /** @type {any} */ (promise).request = request;
        return promise;
    }

    /** Raises a waiting request's priority (a critical subscriber joined a shared read). */
    Raise(request, priority) {
        if (request && this.waiting.includes(request)) request.priority = Math.min(request.priority, priorityOf(priority));
    }

    CanStart(request) {
        if (request.kind === "bytes") return this.bytes === 0 || this.bytes + request.bytes <= this.bytesLimit;
        const limit = this.limits[request.kind];
        const active = this.active[request.kind];
        // One read slot is kept for critical work.
        const reserve = request.kind === "read" && limit > 1 && request.priority > LoadPriority.critical ? 1 : 0;
        return active < limit - reserve;
    }

    Pump() {
        const at = now();
        this.waiting.sort((a, b) => this.Effective(a, at) - this.Effective(b, at) || a.seq - b.seq);
        for (let index = 0; index < this.waiting.length;) {
            const request = this.waiting[index];
            if (!this.CanStart(request)) { index++; continue; }
            this.waiting.splice(index, 1);
            if (request.signal && request.onAbort) request.signal.removeEventListener("abort", request.onAbort);
            let released = false;
            if (request.kind === "bytes") this.bytes += request.bytes;
            else this.active[request.kind]++;
            request.resolve(() => {
                if (released) return;
                released = true;
                if (request.kind === "bytes") this.bytes -= request.bytes;
                else this.active[request.kind]--;
                this.Pump();
            });
        }
    }
}

/**
 * Where sessions read from (a `source` function, default `fetch`), their scheduler, their shared
 * in-flight reads and a small cache of finished reads.
 */
export class LoadContext {
    /**
     * @param {Object} [options]
     * @param {LoadScheduler} [options.scheduler]
     * @param {(url: string, init: { signal: AbortSignal }) => Promise<any>} [options.source] - Returns a
     *   `Response`-like object (`ok`, `status`, `url`, `headers`, `arrayBuffer()`, optional `body`), or
     *   directly an `ArrayBuffer` / `Uint8Array` / string (a project file system).
     * @param {number} [options.cacheBytes=33554432] - Bytes of finished reads kept (0: none).
     */
    constructor({ scheduler = new LoadScheduler(), source = null, cacheBytes = 32 * 1024 * 1024 } = {}) {
        this.scheduler = scheduler;
        this.source = source ?? ((url, init) => globalThis.fetch(url, init));
        this.cacheLimit = Math.max(0, cacheBytes);
        /** @type {Map<string, { bytes: ArrayBuffer, url: string }>} */
        this.cache = new Map();
        this.cacheSize = 0;
        /** @type {Map<string, Object>} */
        this.reads = new Map();
    }

    /** Forgets cached reads (one URL, or all). */
    Forget(url = null) {
        for (const [key, entry] of this.cache) {
            if (url && key !== url) continue;
            this.cacheSize -= entry.bytes.byteLength;
            this.cache.delete(key);
        }
    }

    Remember(url, entry) {
        if (!this.cacheLimit || entry.bytes.byteLength > this.cacheLimit) return;
        this.Forget(url);
        this.cache.set(url, entry);
        this.cacheSize += entry.bytes.byteLength;
        for (const [key, old] of this.cache) {
            if (this.cacheSize <= this.cacheLimit) break;
            this.cache.delete(key);
            this.cacheSize -= old.bytes.byteLength;
        }
    }

    static Default() {
        LoadContext.shared ??= new LoadContext();
        return LoadContext.shared;
    }
}
/** @type {LoadContext|null} */
LoadContext.shared = null;

let nextSessionId = 1;

export class LoadSession {
    /**
     * @param {Object} [options]
     * @param {string} [options.id] - Defaults to "load-<n>".
     * @param {LoadContext} [options.context] - Defaults to `LoadContext.Default()`.
     * @param {AbortSignal|null} [options.signal] - Cancels the session too.
     * @param {string|number} [options.priority="next"] - Default priority of its work.
     * @param {Function|null} [options.observer] - Same as `Observe(observer)`.
     */
    constructor({ id = null, context = null, signal = null, priority = "next", observer = null } = {}) {
        this.id = id ?? `load-${nextSessionId++}`;
        this.context = context ?? LoadContext.Default();
        this.controller = new AbortController();
        this.signal = this.controller.signal;
        this.priority = priorityOf(priority);
        this.generation = 0;
        this.disposed = false;
        this.started = now();
        /** @type {Set<Function>} */
        this.listeners = new Set();
        /** @type {Set<Function>} */
        this.temporaries = new Set();
        this.uploads = [];
        this.counters = { phases: Object.fromEntries(LoadPhases.map(phase => [phase, { completed: 0, total: 0, failed: 0, durationMs: 0 }])),
            reads: 0, hits: 0, misses: 0, shared: 0, bytesRead: 0, decodes: 0, uploads: 0, errors: 0 };
        if (observer) this.Observe(observer);
        if (signal) {
            if (signal.aborted) this.Cancel(signal.reason);
            else signal.addEventListener("abort", () => this.Cancel(signal.reason), { once: true });
        }
    }

    /** True until the session is cancelled or disposed. */
    get live() {
        return !this.signal.aborted && !this.disposed;
    }

    /** Adds a listener of the session's events; returns the function that removes it. */
    Observe(listener) {
        if (typeof listener !== "function") throw new TypeError("LoadSession.Observe requires a function.");
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** A copy of the counters (per phase: completed / total / failed / durationMs; reads, hits…). */
    Counters() {
        return structuredClone({ ...this.counters, elapsedMs: now() - this.started });
    }

    Emit(event) {
        const counter = this.counters.phases[event.phase];
        const full = {
            sessionId: this.id, assetId: null, parentId: null, state: "done",
            completed: counter?.completed ?? 0, total: counter?.total ?? 0,
            bytesRead: 0, bytesExpected: null, cacheStatus: null, durationMs: 0, errorCode: null,
            ...event,
        };
        for (const listener of this.listeners) {
            try { listener(full); } catch (error) { console.warn("LoadSession observer failed:", error); }
        }
        return full;
    }

    /**
     * Records one item of a phase: `Begin` counts it in the phase's total (totals grow while work is
     * discovered) and returns `end(extra)` / `fail(error)` to call when it finishes.
     * @param {string} phase - One of `LoadPhases`.
     * @param {{ assetId?: string|null, parentId?: string|null }} [ids]
     */
    Begin(phase, { assetId = null, parentId = null, ...extra } = {}) {
        if (!this.counters.phases[phase]) throw new RangeError(`LoadSession: unknown phase "${phase}".`);
        const counter = this.counters.phases[phase];
        const start = now();
        counter.total++;
        this.Emit({ phase, assetId, parentId, state: "start", ...extra });
        let finished = false;
        return {
            end: (more = {}) => {
                if (finished) return;
                finished = true;
                const durationMs = now() - start;
                counter.completed++;
                counter.durationMs += durationMs;
                this.Emit({ phase, assetId, parentId, state: "done", durationMs, ...extra, ...more });
            },
            fail: error => {
                if (finished) return;
                finished = true;
                counter.failed++;
                counter.completed++;
                this.counters.errors++;
                this.Emit({ phase, assetId, parentId, state: "error", durationMs: now() - start, errorCode: error?.code ?? (error?.name === "AbortError" ? "aborted" : "failed"), ...extra });
            },
        };
    }

    /** Marks a one-off phase (discover, assemble, first-frame, ready) as done for `assetId`. */
    Mark(phase, { assetId = null, parentId = null, ...extra } = {}) {
        this.Begin(phase, { assetId, parentId, ...extra }).end();
    }

    ThrowIfCancelled() {
        if (!this.live) throw aborted(this.signal.reason ?? "Load cancelled");
    }

    /** Runs `commit` only while the session is live and of `generation`; returns whether it ran. */
    Commit(commit, generation = this.generation) {
        if (!this.live || generation !== this.generation) return false;
        commit();
        return true;
    }

    /** Registers a temporary freed when the session is cancelled (returns a function that unregisters it). */
    Track(dispose) {
        this.temporaries.add(dispose);
        return () => this.temporaries.delete(dispose);
    }

    /** Cancels the session: waiting work rejects, shared reads it alone waited for abort, temporaries are freed. */
    Cancel(reason = "Load cancelled") {
        if (this.signal.aborted) return;
        this.generation++;
        this.controller.abort(aborted(reason));
        for (const dispose of this.temporaries) {
            try { dispose(); } catch { /* best effort */ }
        }
        this.temporaries.clear();
        for (const upload of this.uploads.splice(0)) upload.reject(aborted(reason));
    }

    Dispose() {
        this.Cancel("Load session disposed");
        this.disposed = true;
        this.listeners.clear();
    }

    /** Waits for the signal of this session or rejects when it aborts. */
    Race(promise) {
        if (this.signal.aborted) return Promise.reject(aborted(this.signal.reason));
        return new Promise((resolve, reject) => {
            const onAbort = () => reject(aborted(this.signal.reason));
            this.signal.addEventListener("abort", onAbort, { once: true });
            promise.then(value => { this.signal.removeEventListener("abort", onAbort); resolve(value); },
                error => { this.signal.removeEventListener("abort", onAbort); reject(error); });
        });
    }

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
    async Read(url, { as = "arrayBuffer", priority = this.priority, assetId = null, parentId = null, withUrl = false } = {}) {
        this.ThrowIfCancelled();
        const context = this.context;
        const step = this.Begin("read", { assetId: assetId ?? url, parentId });
        this.counters.reads++;
        let entry, cacheStatus;
        try {
            if (context.cache.has(url)) {
                entry = context.cache.get(url);
                cacheStatus = "hit";
                this.counters.hits++;
            } else {
                let shared = context.reads.get(url);
                cacheStatus = shared ? "shared" : "miss";
                if (shared) this.counters.shared++;
                else {
                    this.counters.misses++;
                    shared = this.StartSharedRead(url, priority);
                }
                if (shared.slot?.request) context.scheduler.Raise(shared.slot.request, priority);
                entry = await this.Subscribe(shared);
            }
        } catch (error) {
            step.fail(error);
            throw error;
        }
        this.counters.bytesRead += cacheStatus === "miss" ? entry.bytes.byteLength : 0;
        step.end({ cacheStatus, bytesRead: entry.bytes.byteLength, bytesExpected: entry.expected ?? entry.bytes.byteLength });
        this.ThrowIfCancelled();
        const data = as === "arrayBuffer" ? entry.bytes
            : as === "text" ? new TextDecoder().decode(entry.bytes)
            : JSON.parse(new TextDecoder().decode(entry.bytes));
        return withUrl ? { data, url: entry.url } : data;
    }

    /** Joins a shared read: leaves it (aborting it when last) if this session cancels. */
    Subscribe(shared) {
        shared.subscribers++;
        return new Promise((resolve, reject) => {
            let done = false;
            const leave = () => {
                if (done) return;
                done = true;
                this.signal.removeEventListener("abort", onAbort);
                shared.subscribers--;
            };
            const onAbort = () => {
                leave();
                if (shared.subscribers === 0 && !shared.settled) shared.controller.abort(aborted("No subscriber left"));
                reject(aborted(this.signal.reason));
            };
            this.signal.addEventListener("abort", onAbort, { once: true });
            shared.progress.add(this);
            shared.promise.then(value => { leave(); shared.progress.delete(this); resolve(value); },
                error => { leave(); shared.progress.delete(this); reject(error); });
        });
    }

    StartSharedRead(url, priority) {
        const context = this.context;
        const controller = new AbortController();
        const shared = { controller, subscribers: 0, settled: false, slot: null, progress: new Set(), promise: null };
        context.reads.set(url, shared);
        shared.slot = context.scheduler.Acquire("read", { priority, signal: controller.signal });
        shared.promise = (async () => {
            const release = await shared.slot;
            let releaseBytes = null;
            try {
                let response;
                try { response = await context.source(url, { signal: controller.signal }); }
                catch (error) { throw controller.signal.aborted ? aborted(controller.signal.reason) : new LoadError(`Could not read ${url}: ${error?.message ?? error}`, "network", { cause: error }); }
                if (response instanceof ArrayBuffer) return { bytes: response, url };
                if (ArrayBuffer.isView(response)) return { bytes: response.buffer.slice(response.byteOffset, response.byteOffset + response.byteLength), url };
                if (typeof response === "string") return { bytes: new TextEncoder().encode(response).buffer, url };
                if (!response?.ok) throw new LoadError(`Could not read ${url}: HTTP ${response?.status ?? "error"}`, response?.status === 404 ? "missing" : "http", { status: response?.status ?? null });
                const length = Number(response.headers?.get?.("content-length"));
                const expected = Number.isFinite(length) && length > 0 ? length : null;
                if (expected) releaseBytes = await context.scheduler.Acquire("bytes", { bytes: expected, priority, signal: controller.signal });
                const bytes = await ReadBody(response, expected, read => {
                    for (const session of shared.progress) session.Emit({ phase: "read", assetId: url, state: "progress", bytesRead: read, bytesExpected: expected });
                });
                const entry = { bytes, url: response.url || url, expected };
                context.Remember(url, entry);
                return entry;
            } finally {
                releaseBytes?.();
                release();
            }
        })();
        shared.promise.then(() => { shared.settled = true; context.reads.delete(url); }, () => { shared.settled = true; context.reads.delete(url); });
        shared.promise.catch(() => {});
        return shared;
    }

    /**
     * Runs a decode (`task()`, sync or async) in one of the context's decode slots.
     * @template T
     * @param {() => T|Promise<T>} task
     * @param {{ priority?: string|number, assetId?: string|null, parentId?: string|null, phase?: string }} [options]
     * @returns {Promise<T>}
     */
    async Decode(task, { priority = this.priority, assetId = null, parentId = null, phase = "decode" } = {}) {
        this.ThrowIfCancelled();
        const step = this.Begin(phase, { assetId, parentId });
        try {
            const release = await this.context.scheduler.Acquire("decode", { priority, signal: this.signal });
            this.counters.decodes++;
            // The slot is held until the decode really ends, even when the session stops waiting for it.
            const running = Promise.resolve().then(task);
            running.then(release, release);
            const value = await this.Race(running);
            step.end();
            return value;
        } catch (error) {
            step.fail(error);
            throw error;
        }
    }

    /** Queues GPU work for `RunUploads` (resolves with the task's value). */
    Upload(task, { assetId = null, parentId = null, priority = this.priority } = {}) {
        if (!this.live) return Promise.reject(aborted(this.signal.reason));
        const step = this.Begin("upload", { assetId, parentId });
        return new Promise((resolve, reject) => {
            this.uploads.push({ task, priority: priorityOf(priority), resolve: value => { step.end(); resolve(value); }, reject: error => { step.fail(error); reject(error); } });
            this.uploads.sort((a, b) => a.priority - b.priority);
        });
    }

    /** Runs queued uploads for up to `budgetMs` (at least one); returns how many ran. */
    RunUploads(budgetMs = 3) {
        const start = now();
        let ran = 0;
        while (this.uploads.length && (ran === 0 || now() - start < budgetMs)) {
            const upload = this.uploads.shift();
            try { upload.resolve(upload.task()); } catch (error) { upload.reject(error); }
            ran++;
            this.counters.uploads++;
        }
        return ran;
    }
}

/** Reads a response body, reporting progress when it streams; works without Content-Length. */
async function ReadBody(response, expected, progress) {
    const reader = response.body?.getReader?.();
    if (!reader) {
        const bytes = await response.arrayBuffer();
        progress(bytes.byteLength);
        return bytes;
    }
    const chunks = [];
    let read = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        read += value.byteLength;
        progress(read);
    }
    const bytes = new Uint8Array(read);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes.buffer;
}
