// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { ActionManager } from "../../core/Input/ActionManager.js";
import { HeightfieldCollider3D } from "../Physics/HeightfieldCollider3D.js";
/** @import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js" */
/** @import { ActionSource } from "./CharacterController.js" */

/** The scene component name (`node.components.FollowCamera`). */
export const FOLLOW_CAMERA_COMPONENT = "FollowCamera";

/** Modes of a `FollowCamera`: `orbit` today; `chase` (a vehicle camera, SC2-08) is reserved and behaves as `orbit`. */
export const FOLLOW_CAMERA_MODES = Object.freeze(["orbit", "chase"]);

/** The actions a `FollowCamera` reads, by role, and their default action names. */
export const FOLLOW_CAMERA_ACTIONS = Object.freeze({
    orbitLeft: "CameraLeft", orbitRight: "CameraRight", orbitUp: "CameraUp", orbitDown: "CameraDown", zoomIn: "CameraZoomIn", zoomOut: "CameraZoomOut",
});

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

const DEG = Math.PI / 180;

/**
 * The canonical `FollowCamera` component: drives a camera that follows a target node.
 *
 * `mode: "orbit"` (the third-person camera): the camera sits `distance` from a pivot `height`
 * above the target, at `yaw` around it (0: on the target's +z side, looking towards -z) and
 * `pitch` above the horizon. Orbit and zoom come from actions (`inputMap`: `orbitLeft`,
 * `orbitRight`, `orbitUp`, `orbitDown`, `zoomIn`, `zoomOut`; ActionManager by default, the
 * same action map as the character) or from `Orbit` / `Zoom` in code (a mouse drag).
 * `chase` is reserved for the vehicle camera (SC2-08) and behaves as `orbit` until then.
 *
 * With `collide`, a sphere of `collisionRadius` is swept from the pivot to the camera
 * (`PhysicsWorld3D.ShapeCast`; a ray for terrains, stopped `collisionRadius` short), so the camera
 * comes closer instead of going through a wall or a hill, and it never ends less than that radius
 * above a terrain (heightfield colliders).
 * `lag` smooths the camera's motion (seconds; 0 follows exactly); collision is applied after it.
 *
 * @example
 * const follow = new FollowCamera({ distance: 6, pitch: 20 }, { camera: level.camera, target: player.transform, world: level.physics });
 * follow.Step(1 / 60);
 */
export class FollowCamera {
    /** The `FollowCamera` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Follow Camera",
        fields: Object.freeze([
            field({ key: "mode", type: "select", options: FOLLOW_CAMERA_MODES, default: "orbit", description: "orbit: third-person orbit camera. chase: reserved for the vehicle camera (behaves as orbit for now)." }),
            field({ key: "target", type: "string", default: "", description: "Id or name of the node to follow." }),
            field({ key: "distance", type: "number", min: 0.1, max: 500, step: 0.1, default: 6, description: "Distance from the pivot.", unit: "m" }),
            field({ key: "minDistance", type: "number", min: 0.1, max: 500, step: 0.1, default: 1.5, description: "Closest zoom.", unit: "m" }),
            field({ key: "maxDistance", type: "number", min: 0.1, max: 500, step: 0.1, default: 15, description: "Farthest zoom.", unit: "m" }),
            field({ key: "height", type: "number", min: -10, max: 50, step: 0.05, default: 1.5, description: "Pivot height above the target's position.", unit: "m" }),
            field({ key: "yaw", type: "number", min: -360, max: 360, step: 1, default: 0, description: "Initial angle around the target (0: on its +z side).", unit: "deg" }),
            field({ key: "pitch", type: "number", min: -89, max: 89, step: 1, default: 20, description: "Initial angle above the horizon.", unit: "deg" }),
            field({ key: "minPitch", type: "number", min: -89, max: 89, step: 1, default: -20, description: "Lowest pitch.", unit: "deg" }),
            field({ key: "maxPitch", type: "number", min: -89, max: 89, step: 1, default: 70, description: "Highest pitch.", unit: "deg" }),
            field({ key: "orbitSpeed", type: "number", min: 0, max: 1440, step: 5, default: 120, description: "Orbit rate while an orbit action is held.", unit: "deg/s" }),
            field({ key: "zoomSpeed", type: "number", min: 0, max: 100, step: 0.5, default: 6, description: "Zoom rate while a zoom action is held.", unit: "m/s" }),
            field({ key: "lag", type: "number", min: 0, max: 5, step: 0.01, default: 0, description: "Smoothing time of the camera's motion (0: none).", unit: "s" }),
            field({ key: "collide", type: "boolean", default: true, description: "Keep the camera out of colliders and above terrains." }),
            field({ key: "collisionRadius", type: "number", min: 0, max: 5, step: 0.05, default: 0.3, description: "Radius of the camera's collision sphere.", unit: "m" }),
            field({ key: "inputMap", type: "json", default: { ...FOLLOW_CAMERA_ACTIONS }, description: "Action read for each role: orbitLeft, orbitRight, orbitUp, orbitDown, zoomIn, zoomOut." }),
        ]),
    });

    /** A `FollowCamera` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(FollowCamera.schema.fields, values);
    }

    /**
     * @param {Record<string, any> | undefined} values - `FollowCamera` component values (undefined = schema defaults).
     * @param {Object} options
     * @param {any} options.camera - What it drives: a camera with `position` and `target` (and
     *   `SetPosition` / `LookAt`, like PerspectiveCamera), or a getter of one (a level's current camera).
     * @param {{ position: number[] }} options.target - The followed transform.
     * @param {PhysicsWorld3D|null} [options.world] - What it collides with.
     * @param {(body: any) => boolean} [options.ignore] - World bodies the camera passes through (the target's own).
     * @param {ActionSource} [options.input] - Where actions are read (default: ActionManager).
     */
    constructor(values, { camera, target, world = null, ignore = () => false, input = ActionManager }) {
        const settings = FollowCamera.Resolve(values);
        this.settings = settings;
        this.actions = { ...FOLLOW_CAMERA_ACTIONS, ...(settings.inputMap && typeof settings.inputMap === "object" ? settings.inputMap : {}) };
        this.camera = camera;
        this.target = target;
        this.world = world;
        this.ignore = ignore;
        this.input = input;
        /** Current orbit angles (degrees) and distance. */
        this.yaw = settings.yaw;
        this.pitch = Math.min(settings.maxPitch, Math.max(settings.minPitch, settings.pitch));
        this.distance = Math.min(settings.maxDistance, Math.max(settings.minDistance, settings.distance));
        /** The camera's world position after the last step (null before the first). */
        this.position = /** @type {number[]|null} */ (null);
        /** The pivot it looked at in the last step. */
        this.pivot = [0, 0, 0];
        /** Distance actually used in the last step (shorter than `distance` when something was in the way). */
        this.actualDistance = this.distance;
        if (settings.mode === "chase") console.warn("FollowCamera: mode \"chase\" is reserved (SC2-08); it behaves as \"orbit\" for now.");
    }

