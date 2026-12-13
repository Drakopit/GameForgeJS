// @ts-check
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import { ScenePhysics3D } from "./ScenePhysics3D.js";
import { Trigger, TRIGGER_COMPONENT } from "./Trigger.js";
/** @import { PhysicsWorld3D } from "./PhysicsWorld3D.js" */
/** @import { ScenePhysicsSet } from "./ScenePhysics3D.js" */
/** @import { SceneEvents } from "../../core/Scene/SceneEvents.js" */
/** @import { TriggerShape } from "./Trigger.js" */

/** One event a scene trigger sent, as `SceneTriggersSet.log` records it. @typedef {{ step: number, node: string, event: string, other: string }} SceneTriggerLogEntry */

/**
 * Starts a scene's `Trigger` components: each node with one gets a `Trigger` whose volume follows
 * the node's runtime transform, checked against the bodies of a `PhysicsWorld3D` once per fixed
 * step. What a trigger detects is sent to its node through the scene's Event → Action runtime
 * (`systems.events.Emit(node, "enter" | "stay" | "exit", { other, body })`), where the node's
 * `on` lists run the actions. The event `reset` sent to a trigger node re-arms a `once` trigger.
 * `Level3D.BuildFromScene` calls this after the physics bodies are registered and adds the set
 * to the level, so it runs after each physics step.
 *
 * @example
 * const triggers = SceneTriggers3D.Attach(world, scene, { events: systems.events, physics });
 * level.AddEntity(triggers);
 * systems.events.On("finish", "enter", ({ payload }) => console.log(payload.other, "finished"));
 */
export class SceneTriggers3D {
    /** The components this attaches. */
    static COMPONENTS = Object.freeze([TRIGGER_COMPONENT]);

    /** The event that re-arms a `once` trigger (`Trigger.Reset`). */
    static RESET = "reset";

    /**
     * @param {PhysicsWorld3D} world - Whose bodies the triggers detect.
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} [options]
     * @param {((node: Object) => any)|null} [options.target] - A node's runtime object (as for
     *   `ScenePhysics3D.Attach`); a node without one stays at its scene position.
     * @param {SceneEvents|null} [options.events] - Receives the events (`systems.events`).
     * @param {ScenePhysicsSet|null} [options.physics] - The scene's bodies, to report a body's node id.
     * @param {boolean} [options.log] - Record every event sent in `log`.
     * @returns {SceneTriggersSet}
     */
    static Attach(world, document, { target = null, events = null, physics = null, log = false } = {}) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        const set = new SceneTriggersSet(world, doc, { events, physics, log });
        for (const node of doc.Nodes()) {
            const values = doc.Components(node)[TRIGGER_COMPONENT];
            if (!values) continue;
            const transform = ScenePhysics3D.Placement(target?.(node))?.transform ?? { position: doc.WorldPosition(node) };
            const trigger = new Trigger(values, { transform, name: node.name ?? node.id });
            set.Add(node, trigger);
            events?.On(node.id, SceneTriggers3D.RESET, () => trigger.Reset());
        }
        return set;
    }
}

/** The triggers `SceneTriggers3D.Attach` started (a level entity: it checks them each fixed step). */
export class SceneTriggersSet {
    /** @type {WeakMap<any, { names: string[], other: string }>} */
    #identities = new WeakMap();

    /**
     * @param {PhysicsWorld3D} world
     * @param {SceneDocument} document
     * @param {{ events?: SceneEvents|null, physics?: ScenePhysicsSet|null, log?: boolean }} [options]
     */
    constructor(world, document, { events = null, physics = null, log = false } = {}) {
        this.name = "triggers";
        this.world = world;
        this.document = document;
        this.events = events;
        this.physics = physics;
        /** @type {Trigger[]} In scene order. */
        this.triggers = [];
        /** @type {string[]} Node id of each trigger. */
        this.nodes = [];
        /** @type {Map<string, Trigger>} */
        this.byId = new Map();
        /** @type {Map<string, Trigger>} */
        this.byName = new Map();
        /** Fixed steps checked. */
        this.steps = 0;
        /** @type {SceneTriggerLogEntry[]|null} Every event sent, in order (with `log: true`). */
        this.log = log ? [] : null;
    }

    /** @param {{ id: string, name?: string }} node @param {Trigger} trigger */
    Add(node, trigger) {
        this.triggers.push(trigger);
        this.nodes.push(node.id);
        this.byId.set(node.id, trigger);
        if (node.name && !this.byName.has(node.name)) this.byName.set(node.name, trigger);
    }

    /** A node's trigger (by id, else by name), or null. @param {string} id */
    Find(id) {
        return this.byId.get(id) ?? this.byName.get(id) ?? null;
    }

    /** Whether the scene has any trigger. */
    get active() {
        return this.triggers.length > 0;
    }

    /**
     * What a body is called: its node (from the scene's physics set, else the node whose id or name
     * is the body's tag) or, for a body added in code, its tag.
     * @param {any} body
     */
    Identity(body) {
        let identity = this.#identities.get(body);
        if (identity) return identity;
        const tag = body.tag ? String(body.tag) : "";
        let id = null;
        if (this.physics) for (const [nodeId, record] of this.physics.byId) if (record === body) { id = nodeId; break; }
        const node = id ? this.document.Node(id) : tag ? this.document.Node(tag) ?? this.document.nodes.find(candidate => candidate.name === tag) ?? null : null;
        identity = node
            ? { names: [...new Set([node.id, node.name, tag].filter(Boolean).map(String))], other: node.id }
            : { names: tag ? [tag] : [], other: tag };
        this.#identities.set(body, identity);
        return identity;
    }

    /** The world's bodies as triggers see them, in world order. @returns {TriggerShape[]} */
    Shapes() {
        const shapes = [];
        for (const body of this.world.bodies) {
            if (!body?.collider || body.enabled === false || body.collider.isTrigger) continue;
            const shape = Trigger.Shape(body, this.Identity(body));
            if (shape) shapes.push(shape);
        }
        return shapes;
    }

    /**
     * Checks every trigger once (scene order) and sends its events to its node. A trigger whose
     * node is disabled (`setEnabled`) detects nothing and forgets who was inside.
     */
    Step() {
        this.steps++;
        if (!this.triggers.length) return;
        const shapes = this.Shapes();
        for (let index = 0; index < this.triggers.length; index++) {
            const trigger = this.triggers[index], node = this.nodes[index];
            if (this.events && !this.events.IsEnabled(node)) { trigger.Clear(); continue; }
            for (const { event, body, other } of trigger.Update(shapes)) {
                this.log?.push({ step: this.steps, node, event, other });
                this.events?.Emit(node, event, { other, body });
            }
        }
    }

    OnFixedUpdate() {
        this.Step();
    }
}
