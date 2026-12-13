/** The scene component name (`node.components.CharacterController`). */
export const CHARACTER_CONTROLLER_COMPONENT: "CharacterController";
/**
 * Where a controller reads its actions: anything with `GetActionValue(action)` (0..1).
 * `ActionManager` is the default; a project action map (CAN-14) or a scripted input track plugs in
 * here with no change to the controller.
 * @typedef {{ GetActionValue(action: string): number }} ActionSource
 */
/** The actions a `CharacterController` reads, by role, and their default action names. */
export const CHARACTER_ACTIONS: Readonly<{
    moveForward: "MoveForward";
    moveBack: "MoveBack";
    moveLeft: "MoveLeft";
    moveRight: "MoveRight";
    run: "Run";
    jump: "Jump";
}>;
/**
 * The canonical `CharacterController` component: turns input actions into the movement of the
 * node's `CharacterBody` (walk, run, jump) and turns the node to face where it goes. Moves are
 * relative to the view (`relativeTo: "camera"`: forward is away from the camera, as with a
 * `FollowCamera`) or to the world axes (forward is -z).
 *
 * Input goes through an action map, never raw keys: `inputMap` names, per role (`moveForward`,
 * `moveBack`, `moveLeft`, `moveRight`, `run`, `jump`), the action to read from the `ActionSource`
 * (the engine's `ActionManager` by default). A jump fires on the press, once per press.
 *
 * Deterministic: `Step(dt)` reads the actions once and is pure arithmetic, so the same input track
 * at the same fixed step gives the same positions.
 *
 * @example
 * ActionManager.MapAction("MoveForward", [Input.Keyboard("KeyW")]);
 * const controller = new CharacterController({ speed: 4 }, { body, view: () => level.camera });
 * controller.Step(1 / 60); body.Step(1 / 60);
 */
export class CharacterController {
    /** The `CharacterController` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "Character Controller";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `CharacterController` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * @param {Record<string, any> | undefined} values - `CharacterController` component values (undefined = schema defaults).
     * @param {Object} options
     * @param {CharacterBody} options.body - The body it moves.
     * @param {ActionSource} [options.input] - Where actions are read (default: ActionManager).
     * @param {(() => ({ position: number[], target: number[] }|null))|null} [options.view] - The camera
     *   moves are relative to (`relativeTo: "camera"`); without one, the world axes.
     */
    constructor(values: Record<string, any> | undefined, { body, input, view }: {
        body: CharacterBody;
        input?: ActionSource;
        view?: (() => ({
            position: number[];
            target: number[];
        } | null)) | null;
    });
    settings: any;
    /** Action name per role (`inputMap` over the defaults). */
    actions: any;
    body: CharacterBody;
    input: ActionSource;
    view: () => ({
        position: number[];
        target: number[];
    } | null);
    /**
     * Reads the actions and sets the body's horizontal velocity, jump and facing for one fixed
     * step (run it before `body.Step`).
     * @param {number} dt - Seconds.
     */
    Step(dt: number): void;
    #private;
}
/**
 * Where a controller reads its actions: anything with `GetActionValue(action)` (0..1).
 * `ActionManager` is the default; a project action map (CAN-14) or a scripted input track plugs in
 * here with no change to the controller.
 */
export type ActionSource = {
    GetActionValue(action: string): number;
};
import type { CharacterBody } from "./CharacterBody.js";
