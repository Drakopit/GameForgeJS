// SC2-08: FollowCamera mode "chase", the vehicle camera: spring arm (critically damped springs on
// the followed point and the heading), lag, look-ahead, speed-based FOV, shake, collision.
// A scripted target drives a test track (a walled corridor, a low tunnel, a tight 90-degree
// corner, then a straight where it speeds up to 200 km/h). Every test prints what it measured
// (`node --test` diagnostics).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    FollowCamera, FOLLOW_CAMERA_MODES, FOLLOW_CAMERA_ALIGN, PhysicsWorld3D, BoxCollider3D, Transform3D, Level3D, VehicleBody,
} from "../src/3d/index.js";
import { makeCar, flatWorld, run } from "./support/vehicle-rig.mjs";

const KMH = 1 / 3.6;
const NO_INPUT = { GetActionValue: () => 0 };

// ---- The test track -------------------------------------------------------------------------
// s in [0, 140]: straight along +z from the origin (corridor x in [-4, 4]; a tunnel, x in [-3, 3]
// under a ceiling at y = 3, for z in [80, 130]); a tight right-hand corner of radius 6 m to
// heading +x; then a straight along z = 146 (corridor z in [142, 150]).
const STRAIGHT = 140, RADIUS = 6, ARC = RADIUS * Math.PI / 2;

/** Axis-aligned boxes: [min, max]. */
const WALLS = [
    [[-500, -2, -500], [1000, 0, 1000]], // floor
    [[-5, 0, -40], [-4, 4, 151]], // left wall of the first straight (outer wall of the corner)
    [[4, 0, -40], [5, 4, 142]], // right wall (inner wall of the corner)
    [[4, 0, 141], [1000, 4, 142]], // right wall of the second straight
    [[-5, 0, 150], [1000, 4, 151]], // left wall of the second straight
    [[-4, 0, 80], [-3, 3, 130]], // tunnel walls
    [[3, 0, 80], [4, 3, 130]],
    [[-5, 3, 80], [5, 3.6, 130]], // tunnel ceiling
];

function trackWorld() {
    const world = new PhysicsWorld3D();
    for (const [min, max] of WALLS) {
        const size = max.map((value, k) => value - min[k]), centre = max.map((value, k) => (value + min[k]) / 2);
        world.AddBody({ object: { transform: new Transform3D({ position: centre }) }, collider: new BoxCollider3D({ size }) });
    }
    return world;
}

/** Signed distance from `p` to the nearest wall (negative: inside one). */
function wallDistance(p) {
    let best = Infinity;
    for (const [min, max] of WALLS) {
        const q = p.map((value, k) => Math.max(min[k] - value, value - max[k]));
        const outside = Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0));
        best = Math.min(best, outside + Math.min(Math.max(q[0], q[1], q[2]), 0));
    }
    return best;
}

/** Point and heading (radians about +y, 0 = +z) at distance `s` along the track. */
function along(s) {
    if (s <= STRAIGHT) return { p: [0, 0, s], yaw: 0 };
    if (s <= STRAIGHT + ARC) {
        const a = (s - STRAIGHT) / RADIUS; // turned so far
        return { p: [RADIUS - RADIUS * Math.cos(a), 0, STRAIGHT + RADIUS * Math.sin(a)], yaw: a };
    }
    return { p: [RADIUS + (s - STRAIGHT - ARC), 0, STRAIGHT + RADIUS], yaw: Math.PI / 2 };
}

/**
 * The speed profile, phases of constant acceleration [seconds, m/s²]: 72 km/h through the corridor
 * and the tunnel, braking at 6 m/s² to 29 km/h for the corner (1.1 g), then 8 m/s² up to 200 km/h,
 * held for 3 s.
 */
const V0 = 20, V_TOP = 200 * KMH;
const PHASES = [[5.5, 0], [2, -6], [27 / 8, 0], [(V_TOP - 8) / 8, 8], [3, 0]];
const T_TOP = PHASES.slice(0, 4).reduce((sum, [d]) => sum + d, 0);
const DURATION = T_TOP + 3;
function motion(t) {
    let s = 0, v = V0, left = t;
    for (const [d, a] of PHASES) {
        const u = Math.min(left, d);
        s += v * u + a * u * u / 2;
        v += a * u;
        left -= u;
        if (left <= 0) break;
    }
    return { s, v };
}

