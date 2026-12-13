// @ts-check
import { SceneComponents } from "./SceneComponents.js";
/** @import { SceneEvents } from "./SceneEvents.js" */

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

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
    static ON_KEY = "on";

    /**
     * The fields of one `on` entry, in the `SceneComponents` format. `action` lists the registered
     * names when read through `HandlerSchema()`; `params` is the action's own fields (`Schema`).
     */
    static HANDLER_FIELDS = Object.freeze([
        field({ key: "event", type: "string", default: "", description: "Event that runs the action (e.g. start, enter, exit, or one sent by sendEvent)." }),
        field({ key: "action", type: "select", options: Object.freeze([]), default: "", description: "The action to run (SceneActions)." }),
        field({ key: "target", type: "string", resource: "node", default: "", description: "Node the action acts on (id or name); empty: this node." }),
        field({ key: "params", type: "json", default: {}, description: "The action's own fields." }),
        field({ key: "delay", type: "number", min: 0, max: 3600, step: 0.05, default: 0, description: "Seconds of game time before the action runs.", unit: "s" }),
    ]);

    /** @type {Map<string, Readonly<SceneActionDefinition>>} */
    static #actions = new Map();

    /**
     * Adds an action. Names are letters, digits, `_`, `.`, `:` or `-`, starting with a letter.
     * @param {string} name
     * @param {SceneActionDefinition} definition
     * @param {{ replace?: boolean }} [options] - `replace`: overwrite an action of the same name.
     * @throws {TypeError} For an invalid name or definition, or a name already taken.
     */
    static Register(name, definition, { replace = false } = {}) {
        if (typeof name !== "string" || !/^[A-Za-z][\w.:-]*$/.test(name)) throw new TypeError(`SceneActions: invalid action name ${JSON.stringify(name)}.`);
        if (!definition || typeof definition.run !== "function") throw new TypeError(`SceneActions: action "${name}" needs a run(context, params) function.`);
        if (definition.target !== undefined && definition.target !== "node" && definition.target !== "none") {
            throw new TypeError(`SceneActions: action "${name}": target must be "node" or "none".`);
        }
        if (!replace && SceneActions.#actions.has(name)) throw new TypeError(`SceneActions: action "${name}" is already registered (pass { replace: true }).`);
        SceneActions.#actions.set(name, Object.freeze({
            label: definition.label ?? name,
            description: definition.description ?? "",
            target: definition.target ?? "node",
            fields: Object.freeze([...(definition.fields ?? [])].map(item => Object.freeze({ ...item }))),
            ...(definition.validate ? { validate: definition.validate } : {}),
            run: definition.run,
        }));
    }

    /** Removes an action (a game's or plugin's); returns whether it existed. @param {string} name */
    static Unregister(name) {
        return SceneActions.#actions.delete(name);
    }

    /** Registered action names, built-ins first, then in registration order. */
    static Names() {
        return [...SceneActions.#actions.keys()];
    }

    /** @param {string} name */
    static Has(name) {
        return SceneActions.#actions.has(name);
    }

    /** An action's definition (with `run`), or null. @param {string} name */
    static Get(name) {
        return SceneActions.#actions.get(name) ?? null;
    }

    /**
     * An action's schema for an editor: `{ label, description, target, fields }`, or null.
     * @param {string} name
     */
    static Schema(name) {
        const action = SceneActions.#actions.get(name);
        return action ? { label: action.label, description: action.description, target: action.target, fields: action.fields } : null;
    }

    /** Every action's schema, by name (registry order). */
    static Schemas() {
        return Object.fromEntries(SceneActions.Names().map(name => [name, SceneActions.Schema(name)]));
    }

    /** The `on` entry fields with `action` listing the registered names (an editor's handler form). */
    static HandlerSchema() {
        return {
            label: "Event → Action",
            fields: SceneActions.HANDLER_FIELDS.map(item => item.key === "action" ? { ...item, options: SceneActions.Names() } : item),
        };
    }

    /**
     * An action's params over its field defaults (numbers clamped, selects checked, unknown keys kept).
     * @param {string} name @param {Record<string, any>} [params]
     */
    static Resolve(name, params = {}) {
        return SceneComponents.ResolveFields(SceneActions.#actions.get(name)?.fields ?? [], params);
    }
}

/** @param {SceneActionContext} context @param {string} what */
function missing(context, what) {
    return new Error(`node "${context.target?.id}" has no ${what}`);
}

SceneActions.Register("sendEvent", {
    label: "Send event",
    description: "Sends an event to a node (its on-list handlers run after the current ones), with the received event's payload plus `payload`.",
    fields: [
        field({ key: "event", type: "string", default: "", description: "Name of the event sent." }),
        field({ key: "payload", type: "json", default: {}, description: "Values passed with the event." }),
    ],
    validate: params => (typeof params.event === "string" && params.event ? null : "params.event: an event name is required"),
    run: ({ events, node, target, event }, params) => events.Send(target?.id ?? node.id, params.event, { ...event.payload, ...params.payload }, node.id),
});

SceneActions.Register("playVfx", {
    label: "Play VFX",
    description: "Plays the target's VisualEffect (or ParticleEmitter).",
    fields: [field({ key: "restart", type: "boolean", default: true, description: "Start over when it is already playing." })],
    run: (context, params) => {
        const effect = context.systems.effect ?? context.systems.emitter;
        if (!effect) throw missing(context, "VisualEffect or ParticleEmitter");
        if (params.restart) effect.Restart(); else effect.Play();
    },
});

SceneActions.Register("playAudio", {
    label: "Play audio",
    description: "Plays the target's AudioSource.",
    fields: [],
    run: context => {
        if (!context.systems.audio) throw missing(context, "AudioSource");
        context.systems.audio.Play();
    },
});

SceneActions.Register("showText", {
    label: "Show text",
    description: "Shows a text on the target UIElement, then hides it after `duration` seconds (0: keeps it).",
    fields: [
        field({ key: "text", type: "string", default: "", description: "Text shown ({key} bindings read the canvas data)." }),
        field({ key: "duration", type: "number", min: 0, max: 3600, step: 0.1, default: 0, description: "Seconds before it hides; 0 keeps it.", unit: "s" }),
    ],
    run: (context, params) => {
        const element = context.events.UIElement(context.target?.id ?? "");
        if (!element) throw missing(context, "UIElement under a UICanvas");
        context.events.ShowText(element, params.text, params.duration);
    },
});

SceneActions.Register("setEnabled", {
    label: "Set enabled",
    description: "Enables or disables the target node: a disabled node ignores events, hides its meshes and UI and stops its effects and audio.",
    fields: [field({ key: "enabled", type: "boolean", default: true, description: "On or off." })],
    run: ({ events, target }, params) => events.SetEnabled(target?.id ?? "", params.enabled),
});

SceneActions.Register("loadScene", {
    label: "Load scene",
    description: "Switches to another scene (level) at the start of the next frame.",
    target: "none",
    fields: [
        field({ key: "scene", type: "string", resource: "scene", default: "", description: "The scene's id, name or index." }),
        field({ key: "params", type: "json", default: {}, description: "Values passed to the next scene (sceneParams)." }),
    ],
    validate: params => (typeof params.scene === "string" && params.scene ? null : "params.scene: a scene is required"),
    run: ({ level }, params) => {
        if (typeof level?.LoadScene !== "function") throw new Error("loadScene needs a level with LoadScene");
        level.LoadScene(params.scene, params.params);
    },
});
