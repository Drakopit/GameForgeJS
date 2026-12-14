// SC2-06: the raycast vehicle. VehicleBody + VehicleWheel (spring and damper suspension, slip-curve
// tyres, traction, handbrake, downforce, automatic gearbox) + VehicleController, on physics v2.
// Every test prints what it measured (`node --test` diagnostics).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    VehicleBody, VehicleWheel, VehicleController, SceneVehicles3D, NODE_COMPONENT_SCHEMAS, DEFAULT_SLIP_CURVE,
    VEHICLE_BODY_COMPONENT, VEHICLE_WHEEL_COMPONENT, VEHICLE_CONTROLLER_COMPONENT, VEHICLE_ACTIONS,
    PhysicsWorld3D, BoxCollider3D, Transform3D, Terrain3D, HeightfieldCollider3D, MeshCollider3D, Path3D, RoadMesh, Level3D,
} from "../src/3d/index.js";
import { ActionManager, Input, SceneDocument } from "../src/core/index.js";
import { RigidMath3D } from "../src/3d/Physics/RigidMath3D.js";
import { flatWorld, makeCar, run, WHEELBASE } from "./support/vehicle-rig.mjs";

const G = 9.81;
const H = 1 / 120;

/** A large flat ground (20 km) for the long straight-line runs. */
function longWorld() {
    const world = new PhysicsWorld3D();
    world.AddBody({ object: { transform: new Transform3D({ position: [0, -1, 0] }) }, collider: new BoxCollider3D({ size: [20000, 2, 20000], friction: 1 }) });
    return world;
}

/** The car settled on its wheels, then moving forward at `kmh` in `gear` (wheels rolling). */
function rolling(world, kmh, { gear = 3, ...options } = {}) {
    const rig = makeCar(world, options);
    run(world, 0.5);
    const v = kmh / 3.6, yaw = options.yaw ?? 0;
    rig.car.rigidbody.velocity = [v * Math.sin(yaw), 0, v * Math.cos(yaw)];
    for (const wheel of rig.wheels) wheel.angularVelocity = v / wheel.radius;
    rig.car.ShiftTo(gear);
    rig.car.shifting = 0;
    return rig;
}

/**
 * The longitudinal target: a point mass with the vehicle's powertrain (torque curve, gears, the same
 * shift rules and shift time), its wheels' spin inertia, drag, rolling resistance and a traction cap
 * of `mu x` the driven wheels' static load, at the same 120 Hz.
 */
function longitudinalReference(values = {}, { radius = 0.33, wheelInertia = 1.2, wheels = 4, driven = 2, mu = 1.5, seconds = 120 } = {}) {
    const s = VehicleBody.Resolve(values);
    const m = s.mass, ratio = gear => s.gears[gear - 1] * s.finalDrive, rpmOf = (v, gear) => v / radius * ratio(gear) * 60 / (2 * Math.PI);
    const mass = m + wheels * wheelInertia / (radius * radius);
    let v = 0, gear = 1, shifting = 0, t = 0, t100 = null;
    while (t < seconds) {
        const road = rpmOf(v, gear);
        if (shifting > 0) shifting = Math.max(0, shifting - H);
        if (shifting === 0) {
            if (road > s.shiftUpRpm && gear < s.gears.length) { gear++; shifting = s.shiftTime; }
            else if (road < s.shiftDownRpm && gear > 1 && road * ratio(gear - 1) / ratio(gear) < s.shiftUpRpm * 0.95) { gear--; shifting = s.shiftTime; }
        }
        const rpm = Math.max(s.idleRpm, rpmOf(v, gear));
        const torque = rpm >= s.maxRpm ? 0 : VehicleBody.Torque(s.torqueCurve, rpm);
        const drive = shifting > 0 ? 0 : Math.min(torque * ratio(gear) / radius, mu * m * G * driven / wheels);
        v += (drive - s.drag * v * v - s.rollingResistance * (m * G + s.downforce * v * v)) / mass * H;
        t += H;
        if (t100 === null && v * 3.6 >= 100) t100 = t;
    }
    return { t100, top: v * 3.6 };
}

/** Full throttle from standstill on a flat ground: 0-100 time and the speed after `seconds`. */
function sprint(body = {}, seconds = 120) {
    const world = longWorld();
    const { car } = makeCar(world, { position: [0, 0.7, -9500], body });
    run(world, 0.5);
    car.throttle = 1;
    let t = 0, t100 = null;
    world.AddTickCallback(() => { if (t100 === null && car.speedKmh >= 100) t100 = t; t += H; });
    run(world, seconds);
    return { t100, top: car.speedKmh, car };
}

/** Fits a circle to x-z points (algebraic least squares): radius. */
function circleRadius(points) {
    const cx = points.reduce((s, p) => s + p[0], 0) / points.length, cz = points.reduce((s, p) => s + p[2], 0) / points.length;
    let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
    for (const p of points) {
        const u = p[0] - cx, v = p[2] - cz;
        suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
    }
    const det = suu * svv - suv * suv;
    const uc = (0.5 * (suuu + suvv) * svv - 0.5 * (svvv + svuu) * suv) / det;
    const vc = (0.5 * (svvv + svuu) * suu - 0.5 * (suuu + suvv) * suv) / det;
    return Math.sqrt(uc * uc + vc * vc + (suu + svv) / points.length);
}