/** The scripted target at time t: a transform (heading in its Euler y) and a source with its velocity. */
function place(target, source, t) {
    const { s, v } = motion(t);
    const { p, yaw } = along(s);
    target.position = p;
    target.rotation.y = yaw;
    source.velocity = [v * Math.sin(yaw), 0, v * Math.cos(yaw)];
    source.speedKmh = v * 3.6;
}

/**
 * Drives the track at `hz` camera steps per second; records the camera every step.
 * @returns {{ times: number[], positions: number[][], fov: number[], speed: number[], follow: FollowCamera, arms: number[] }}
 */
function drive(values, { hz = 120, world = trackWorld(), seconds = DURATION, withSource = true } = {}) {
    const target = { position: [0, 0, 0], rotation: { x: 0, y: 0, z: 0 } };
    const source = { velocity: [0, 0, 0], speedKmh: 0 };
    const camera = { position: [0, 0, 0], target: [0, 0, 0], fov: 60 };
    const follow = new FollowCamera({ mode: "chase", distance: 6, height: 1.5, pitch: 15, lag: 0.1, collisionRadius: 0.3, ...values }, {
        camera, target, world, input: NO_INPUT, source: withSource ? source : null,
    });
    const steps = Math.round(seconds * hz);
    const out = { times: [], positions: [], fov: [], speed: [], arms: [], follow };
    for (let i = 0; i <= steps; i++) {
        const t = i / hz;
        place(target, source, t);
        follow.Step(1 / hz);
        out.times.push(t);
        out.positions.push([...camera.position]);
        out.fov.push(camera.fov);
        out.speed.push(source.speedKmh);
        out.arms.push(follow.actualDistance);
    }
    return out;
}

const NO_SHAKE = { shakeAmplitude: 0 };

test("SC2-08: chase schema fields in FollowCamera.schema; orbit fields and defaults unchanged", () => {
    const keys = FollowCamera.schema.fields.map(field => field.key);
    assert.deepEqual(keys.slice(0, 15), ["mode", "target", "distance", "minDistance", "maxDistance", "height", "yaw", "pitch", "minPitch", "maxPitch", "orbitSpeed", "zoomSpeed", "lag", "collide", "collisionRadius"]);
    for (const key of ["collisionMask", "alignTo", "headingLag", "lookAhead", "maxLookAhead", "minFov", "maxFov", "fovSpeedMin", "fovSpeedMax", "fovLag",
        "shakeAmplitude", "shakeFrequency", "shakeSpeedMin", "shakeProperty", "shakePropertyScale", "shakeDecay", "collisionRecover"]) assert.ok(keys.includes(key), key);
    assert.equal(keys.at(-1), "inputMap");
    assert.deepEqual(FOLLOW_CAMERA_MODES, ["orbit", "chase"]);
    assert.deepEqual(FOLLOW_CAMERA_ALIGN, ["velocity", "facing"]);
    const resolved = FollowCamera.Resolve({ mode: "chase", maxFov: 500, alignTo: "nowhere" });
    assert.equal(resolved.maxFov, 179);
    assert.equal(resolved.alignTo, "velocity");
    assert.equal(FollowCamera.Resolve().lag, 0, "orbit's lag default is unchanged");
    for (const field of FollowCamera.schema.fields) assert.ok(field.description && "default" in field, field.key);
    const warn = console.warn, warnings = [];
    console.warn = message => warnings.push(String(message));
    try { new FollowCamera({ mode: "chase" }, { camera: null, target: { position: [0, 0, 0] } }); } finally { console.warn = warn; }
    assert.deepEqual(warnings, [], "chase is no longer reserved");
});

