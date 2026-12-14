/** The scene component name (`node.components.VehicleWheel`). */
export const VEHICLE_WHEEL_COMPONENT: "VehicleWheel";
/**
 * A tyre's slip curve: grip (a share of the peak, 0..1) against the combined normalized slip.
 * @typedef {Object} SlipCurve
 * @property {number} peakRatio - Longitudinal slip ratio at the peak grip.
 * @property {number} peakAngle - Lateral slip angle at the peak grip (degrees).
 * @property {number} slide - Share of the peak grip left when fully sliding (0..1).
 * @property {number} slideAt - Normalized slip (multiples of the peak) where the grip has fallen to `slide`.
 */
/** The default slip curve: a road tyre. */
export const DEFAULT_SLIP_CURVE: Readonly<{
    peakRatio: 0.1;
    peakAngle: 8;
    slide: 0.75;
    slideAt: 3;
}>;
/**
 * The canonical `VehicleWheel` component: one wheel of a raycast vehicle (`VehicleBody`), on a
 * child node of the vehicle's node. Each wheel is its own node so it has its own model, its own
 * handle in the editor (SC2-07 drags `position`), and its own outputs a `PropertyBinding` reads by
 * node (SC2-11 binds tyre smoke to `slip`).
 *
 * Geometry (Bullet's raycast-vehicle convention): `position` is the suspension's mount point in the
 * vehicle node's space (body axes; the vehicle's forward is +z, up +y, right -x). A ray goes down
 * the body's -y from it, `suspensionRest + radius` long. The spring's natural length is
 * `suspensionRest`: with the ray hitting at distance d the suspension length is `d - radius` and
 * the compression `suspensionRest - (d - radius)`, pushed back by `stiffness x compression +
 * damping x compression speed` along the body's up (never pulling). Past `suspensionTravel` a bump
 * stop ten times as stiff takes over. At rest each wheel carries its share of the weight, so its
 * compression is `m g / k` for the mass m it carries.
 *
 * The tyre (`VehicleBody` computes it each 1/120 s tick): a slip ratio `(w r - v_long) / |v_long|`
 * and a slip angle `atan(v_lat / |v_long|)` are normalized by the curve's `peakRatio` and
 * `peakAngle`, combined (their length is `slip`: 1 = peak grip, more = sliding), and give a force of
 * `grip x (ground collider friction) x load x curve(slip)` shared between the two directions (a
 * friction circle). At low speed the force is limited to what stops the slip within the tick, so a
 * parked car does not creep or jitter.
 *
 * The node's transform is the visible wheel and is written at run time: the suspension's length,
 * the steering angle and the spin (around its x axis).
 *
 * Outputs, plain properties read by HUDs, gizmos and bindings: `grounded`, `compression` (m),
 * `suspensionLength` (m), `load` (N), `slip` (combined, normalized), `slipRatio`, `slipAngle`
 * (degrees), `slipSpeed` (m/s of tyre sliding), `angularVelocity` (rad/s), `rpm`, `steerAngle`
 * (degrees), `contactPoint`, `contactNormal`, `surface` (the collider under it, or null).
 *
 * @example
 * { "id": "wheelFL", "parent": "car", "type": "Node3D", "components": {
 *     "VehicleWheel": { "position": [0.8, 0, 1.3], "steer": 1 } } }
 */
