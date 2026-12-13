/** The scene component name (`node.components.Trigger`). */
export const TRIGGER_COMPONENT: "Trigger";
/** Shapes a `Trigger` volume can have, in menu order. */
export const TRIGGER_SHAPES: readonly string[];
/** How often a `Trigger` fires: on every entry (`repeat`) or for the first visit only (`once`). */
export const TRIGGER_MODES: readonly string[];
/** The events a `Trigger` sends to its node, in the order they are sent within a step. */
export const TRIGGER_EVENTS: readonly string[];
/**
 * A body as a `Trigger` sees it: an axis-aligned core box (a point for a sphere, a vertical
 * segment for a capsule, the box itself for a box) grown by `radius`.
 * @typedef {Object} TriggerShape
 * @property {any} body - The body record (`PhysicsWorld3D.AddBody`).
 * @property {number[]} min - Core box minimum (world).
 * @property {number[]} max - Core box maximum (world).
 * @property {number} radius - Rounding added around the core (0 for a box).
 * @property {number} layer - The body collider's layer.
 * @property {readonly string[]} names - What `filter` matches (node id, node name, body tag).
 * @property {string} other - What the events report as `other` (the body's node id, else its tag).
 */
/**
 * One event a `Trigger` produced in a step.
 * @typedef {{ event: "enter"|"exit"|"stay", body: any, other: string }} TriggerEvent
 */
/**
 * The canonical `Trigger` component: a volume that tells its node when bodies enter, stay in and
 * leave it, as the events `enter`, `stay` and `exit`. What happens then is the node's `on` list
 * (CAN-09, `SceneActions`): `playVfx`, `playAudio`, `showText`, `setEnabled`, `loadScene`,
 * `sendEvent`... so a checkpoint, a pickup or a door needs no code.
 *
 * ```json
 * { "id": "cp1", "type": "Node3D", "transform": { "position": [20, 0, 0] }, "components": {
 *     "Trigger": { "shape": "box", "size": [2, 4, 10], "mode": "once", "on": [
 *         { "event": "enter", "action": "playAudio", "target": "chime" },
 *         { "event": "enter", "action": "showText", "target": "msg", "params": { "text": "Checkpoint!" } } ] } } }
 * ```
 *
 * - **Volume:** `shape` box, sphere or upright capsule with `size` / `radius` / `height` /
 *   `offset`, the same fields as `Collider`, around the node's position (not rotated or scaled).
 * - **What it detects:** every enabled body of the physics world with a box, sphere or capsule
 *   collider that is not itself a trigger, not the trigger's own node, whose `layer` is in `mask`
 *   and, when `filter` is set, whose node id, name or tag is in it. Static bodies count too
 *   (a `CharacterBody` is one): leave scenery out with layers. Overlap is exact for these
 *   axis-aligned shapes (touching counts).
 * - **`mode`:** `repeat` sends `enter` on every entry of every body, `exit` when it leaves and
 *   `stay` on each step in between. `once` sends `enter` for the first body that enters, `stay`
 *   while that body stays and `exit` when it leaves, and then nothing more until `Reset()` (or the
 *   event `reset` sent to the node); other bodies are ignored meanwhile.
 * - **Order:** checked once per fixed step after the physics step, triggers in scene order; within
 *   a trigger, `exit`s first, then `enter`s, then `stay`s, each in the world's body order. The
 *   same scene and the same motion give the same events.
 * - **Disabled** (`setEnabled` false on its node): it detects nothing and forgets who was inside,
 *   so a body still inside when it is enabled again enters again.
 *
 * Each event carries `{ other, body }`: `other` is the body's node id (its tag for bodies added in
 * code). `SceneTriggers3D` runs the scene's triggers; `Level3D.BuildFromScene` starts it.
 *
 * @example
 * const gate = new Trigger({ shape: "sphere", radius: 2 }, { transform: { position: [0, 0, 5] } });
 * for (const { event, other } of gate.Update(Trigger.Shapes(world.bodies))) console.log(event, other);
 */
