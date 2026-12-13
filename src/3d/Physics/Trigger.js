// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { BoxCollider3D } from "./BoxCollider3D.js";
import { CapsuleCollider3D } from "./CapsuleCollider3D.js";
import { Collider3D } from "./Collider3D.js";
import { SphereCollider3D } from "./SphereCollider3D.js";

/** The scene component name (`node.components.Trigger`). */
export const TRIGGER_COMPONENT = "Trigger";

/** Shapes a `Trigger` volume can have, in menu order. */
export const TRIGGER_SHAPES = Object.freeze(["box", "sphere", "capsule"]);

/** How often a `Trigger` fires: on every entry (`repeat`) or for the first visit only (`once`). */
export const TRIGGER_MODES = Object.freeze(["repeat", "once"]);

/** The events a `Trigger` sends to its node, in the order they are sent within a step. */
export const TRIGGER_EVENTS = Object.freeze(["exit", "enter", "stay"]);

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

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
    static schema = Object.freeze({
        label: "Trigger",
        events: TRIGGER_EVENTS,
        fields: Object.freeze([
            field({ key: "shape", type: "select", options: TRIGGER_SHAPES, default: "box", description: "Volume: box, sphere or upright capsule." }),
            field({ key: "size", type: "vec3", min: 0, step: 0.1, default: [2, 2, 2], description: "Box width, height and depth (world units).", unit: "m" }),
            field({ key: "radius", type: "number", min: 0.001, step: 0.05, default: 1, description: "Sphere and capsule radius.", unit: "m" }),
            field({ key: "height", type: "number", min: 0.002, step: 0.05, default: 2, description: "Capsule total height, caps included (at least twice the radius).", unit: "m" }),
            field({ key: "offset", type: "vec3", step: 0.05, default: [0, 0, 0], description: "Centre of the volume from the node's position.", unit: "m" }),
            field({ key: "mode", type: "select", options: TRIGGER_MODES, default: "repeat", description: "repeat: fires on every entry; once: fires for the first visit only (until reset)." }),
            field({ key: "mask", type: "number", min: 0, max: Collider3D.ALL_LAYERS, step: 1, default: Collider3D.ALL_LAYERS, description: "Layers of the bodies it detects: bit n is layer n (4294967295 = all)." }),
            field({ key: "filter", type: "string", default: "", description: "Only bodies whose node id, name or tag is listed here (comma-separated); empty: any." }),
        ]),
    });

    /** A `Trigger` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Trigger.schema.fields, values);
    }

    /**
     * How a body looks to a trigger, or null for bodies no trigger detects (disabled, without a
     * collider, trigger colliders, heightfields).
     * @param {any} body - A body record (`PhysicsWorld3D.AddBody`).
     * @param {{ names?: readonly string[], other?: string }} [identity] - What `filter` matches and
     *   what the events report (default: the body's tag).
     * @returns {TriggerShape|null}
     */
    static Shape(body, identity = {}) {
        const collider = body?.collider;
        if (!collider || body.enabled === false || collider.isTrigger) return null;
        const transform = body.object?.transform ?? body.object;
        if (!transform || !Array.isArray(transform.position)) return null;
        let min, max, radius;
        if (collider instanceof BoxCollider3D) ({ min, max } = collider.GetBounds(transform)), radius = 0;
        else if (collider instanceof CapsuleCollider3D) ([min, max] = collider.GetSegment(transform)), radius = collider.radius;
        else if (collider instanceof SphereCollider3D) min = max = collider.GetCenter(transform), radius = collider.radius;
        else return null;
        const tag = body.tag ? String(body.tag) : "";
        return { body, min, max, radius, layer: collider.layer, names: identity.names ?? (tag ? [tag] : []), other: identity.other ?? tag };
    }

    /** `Shape` of each body that has one, in the bodies' order. @param {readonly any[]} bodies @returns {TriggerShape[]} */
    static Shapes(bodies) {
        const shapes = [];
        for (const body of bodies) {
            const shape = Trigger.Shape(body);
            if (shape) shapes.push(shape);
        }
        return shapes;
    }

    /** Bodies inside, in the order they entered. @type {any[]} */
    #inside = [];
    /** `once`: the body of the visit that fired. */
    #owner = null;
    /** `once`: the visit is over. */
    #spent = false;
    /** What each body inside reports as `other` (kept for its `exit`, when it may have no shape). @type {Map<any, string>} */
    #others = new Map();

    /**
     * @param {Record<string, any>} [values] - `Trigger` component values.
     * @param {Object} [options]
     * @param {{ position: number[] }|null} [options.transform] - Where the volume is (read each step, so it can move).
     * @param {string} [options.name] - Entity name.
     */
    constructor(values = {}, { transform = null, name = "trigger" } = {}) {
        this.name = name;
        this.settings = Trigger.Resolve(values);
        this.transform = transform ?? { position: [0, 0, 0] };
        this.mask = Number(this.settings.mask) >>> 0;
        /** @type {Set<string>|null} Names `filter` lets through (null: any). */
        this.filter = Trigger.#parseFilter(this.settings.filter);
    }

    /** @param {any} value */
    static #parseFilter(value) {
        const names = String(value ?? "").split(",").map(name => name.trim()).filter(Boolean);
        return names.length ? new Set(names) : null;
    }

    /** `once` mode: whether the trigger fired and its visit is over (it fires nothing more until `Reset`). */
    get spent() {
        return this.#spent;
    }

    /** Bodies inside the volume now (passing `mask` and `filter`), in the order they entered. */
    get inside() {
        return [...this.#inside];
    }

    /**
     * The volume as an axis-aligned core box plus a radius, in world space.
     * @returns {{ min: number[], max: number[], radius: number }}
     */
    Volume() {
        const { shape, size, radius, height, offset } = this.settings;
        const p = this.transform.position;
        const c = [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]];
        if (shape === "sphere") return { min: c, max: c, radius };
        if (shape === "capsule") {
            const half = Math.max(0, height / 2 - radius);
            return { min: [c[0], c[1] - half, c[2]], max: [c[0], c[1] + half, c[2]], radius };
        }
        const h = [size[0] / 2, size[1] / 2, size[2] / 2];
        return { min: [c[0] - h[0], c[1] - h[1], c[2] - h[2]], max: [c[0] + h[0], c[1] + h[1], c[2] + h[2]], radius: 0 };
    }

    /**
     * Whether a body passes `mask` and `filter` and overlaps the volume.
     * @param {TriggerShape} shape - From `Trigger.Shape`.
     * @param {{ min: number[], max: number[], radius: number }} [volume] - This trigger's `Volume()`.
     */
    Overlaps(shape, volume = this.Volume()) {
        if (!Collider3D.MaskHas(this.mask, shape.layer)) return false;
        if (shape.body?.object && (shape.body.object === this.transform || shape.body.object.transform === this.transform)) return false;
        if (this.filter && !shape.names.some(name => this.filter?.has(name))) return false;
        // Both are an axis-aligned box grown by a ball: they overlap when the boxes are within the radii.
        let gap = 0;
        for (let axis = 0; axis < 3; axis++) {
            const d = Math.max(0, volume.min[axis] - shape.max[axis], shape.min[axis] - volume.max[axis]);
            gap += d * d;
        }
        const reach = volume.radius + shape.radius;
        return gap <= reach * reach;
    }

    /**
     * Checks the bodies against the volume and returns the events of this step: `exit`s, then
     * `enter`s, then `stay`s (see the class notes for `mode`).
     * @param {readonly TriggerShape[]} shapes - The world's bodies (`Trigger.Shapes`), in a fixed order.
     * @returns {TriggerEvent[]}
     */
    Update(shapes) {
        const volume = this.Volume();
        /** @type {Map<any, TriggerShape>} */
        const now = new Map();
        for (const shape of shapes) if (this.Overlaps(shape, volume)) now.set(shape.body, shape);
        const previous = new Set(this.#inside);
        const left = this.#inside.filter(body => !now.has(body));
        const entered = [...now.keys()].filter(body => !previous.has(body));
        const stayed = this.#inside.filter(body => now.has(body));
        this.#inside = [...stayed, ...entered];
        /** @type {TriggerEvent[]} */
        const events = [];
        const other = body => now.get(body)?.other ?? this.#others.get(body) ?? "";
        const push = (event, body) => events.push({ event, body, other: other(body) });
        if (this.settings.mode === "once") {
            if (this.#owner && left.includes(this.#owner)) { push("exit", this.#owner); this.#owner = null; this.#spent = true; }
            if (!this.#spent && !this.#owner && entered.length) { this.#owner = entered[0]; push("enter", this.#owner); }
            else if (this.#owner && stayed.includes(this.#owner)) push("stay", this.#owner);
        } else {
            for (const body of left) push("exit", body);
            for (const body of entered) push("enter", body);
            for (const body of stayed) push("stay", body);
        }
        for (const body of left) this.#others.delete(body);
        for (const [body, shape] of now) this.#others.set(body, shape.other);
        return events;
    }

    /** Forgets who is inside without sending `exit` (the trigger was disabled). */
    Clear() {
        if (this.#owner) this.#spent = true;
        this.#owner = null;
        this.#inside = [];
        this.#others.clear();
    }

    /** Re-arms a `once` trigger: the next body that enters fires again. Bodies already inside do not. */
    Reset() {
        this.#spent = false;
        this.#owner = null;
    }
}
