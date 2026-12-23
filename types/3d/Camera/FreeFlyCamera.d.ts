/** The scene component name (`node.components.FreeFlyCamera`). */
export const FREE_FLY_CAMERA_COMPONENT: "FreeFlyCamera";
/** The actions a `FreeFlyCamera` reads, by role, and their default action names. */
export const FREE_FLY_CAMERA_ACTIONS: Readonly<{
    forward: "UP";
    back: "DOWN";
    left: "LEFT";
    right: "RIGHT";
    rise: "RISE";
    sink: "SINK";
    fast: "FAST";
    lookLeft: "LOOK_LEFT";
    lookRight: "LOOK_RIGHT";
    lookUp: "LOOK_UP";
    lookDown: "LOOK_DOWN";
}>;
/**
 * What a `FreeFlyCamera` stays `clearance` above: the higher of its terrain and its floor (`max`),
 * the terrain only (`terrain`; the floor where there is no terrain), the floor only (`floor`), or
 * nothing (`none`).
 */
export const FREE_FLY_GROUND: readonly ["max", "terrain", "floor", "none"];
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
    static schema: Readonly<{
        label: "Free Fly Camera";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `FreeFlyCamera` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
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
    static Attach(document: SceneDocument | any, { camera, terrain, input }: {
        camera: FlyCameraTarget | (() => FlyCameraTarget | null);
        terrain?: (node: Record<string, any>) => any;
        input?: FlyActionSource;
    }): FreeFlyCameraSet;
    /**
     * @param {Record<string, any>|undefined} values - `FreeFlyCamera` component values (undefined = schema defaults).
     * @param {Object} options
     * @param {FlyCameraTarget|(() => FlyCameraTarget|null)} options.camera - The camera it drives, or a getter of it (a level's current camera).
     * @param {{ HeightAt(x: number, z: number): number }|null} [options.terrain] - The terrain under the camera (the `terrain` node's Terrain3D).
     * @param {FlyActionSource} [options.input] - Where actions are read (default: ActionManager).
     * @param {() => any} [options.mouse] - The mouse (`buttons`, `position`; default: `Input.instance.mouse`).
     */
    constructor(values: Record<string, any> | undefined, { camera, terrain, input, mouse }: {
        camera: FlyCameraTarget | (() => FlyCameraTarget | null);
        terrain?: {
            HeightAt(x: number, z: number): number;
        } | null;
        input?: FlyActionSource;
        mouse?: () => any;
    });
    camera: FlyCameraTarget | (() => FlyCameraTarget | null);
    terrain: {
        HeightAt(x: number, z: number): number;
    };
    input: FlyActionSource;
    mouse: () => any;
    /** @type {number} */ speed: number;
    /** @type {number} */ fastMultiplier: number;
    /** @type {number} */ fastThreshold: number;
    /** @type {number} */ yawSpeed: number;
    /** @type {number} */ pitchSpeed: number;
    /** @type {boolean} */ dragLook: boolean;
    /** @type {number} */ dragSensitivity: number;
    /** @type {number} */ maxPitch: number;
    /** @type {number} */ clearance: number;
    /** @type {"max"|"terrain"|"floor"|"none"} */ ground: "max" | "terrain" | "floor" | "none";
    /** @type {number} */ floor: number;
    /** @type {Record<keyof typeof FREE_FLY_CAMERA_ACTIONS, string>} */ inputMap: Record<keyof typeof FREE_FLY_CAMERA_ACTIONS, string>;
    /**
     * A ground of the game's own, `(x, z) => height`, used instead of `ground` / `terrain` /
     * `floor` when set.
     * @type {((x: number, z: number) => number)|null}
     */
    groundAt: ((x: number, z: number) => number) | null;
    /** Heading (rad, 0: looking down −z, growing to the right). */
    yaw: number;
    /** Angle above the horizon (rad). */
    pitch: number;
    /** The view direction of the last step (unit). */
    forward: number[];
    /** The right direction of the last step (unit, horizontal). */
    right: number[];
    set enabled(value: boolean);
    /** Whether it drives the camera. Turning it on takes over the camera's pose at the next step. */
    get enabled(): boolean;
    /** Starts from the camera's current pose: heading and pitch from its position towards its target. */
    TakeOver(): void;
    /**
     * The ground height under world x, z (see `ground`; `-Infinity` for none).
     * @param {number} x
     * @param {number} z
     * @returns {number}
     */
    GroundAt(x: number, z: number): number;
    /** One frame: reads the actions and the mouse, then moves and aims the camera. @param {number} dt */
    Update(dt: number): void;
    #private;
}
/** The `FreeFlyCamera`s `FreeFlyCamera.Attach` started, in scene order and by node id or name. */
export class FreeFlyCameraSet {
    /** @type {FreeFlyCamera[]} */ cameras: FreeFlyCamera[];
    /** @type {Map<string, FreeFlyCamera>} */ byId: Map<string, FreeFlyCamera>;
    /** @type {Map<string, string>} name -> id */ names: Map<string, string>;
    /** True when the scene has any. */
    get active(): boolean;
    /** @param {Record<string, any>} node @param {FreeFlyCamera} camera */
    Add(node: Record<string, any>, camera: FreeFlyCamera): void;
    /** A node's camera (by id, else by name), or null. @param {string} id */
    Find(id: string): FreeFlyCamera;
    /** Level entity hook: steps every enabled camera once per frame. @param {number} dt */
    OnUpdate(dt: number): void;
}
/**
 * A camera a `FreeFlyCamera` drives: `position` and `target`
 *   arrays it writes in place, and `UpdateView()` (PerspectiveCamera).
 */
export type FlyCameraTarget = {
    position: number[];
    target: number[];
    UpdateView: () => any;
};
/**
 * Where a `FreeFlyCamera` reads its actions (ActionManager by default).
 */
export type FlyActionSource = {
    GetActionValue: (name: string) => number;
};
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