export class VehicleWheel {
    /** The values a `VehicleWheel` publishes (plain properties; `SceneOutputs`, `PropertyBinding`). */
    static outputs: readonly (Readonly<{
        key: "slip";
        type: "number";
        label: "Slip";
        description: "Combined normalized slip (1 = peak grip, more = sliding).";
        min: 0;
        max: 3;
    }> | Readonly<{
        key: "slipRatio";
        type: "number";
        label: "Slip ratio";
        description: "Longitudinal slip ratio.";
        min: -1;
        max: 1;
    }> | Readonly<{
        key: "slipAngle";
        type: "number";
        unit: "°";
        label: "Slip angle";
        description: "Lateral slip angle.";
        min: -30;
        max: 30;
    }> | Readonly<{
        key: "slipSpeed";
        type: "number";
        unit: "m/s";
        label: "Slip speed";
        description: "Speed of the tyre sliding on the ground.";
        min: 0;
        max: 30;
    }> | Readonly<{
        key: "compression";
        type: "number";
        unit: "m";
        label: "Compression";
        description: "Suspension compression.";
        min: 0;
        max: 0.3;
    }> | Readonly<{
        key: "load";
        type: "number";
        unit: "N";
        label: "Load";
        description: "Suspension force (the tyre's load).";
        min: 0;
        max: 10000;
    }> | Readonly<{
        key: "grounded";
        type: "boolean";
        label: "Grounded";
        description: "The wheel touches the ground.";
    }> | Readonly<{
        key: "rpm";
        type: "number";
        unit: "rpm";
        label: "Wheel rpm";
        description: "Wheel spin speed.";
        min: 0;
        max: 3000;
    }> | Readonly<{
        key: "steerAngle";
        type: "number";
        unit: "°";
        label: "Steering";
        description: "The wheel's steering angle.";
        min: -40;
        max: 40;
    }>)[];
    /** The `VehicleWheel` component's fields, in the `SceneComponents` format (an editor's inspector), and its published `outputs`. */
    static schema: Readonly<{
        label: "Vehicle Wheel";
        outputs: readonly (Readonly<{
            key: "slip";
            type: "number";
            label: "Slip";
            description: "Combined normalized slip (1 = peak grip, more = sliding).";
            min: 0;
            max: 3;
        }> | Readonly<{
            key: "slipRatio";
            type: "number";
            label: "Slip ratio";
            description: "Longitudinal slip ratio.";
            min: -1;
            max: 1;
        }> | Readonly<{
            key: "slipAngle";
            type: "number";
            unit: "°";
            label: "Slip angle";
            description: "Lateral slip angle.";
            min: -30;
            max: 30;
        }> | Readonly<{
            key: "slipSpeed";
            type: "number";
            unit: "m/s";
            label: "Slip speed";
            description: "Speed of the tyre sliding on the ground.";
            min: 0;
            max: 30;
        }> | Readonly<{
            key: "compression";
            type: "number";
            unit: "m";
            label: "Compression";
            description: "Suspension compression.";
            min: 0;
            max: 0.3;
        }> | Readonly<{
            key: "load";
            type: "number";
            unit: "N";
            label: "Load";
            description: "Suspension force (the tyre's load).";
            min: 0;
            max: 10000;
        }> | Readonly<{
            key: "grounded";
            type: "boolean";
            label: "Grounded";
            description: "The wheel touches the ground.";
        }> | Readonly<{
            key: "rpm";
            type: "number";
            unit: "rpm";
            label: "Wheel rpm";
            description: "Wheel spin speed.";
            min: 0;
            max: 3000;
        }> | Readonly<{
            key: "steerAngle";
            type: "number";
            unit: "°";
            label: "Steering";
            description: "The wheel's steering angle.";
            min: -40;
            max: 40;
        }>)[];
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `VehicleWheel` component's values over the schema defaults (numbers clamped, the slip curve completed). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * A slip curve with every field present and in range.
     * @param {any} value
     * @returns {SlipCurve}
     */
    static Curve(value: any): SlipCurve;
    /**
     * The grip (share of the peak) at a combined normalized slip: `s (2 - s)` up to the peak at 1
     * (slope 2 at 0, flat at the peak), then a smooth fall to `slide` at `slideAt`, flat after.
     * @param {SlipCurve} curve
     * @param {number} slip - Combined normalized slip (>= 0).
     * @returns {number}
     */
    static Grip(curve: SlipCurve, slip: number): number;
    /**
     * @param {Record<string, any>} [values] - `VehicleWheel` component values.
     * @param {Object} [options]
     * @param {Transform3D|null} [options.transform] - The wheel node's transform (local to the vehicle node), written at run time; null: no visual.
     * @param {string} [options.name] - For messages and `SceneVehiclesSet.Find`.
     */
    constructor(values?: Record<string, any>, { transform, name }?: {
        transform?: Transform3D | null;
        name?: string;
    });
    settings: any;
    name: string;
    transform: Transform3D;
    /** Mount point in the vehicle node's space. */
    position: any[];
    radius: any;
    suspensionRest: any;
    suspensionTravel: any;
    stiffness: any;
    damping: any;
    drive: any;
    steer: any;
    brakeTorque: any;
    handbrake: any;
    grip: any;
    /** @type {SlipCurve} */
    slipCurve: SlipCurve;
    inertia: any;
    /** Clears the run-time state (spin, outputs). */
    Reset(): void;
    /** Whether the ray touches the ground. */
    grounded: boolean;
    /** Spring compression (m; 0 in the air). */
    compression: number;
    /** Suspension length, mount to wheel centre (m). */
    suspensionLength: any;
    /** Suspension force (N, along the body's up). */
    suspensionForce: number;
    /** Normal load on the tyre (N). */
    load: number;
    /** Combined normalized slip: 0 rolling, 1 at peak grip, more sliding. */
    slip: number;
    /** Longitudinal slip ratio (positive: wheelspin, negative: locking). */
    slipRatio: number;
    /** Slip angle (degrees). */
    slipAngle: number;
    /** Sliding speed of the tyre on the ground (m/s). */
    slipSpeed: number;
    /** Spin (rad/s; positive rolls forward). */
    angularVelocity: number;
    /** Spin angle (radians, wrapped to [-pi, pi]). */
    spinAngle: number;
    /** Steering angle (degrees; positive turns right). */
    steerAngle: number;
    /** Tyre force along the wheel's heading and to its right (N). */
    longitudinalForce: number;
    lateralForce: number;
    /** @type {number[]} World contact point (the wheel's lowest point in the air). */
    contactPoint: number[];
    /** @type {number[]} World ground normal (the body's up in the air). */
    contactNormal: number[];
    /** @type {any} The collider under the wheel, or null. */
    surface: any;
    /** Spin in revolutions per minute. */
    get rpm(): number;
}
/**
 * A tyre's slip curve: grip (a share of the peak, 0..1) against the combined normalized slip.
 */
export type SlipCurve = {
    /**
     * - Longitudinal slip ratio at the peak grip.
     */
    peakRatio: number;
    /**
     * - Lateral slip angle at the peak grip (degrees).
     */
    peakAngle: number;
    /**
     * - Share of the peak grip left when fully sliding (0..1).
     */
    slide: number;
    /**
     * - Normalized slip (multiples of the peak) where the grip has fallen to `slide`.
     */
    slideAt: number;
};
import type { Transform3D } from "../Render3D/Core/Transform3D.js";
