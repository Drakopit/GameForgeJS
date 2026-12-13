/** The scene component name (`node.components.FollowCamera`). */
export const FOLLOW_CAMERA_COMPONENT: "FollowCamera";
/** Modes of a `FollowCamera`: `orbit` today; `chase` (a vehicle camera, SC2-08) is reserved and behaves as `orbit`. */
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
     */
    constructor(values: Record<string, any> | undefined, { camera, target, world, ignore, input }: {
        camera: any;
        target: {
            position: number[];
        };
        world?: PhysicsWorld3D | null;
        ignore?: (body: any) => boolean;
        input?: ActionSource;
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