/** Body up (world) of the car. */
const upOf = car => { const r = RigidMath3D.quatToMat3(car.rigidbody.orientation); return [r[1], r[4], r[7]]; };

test("SC2-06: VehicleBody, VehicleWheel and VehicleController schemas are in NODE_COMPONENT_SCHEMAS", () => {
    assert.equal(VEHICLE_BODY_COMPONENT, "VehicleBody");
    assert.equal(VEHICLE_WHEEL_COMPONENT, "VehicleWheel");
    assert.equal(VEHICLE_CONTROLLER_COMPONENT, "VehicleController");
    assert.equal(NODE_COMPONENT_SCHEMAS.VehicleBody, VehicleBody.schema);
    assert.equal(NODE_COMPONENT_SCHEMAS.VehicleWheel, VehicleWheel.schema);
    assert.equal(NODE_COMPONENT_SCHEMAS.VehicleController, VehicleController.schema);
    const keys = schema => schema.fields.map(field => field.key);
    // The canonical fields (editor-canonical-node-model.md: VehicleBody + VehicleWheel, VehicleController).
    for (const key of ["mass", "centerOfMass", "downforce", "gears", "torqueCurve"]) assert.ok(keys(VehicleBody.schema).includes(key), key);
    for (const key of ["position", "radius", "suspensionRest", "suspensionTravel", "stiffness", "damping", "drive", "steer", "grip", "slipCurve", "handbrake"]) assert.ok(keys(VehicleWheel.schema).includes(key), key);
    for (const key of ["maxSteer", "steerSpeed", "steerAssist", "throttleCurve", "inputMap"]) assert.ok(keys(VehicleController.schema).includes(key), key);
    for (const schema of [VehicleBody.schema, VehicleWheel.schema, VehicleController.schema]) {
        assert.ok(Object.isFrozen(schema) && Object.isFrozen(schema.fields));
        for (const field of schema.fields) assert.ok(Object.isFrozen(field) && typeof field.description === "string" && field.description.length > 10, field.key);
    }
    assert.deepEqual(VehicleController.Resolve().inputMap, { ...VEHICLE_ACTIONS });
    assert.deepEqual(VEHICLE_ACTIONS, { throttle: "throttle", brake: "brake", steer: "steer", steerLeft: "steerLeft", steerRight: "steerRight", handbrake: "handbrake" });
    // Resolve cleans the JSON fields.
    assert.deepEqual(VehicleWheel.Resolve({ slipCurve: { peakAngle: 90, slide: 2 } }).slipCurve, { ...DEFAULT_SLIP_CURVE, peakAngle: 60, slide: 1 });
    const body = VehicleBody.Resolve({ gears: [3, "x", -1, 1.5], torqueCurve: [[5000, 200], [1000, 100], "bad"] });
    assert.deepEqual(body.gears, [3, 1.5]);
    assert.deepEqual(body.torqueCurve, [[1000, 100], [5000, 200]]);
    assert.equal(VehicleBody.Torque(body.torqueCurve, 3000), 150);
    assert.equal(VehicleBody.Torque(body.torqueCurve, 500), 100);
    assert.equal(VehicleBody.Torque(body.torqueCurve, 9000), 200);
    // The slip curve: rises to 1 at the peak, falls smoothly to `slide` at `slideAt`.
    const curve = DEFAULT_SLIP_CURVE;
    assert.equal(VehicleWheel.Grip(curve, 0), 0);
    assert.equal(VehicleWheel.Grip(curve, 1), 1);
    assert.equal(VehicleWheel.Grip(curve, curve.slideAt), curve.slide);
    assert.equal(VehicleWheel.Grip(curve, 50), curve.slide);
    assert.ok(VehicleWheel.Grip(curve, 0.5) > 0.7 && VehicleWheel.Grip(curve, 2) < 1 && VehicleWheel.Grip(curve, 2) > curve.slide);
});

test("SC2-06: rest compression = m g / k (+-2%) per wheel; the chassis rests on its springs only", t => {
    for (const [mass, stiffness] of [[1200, 35000], [900, 20000], [1800, 60000]]) {
        const world = flatWorld();
        const { car, wheels, record } = makeCar(world, { body: { mass }, wheel: { stiffness } });
        run(world, 4);
        const expected = mass * G / (wheels.length * stiffness);
        for (const wheel of wheels) {
            assert.ok(wheel.grounded);
            assert.ok(Math.abs(wheel.compression - expected) / expected < 0.02, `${wheel.name}: ${wheel.compression} vs ${expected}`);
        }
        const error = Math.max(...wheels.map(wheel => Math.abs(wheel.compression - expected) / expected));
        t.diagnostic(`m=${mass} kg k=${stiffness} N/m: compression ${wheels[0].compression.toFixed(6)} m vs m g / (4 k) = ${expected.toFixed(6)} m (error ${(error * 100).toFixed(4)}%)`);
        assert.equal(record.rigidbody, car.rigidbody);
        assert.equal(car.rigidbody.grounded, false, "the chassis collider never touches the ground");
        assert.ok(M3(car.rigidbody.velocity) < 1e-4 && M3(car.rigidbody.angularVelocity) < 1e-4, "at rest");
        assert.equal(car.speedKmh < 0.01, true);
        assert.equal(car.wheelsGrounded, 4);
    }
});

