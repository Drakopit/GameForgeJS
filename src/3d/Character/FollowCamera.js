// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { ActionManager } from "../../core/Input/ActionManager.js";
import { HeightfieldCollider3D } from "../Physics/HeightfieldCollider3D.js";
import { Collider3D } from "../Physics/Collider3D.js";
/** @import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js" */
/** @import { ActionSource } from "./CharacterController.js" */

/** The scene component name (`node.components.FollowCamera`). */
export const FOLLOW_CAMERA_COMPONENT = "FollowCamera";

/** Modes of a `FollowCamera`: `orbit` (third-person orbit) and `chase` (a vehicle camera behind the target's heading). */
export const FOLLOW_CAMERA_MODES = Object.freeze(["orbit", "chase"]);

/** The actions a `FollowCamera` reads, by role, and their default action names. */
export const FOLLOW_CAMERA_ACTIONS = Object.freeze({
    orbitLeft: "CameraLeft", orbitRight: "CameraRight", orbitUp: "CameraUp", orbitDown: "CameraDown", zoomIn: "CameraZoomIn", zoomOut: "CameraZoomOut",
});

/** What `chase` aligns behind: the target's velocity (its travel, a drift included) or its facing (its local +z). */
export const FOLLOW_CAMERA_ALIGN = Object.freeze(["velocity", "facing"]);

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

const DEG = Math.PI / 180;
const TAU = 2 * Math.PI;
/** Horizontal speeds (m/s) over which `alignTo: "velocity"` blends from the facing to the travel direction. */
const ALIGN_SPEED_MIN = 1, ALIGN_SPEED_MAX = 3;

const clamp01 = value => Math.min(1, Math.max(0, value));
const smoothstep = (a, b, value) => { const x = clamp01((value - a) / (b - a)); return x * x * (3 - 2 * x); };
/** An angle in (-pi, pi]. */
const wrap = angle => angle - TAU * Math.round(angle / TAU);

/**
 * One step of a critically damped spring of smoothing time `lag` (trails a goal moving at a
 * constant speed by `lag` seconds; no overshoot) towards a goal that moves linearly from `goal0`
 * to `goal1` during `dt`: the exact solution, so the result does not depend on how a time span is
 * cut into steps (frame-rate independent for a piecewise-linear goal). `lag <= 0` snaps.
 * @param {number} x @param {number} v - Value and its rate.
 * @param {number} goal0 @param {number} goal1 - Goal at the start and at the end of the step.
 * @param {number} lag @param {number} dt
 * @returns {[number, number]} New value and rate.
 */
function SpringStep(x, v, goal0, goal1, lag, dt) {
    const rate = dt > 0 ? (goal1 - goal0) / dt : 0;
    if (!(lag > 0) || !(dt > 0)) return [goal1, rate];
    const w = 2 / lag, offset = 2 * rate / w;
    const f0 = x - goal0 + offset, d0 = v - rate, c = d0 + w * f0, e = Math.exp(-w * dt);
    return [goal1 + (f0 + c * dt) * e - offset, rate + (d0 - w * c * dt) * e];
}

