/** The scene component name (`node.components.VehicleBody`). */
export const VEHICLE_BODY_COMPONENT: "VehicleBody";
/**
 * The canonical `VehicleBody` component: a raycast vehicle on the node's `Collider` (its chassis,
 * a box or a convex hull) driven by its `VehicleWheel` child nodes (SC2-06). It owns the node's
 * rotating rigid body (`Rigidbody3D` with `rotates`; a `RigidBody` component on the node is
 * ignored): `mass`, `centerOfMass` (from the collider's centre, as `RigidBody`) and `inertia`.
 *
 * Every physics tick (1/120 s; `PhysicsWorld3D.AddTickCallback`) it:
 * 1. casts each wheel's ray and pushes the chassis up at the contact with the spring and damper
 *    (`VehicleWheel`), so the body rests at `m g / k` of compression;
 * 2. runs the powertrain: the engine's `torqueCurve` at the driven wheels' rpm (never below
 *    `idleRpm`: a slipping clutch), times `throttle`, the gear ratio and `finalDrive`, shared
 *    equally by the driven wheels; no torque past `maxRpm` (limiter) or while shifting; with the
 *    throttle off the engine brakes (`engineBraking`). The automatic gearbox shifts up past
 *    `shiftUpRpm` and down under `shiftDownRpm`, taking `shiftTime` seconds;
 * 3. spins each wheel by its drive torque, its brake (`brake x brakeTorque`, the handbrake on
 *    `handbrake` wheels, rolling resistance), and the reaction of its tyre force (the slip curve);
 *    the tyre force pushes the chassis at the contact point (and the ground body back, if it moves);
 * 4. adds the aerodynamic `drag` (`drag v²` against the velocity) and the `downforce`
 *    (`downforce v_forward²` along the body's down, more load and so more grip at speed).
 *
 * Inputs (set by a `VehicleController` or by code): `throttle`, `brake`, `handbrake` (0..1) and
 * `steerAngle` (degrees, positive right; each wheel turns `steer x steerAngle`).
 *
 * Outputs, plain readable properties (HUD bindings, chase camera, telemetry): `speed` (m/s along
 * the heading, negative backwards), `speedKmh` (|velocity| in km/h), `rpm`, `gear` (-1 reverse,
 * 0 neutral, 1..n), `grounded`, `wheelsGrounded`, `driftAngle` (degrees between heading and
 * velocity), `lateralG` / `longitudinalG` (acceleration of the last tick, in g), and `wheels`
 * (each with its `slip`, `compression`, `grounded`...). The published ones (`outputs`, listed by
 * `SceneOutputs`) are what a `PropertyBinding` and an editor's HUD source picker offer.
 *
 * Deterministic: arithmetic only, at the world's fixed tick, wheels in order; the same input track
 * gives a bit-identical state.
 *
 * @example
 * const record = world.AddBody({ object: { transform }, collider: new BoxCollider3D({ size: [1.8, 0.6, 4.2] }) });
 * const wheels = [[0.8, 1.3, true], [-0.8, 1.3, true], [0.8, -1.3, false], [-0.8, -1.3, false]]
 *     .map(([x, z, front]) => new VehicleWheel({ position: [x, 0, z], steer: front ? 1 : 0, drive: !front, handbrake: !front }));
 * const car = new VehicleBody({ mass: 1200 }, { world, body: record, wheels });
 * car.throttle = 1; world.Step(1 / 60);
 */
