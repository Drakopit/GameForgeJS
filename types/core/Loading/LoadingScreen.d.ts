/**
 * Normalized `config.loading` values (the defaults are in ConfigDefaults).
 * @param {Object} [options]
 * @returns {LoadingOptions}
 */
export function NormalizeLoadingOptions(options?: any): LoadingOptions;
/**
 * What a level reports to the loading screen (`level.readiness`), renderer-agnostic. Missing
 * values count as nothing waiting; a missing readiness counts as ready.
 * @param {Object|null|undefined} readiness
 * @returns {{ ready: boolean, programs: { requested: number, ready: number, pending: number, failed: number }, textures: { loading: number, uploaded: number, failed: number }, frames: number }}
 */
export function NormalizeReadiness(readiness: any | null | undefined): {
    ready: boolean;
    programs: {
        requested: number;
        ready: number;
        pending: number;
        failed: number;
    };
    textures: {
        loading: number;
        uploaded: number;
        failed: number;
    };
    frames: number;
};
/**
 * The runtime loading screen: it covers the game from its start (and on scene switches) until the
 * scene is ready to play, then fades out. `BootstrapGame` and `Game` create it from the project's
 * `config.loading` (ConfigDefaults: on by default) and expose it as `context.loading`.
 *
 * Progress is weighted phases with real counts (`LoadingTracker`):
 * - `assets`: the manifest's eager assets (`AssetManager.Progress()`);
 * - `scene`: the level's `OnStart` (building the scene);
 * - `shaders` and `textures`: the level's `readiness` (Level3D forwards its renderer's
 *   `WebGL3DRenderer.readiness`): programs linked of those asked for, images uploaded of those
 *   loading. A level without `readiness` (2D, WebGPU today) counts as ready once it draws;
 * - `settle`: the screen hides only after `settleFrames` consecutive frames with `readiness.ready`,
 *   no program linking, no tracked task (`Track`) pending and a frame interval under
 *   `max(settleFrameMs, settleRatio × the fastest ready frame)`, so a compile hitch is not shown.
 *   `maxWaitMs` bounds the wait with its own timer: at the limit the screen reveals and warns with
 *   what was still pending.
 *
 * While the screen covers, the game loop keeps drawing (programs compile and warm, textures
 * upload) and, with `holdGameplay` (default), runs no update, fixed step or coroutine: gameplay
 * starts on the first frame after the reveal. The default view is a DOM overlay animated by CSS
 * transforms (it keeps moving while the main thread builds the scene), with `role="progressbar"`
 * and its aria values; `prefers-reduced-motion` turns the animation and the fade off.
 *
 * Events on the game's bus (`context.events`): `loading:start` `{ reason }`, `loading:progress`
 * `{ reason, progress, phase, label }` and `loading:ready` `{ reason, ms, timedOut, pending }`.
 *
 * @example
 * // config/game.config.json
 * { "loading": { "title": "Mistfen", "background": "#14120f", "tips": ["Press H for help."] } }
 * @example
 * // A module: wait for extra work, or replace the view.
 * setup(context) {
 *     context.loading.Track(fetch("./intro.json"), "Intro");
 *     context.loading.SetView({ mount(root) { ... }, update(state) { ... }, unmount() { ... } });
 * }
 */
/** The phases of a load, in order. */
export const LOADING_PHASES: readonly string[];
/**
 * The progress and settle logic of one load, without a view (pure; the loop feeds it).
 */