/** Vector length. */
function M3(v) { return Math.hypot(v[0], v[1], v[2]); }

test("SC2-06: 0-100 km/h and top speed match the powertrain target (torque curve, gears, drag) within 10%", t => {
    const weaker = { torqueCurve: [[1000, 130], [3000, 180], [4500, 190], [6000, 170], [7000, 150]] };
    for (const [label, body] of [["default", {}], ["weaker engine", weaker]]) {
        const target = longitudinalReference(body);
        const measured = sprint(body);
        t.diagnostic(`${label}: 0-100 km/h ${measured.t100.toFixed(2)} s (target ${target.t100.toFixed(2)} s, ${(100 * (measured.t100 / target.t100 - 1)).toFixed(1)}%); top speed ${measured.top.toFixed(1)} km/h (target ${target.top.toFixed(1)} km/h, ${(100 * (measured.top / target.top - 1)).toFixed(1)}%) in gear ${measured.car.gear}`);
        assert.ok(Math.abs(measured.t100 / target.t100 - 1) < 0.1, `0-100: ${measured.t100} vs ${target.t100}`);
        assert.ok(Math.abs(measured.top / target.top - 1) < 0.05, `top: ${measured.top} vs ${target.top}`);
        assert.equal(measured.car.gear, measured.car.gearCount, "the automatic gearbox reached top gear");
    }
    // Top speed follows the gearing: a final drive that puts the limiter in 6th below the drag limit.
    const short = { finalDrive: 5.5 };
    const limited = sprint(short, 60);
    const limiter = 7000 / (0.82 * 5.5) * 2 * Math.PI / 60 * 0.33 * 3.6;
    t.diagnostic(`finalDrive 5.5: top ${limited.top.toFixed(1)} km/h, limiter in 6th ${limiter.toFixed(1)} km/h`);
    assert.ok(limited.top < limiter * 1.01 && limited.top > limiter * 0.95);
});

test("SC2-06: braking distance from 100 km/h lies between the peak-grip and sliding-grip stops", t => {
    for (const brakeTorque of [1500, 900]) {
        const world = longWorld();
        const { car, transform } = rolling(world, 100, { position: [0, 0.7, -500], wheel: { brakeTorque } });
        const z0 = transform.position[2];
        let stopped = null, time = 0;
        world.AddTickCallback(() => { time += H; if (stopped === null && car.speed <= 0.01) stopped = time; });
        run(world, 8, () => { car.brake = 1; });
        const distance = transform.position[2] - z0, v = 100 / 3.6, mu = 1.5;
        const best = v * v / (2 * mu * G), sliding = v * v / (2 * mu * DEFAULT_SLIP_CURVE.slide * G);
        // Fully locked wheels need brakeTorque / r > mu x the wheel's load: 1500 N m locks, 900 N m does not
        // (it stops on the brakes: 4 brakeTorque / r decelerates the car and the wheels' spin inertia).
        const brakeLimited = v * v / (2 * (4 * brakeTorque / 0.33) / (1200 + 4 * 1.2 / 0.33 ** 2));
        t.diagnostic(`brakeTorque ${brakeTorque} N m: stop in ${distance.toFixed(2)} m, ${stopped?.toFixed(2)} s (peak grip ${best.toFixed(2)} m, sliding ${sliding.toFixed(2)} m, brake torque alone ${brakeLimited.toFixed(2)} m)`);
        assert.ok(distance > best * 0.97 && distance < Math.max(sliding, brakeLimited) * 1.03, `${distance}`);
        if (brakeTorque === 900) assert.ok(Math.abs(distance / brakeLimited - 1) < 0.03);
        assert.ok(Math.abs(car.speed) < 0.02 && Math.abs(transform.position[0]) < 0.05, "stops straight");
    }
});

test("SC2-06: slow-turn radius = bicycle model L / tan(steer) (+-10%)", t => {
    for (const steer of [8, 15, 25, -20]) {
        const world = flatWorld();
        const { car } = makeCar(world);
        run(world, 0.5);
        car.steerAngle = steer;
        const points = [];
        let time = 0;
        world.AddTickCallback(() => {
            time += H;
            car.throttle = car.speed < 3 ? 0.3 : 0;
            if (time > 8) points.push([...car.rigidbody.worldCenterOfMass]);
        });
        run(world, 25);
        // The bicycle model's radius at the rear axle, taken to the centre of mass (half the wheelbase ahead of it).
        const rear = WHEELBASE / Math.tan(Math.abs(steer) * Math.PI / 180), model = Math.hypot(rear, WHEELBASE / 2);
        const radius = circleRadius(points);
        t.diagnostic(`steer ${steer} deg at ${car.speed.toFixed(2)} m/s: radius ${radius.toFixed(3)} m, bicycle model ${model.toFixed(3)} m (${(100 * (radius / model - 1)).toFixed(2)}%)`);
        assert.ok(Math.abs(radius / model - 1) < 0.1, `${radius} vs ${model}`);
        // Positive steer turns right (the centre is to the car's right, -x from its start).
        const last = points[points.length - 1];
        assert.ok(steer > 0 ? points.every(p => p[0] < 0.5) : points.every(p => p[0] > -0.5), `${last}`);
    }
});

