// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Rigidbody3D } from "../Physics/Rigidbody3D.js";
import { RigidState3D } from "../Physics/RigidState3D.js";
import { RigidMath3D as M } from "../Physics/RigidMath3D.js";
import { VehicleWheel } from "./VehicleWheel.js";
/** @import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js" */

/** The scene component name (`node.components.VehicleBody`). */
export const VEHICLE_BODY_COMPONENT = "VehicleBody";

/** Bump-stop rate, in multiples of the spring's. */
const BUMP_STIFFNESS = 10;
/** Speed under which slips are measured against this speed instead (m/s). */
const LOW_SPEED = VehicleWheel.SLIP_REFERENCE_SPEED;
/** Share of the "stop the slip within the tick" force a tyre may use (below 1: no overshoot when wheels act together). */
const SLIP_LIMIT = 0.9;
const RPM_PER_RAD_S = 60 / (2 * Math.PI);
const DEG = Math.PI / 180;

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);
/** @param {Record<string, any>} spec */
const output = spec => Object.freeze(spec);

/** What a `VehicleBody` publishes (`SceneOutputs`): HUDs, sounds and effects bind to these. */
const OUTPUTS = Object.freeze([
    output({ key: "speedKmh", type: "number", unit: "km/h", label: "Speed", description: "Speed (|velocity|).", min: 0, max: 300 }),
    output({ key: "speed", type: "number", unit: "m/s", label: "Forward speed", description: "Speed along the heading (negative backwards).", min: -30, max: 80 }),
    output({ key: "rpm", type: "number", unit: "rpm", label: "Engine rpm", description: "Engine speed (idle to the limiter).", min: 0, max: 8000 }),
    output({ key: "gear", type: "number", label: "Gear", description: "-1 reverse, 0 neutral, 1..n.", min: -1, max: 8 }),
    output({ key: "throttle", type: "number", label: "Throttle", description: "Throttle input, 0..1.", min: 0, max: 1 }),
    output({ key: "brake", type: "number", label: "Brake", description: "Brake input, 0..1.", min: 0, max: 1 }),
    output({ key: "steerAngle", type: "number", unit: "°", label: "Steering", description: "Steering angle (positive right).", min: -40, max: 40 }),
    output({ key: "driftAngle", type: "number", unit: "°", label: "Drift angle", description: "Angle between heading and velocity.", min: -90, max: 90 }),
    output({ key: "lateralG", type: "number", unit: "g", label: "Lateral g", description: "Sideways acceleration of the last tick.", min: -2, max: 2 }),
    output({ key: "longitudinalG", type: "number", unit: "g", label: "Longitudinal g", description: "Forward acceleration of the last tick.", min: -2, max: 2 }),
    output({ key: "grounded", type: "boolean", label: "Grounded", description: "At least one wheel touches the ground." }),
    output({ key: "wheelsGrounded", type: "number", label: "Wheels grounded", description: "Wheels touching the ground.", min: 0, max: 4 }),
]);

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
    static outputs = OUTPUTS;

    /** The `VehicleBody` component's fields, in the `SceneComponents` format (an editor's inspector), and its published `outputs`. */
    static schema = Object.freeze({
        label: "Vehicle Body",
        outputs: OUTPUTS,
        fields: Object.freeze([
            field({ key: "mass", type: "number", min: 1, step: 10, default: 1200, description: "Mass of the whole vehicle.", unit: "kg" }),
            field({ key: "centerOfMass", type: "vec3", step: 0.05, default: [0, -0.2, 0], description: "Shift of the centre of mass from the collider's centre, body axes (lower = harder to roll).", unit: "m" }),
            field({ key: "inertia", type: "vec3", min: 0, step: 10, default: [0, 0, 0], description: "Principal moments of inertia, body axes; 0 = from the collider's shape and mass.", unit: "kg m²" }),
            field({ key: "downforce", type: "number", min: 0, step: 0.1, default: 0.5, description: "Aerodynamic downforce per (m/s)² of forward speed.", unit: "N s²/m²" }),
            field({ key: "drag", type: "number", min: 0, step: 0.05, default: 0.4, description: "Aerodynamic drag per (m/s)² (½ ρ Cd A).", unit: "N s²/m²" }),
            field({ key: "rollingResistance", type: "number", min: 0, max: 1, step: 0.005, default: 0.015, description: "Rolling resistance coefficient (a brake torque of coefficient x load x radius on each wheel)." }),
            field({ key: "torqueCurve", type: "json", default: [[1000, 220], [3000, 300], [4500, 320], [6000, 290], [7000, 250]], description: "Engine torque (N m) against rpm: `[[rpm, torque], ...]`, interpolated linearly, flat past the ends." }),
            field({ key: "idleRpm", type: "number", min: 0, step: 50, default: 900, description: "Idle speed: the engine never turns slower (the clutch slips).", unit: "rpm" }),
            field({ key: "maxRpm", type: "number", min: 100, step: 100, default: 7000, description: "Rev limiter: no torque at or past it.", unit: "rpm" }),
            field({ key: "engineBraking", type: "number", min: 0, step: 5, default: 40, description: "Engine braking torque with the throttle released.", unit: "N m" }),
            field({ key: "gears", type: "json", default: [3.4, 2.2, 1.55, 1.2, 0.98, 0.82], description: "Forward gear ratios, first gear first." }),
            field({ key: "reverseRatio", type: "number", min: 0.1, step: 0.05, default: 3.2, description: "Reverse gear ratio." }),
            field({ key: "finalDrive", type: "number", min: 0.1, step: 0.05, default: 3.7, description: "Differential ratio (times every gear)." }),
            field({ key: "automatic", type: "boolean", default: true, description: "Automatic gearbox: shifts up and down by rpm (off: `gear` is set by code)." }),
            field({ key: "shiftUpRpm", type: "number", min: 0, step: 100, default: 6300, description: "Automatic upshift speed.", unit: "rpm" }),
            field({ key: "shiftDownRpm", type: "number", min: 0, step: 100, default: 2800, description: "Automatic downshift speed.", unit: "rpm" }),
            field({ key: "shiftTime", type: "number", min: 0, max: 5, step: 0.05, default: 0.25, description: "Time without drive during a shift.", unit: "s" }),
            field({ key: "ackermann", type: "range", min: 0, max: 1, step: 0.05, default: 1, description: "Ackermann steering: 1 turns each steered wheel about one turn centre on the fixed wheels' axle (the inner wheel more), 0 turns them all by the same angle." }),
            field({ key: "handbrakeTorque", type: "number", min: 0, step: 100, default: 4000, description: "Brake torque of the handbrake on each `handbrake` wheel.", unit: "N m" }),
        ]),
    });

    /** A `VehicleBody` component's values over the schema defaults (numbers clamped, curve and gears cleaned). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        const resolved = SceneComponents.ResolveFields(VehicleBody.schema.fields, values);
        const defaults = Object.fromEntries(VehicleBody.schema.fields.map(item => [item.key, item.default]));
        const finite = x => typeof x === "number" && Number.isFinite(x);
        const curve = Array.isArray(resolved.torqueCurve)
            ? resolved.torqueCurve.filter(point => Array.isArray(point) && finite(point[0]) && finite(point[1])).map(point => [point[0], point[1]]).sort((a, b) => a[0] - b[0])
            : [];
        resolved.torqueCurve = curve.length ? curve : structuredClone(defaults.torqueCurve);
        const gears = Array.isArray(resolved.gears) ? resolved.gears.filter(ratio => finite(ratio) && ratio > 0) : [];
        resolved.gears = gears.length ? gears : [...defaults.gears];
        return resolved;
    }

    /**
     * Engine torque at an rpm (linear in the curve, flat past its ends).
     * @param {number[][]} curve - `[[rpm, torque], ...]` sorted by rpm.
     * @param {number} rpm
     * @returns {number}
     */
    static Torque(curve, rpm) {
        if (rpm <= curve[0][0]) return curve[0][1];
        for (let i = 1; i < curve.length; i++) {
            if (rpm <= curve[i][0]) {
                const [r0, t0] = curve[i - 1], [r1, t1] = curve[i];
                return r1 > r0 ? t0 + (t1 - t0) * (rpm - r0) / (r1 - r0) : t1;
            }
        }
        return curve[curve.length - 1][1];
    }

    /**
     * @param {Record<string, any>|undefined} values - `VehicleBody` component values (undefined = defaults).
     * @param {Object} options
     * @param {PhysicsWorld3D} options.world - The world it drives in (its ticks run the vehicle).
     * @param {any} options.body - Its body record (`world.AddBody`) with the chassis collider; its `rigidbody` is replaced.
     * @param {VehicleWheel[]} [options.wheels] - The wheels, in a fixed order.
     * @param {string} [options.name]
     */
    constructor(values, { world, body, wheels = [], name = "Vehicle" }) {
        if (!world || typeof world.AddTickCallback !== "function") throw new TypeError("VehicleBody: `world` must be a PhysicsWorld3D.");
        if (!body?.object) throw new TypeError("VehicleBody: `body` must be a body record of the world (world.AddBody).");
        const settings = VehicleBody.Resolve(values);
        this.settings = settings;
        this.name = name;
        this.world = world;
        this.body = body;
        /** @type {any} The chassis transform (the vehicle node's). */
        this.transform = body.object.transform ?? body.object;
        /** The rotating rigid body the vehicle owns (no linear drag: `drag` is aerodynamic). */
        this.rigidbody = new Rigidbody3D({
            mass: settings.mass, rotates: true, damping: 1, angularDamping: 1,
            centerOfMass: [...settings.centerOfMass], inertia: [...settings.inertia],
        });
        body.rigidbody = this.rigidbody;
        /** @type {VehicleWheel[]} */
        this.wheels = wheels;
        /** Inputs. */
        this.throttle = 0;
        this.brake = 0;
        this.handbrake = 0;
        /** Steering angle (degrees, positive right). */
        this.steerAngle = 0;
        /** Gear: -1 reverse, 0 neutral, 1..gears.length. */
        this.gear = 1;
        /** Seconds left of the current shift (no drive meanwhile). */
        this.shifting = 0;
        /** Engine speed. */
        this.rpm = settings.idleRpm;
        /** Forward speed (m/s, along the heading; negative backwards). */
        this.speed = 0;
        /** |velocity| in km/h. */
        this.speedKmh = 0;
        this.grounded = false;
        this.wheelsGrounded = 0;
        /** Angle between the heading and the velocity (degrees, positive: sliding to the right; 0 under 1 m/s). */
        this.driftAngle = 0;
        /** Acceleration of the last tick across and along the heading (in g; positive right / forward). */
        this.lateralG = 0;
        this.longitudinalG = 0;
        /** Whether the vehicle runs (false: its ticks do nothing, the body still falls). */
        this.enabled = true;
        /** @type {number[]|null} Velocity at the previous tick (for the accelerations). */
        this.#lastVelocity = null;
        this.#callback = this.world.AddTickCallback(h => this.Tick(h));
    }

    #callback;
    /** @type {number[]|null} */
    #lastVelocity;

    /** Unhooks the vehicle from the world's ticks. */
    Dispose() {
        this.world.RemoveTickCallback(this.#callback);
    }

    /** Number of forward gears. */
    get gearCount() {
        return this.settings.gears.length;
    }

    /** Total ratio engine-to-wheel of a gear (signed: negative in reverse, 0 in neutral). @param {number} gear */
    Ratio(gear) {
        const s = this.settings;
        if (gear > 0) return s.gears[Math.min(gear, s.gears.length) - 1] * s.finalDrive;
        return gear < 0 ? -s.reverseRatio * s.finalDrive : 0;
    }

    /**
     * Selects a gear (-1 reverse, 0 neutral, 1..n), with the shift delay when it changes.
     * @param {number} gear
     */
    ShiftTo(gear) {
        const next = Math.max(-1, Math.min(this.gearCount, Math.trunc(gear)));
        if (next === this.gear) return;
        this.gear = next;
        this.shifting = this.settings.shiftTime;
    }

    /**
     * A wheel's steering angle (degrees, positive right): `steerAngle x wheel.steer`, turned by
     * `ackermann` toward the angle whose axle passes through the turn centre (on the line of the
     * fixed wheels' axle, at the bicycle model's radius `wheelbase / tan(angle)`).
     * @param {VehicleWheel} wheel
     * @returns {number}
     */
    WheelSteer(wheel) {
        const angle = this.steerAngle * wheel.steer, amount = this.settings.ackermann;
        if (!angle || !amount) return angle;
        const fixed = this.wheels.filter(candidate => candidate.steer === 0);
        const base = fixed.length ? fixed : this.wheels;
        const axle = base.reduce((sum, candidate) => sum + candidate.position[2], 0) / base.length;
        const length = wheel.position[2] - axle;
        if (Math.abs(length) < 1e-6) return angle;
        // Turn centre to the right (-x) at `centre` from the centre line; the wheel is `-x` to the right.
        const centre = length / Math.tan(angle * DEG);
        const exact = Math.atan(length / (centre + wheel.position[0])) / DEG;
        return angle + amount * (exact - angle);
    }

    /**
     * One physics tick: wheels, powertrain, tyres and aerodynamics (run by the world; see the class).
     * @param {number} h - Seconds.
     */
    Tick(h) {
        if (!this.enabled || this.body.enabled === false) return;
        const rb = this.rigidbody, s = this.settings;
        // The pose the world will integrate from (also after a teleport of the transform).
        const state = RigidState3D.Of(this.body);
        const R = state.rotation, origin = this.transform.position;
        const up = [R[1], R[4], R[7]], forward = [R[2], R[5], R[8]], right = [-R[0], -R[3], -R[6]];
        const v = rb.velocity, g = Math.hypot(...this.world.gravity) || 9.81;

        // Outputs about the motion so far.
        this.speed = M.dot(v, forward);
        this.speedKmh = M.length(v) * 3.6;
        const side = M.dot(v, right);
        this.driftAngle = Math.hypot(this.speed, side) > LOW_SPEED ? Math.atan2(side, Math.abs(this.speed)) / DEG : 0;
        if (this.#lastVelocity) {
            const a = M.scale(M.sub(v, this.#lastVelocity), 1 / h);
            this.lateralG = M.dot(a, right) / g;
            this.longitudinalG = M.dot(a, forward) / g;
        }
        this.#lastVelocity = [...v];

        // Wheel rays and suspension.
        const wheels = this.wheels;
        const hits = wheels.map(wheel => this.#Suspend(wheel, R, origin, up));
        this.wheelsGrounded = hits.filter(Boolean).length;
        this.grounded = this.wheelsGrounded > 0;

        // Powertrain: engine torque at the driven wheels.
        const driven = wheels.filter(wheel => wheel.drive);
        const ratio = this.Ratio(this.gear);
        const meanSpin = driven.length ? driven.reduce((sum, wheel) => sum + wheel.angularVelocity, 0) / driven.length : 0;
        const meanRadius = driven.length ? driven.reduce((sum, wheel) => sum + wheel.radius, 0) / driven.length : 1;
        // The gearbox shifts on the road speed (not on wheelspin), with hysteresis.
        const roadRpm = Math.abs(this.speed / meanRadius * ratio) * RPM_PER_RAD_S;
        if (this.shifting > 0) this.shifting = Math.max(0, this.shifting - h);
        if (s.automatic && this.gear > 0 && this.shifting === 0) {
            if (roadRpm > s.shiftUpRpm && this.gear < this.gearCount) this.ShiftTo(this.gear + 1);
            else if (roadRpm < s.shiftDownRpm && this.gear > 1 && roadRpm * this.Ratio(this.gear - 1) / ratio < s.shiftUpRpm * 0.95) this.ShiftTo(this.gear - 1);
        }
        const total = this.Ratio(this.gear);
        const throttle = clamp01(this.throttle);
        this.rpm = total !== 0 ? Math.max(s.idleRpm, Math.abs(meanSpin * total) * RPM_PER_RAD_S) : s.idleRpm + throttle * (s.maxRpm - s.idleRpm);
        let engine = this.rpm >= s.maxRpm ? 0 : VehicleBody.Torque(s.torqueCurve, this.rpm) * throttle;
        if (this.rpm > s.idleRpm) engine -= s.engineBraking * (1 - throttle);
        const driveTorque = total !== 0 && this.shifting === 0 && driven.length ? engine * total / driven.length : 0;

        // Tyres.
        const share = rb.mass / Math.max(1, this.wheelsGrounded);
        wheels.forEach((wheel, index) => this.#Tyre(wheel, hits[index], h, R, share, wheel.drive ? driveTorque : 0));

        // Aerodynamics at the centre of mass.
        const speed = M.length(v);
        if (s.drag > 0 && speed > 0) rb.AddForce(M.scale(v, -s.drag * speed));
        if (s.downforce > 0) rb.AddForce(M.scale(up, -s.downforce * this.speed * this.speed));
    }

    /** Casts a wheel's ray and applies its spring and damper; the hit (with the contact velocity) or null. */
    #Suspend(wheel, R, origin, up) {
        const local = M.mulVec(R, wheel.position);
        const anchor = [origin[0] + local[0], origin[1] + local[1], origin[2] + local[2]];
        const down = [-up[0], -up[1], -up[2]];
        const reach = wheel.suspensionRest + wheel.radius;
        const own = this.body;
        const hit = this.world.Raycast(anchor, down, reach, { filter: body => body !== own, mask: own.collider?.mask });
        if (!hit) {
            wheel.grounded = false;
            wheel.compression = 0;
            wheel.suspensionLength = wheel.suspensionRest;
            wheel.suspensionForce = 0;
            wheel.load = 0;
            wheel.contactPoint = M.add(anchor, M.scale(down, reach));
            wheel.contactNormal = [...up];
            wheel.surface = null;
            return null;
        }
        const length = hit.distance - wheel.radius;
        const compression = wheel.suspensionRest - length;
        const ground = hit.body?.rigidbody;
        const groundVelocity = ground && !ground.isKinematic ? ground.GetPointVelocity(hit.point) : ground?.velocity ?? null;
        const pointVelocity = this.rigidbody.GetPointVelocity(hit.point);
        const relative = groundVelocity ? M.sub(pointVelocity, groundVelocity) : pointVelocity;
        let force = wheel.stiffness * compression + wheel.damping * -M.dot(relative, up);
        if (compression > wheel.suspensionTravel) force += BUMP_STIFFNESS * wheel.stiffness * (compression - wheel.suspensionTravel);
        force = Math.max(0, force);
        const push = M.scale(up, force);
        this.rigidbody.AddForceAtPosition(push, hit.point);
        if (ground && !ground.isKinematic) ground.AddForceAtPosition(M.scale(push, -1), hit.point);
        wheel.grounded = true;
        wheel.compression = compression;
        wheel.suspensionLength = length;
        wheel.suspensionForce = force;
        wheel.load = force * Math.max(0, M.dot(hit.normal, up));
        wheel.contactPoint = [...hit.point];
        wheel.contactNormal = [...hit.normal];
        wheel.surface = hit.collider ?? null;
        return { hit, relative, ground };
    }

    /** Spins a wheel and applies its tyre force. */
    #Tyre(wheel, contact, h, R, share, driveTorque) {
        const steer = this.WheelSteer(wheel);
        wheel.steerAngle = steer;
        const radius = wheel.radius, inertia = wheel.inertia;
        // Drive, then brakes (they stop the wheel, never reverse it).
        let w = wheel.angularVelocity + h * driveTorque / inertia;
        const brake = clamp01(this.brake) * wheel.brakeTorque + (wheel.handbrake ? clamp01(this.handbrake) * this.settings.handbrakeTorque : 0)
            + this.settings.rollingResistance * wheel.load * radius;
        const stop = h * brake / inertia;
        w = Math.abs(w) <= stop ? 0 : w - Math.sign(w) * stop;

        if (!contact) {
            wheel.angularVelocity = w;
            wheel.slip = wheel.slipRatio = wheel.slipAngle = wheel.slipSpeed = 0;
            wheel.longitudinalForce = wheel.lateralForce = 0;
            wheel.spinAngle = wrap(wheel.spinAngle + w * h);
            return;
        }
        const { hit, relative, ground } = contact;
        const n = hit.normal;
        // The wheel's heading on the ground plane (forward +z turned right by `steer`), and its right.
        const sin = Math.sin(steer * DEG), cos = Math.cos(steer * DEG);
        const heading = M.mulVec(R, [-sin, 0, cos]);
        const f = M.normalize(M.sub(heading, M.scale(n, M.dot(heading, n))));
        const r = M.cross(f, n);
        const vLong = M.dot(relative, f), vLat = M.dot(relative, r);

        const slipVelocity = w * radius - vLong;
        const ratio = slipVelocity / Math.max(Math.abs(vLong), LOW_SPEED);
        const tanAngle = vLat / Math.max(Math.abs(vLong), LOW_SPEED);
        const curve = wheel.slipCurve, peak = wheel.grip * (hit.collider?.friction ?? 1) * wheel.load;
        // Implicit tyre: the slip each direction keeps at the end of the tick, where the curve's
        // force equals the force that removes the rest of the slip within the tick (at low speed the
        // tyre sticks; a slip impulse of one tick's drive torque is not mistaken for sliding).
        const longMass = SLIP_LIMIT / (radius * radius / inertia + 1 / share), latMass = SLIP_LIMIT * share;
        const sx = settle(curve, peak, ratio / curve.peakRatio, Math.abs(slipVelocity) * longMass / h);
        const sy = settle(curve, peak, tanAngle / Math.tan(curve.peakAngle * DEG), Math.abs(vLat) * latMass / h);
        const slip = Math.hypot(sx, sy);
        let fx = 0, fy = 0;
        if (slip > 1e-12) {
            const force = peak * VehicleWheel.Grip(curve, slip);
            fx = force * sx / slip;
            fy = -force * sy / slip;
        }
        // Never more than what stops the slip within the tick.
        const maxX = Math.abs(slipVelocity) * longMass / h, maxY = Math.abs(vLat) * latMass / h;
        fx = Math.max(-maxX, Math.min(maxX, fx));
        fy = Math.max(-maxY, Math.min(maxY, fy));
        w -= h * fx * radius / inertia;

        const push = M.add(M.scale(f, fx), M.scale(r, fy));
        this.rigidbody.AddForceAtPosition(push, hit.point);
        if (ground && !ground.isKinematic) ground.AddForceAtPosition(M.scale(push, -1), hit.point);
        wheel.angularVelocity = w;
        wheel.spinAngle = wrap(wheel.spinAngle + w * h);
        // The published slips (bounded; see VehicleWheel.Slip) from the slips the tyre keeps.
        const reference = Math.max(Math.abs(vLong), LOW_SPEED);
        VehicleWheel.Slip(curve, vLong, sx * curve.peakRatio * reference, sy * Math.tan(curve.peakAngle * DEG) * reference, wheel);
        wheel.slipSpeed = Math.hypot(slipVelocity, vLat);
        wheel.longitudinalForce = fx;
        wheel.lateralForce = fy;
    }

    /**
     * Writes each wheel's node transform (local to the vehicle node): suspension length, steering
     * and spin. `SceneVehiclesSet` calls it every fixed step; a game driving the vehicle by hand
     * calls it before drawing.
     */
    SyncWheels() {
        for (const wheel of this.wheels) {
            const transform = wheel.transform;
            if (!transform) continue;
            const p = wheel.position;
            transform.position[0] = p[0];
            transform.position[1] = p[1] - wheel.suspensionLength;
            transform.position[2] = p[2];
            // Steer (turn right = negative yaw) after spin about the axle: R = Ry(-steer) Rx(spin).
            const yaw = -wheel.steerAngle * DEG, spin = wheel.spinAngle;
            const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(spin), sx = Math.sin(spin);
            const euler = M.eulerFromMat3([cy, sy * sx, sy * cx, 0, cx, -sx, -sy, cy * sx, cy * cx]);
            transform.rotation.x = euler.x;
            transform.rotation.y = euler.y;
            transform.rotation.z = euler.z;
        }
    }
}

/**
 * The normalized slip a tyre keeps at the end of a tick, from `slip` at its start: where the
 * curve's force (`peak x Grip`) equals the force that would remove the rest of it, `(1 - l) x
 * stop` (bisection on the share `l` kept; 1 when even the full slip's force cannot stop it).
 * @param {import("./VehicleWheel.js").SlipCurve} curve
 * @param {number} peak - Peak force (N).
 * @param {number} slip - Normalized slip at the start (signed).
 * @param {number} stop - Force that removes the whole slip within the tick (N).
 * @returns {number} Signed normalized slip.
 */
function settle(curve, peak, slip, stop) {
    const size = Math.abs(slip);
    if (!(size > 0) || !(peak > 0)) return slip;
    let low = 0, high = 1;
    for (let i = 0; i < 24; i++) {
        const mid = (low + high) / 2;
        if (peak * VehicleWheel.Grip(curve, mid * size) < (1 - mid) * stop) low = mid;
        else high = mid;
    }
    return slip * high;
}

/** @param {number} x */
function clamp01(x) {
    return x > 0 ? (x < 1 ? x : 1) : 0;
}

/** An angle wrapped to [-pi, pi]. @param {number} a */
function wrap(a) {
    return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;
}
