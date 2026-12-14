// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
/** @import { Transform3D } from "../Render3D/Core/Transform3D.js" */

/** The scene component name (`node.components.VehicleWheel`). */
export const VEHICLE_WHEEL_COMPONENT = "VehicleWheel";

/**
 * A tyre's slip curve: grip (a share of the peak, 0..1) against the combined normalized slip.
 * @typedef {Object} SlipCurve
 * @property {number} peakRatio - Longitudinal slip ratio at the peak grip.
 * @property {number} peakAngle - Lateral slip angle at the peak grip (degrees).
 * @property {number} slide - Share of the peak grip left when fully sliding (0..1).
 * @property {number} slideAt - Normalized slip (multiples of the peak) where the grip has fallen to `slide`.
 */

/** The default slip curve: a road tyre. */
export const DEFAULT_SLIP_CURVE = Object.freeze({ peakRatio: 0.1, peakAngle: 8, slide: 0.75, slideAt: 3 });

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

/** What a `VehicleWheel` publishes (`SceneOutputs`): tyre smoke, skid sounds and suspension gauges bind to these. */
const OUTPUTS = Object.freeze([
    Object.freeze({ key: "slip", type: "number", label: "Slip", description: "Combined normalized slip (1 = peak grip, more = sliding).", min: 0, max: 3 }),
    Object.freeze({ key: "slipRatio", type: "number", label: "Slip ratio", description: "Longitudinal slip ratio.", min: -1, max: 1 }),
    Object.freeze({ key: "slipAngle", type: "number", unit: "°", label: "Slip angle", description: "Lateral slip angle.", min: -30, max: 30 }),
    Object.freeze({ key: "slipSpeed", type: "number", unit: "m/s", label: "Slip speed", description: "Speed of the tyre sliding on the ground.", min: 0, max: 30 }),
    Object.freeze({ key: "compression", type: "number", unit: "m", label: "Compression", description: "Suspension compression.", min: 0, max: 0.3 }),
    Object.freeze({ key: "load", type: "number", unit: "N", label: "Load", description: "Suspension force (the tyre's load).", min: 0, max: 10000 }),
    Object.freeze({ key: "grounded", type: "boolean", label: "Grounded", description: "The wheel touches the ground." }),
    Object.freeze({ key: "rpm", type: "number", unit: "rpm", label: "Wheel rpm", description: "Wheel spin speed.", min: 0, max: 3000 }),
    Object.freeze({ key: "steerAngle", type: "number", unit: "°", label: "Steering", description: "The wheel's steering angle.", min: -40, max: 40 }),
]);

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
    static outputs = OUTPUTS;

    /** The `VehicleWheel` component's fields, in the `SceneComponents` format (an editor's inspector), and its published `outputs`. */
    static schema = Object.freeze({
        label: "Vehicle Wheel",
        outputs: OUTPUTS,
        fields: Object.freeze([
            field({ key: "position", type: "vec3", step: 0.05, default: [0, 0, 0], description: "Suspension mount point in the vehicle node's space (forward +z, up +y); the wheel hangs below it.", unit: "m" }),
            field({ key: "radius", type: "number", min: 0.05, max: 5, step: 0.01, default: 0.33, description: "Wheel radius.", unit: "m" }),
            field({ key: "suspensionRest", type: "number", min: 0.01, max: 5, step: 0.01, default: 0.35, description: "Natural (unloaded) length of the spring, from the mount to the wheel centre.", unit: "m" }),
            field({ key: "suspensionTravel", type: "number", min: 0.01, max: 5, step: 0.01, default: 0.25, description: "Compression where the bump stop starts.", unit: "m" }),
            field({ key: "stiffness", type: "number", min: 1, step: 500, default: 35000, description: "Spring rate: force per metre of compression.", unit: "N/m" }),
            field({ key: "damping", type: "number", min: 0, step: 100, default: 3500, description: "Damper: force per m/s of compression speed.", unit: "N s/m" }),
            field({ key: "drive", type: "boolean", default: false, description: "The engine drives this wheel (the torque is shared equally among driven wheels)." }),
            field({ key: "steer", type: "range", min: -1, max: 1, step: 0.05, default: 0, description: "Share of the steering angle this wheel turns (1 front, 0 fixed, negative: rear steering)." }),
            field({ key: "brakeTorque", type: "number", min: 0, step: 100, default: 1500, description: "Brake torque at full brake.", unit: "N m" }),
            field({ key: "handbrake", type: "boolean", default: false, description: "The handbrake locks this wheel (usually the rear ones)." }),
            field({ key: "grip", type: "number", min: 0, max: 5, step: 0.05, default: 1.5, description: "Peak tyre friction relative to the ground: coefficient = grip x the ground collider's friction." }),
            field({ key: "slipCurve", type: "json", default: { ...DEFAULT_SLIP_CURVE }, description: "Slip curve: `peakRatio` (slip ratio at peak grip), `peakAngle` (slip angle at peak, degrees), `slide` (share of the peak left when sliding), `slideAt` (slip, in peaks, where it is reached)." }),
            field({ key: "inertia", type: "number", min: 0.01, step: 0.1, default: 1.2, description: "Spin inertia of the wheel and its share of the driveline.", unit: "kg m²" }),
        ]),
    });

    /** A `VehicleWheel` component's values over the schema defaults (numbers clamped, the slip curve completed). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        const resolved = SceneComponents.ResolveFields(VehicleWheel.schema.fields, values);
        resolved.slipCurve = VehicleWheel.Curve(resolved.slipCurve);
        return resolved;
    }

    /**
     * A slip curve with every field present and in range.
     * @param {any} value
     * @returns {SlipCurve}
     */
    static Curve(value) {
        const v = value && typeof value === "object" ? value : {};
        const number = (x, fallback) => (typeof x === "number" && Number.isFinite(x) ? x : fallback);
        return {
            peakRatio: Math.max(1e-3, number(v.peakRatio, DEFAULT_SLIP_CURVE.peakRatio)),
            peakAngle: Math.min(60, Math.max(0.1, number(v.peakAngle, DEFAULT_SLIP_CURVE.peakAngle))),
            slide: Math.min(1, Math.max(0, number(v.slide, DEFAULT_SLIP_CURVE.slide))),
            slideAt: Math.max(1, number(v.slideAt, DEFAULT_SLIP_CURVE.slideAt)),
        };
    }

    /**
     * The grip (share of the peak) at a combined normalized slip: `s (2 - s)` up to the peak at 1
     * (slope 2 at 0, flat at the peak), then a smooth fall to `slide` at `slideAt`, flat after.
     * @param {SlipCurve} curve
     * @param {number} slip - Combined normalized slip (>= 0).
     * @returns {number}
     */
    static Grip(curve, slip) {
        if (slip <= 1) return slip * (2 - slip);
        if (slip >= curve.slideAt) return curve.slide;
        const t = (slip - 1) / (curve.slideAt - 1), smooth = t * t * (3 - 2 * t);
        return 1 + (curve.slide - 1) * smooth;
    }

    /**
     * @param {Record<string, any>} [values] - `VehicleWheel` component values.
     * @param {Object} [options]
     * @param {Transform3D|null} [options.transform] - The wheel node's transform (local to the vehicle node), written at run time; null: no visual.
     * @param {string} [options.name] - For messages and `SceneVehiclesSet.Find`.
     */
    constructor(values = {}, { transform = null, name = "Wheel" } = {}) {
        const settings = VehicleWheel.Resolve(values);
        this.settings = settings;
        this.name = name;
        this.transform = transform;
        /** Mount point in the vehicle node's space. */
        this.position = [...settings.position];
        this.radius = settings.radius;
        this.suspensionRest = settings.suspensionRest;
        this.suspensionTravel = settings.suspensionTravel;
        this.stiffness = settings.stiffness;
        this.damping = settings.damping;
        this.drive = settings.drive;
        this.steer = settings.steer;
        this.brakeTorque = settings.brakeTorque;
        this.handbrake = settings.handbrake;
        this.grip = settings.grip;
        /** @type {SlipCurve} */
        this.slipCurve = settings.slipCurve;
        this.inertia = settings.inertia;
        this.Reset();
    }

    /** Clears the run-time state (spin, outputs). */
    Reset() {
        /** Whether the ray touches the ground. */
        this.grounded = false;
        /** Spring compression (m; 0 in the air). */
        this.compression = 0;
        /** Suspension length, mount to wheel centre (m). */
        this.suspensionLength = this.suspensionRest;
        /** Suspension force (N, along the body's up). */
        this.suspensionForce = 0;
        /** Normal load on the tyre (N). */
        this.load = 0;
        /** Combined normalized slip: 0 rolling, 1 at peak grip, more sliding. */
        this.slip = 0;
        /** Longitudinal slip ratio (positive: wheelspin, negative: locking). */
        this.slipRatio = 0;
        /** Slip angle (degrees). */
        this.slipAngle = 0;
        /** Sliding speed of the tyre on the ground (m/s). */
        this.slipSpeed = 0;
        /** Spin (rad/s; positive rolls forward). */
        this.angularVelocity = 0;
        /** Spin angle (radians, wrapped to [-pi, pi]). */
        this.spinAngle = 0;
        /** Steering angle (degrees; positive turns right). */
        this.steerAngle = 0;
        /** Tyre force along the wheel's heading and to its right (N). */
        this.longitudinalForce = 0;
        this.lateralForce = 0;
        /** @type {number[]} World contact point (the wheel's lowest point in the air). */
        this.contactPoint = [0, 0, 0];
        /** @type {number[]} World ground normal (the body's up in the air). */
        this.contactNormal = [0, 1, 0];
        /** @type {any} The collider under the wheel, or null. */
        this.surface = null;
    }

    /** Spin in revolutions per minute. */
    get rpm() {
        return this.angularVelocity * 60 / (2 * Math.PI);
    }
}
