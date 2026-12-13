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
    static COMPONENTS: readonly string[];
    /** The event that re-arms a `once` trigger (`Trigger.Reset`). */
    static RESET: string;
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
    static Attach(world: PhysicsWorld3D, document: SceneDocument | any, { target, events, physics, log }?: {
        target?: ((node: any) => any) | null;
        events?: SceneEvents | null;
        physics?: ScenePhysicsSet | null;
        log?: boolean;
    }): SceneTriggersSet;
}
/** The triggers `SceneTriggers3D.Attach` started (a level entity: it checks them each fixed step). */
export class SceneTriggersSet {
    /**
     * @param {PhysicsWorld3D} world
     * @param {SceneDocument} document
     * @param {{ events?: SceneEvents|null, physics?: ScenePhysicsSet|null, log?: boolean }} [options]
     */
    constructor(world: PhysicsWorld3D, document: SceneDocument, { events, physics, log }?: {
        events?: SceneEvents | null;
        physics?: ScenePhysicsSet | null;
        log?: boolean;
    });
    name: string;
    world: PhysicsWorld3D;
    document: SceneDocument;
    events: SceneEvents;
    physics: ScenePhysicsSet;
    /** @type {Trigger[]} In scene order. */
    triggers: Trigger[];
    /** @type {string[]} Node id of each trigger. */
    nodes: string[];
    /** @type {Map<string, Trigger>} */
    byId: Map<string, Trigger>;
    /** @type {Map<string, Trigger>} */
    byName: Map<string, Trigger>;
    /** Fixed steps checked. */
    steps: number;
    /** @type {SceneTriggerLogEntry[]|null} Every event sent, in order (with `log: true`). */
    log: SceneTriggerLogEntry[] | null;
    /** @param {{ id: string, name?: string }} node @param {Trigger} trigger */
    Add(node: {
        id: string;
        name?: string;
    }, trigger: Trigger): void;
    /** A node's trigger (by id, else by name), or null. @param {string} id */
    Find(id: string): Trigger;
    /** Whether the scene has any trigger. */
    get active(): boolean;
    /**
     * What a body is called: its node (from the scene's physics set, else the node whose id or name
     * is the body's tag) or, for a body added in code, its tag.
     * @param {any} body
     */
    Identity(body: any): {
        names: string[];
        other: string;
    };
    /** The world's bodies as triggers see them, in world order. @returns {TriggerShape[]} */
    Shapes(): TriggerShape[];
    /**
     * Checks every trigger once (scene order) and sends its events to its node. A trigger whose
     * node is disabled (`setEnabled`) detects nothing and forgets who was inside.
     */
    Step(): void;
    OnFixedUpdate(): void;
    #private;
}
/**
 * One event a scene trigger sent, as `SceneTriggersSet.log` records it.
 */
export type SceneTriggerLogEntry = {
    step: number;
    node: string;
    event: string;
    other: string;
};
import type { PhysicsWorld3D } from "./PhysicsWorld3D.js";
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import type { SceneEvents } from "../../core/Scene/SceneEvents.js";
import type { ScenePhysicsSet } from "./ScenePhysics3D.js";
import { Trigger } from "./Trigger.js";
import type { TriggerShape } from "./Trigger.js";
