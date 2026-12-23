// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import { ActionManager } from "../../core/Input/ActionManager.js";
import { Input } from "../../core/Input/Input.js";

/** The scene component name (`node.components.FreeFlyCamera`). */
export const FREE_FLY_CAMERA_COMPONENT = "FreeFlyCamera";

/** The actions a `FreeFlyCamera` reads, by role, and their default action names. */
export const FREE_FLY_CAMERA_ACTIONS = Object.freeze({
    forward: "UP", back: "DOWN", left: "LEFT", right: "RIGHT", rise: "RISE", sink: "SINK", fast: "FAST",
    lookLeft: "LOOK_LEFT", lookRight: "LOOK_RIGHT", lookUp: "LOOK_UP", lookDown: "LOOK_DOWN",
});

/**
 * What a `FreeFlyCamera` stays `clearance` above: the higher of its terrain and its floor (`max`),
 * the terrain only (`terrain`; the floor where there is no terrain), the floor only (`floor`), or
 * nothing (`none`).
 */
export const FREE_FLY_GROUND = Object.freeze(/** @type {const} */ (["max", "terrain", "floor", "none"]));

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

/**
 * @typedef {Object} FlyCameraTarget A camera a `FreeFlyCamera` drives: `position` and `target`
 *   arrays it writes in place, and `UpdateView()` (PerspectiveCamera).
 * @property {number[]} position
 * @property {number[]} target
 * @property {() => any} UpdateView
 */

/**
 * @typedef {Object} FlyActionSource Where a `FreeFlyCamera` reads its actions (ActionManager by default).
 * @property {(name: string) => number} GetActionValue
 */

/**
 * The canonical `FreeFlyCamera` component (MF-20): free flight for a level's camera. The movement
 * actions move it along the view (forward / back) and sideways, rise and sink move it up and
 * down, `fast` multiplies the speed; the look actions (a right stick) turn it, and so does
 * dragging with the left or right mouse button. The camera never goes below `clearance` over its
 * ground (`ground`: a Terrain3D node named by `terrain`, a flat `floor`, or both). Movement is
 * scaled by the frame time; pitch stays within ±`maxPitch`.
 *
 * Starting (`active`, or `enabled` set to true by a game), it takes over the camera's current
 * pose (`TakeOver`). A step allocates nothing: the pose is written into the camera's `position`
 * and `target` arrays and its view rebuilt once.
 *
 * ```json
 * { "id": "free_camera", "type": "Node3D", "components": { "FreeFlyCamera": { "active": false, "terrain": "terrain" } } }
 * ```
 *
 * `Level3D.BuildFromScene` starts every scene node that has one (`flyCameras`, also kept as
 * `sceneFlyCameras`), each driving the level's camera on the frame update; a game finds one with
 * `flyCameras.Find(id)` and turns it on and off with `enabled`.
 *
 * @example
 * const fly = new FreeFlyCamera({ speed: 10, terrain: "" }, { camera: level.camera });
 * fly.groundAt = (x, z) => (Math.abs(x) > 4.8 ? 0.15 : 0);   // a ground of the game's own
 * fly.Update(dt);
 */
export class FreeFlyCamera {
    /** The `FreeFlyCamera` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Free Fly Camera",
        fields: Object.freeze([
            field({ key: "active", type: "boolean", default: true, description: "Drives the level's camera from the start (a game turns it on and off with enabled)." }),
            field({ key: "speed", type: "number", min: 0, max: 1000, step: 0.5, default: 6, unit: "m/s", description: "Flying speed." }),
            field({ key: "fastMultiplier", type: "number", min: 1, max: 100, step: 0.5, default: 4, description: "Speed multiplier while the fast action is held." }),
            field({ key: "fastThreshold", type: "number", min: 0, max: 1, step: 0.05, default: 0.5, description: "Value of the fast action above which it counts as held (an analog trigger)." }),
            field({ key: "yawSpeed", type: "number", min: 0, max: 20, step: 0.1, default: 1.6, unit: "rad/s", description: "Turn rate of the look-left / look-right actions at full deflection." }),
            field({ key: "pitchSpeed", type: "number", min: 0, max: 20, step: 0.1, default: 1.2, unit: "rad/s", description: "Turn rate of the look-up / look-down actions at full deflection." }),
            field({ key: "dragLook", type: "boolean", default: true, description: "Look around by dragging with the left or right mouse button." }),
            field({ key: "dragSensitivity", type: "number", min: 0, max: 0.1, step: 0.0005, default: 0.0035, unit: "rad/px", description: "Turn per pixel dragged." }),
            field({ key: "maxPitch", type: "number", min: 0, max: 1.57, step: 0.05, default: 1.35, unit: "rad", description: "Highest angle above (and below) the horizon." }),
            field({ key: "clearance", type: "number", min: 0, max: 100, step: 0.05, default: 0.4, unit: "m", description: "Lowest height of the camera over its ground." }),
            field({ key: "ground", type: "select", options: FREE_FLY_GROUND, default: "max", description: "What the camera stays above: the higher of the terrain and the floor (max), the terrain (the floor where there is none), the floor, or nothing (none)." }),
            field({ key: "terrain", type: "string", default: "", description: "Id or name of the Terrain3D node under the camera (empty: none)." }),
            field({ key: "floor", type: "number", min: -10000, max: 10000, step: 0.05, default: 0, unit: "m", description: "Height of a flat ground (water, a floor)." }),
            field({ key: "inputMap", type: "json", default: { ...FREE_FLY_CAMERA_ACTIONS }, description: "Action read for each role: forward, back, left, right, rise, sink, fast, lookLeft, lookRight, lookUp, lookDown." }),
        ]),
    });

    /** A `FreeFlyCamera` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        const settings = SceneComponents.ResolveFields(FreeFlyCamera.schema.fields, values);
        settings.inputMap = { ...FREE_FLY_CAMERA_ACTIONS, ...(isObject(settings.inputMap) ? settings.inputMap : {}) };
        return settings;
    }

    /** @type {boolean} */ #enabled = false;
    /** True until the next step takes over the camera's pose (set when the camera is turned on). */
    #takeOver = true;
    /** The pointer position of the last dragging step (valid while `#dragging`). */
    #pointerX = 0;
    #pointerY = 0;
    #dragging = false;

