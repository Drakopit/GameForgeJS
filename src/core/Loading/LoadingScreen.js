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
export const LOADING_PHASES = Object.freeze(["assets", "scene", "shaders", "textures", "settle"]);

const LABELS = Object.freeze({
    en: Object.freeze({ assets: "Loading assets", scene: "Building the scene", shaders: "Compiling shaders", textures: "Uploading textures", settle: "Preparing the first frames", tasks: "Loading", ready: "Ready" }),
    pt: Object.freeze({ assets: "Carregando recursos", scene: "Montando a cena", shaders: "Compilando shaders", textures: "Enviando texturas", settle: "Preparando os primeiros quadros", tasks: "Carregando", ready: "Pronto" }),
});

const DEFAULT_WEIGHTS = Object.freeze({ assets: 0.4, scene: 0.15, shaders: 0.3, textures: 0.1, settle: 0.05 });

const now = () => globalThis.performance?.now?.() ?? Date.now();
/** @type {(value: any, fallback: number, min?: number) => number} */
const finite = (value, fallback, min = 0) => Number.isFinite(value) && value >= min ? value : fallback;
/** @type {(value: number) => number} */
const clamp01 = value => Math.min(1, Math.max(0, value));

/**
 * Normalized `config.loading` values (the defaults are in ConfigDefaults).
 * @param {Object} [options]
 * @returns {LoadingOptions}
 */
export function NormalizeLoadingOptions(options = {}) {
    const o = options && typeof options === "object" ? options : {};
    const weights = { ...DEFAULT_WEIGHTS };
    for (const phase of LOADING_PHASES) if (Number.isFinite(o.weights?.[phase]) && o.weights[phase] >= 0) weights[phase] = o.weights[phase];
    return {
        enabled: o.enabled !== false,
        onSceneChange: o.onSceneChange !== false,
        holdGameplay: o.holdGameplay !== false,
        settleFrames: Math.round(finite(o.settleFrames, 10, 1)),
        settleFrameMs: finite(o.settleFrameMs, 50),
        settleRatio: finite(o.settleRatio, 2, 1),
        maxWaitMs: finite(o.maxWaitMs, 30000, 1),
        fadeMs: finite(o.fadeMs, 300),
        title: typeof o.title === "string" ? o.title : "",
        logo: typeof o.logo === "string" ? o.logo : "",
        background: typeof o.background === "string" && o.background ? o.background : "#0b0d10",
        color: typeof o.color === "string" && o.color ? o.color : "#ece8e1",
        accent: typeof o.accent === "string" && o.accent ? o.accent : "#d9a441",
        track: typeof o.track === "string" && o.track ? o.track : "rgba(255,255,255,0.14)",
        tips: Array.isArray(o.tips) ? o.tips.filter(tip => typeof tip === "string" && tip.trim()) : [],
        tipIntervalMs: finite(o.tipIntervalMs, 6000, 500),
        locale: typeof o.locale === "string" ? o.locale : "",
        labels: o.labels && typeof o.labels === "object" ? { ...o.labels } : {},
        weights,
    };
}

/**
 * What a level reports to the loading screen (`level.readiness`), renderer-agnostic. Missing
 * values count as nothing waiting; a missing readiness counts as ready.
 * @param {Object|null|undefined} readiness
 * @returns {{ ready: boolean, programs: { requested: number, ready: number, pending: number, failed: number }, textures: { loading: number, uploaded: number, failed: number }, frames: number }}
 */
export function NormalizeReadiness(readiness) {
    const r = readiness && typeof readiness === "object" ? readiness : null;
    const count = value => Number.isFinite(value) && value > 0 ? value : 0;
    return {
        ready: r ? r.ready === true : true,
        programs: { requested: count(r?.programs?.requested), ready: count(r?.programs?.ready), pending: count(r?.programs?.pending), failed: count(r?.programs?.failed) },
        textures: { loading: count(r?.textures?.loading), uploaded: count(r?.textures?.uploaded), failed: count(r?.textures?.failed) },
        frames: r ? count(r.frames) : 1,
        /** Views a level still draws behind the screen to compile what they ask for (Level3D: camera shots). */
        warmup: count(r?.warmup?.pending),
    };
}