export class LoadingTracker {
    /** @param {Object} [options] - `config.loading` values (see `NormalizeLoadingOptions`). */
    constructor(options?: any);
    options: LoadingOptions;
    /**
     * Starts a load. `baseline` is the readiness before it (the level being left): programs and
     * textures count from there, since a context's counters are cumulative.
     * @param {string} [reason="start"] - "start", "scene" or a game's own.
     * @param {Object|null} [baseline=null]
     * @returns {void}
     */
    Begin(reason?: string, baseline?: any | null): void;
    reason: string;
    base: {
        requested: number;
        programsDone: number;
        texturesDone: number;
    };
    assets: {
        loaded: number;
        total: number;
    } | {
        loaded: number;
        total: number;
    };
    assetsDone: boolean;
    sceneBuilt: boolean;
    /** @type {Map<number, string>} */
    tasks: Map<number, string>;
    readiness: {
        ready: boolean;
        programs: {
            requested: number;
            ready: number;
            pending: number;
            failed: number;
        };
        textures: {
            loading: number;
            uploaded: number;
            failed: number;
        };
        frames: number;
    };
    frames: number;
    /** Consecutive settled frames. @type {number} */
    goodFrames: number;
    /** The fastest frame interval with everything ready (ms). @type {number} */
    fastestReadyMs: number;
    /** @type {number|null} */
    lastFrameMs: number | null;
    /** The progress shown so far (it never goes back). @type {number} */
    shown: number;
    settled: boolean;
    /** The asset counts so far (`AssetManager.Progress()`). */
    Assets({ loaded, total }?: {
        loaded?: number;
        total?: number;
    }): void;
    /** The eager assets are loaded (the scene build starts). */
    AssetsDone(): void;
    /** The level's `OnStart` returned: frames count from here. */
    SceneBuilt(): void;
    /** @param {number} id @param {string} label */
    AddTask(id: number, label: string): void;
    /** @param {number} id */
    EndTask(id: number): void;
    /**
     * One drawn frame: its level's readiness and the interval since the previous frame.
     * @param {Object|null|undefined} readiness - `level.readiness`.
     * @param {number|null} frameMs - Null for the first frame (no interval yet).
     * @returns {boolean} True once settled.
     */
    Frame(readiness: any | null | undefined, frameMs: number | null): boolean;
    /** The longest frame interval that counts as settled (ms). */
    FrameLimit(): number;
    /** Each phase's completion, 0..1. */
    get fractions(): {
        assets: number;
        scene: number;
        shaders: number;
        textures: number;
        settle: number;
    };
    /** The phase in progress: the first one not complete ("tasks" while a tracked task waits). */
    get phase(): string;
    /**
     * Overall progress, 0..1: the weighted phases. It never goes back (totals grow while work is
     * discovered) and stays under 1 until the load settles.
     */
    get progress(): number;
    /** What is still pending, for the timeout warning. @returns {string[]} */
    Pending(): string[];
}
/**
 * The default DOM view. A custom view has the same three methods (see `LoadingScreen.SetView`).
 */
export class LoadingView {
    /** @type {HTMLElement|null} */ root: HTMLElement | null;
    /** @type {HTMLElement|null} */ bar: HTMLElement | null;
    /** @type {HTMLElement|null} */ fill: HTMLElement | null;
    /** @type {HTMLElement|null} */ phase: HTMLElement | null;
    /** @type {HTMLElement|null} */ tip: HTMLElement | null;
    /**
     * @param {HTMLElement} container - Where the overlay goes (`document.body`: it covers the page).
     * @param {LoadingScreen} screen
     */
    mount(container: HTMLElement, screen: LoadingScreen): void;
    /** @param {LoadingState} state */
    update(state: LoadingState): void;
    /**
     * Fades out (unless `fadeMs` is 0 or the user prefers reduced motion), then removes the overlay.
     * @param {number} fadeMs
     */
    unmount(fadeMs?: number): void;
}
/**
 * The loading screen of a game session: a `LoadingTracker` fed by the game loop, shown by a view.
 */