test("SC2-08: orbit is bit-identical to SC1-28 (scripted orbit/zoom run, hash pinned from master 77403e9)", () => {
    const world = new PhysicsWorld3D();
    for (const [p, size] of [[[0, -1, 0], [400, 2, 400]], [[3, 2, 0], [1, 4, 40]], [[-3, 2, 10], [1, 4, 20]], [[0, 3.5, 20], [8, 1, 6]]]) {
        world.AddBody({ object: { transform: new Transform3D({ position: p }) }, collider: new BoxCollider3D({ size }) });
    }
    const hash = createHash("sha256");
    for (const values of [{}, { lag: 0.2, distance: 8, pitch: 30 }]) {
        const target = { position: [0, 0, 0] };
        const keys = new Map();
        const camera = { position: [0, 0, 0], target: [0, 0, 0] };
        const follow = new FollowCamera(values, { camera, target, world, input: { GetActionValue: action => keys.get(action) ?? 0 } });
        for (let i = 0; i < 1200; i++) {
            const t = i / 60;
            target.position = [Math.sin(t) * 2, 0, t * 2];
            keys.set("CameraLeft", i % 300 < 100 ? 1 : 0); keys.set("CameraUp", i % 400 < 50 ? 1 : 0); keys.set("CameraZoomIn", i % 500 < 60 ? 1 : 0);
            follow.Step(1 / 60);
            hash.update(new Float64Array([...camera.position, ...camera.target, follow.actualDistance]));
        }
    }
    assert.equal(hash.digest("hex"), "6427a5e92dc37844663104a33107d5eddb822a2d22cc2086867c079e998b5ef0");
});

test("SC2-08: at 200 km/h the field of view reaches maxFov (+-1 degree); it follows the speed", t => {
    const run = drive({});
    const s = run.follow.settings;
    assert.ok(Math.abs(motion(DURATION).v - V_TOP) < 1e-9 && Math.abs(motion(1).v - V0) < 1e-12);
    const at = time => run.fov[Math.round(time * 120)];
    const reached = run.times.findIndex(time => time >= T_TOP);
    const end = run.fov.at(-1);
    // Time from reaching 200 km/h until the FOV is within 1 degree of the max.
    const within = run.fov.findIndex((fov, i) => i >= reached && Math.abs(fov - s.maxFov) <= 1);
    t.diagnostic(`FOV: ${at(1).toFixed(2)} deg at 72 km/h (goal ${(s.minFov + (s.maxFov - s.minFov) * (72 - s.fovSpeedMin) / (s.fovSpeedMax - s.fovSpeedMin)).toFixed(2)}); `
        + `${end.toFixed(3)} deg after ${(DURATION - T_TOP).toFixed(1)} s at 200 km/h (max ${s.maxFov}); within 1 deg ${((within - reached) / 120).toFixed(2)} s after reaching 200 km/h`);
    assert.ok(Math.abs(end - s.maxFov) <= 1, `${end}`);
    assert.ok(Math.abs(end - s.maxFov) < 1e-3);
    assert.ok(at(1) > s.minFov && at(1) < s.maxFov);
    for (let i = 1; i < run.fov.length; i++) assert.ok(run.fov[i] <= s.maxFov + 1e-9 && run.fov[i] >= s.minFov - 1e-9);
    // Without a source the speed comes from the target's motion: the same FOV at 200 km/h.
    const plain = drive({}, { withSource: false });
    t.diagnostic(`without a source (speed from the target's motion): ${plain.fov.at(-1).toFixed(3)} deg`);
    assert.ok(Math.abs(plain.fov.at(-1) - s.maxFov) <= 1);
});