/**
 * The progress and settle logic of one load, without a view (pure; the loop feeds it).
 */
export class LoadingTracker {
    /** @param {Object} [options] - `config.loading` values (see `NormalizeLoadingOptions`). */
    constructor(options = {}) {
        this.options = NormalizeLoadingOptions(options);
        this.Begin("start");
    }

    /**
     * Starts a load. `baseline` is the readiness before it (the level being left): programs and
     * textures count from there, since a context's counters are cumulative.
     * @param {string} [reason="start"] - "start", "scene" or a game's own.
     * @param {Object|null} [baseline=null]
     * @returns {void}
     */
    Begin(reason = "start", baseline = null) {
        const base = baseline ? NormalizeReadiness(baseline) : null;
        this.reason = reason;
        this.base = {
            requested: base?.programs.requested ?? 0,
            programsDone: base ? base.programs.ready + base.programs.failed : 0,
            texturesDone: base ? base.textures.uploaded + base.textures.failed : 0,
        };
        this.assets = { loaded: 0, total: 0 };
        this.assetsDone = reason !== "start";
        this.sceneBuilt = false;
        /** @type {Map<number, string>} */
        this.tasks = new Map();
        this.readiness = null;
        this.frames = 0;
        /** Consecutive settled frames. @type {number} */
        this.goodFrames = 0;
        /** The fastest frame interval with everything ready (ms). @type {number} */
        this.fastestReadyMs = Infinity;
        /** @type {number|null} */
        this.lastFrameMs = null;
        /** The progress shown so far (it never goes back). @type {number} */
        this.shown = 0;
        this.settled = false;
    }

    /** The asset counts so far (`AssetManager.Progress()`). */
    Assets({ loaded = 0, total = 0 } = {}) {
        this.assets = { loaded: Math.max(0, loaded), total: Math.max(0, total, loaded) };
    }

    /** The eager assets are loaded (the scene build starts). */
    AssetsDone() { this.assetsDone = true; }

    /** The level's `OnStart` returned: frames count from here. */
    SceneBuilt() {
        this.assetsDone = this.sceneBuilt = true;
        this.goodFrames = 0;
        this.settled = false;
    }

    /** @param {number} id @param {string} label */
    AddTask(id, label) { this.tasks.set(id, label); this.goodFrames = 0; }

    /** @param {number} id */
    EndTask(id) { this.tasks.delete(id); }

    /**
     * One drawn frame: its level's readiness and the interval since the previous frame.
     * @param {Object|null|undefined} readiness - `level.readiness`.
     * @param {number|null} frameMs - Null for the first frame (no interval yet).
     * @returns {boolean} True once settled.
     */
    Frame(readiness, frameMs) {
        const r = this.readiness = NormalizeReadiness(readiness);
        if (!this.sceneBuilt) return false;
        this.frames++;
        this.lastFrameMs = Number.isFinite(frameMs) ? frameMs : null;
        const ready = r.ready && r.programs.pending === 0 && this.tasks.size === 0;
        if (ready && this.lastFrameMs !== null) this.fastestReadyMs = Math.min(this.fastestReadyMs, this.lastFrameMs);
        const good = ready && this.lastFrameMs !== null && this.lastFrameMs <= this.FrameLimit();
        this.goodFrames = good ? this.goodFrames + 1 : 0;
        if (this.goodFrames >= this.options.settleFrames) this.settled = true;
        return this.settled;
    }

    /** The longest frame interval that counts as settled (ms). */
    FrameLimit() {
        const relative = Number.isFinite(this.fastestReadyMs) ? this.fastestReadyMs * this.options.settleRatio : 0;
        return Math.max(this.options.settleFrameMs, relative);
    }