    /**
     * @param {Record<string, any>|undefined} values - `FreeFlyCamera` component values (undefined = schema defaults).
     * @param {Object} options
     * @param {FlyCameraTarget|(() => FlyCameraTarget|null)} options.camera - The camera it drives, or a getter of it (a level's current camera).
     * @param {{ HeightAt(x: number, z: number): number }|null} [options.terrain] - The terrain under the camera (the `terrain` node's Terrain3D).
     * @param {FlyActionSource} [options.input] - Where actions are read (default: ActionManager).
     * @param {() => any} [options.mouse] - The mouse (`buttons`, `position`; default: `Input.instance.mouse`).
     */
    constructor(values, { camera, terrain = null, input = ActionManager, mouse = () => Input.instance?.mouse }) {
        const v = FreeFlyCamera.Resolve(values);
        this.camera = camera;
        this.terrain = terrain;
        this.input = input;
        this.mouse = mouse;
        /** @type {number} */ this.speed = v.speed;
        /** @type {number} */ this.fastMultiplier = v.fastMultiplier;
        /** @type {number} */ this.fastThreshold = v.fastThreshold;
        /** @type {number} */ this.yawSpeed = v.yawSpeed;
        /** @type {number} */ this.pitchSpeed = v.pitchSpeed;
        /** @type {boolean} */ this.dragLook = v.dragLook;
        /** @type {number} */ this.dragSensitivity = v.dragSensitivity;
        /** @type {number} */ this.maxPitch = v.maxPitch;
        /** @type {number} */ this.clearance = v.clearance;
        /** @type {"max"|"terrain"|"floor"|"none"} */ this.ground = v.ground;
        /** @type {number} */ this.floor = v.floor;
        /** @type {Record<keyof typeof FREE_FLY_CAMERA_ACTIONS, string>} */ this.inputMap = v.inputMap;
        /**
         * A ground of the game's own, `(x, z) => height`, used instead of `ground` / `terrain` /
         * `floor` when set.
         * @type {((x: number, z: number) => number)|null}
         */
        this.groundAt = null;
        /** Heading (rad, 0: looking down −z, growing to the right). */
        this.yaw = 0;
        /** Angle above the horizon (rad). */
        this.pitch = 0;
        /** The view direction of the last step (unit). */
        this.forward = [0, 0, -1];
        /** The right direction of the last step (unit, horizontal). */
        this.right = [1, 0, 0];
        this.enabled = v.active;
    }

    /** Whether it drives the camera. Turning it on takes over the camera's pose at the next step. */
    get enabled() {
        return this.#enabled;
    }

    set enabled(value) {
        const on = Boolean(value);
        if (on && !this.#enabled) this.#takeOver = true;
        this.#enabled = on;
    }

    /** The driven camera now. @returns {FlyCameraTarget|null} */
    #Camera() {
        return typeof this.camera === "function" ? this.camera() : this.camera;
    }

    /** Starts from the camera's current pose: heading and pitch from its position towards its target. */
    TakeOver() {
        this.#takeOver = false;
        this.#dragging = false;
        const camera = this.#Camera();
        if (!camera) return;
        const p = camera.position, t = camera.target;
        const dx = t ? t[0] - p[0] : 0, dy = t ? t[1] - p[1] : 0, dz = t ? t[2] - p[2] : -1;
        this.yaw = Math.atan2(dx, -dz);
        this.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    }

    /**
     * The ground height under world x, z (see `ground`; `-Infinity` for none).
     * @param {number} x
     * @param {number} z
     * @returns {number}
     */
    GroundAt(x, z) {
        if (this.groundAt) return this.groundAt(x, z);
        if (this.ground === "none") return -Infinity;
        if (this.ground === "floor" || !this.terrain) return this.floor;
        const height = this.terrain.HeightAt(x, z);
        return this.ground === "max" ? Math.max(height, this.floor) : height;
    }