    /** Turns the orbit (degrees; positive yaw goes right, positive pitch goes up). @param {number} yaw @param {number} [pitch] */
    Orbit(yaw, pitch = 0) {
        const s = this.settings;
        this.yaw = ((this.yaw + yaw) % 360 + 540) % 360 - 180;
        this.pitch = Math.min(s.maxPitch, Math.max(s.minPitch, this.pitch + pitch));
    }

    /** Moves closer (negative) or farther (positive), within the zoom limits. @param {number} amount */
    Zoom(amount) {
        const s = this.settings;
        this.distance = Math.min(s.maxDistance, Math.max(s.minDistance, this.distance + amount));
    }

    /** @param {keyof typeof FOLLOW_CAMERA_ACTIONS} role */
    #Value(role) {
        return Math.min(1, Math.max(0, Number(this.input?.GetActionValue?.(this.actions[role])) || 0));
    }

    /** The driven camera now. */
    #Camera() {
        return typeof this.camera === "function" ? this.camera() : this.camera;
    }

    /**
     * Reads the orbit and zoom actions, then places and aims the camera (after the target moved).
     * @param {number} dt - Seconds.
     */
    Step(dt) {
        const s = this.settings;
        const turn = s.orbitSpeed * dt;
        this.Orbit((this.#Value("orbitRight") - this.#Value("orbitLeft")) * turn, (this.#Value("orbitUp") - this.#Value("orbitDown")) * turn);
        this.Zoom((this.#Value("zoomOut") - this.#Value("zoomIn")) * s.zoomSpeed * dt);

        const t = this.target.position;
        const pivot = [t[0], t[1] + s.height, t[2]];
        const yaw = this.yaw * DEG, pitch = this.pitch * DEG;
        const direction = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
        let distance = this.distance;
        let desired = pivot.map((value, k) => value + direction[k] * distance);

        if (this.position && s.lag > 0) {
            const follow = 1 - Math.exp(-dt / s.lag);
            desired = this.position.map((value, k) => value + (desired[k] - value) * follow);
        }
        if (s.collide && this.world) desired = this.#Collide(pivot, desired);
        this.actualDistance = Math.hypot(desired[0] - pivot[0], desired[1] - pivot[1], desired[2] - pivot[2]);
        this.position = desired;
        this.pivot = pivot;

        const camera = this.#Camera();
        if (!camera) return;
        if (typeof camera.SetPosition === "function") camera.SetPosition(desired[0], desired[1], desired[2]);
        else if (Array.isArray(camera.position)) for (let k = 0; k < 3; k++) camera.position[k] = desired[k];
        if (typeof camera.LookAt === "function") camera.LookAt(pivot);
        else if (Array.isArray(camera.target)) for (let k = 0; k < 3; k++) camera.target[k] = pivot[k];
    }

    /** The camera position moved in front of anything between the pivot and it, and above terrains. */
    #Collide(pivot, desired) {
        const world = /** @type {PhysicsWorld3D} */ (this.world);
        const radius = this.settings.collisionRadius;
        const ray = [desired[0] - pivot[0], desired[1] - pivot[1], desired[2] - pivot[2]];
        const length = Math.hypot(ray[0], ray[1], ray[2]);
        let position = desired;
        if (length > 1e-9) {
            // Colliders: a sphere sweep. Terrains: a ray (cheaper over long grazing paths), kept
            // `radius` short of the hit; the clamp below keeps the sphere's centre above them.
            const sweep = world.ShapeCast({ radius }, pivot, ray, length, { filter: body => !this.ignore(body) && !(body.collider instanceof HeightfieldCollider3D) });
            const ground = world.Raycast(pivot, ray, length, { filter: body => !this.ignore(body) && body.collider instanceof HeightfieldCollider3D });
            const reach = Math.min(sweep ? sweep.distance : length, ground ? Math.max(0, ground.distance - radius) : length);
            if (reach < length) position = pivot.map((value, k) => value + (ray[k] / length) * reach);
        }
        // Never below a terrain: the sweep can start inside a hill the pivot is under.
        for (const body of world.bodies) {
            if (body.enabled === false || !(body.collider instanceof HeightfieldCollider3D) || body.collider.isTrigger || this.ignore(body)) continue;
            const terrain = body.collider.terrain;
            if (!terrain.Contains(position[0], position[2])) continue;
            const floor = terrain.HeightAt(position[0], position[2]) + radius;
            if (position[1] < floor) position = [position[0], floor, position[2]];
        }
        return position;
    }
}