    /** Each phase's completion, 0..1. */
    get fractions() {
        const r = this.readiness;
        const drawn = this.sceneBuilt && this.frames > 0;
        let shaders = 0, textures = 0;
        if (r && drawn) {
            const p = r.programs;
            const requested = p.requested >= this.base.requested ? p.requested - this.base.requested : p.requested;
            const doneRaw = p.ready + p.failed;
            const done = doneRaw >= this.base.programsDone ? doneRaw - this.base.programsDone : doneRaw;
            shaders = p.pending === 0 ? 1 : requested > 0 ? clamp01(done / requested) : 0;
            const t = r.textures;
            const uploadedRaw = t.uploaded + t.failed;
            const uploaded = uploadedRaw >= this.base.texturesDone ? uploadedRaw - this.base.texturesDone : uploadedRaw;
            textures = t.loading === 0 ? 1 : clamp01(uploaded / (uploaded + t.loading));
        }
        const assets = this.assetsDone ? 1 : this.assets.total > 0 ? clamp01(this.assets.loaded / this.assets.total) : 0;
        return {
            assets,
            scene: this.sceneBuilt ? 1 : 0,
            shaders,
            textures,
            settle: this.settled ? 1 : clamp01(this.goodFrames / this.options.settleFrames),
        };
    }

    /** The phase in progress: the first one not complete ("tasks" while a tracked task waits). */
    get phase() {
        if (this.settled) return "ready";
        // Built, not drawn yet: what comes is the first frame (whatever it will ask for).
        if (this.sceneBuilt && this.frames === 0 && !this.tasks.size) return "settle";
        const fractions = this.fractions;
        for (const phase of LOADING_PHASES) {
            if (phase === "settle" && this.tasks.size) return "tasks";
            if (fractions[phase] < 1) return phase;
        }
        return "settle";
    }

    /**
     * Overall progress, 0..1: the weighted phases. It never goes back (totals grow while work is
     * discovered) and stays under 1 until the load settles.
     */
    get progress() {
        if (this.settled) return this.shown = 1;
        const { weights } = this.options;
        const fractions = this.fractions;
        let sum = 0, total = 0;
        for (const phase of LOADING_PHASES) { sum += weights[phase] * fractions[phase]; total += weights[phase]; }
        const value = total > 0 ? Math.min(0.99, sum / total) : 0;
        return this.shown = Math.max(this.shown, value);
    }

    /** What is still pending, for the timeout warning. @returns {string[]} */
    Pending() {
        const pending = [];
        if (!this.assetsDone) pending.push(`assets ${this.assets.loaded}/${this.assets.total}`);
        if (!this.sceneBuilt) pending.push("scene build");
        const r = this.readiness;
        if (this.sceneBuilt && this.frames === 0) pending.push("no frame drawn");
        if (r && this.sceneBuilt) {
            if (r.programs.pending) pending.push(`${r.programs.pending} shader programs linking`);
            if (r.textures.loading) pending.push(`${r.textures.loading} textures loading`);
            if (r.warmup) pending.push(`${r.warmup} camera views warming up`);
            if (!r.ready && !r.programs.pending && !r.textures.loading && !r.warmup) pending.push("renderer not ready (draws or passes skipped)");
        }
        for (const label of this.tasks.values()) pending.push(`task "${label}"`);
        if (this.sceneBuilt && this.frames && !pending.length && !this.settled) {
            pending.push(`frames not steady (last ${this.lastFrameMs === null ? "?" : this.lastFrameMs.toFixed(1)} ms, limit ${this.FrameLimit().toFixed(1)} ms, ${this.goodFrames}/${this.options.settleFrames} steady)`);
        }
        return pending;
    }
}