export class LoadingScreen {
    /**
     * The screen for a game's configuration (`config.loading`).
     * @param {Object|null} config - Merged game configuration.
     * @param {Object} [host] - See the constructor.
     * @returns {LoadingScreen}
     */
    static FromConfig(config: any | null, host?: any): LoadingScreen;
    /**
     * @param {Object} [options] - `config.loading` values (see `NormalizeLoadingOptions`).
     * @param {Object} [host]
     * @param {{ emit: Function }|null} [host.events] - The game's event bus.
     * @param {HTMLElement|null} [host.container] - Overlay parent (default `document.body`; another
     *   element is covered with `position: absolute`, so it should be positioned).
     * @param {Document|null} [host.document] - Default `globalThis.document`. Without a document the
     *   screen is disabled: headless sessions never hold gameplay for a screen nobody sees.
     * @param {string} [host.title] - Title when `options.title` is empty (the project's name).
     */
    constructor(options?: any, { events, container, document, title }?: {
        events?: {
            emit: Function;
        } | null;
        container?: HTMLElement | null;
        document?: Document | null;
        title?: string;
    });
    options: LoadingOptions;
    enabled: boolean;
    document: Document;
    container: HTMLElement;
    events: {
        emit: Function;
    };
    title: string;
    tracker: LoadingTracker;
    /** @type {{ Progress(): { loaded: number, total: number } }|null} */
    assets: {
        Progress(): {
            loaded: number;
            total: number;
        };
    } | null;
    covering: boolean;
    view: LoadingView | LoadingViewLike;
    customView: LoadingViewLike;
    startedAt: number;
    lastFrameAt: number;
    /** @type {ReturnType<typeof setTimeout>|null} */
    timer: ReturnType<typeof setTimeout> | null;
    /** @type {number|null} */
    ticker: number | null;
    lastEmitted: string;
    tipIndex: number;
    tipAt: number;
    disposed: boolean;
    /** True while the screen covers and gameplay waits for the reveal. */
    get holding(): boolean;
    /** The tracker's overall progress, 0..1. */
    get progress(): number;
    /**
     * A phase's label (`labels` overrides, then the locale's: English or Portuguese).
     * @param {string} phase
     * @returns {string}
     */
    Label(phase: string): string;
    /**
     * Covers the game and starts tracking a load. Does nothing when disabled or already covering.
     * @param {string} [reason="start"]
     * @param {Object|null} [baseline=null] - The readiness before this load (the level left).
     * @returns {boolean} True when it started covering.
     */
    Show(reason?: string, baseline?: any | null): boolean;
    /**
     * The asset store whose eager loads the `assets` phase counts.
     * @param {{ Progress(): { loaded: number, total: number } }|null} assets - An `AssetManager`.
     */
    UseAssets(assets: {
        Progress(): {
            loaded: number;
            total: number;
        };
    } | null): void;
    /** The eager assets are loaded (the scene build comes next). */
    AssetsDone(): void;
    /**
     * The level's `OnStart` returned. A disabled screen announces `loading:ready` here, so hooks
     * on it work either way.
     */
    SceneBuilt(): void;
    /**
     * Keeps the screen up until `promise` settles (e.g. a module's own data or a stream).
     * @template T
     * @param {Promise<T>} promise
     * @param {string} [label="task"]
     * @returns {Promise<T>} The same promise.
     */
    Track<T>(promise: Promise<T>, label?: string): Promise<T>;
    /**
     * Replaces the view: `{ mount(container, screen), update(state), unmount(fadeMs) }`, where
     * `state` is `{ progress, phase, label, reason, title, tip }`. `null` restores the default.
     * @param {LoadingViewLike|null} view
     */
    SetView(view: LoadingViewLike | null): void;
    /**
     * The game loop calls this after each drawn frame (draw and GUI).
     * @param {Object|null} level - The running level (its `readiness`, if any, is read).
     * @param {number} [timestamp] - The frame's time (ms, `requestAnimationFrame`'s).
     * @returns {boolean} True when this frame revealed the game.
     */
    Frame(level: any | null, timestamp?: number): boolean;
    /** Updates the view and emits `loading:progress` when the shown value or phase changes. */
    Refresh(): void;
    /** @returns {LoadingState} */
    State(): LoadingState;
    /**
     * Hides the screen and releases gameplay (the frame that settles calls it; the timeout too).
     * @param {{ timedOut?: boolean }} [options]
     */
    Reveal({ timedOut }?: {
        timedOut?: boolean;
    }): void;
    /** Removes the screen at once (a failed start or frame): the error must not stay hidden. */
    Fail(error: any): void;
    /**
     * Resolves once the view had a chance to paint (two animation frames, or 100 ms in a hidden
     * tab): before a synchronous scene build, so the screen shows what comes.
     * @returns {Promise<void>}
     */
    Paint(): Promise<void>;
    /** Removes the screen and stops its timers. */
    Dispose(): void;
    #private;
}
export type LoadingOptions = {
    enabled: boolean;
    onSceneChange: boolean;
    holdGameplay: boolean;
    settleFrames: number;
    settleFrameMs: number;
    settleRatio: number;
    maxWaitMs: number;
    fadeMs: number;
    title: string;
    logo: string;
    background: string;
    color: string;
    accent: string;
    track: string;
    tips: string[];
    tipIntervalMs: number;
    locale: string;
    labels: Record<string, string>;
    weights: Record<"assets" | "scene" | "shaders" | "textures" | "settle", number>;
};
export type LoadingState = {
    progress: number;
    phase: string;
    label: string;
    reason: string;
    title: string;
    tip: string;
};
export type LoadingViewLike = {
    mount(container: HTMLElement, screen: LoadingScreen): void;
    update(state: LoadingState): void;
    unmount?(fadeMs: number): void;
};
