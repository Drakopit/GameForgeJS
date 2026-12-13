/**
 * One compiled `on` entry.
 * @typedef {Object} SceneEventHandler
 * @property {Record<string, any>} node - The node whose component holds it.
 * @property {string} component - The component's name.
 * @property {number} index - Its index in the `on` list.
 * @property {string} path - Where it is in the scene, for messages (`nodes["gate"].components.Trigger.on[1]`).
 * @property {string} event
 * @property {string} action
 * @property {string|null} target - Target node id (null: the node itself, or an action without target).
 * @property {Record<string, any>} params - The action's params over its defaults.
 * @property {number} delay - Seconds of game time before it runs.
 */
/**
 * An event being delivered.
 * @typedef {{ node: Record<string, any>, name: string, source: string|null, payload: Record<string, any> }} SceneEvent
 */
/**
 * One action run, as `SceneEvents.log` records it.
 * @typedef {{ time: number, event: string, node: string, source: string|null, action: string, target: string|null }} SceneEventLogEntry
 */
/** A problem found in an `on` list or while running one. @typedef {{ path: string, message: string }} SceneEventIssue */
/**
 * The Event → Action runtime of a scene: the `on` lists of every node's components (see
 * `SceneActions`), compiled once, and the events that run them. Events are delivered to a node
 * (`Send`, or `Emit` from a component or game code); each handler of that node whose `event`
 * matches runs its action, in a fixed order: scene node order, then the node's component order,
 * then list order. Events sent while others are being delivered (`sendEvent`) are queued and
 * delivered after them, first in first out, so a chain never recurses; `delay` counts game time
 * (`OnUpdate`), never the wall clock. The same scene and the same updates give the same actions.
 *
 * Every node with handlers receives `start` once, when the runtime starts (`OnStart`). A node
 * disabled by `setEnabled` ignores the events sent to it until enabled again.
 *
 * An unknown action, a missing target or a malformed entry is reported with its path
 * (`issues`, and a console warning) and that entry is skipped; `strict: true` throws instead.
 * `SceneSystems.Attach` creates this as `systems.events`, so `Level3D.BuildFromScene` and the
 * 2D scenes run it.
 *
 * @example
 * const { systems } = this.BuildFromScene("track");
 * systems.events.Emit("checkpoint_1", "enter", { other: "car" });   // what a Trigger sends
 * systems.events.On("finish", "enter", () => this.EndRace());
 */