const STYLE_ID = "gameforge-loading-style";
const STYLE = `
.gf-loading{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;
background:var(--gf-loading-bg);color:var(--gf-loading-color);font:500 16px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;
opacity:1;transition:opacity var(--gf-loading-fade) ease;user-select:none;cursor:progress}
.gf-loading.gf-loading-inset{position:absolute}
.gf-loading.gf-loading-out{opacity:0;pointer-events:none}
.gf-loading-logo{max-width:min(40vw,320px);max-height:28vh;object-fit:contain}
.gf-loading-title{margin:0;font-size:clamp(20px,3.2vw,34px);font-weight:600;letter-spacing:.02em;text-align:center}
.gf-loading-bar{position:relative;width:min(70vw,440px);height:6px;border-radius:3px;overflow:hidden;background:var(--gf-loading-track)}
.gf-loading-fill{position:absolute;inset:0;transform-origin:0 50%;transform:scaleX(0);background:var(--gf-loading-accent);transition:transform .25s ease-out}
.gf-loading-shine{position:absolute;inset:0;width:30%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent);
animation:gf-loading-shine 1.4s linear infinite;will-change:transform}
@keyframes gf-loading-shine{from{transform:translateX(-100%)}to{transform:translateX(340%)}}
.gf-loading-phase{margin:0;font-size:14px;opacity:.8;min-height:1.4em}
.gf-loading-tip{margin:0;max-width:min(80vw,560px);font-size:14px;opacity:.65;text-align:center;min-height:1.4em}
@media (prefers-reduced-motion: reduce){.gf-loading,.gf-loading-fill{transition:none}.gf-loading-shine{animation:none;display:none}}
`;

/**
 * The default DOM view. A custom view has the same three methods (see `LoadingScreen.SetView`).
 */
export class LoadingView {
    constructor() {
        /** @type {HTMLElement|null} */ this.root = null;
        /** @type {HTMLElement|null} */ this.bar = null;
        /** @type {HTMLElement|null} */ this.fill = null;
        /** @type {HTMLElement|null} */ this.phase = null;
        /** @type {HTMLElement|null} */ this.tip = null;
    }

    /**
     * @param {HTMLElement} container - Where the overlay goes (`document.body`: it covers the page).
     * @param {LoadingScreen} screen
     */
    mount(container, screen) {
        const doc = container.ownerDocument ?? globalThis.document;
        const { options } = screen;
        if (!doc.getElementById?.(STYLE_ID)) {
            const style = doc.createElement("style");
            style.id = STYLE_ID;
            style.textContent = STYLE;
            (doc.head ?? container).appendChild(style);
        }
        const element = (tag, className, parent) => {
            const node = doc.createElement(tag);
            node.className = className;
            parent?.appendChild(node);
            return node;
        };
        const root = this.root = element("div", "gf-loading");
        if (container !== doc.body) root.classList.add("gf-loading-inset");
        root.setAttribute("aria-busy", "true");
        root.style.setProperty("--gf-loading-bg", options.background);
        root.style.setProperty("--gf-loading-color", options.color);
        root.style.setProperty("--gf-loading-accent", options.accent);
        root.style.setProperty("--gf-loading-track", options.track);
        root.style.setProperty("--gf-loading-fade", `${options.fadeMs}ms`);
        if (options.logo) {
            const logo = element("img", "gf-loading-logo", root);
            logo.setAttribute("alt", "");
            logo.setAttribute("src", options.logo);
        }
        if (screen.title) element("h1", "gf-loading-title", root).textContent = screen.title;
        const bar = this.bar = element("div", "gf-loading-bar", root);
        bar.setAttribute("role", "progressbar");
        bar.setAttribute("aria-valuemin", "0");
        bar.setAttribute("aria-valuemax", "100");
        bar.setAttribute("aria-valuenow", "0");
        bar.setAttribute("aria-label", screen.title || screen.Label("tasks"));
        this.fill = element("div", "gf-loading-fill", bar);
        element("div", "gf-loading-shine", bar);
        this.phase = element("p", "gf-loading-phase", root);
        this.phase.setAttribute("aria-hidden", "true");
        this.tip = element("p", "gf-loading-tip", root);
        this.tip.setAttribute("aria-live", "polite");
        container.appendChild(root);
    }

