// @ts-check
import { SceneActions } from "./SceneActions.js";
import { SceneDocument } from "./SceneDocument.js";
/** @import { SceneActionContext } from "./SceneActions.js" */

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
    static START = "start";

    /** Most events delivered in one dispatch: more means an event loop (reported, the rest dropped). */
    static MAX_EVENTS = 1000;

    /**
     * Compiles a scene's `on` lists without running anything (an editor's validation).
     * @param {SceneDocument|Object} document
     * @returns {{ handlers: Map<string, SceneEventHandler[]>, issues: SceneEventIssue[] }}
     *   Handlers by node id (only the valid entries) and every problem found.
     */
    static Compile(document) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        /** @type {Map<string, SceneEventHandler[]>} */
        const handlers = new Map();
        /** @type {SceneEventIssue[]} */
        const issues = [];
        const issue = (/** @type {string} */ path, /** @type {string} */ message) => issues.push({ path, message });
        for (const node of doc.Nodes()) {
            for (const [component, values] of Object.entries(doc.Components(node))) {
                if (!values || typeof values !== "object" || !Object.hasOwn(values, SceneActions.ON_KEY)) continue;
                const base = `nodes[${JSON.stringify(node.id)}].components.${component}.${SceneActions.ON_KEY}`;
                const list = values[SceneActions.ON_KEY];
                if (!Array.isArray(list)) { issue(base, "must be a list of { event, action, target?, params?, delay? }"); continue; }
                list.forEach((entry, index) => {
                    const path = `${base}[${index}]`;
                    const handler = SceneEvents.#compileEntry(doc, node, component, index, path, entry, issue);
                    if (!handler) return;
                    if (!handlers.has(node.id)) handlers.set(node.id, []);
                    handlers.get(node.id)?.push(handler);
                });
            }
        }
        return { handlers, issues };
    }

    /** @returns {SceneEventHandler|null} */
    /**
     * @param {any} doc @param {any} node @param {string} component @param {number} index @param {string} path
     * @param {any} entry @param {(path: string, message: string) => void} issue
     */
    static #compileEntry(doc, node, component, index, path, entry, issue) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) { issue(path, "must be an object { event, action, target?, params?, delay? }"); return null; }
        const { event, action, target = "", params = {}, delay = 0 } = entry;
        let valid = true;
        const fail = (/** @type {string} */ key, /** @type {string} */ message) => { issue(`${path}.${key}`, message); valid = false; };
        if (typeof event !== "string" || !event) fail("event", "an event name is required");
        const definition = typeof action === "string" ? SceneActions.Get(action) : null;
        if (!definition) fail("action", `unknown action ${JSON.stringify(action)} (registered: ${SceneActions.Names().join(", ")})`);
        if (typeof target !== "string") fail("target", "must be a node id or name");
        const targetNode = typeof target === "string" && target ? SceneEvents.#find(doc, target) : null;
        if (definition?.target === "node" && typeof target === "string" && target && !targetNode) fail("target", `no node with id or name ${JSON.stringify(target)}`);
        if (!params || typeof params !== "object" || Array.isArray(params)) fail("params", "must be an object");
        if (typeof delay !== "number" || !Number.isFinite(delay) || delay < 0) fail("delay", "must be a number of seconds >= 0");
        if (!valid || !definition) return null;
        const resolved = SceneActions.Resolve(action, params);
        const problem = definition.validate?.(resolved) ?? null;
        if (problem) { issue(path, problem); return null; }
        return {
            node, component, index, path, event, action,
            target: definition.target === "none" ? null : targetNode?.id ?? null,
            params: resolved, delay,
        };
    }

    /** A node by id, else the first with that name. @param {SceneDocument} doc @param {string} id */
    static #find(doc, id) {
        return doc.Node(id) ?? doc.nodes.find(node => node.name === id) ?? null;
    }

    /**
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {SceneEventsOptions} [options]
     */
    static Attach(document, options) {
        return new SceneEvents(document, options);
    }

    /** Queued events. @type {SceneEvent[]} */
    #queue = [];
    /** Delayed runs, by due time then order. @type {{ due: number, order: number, run: () => void }[]} */
    #scheduled = [];
    #order = 0;
    #dispatching = false;
    #started = false;
    /** @type {Set<string>} */
    #disabled = new Set();
    /** Code listeners by node id, then event. @type {Map<string, Map<string, Function[]>>} */
    #listeners = new Map();
    /** The last showText on each element (a later one cancels the earlier hide). @type {WeakMap<object, number>} */
    #shown = new WeakMap();

    /**
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {SceneEventsOptions} [options]
     */
    constructor(document, { systems = null, target = null, level = null, strict = false, log = false, name = "events" } = {}) {
        this.name = name;
        this.document = document instanceof SceneDocument ? document : new SceneDocument(document);
        /** The nodes' runtime systems (`SceneSystems.Attach`'s set), read by the actions. */
        this.systems = systems;
        /** A node's runtime object (meshes to hide on `setEnabled`). */
        this.target = target;
        /** The level `loadScene` switches from (set by `Level.AddEntity` too). */
        this.level = level;
        this.strict = strict;
        /** Game time in seconds: the sum of `OnUpdate` steps. */
        this.time = 0;
        /** @type {SceneEventLogEntry[]|null} Every action run, in order (with `log: true`). */
        this.log = log ? [] : null;
        const compiled = SceneEvents.Compile(this.document);
        /** @type {Map<string, SceneEventHandler[]>} Handlers by node id. */
        this.handlers = compiled.handlers;
        /** @type {SceneEventIssue[]} Problems found in the `on` lists and while running them. */
        this.issues = [];
        if (strict && compiled.issues.length) {
            throw new TypeError(`SceneEvents: ${compiled.issues.map(item => `${item.path}: ${item.message}`).join("; ")}`);
        }
        for (const item of compiled.issues) this.#report(item.path, item.message);
    }

    /** Whether any node has handlers. */
    get active() {
        return this.handlers.size > 0;
    }

    /** A node's handlers (by id or name), in run order. @param {string} id @returns {SceneEventHandler[]} */
    Handlers(id) {
        const node = SceneEvents.#find(this.document, id);
        return node ? this.handlers.get(node.id) ?? [] : [];
    }

    /**
     * Sends an event to a node from code or a component (e.g. a Trigger's `enter`).
     * @param {string} node - Node id or name.
     * @param {string} event
     * @param {Record<string, any>} [payload]
     */
    Emit(node, event, payload = {}) {
        this.Send(node, event, payload, null);
    }

    /**
     * Sends an event to a node: queued, and delivered now unless another is being delivered.
     * @param {string} node - Node id or name.
     * @param {string} event
     * @param {Record<string, any>} [payload]
     * @param {string|null} [source] - The sending node's id (null: code).
     */
    Send(node, event, payload = {}, source = null) {
        const record = SceneEvents.#find(this.document, node);
        if (!record) { this.#report(`events.Send(${JSON.stringify(node)})`, `no node with id or name ${JSON.stringify(node)}`); return; }
        this.#queue.push({ node: record, name: event, source, payload: { ...payload } });
        this.#flush();
    }

    /**
     * Listens to the events a node receives (after its `on` handlers).
     * @param {string} node - Node id or name.
     * @param {string} event
     * @param {(event: SceneEvent, events: SceneEvents) => void} listener
     * @returns {() => void} Stops listening.
     */
    On(node, event, listener) {
        const id = SceneEvents.#find(this.document, node)?.id ?? node;
        if (!this.#listeners.has(id)) this.#listeners.set(id, new Map());
        const byEvent = /** @type {Map<string, Function[]>} */ (this.#listeners.get(id));
        if (!byEvent.has(event)) byEvent.set(event, []);
        byEvent.get(event)?.push(listener);
        return () => {
            const list = byEvent.get(event) ?? [];
            const at = list.indexOf(listener);
            if (at >= 0) list.splice(at, 1);
        };
    }

    /**
     * Runs `run` after `delay` seconds of game time (same due time: in the order scheduled).
     * @param {number} delay @param {() => void} run
     */
    Schedule(delay, run) {
        const entry = { due: this.time + Math.max(0, delay), order: this.#order++, run };
        let at = this.#scheduled.length;
        while (at > 0 && this.#scheduled[at - 1].due > entry.due) at--;
        this.#scheduled.splice(at, 0, entry);
    }

    /** Whether a node receives events (not disabled by `setEnabled`). @param {string} id */
    IsEnabled(id) {
        const node = SceneEvents.#find(this.document, id);
        return node ? !this.#disabled.has(node.id) : false;
    }

    /**
     * Enables or disables a node: a disabled node ignores events, its meshes and UI are hidden and
     * its effects and audio stop; enabling shows them again (effects and audio stay stopped).
     * @param {string} id - Node id or name. @param {boolean} enabled
     */
    SetEnabled(id, enabled) {
        const node = SceneEvents.#find(this.document, id);
        if (!node) { this.#report(`events.SetEnabled(${JSON.stringify(id)})`, `no node with id or name ${JSON.stringify(id)}`); return; }
        if (enabled) this.#disabled.delete(node.id); else this.#disabled.add(node.id);
        const systems = this.systems?.Find?.(node.id) ?? {};
        if (!enabled) for (const system of [systems.effect, systems.emitter, systems.audio]) system?.Stop?.();
        systems.canvas?.SetVisible(Boolean(enabled));
        this.UIElement(node.id)?.Set("visible", Boolean(enabled));
        const object = this.target?.(node);
        if (Array.isArray(object?.meshes)) for (const mesh of object.meshes) mesh.visible = Boolean(enabled);
        else if (object && typeof object.visible === "boolean") object.visible = Boolean(enabled);
    }

    /**
     * The runtime `UIElement` of a `UIElement` node (from its `UICanvas` ancestor's canvas), or null.
     * @param {string} id - Node id or name.
     */
    UIElement(id) {
        const node = SceneEvents.#find(this.document, id);
        if (!node || node.type !== "UIElement") return null;
        let canvas = node.parent ? this.document.Node(node.parent) : null;
        while (canvas && canvas.type !== "UICanvas") canvas = canvas.parent ? this.document.Node(canvas.parent) : null;
        return canvas ? this.systems?.Find?.(canvas.id)?.canvas?.Element(node.id) ?? null : null;
    }

    /**
     * Shows `text` on an element, hidden again after `duration` seconds of game time (0: kept).
     * @param {any} element - A `UIElement`. @param {string} text @param {number} [duration]
     */
    ShowText(element, text, duration = 0) {
        element.Set({ text, visible: true });
        const token = this.#order++;
        this.#shown.set(element, token);
        if (duration > 0) this.Schedule(duration, () => { if (this.#shown.get(element) === token) element.Set("visible", false); });
    }

    /** Sends `start` to every node with handlers or listeners, once. */
    Start() {
        if (this.#started) return;
        this.#started = true;
        for (const node of this.document.Nodes()) {
            if (this.handlers.has(node.id) || this.#listeners.has(node.id)) this.#queue.push({ node, name: SceneEvents.START, source: null, payload: {} });
        }
        this.#flush();
    }

    OnStart() {
        this.Start();
    }

    /** Advances the game clock and runs the delayed actions that are due. @param {number} dt - Seconds. */
    OnUpdate(dt = 0) {
        this.time += Math.max(0, Number(dt) || 0);
        while (this.#scheduled.length && this.#scheduled[0].due <= this.time + 1e-9) {
            this.#scheduled.shift()?.run();
            this.#flush();
        }
    }

    OnDestroy() {
        this.#listeners.clear();
        this.#queue.length = 0;
        this.#scheduled.length = 0;
    }

    #flush() {
        if (this.#dispatching) return;
        this.#dispatching = true;
        try {
            let count = 0;
            while (this.#queue.length) {
                const event = /** @type {SceneEvent} */ (this.#queue.shift());
                if (++count > SceneEvents.MAX_EVENTS) {
                    this.#queue.length = 0;
                    this.#report("events", `more than ${SceneEvents.MAX_EVENTS} events in one dispatch, the rest dropped (an event loop? last: "${event.name}" to node "${event.node.id}")`);
                    break;
                }
                this.#dispatch(event);
            }
        } finally {
            this.#dispatching = false;
        }
    }

    /** @param {SceneEvent} event */
    #dispatch(event) {
        if (this.#disabled.has(event.node.id)) return;
        for (const handler of this.handlers.get(event.node.id) ?? []) {
            if (handler.event !== event.name) continue;
            if (handler.delay > 0) this.Schedule(handler.delay, () => this.#run(handler, event));
            else this.#run(handler, event);
        }
        for (const listener of [...(this.#listeners.get(event.node.id)?.get(event.name) ?? [])]) listener(event, this);
    }

    /** @param {SceneEventHandler} handler @param {SceneEvent} event */
    #run(handler, event) {
        const definition = SceneActions.Get(handler.action);
        if (!definition) { this.#report(`${handler.path}.action`, `unknown action ${JSON.stringify(handler.action)} (unregistered after the scene loaded)`); return; }
        const target = definition.target === "none" ? null : this.document.Node(handler.target ?? handler.node.id);
        this.log?.push({
            time: Math.round(this.time * 1e6) / 1e6, event: event.name, node: handler.node.id, source: event.source,
            action: handler.action, target: target?.id ?? null,
        });
        /** @type {SceneActionContext} */
        const context = {
            events: this, node: handler.node, target, event: { name: event.name, source: event.source, payload: event.payload },
            systems: (target && this.systems?.Find?.(target.id)) ?? {}, level: this.level, time: this.time,
        };
        try {
            definition.run(context, handler.params);
        } catch (error) {
            if (this.strict) throw new Error(`SceneEvents: ${handler.path} (${handler.action}): ${/** @type {Error} */ (error).message}`, { cause: error });
            this.#report(handler.path, `${handler.action}: ${/** @type {Error} */ (error).message}`);
        }
    }

    /** @param {string} path @param {string} message */
    #report(path, message) {
        this.issues.push({ path, message });
        if (this.strict) throw new Error(`SceneEvents: ${path}: ${message}`);
        console.warn(`[GameForgeJS] ${path}: ${message}`);
    }
}

/**
 * @typedef {Object} SceneEventsOptions
 * @property {any} [systems] - The nodes' runtime systems (`SceneSystems.Attach`'s set: `Find(id)`).
 * @property {((node: Object) => any)|null} [target] - A node's runtime object (its meshes are hidden by `setEnabled`).
 * @property {any} [level] - The level `loadScene` switches from.
 * @property {boolean} [strict] - Throw on any problem instead of reporting it and skipping.
 * @property {boolean} [log] - Record every action run in `log`.
 * @property {string} [name] - Entity name.
 */
