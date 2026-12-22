export function createGame(options: any): Game;
export { resolveModules } from "./ModuleGraph.js";
/**
 * Services and data shared with levels and modules during one game session.
 * @typedef {Object} GameContext
 * @property {Game} game - The owning game session.
 * @property {HTMLCanvasElement|null} canvas - Canvas passed to the constructor, if any.
 * @property {Object} config - Defaults merged with the game configuration.
 * @property {EventEmitter} events - Session event bus.
 * @property {AssetManager} assets - Session asset store (images, audio, shaders, models, jsons).
 * @property {Map<string, *>} services - Services registered by modules (e.g. "audio").
 * @property {(cleanup: Function) => Function} onDispose - Registers a cleanup that runs on dispose().
 * @property {(type: string, loader: Function) => Function} registerAssetLoader - Adds a custom asset loader.
 * @property {LoadingScreen} [loading] - The loading screen (`config.loading`), set when the game starts.
 */
/**
 * An independent game session. Browser services are created by optional modules.
 * start() is idempotent, stop() pauses, and dispose() permanently releases resources.
 * The loading screen (`config.loading`, see `LoadingScreen`) covers the canvas's parent element
 * (the page without a canvas) from the start until the first scene is ready to play.
 */
export class Game {
    constructor({ canvas, config, configPath, manifestPath, levels, modules, beforeStart, fixedStep, importScript, requestFrame, cancelFrame, }?: {
        canvas?: any;
        config?: {};
        configPath?: any;
        manifestPath?: any;
        levels?: any[];
        modules?: any[];
        beforeStart?: any;
        fixedStep?: any;
        importScript?: any;
        requestFrame?: (callback: any) => number;
        cancelFrame?: (id: any) => void;
    });
    state: string;
    levels: any[];
    currentIndex: number;
    modules: any[];
    configPath: any;
    manifestPath: any;
    beforeStart: any;
    /** Imports a project file by its project-relative path: the scenes' scripts (SceneScripts.Load). */
    importScript: any;
    /** The `fixedStep` option (null: `config.time.fixedStep`, 1/60 s by default). */
    fixedStepOption: any;
    requestFrame: (callback: any) => number;
    cancelFrame: (id: any) => void;
    frameId: number;
    lastTime: any;
    /**
     * Fixed steps (`config.time`: fixedStep, maxDeltaTime, maxFixedSteps, fixedStepBudgetMs;
     * the `fixedStep` option wins). Rebuilt from the configuration when the game starts.
     * @type {FixedStepClock}
     */
    clock: FixedStepClock;
    timeScale: number;
    hitStopRemaining: number;
    cleanups: any[];
    initialized: boolean;
    startedLevels: Set<any>;
    startPromise: any;
    disposePromise: Promise<void>;
    stopRequested: boolean;
    disposing: boolean;
    /** @type {GameContext} */
    context: GameContext;
    events: EventEmitter;
    /** Scene switching (`context.scenes`): load registered levels by name or index. */
    scenes: SceneManager;
    tick: (timestamp: any) => Promise<void>;
    /** @type {LoadingScreen|null} Created when the game starts (`context.loading`). */
    loading: LoadingScreen | null;
    get currentLevel(): any;
    /**
     * Loads a registered scene (level) by name or index at the start of the next frame.
     * @see SceneManager#Load
     */
    loadScene(target: any, params: any): any;
    start(): any;
    startInternal(): Promise<this>;
    /** "Stats for Nerds" HUD: debug.statsKey (F3) toggles it; debug.stats shows it at start. */
    installStats(): void;
    enterLevel(): void;
    /** Seconds per fixed step (the clock's). */
    get fixedStep(): number;
    frame(timestamp: any): Promise<void>;
    pendingDraw: any;
    stop(): this;
    hitStop(seconds?: number): void;
    dispose(): Promise<void>;
    releaseResources(): Promise<any[]>;
}
/**
 * Services and data shared with levels and modules during one game session.
 */
export type GameContext = {
    /**
     * - The owning game session.
     */
    game: Game;
    /**
     * - Canvas passed to the constructor, if any.
     */
    canvas: HTMLCanvasElement | null;
    /**
     * - Defaults merged with the game configuration.
     */
    config: any;
    /**
     * - Session event bus.
     */
    events: EventEmitter;
    /**
     * - Session asset store (images, audio, shaders, models, jsons).
     */
    assets: AssetManager;
    /**
     * - Services registered by modules (e.g. "audio").
     */
    services: Map<string, any>;
    /**
     * - Registers a cleanup that runs on dispose().
     */
    onDispose: (cleanup: Function) => Function;
    /**
     * - Adds a custom asset loader.
     */
    registerAssetLoader: (type: string, loader: Function) => Function;
    /**
     * - The loading screen (`config.loading`), set when the game starts.
     */
    loading?: LoadingScreen;
};
import { FixedStepClock } from "./FixedStepClock.js";
import { EventEmitter } from "./EventEmitter.js";
import { SceneManager } from "./Scene/SceneManager.js";
import { LoadingScreen } from "./Loading/LoadingScreen.js";
import { AssetManager } from "./Assets/AssetManager.js";
