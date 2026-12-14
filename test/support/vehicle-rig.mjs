// Shared rig of the SC2-06 vehicle tests: a 1200 kg rear-drive sedan on a world.
import { PhysicsWorld3D, Transform3D, BoxCollider3D, VehicleBody, VehicleWheel } from "../../src/3d/index.js";

/** Wheel mounts (x, z) of the rig: track 1.6 m, wheelbase 2.6 m, front at +z. */
export const WHEELBASE = 2.6;
export const TRACK = 1.6;

/**
 * A car on `world` at `position` facing `yaw` (radians about +y; 0 faces +z).
 * @param {PhysicsWorld3D} world
 * @param {Object} [options]
 */
export function makeCar(world, { position = [0, 0.7, 0], yaw = 0, body = {}, wheel = {}, front = {}, rear = {} } = {}) {
    const transform = new Transform3D({ position: [...position], rotation: { x: 0, y: yaw, z: 0 } });
    const record = world.AddBody({ object: { transform }, collider: new BoxCollider3D({ size: [1.8, 0.5, 4.2], friction: 0.5 }), tag: "car" });
    const wheels = [];
    for (const [x, z, isFront] of [[TRACK / 2, WHEELBASE / 2, true], [-TRACK / 2, WHEELBASE / 2, true], [TRACK / 2, -WHEELBASE / 2, false], [-TRACK / 2, -WHEELBASE / 2, false]]) {
        wheels.push(new VehicleWheel({
            position: [x, 0, z], steer: isFront ? 1 : 0, drive: !isFront, handbrake: !isFront,
            ...wheel, ...(isFront ? front : rear),
        }, { transform: new Transform3D({ parent: transform }), name: `${isFront ? "F" : "R"}${x > 0 ? "L" : "R"}` }));
    }
    const car = new VehicleBody({ centerOfMass: [0, -0.2, 0], ...body }, { world, body: record, wheels });
    return { car, transform, record, wheels };
}

/** A flat static ground: a 2 km box whose top is y = 0. */
export function flatWorld({ friction = 1 } = {}) {
    const world = new PhysicsWorld3D();
    world.AddBody({ object: { transform: new Transform3D({ position: [0, -1, 0] }) }, collider: new BoxCollider3D({ size: [2000, 2, 2000], friction }), tag: "ground" });
    return world;
}

/** Runs `seconds` at 60 Hz frames (2 ticks each), calling `each(t)` before every frame. */
export function run(world, seconds, each = null) {
    const frames = Math.round(seconds * 60);
    for (let i = 0; i < frames; i++) {
        each?.(i / 60);
        world.Step(1 / 60);
    }
}