/**
 * A skidpad on a flat RoadMesh circle of radius 50: the car follows the circle (a steering
 * controller) while its speed ramps up until it cannot hold the line. Returns the largest lateral
 * acceleration held for 1 s within 2 m of the line.
 */
function skidpad(body = {}) {
    const R = 50;
    const world = new PhysicsWorld3D();
    const points = Array.from({ length: 24 }, (_, i) => [R * Math.cos(i * Math.PI / 12), 0, R * Math.sin(i * Math.PI / 12)]);
    const road = new RoadMesh({ path: new Path3D({ points, closed: true, frame: "up", width: 16 }), profile: { curb: { width: 0 } }, chunkLength: 40 });
    world.AddBody({ object: { transform: road.transform }, collider: new MeshCollider3D({ ...road.collider, friction: 1 }) });
    const { car } = makeCar(world, { position: [R, 0.7, 0], body });
    run(world, 0.5);
    const record = [];
    let integral = 0, time = 0;
    run(world, 70, () => {
        time += 1 / 60;
        const p = car.rigidbody.worldCenterOfMass, r = Math.hypot(p[0], p[2]), error = r - R;
        const tangent = [-p[2] / r, 0, p[0] / r];
        const m = RigidMath3D.quatToMat3(car.rigidbody.orientation), forward = [m[2], m[5], m[8]], right = [-m[0], -m[3], -m[6]];
        const heading = Math.atan2(RigidMath3D.dot(tangent, right), RigidMath3D.dot(tangent, forward)) * 180 / Math.PI;
        integral += error / 60;
        car.steerAngle = Math.max(-35, Math.min(35, Math.atan(WHEELBASE / R) * 180 / Math.PI + 6 * error + 2 * integral + 1.5 * heading));
        car.throttle = Math.max(0, Math.min(1, 0.3 + 0.5 * (12 + 0.3 * time - car.speed)));
        record.push({ error, lateral: car.lateralG, speed: car.speed });
    });
    let best = 0, speed = 0;
    for (let i = 60; i < record.length; i++) {
        const window = record.slice(i - 60, i);
        if (window.some(sample => Math.abs(sample.error) > 2)) continue;
        const mean = window.reduce((sum, sample) => sum + Math.abs(sample.lateral), 0) / 60;
        if (mean > best) { best = mean; speed = record[i].speed; }
    }
    return { lateralG: best, speed, R };
}

test("SC2-06: steady-state cornering on a flat RoadMesh: lateral g limited by the tyre curve; downforce adds grip at speed", t => {
    const mu = 1.5;
    const plain = skidpad({ downforce: 0 });
    t.diagnostic(`skidpad R=50 m, no downforce: ${plain.lateralG.toFixed(3)} g held at ${plain.speed.toFixed(2)} m/s; tyre peak mu = ${mu} (${(100 * plain.lateralG / mu).toFixed(1)}% of the peak)`);
    assert.ok(plain.lateralG < mu * 1.0, "never past the tyre curve's peak");
    assert.ok(plain.lateralG > mu * 0.8, "reaches the tyre's grip");
    const low = skidpad({ downforce: 0 });
    assert.equal(low.lateralG, plain.lateralG, "deterministic");
    const downforce = 3, aero = skidpad({ downforce });
    // With downforce D v² the limit is mu' (g + D v² / m) = mu' g / (1 - mu' D R / m) for the same mu'.
    const muEff = plain.lateralG, predicted = muEff / (1 - muEff * downforce * plain.R / 1200);
    t.diagnostic(`downforce ${downforce} N s²/m²: ${aero.lateralG.toFixed(3)} g held at ${aero.speed.toFixed(2)} m/s (+${(100 * (aero.lateralG / plain.lateralG - 1)).toFixed(1)}%); predicted from the load ${predicted.toFixed(3)} g`);
    assert.ok(aero.lateralG > plain.lateralG * 1.1, "downforce increases grip at speed");
    assert.ok(Math.abs(aero.lateralG / predicted - 1) < 0.05);
});

