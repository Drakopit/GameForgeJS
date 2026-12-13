/**
 * What an action's `run` receives (see `SceneActions.Register`).
 * @typedef {Object} SceneActionContext
 * @property {SceneEvents} events - The runtime running the action (`Send`, `SetEnabled`, `Schedule`, ...).
 * @property {Record<string, any>} node - The scene node whose `on` list holds the handler.
 * @property {Record<string, any>|null} target - The handler's target node (the node itself when
 *   `target` is empty); null for actions with `target: "none"`.
 * @property {{ name: string, source: string|null, payload: Record<string, any> }} event - The event
 *   that ran the handler: its name, the id of the node that sent it (null from code) and its payload.
 * @property {Record<string, any>} systems - The target node's runtime systems (`SceneSystems`
 *   `Find`: `effect`, `emitter`, `audio`, `canvas`, `animation`); empty without them.
 * @property {any} level - The level the scene runs in (null outside one).
 * @property {number} time - The runtime's game clock (seconds of `OnUpdate`, never wall-clock).
 */
/**
 * An action as registered: the schema an editor builds the handler's `params` form from, plus `run`.
 * @typedef {Object} SceneActionDefinition
 * @property {string} label - Menu label.
 * @property {string} [description] - One line for tooltips.
 * @property {"node"|"none"} [target] - `node` (default): the action acts on a node, `target`
 *   (empty: the handler's own node); `none`: it ignores `target` (e.g. `loadScene`).
 * @property {readonly any[]} [fields] - The `params` fields, in the `SceneComponents` field format.
 * @property {(params: Record<string, any>) => (string|null)} [validate] - Extra check of the
 *   resolved params; returns a message for an invalid value, or null.
 * @property {(context: SceneActionContext, params: Record<string, any>) => void} run - Runs the action
 *   with its resolved params; throws (with a plain message) when it cannot act on its target.
 */
/**
 * The registry of declarative actions a scene's Event → Action handlers run (`on` lists, run by
 * `SceneEvents`). Each action is a name, a schema (`label`, `description`, `target`, `fields` in
 * the `SceneComponents` field format, so an editor builds its form with no code of its own) and a
 * `run(context, params)`. Games and plugins add their own with `Register`.
 *
 * Any component of a node may carry an `on` list; each entry runs one action when the node
 * receives an event, in list order:
 *
 * ```json
 * "components": { "Trigger": { "shape": "box", "on": [
 *     { "event": "enter", "action": "playAudio", "target": "chime" },
 *     { "event": "enter", "action": "showText", "target": "hud_msg", "params": { "text": "Checkpoint!", "duration": 2 } },
 *     { "event": "enter", "action": "setEnabled", "params": { "enabled": false } },
 *     { "event": "enter", "action": "sendEvent", "target": "gate", "params": { "event": "open" }, "delay": 0.5 }
 * ] } }
 * ```
 *
 * `event`: the event name (`start` is sent to every node when the scene starts; components send
 * their own, e.g. a Trigger's `enter`); `action`: a registered name; `target`: a node id or name
 * (empty: the node itself); `params`: the action's fields (missing ones are their defaults);
 * `delay`: seconds of game time before it runs (0: at once).
 *
 * Built in: `sendEvent`, `playVfx`, `playAudio`, `showText`, `setEnabled`, `loadScene`.
 *
 * @example
 * SceneActions.Register("addScore", {
 *     label: "Add score", target: "none",
 *     fields: [{ key: "points", type: "number", min: 0, step: 1, default: 1 }],
 *     run: ({ level }, { points }) => { level.score += points; },
 * });
 */