test("SC2-08: the camera never enters a collider along the test track (walls, tunnel, tight corner), shake included", t => {
    for (const [label, values] of [["no shake", NO_SHAKE], ["default shake", {}], ["strong shake 0.3 m + impulses", { shakeAmplitude: 0.3 }]]) {
        const world = trackWorld();
        const target = { position: [0, 0, 0], rotation: { x: 0, y: 0, z: 0 } };
        const source = { velocity: [0, 0, 0], speedKmh: 0, lateralG: 0 };
        const camera = { position: [0, 0, 0], target: [0, 0, 0] };
        const follow = new FollowCamera({ mode: "chase", distance: 6, height: 1.5, pitch: 15, lag: 0.1, ...values }, { camera, target, world, input: NO_INPUT, source });
        let penetration = 0, clearance = Infinity, shortened = 0, shortest = Infinity;
        const sections = { corridor: 0, tunnel: 0, corner: 0 };
        for (let i = 0; i <= DURATION * 120; i++) {
            const time = i / 120;
            place(target, source, time);
            if (i % 90 === 0) follow.Shake(2);
            follow.Step(1 / 120);
            const d = wallDistance(camera.position);
            penetration = Math.max(penetration, -d);
            clearance = Math.min(clearance, d);
            // Shorter than the arm by more than the shake moves it.
            if (follow.actualDistance < follow.distance - 0.05 - 1.5 * follow.settings.shakeAmplitude * follow.shakeIntensity) {
                shortened++;
                shortest = Math.min(shortest, follow.actualDistance);
                const s = motion(time).s;
                if (s > STRAIGHT - 2 && s < STRAIGHT + ARC + 20) sections.corner++;
                else if (s > 80 && s < 136) sections.tunnel++;
                else sections.corridor++;
            }
        }
        t.diagnostic(`${label}: max penetration ${penetration.toFixed(6)} m; min clearance of the camera centre ${clearance.toFixed(4)} m (radius 0.3); `
            + `arm shortened in ${shortened} of ${Math.round(DURATION * 120) + 1} steps (tunnel ${sections.tunnel}, corner ${sections.corner}, corridor ${sections.corridor}), shortest ${shortest.toFixed(2)} m`);
        assert.equal(penetration, 0, "never inside a collider");
        assert.ok(clearance >= 0.3 - 1e-3, `${clearance}`);
        if (values === NO_SHAKE) assert.ok(sections.tunnel > 0 && sections.corner > 0, "the tunnel and the corner do push the camera in");
    }
});

/** Third differences (jerk, m/s³) and second differences (acceleration, m/s²) of positions sampled every `dt`. */
function derivatives(positions, dt, from, to, skip = () => false) {
    const jerk = [], accel = [];
    for (let i = Math.max(from, 3); i < to; i++) {
        if (skip(i)) continue;
        const p0 = positions[i - 3], p1 = positions[i - 2], p2 = positions[i - 1], p3 = positions[i];
        jerk.push(Math.hypot(...[0, 1, 2].map(k => (p3[k] - 3 * p2[k] + 3 * p1[k] - p0[k]) / dt ** 3)));
        accel.push(Math.hypot(...[0, 1, 2].map(k => (p3[k] - 2 * p2[k] + p1[k]) / dt ** 2)));
    }
    const rms = list => Math.sqrt(list.reduce((sum, value) => sum + value * value, 0) / list.length);
    return { maxJerk: Math.max(...jerk), rmsJerk: rms(jerk), rmsAccel: rms(accel), maxAccel: Math.max(...accel) };
}

/**
 * The jerk limit configured for the acceptance (m/s³, shake off, outside the steps where a collider
 * shortens the arm at once): at 120 Hz a jerk j moves the camera j dt³ / 6 off a
 * constant-acceleration path per step, 0.1 mm at this limit, far under a pixel at the arm's distance.
 */
const JERK_LIMIT = 1000;

test("SC2-08: jerk stays under the configured limit; no jitter at constant speed", t => {
    const run = drive(NO_SHAKE);
    const index = time => Math.round(time * 120);
    // Constant 20 m/s in the open corridor (before the tunnel) and constant 200 km/h on the last straight.
    const slow = derivatives(run.positions, 1 / 120, index(1), index(3.8));
    const fast = derivatives(run.positions, 1 / 120, index(T_TOP + 1), index(DURATION));
    const whole = derivatives(run.positions, 1 / 120, index(0.5), index(DURATION));
    const free = derivatives(drive(NO_SHAKE, { world: new PhysicsWorld3D() }).positions, 1 / 120, index(0.5), index(DURATION));
    // With walls, outside the steps where a collider holds the arm shorter (and the 3 steps after).
    const limited = i => [0, 1, 2, 3].some(back => run.arms[i - back] < run.follow.distance - 1e-9);
    const unblocked = derivatives(run.positions, 1 / 120, index(0.5), index(DURATION), limited);
    const report = (name, m) => `${name}: jerk max ${m.maxJerk.toFixed(3)} / RMS ${m.rmsJerk.toFixed(3)} m/s³, accel RMS ${m.rmsAccel.toFixed(4)} m/s²`;
    t.diagnostic(report("20 m/s straight", slow));
    t.diagnostic(report("200 km/h straight", fast));
    t.diagnostic(report("whole track, no walls (corner, speed-up)", free));
    t.diagnostic(report("whole track with walls, steps where no collider holds the arm", unblocked));
    t.diagnostic(`${report("whole track with walls, all steps", whole)} (the arm shortening at once when a wall comes in)`);
    assert.ok(slow.maxJerk < 1e-3 && fast.maxJerk < 1e-2, "no jitter at constant speed");
    assert.ok(slow.rmsAccel < 1e-4 && fast.rmsAccel < 1e-3);
    assert.ok(free.maxJerk <= JERK_LIMIT, `${free.maxJerk} > ${JERK_LIMIT}`);
    assert.ok(unblocked.maxJerk <= JERK_LIMIT, `${unblocked.maxJerk} > ${JERK_LIMIT}`);
});

