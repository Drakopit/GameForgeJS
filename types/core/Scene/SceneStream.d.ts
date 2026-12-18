/** One authored instance, including its prefab children. Register cleanup before mutating external systems. */
export class StreamScope {
    /** @internal */
    constructor(node: any, stream: any, resources: any);
    node: any;
    stream: any;
    /** @param {() => void} fn */
    Defer(fn: () => void): void;
    /** @param {any} key @param {() => any} create @param {(value:any) => void} release */
    Acquire(key: any, create: () => any, release: (value: any) => void): any;
    /** @internal */
    Dispose(): void;
    #private;
}
/** Incremental GFSC v3 residency. Call Update once per frame or Flush at a loading screen. */
export class SceneStream {
    /** @internal @param {any} file @param {any} index @param {StreamOptions} options */
    constructor(file: any, index: any, options?: StreamOptions);
    root: any;
    state: Map<any, any>;
    /** @param {string} id */
    Get(id: string): any;
    /** @param {string} id */
    Consumers(id: string): any;
    /** Override world bounds for a moving authored ID. Pass null to revert to the baked bounds.
     * @param {string} id @param {{min:number[],max:number[]}|null} bounds */
    SetBounds(id: string, bounds: {
        min: number[];
        max: number[];
    } | null): void;
    /** Schedule I/O and apply one bounded activation step. @param {number[]} focus XY or XZ world pair. */
    Update(focus: number[]): {
        pending: number;
        settled: boolean;
        prepared: number;
        activated: number;
        active: number;
        resident: number;
        loading: number;
        bytes: number;
        resources: number;
        loads: number;
        cancelled: number;
    };
    /** Drain work over multiple steps outside the frame loop. A newer Update supersedes this call.
     * @param {number[]} focus */
    Flush(focus: number[]): Promise<{
        pending: number;
        settled: boolean;
        prepared: number;
        activated: number;
        active: number;
        resident: number;
        loading: number;
        bytes: number;
        resources: number;
        loads: number;
        cancelled: number;
    }>;
    get stats(): {
        active: number;
        resident: number;
        loading: number;
        bytes: number;
        resources: number;
        loads: number;
        cancelled: number;
    };
    Dispose(): void;
    #private;
}
export type StreamOptions = {
    /**
     * Activation distance in world units (one cell).
     */
    radius?: number;
    /**
     * Additional distance for data-only reads (one cell).
     */
    preload?: number;
    /**
     * Additional distance before release (half a cell).
     */
    hysteresis?: number;
    /**
     * Concurrent region reads (2).
     */
    concurrency?: number;
    /**
     * Sum of decoded block sizes for resident and in-flight regions.
     */
    maxBytes?: number;
    /**
     * Maximum authored nodes prepared or activated per Update (32).
     */
    maxPerFrame?: number;
    /**
     * Soft synchronous work limit in milliseconds (4).
     */
    frameMs?: number;
    /**
     * Synchronous lifecycle hooks.
     */
    adapter?: {
        Prepare?: Function;
        Activate?: Function;
        Suspend?: Function;
        dimension?: string;
        level?: any;
    };
    /**
     * With a level adapter, follow this XY or XZ point each level update.
     */
    focus?: () => number[];
    /**
     * Game-owned state, keyed by authored ID.
     */
    capture?: (handle: any, scope: StreamScope) => any;
    /**
     * Called before activation.
     */
    restore?: (handle: any, state: any, scope: StreamScope) => void;
    /**
     * Optional shared game-owned state store.
     */
    state?: Map<string, any>;
};