test("SC2-06: the handbrake at 80 km/h locks the rear wheels and yaws the car past 15 degrees of drift", t => {
    const results = {};
    for (const handbrake of [0, 1]) {
        const world = longWorld();
        const { car, wheels } = rolling(world, 80, { position: [0, 0.7, -500] });
        let drift = 0, rear = 0, front = 0, rearPulled = 0, frontPulled = 0, time = 0, locked = false;
        world.AddTickCallback(() => {
            time += H;
            drift = Math.max(drift, Math.abs(car.driftAngle));
            rear = Math.max(rear, wheels[2].slip, wheels[3].slip);
            front = Math.max(front, wheels[0].slip, wheels[1].slip);
            if (time <= 0.5) { rearPulled = Math.max(rearPulled, wheels[2].slip, wheels[3].slip); frontPulled = Math.max(frontPulled, wheels[0].slip, wheels[1].slip); }
            // Locked: the rear wheels turn at under a fifth of the road speed (sliding), the front ones roll.
            const rim = wheel => Math.abs(wheel.angularVelocity * wheel.radius), v = car.speedKmh / 3.6;
            if (handbrake && time > 0.2 && time < 0.5) locked ||= rim(wheels[2]) < 0.2 * v && rim(wheels[3]) < 0.2 * v && rim(wheels[0]) > 0.9 * v;
        });
        run(world, 3, now => { car.steerAngle = now < 1.5 ? 3 : 0; car.handbrake = now < 0.5 ? handbrake : 0; });
        results[handbrake] = { drift, rear, front, rearPulled, frontPulled };
        t.diagnostic(`handbrake ${handbrake}: max drift ${drift.toFixed(2)} deg, max rear slip ${rear.toFixed(2)}, max front slip ${front.toFixed(2)} (while the handbrake is pulled: rear ${rearPulled.toFixed(2)}, front ${frontPulled.toFixed(2)})${handbrake ? `, rear locked ${locked}` : ""}; up.y ${upOf(car)[1].toFixed(4)}`);
        assert.ok(upOf(car)[1] > 0.95, "stays on its wheels");
        if (handbrake) assert.ok(locked);
    }
    assert.ok(results[0].drift < 5 && results[0].rear < 1, "without the handbrake the same steering holds the line");
    assert.ok(results[1].drift > 15, `drift ${results[1].drift}`);
    // While the handbrake is pulled the rear tyres slide and the front ones grip. (Compared over that
    // window since SC2-11 bounded the published slip: once the car spins past 80 degrees every tyre
    // slides sideways, and the whole-run maxima only compared how far tan(slip angle) blew up.)
    assert.ok(results[1].rear > 1 && results[1].rearPulled > 1 && results[1].rearPulled > results[1].frontPulled, "the rear tyres slide");
});

test("SC2-06: automatic gearbox shifts up on road speed, down when slowing; the controller engages reverse", () => {
    const world = longWorld();
    const { car } = makeCar(world, { position: [0, 0.7, -9000] });
    run(world, 0.5);
    const gears = [];
    world.AddTickCallback(() => { if (gears[gears.length - 1] !== car.gear) gears.push(car.gear); });
    run(world, 30, () => { car.throttle = 1; });
    assert.deepEqual(gears, [1, 2, 3, 4, 5, 6]);
    assert.ok(car.rpm > 4000 && car.rpm < 7000);
    run(world, 30, () => { car.throttle = 0; car.brake = 0.4; });
    assert.equal(car.gear, 1);
    assert.ok(Math.abs(car.speed) < 0.05);
    // VehicleController: the brake held at a standstill engages reverse and drives backwards.
    const held = new Set(["brake"]);
    const controller = new VehicleController({}, { vehicle: car, input: { GetActionValue: action => (held.has(action) ? 1 : 0) } });
    run(world, 3, () => controller.Step(1 / 60));
    assert.equal(car.gear, -1);
    assert.ok(car.speed < -1, `${car.speed}`);
    held.clear(); held.add("throttle");
    run(world, 3, () => controller.Step(1 / 60));
    assert.equal(car.gear, 1);
    assert.ok(car.speed > 1);
    // Steering: steerRight / steerLeft (or a -1..1 steer axis), at steerSpeed, less lock at speed.
    held.add("steerRight");
    controller.Step(0.05);
    assert.ok(Math.abs(car.steerAngle - 10) < 1e-9, "200 deg/s x 0.05 s");
    for (let i = 0; i < 100; i++) controller.Step(0.05);
    const limit = 35 / (1 + 0.5 * (Math.abs(car.speed) / 20) ** 2);
    assert.ok(Math.abs(car.steerAngle - limit) < 1e-9);
    held.clear();
    const axis = new VehicleController({ steerSpeed: 0, inputMap: { steer: "wheel" } }, { vehicle: car, input: { GetActionValue: action => (action === "wheel" ? -0.5 : 0) } });
    axis.Step(1 / 60);
    assert.ok(Math.abs(car.steerAngle + 0.5 * 35 / (1 + 0.5 * (Math.abs(car.speed) / 20) ** 2)) < 1e-9);
});

/** Hilly heightfield: 400 x 400 m, +-2.5 m waves. */
function hills() {
    const side = 201, data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) data[j * side + i] = 0.5 + 0.35 * Math.sin(i / 9) * Math.cos(j / 13) + 0.15 * Math.sin((i + 2 * j) / 21);
    const terrain = new Terrain3D({ heights: { width: side, height: side, data }, size: [400, 400], heightScale: 6, chunkSize: 32 });
    const world = new PhysicsWorld3D();
    world.AddBody({ object: terrain, collider: new HeightfieldCollider3D({ terrain, friction: 1 }) });
    return { world, terrain };
}