test("SC2-08: frame-rate independent: 60, 120 and 144 Hz steps give the same camera within tolerance", t => {
    const at = (run, hz, time) => run.positions[Math.round(time * hz)];
    for (const [label, world] of [["open ground", new PhysicsWorld3D()], ["test track", trackWorld()]]) {
        const runs = Object.fromEntries([60, 120, 144].map(hz => [hz, drive(NO_SHAKE, { hz, world })]));
        let worst = 0, worstFov = 0, worstTrack = 0;
        // Common instants: every 1/12 s (5, 10 and 12 steps).
        for (let k = 1; k * (1 / 12) <= DURATION - 1e-9; k++) {
            const time = k / 12;
            for (const hz of [60, 144]) {
                const a = at(runs[hz], hz, time), b = at(runs[120], 120, time);
                const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
                worst = Math.max(worst, d);
                if (motion(time).s > 60 && motion(time).s < 200) worstTrack = Math.max(worstTrack, d);
                worstFov = Math.max(worstFov, Math.abs(runs[hz].fov[Math.round(time * hz)] - runs[120].fov[Math.round(time * 120)]));
            }
        }
        t.diagnostic(`${label}: max camera difference 60/144 Hz vs 120 Hz ${(worst * 1000).toFixed(2)} mm (tunnel+corner ${(worstTrack * 1000).toFixed(2)} mm), FOV ${worstFov.toFixed(5)} deg`);
        assert.ok(worst < (label === "open ground" ? 0.01 : 0.05), `${worst}`);
        assert.ok(worstFov < 0.01);
    }
});

test("SC2-08: deterministic: the same track gives bit-identical camera states", t => {
    const hash = run => createHash("sha256").update(new Float64Array(run.positions.flat().concat(run.fov))).digest("hex");
    const a = hash(drive({ shakeAmplitude: 0.1 })), b = hash(drive({ shakeAmplitude: 0.1 }));
    t.diagnostic(`sha256 ${a.slice(0, 16)}...`);
    assert.equal(a, b);
});