export class VehicleBody {
    /** The values a `VehicleBody` publishes (plain properties; `SceneOutputs`, `PropertyBinding`). */
    static outputs: readonly Readonly<Record<string, any>>[];
    /** The `VehicleBody` component's fields, in the `SceneComponents` format (an editor's inspector), and its published `outputs`. */
    static schema: Readonly<{
        label: "Vehicle Body";
        outputs: readonly Readonly<Record<string, any>>[];
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `VehicleBody` component's values over the schema defaults (numbers clamped, curve and gears cleaned). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * Engine torque at an rpm (linear in the curve, flat past its ends).
     * @param {number[][]} curve - `[[rpm, torque], ...]` sorted by rpm.
     * @param {number} rpm
     * @returns {number}
     */
    static Torque(curve: number[][], rpm: number): number;
    /**
     * @param {Record<string, any>|undefined} values - `VehicleBody` component values (undefined = defaults).
     * @param {Object} options
     * @param {PhysicsWorld3D} options.world - The world it drives in (its ticks run the vehicle).
     * @param {any} options.body - Its body record (`world.AddBody`) with the chassis collider; its `rigidbody` is replaced.
     * @param {VehicleWheel[]} [options.wheels] - The wheels, in a fixed order.
     * @param {string} [options.name]
     */
    constructor(values: Record<string, any> | undefined, { world, body, wheels, name }: {
        world: PhysicsWorld3D;
        body: any;
        wheels?: VehicleWheel[];
        name?: string;
    });
    settings: any;
    name: string;
    world: PhysicsWorld3D;
    body: any;
    /** @type {any} The chassis transform (the vehicle node's). */
    transform: any;
    /** The rotating rigid body the vehicle owns (no linear drag: `drag` is aerodynamic). */
    rigidbody: Rigidbody3D;
    /** @type {VehicleWheel[]} */
    wheels: VehicleWheel[];
    /** Inputs. */
    throttle: number;
    brake: number;
    handbrake: number;
    /** Steering angle (degrees, positive right). */
    steerAngle: number;
    /** Gear: -1 reverse, 0 neutral, 1..gears.length. */
    gear: number;
    /** Seconds left of the current shift (no drive meanwhile). */
    shifting: number;
    /** Engine speed. */
    rpm: any;
    /** Forward speed (m/s, along the heading; negative backwards). */
    speed: number;
    /** |velocity| in km/h. */
    speedKmh: number;
    grounded: boolean;
    wheelsGrounded: number;
    /** Angle between the heading and the velocity (degrees, positive: sliding to the right; 0 under 1 m/s). */
    driftAngle: number;
    /** Acceleration of the last tick across and along the heading (in g; positive right / forward). */
    lateralG: number;
    longitudinalG: number;
    /** Whether the vehicle runs (false: its ticks do nothing, the body still falls). */
    enabled: boolean;
    /** Unhooks the vehicle from the world's ticks. */
    Dispose(): void;
    /** Number of forward gears. */
    get gearCount(): any;
    /** Total ratio engine-to-wheel of a gear (signed: negative in reverse, 0 in neutral). @param {number} gear */
    Ratio(gear: number): number;
    /**
     * Selects a gear (-1 reverse, 0 neutral, 1..n), with the shift delay when it changes.
     * @param {number} gear
     */
    ShiftTo(gear: number): void;
    /**
     * A wheel's steering angle (degrees, positive right): `steerAngle x wheel.steer`, turned by
     * `ackermann` toward the angle whose axle passes through the turn centre (on the line of the
     * fixed wheels' axle, at the bicycle model's radius `wheelbase / tan(angle)`).
     * @param {VehicleWheel} wheel
     * @returns {number}
     */
    WheelSteer(wheel: VehicleWheel): number;
    /**
     * One physics tick: wheels, powertrain, tyres and aerodynamics (run by the world; see the class).
     * @param {number} h - Seconds.
     */
    Tick(h: number): void;
    /**
     * Writes each wheel's node transform (local to the vehicle node): suspension length, steering
     * and spin. `SceneVehiclesSet` calls it every fixed step; a game driving the vehicle by hand
     * calls it before drawing.
     */
    SyncWheels(): void;
    #private;
}
import type { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
import { Rigidbody3D } from "../Physics/Rigidbody3D.js";
import { VehicleWheel } from "./VehicleWheel.js";