export class SceneEvents {
    /** The event every node with handlers receives when the runtime starts. */
    static START: string;
    /** Most events delivered in one dispatch: more means an event loop (reported, the rest dropped). */
    static MAX_EVENTS: number;
    /**
     * Compiles a scene's `on` lists without running anything (an editor's validation).
     * @param {SceneDocument|Object} document
     * @returns {{ handlers: Map<string, SceneEventHandler[]>, issues: SceneEventIssue[] }}
     *   Handlers by node id (only the valid entries) and every problem found.
     */
    static Compile(document: SceneDocument | any): {
        handlers: Map<string, SceneEventHandler[]>;
        issues: SceneEventIssue[];
    };
    /**
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {SceneEventsOptions} [options]
     */
    static Attach(document: SceneDocument | any, options?: SceneEventsOptions): SceneEvents;
    /**
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {SceneEventsOptions} [options]
     */
    constructor(document: SceneDocument | any, { systems, target, level, strict, log, name }?: SceneEventsOptions);
    name: string;
    document: SceneDocument;
    /** The nodes' runtime systems (`SceneSystems.Attach`'s set), read by the actions. */
    systems: any;
    /** A node's runtime object (meshes to hide on `setEnabled`). */
    target: (node: any) => any;
    /** The level `loadScene` switches from (set by `Level.AddEntity` too). */
    level: any;
    strict: boolean;
    /** Game time in seconds: the sum of `OnUpdate` steps. */
    time: number;
    /** @type {SceneEventLogEntry[]|null} Every action run, in order (with `log: true`). */
    log: SceneEventLogEntry[] | null;
    /** @type {Map<string, SceneEventHandler[]>} Handlers by node id. */
    handlers: Map<string, SceneEventHandler[]>;
    /** @type {SceneEventIssue[]} Problems found in the `on` lists and while running them. */
    issues: SceneEventIssue[];
    /** Whether any node has handlers. */
    get active(): boolean;
    /** A node's handlers (by id or name), in run order. @param {string} id @returns {SceneEventHandler[]} */
    Handlers(id: string): SceneEventHandler[];
    /**
     * Sends an event to a node from code or a component (e.g. a Trigger's `enter`).
     * @param {string} node - Node id or name.
     * @param {string} event
     * @param {Record<string, any>} [payload]
     */
    Emit(node: string, event: string, payload?: Record<string, any>): void;
    /**
     * Sends an event to a node: queued, and delivered now unless another is being delivered.
     * @param {string} node - Node id or name.
     * @param {string} event
     * @param {Record<string, any>} [payload]
     * @param {string|null} [source] - The sending node's id (null: code).
     */
    Send(node: string, event: string, payload?: Record<string, any>, source?: string | null): void;
    /**
     * Listens to the events a node receives (after its `on` handlers).
     * @param {string} node - Node id or name.
     * @param {string} event
     * @param {(event: SceneEvent, events: SceneEvents) => void} listener
     * @returns {() => void} Stops listening.
     */
    On(node: string, event: string, listener: (event: SceneEvent, events: SceneEvents) => void): () => void;
    /**
     * Runs `run` after `delay` seconds of game time (same due time: in the order scheduled).
     * @param {number} delay @param {() => void} run
     */
    Schedule(delay: number, run: () => void): void;
    /** Whether a node receives events (not disabled by `setEnabled`). @param {string} id */
    IsEnabled(id: string): boolean;
    /**
     * Enables or disables a node: a disabled node ignores events, its meshes and UI are hidden and
     * its effects and audio stop; enabling shows them again (effects and audio stay stopped).
     * @param {string} id - Node id or name. @param {boolean} enabled
     */
    SetEnabled(id: string, enabled: boolean): void;
    /**
     * The runtime `UIElement` of a `UIElement` node (from its `UICanvas` ancestor's canvas), or null.
     * @param {string} id - Node id or name.
     */
    UIElement(id: string): any;
    /**
     * Shows `text` on an element, hidden again after `duration` seconds of game time (0: kept).
     * @param {any} element - A `UIElement`. @param {string} text @param {number} [duration]
     */
    ShowText(element: any, text: string, duration?: number): void;
    /** Sends `start` to every node with handlers or listeners, once. */
    Start(): void;
    OnStart(): void;
    /** Advances the game clock and runs the delayed actions that are due. @param {number} dt - Seconds. */
    OnUpdate(dt?: number): void;
    OnDestroy(): void;
    #private;
}
/**
 * One compiled `on` entry.
 */
export type SceneEventHandler = {
    /**
     * - The node whose component holds it.
     */
    node: Record<string, any>;
    /**
     * - The component's name.
     */
    component: string;
    /**
     * - Its index in the `on` list.
     */
    index: number;
    /**
     * - Where it is in the scene, for messages (`nodes["gate"].components.Trigger.on[1]`).
     */
    path: string;
    event: string;
    action: string;
    /**
     * - Target node id (null: the node itself, or an action without target).
     */
    target: string | null;
    /**
     * - The action's params over its defaults.
     */
    params: Record<string, any>;
    /**
     * - Seconds of game time before it runs.
     */
    delay: number;
};
/**
 * An event being delivered.
 */
export type SceneEvent = {
    node: Record<string, any>;
    name: string;
    source: string | null;
    payload: Record<string, any>;
};
/**
 * One action run, as `SceneEvents.log` records it.
 */
export type SceneEventLogEntry = {
    time: number;
    event: string;
    node: string;
    source: string | null;
    action: string;
    target: string | null;
};
/**
 * A problem found in an `on` list or while running one.
 */
export type SceneEventIssue = {
    path: string;
    message: string;
};
export type SceneEventsOptions = {
    /**
     * - The nodes' runtime systems (`SceneSystems.Attach`'s set: `Find(id)`).
     */
    systems?: any;
    /**
     * - A node's runtime object (its meshes are hidden by `setEnabled`).
     */
    target?: ((node: any) => any) | null;
    /**
     * - The level `loadScene` switches from.
     */
    level?: any;
    /**
     * - Throw on any problem instead of reporting it and skipping.
     */
    strict?: boolean;
    /**
     * - Record every action run in `log`.
     */
    log?: boolean;
    /**
     * - Entity name.
     */
    name?: string;
};
import { SceneDocument } from "./SceneDocument.js";