test("SC2-08: look-ahead, heading spring, drift alignment and shake", t => {
    const target = { position: [0, 0, 0], rotation: { x: 0, y: 0, z: 0 } };
    const source = { velocity: [0, 0, 20], speedKmh: 72, lateralG: 0 };
    const camera = { position: [0, 0, 0], target: [0, 0, 0] };
    const follow = new FollowCamera({ mode: "chase", lookAhead: 0.25, maxLookAhead: 4, shakeAmplitude: 0 }, { camera, target, world: null, input: NO_INPUT, source });
    for (let i = 0; i < 240; i++) { target.position = [0, 0, 20 * i / 120]; follow.Step(1 / 120); }
    const z = target.position[2];
    assert.ok(Math.abs(camera.target[2] - (z + 1.5 * 0 + 4)) < 1e-6, `look-ahead capped at 4 m: ${camera.target[2] - z}`);
    assert.ok(camera.position[2] < z - 5.5, "behind the target");
    // Drift: facing +z, sliding towards +x: velocity alignment turns the camera behind the travel.
    source.velocity = [10, 0, 10];
    for (let i = 0; i < 360; i++) { target.position = [target.position[0] + 10 / 120, 0, target.position[2] + 10 / 120]; follow.Step(1 / 120); }
    const dx = target.position[0] - camera.position[0], dz = target.position[2] - camera.position[2];
    const seen = Math.atan2(dx, dz) * 180 / Math.PI;
    const facing = new FollowCamera({ mode: "chase", alignTo: "facing", shakeAmplitude: 0, lag: 0 }, { camera: { position: [0, 0, 0], target: [0, 0, 0] }, target, input: NO_INPUT, source });
    for (let i = 0; i < 360; i++) facing.Step(1 / 120);
    const fx = target.position[0] - facing.position[0], fz = target.position[2] - facing.position[2];
    t.diagnostic(`45-degree drift: camera-to-target bearing ${seen.toFixed(2)} deg with alignTo velocity, ${(Math.atan2(fx, fz) * 180 / Math.PI).toFixed(2)} deg with facing`);
    assert.ok(Math.abs(seen - 45) < 0.5);
    assert.ok(Math.abs(Math.atan2(fx, fz)) < 1e-6);
    // Shake: an impulse, the shake property, deterministic and decaying.
    const shaky = new FollowCamera({ mode: "chase", shakeAmplitude: 0.1, shakeSpeedMin: 1000, fovSpeedMax: 1000, shakeDecay: 0.2 }, { camera: null, target, input: NO_INPUT, source });
    shaky.Step(1 / 120);
    assert.equal(shaky.shakeIntensity, 0);
    shaky.Shake(1);
    shaky.Step(1 / 120);
    const kick = shaky.shakeIntensity;
    assert.ok(kick > 0.9 && Math.hypot(...shaky.shakeOffset) > 0);
    for (let i = 0; i < 120; i++) shaky.Step(1 / 120);
    assert.ok(shaky.shakeIntensity < kick * Math.exp(-4.9));
    source.lateralG = 0.8;
    for (let i = 0; i < 240; i++) shaky.Step(1 / 120);
    t.diagnostic(`impulse 1 -> intensity ${kick.toFixed(3)} (decays over shakeDecay 0.2 s); lateralG 0.8 x shakePropertyScale 0.5 -> ${shaky.shakeIntensity.toFixed(3)}`);
    assert.ok(Math.abs(shaky.shakeIntensity - 0.4) < 1e-3);
    // A dotted path over an array: the largest wheel slip.
    const wheels = new FollowCamera({ mode: "chase", shakeProperty: "wheels.slip", shakePropertyScale: 1, shakeSpeedMin: 1000, fovSpeedMax: 1000, shakeDecay: 0.01 }, { camera: null, target, input: NO_INPUT, source: { velocity: [0, 0, 0], wheels: [{ slip: 0.2 }, { slip: -0.7 }] } });
    for (let i = 0; i < 60; i++) wheels.Step(1 / 120);
    assert.ok(Math.abs(wheels.shakeIntensity - 0.7) < 1e-6);
});

