// SC2-11: a car on a flat ground with tyre smoke on its four wheels and sparks on its two rear wheels,
// every emitter's `rate` bound to its wheel's `slip` (PropertyBinding), and the scripted drive the
// test (test/tyre-effects.test.mjs) and the browser check (scripts/tyre-effects-check.mjs) share.

/** Tyre smoke: soft alpha puffs that fade in, grow and fade out (alpha and size over life). */
export const TYRE_SMOKE = Object.freeze({
    rate: 0, maxParticles: 300, lifetime: [1.4, 2.2], speed: [0.4, 1.4], direction: [0, 1, 0], spread: 70,
    gravity: [0, 0.5, 0], shape: "sphere", shapeSize: [0.25, 0.25, 0.25], space: "world", blend: "alpha", sprite: "soft",
    colorOverLife: [[0, [0.78, 0.77, 0.75, 0]], [0.12, [0.8, 0.79, 0.77, 0.42]], [1, [0.88, 0.88, 0.88, 0]]],
    sizeOverLife: [[0, 0.45], [1, 2.8]], rotation: [0, 360], spin: [-40, 40],
    soft: 0.6,
});

/** Sparks: additive HDR streaks that fall, bounce on the ground and die after a few bounces. */
export const SPARKS = Object.freeze({
    rate: 0, maxParticles: 300, lifetime: [0.4, 0.9], speed: [5, 11], direction: [0, 0.35, -1], spread: 30,
    gravity: [0, -9.81, 0], space: "world", blend: "additive", sprite: "soft",
    colorOverLife: [[0, [1, 0.82, 0.45, 1]], [1, [1, 0.35, 0.05, 0]]], sizeOverLife: [[0, 0.06], [1, 0.025]],
    renderMode: "stretched", stretch: 0.03, emissive: 8,
    collision: "scene", bounce: 0.35, collisionFriction: 0.3, collisionLife: 0.25,
});

/**
 * Smoke rate (particles/s per wheel) from the wheel's bounded `slip` (VehicleWheel.Slip: about 1 at
 * peak grip): nothing up to 1.2 (rolling, accelerating in gear, cornering under the limit), then
 * proportional to the slip up to 120/s at 6 (a burnout or a locked, sliding tyre reads 7..10).
 */
export const SMOKE_MAP = Object.freeze({ inMin: 1.2, inMax: 6, outMin: 0, outMax: 120 });
/** Sparks only when the tyre slides hard (a handbrake slide or a burnout): 0 up to 4, 200/s at 9. */
export const SPARK_MAP = Object.freeze({ inMin: 4, inMax: 9, outMin: 0, outMax: 200 });

const WHEELS = [["fl", 0.8, 1.3, true], ["fr", -0.8, 1.3, true], ["rl", 0.8, -1.3, false], ["rr", -0.8, -1.3, false]];

/**
 * The scene: ground (a box whose top is y = 0), the car and its wheel nodes, a smoke emitter
 * (`Effect3D` child of each wheel node, so it emits at the wheel in world space) and a spark emitter
 * under each rear wheel. `effects: false` leaves the emitters out; `visuals` adds box meshes for the
 * ground and the body (the browser frame).
 * @param {{effects?: boolean, visuals?: boolean, seed?: number}} [options]
 */
export function tyreScene({ effects = true, visuals = false, seed = 11 } = {}) {
    const nodes = [
        { id: "ground", name: "Ground", type: visuals ? "MeshInstance3D" : "Node3D", transform: { position: [0, -1, 0], ...(visuals ? { scale: [400, 2, 400] } : {}) },
            components: { ...(visuals ? { Mesh: { type: "cube" }, Material: { albedoColor: [0.06, 0.06, 0.065, 1], roughness: 0.9 } } : {}), Collider: { shape: "box", size: [2000, 2, 2000], friction: 1 } } },
        { id: "car", name: "Car", type: "Node3D", transform: { position: [0, 0.7, 0] }, components: {
            Collider: { shape: "box", size: [1.8, 0.5, 4.2] }, VehicleBody: { mass: 1200 } } },
        ...(visuals ? [{ id: "body", name: "Body", type: "MeshInstance3D", parent: "car", transform: { scale: [1.8, 0.5, 4.2] },
            components: { Mesh: { type: "cube" }, Material: { albedoColor: [0.5, 0.05, 0.04, 1], roughness: 0.4 } } }] : []),
    ];
    WHEELS.forEach(([id, x, z, front], index) => {
        nodes.push({ id, name: id, type: "Node3D", parent: "car", transform: { position: [x, -0.5, z] },
            components: { VehicleWheel: { position: [x, 0, z], steer: front ? 1 : 0, drive: !front, handbrake: !front } } });
        if (!effects) return;
        nodes.push({ id: `smoke-${id}`, name: `Smoke ${id}`, type: "Effect3D", parent: id, components: {
            ParticleEmitter: { ...TYRE_SMOKE, seed: seed + index },
            PropertyBinding: { source: { node: id, component: "VehicleWheel", output: "slip" }, target: { component: "ParticleEmitter", property: "rate" }, map: SMOKE_MAP } } });
        if (front) return;
        nodes.push({ id: `sparks-${id}`, name: `Sparks ${id}`, type: "Effect3D", parent: id, components: {
            ParticleEmitter: { ...SPARKS, seed: seed + 10 + index },
            PropertyBinding: { source: { node: id, component: "VehicleWheel", output: "slip" }, target: { component: "ParticleEmitter", property: "rate" }, map: SPARK_MAP } } });
    });
    return { format: "gameforgejs.scene", version: 1, dimension: "3d", id: "tyres", name: "tyres", settings: {}, nodes };
}

/** The scripted drive: [name, from s, to s, controls]. */
export const DRIVE_PHASES = Object.freeze([
    ["rest", 0, 1.5, {}],
    ["burnout", 1.5, 4, { throttle: 1 }],
    ["gentle", 4, 8, { throttle: 0.3, steerAngle: 4 }],
    ["handbrake", 8, 10, { handbrake: 1, steerAngle: 25 }],
    ["brake", 10, 11.5, { brake: 1 }],
    ["stopped", 11.5, 14, {}],
]);

/** The phase at time t (s) and its controls written to the vehicle. */
export function drive(car, t) {
    const phase = DRIVE_PHASES.find(([, from, to]) => t >= from && t < to) ?? DRIVE_PHASES[DRIVE_PHASES.length - 1];
    const controls = phase[3];
    car.throttle = controls.throttle ?? 0;
    car.brake = controls.brake ?? 0;
    car.handbrake = controls.handbrake ?? 0;
    car.steerAngle = controls.steerAngle ?? 0;
    return phase;
}
