import { SelectArea, Area } from "./SceneSpatial.js";
import { SceneRecords } from "./SceneRecords.js";

/**
 * @typedef {Object} StreamOptions
 * @property {number} [radius] Activation distance in world units (one cell).
 * @property {number} [preload] Additional distance for data-only reads (one cell).
 * @property {number} [hysteresis] Additional distance before release (half a cell).
 * @property {number} [concurrency] Concurrent region reads (2).
 * @property {number} [maxBytes] Sum of decoded block sizes for resident and in-flight regions.
 * @property {number} [maxPerFrame] Maximum authored nodes prepared or activated per Update (32).
 * @property {number} [frameMs] Soft synchronous work limit in milliseconds (4).
 * @property {{Prepare?: Function, Activate?: Function, Suspend?: Function, dimension?: string, level?: any}} [adapter] Synchronous lifecycle hooks.
 * @property {() => number[]} [focus] With a level adapter, follow this XY or XZ point each level update.
 * @property {(handle:any, scope:StreamScope) => any} [capture] Game-owned state, keyed by authored ID.
 * @property {(handle:any, state:any, scope:StreamScope) => void} [restore] Called before activation.
 * @property {Map<string,any>} [state] Optional shared game-owned state store.
 */

function runAll(actions) {
    const errors = [];
    for (const fn of actions) {
        try { fn(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Scene stream cleanup failed");
}

/** One authored instance, including its prefab children. Register cleanup before mutating external systems. */
export class StreamScope {
    #cleanup = [];
    #resources;
    /** @internal */
    constructor(node, stream, resources) {
        this.node = node;
        this.stream = stream;
        this.#resources = resources;
    }
    /** @param {() => void} fn */
    Defer(fn) { this.#cleanup.push(fn); }

    /** @param {any} key @param {() => any} create @param {(value:any) => void} release */
    Acquire(key, create, release) {
        const pool = this.#resources;
        if (!pool.has(key)) pool.set(key, { value: create(), release, count: 0 });
        const item = pool.get(key);
        item.count++;
        this.Defer(() => {
            if (--item.count === 0) {
                pool.delete(key);
                item.release(item.value);
            }
        });
        return item.value;
    }
    /** @internal */
    Dispose() { runAll(this.#cleanup.splice(0).reverse()); }
}

function distance([x,y], box) {
    return Math.hypot(Math.max(0, box[0]-x, x-box[2]), Math.max(0, box[1]-y, y-box[3]));
}

// Postorder visits dependencies first. Cyclic links are safe because preparation precedes activation.
function order(roots, dependencies) {
    const result = [], visited = new Set(), refs = new Map();
    const stack = [...roots].reverse();
    while (stack.length) {
        const id = stack.pop();
        if (id < 0) { result.push(-id - 1); continue; }
        refs.set(id, (refs.get(id) ?? 0) + 1);
        if (visited.has(id)) continue;
        visited.add(id);
        stack.push(-id - 1);
        for (const next of dependencies.get(id) ?? []) stack.push(next);
    }
    return { result, refs };
}

/** Incremental GFSC v3 residency. Call Update once per frame or Flush at a loading screen. */
export class SceneStream {
    #file;
    #index;
    #options;
    #sizes;
    #jobs = new Map();
    #resident = new Map();
    #instances = new Map();
    #ids = new Map();
    #pool = new Map();
    #moved = new Map();
    #roots = new Set();
    #refs = new Map();
    #errors = new Map();
    #disposed = false;
    #close = () => this.Dispose();
    #reads = 0;
    #aborts = 0;
    #generation = 0;
    #follower;

    /** @internal @param {any} file @param {any} index @param {StreamOptions} options */
    constructor(file, index, options = {}) {
        const size = index.spatial.size;
        const config = { radius: size, preload: size, hysteresis: size / 2, concurrency: 2,
            maxBytes: 64 * 1024 * 1024, maxPerFrame: 32, frameMs: 4, ...options };
        for (const key of ["radius","preload","hysteresis","frameMs","concurrency","maxBytes","maxPerFrame"]) {
            const v = config[key];
            if (!Number.isFinite(v) || v < 0 || (key === "frameMs" && !v) ||
                (["concurrency","maxBytes","maxPerFrame"].includes(key) && (!Number.isSafeInteger(v) || !v))) {
                throw new RangeError("Invalid stream option: " + key);
            }
        }
        if (config.adapter?.dimension && config.adapter.dimension !== index.root.dimension) throw new Error("Stream dimension mismatch");
        file.AssertOpen();
        this.#file = file;
        this.#index = index;
        this.#options = config;
        this.root = structuredClone(index.root);
        this.state = options.state ?? new Map();
        this.#sizes = index.groups.map(group => group.reduce((total, entry) => total + entry.decoded, 0));
        if (config.focus !== undefined) {
            const level = config.adapter?.level;
            if (!level?.AddEntity || !level.RemoveEntity || typeof config.focus !== "function") {
                throw new TypeError("Automatic focus requires a level adapter and a focus function");
            }
            this.#follower = { OnUpdate: () => this.Update(config.focus()), OnDestroy: () => this.Dispose() };
            level.AddEntity(this.#follower);
        }
        file.signal.addEventListener("abort", this.#close, { once: true });
    }

    /** @param {string} id */
    Get(id) { return this.#ids.get(id)?.handle ?? null; }
    /** @param {string} id */
    Consumers(id) { return this.#refs.get(this.#ids.get(id)?.index) ?? 0; }

    /** Override world bounds for a moving authored ID. Pass null to revert to the baked bounds.
     * @param {string} id @param {{min:number[],max:number[]}|null} bounds */
    SetBounds(id, bounds) {
        const index = this.#ids.get(id)?.index ?? this.#moved.get(id)?.index;
        if (index === undefined || !this.#index.spatial.boxes[index]) throw new Error("Unknown or global stream ID: " + id);
        if (bounds === null) this.#moved.delete(id);
        else this.#moved.set(id, { index, box: Area(bounds) });
    }

    #plan(focus) {
        const { radius, preload, hysteresis, maxBytes } = this.#options;
        const { spatial, owners, dependencies } = this.#index;
        const reach = radius + preload + hysteresis;
        const [x,y] = focus;
        const hits = SelectArea(this.#index, [x-reach,y-reach,x+reach,y+reach], false).result;
        const distances = new Map();
        for (const i of hits) distances.set(i, distance(focus, spatial.boxes[i]));
        for (const { index, box } of this.#moved.values()) distances.set(index, distance(focus, box));
        const roots = new Set(spatial.regions[0].indices);
        const ahead = [];
        for (const [i,d] of [...distances].sort((a,b) => a[1] - b[1])) {
            if (d <= radius + (this.#roots.has(i) ? hysteresis : 0)) roots.add(i);
            else if (d <= radius + preload + (this.#resident.has(owners.get(i)) ? hysteresis : 0)) ahead.push(i);
        }
        const active = order(roots, dependencies);
        const regions = new Set(active.result.map(i => owners.get(i)));
        let bytes = 0;
        for (const region of regions) bytes += this.#sizes[region];
        if (bytes > maxBytes) throw new RangeError("Required scene regions exceed maxBytes: " + bytes);
        for (const i of order(ahead, dependencies).result) {
            const region = owners.get(i);
            if (!regions.has(region) && bytes + this.#sizes[region] <= maxBytes) {
                regions.add(region);
                bytes += this.#sizes[region];
            }
        }
        this.#roots = roots;
        this.#refs = active.refs;
        return { regions, wanted: active.result };
    }

    #release(i, save) {
        const item = this.#instances.get(i);
        if (!item) return;
        const { handle, scope, active } = item;
        const id = scope.node.id;
        const { adapter, capture } = this.#options;
        try {
            runAll([
                () => { if (active) adapter?.Suspend?.(handle, scope); },
                () => { if (active && save && capture) this.state.set(id, capture(handle, scope)); },
                () => scope.Dispose(),
            ]);
        } finally {
            this.#instances.delete(i);
            this.#ids.delete(id);
        }
    }

    #load(region) {
        const controller = new AbortController();
        const job = { controller, done: null };
        this.#jobs.set(region, job);
        const { groups, spatial } = this.#index;
        const indices = spatial.regions[region].indices;
        const stats = { bytesRead: 0, blocksRead: 0, recordsDecoded: 0, blocks: [] };
        const records = new SceneRecords(this.#file, groups[region], stats, indices, null, controller.signal);
        job.done = (async () => {
            try {
                await records.Metadata();
                const data = await records.ReadNodes();
                if (!controller.signal.aborted && this.#jobs.get(region) === job) {
                    this.#resident.set(region, new Map([...data].map(([local,node]) => [indices[local],node])));
                    this.#reads++;
                }
            } catch (error) {
                if (!controller.signal.aborted) this.#errors.set(region, error);
            } finally { this.#jobs.delete(region); }
        })();
    }

    #schedule(regions) {
        const { concurrency, maxBytes } = this.#options;
        for (const [region, job] of this.#jobs) {
            if (!regions.has(region) && !job.controller.signal.aborted) {
                this.#aborts++;
                job.controller.abort();
            }
        }
        for (const region of this.#resident.keys()) if (!regions.has(region)) this.#resident.delete(region);
        for (const [region, error] of this.#errors) {
            this.#errors.delete(region);
            if (regions.has(region)) throw error;
        }
        let bytes = this.#bytes();
        let pending = 0;
        for (const region of regions) {
            if (this.#resident.has(region)) continue;
            pending++;
            if (this.#jobs.has(region) || this.#jobs.size >= concurrency || bytes + this.#sizes[region] > maxBytes) continue;
            bytes += this.#sizes[region];
            this.#load(region);
        }
        return pending;
    }

    #bytes() {
        let bytes = 0;
        for (const region of this.#resident.keys()) bytes += this.#sizes[region];
        for (const region of this.#jobs.keys()) bytes += this.#sizes[region];
        return bytes;
    }

    #mount(wanted) {
        const { maxPerFrame, frameMs, adapter, restore } = this.#options;
        const deadline = performance.now() + frameMs;
        const created = [];
        let prepared = 0, activated = 0;
        try {
            for (const i of wanted) {
                if (this.#instances.has(i)) continue;
                const raw = this.#resident.get(this.#index.owners.get(i))?.get(i);
                if (!raw) break;
                if (prepared >= maxPerFrame || (prepared && performance.now() >= deadline)) break;
                const scope = new StreamScope(structuredClone(raw), this, this.#pool);
                if (this.#ids.has(raw.id)) throw new Error("Duplicate streamed ID " + raw.id);
                const item = { scope, index: i, active: false, handle: null };
                this.#instances.set(i, item);
                this.#ids.set(raw.id, item);
                created.push(i);
                item.handle = adapter?.Prepare ? adapter.Prepare(scope.node, scope) : scope.node;
                prepared++;
            }
            for (const i of wanted) {
                const item = this.#instances.get(i);
                if (!item) break;
                if (item.active) continue;
                if (activated >= maxPerFrame || ((activated || prepared) && performance.now() >= deadline)) break;
                if (this.#index.dependencies.get(i)?.some(dep => !this.#instances.has(dep))) break;
                const { scope, handle } = item;
                if (restore && this.state.has(scope.node.id)) restore(handle, this.state.get(scope.node.id), scope);
                adapter?.Activate?.(handle, scope);
                item.active = true;
                activated++;
            }
        } catch (error) {
            // Discard partial registrations, including a failed activation prepared in an earlier frame.
            const rollback = new Set(created);
            const dependents = new Map();
            for (const [i,item] of this.#instances) {
                if (!item.active) rollback.add(i);
                for (const dep of this.#index.dependencies.get(i) ?? []) {
                    if (!dependents.has(dep)) dependents.set(dep, []);
                    dependents.get(dep).push(i);
                }
            }
            // A cycle can already have active members from an earlier frame.
            for (const i of rollback) for (const dep of dependents.get(i) ?? []) rollback.add(dep);
            const discard = [...this.#instances.keys()].reverse().filter(i => rollback.has(i));
            runAll([() => { throw error; }, ...discard.map(i => () => this.#release(i, false))]);
        }
        return { prepared, activated };
    }

    /** Schedule I/O and apply one bounded activation step. @param {number[]} focus XY or XZ world pair. */
    Update(focus) {
        if (this.#disposed) throw new Error("Scene stream is disposed");
        if (!Array.isArray(focus) || focus.length !== 2 || !focus.every(Number.isFinite)) throw new RangeError("Expected finite XY or XZ focus");
        this.#generation++;
        const { regions, wanted } = this.#plan(focus);
        const leaving = [...this.#instances.keys()].filter(i => !this.#refs.has(i)).reverse();
        runAll(leaving.map(i => () => this.#release(i, true)));
        const pending = this.#schedule(regions);
        const progress = this.#mount(wanted);
        return { ...this.stats, ...progress, pending, settled: !pending && !this.#jobs.size && wanted.every(i => this.#instances.get(i)?.active) };
    }

    /** Drain work over multiple steps outside the frame loop. A newer Update supersedes this call.
     * @param {number[]} focus */
    async Flush(focus) {
        while (true) {
            const status = this.Update(focus);
            if (status.settled) return status;
            const generation = this.#generation;
            if (this.#jobs.size) await Promise.race([...this.#jobs.values()].map(job => job.done));
            else await Promise.resolve();
            if (this.#generation !== generation) return null;
        }
    }

    get stats() {
        let active = 0;
        for (const item of this.#instances.values()) if (item.active) active++;
        return { active, resident: this.#resident.size, loading: this.#jobs.size, bytes: this.#bytes(),
            resources: this.#pool.size, loads: this.#reads, cancelled: this.#aborts };
    }

    Dispose() {
        if (this.#disposed) return;
        this.#disposed = true;
        this.#generation++;
        if (this.#follower) this.#options.adapter.level.RemoveEntity(this.#follower);
        this.#file.signal.removeEventListener("abort", this.#close);
        for (const job of this.#jobs.values()) job.controller.abort();
        this.#jobs.clear();
        this.#resident.clear();
        this.#errors.clear();
        this.#moved.clear();
        this.#refs.clear();
        this.#roots.clear();
        try { runAll([...this.#instances.keys()].reverse().map(i => () => this.#release(i, true))); }
        finally { this.#index = this.#file = null; }
    }
}