test("SC2-08: a scene's chase FollowCamera follows a VehicleBody in Level3D (speed, FOV, behind the car)", t => {
    const wheel = (id, x, z, front) => ({
        id, name: id, type: "Node3D", parent: "car", transform: { position: [x, -0.5, z] },
        components: { VehicleWheel: { position: [x, 0, z], steer: front ? 1 : 0, drive: !front, handbrake: !front } },
    });
    const scene = {
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "chase", name: "Chase", settings: {}, nodes: [
            { id: "ground", name: "Ground", type: "Node3D", transform: { position: [0, -1, 0] }, components: { Collider: { shape: "box", size: [4000, 2, 4000], friction: 1 } } },
            { id: "car", name: "Car", type: "Node3D", transform: { position: [0, 0.7, -1500] }, components: { Collider: { shape: "box", size: [1.8, 0.5, 4.2] }, VehicleBody: { mass: 1200 } } },
            wheel("fl", 0.8, 1.3, true), wheel("fr", -0.8, 1.3, true), wheel("rl", 0.8, -1.3, false), wheel("rr", -0.8, -1.3, false),
            { id: "view", name: "View", type: "Camera3D", components: { FollowCamera: { mode: "chase", target: "Car", distance: 6, pitch: 12, lag: 0.1 } } },
        ],
    };
    const level = new Level3D();
    level.physics = new PhysicsWorld3D();
    level.context = { assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    const view = { position: [0, 0, 0], target: [0, 0, 0], fov: 60, UpdateProjection() { this.projected = this.fov; } };
    const { characters, vehicles } = level.BuildFromScene(scene);
    level.camera = view;
    const { vehicle } = vehicles.Find("Car");
    const follow = characters.cameras[0];
    assert.equal(follow.source, vehicle, "Level3D makes the followed vehicle the camera's source");
    for (let i = 0; i < 60; i++) level.OnFixedUpdate(1 / 60);
    vehicle.throttle = 1;
    let speedError = 0, penetration = 0;
    for (let i = 0; i < 600; i++) {
        level.OnFixedUpdate(1 / 60);
        speedError = Math.max(speedError, Math.abs(follow.speedKmh - vehicle.speedKmh));
        penetration = Math.max(penetration, -view.position[1]); // the ground's top is y = 0
    }
    const car = vehicle.transform.position;
    const behind = (car[2] - view.position[2]);
    t.diagnostic(`after 10 s full throttle: ${vehicle.speedKmh.toFixed(1)} km/h, FOV ${view.fov.toFixed(2)} deg (projection updated ${view.projected?.toFixed(2)}), camera ${behind.toFixed(2)} m behind, ${(view.position[1] - car[1]).toFixed(2)} m above`);
    assert.equal(speedError, 0, "the camera reads the vehicle's speedKmh");
    assert.ok(behind > 5 && behind < 6 + 0.1 * vehicle.speedKmh / 3.6 + 1, `${behind}`);
    assert.ok(view.fov > 60 && view.projected === view.fov);
    assert.ok(penetration <= 0);
});

test("SC2-08: with a real VehicleBody held at 200 km/h the FOV is at maxFov (+-1 degree)", t => {
    const world = flatWorld();
    const { car, transform } = makeCar(world, { position: [0, 0.7, -900] });
    run(world, 0.5);
    const camera = { position: [0, 0, 0], target: [0, 0, 0], fov: 60 };
    const follow = new FollowCamera({ mode: "chase", lag: 0.1 }, { camera, target: transform, world, input: NO_INPUT, source: car, ignore: body => body.rigidbody === car.rigidbody });
    // Held at 200 km/h: the velocity is set before every tick (a cruise control for the test).
    world.AddTickCallback(() => { car.rigidbody.velocity = [0, car.rigidbody.velocity[1], 200 * KMH]; });
    for (let i = 0; i < 240; i++) { world.Step(1 / 60); follow.Step(1 / 60); }
    t.diagnostic(`VehicleBody at ${car.speedKmh.toFixed(2)} km/h: FOV ${camera.fov.toFixed(3)} deg (max ${follow.settings.maxFov})`);
    assert.ok(Math.abs(car.speedKmh - 200) < 1);
    assert.ok(Math.abs(camera.fov - follow.settings.maxFov) <= 1);
    assert.ok(car instanceof VehicleBody);
});

test("SC2-08: cost per chase step", t => {
    const world = trackWorld();
    const target = { position: [0, 0, 0], rotation: { x: 0, y: 0, z: 0 } };
    const source = { velocity: [0, 0, 0], speedKmh: 0, lateralG: 0.3 };
    const follow = new FollowCamera({ mode: "chase", lag: 0.1, pitch: 15 }, { camera: { position: [0, 0, 0], target: [0, 0, 0] }, target, world, input: NO_INPUT, source });
    const orbit = new FollowCamera({ lag: 0.1, pitch: 15 }, { camera: { position: [0, 0, 0], target: [0, 0, 0] }, target, world, input: NO_INPUT });
    const measure = camera => {
        const steps = Math.round(DURATION * 120);
        const t0 = performance.now();
        for (let i = 0; i < steps; i++) { place(target, source, i / 120); camera.Step(1 / 120); }
        return 1000 * (performance.now() - t0) / steps;
    };
    measure(follow); measure(orbit); // warm-up
    const chase = measure(follow), plain = measure(orbit);
    t.diagnostic(`per step on the test track (${world.bodies.length} box colliders): chase ${chase.toFixed(1)} us, orbit ${plain.toFixed(1)} us`);
    assert.ok(chase < 1000, "well under a millisecond");
});