    /** @param {LoadingState} state */
    update(state) {
        const percent = Math.round(state.progress * 100);
        this.fill.style.transform = `scaleX(${state.progress.toFixed(4)})`;
        if (this.bar.getAttribute("aria-valuenow") !== String(percent)) {
            this.bar.setAttribute("aria-valuenow", String(percent));
            this.bar.setAttribute("aria-valuetext", `${state.label} ${percent}%`);
        }
        if (this.phase.textContent !== state.label) this.phase.textContent = state.label;
        if (this.tip.textContent !== state.tip) this.tip.textContent = state.tip;
    }

    /**
     * Fades out (unless `fadeMs` is 0 or the user prefers reduced motion), then removes the overlay.
     * @param {number} fadeMs
     */
    unmount(fadeMs = 0) {
        const root = this.root;
        if (!root) return;
        this.root = null;
        root.setAttribute("aria-busy", "false");
        const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
        if (!fadeMs || reduced) { root.remove(); return; }
        root.classList.add("gf-loading-out");
        setTimeout(() => root.remove(), fadeMs);
    }
}

let taskIds = 0;

/**
 * The loading screen of a game session: a `LoadingTracker` fed by the game loop, shown by a view.
 */
export class LoadingScreen {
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
    constructor(options = {}, { events = null, container = null, document = globalThis.document ?? null, title = "" } = {}) {
        this.options = NormalizeLoadingOptions(options);
        this.enabled = this.options.enabled && Boolean(document);
        this.document = document;
        this.container = container;
        this.events = events;
        this.title = this.options.title || title || "";
        this.tracker = new LoadingTracker(this.options);
        /** @type {{ Progress(): { loaded: number, total: number } }|null} */
        this.assets = null;
        this.covering = false;
        this.view = null;
        this.customView = null;
        this.startedAt = 0;
        this.lastFrameAt = null;
        /** @type {ReturnType<typeof setTimeout>|null} */
        this.timer = null;
        /** @type {number|null} */
        this.ticker = null;
        this.lastEmitted = "";
        this.tipIndex = 0;
        this.tipAt = 0;
        this.disposed = false;
    }

    /**
     * The screen for a game's configuration (`config.loading`).
     * @param {Object|null} config - Merged game configuration.
     * @param {Object} [host] - See the constructor.
     * @returns {LoadingScreen}
     */
    static FromConfig(config, host = {}) {
        return new LoadingScreen(config?.loading ?? {}, { title: config?.window?.title || config?.project?.name || "", ...host });
    }

    /** True while the screen covers and gameplay waits for the reveal. */
    get holding() { return this.covering && this.options.holdGameplay; }

    /** The tracker's overall progress, 0..1. */
    get progress() { return this.tracker.progress; }

    /**
     * A phase's label (`labels` overrides, then the locale's: English or Portuguese).
     * @param {string} phase
     * @returns {string}
     */
    Label(phase) {
        const custom = this.options.labels[phase];
        if (typeof custom === "string") return custom;
        const locale = (this.options.locale || this.document?.documentElement?.lang || globalThis.navigator?.language || "en").toLowerCase();
        return (locale.startsWith("pt") ? LABELS.pt : LABELS.en)[phase] ?? phase;
    }