/**
 * The canonical `FollowCamera` component: drives a camera that follows a target node.
 *
 * `mode: "orbit"` (the third-person camera): the camera sits `distance` from a pivot `height`
 * above the target, at `yaw` around it (0: on the target's +z side, looking towards -z) and
 * `pitch` above the horizon. Orbit and zoom come from actions (`inputMap`: `orbitLeft`,
 * `orbitRight`, `orbitUp`, `orbitDown`, `zoomIn`, `zoomOut`; ActionManager by default, the
 * same action map as the character) or from `Orbit` / `Zoom` in code (a mouse drag).
 *
 * `mode: "chase"` (the vehicle camera, SC2-08): the camera sits `distance` behind the target's
 * heading (`alignTo`: its velocity, so a drift shows, or its facing), `pitch` above it, on a
 * spring arm: critically damped springs on the followed point (`lag`) and on the heading
 * (`headingLag`), exact for a goal moving linearly within a step, so 60, 120 or 144 Hz steps give
 * the same motion. It aims `lookAhead` seconds ahead along the velocity (at most `maxLookAhead`).
 * The field of view goes from `minFov` at `fovSpeedMin` to `maxFov` at `fovSpeedMax` (km/h;
 * smoothed over `fovLag`) and is written to the camera's `fov`. Shake: a smooth deterministic
 * noise of `shakeAmplitude` metres (at `shakeFrequency`) scaled by the speed (from `shakeSpeedMin`
 * to `fovSpeedMax`), by `shakeProperty` of the `source` (e.g. `lateralG`, `driftAngle` or
 * `wheels.slip`; times `shakePropertyScale`) and by `Shake(amount)` impulses (all decaying over
 * `shakeDecay`). Speeds and velocities come from `source` (a VehicleBody: `speedKmh`,
 * `rigidbody.velocity`; or any `{ velocity }`), else from the target's motion. With `collide`, the
 * spring point and the camera are swept from the target (sphere of `collisionRadius`, `collisionMask`
 * layers), so neither enters a collider (shake included); the arm shortens at once and comes back
 * out over `collisionRecover`. Orbit actions turn the chase camera away from behind (`yaw` is the
 * offset; 0: behind).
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
            field({ key: "mode", type: "select", options: FOLLOW_CAMERA_MODES, default: "orbit", description: "orbit: third-person orbit camera. chase: vehicle camera behind the target's heading (spring arm, look-ahead, speed FOV, shake)." }),
            field({ key: "target", type: "string", default: "", description: "Id or name of the node to follow." }),
            field({ key: "distance", type: "number", min: 0.1, max: 500, step: 0.1, default: 6, description: "Distance from the pivot.", unit: "m" }),
            field({ key: "minDistance", type: "number", min: 0.1, max: 500, step: 0.1, default: 1.5, description: "Closest zoom.", unit: "m" }),
            field({ key: "maxDistance", type: "number", min: 0.1, max: 500, step: 0.1, default: 15, description: "Farthest zoom.", unit: "m" }),
            field({ key: "height", type: "number", min: -10, max: 50, step: 0.05, default: 1.5, description: "Pivot height above the target's position.", unit: "m" }),
            field({ key: "yaw", type: "number", min: -360, max: 360, step: 1, default: 0, description: "Initial angle around the target (0: on its +z side). chase: offset from behind the heading.", unit: "deg" }),
            field({ key: "pitch", type: "number", min: -89, max: 89, step: 1, default: 20, description: "Initial angle above the horizon.", unit: "deg" }),
            field({ key: "minPitch", type: "number", min: -89, max: 89, step: 1, default: -20, description: "Lowest pitch.", unit: "deg" }),
            field({ key: "maxPitch", type: "number", min: -89, max: 89, step: 1, default: 70, description: "Highest pitch.", unit: "deg" }),
            field({ key: "orbitSpeed", type: "number", min: 0, max: 1440, step: 5, default: 120, description: "Orbit rate while an orbit action is held.", unit: "deg/s" }),
            field({ key: "zoomSpeed", type: "number", min: 0, max: 100, step: 0.5, default: 6, description: "Zoom rate while a zoom action is held.", unit: "m/s" }),
            field({ key: "lag", type: "number", min: 0, max: 5, step: 0.01, default: 0, description: "Smoothing time of the camera's motion (0: none). chase: how far in time the spring arm trails the target.", unit: "s" }),
            field({ key: "collide", type: "boolean", default: true, description: "Keep the camera out of colliders and above terrains." }),
            field({ key: "collisionRadius", type: "number", min: 0, max: 5, step: 0.05, default: 0.3, description: "Radius of the camera's collision sphere.", unit: "m" }),
            field({ key: "collisionMask", type: "number", min: 0, max: Collider3D.ALL_LAYERS, step: 1, default: Collider3D.ALL_LAYERS, description: "Layers the camera collides with: bit n is layer n (4294967295 = all)." }),
            field({ key: "alignTo", type: "select", options: FOLLOW_CAMERA_ALIGN, default: "velocity", description: "chase: stay behind the target's velocity (shows drifts) or its facing." }),
            field({ key: "headingLag", type: "number", min: 0, max: 5, step: 0.01, default: 0.25, description: "chase: smoothing time of the camera's turn behind the heading (0: rigid).", unit: "s" }),
            field({ key: "lookAhead", type: "number", min: 0, max: 5, step: 0.01, default: 0.3, description: "chase: aims this far ahead along the velocity.", unit: "s" }),
            field({ key: "maxLookAhead", type: "number", min: 0, max: 100, step: 0.1, default: 6, description: "chase: longest look-ahead.", unit: "m" }),
            field({ key: "minFov", type: "number", min: 1, max: 179, step: 0.5, default: 60, description: "chase: vertical field of view at fovSpeedMin and below.", unit: "deg" }),
            field({ key: "maxFov", type: "number", min: 1, max: 179, step: 0.5, default: 75, description: "chase: vertical field of view at fovSpeedMax and above.", unit: "deg" }),
            field({ key: "fovSpeedMin", type: "number", min: 0, max: 1000, step: 1, default: 20, description: "chase: speed where the field of view starts to widen.", unit: "km/h" }),
            field({ key: "fovSpeedMax", type: "number", min: 0, max: 1000, step: 1, default: 200, description: "chase: speed where the field of view reaches maxFov (and the speed shake its full amplitude).", unit: "km/h" }),
            field({ key: "fovLag", type: "number", min: 0, max: 5, step: 0.01, default: 0.4, description: "chase: smoothing time of the field of view (0: none).", unit: "s" }),
            field({ key: "shakeAmplitude", type: "number", min: 0, max: 2, step: 0.005, default: 0.02, description: "chase: camera shake at full intensity (0: no shake).", unit: "m" }),
            field({ key: "shakeFrequency", type: "number", min: 0.1, max: 60, step: 0.1, default: 9, description: "chase: main frequency of the shake.", unit: "Hz" }),
            field({ key: "shakeSpeedMin", type: "number", min: 0, max: 1000, step: 1, default: 120, description: "chase: speed where the speed shake starts (full at fovSpeedMax).", unit: "km/h" }),
            field({ key: "shakeProperty", type: "string", default: "lateralG", description: "chase: property of the followed vehicle that adds shake (e.g. lateralG, driftAngle, wheels.slip; empty: none)." }),
            field({ key: "shakePropertyScale", type: "number", min: 0, max: 10, step: 0.01, default: 0.5, description: "chase: shake intensity per unit of shakeProperty." }),
            field({ key: "shakeDecay", type: "number", min: 0.01, max: 5, step: 0.01, default: 0.3, description: "chase: how fast the shake intensity follows and an impulse dies out.", unit: "s" }),
            field({ key: "collisionRecover", type: "number", min: 0, max: 5, step: 0.01, default: 0.3, description: "chase: time for the arm to come back out after an obstacle shortened it (it shortens at once).", unit: "s" }),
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
     * @param {any} [options.source] - chase: what speed, velocity and the shake property are read
     *   from (a VehicleBody, a body record with a `rigidbody`, any `{ velocity, speedKmh }`, or a getter
     *   of one); without it they come from the target's motion.
     */
    constructor(values, { camera, target, world = null, ignore = () => false, input = ActionManager, source = null }) {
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
        /** chase: where speed, velocity and the shake property are read (see the constructor). */
        this.source = source;
        /** @type {number} chase: the field of view written to the camera in the last step (degrees). */
        this.fov = settings.minFov;
        /** chase: the speed it saw in the last step (km/h). */
        this.speedKmh = 0;
        /** chase: the point it aimed at in the last step. */
        this.lookTarget = [0, 0, 0];
        /** chase: the shake offset added in the last step (before collision). */
        this.shakeOffset = [0, 0, 0];
        /** chase: the shake intensity of the last step (1: `shakeAmplitude`). */
        this.shakeIntensity = 0;
    }

    /** chase: adds a shake impulse (1 = `shakeAmplitude`) that dies out over `shakeDecay`. @param {number} [amount] */
    Shake(amount = 1) {
        this.#impulse += Math.max(0, Number(amount) || 0);
    }

    /** chase spring state (null before the first chase step). @type {{ anchor: number[], anchorRate: number[], anchorGoal: number[], heading: number, headingRate: number, headingGoal: number, look: number[], lookRate: number[], lookGoal: number[], fovRate: number, fovGoal: number, arm: number, last: number[] }|null} */
    #chase = null;
    #impulse = 0;
    #shakeLevel = 0;
    #time = 0;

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
        if (s.mode === "chase") { this.#StepChase(dt); return; }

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
        const ray = [desired[0] - pivot[0], desired[1] - pivot[1], desired[2] - pivot[2]];
        const length = Math.hypot(ray[0], ray[1], ray[2]);
        let position = desired;
        if (length > 1e-9) {
            const reach = this.#Reach(pivot, ray, length);
            if (reach < length) position = pivot.map((value, k) => value + (ray[k] / length) * reach);
        }
        return this.#AboveTerrain(position);
    }

    /** How far a camera sphere goes from `from` along `ray` (of `length`) before it touches something. */
    #Reach(from, ray, length) {
        const world = /** @type {PhysicsWorld3D} */ (this.world);
        const radius = this.settings.collisionRadius, mask = this.settings.collisionMask;
        // Colliders: a sphere sweep. Terrains: a ray (cheaper over long grazing paths), kept
        // `radius` short of the hit; `#AboveTerrain` keeps the sphere's centre above them.
        const sweep = world.ShapeCast({ radius }, from, ray, length, { mask, filter: body => !this.ignore(body) && !(body.collider instanceof HeightfieldCollider3D) });
        const ground = world.Raycast(from, ray, length, { mask, filter: body => !this.ignore(body) && body.collider instanceof HeightfieldCollider3D });
        return Math.min(sweep ? sweep.distance : length, ground ? Math.max(0, ground.distance - radius) : length);
    }

    /** Never below a terrain: the sweep can start inside a hill the pivot is under. @param {number[]} position */
    #AboveTerrain(position) {
        const world = /** @type {PhysicsWorld3D} */ (this.world);
        const radius = this.settings.collisionRadius, mask = this.settings.collisionMask;
        for (const body of world.bodies) {
            if (body.enabled === false || !(body.collider instanceof HeightfieldCollider3D) || body.collider.isTrigger || this.ignore(body)) continue;
            if (!Collider3D.MaskHas(mask, body.collider.layer)) continue;
            const terrain = body.collider.terrain;
            if (!terrain.Contains(position[0], position[2])) continue;
            const floor = terrain.HeightAt(position[0], position[2]) + radius;
            if (position[1] < floor) position = [position[0], floor, position[2]];
        }
        return position;
    }

    /** chase: the source object now (a getter is called). */
    #Source() {
        return typeof this.source === "function" ? this.source() : this.source;
    }

    /** chase: the value of `shakeProperty` on the source (a dotted path; arrays give their largest magnitude). */
    #Property(source) {
        const path = String(this.settings.shakeProperty ?? "").trim();
        if (!path || !source) return 0;
        let values = [source];
        for (const key of path.split(".")) values = values.flatMap(value => {
            const next = value?.[key];
            return Array.isArray(next) ? next : [next];
        });
        let best = 0;
        for (const value of values) if (typeof value === "number" && Number.isFinite(value)) best = Math.max(best, Math.abs(value));
        return best;
    }

    /** chase: the target's facing yaw (radians about +y, 0 = +z), from its Euler rotation (XYZ), or null. */
    #Facing() {
        const r = /** @type {any} */ (this.target).rotation;
        if (!r || typeof r.y !== "number") return null;
        const x = Math.sin(r.y), z = Math.cos(r.x || 0) * Math.cos(r.y);
        return Math.hypot(x, z) > 1e-9 ? Math.atan2(x, z) : null;
    }

    /** chase: one step of the vehicle camera. @param {number} dt */
    #StepChase(dt) {
        const s = this.settings;
        const t = this.target.position;
        const point = [t[0], t[1] + s.height, t[2]];
        const source = this.#Source();
        const first = this.#chase === null;
        const h = dt > 0 ? dt : 0;

        // Velocity and speed: the source's, else the target's motion.
        const sourced = source?.rigidbody?.velocity ?? source?.velocity;
        let velocity = [0, 0, 0];
        if (Array.isArray(sourced) && sourced.length >= 3) velocity = [Number(sourced[0]) || 0, Number(sourced[1]) || 0, Number(sourced[2]) || 0];
        else if (!first && h > 0) velocity = point.map((value, k) => (value - /** @type {any} */ (this.#chase).last[k]) / h);
        const speedKmh = Number.isFinite(source?.speedKmh) ? Math.abs(source.speedKmh) : Math.hypot(velocity[0], velocity[1], velocity[2]) * 3.6;
        this.speedKmh = speedKmh;

        // Heading goal: the facing, blended towards the horizontal velocity when moving forward.
        const facing = this.#Facing();
        const flat = Math.hypot(velocity[0], velocity[2]);
        const travel = flat > 1e-9 ? Math.atan2(velocity[0], velocity[2]) : null;
        let goalHeading = first ? (facing ?? travel ?? 0) : /** @type {any} */ (this.#chase).headingGoal;
        if (facing !== null) goalHeading = facing;
        if (s.alignTo === "velocity" && travel !== null) {
            const forward = facing === null ? 1 : Math.cos(travel - facing);
            const weight = smoothstep(ALIGN_SPEED_MIN, ALIGN_SPEED_MAX, flat) * smoothstep(0, 0.5, forward);
            if (facing === null) { if (weight > 0) goalHeading = travel; }
            else if (weight > 0) {
                const fx = Math.sin(facing) * (1 - weight) + Math.sin(travel) * weight, fz = Math.cos(facing) * (1 - weight) + Math.cos(travel) * weight;
                if (Math.hypot(fx, fz) > 1e-9) goalHeading = Math.atan2(fx, fz);
            }
        }
        const look = velocity.map(value => value * s.lookAhead);
        const lookLength = Math.hypot(look[0], look[1], look[2]);
        if (lookLength > s.maxLookAhead) for (let k = 0; k < 3; k++) look[k] *= s.maxLookAhead / lookLength;
        const fovGoal = s.minFov + (s.maxFov - s.minFov) * (s.fovSpeedMax > s.fovSpeedMin ? clamp01((speedKmh - s.fovSpeedMin) / (s.fovSpeedMax - s.fovSpeedMin)) : speedKmh >= s.fovSpeedMax ? 1 : 0);

        let state = this.#chase;
        if (state === null) {
            state = this.#chase = {
                anchor: [...point], anchorRate: [0, 0, 0], anchorGoal: [...point],
                heading: goalHeading, headingRate: 0, headingGoal: goalHeading,
                look: [...look], lookRate: [0, 0, 0], lookGoal: [...look],
                fovRate: 0, fovGoal, arm: Infinity, last: [...point],
            };
            this.fov = fovGoal;
        } else {
            // The goals move linearly from the last step's to this one's (the spring is exact for that).
            goalHeading = state.headingGoal + wrap(goalHeading - state.headingGoal);
            for (let k = 0; k < 3; k++) {
                [state.anchor[k], state.anchorRate[k]] = SpringStep(state.anchor[k], state.anchorRate[k], state.anchorGoal[k], point[k], s.lag, h);
                [state.look[k], state.lookRate[k]] = SpringStep(state.look[k], state.lookRate[k], state.lookGoal[k], look[k], s.headingLag, h);
            }
            [state.heading, state.headingRate] = SpringStep(state.heading, state.headingRate, state.headingGoal, goalHeading, s.headingLag, h);
            [this.fov, state.fovRate] = SpringStep(this.fov, state.fovRate, state.fovGoal, fovGoal, s.fovLag, h);
            state.anchorGoal = [...point];
            state.headingGoal = goalHeading;
            state.lookGoal = [...look];
            state.fovGoal = fovGoal;
            state.last = [...point];
        }

        // The arm: behind the smoothed heading (plus the orbit offset), `pitch` up.
        const yaw = state.heading + Math.PI + this.yaw * DEG, pitch = this.pitch * DEG;
        const direction = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
        let desired = state.anchor.map((value, k) => value + direction[k] * this.distance);

        // Shake: speed, the source's property and impulses; a smooth noise across the view.
        this.#time += h;
        const decay = h > 0 ? Math.exp(-h / s.shakeDecay) : 1;
        const speedShake = s.fovSpeedMax > s.shakeSpeedMin ? clamp01((speedKmh - s.shakeSpeedMin) / (s.fovSpeedMax - s.shakeSpeedMin)) : speedKmh >= s.shakeSpeedMin ? 1 : 0;
        const level = speedShake + s.shakePropertyScale * this.#Property(source);
        this.#shakeLevel = first ? level : level + (this.#shakeLevel - level) * decay;
        this.#impulse *= decay;
        this.shakeIntensity = this.#shakeLevel + this.#impulse;
        const amplitude = s.shakeAmplitude * this.shakeIntensity;
        if (amplitude > 0) {
            const phase = TAU * s.shakeFrequency * this.#time;
            const across = 0.6 * Math.sin(phase + 1.3) + 0.4 * Math.sin(2.13 * phase + 4.1);
            const up = 0.6 * Math.sin(1.17 * phase + 0.7) + 0.4 * Math.sin(2.71 * phase + 2.9);
            const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
            this.shakeOffset = [right[0] * across * amplitude, up * amplitude, right[2] * across * amplitude];
            desired = desired.map((value, k) => value + this.shakeOffset[k]);
        } else this.shakeOffset = [0, 0, 0];

        // Collision: the spring point is swept from the target, the camera from the spring point;
        // the arm shortens at once and grows back over `collisionRecover`.
        let pivot = state.anchor;
        let position = desired;
        if (s.collide && this.world) {
            const toAnchor = [state.anchor[0] - point[0], state.anchor[1] - point[1], state.anchor[2] - point[2]];
            const anchorLength = Math.hypot(toAnchor[0], toAnchor[1], toAnchor[2]);
            if (anchorLength > 1e-9) {
                const reach = this.#Reach(point, toAnchor, anchorLength);
                if (reach < anchorLength) pivot = point.map((value, k) => value + (toAnchor[k] / anchorLength) * reach);
            }
            const ray = [desired[0] - pivot[0], desired[1] - pivot[1], desired[2] - pivot[2]];
            const length = Math.hypot(ray[0], ray[1], ray[2]);
            if (length > 1e-9) {
                const reach = this.#Reach(pivot, ray, length);
                state.arm = first || reach <= state.arm ? reach : reach + (state.arm - reach) * (s.collisionRecover > 0 && h > 0 ? Math.exp(-h / s.collisionRecover) : 0);
                const arm = Math.min(state.arm, reach, length);
                position = pivot.map((value, k) => value + (ray[k] / length) * arm);
            }
            position = this.#AboveTerrain(position);
        }
        this.actualDistance = Math.hypot(position[0] - pivot[0], position[1] - pivot[1], position[2] - pivot[2]);
        this.position = position;
        this.pivot = pivot;
        this.lookTarget = state.anchor.map((value, k) => value + state.look[k]);

        const camera = this.#Camera();
        if (!camera) return;
        if (typeof camera.SetPosition === "function") camera.SetPosition(position[0], position[1], position[2]);
        else if (Array.isArray(camera.position)) for (let k = 0; k < 3; k++) camera.position[k] = position[k];
        if (typeof camera.LookAt === "function") camera.LookAt(this.lookTarget);
        else if (Array.isArray(camera.target)) for (let k = 0; k < 3; k++) camera.target[k] = this.lookTarget[k];
        camera.fov = this.fov;
        if (typeof camera.UpdateProjection === "function") camera.UpdateProjection();
    }
}