    /** One frame: reads the actions and the mouse, then moves and aims the camera. @param {number} dt */
    Update(dt) {
        if (!this.#enabled) return;
        const camera = this.#Camera();
        if (!camera) return;
        if (this.#takeOver) this.TakeOver();
        const input = this.input, map = this.inputMap;
        this.yaw += (input.GetActionValue(map.lookRight) - input.GetActionValue(map.lookLeft)) * this.yawSpeed * dt;
        this.pitch += (input.GetActionValue(map.lookUp) - input.GetActionValue(map.lookDown)) * this.pitchSpeed * dt;
        const mouse = this.dragLook ? this.mouse() : null;
        if (mouse && (mouse.buttons[0] || mouse.buttons[2])) {
            const x = mouse.position.x, y = mouse.position.y;
            if (this.#dragging) {
                this.yaw += (x - this.#pointerX) * this.dragSensitivity;
                this.pitch -= (y - this.#pointerY) * this.dragSensitivity;
            }
            this.#pointerX = x; this.#pointerY = y; this.#dragging = true;
        } else this.#dragging = false;
        this.pitch = Math.max(-this.maxPitch, Math.min(this.maxPitch, this.pitch));
        const forward = this.forward, right = this.right;
        forward[0] = Math.sin(this.yaw) * Math.cos(this.pitch);
        forward[1] = Math.sin(this.pitch);
        forward[2] = -Math.cos(this.yaw) * Math.cos(this.pitch);
        right[0] = Math.cos(this.yaw); right[1] = 0; right[2] = Math.sin(this.yaw);
        const speed = this.speed * (input.GetActionValue(map.fast) > this.fastThreshold ? this.fastMultiplier : 1) * dt;
        const move = input.GetActionValue(map.forward) - input.GetActionValue(map.back);
        const strafe = input.GetActionValue(map.right) - input.GetActionValue(map.left);
        const lift = input.GetActionValue(map.rise) - input.GetActionValue(map.sink);
        const p = camera.position;
        for (let k = 0; k < 3; k++) p[k] += (forward[k] * move + right[k] * strafe) * speed;
        p[1] += lift * speed;
        p[1] = Math.max(p[1], this.GroundAt(p[0], p[2]) + this.clearance);
        const t = camera.target;
        for (let k = 0; k < 3; k++) t[k] = p[k] + forward[k];
        camera.UpdateView();
    }

    /**
     * Starts a scene's `FreeFlyCamera` nodes, each driving the camera `camera` gives; `terrain(id)`
     * is the Terrain3D of the node a component's `terrain` names (by id, else name).
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} options
     * @param {FlyCameraTarget|(() => FlyCameraTarget|null)} options.camera
     * @param {(node: Record<string, any>) => any} [options.terrain] - A Terrain3D node's terrain.
     * @param {FlyActionSource} [options.input]
     * @returns {FreeFlyCameraSet}
     */
    static Attach(document, { camera, terrain = () => null, input = ActionManager }) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        const set = new FreeFlyCameraSet();
        for (const node of doc.Nodes()) {
            const values = doc.Components(node)[FREE_FLY_CAMERA_COMPONENT];
            if (!values) continue;
            const name = String(values.terrain ?? "");
            const terrainNode = name ? doc.Node(name) ?? doc.Nodes().find(candidate => candidate.name === name) ?? null : null;
            if (name && !terrainNode) console.warn(`FreeFlyCamera on "${node.name ?? node.id}": terrain "${name}" is not a node of the scene.`);
            set.Add(node, new FreeFlyCamera(values, { camera, terrain: terrainNode ? terrain(terrainNode) ?? null : null, input }));
        }
        return set;
    }
}

/** The `FreeFlyCamera`s `FreeFlyCamera.Attach` started, in scene order and by node id or name. */
export class FreeFlyCameraSet {
    constructor() {
        /** @type {FreeFlyCamera[]} */ this.cameras = [];
        /** @type {Map<string, FreeFlyCamera>} */ this.byId = new Map();
        /** @type {Map<string, string>} name -> id */ this.names = new Map();
    }

    /** True when the scene has any. */
    get active() {
        return this.cameras.length > 0;
    }

    /** @param {Record<string, any>} node @param {FreeFlyCamera} camera */
    Add(node, camera) {
        this.cameras.push(camera);
        this.byId.set(node.id, camera);
        if (node.name && !this.names.has(node.name)) this.names.set(node.name, node.id);
    }

    /** A node's camera (by id, else by name), or null. @param {string} id */
    Find(id) {
        return this.byId.get(id) ?? this.byId.get(this.names.get(id) ?? "") ?? null;
    }

    /** Level entity hook: steps every enabled camera once per frame. @param {number} dt */
    OnUpdate(dt) {
        for (const camera of this.cameras) camera.Update(dt);
    }
}

/** @param {unknown} value @returns {value is Record<string, any>} */
function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
