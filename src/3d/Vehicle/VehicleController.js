// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { ActionManager } from "../../core/Input/ActionManager.js";
/** @import { VehicleBody } from "./VehicleBody.js" */
/** @import { ActionSource } from "../Character/CharacterController.js" */

/** The scene component name (`node.components.VehicleController`). */
export const VEHICLE_CONTROLLER_COMPONENT = "VehicleController";

/**
 * The actions a `VehicleController` reads, by role, and their default action names (the canonical
 * `throttle`, `brake`, `steer`, `handbrake`; `steer` may be an axis from -1 (left) to 1 (right),
 * and `steerLeft` / `steerRight` are its two halves for keys and an `ActionManager` that reads 0..1).
 */
export const VEHICLE_ACTIONS = Object.freeze({
    throttle: "throttle", brake: "brake", steer: "steer", steerLeft: "steerLeft", steerRight: "steerRight", handbrake: "handbrake",
});

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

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
    static schema = Object.freeze({
        label: "Vehicle Controller",
        fields: Object.freeze([
            field({ key: "maxSteer", type: "number", min: 0, max: 80, step: 1, default: 35, description: "Steering angle at full lock (standing still).", unit: "deg" }),
            field({ key: "steerSpeed", type: "number", min: 0, max: 2000, step: 10, default: 200, description: "How fast the steering angle follows the input (0: at once).", unit: "deg/s" }),
            field({ key: "steerAssist", type: "range", min: 0, max: 4, step: 0.05, default: 0.5, description: "Speed-sensitive steering: the limit is maxSteer / (1 + steerAssist (v / 20 m/s)²)." }),
            field({ key: "throttleCurve", type: "number", min: 0.1, max: 5, step: 0.1, default: 1, description: "Exponent applied to the throttle input (1 linear, 2 finer at small openings)." }),
            field({ key: "reverse", type: "boolean", default: true, description: "Holding the brake at a standstill engages reverse (the brake then drives backwards)." }),
            field({ key: "inputMap", type: "json", default: { ...VEHICLE_ACTIONS }, description: "Action read for each role: throttle, brake, steer (axis -1..1), steerLeft, steerRight, handbrake." }),
        ]),
    });

    /** A `VehicleController` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(VehicleController.schema.fields, values);
    }

    /**
     * @param {Record<string, any>|undefined} values - `VehicleController` component values (undefined = defaults).
     * @param {Object} options
     * @param {VehicleBody} options.vehicle - The vehicle it drives.
     * @param {ActionSource} [options.input] - Where actions are read (default: ActionManager).
     */
    constructor(values, { vehicle, input = ActionManager }) {
        const settings = VehicleController.Resolve(values);
        this.settings = settings;
        /** Action name per role (`inputMap` over the defaults). */
        this.actions = { ...VEHICLE_ACTIONS, ...(settings.inputMap && typeof settings.inputMap === "object" ? settings.inputMap : {}) };
        this.vehicle = vehicle;
        this.input = input;
        /** The steering input of the last step (-1..1). */
        this.steer = 0;
    }

    /** @param {keyof typeof VEHICLE_ACTIONS} role @param {number} [min=0] */
    #Value(role, min = 0) {
        const value = Number(this.input?.GetActionValue?.(this.actions[role])) || 0;
        return Math.min(1, Math.max(min, value));
    }

    /**
     * Reads the actions and sets the vehicle's inputs for the next physics ticks.
     * @param {number} dt - Seconds.
     */
    Step(dt) {
        const s = this.settings, vehicle = this.vehicle;
        let throttle = Math.pow(this.#Value("throttle"), s.throttleCurve);
        let brake = this.#Value("brake");
        const steer = Math.max(-1, Math.min(1, this.#Value("steer", -1) + this.#Value("steerRight") - this.#Value("steerLeft")));
        this.steer = steer;
        const speed = vehicle.speed;
        if (s.reverse) {
            if (vehicle.gear >= 0 && brake > 0.1 && throttle < 0.05 && Math.abs(speed) < 0.5) vehicle.ShiftTo(-1);
            else if (vehicle.gear < 0 && throttle > 0.1 && speed > -0.5) vehicle.ShiftTo(1);
            if (vehicle.gear < 0) [throttle, brake] = [brake, throttle];
        }
        vehicle.throttle = throttle;
        vehicle.brake = brake;
        vehicle.handbrake = this.#Value("handbrake");

        const ratio = Math.abs(speed) / 20;
        const target = steer * s.maxSteer / (1 + s.steerAssist * ratio * ratio);
        const change = target - vehicle.steerAngle, limit = s.steerSpeed * dt;
        vehicle.steerAngle += s.steerSpeed > 0 ? Math.max(-limit, Math.min(limit, change)) : change;
    }
}