export class SceneActions {
    /** The key of the handler list on any component (`node.components.<Name>.on`). */
    static ON_KEY: string;
    /**
     * The fields of one `on` entry, in the `SceneComponents` format. `action` lists the registered
     * names when read through `HandlerSchema()`; `params` is the action's own fields (`Schema`).
     */
    static HANDLER_FIELDS: readonly Readonly<Record<string, any>>[];
    /**
     * Adds an action. Names are letters, digits, `_`, `.`, `:` or `-`, starting with a letter.
     * @param {string} name
     * @param {SceneActionDefinition} definition
     * @param {{ replace?: boolean }} [options] - `replace`: overwrite an action of the same name.
     * @throws {TypeError} For an invalid name or definition, or a name already taken.
     */
    static Register(name: string, definition: SceneActionDefinition, { replace }?: {
        replace?: boolean;
    }): void;
    /** Removes an action (a game's or plugin's); returns whether it existed. @param {string} name */
    static Unregister(name: string): boolean;
    /** Registered action names, built-ins first, then in registration order. */
    static Names(): string[];
    /** @param {string} name */
    static Has(name: string): boolean;
    /** An action's definition (with `run`), or null. @param {string} name */
    static Get(name: string): Readonly<SceneActionDefinition>;
    /**
     * An action's schema for an editor: `{ label, description, target, fields }`, or null.
     * @param {string} name
     */
    static Schema(name: string): {
        label: string;
        description: string;
        target: "none" | "node";
        fields: readonly any[];
    };
    /** Every action's schema, by name (registry order). */
    static Schemas(): {
        [k: string]: {
            label: string;
            description: string;
            target: "none" | "node";
            fields: readonly any[];
        };
    };
    /** The `on` entry fields with `action` listing the registered names (an editor's handler form). */
    static HandlerSchema(): {
        label: string;
        fields: Readonly<Record<string, any>>[];
    };
    /**
     * An action's params over its field defaults (numbers clamped, selects checked, unknown keys kept).
     * @param {string} name @param {Record<string, any>} [params]
     */
    static Resolve(name: string, params?: Record<string, any>): any;
}
/**
 * What an action's `run` receives (see `SceneActions.Register`).
 */
export type SceneActionContext = {
    /**
     * - The runtime running the action (`Send`, `SetEnabled`, `Schedule`, ...).
     */
    events: SceneEvents;
    /**
     * - The scene node whose `on` list holds the handler.
     */
    node: Record<string, any>;
    /**
     * - The handler's target node (the node itself when
     * `target` is empty); null for actions with `target: "none"`.
     */
    target: Record<string, any> | null;
    /**
     * - The event
     * that ran the handler: its name, the id of the node that sent it (null from code) and its payload.
     */
    event: {
        name: string;
        source: string | null;
        payload: Record<string, any>;
    };
    /**
     * - The target node's runtime systems (`SceneSystems`
     * `Find`: `effect`, `emitter`, `audio`, `canvas`, `animation`); empty without them.
     */
    systems: Record<string, any>;
    /**
     * - The level the scene runs in (null outside one).
     */
    level: any;
    /**
     * - The runtime's game clock (seconds of `OnUpdate`, never wall-clock).
     */
    time: number;
};
/**
 * An action as registered: the schema an editor builds the handler's `params` form from, plus `run`.
 */
export type SceneActionDefinition = {
    /**
     * - Menu label.
     */
    label: string;
    /**
     * - One line for tooltips.
     */
    description?: string;
    /**
     * - `node` (default): the action acts on a node, `target`
     * (empty: the handler's own node); `none`: it ignores `target` (e.g. `loadScene`).
     */
    target?: "node" | "none";
    /**
     * - The `params` fields, in the `SceneComponents` field format.
     */
    fields?: readonly any[];
    /**
     * - Extra check of the
     * resolved params; returns a message for an invalid value, or null.
     */
    validate?: (params: Record<string, any>) => (string | null);
    /**
     * - Runs the action
     * with its resolved params; throws (with a plain message) when it cannot act on its target.
     */
    run: (context: SceneActionContext, params: Record<string, any>) => void;
};
import type { SceneEvents } from "./SceneEvents.js";
