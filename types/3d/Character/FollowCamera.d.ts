/** The scene component name (`node.components.FollowCamera`). */
export const FOLLOW_CAMERA_COMPONENT: "FollowCamera";
/** Modes of a `FollowCamera`: `orbit` (third-person orbit) and `chase` (a vehicle camera behind the target's heading). */
export const FOLLOW_CAMERA_MODES: readonly string[];
/** The actions a `FollowCamera` reads, by role, and their default action names. */
export const FOLLOW_CAMERA_ACTIONS: Readonly<{
    orbitLeft: "CameraLeft";
    orbitRight: "CameraRight";
    orbitUp: "CameraUp";
    orbitDown: "CameraDown";
    zoomIn: "CameraZoomIn";
    zoomOut: "CameraZoomOut";
}>;
/** What `chase` aligns behind: the target's velocity (its travel, a drift included) or its facing (its local +z). */
export const FOLLOW_CAMERA_ALIGN: readonly string[];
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
    static schema: Readonly<{
        label: "Follow Camera";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `FollowCamera` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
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
    constructor(values: Record<string, any> | undefined, { camera, target, world, ignore, input, source }: {
        camera: any;
        target: {
            position: number[];
        };
        world?: PhysicsWorld3D | null;
        ignore?: (body: any) => boolean;
        input?: ActionSource;
        source?: any;
    });
    settings: any;
    actions: any;
    camera: any;
    target: {
        position: number[];
    };
    world: PhysicsWorld3D;
    ignore: (body: any) => boolean;
    input: ActionSource;
    /** Current orbit angles (degrees) and distance. */
    yaw: any;
    pitch: number;
    distance: number;
    /** The camera's world position after the last step (null before the first). */
    position: number[];
    /** The pivot it looked at in the last step. */
    pivot: number[];
    /** Distance actually used in the last step (shorter than `distance` when something was in the way). */
    actualDistance: number;
    /** chase: where speed, velocity and the shake property are read (see the constructor). */
    source: any;
    /** @type {number} chase: the field of view written to the camera in the last step (degrees). */
    fov: number;
    /** chase: the speed it saw in the last step (km/h). */
    speedKmh: number;
    /** chase: the point it aimed at in the last step. */
    lookTarget: number[];
    /** chase: the shake offset added in the last step (before collision). */
    shakeOffset: number[];
    /** chase: the shake intensity of the last step (1: `shakeAmplitude`). */
    shakeIntensity: number;
    /** chase: adds a shake impulse (1 = `shakeAmplitude`) that dies out over `shakeDecay`. @param {number} [amount] */
    Shake(amount?: number): void;
    /** Turns the orbit (degrees; positive yaw goes right, positive pitch goes up). @param {number} yaw @param {number} [pitch] */
    Orbit(yaw: number, pitch?: number): void;
    /** Moves closer (negative) or farther (positive), within the zoom limits. @param {number} amount */
    Zoom(amount: number): void;
    /**
     * Reads the orbit and zoom actions, then places and aims the camera (after the target moved).
     * @param {number} dt - Seconds.
     */
    Step(dt: number): void;
    #private;
}
import type { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
import type { ActionSource } from "./CharacterController.js";