/** The 10 s scripted input track: throttle, a steering sine, braking, a handbrake pulse. */
function track(frame) {
    const t = frame / 60;
    return {
        throttle: t < 6 ? 0.8 : t < 8 ? 0 : 0.5,
        brake: t >= 6 && t < 7 ? 0.6 : 0,
        steer: 12 * Math.sin(t * 1.3),
        handbrake: t >= 7.2 && t < 7.6 ? 1 : 0,
    };
}

/** Drives the track on the hills; the state hash after 10 s (and the car). */
function drive({ subSteps = 1 } = {}) {
    const { world, terrain } = hills();
    const { car, wheels } = makeCar(world, { position: [0, terrain.HeightAt(0, -150) + 0.8, -150] });
    for (let frame = 0; frame < 600; frame++) {
        const input = track(frame);
        car.throttle = input.throttle; car.brake = input.brake; car.steerAngle = input.steer; car.handbrake = input.handbrake;
        for (let k = 0; k < subSteps; k++) world.Step(1 / 60 / subSteps);
    }
    const rb = car.rigidbody;
    const state = new Float64Array([...car.transform.position, ...rb.orientation, ...rb.velocity, ...rb.angularVelocity, ...wheels.flatMap(wheel => [wheel.angularVelocity, wheel.compression, wheel.spinAngle]), car.rpm, car.gear]);
    return { hash: createHash("sha256").update(Buffer.from(state.buffer)).digest("hex"), state, car };
}

test("SC2-06: a 10 s input track is deterministic: same input, bit-identical state (60 Hz or 120 Hz frames)", t => {
    const a = drive(), b = drive(), c = drive({ subSteps: 2 });
    t.diagnostic(`state after 10 s: ${a.hash.slice(0, 16)}...; position ${[...a.state.slice(0, 3)].map(x => x.toFixed(3)).join(", ")}; ${a.car.speedKmh.toFixed(1)} km/h`);
    assert.equal(a.hash, b.hash);
    assert.equal(a.hash, c.hash, "the same ticks whatever the frame pattern");
    const drift = Math.max(...a.state.map((value, i) => Math.abs(value - b.state[i])));
    assert.ok(drift <= 1e-3);
    assert.equal(drift, 0);
});

test("SC2-06: drives on a heightfield: wheels on the terrain's surface, chassis never touches, stays upright", t => {
    const { world, terrain } = hills();
    const { car, wheels } = makeCar(world, { position: [0, terrain.HeightAt(0, -170) + 0.8, -170] });
    run(world, 1);
    let ticks = 0, grounded = 0, chassis = 0, worstUp = 1, worstSurface = 0, distance = 0;
    const start = [...car.transform.position];
    world.AddTickCallback(() => {
        ticks++;
        grounded += car.wheelsGrounded === 4 ? 1 : 0;
        if (car.rigidbody.grounded) chassis++;
        worstUp = Math.min(worstUp, upOf(car)[1]);
        for (const wheel of wheels) if (wheel.grounded) worstSurface = Math.max(worstSurface, Math.abs(wheel.contactPoint[1] - terrain.HeightAt(wheel.contactPoint[0], wheel.contactPoint[2])));
    });
    run(world, 20, () => { car.throttle = Math.max(0, Math.min(1, 0.4 + 0.3 * (16 - car.speed))); });
    distance = Math.hypot(car.transform.position[0] - start[0], car.transform.position[2] - start[2]);
    t.diagnostic(`hills (+-2.5 m): ${distance.toFixed(1)} m in 20 s, all wheels grounded ${(100 * grounded / ticks).toFixed(1)}% of ticks, chassis contacts ${chassis}, min up.y ${worstUp.toFixed(3)}, contact vs HeightAt ${worstSurface.toExponential(2)} m`);
    assert.ok(distance > 250);
    assert.equal(chassis, 0);
    assert.ok(grounded / ticks > 0.97);
    assert.ok(worstUp > 0.9);
    assert.ok(worstSurface < 1e-3);
});

