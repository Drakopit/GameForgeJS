// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { ActionManager } from "../../core/Input/ActionManager.js";
/** @import { CharacterBody } from "./CharacterBody.js" */

/** The scene component name (`node.components.CharacterController`). */
export const CHARACTER_CONTROLLER_COMPONENT = "CharacterController";

/**
 * Where a controller reads its actions: anything with `GetActionValue(action)` (0..1).
 * `ActionManager` is the default; a project action map (CAN-14) or a scripted input track plugs in
 * here with no change to the controller.
 * @typedef {{ GetActionValue(action: string): number }} ActionSource
 */

/** The actions a `CharacterController` reads, by role, and their default action names. */
export const CHARACTER_ACTIONS = Object.freeze({
    moveForward: "MoveForward", moveBack: "MoveBack", moveLeft: "MoveLeft", moveRight: "MoveRight", run: "Run", jump: "Jump",
});

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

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
    static schema = Object.freeze({
        label: "Character Controller",
        fields: Object.freeze([
            field({ key: "speed", type: "number", min: 0, max: 50, step: 0.1, default: 4, description: "Walking speed.", unit: "m/s" }),
            field({ key: "runSpeed", type: "number", min: 0, max: 50, step: 0.1, default: 7, description: "Speed while the run action is held.", unit: "m/s" }),
            field({ key: "acceleration", type: "number", min: 0, max: 500, step: 1, default: 40, description: "How fast the speed changes on the ground.", unit: "m/s²" }),
            field({ key: "airControl", type: "range", min: 0, max: 1, step: 0.05, default: 0.3, description: "Share of the acceleration available in the air (and on ground too steep to walk)." }),
            field({ key: "jumpHeight", type: "number", min: 0, max: 20, step: 0.05, default: 1.2, description: "Height of a jump on flat ground.", unit: "m" }),
            field({ key: "turnSpeed", type: "number", min: 0, max: 3600, step: 10, default: 720, description: "How fast the node turns to face where it moves (0: never turns).", unit: "deg/s" }),
            field({ key: "relativeTo", type: "select", options: ["camera", "world"], default: "camera", description: "Forward is away from the camera, or the world's -z." }),
            field({ key: "inputMap", type: "json", default: { ...CHARACTER_ACTIONS }, description: "Action read for each role: moveForward, moveBack, moveLeft, moveRight, run, jump." }),
        ]),
    });

    /** A `CharacterController` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(CharacterController.schema.fields, values);
    }

    /**
     * @param {Record<string, any> | undefined} values - `CharacterController` component values (undefined = schema defaults).
     * @param {Object} options
     * @param {CharacterBody} options.body - The body it moves.
     * @param {ActionSource} [options.input] - Where actions are read (default: ActionManager).
     * @param {(() => ({ position: number[], target: number[] }|null))|null} [options.view] - The camera
     *   moves are relative to (`relativeTo: "camera"`); without one, the world axes.
     */
    constructor(values, { body, input = ActionManager, view = null }) {
        const settings = CharacterController.Resolve(values);
        this.settings = settings;
        /** Action name per role (`inputMap` over the defaults). */
        this.actions = { ...CHARACTER_ACTIONS, ...(settings.inputMap && typeof settings.inputMap === "object" ? settings.inputMap : {}) };
        this.body = body;
        this.input = input;
        this.view = view;
        this.#jumpHeld = false;
    }

    #jumpHeld;

    /** @param {keyof typeof CHARACTER_ACTIONS} role */
    #Value(role) {
        const value = Number(this.input?.GetActionValue?.(this.actions[role])) || 0;
        return Math.min(1, Math.max(0, value));
    }

    /** World forward on the ground (unit x, z) for moves. */
    #Forward() {
        if (this.settings.relativeTo === "camera") {
            const view = this.view?.();
            if (view?.position && view?.target) {
                const fx = view.target[0] - view.position[0], fz = view.target[2] - view.position[2];
                const length = Math.hypot(fx, fz);
                if (length > 1e-9) return [fx / length, fz / length];
            }
        }
        return [0, -1];
    }

    /**
     * Reads the actions and sets the body's horizontal velocity, jump and facing for one fixed
     * step (run it before `body.Step`).
     * @param {number} dt - Seconds.
     */
    Step(dt) {
        const body = this.body, v = body.velocity, s = this.settings;
        let ax = this.#Value("moveRight") - this.#Value("moveLeft");
        let az = this.#Value("moveForward") - this.#Value("moveBack");
        const amount = Math.hypot(ax, az);
        if (amount > 1) { ax /= amount; az /= amount; }
        const [fx, fz] = this.#Forward();
        // Right = forward x up.
        const rx = -fz, rz = fx;
        const speed = this.#Value("run") > 0.5 ? s.runSpeed : s.speed;
        const want = [(fx * az + rx * ax) * speed, (fz * az + rz * ax) * speed];

        const accel = s.acceleration * (body.grounded ? 1 : s.airControl) * dt;
        const dvx = want[0] - v[0], dvz = want[1] - v[2];
        const change = Math.hypot(dvx, dvz);
        const scale = change > accel ? accel / change : 1;
        v[0] += dvx * scale;
        v[2] += dvz * scale;

        const jump = this.#Value("jump") > 0.5;
        if (jump && !this.#jumpHeld && body.grounded) {
            const g = Math.abs(body.world.gravity[1] * body.settings.gravityScale);
            body.Jump(Math.sqrt(2 * g * s.jumpHeight));
        }
        this.#jumpHeld = jump;

        // Face the move: rotateY(yaw) maps +z to (sin yaw, cos yaw).
        const rotation = body.transform.rotation;
        if (rotation && s.turnSpeed > 0 && Math.hypot(want[0], want[1]) > 1e-6) {
            const goal = Math.atan2(want[0], want[1]);
            let delta = goal - rotation.y;
            delta = Math.atan2(Math.sin(delta), Math.cos(delta));
            const limit = (s.turnSpeed * Math.PI / 180) * dt;
            rotation.y += Math.max(-limit, Math.min(limit, delta));
        }
    }
}