export class Trigger {
    /**
     * The `Trigger` component's fields, in the `SceneComponents` format (an editor's inspector),
     * and the events it sends (what the node's `on` list can listen to).
     */
    static schema: Readonly<{
        label: "Trigger";
        events: readonly string[];
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `Trigger` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * How a body looks to a trigger, or null for bodies no trigger detects (disabled, without a
     * collider, trigger colliders, heightfields).
     * @param {any} body - A body record (`PhysicsWorld3D.AddBody`).
     * @param {{ names?: readonly string[], other?: string }} [identity] - What `filter` matches and
     *   what the events report (default: the body's tag).
     * @returns {TriggerShape|null}
     */
    static Shape(body: any, identity?: {
        names?: readonly string[];
        other?: string;
    }): TriggerShape | null;
    /** `Shape` of each body that has one, in the bodies' order. @param {readonly any[]} bodies @returns {TriggerShape[]} */
    static Shapes(bodies: readonly any[]): TriggerShape[];
    /**
     * @param {Record<string, any>} [values] - `Trigger` component values.
     * @param {Object} [options]
     * @param {{ position: number[] }|null} [options.transform] - Where the volume is (read each step, so it can move).
     * @param {string} [options.name] - Entity name.
     */
    constructor(values?: Record<string, any>, { transform, name }?: {
        transform?: {
            position: number[];
        } | null;
        name?: string;
    });
    name: string;
    settings: any;
    transform: {
        position: number[];
    };
    mask: number;
    /** @type {Set<string>|null} Names `filter` lets through (null: any). */
    filter: Set<string> | null;
    /** `once` mode: whether the trigger fired and its visit is over (it fires nothing more until `Reset`). */
    get spent(): boolean;
    /** Bodies inside the volume now (passing `mask` and `filter`), in the order they entered. */
    get inside(): any[];
    /**
     * The volume as an axis-aligned core box plus a radius, in world space.
     * @returns {{ min: number[], max: number[], radius: number }}
     */
    Volume(): {
        min: number[];
        max: number[];
        radius: number;
    };
    /**
     * Whether a body passes `mask` and `filter` and overlaps the volume.
     * @param {TriggerShape} shape - From `Trigger.Shape`.
     * @param {{ min: number[], max: number[], radius: number }} [volume] - This trigger's `Volume()`.
     */
    Overlaps(shape: TriggerShape, volume?: {
        min: number[];
        max: number[];
        radius: number;
    }): boolean;
    /**
     * Checks the bodies against the volume and returns the events of this step: `exit`s, then
     * `enter`s, then `stay`s (see the class notes for `mode`).
     * @param {readonly TriggerShape[]} shapes - The world's bodies (`Trigger.Shapes`), in a fixed order.
     * @returns {TriggerEvent[]}
     */
    Update(shapes: readonly TriggerShape[]): TriggerEvent[];
    /** Forgets who is inside without sending `exit` (the trigger was disabled). */
    Clear(): void;
    /** Re-arms a `once` trigger: the next body that enters fires again. Bodies already inside do not. */
    Reset(): void;
    #private;
}
/**
 * A body as a `Trigger` sees it: an axis-aligned core box (a point for a sphere, a vertical
 * segment for a capsule, the box itself for a box) grown by `radius`.
 */
export type TriggerShape = {
    /**
     * - The body record (`PhysicsWorld3D.AddBody`).
     */
    body: any;
    /**
     * - Core box minimum (world).
     */
    min: number[];
    /**
     * - Core box maximum (world).
     */
    max: number[];
    /**
     * - Rounding added around the core (0 for a box).
     */
    radius: number;
    /**
     * - The body collider's layer.
     */
    layer: number;
    /**
     * - What `filter` matches (node id, node name, body tag).
     */
    names: readonly string[];
    /**
     * - What the events report as `other` (the body's node id, else its tag).
     */
    other: string;
};
/**
 * One event a `Trigger` produced in a step.
 */
export type TriggerEvent = {
    event: "enter" | "exit" | "stay";
    body: any;
    other: string;
};
