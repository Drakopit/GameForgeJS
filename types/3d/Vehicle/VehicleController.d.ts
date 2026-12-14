/** The scene component name (`node.components.VehicleController`). */
export const VEHICLE_CONTROLLER_COMPONENT: "VehicleController";
/**
 * The actions a `VehicleController` reads, by role, and their default action names (the canonical
 * `throttle`, `brake`, `steer`, `handbrake`; `steer` may be an axis from -1 (left) to 1 (right),
 * and `steerLeft` / `steerRight` are its two halves for keys and an `ActionManager` that reads 0..1).
 */
export const VEHICLE_ACTIONS: Readonly<{
    throttle: "throttle";
    brake: "brake";
    steer: "steer";
    steerLeft: "steerLeft";
    steerRight: "steerRight";
    handbrake: "handbrake";
}>;
/**
 * The canonical `VehicleController` component: turns input actions into the throttle, brake,
 * steering and handbrake of the node's `VehicleBody` (SC2-06).
 *
 * - Throttle and brake are the actions' values (0..1); the throttle goes through
 *   `throttleCurve` (an exponent: 1 linear, 2 finer at small openings).
 * - Steering moves toward `steer x limit` at `steerSpeed` degrees per second, where the limit is
 *   `maxSteer / (1 + steerAssist (v / 20 m/s)²)`: full lock when parking, less at speed.
 * - `reverse`: holding the brake at a standstill engages reverse, where the brake action drives
 *   backwards and the throttle brakes; the throttle at a standstill goes back to first gear.
 *
 * Input goes through an action map, never raw keys: `inputMap` names the action per role
 * (`throttle`, `brake`, `steer`, `steerLeft`, `steerRight`, `handbrake`), read from an
 * `ActionSource` (anything with `GetActionValue(action)`; the engine's `ActionManager` by default).
 * Deterministic: `Step(dt)` reads the actions once and is arithmetic only.
 *
 * @example
 * ActionManager.MapAction("throttle", [Input.Keyboard("KeyW")]);
 * const controller = new VehicleController({ maxSteer: 30 }, { vehicle });
 * controller.Step(1 / 60); world.Step(1 / 60);
 */
export class VehicleController {
    /** The `VehicleController` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "Vehicle Controller";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `VehicleController` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * @param {Record<string, any>|undefined} values - `VehicleController` component values (undefined = defaults).
     * @param {Object} options
     * @param {VehicleBody} options.vehicle - The vehicle it drives.
     * @param {ActionSource} [options.input] - Where actions are read (default: ActionManager).
     */
    constructor(values: Record<string, any> | undefined, { vehicle, input }: {
        vehicle: VehicleBody;
        input?: ActionSource;
    });
    settings: any;
    /** Action name per role (`inputMap` over the defaults). */
    actions: any;
    vehicle: VehicleBody;
    input: ActionSource;
    /** The steering input of the last step (-1..1). */
    steer: number;
    /**
     * Reads the actions and sets the vehicle's inputs for the next physics ticks.
     * @param {number} dt - Seconds.
     */
    Step(dt: number): void;
    #private;
}
import type { VehicleBody } from "./VehicleBody.js";
import type { ActionSource } from "../Character/CharacterController.js";