    /**
     * Covers the game and starts tracking a load. Does nothing when disabled or already covering.
     * @param {string} [reason="start"]
     * @param {Object|null} [baseline=null] - The readiness before this load (the level left).
     * @returns {boolean} True when it started covering.
     */
    Show(reason = "start", baseline = null) {
        if (!this.enabled || this.disposed || this.covering) return false;
        this.tracker.Begin(reason, baseline);
        this.covering = true;
        this.startedAt = now();
        this.lastFrameAt = null;
        this.lastEmitted = "";
        this.tipIndex = 0;
        this.tipAt = this.startedAt;
        this.#mountView();
        this.timer = setTimeout(() => this.#timeout(), this.options.maxWaitMs);
        this.events?.emit("loading:start", { reason });
        this.Refresh();
        this.#tick();
        return true;
    }

    /**
     * The asset store whose eager loads the `assets` phase counts.
     * @param {{ Progress(): { loaded: number, total: number } }|null} assets - An `AssetManager`.
     */
    UseAssets(assets) { this.assets = assets ?? null; this.Refresh(); }

    /** The eager assets are loaded (the scene build comes next). */
    AssetsDone() { this.tracker.AssetsDone(); this.Refresh(); }

    /**
     * The level's `OnStart` returned. A disabled screen announces `loading:ready` here, so hooks
     * on it work either way.
     */
    SceneBuilt() {
        this.lastFrameAt = null;
        if (this.covering) { this.tracker.SceneBuilt(); this.Refresh(); return; }
        if (!this.enabled) this.events?.emit("loading:ready", { reason: this.tracker.reason, ms: 0, timedOut: false, pending: [], disabled: true });
    }

    /**
     * Keeps the screen up until `promise` settles (e.g. a module's own data or a stream).
     * @template T
     * @param {Promise<T>} promise
     * @param {string} [label="task"]
     * @returns {Promise<T>} The same promise.
     */
    Track(promise, label = "task") {
        if (!this.covering) return promise;
        const id = ++taskIds;
        this.tracker.AddTask(id, label);
        const end = () => { this.tracker.EndTask(id); this.Refresh(); };
        Promise.resolve(promise).then(end, end);
        this.Refresh();
        return promise;
    }

    /**
     * Replaces the view: `{ mount(container, screen), update(state), unmount(fadeMs) }`, where
     * `state` is `{ progress, phase, label, reason, title, tip }`. `null` restores the default.
     * @param {LoadingViewLike|null} view
     */
    SetView(view) {
        if (view && (typeof view.mount !== "function" || typeof view.update !== "function")) throw new TypeError("A loading view needs mount() and update().");
        this.customView = view ?? null;
        if (this.covering) { this.view?.unmount?.(0); this.view = null; this.#mountView(); this.Refresh(); }
    }

    /**
     * The game loop calls this after each drawn frame (draw and GUI).
     * @param {Object|null} level - The running level (its `readiness`, if any, is read).
     * @param {number} [timestamp] - The frame's time (ms, `requestAnimationFrame`'s).
     * @returns {boolean} True when this frame revealed the game.
     */
    Frame(level, timestamp = now()) {
        if (!this.covering) return false;
        const frameMs = this.lastFrameAt === null ? null : timestamp - this.lastFrameAt;
        this.lastFrameAt = timestamp;
        const settled = this.tracker.Frame(level?.readiness, frameMs);
        this.Refresh();
        if (!settled) return false;
        this.Reveal();
        return true;
    }

    /** Updates the view and emits `loading:progress` when the shown value or phase changes. */
    Refresh() {
        if (!this.covering) return;
        if (this.assets?.Progress && !this.tracker.assetsDone) this.tracker.Assets(this.assets.Progress());
        const state = this.State();
        this.view?.update(state);
        const key = `${state.phase}:${Math.round(state.progress * 1000)}`;
        if (key !== this.lastEmitted) {
            this.lastEmitted = key;
            this.events?.emit("loading:progress", { reason: state.reason, progress: state.progress, phase: state.phase, label: state.label });
        }
    }

    /** @returns {LoadingState} */
    State() {
        const tracker = this.tracker;
        const phase = tracker.phase;
        const tips = this.options.tips;
        const at = now();
        if (tips.length > 1 && at - this.tipAt >= this.options.tipIntervalMs) { this.tipIndex = (this.tipIndex + 1) % tips.length; this.tipAt = at; }
        let label = this.Label(phase);
        if (phase === "tasks") label = `${label}: ${[...tracker.tasks.values()].join(", ")}`;
        return { progress: tracker.progress, phase, label, reason: tracker.reason, title: this.title, tip: tips[this.tipIndex] ?? "" };
    }

    /**
     * Hides the screen and releases gameplay (the frame that settles calls it; the timeout too).
     * @param {{ timedOut?: boolean }} [options]
     */
    Reveal({ timedOut = false } = {}) {
        if (!this.covering) return;
        const tracker = this.tracker;
        const pending = timedOut ? tracker.Pending() : [];
        if (!timedOut) tracker.settled = true;
        this.view?.update(this.State());
        this.covering = false;
        this.#stopTimers();
        this.view?.unmount?.(this.options.fadeMs);
        this.view = null;
        const ms = now() - this.startedAt;
        if (timedOut) {
            console.warn(`GameForgeJS loading screen: revealed after ${Math.round(ms)} ms (maxWaitMs) with work still pending: ${pending.join("; ") || "nothing reported"}.`);
        }
        this.events?.emit("loading:ready", { reason: tracker.reason, ms, timedOut, pending });
    }

    /** Removes the screen at once (a failed start or frame): the error must not stay hidden. */
    Fail(error) {
        if (!this.covering) return;
        this.covering = false;
        this.#stopTimers();
        this.view?.unmount?.(0);
        this.view = null;
        this.events?.emit("loading:ready", { reason: this.tracker.reason, ms: now() - this.startedAt, timedOut: false, pending: this.tracker.Pending(), error });
    }

    /**
     * Resolves once the view had a chance to paint (two animation frames, or 100 ms in a hidden
     * tab): before a synchronous scene build, so the screen shows what comes.
     * @returns {Promise<void>}
     */
    Paint() {
        if (!this.covering || !this.view) return Promise.resolve();
        const raf = globalThis.requestAnimationFrame;
        return new Promise(resolve => {
            const timer = setTimeout(resolve, 100);
            if (typeof raf !== "function") return;
            raf(() => raf(() => { clearTimeout(timer); resolve(); }));
        });
    }

    /** Removes the screen and stops its timers. */
    Dispose() {
        this.disposed = true;
        this.covering = false;
        this.#stopTimers();
        this.view?.unmount?.(0);
        this.view = null;
    }

    #mountView() {
        if (!this.document) return;
        const container = this.container ?? this.document.body;
        if (!container) return;
        const view = this.customView ?? new LoadingView();
        view.mount(container, this);
        this.view = view;
    }

    #tick() {
        const raf = globalThis.requestAnimationFrame;
        if (!this.covering || typeof raf !== "function") return;
        // Between the loop's frames (and before the loop starts): asset counts and tips.
        this.ticker = raf(() => { this.ticker = null; this.Refresh(); this.#tick(); });
    }

    #timeout() {
        this.timer = null;
        if (this.covering) this.Reveal({ timedOut: true });
    }

    #stopTimers() {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        if (this.ticker !== null) globalThis.cancelAnimationFrame?.(this.ticker);
        this.ticker = null;
    }
}

/**
 * @typedef {{
 *   enabled: boolean, onSceneChange: boolean, holdGameplay: boolean,
 *   settleFrames: number, settleFrameMs: number, settleRatio: number, maxWaitMs: number, fadeMs: number,
 *   title: string, logo: string, background: string, color: string, accent: string, track: string,
 *   tips: string[], tipIntervalMs: number, locale: string, labels: Record<string, string>,
 *   weights: Record<"assets" | "scene" | "shaders" | "textures" | "settle", number>,
 * }} LoadingOptions
 * @typedef {{ progress: number, phase: string, label: string, reason: string, title: string, tip: string }} LoadingState
 * @typedef {{ mount(container: HTMLElement, screen: LoadingScreen): void, update(state: LoadingState): void, unmount?(fadeMs: number): void }} LoadingViewLike
 */
