/** Waits `seconds` of scaled game time. @param {number} seconds */
export function WaitForSeconds(seconds: number): YieldInstruction;
/** Waits `seconds` of unscaled frame time (ignores timeScale and hit stop). @param {number} seconds */
export function WaitForSecondsRealtime(seconds: number): YieldInstruction;
/** Waits `frames` frames (at least one). @param {number} [frames] */
export function WaitFrames(frames?: number): YieldInstruction;
/** Resumes right after the next fixed step (shared instance, no allocation). */
export function WaitForFixedUpdate(): Readonly<YieldInstruction>;
/** Resumes on the first frame `predicate()` is truthy (checked from the next frame). @param {() => unknown} predicate */
export function WaitUntil(predicate: () => unknown): YieldInstruction;
/** Resumes on the first frame `predicate()` is falsy (checked from the next frame). @param {() => unknown} predicate */
export function WaitWhile(predicate: () => unknown): YieldInstruction;
/** A value a coroutine yields to wait. Build it with the `Wait*` helpers. */
export class YieldInstruction {
    /** @param {number} kind @param {number} [amount] @param {(() => unknown) | null} [predicate] */
    constructor(kind: number, amount?: number, predicate?: (() => unknown) | null);
    kind: number;
    amount: number;
    predicate: () => unknown;
}
/**
 * Handle of a running coroutine, returned by `Component.StartCoroutine`.
 * `done` turns true when it returns, throws or is stopped; `result` holds its return value,
 * `error` what it threw; `promise` settles then (resolves with the result, `undefined` when
 * stopped, rejects with the error).
 */
export class Coroutine {
    /**
     * @param {Generator} generator
     * @param {object | null} [component] The component that runs it (its pause/stop rules apply).
     */
    constructor(generator: Generator, component?: object | null);
    /** @type {any} */
    component: any;
    /** Owner when started: the coroutine stops once the component leaves it. */
    owner: any;
    /** Keep running while the game is paused (timeScale 0, hit stop); for pause menus. */
    ignorePause: boolean;
    done: boolean;
    stopped: boolean;
    /** @type {unknown} */
    result: unknown;
    /** @type {unknown} */
    error: unknown;
    /** @type {Generator[]} Nested generators; the last one runs. */
    stack: Generator[];
    kind: number;
    amount: number;
    /** @type {any} */
    target: any;
    settled: boolean;
    rejected: boolean;
    /** @type {unknown} */
    settledValue: unknown;
    stepping: boolean;
    /** @type {Promise<unknown> | null} */
    _promise: Promise<unknown> | null;
    /** @type {((value: unknown) => void) | null} */
    _resolve: ((value: unknown) => void) | null;
    /** @type {((error: unknown) => void) | null} */
    _reject: ((error: unknown) => void) | null;
    get isRunning(): boolean;
    /** Settles when the coroutine ends. @returns {Promise<unknown>} */
    get promise(): Promise<unknown>;
    /** Keeps (or stops) it running while the game is paused. Returns the handle. */
    IgnorePause(value?: boolean): this;
    /** Stops it; pending `finally` blocks of its generators run. Safe to call from inside it. */
    Stop(): void;
    /** @internal Calls `return()` on the generators left on the stack (innermost first). */
    Unwind(): void;
    /** @internal @param {unknown} result @param {unknown} error */
    Finish(result: unknown, error: unknown): void;
    /**
     * @internal Runs the generators until one yields something to wait for.
     * @param {unknown} value Sent into the generator.
     * @param {boolean} [throwing] Throw `value` at the `yield` instead.
     */
    Resume(value: unknown, throwing?: boolean): void;
    /** @internal @param {number} kind @param {number} amount @param {any} target */
    Wait(kind: number, amount: number, target: any): void;
    /**
     * @internal One frame for this coroutine. Returns nothing; resumes it when its wait is over.
     * @param {number} dt Scaled delta. @param {number} realDt Unscaled delta. @param {boolean} fixed Fixed-step phase.
     */
    Tick(dt: number, realDt: number, fixed: boolean): void;
    /** @internal Whether it may advance this frame. @param {boolean} paused Game paused. */
    Active(paused: boolean): boolean;
    /** @internal Whether its component was destroyed or left its owner. */
    Orphaned(): boolean;
    /** A name for logs: the component's class and its owner's name. */
    get label(): string;
}
/**
 * The scheduler of every coroutine. `Engine` and `Game` call `Update` once per frame (after the
 * level's update) and `FixedUpdate` after each fixed step; call them yourself from a custom loop.
 * Steady state allocates nothing per frame.
 */
export class Coroutines {
    /** Number of coroutines that have not finished. */
    static get count(): number;
    /**
     * Starts a coroutine outside a component (no enabled/destroy rules). Runs it to its first `yield`.
     * @param {Generator} generator
     */
    static Start(generator: Generator): Coroutine;
    /** @internal @param {Coroutine} routine */
    static Run(routine: Coroutine): Coroutine;
    /**
     * Advances coroutines one frame.
     * @param {number} dt Scaled game delta in seconds (0 means the game is paused).
     * @param {number} [realDt] Unscaled delta in seconds (defaults to `dt`).
     */
    static Update(dt: number, realDt?: number): void;
    /** Resumes the coroutines waiting for `WaitForFixedUpdate`. */
    static FixedUpdate(): void;
    /** @internal @param {number} dt @param {number} realDt @param {boolean} fixed */
    static Step(dt: number, realDt: number, fixed: boolean): void;
    /** Stops every coroutine (a game's cleanup). */
    static StopAll(): void;
    /** @internal Removes a finished coroutine from its component's list. @param {Coroutine} routine */
    static Detach(routine: Coroutine): void;
    /** @internal Reports an exception through `Logger`. @param {Coroutine} routine @param {unknown} error */
    static Report(routine: Coroutine, error: unknown): void;
}