test("SC2-06: drives along a chunked mesh RoadMesh and across its chunk seams without bumps", t => {
    const world = new PhysicsWorld3D();
    const path = new Path3D({ frame: "up", width: 9, points: [[0, 0, 0], [0, 1.5, 120], [4, 3, 240], [0, 4, 360]] });
    const road = new RoadMesh({ path, chunkLength: 20 });
    assert.ok(road.chunks.length >= 18);
    world.AddBody({ object: { transform: road.transform }, collider: new MeshCollider3D({ ...road.collider, friction: 1 }) });
    const { car, wheels } = makeCar(world, { position: [0, 0.75, 5] });
    run(world, 1);
    // Arc length of each chunk boundary, and where the path is at each.
    // Chunk boundaries (their path frames): a contact within 0.6 m of one, along the road, is on a seam.
    const seams = road.chunks.slice(1).map(chunk => path.FrameAtDistance(chunk.start));
    const near = point => seams.some(({ position, tangent }) => Math.abs((point[0] - position[0]) * tangent[0] + (point[1] - position[1]) * tangent[1] + (point[2] - position[2]) * tangent[2]) < 0.6);
    const jump = { seam: 0, other: 0 }, accel = { seam: 0, other: 0 };
    const last = wheels.map(() => null);
    let lastVy = null, crossings = 0, chassis = 0;
    world.AddTickCallback(() => {
        if (car.rigidbody.grounded) chassis++;
        if (car.transform.position[2] > 350) return; // the road ends at 360 m
        const vy = car.rigidbody.velocity[1];
        const atSeam = wheels.some(wheel => near(wheel.contactPoint));
        if (lastVy !== null && car.speed > 10) {
            const a = Math.abs(vy - lastVy) / H / G;
            accel[atSeam ? "seam" : "other"] = Math.max(accel[atSeam ? "seam" : "other"], a);
        }
        lastVy = vy;
        wheels.forEach((wheel, index) => {
            if (last[index] !== null && car.speed > 10 && wheel.grounded) {
                const where = near(wheel.contactPoint) ? "seam" : "other";
                if (where === "seam") crossings++;
                jump[where] = Math.max(jump[where], Math.abs(wheel.compression - last[index]));
            }
            last[index] = wheel.compression;
        });
    });
    run(world, 23, () => {
        car.throttle = Math.max(0, Math.min(1, 0.4 + 0.3 * (16.7 - car.speed)));
        // Keep to the road: steer toward the path ahead.
        const p = car.rigidbody.worldCenterOfMass, ahead = path.FrameAtDistance(Math.min(path.Length() - 1, Math.max(0, p[2]) + 12)).position;
        const m = RigidMath3D.quatToMat3(car.rigidbody.orientation), to = [ahead[0] - p[0], 0, ahead[2] - p[2]];
        car.steerAngle = Math.max(-20, Math.min(20, 2 * Math.atan2(RigidMath3D.dot(to, [-m[0], -m[3], -m[6]]), RigidMath3D.dot(to, [m[2], m[5], m[8]])) * 180 / Math.PI));
    });
    t.diagnostic(`road ${path.Length().toFixed(0)} m in ${road.chunks.length} chunks at 60 km/h: ${crossings} wheel-ticks on seams; max compression change per tick ${jump.seam.toExponential(2)} m at seams vs ${jump.other.toExponential(2)} m elsewhere; max vertical acceleration ${accel.seam.toFixed(4)} g at seams vs ${accel.other.toFixed(4)} g elsewhere; chassis contacts ${chassis}`);
    assert.ok(car.transform.position[2] > 330, "reached the end");
    assert.ok(crossings > 50);
    assert.equal(chassis, 0);
    assert.ok(jump.seam <= jump.other * 1.5 + 1e-5, "no step at a seam");
    assert.ok(accel.seam <= accel.other * 1.5 + 0.01, "no bump at a seam");
});

test("SC2-06: cost per physics tick per vehicle", t => {
    const measure = (world, car, ticks) => {
        let vehicle = 0;
        const tick = car.Tick.bind(car);
        car.Tick = h => { const t0 = performance.now(); tick(h); vehicle += performance.now() - t0; };
        const t0 = performance.now();
        for (let i = 0; i < ticks / 2; i++) { car.throttle = 0.6; car.steerAngle = 5 * Math.sin(i / 50); world.Step(1 / 60); }
        return { vehicle: 1000 * vehicle / ticks, total: 1000 * (performance.now() - t0) / ticks };
    };
    const flat = flatWorld();
    const a = makeCar(flat);
    measure(flat, a.car, 1200); // warm-up
    const flatCost = measure(flat, a.car, 2400);
    const { world, terrain } = hills();
    const b = makeCar(world, { position: [0, terrain.HeightAt(0, -150) + 0.8, -150] });
    measure(world, b.car, 1200);
    const fieldCost = measure(world, b.car, 2400);
    const roadWorld = new PhysicsWorld3D();
    const road = new RoadMesh({ path: new Path3D({ frame: "up", width: 9, points: [[0, 0, 0], [0, 0, 400]] }), chunkLength: 20 });
    roadWorld.AddBody({ object: { transform: road.transform }, collider: new MeshCollider3D({ ...road.collider, friction: 1 }) });
    const c = makeCar(roadWorld, { position: [0, 0.75, 5] });
    measure(roadWorld, c.car, 1200);
    const roadCost = measure(roadWorld, c.car, 2400);
    t.diagnostic(`per tick: box ground vehicle ${flatCost.vehicle.toFixed(1)} us (world tick ${flatCost.total.toFixed(1)} us); heightfield ${fieldCost.vehicle.toFixed(1)} us (${fieldCost.total.toFixed(1)} us); mesh road (${road.collider.indices.length / 3} triangles) ${roadCost.vehicle.toFixed(1)} us (${roadCost.total.toFixed(1)} us)`);
    assert.ok(flatCost.vehicle < 500 && fieldCost.vehicle < 500 && roadCost.vehicle < 500, "well under a millisecond per vehicle per tick");
});

test("SC2-06: a scene's VehicleBody with VehicleWheel child nodes and a VehicleController drives in Level3D", () => {
    const wheel = (id, x, z, front) => ({
        id, name: id, type: "Node3D", parent: "car", transform: { position: [x, -0.5, z] },
        components: { VehicleWheel: { position: [x, 0, z], steer: front ? 1 : 0, drive: !front, handbrake: !front } },
    });
    const scene = {
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "drive", name: "Drive", settings: {}, nodes: [
            { id: "ground", name: "Ground", type: "Node3D", transform: { position: [0, -1, 0] }, components: { Collider: { shape: "box", size: [400, 2, 400], friction: 1 } } },
            { id: "car", name: "Car", type: "Node3D", transform: { position: [0, 0.7, 0] }, components: {
                Collider: { shape: "box", size: [1.8, 0.5, 4.2] }, VehicleBody: { mass: 1200 }, VehicleController: {}, RigidBody: { mass: 5 },
            } },
            wheel("fl", 0.8, 1.3, true), wheel("fr", -0.8, 1.3, true), wheel("rl", 0.8, -1.3, false), wheel("rr", -0.8, -1.3, false),
        ],
    };
    assert.ok(new SceneDocument(scene).ToManifest3D().transforms, "vehicle nodes get runtime transforms");
    const pressed = new Set();
    const saved = { input: ActionManager.input, mappings: ActionManager.mappings };
    const warn = console.warn, warnings = [];
    console.warn = message => warnings.push(String(message));
    ActionManager.input = /** @type {any} */ ({ GetKey: key => pressed.has(key), GetKeyDown: () => false, GetKeyUp: () => false, GetConnectedGamepadIndices: () => [] });
    ActionManager.LoadMappings({ throttle: [Input.Keyboard("KeyW")], brake: [Input.Keyboard("KeyS")], steerLeft: [Input.Keyboard("KeyA")], steerRight: [Input.Keyboard("KeyD")], handbrake: [Input.Keyboard("Space")] });
    try {
        const level = new Level3D();
        level.physics = new PhysicsWorld3D();
        level.context = { assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
        const { vehicles, physics } = level.BuildFromScene(scene);
        assert.ok(warnings.some(message => message.includes("VehicleBody; its RigidBody is ignored")), warnings.join("\n"));
        const { vehicle, controller } = vehicles.Find("Car");
        assert.ok(vehicle instanceof VehicleBody && controller instanceof VehicleController);
        assert.equal(vehicles.Find("rl").wheel, vehicle.wheels[2]);
        assert.deepEqual(vehicle.wheels.map(item => item.name), ["fl", "fr", "rl", "rr"]);
        assert.equal(physics.Find("car").rigidbody, vehicle.rigidbody);
        assert.equal(vehicle.rigidbody.mass, 1200);
        for (let i = 0; i < 120; i++) level.OnFixedUpdate(1 / 60);
        assert.ok(Math.abs(vehicle.wheels[0].compression - 1200 * G / (4 * 35000)) < 1e-3);
        // The wheel node hangs at the suspension length below its mount.
        const node = vehicle.wheels[0].transform;
        assert.ok(Math.abs(node.position[1] - (0 - vehicle.wheels[0].suspensionLength)) < 1e-12);
        pressed.add("KeyW"); pressed.add("KeyD");
        for (let i = 0; i < 180; i++) level.OnFixedUpdate(1 / 60);
        assert.ok(vehicle.speedKmh > 20, `${vehicle.speedKmh}`);
        assert.ok(vehicle.steerAngle > 0 && vehicle.wheels[0].steerAngle > 0 && vehicle.wheels[2].steerAngle === 0);
        assert.ok(vehicle.rpm > vehicle.settings.idleRpm && vehicle.gear >= 1);
        assert.ok(node.rotation.y < 0, "a right turn turns the wheel node toward -x");
        const placed = node.GetMatrix();
        assert.ok(Number.isFinite(placed[12]));
    } finally {
        ActionManager.input = saved.input;
        ActionManager.mappings = saved.mappings;
        console.warn = warn;
    }
});

test("SC2-06: PhysicsWorld3D.AddTickCallback runs before every tick, in order, until removed", () => {
    const world = new PhysicsWorld3D();
    const calls = [];
    const first = world.AddTickCallback((h, w) => calls.push(["a", h, w === world]));
    world.AddTickCallback(h => calls.push(["b", h]));
    world.Step(1 / 60);
    assert.deepEqual(calls, [["a", 1 / 120, true], ["b", 1 / 120], ["a", 1 / 120, true], ["b", 1 / 120]]);
    world.RemoveTickCallback(first);
    calls.length = 0;
    world.Step(1 / 120);
    assert.deepEqual(calls, [["b", 1 / 120]]);
    assert.throws(() => world.AddTickCallback(null), TypeError);
});
