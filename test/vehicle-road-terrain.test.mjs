// The Race 3D template's "speed spike" (420-470 km/h when the car leaves the road), reduced to the
// engine: a RoadMesh (mesh collider) on a Terrain3D flattened under it (`flattenPath`, the
// template's embankment) and a car leaving the road at 120 km/h. Crossing from the road onto the
// heightfield never adds speed (the contacts, the wheels and `speedKmh` are sound); the reading
// only climbs once the car is past the terrain's edge, where there is no surface, and it is the
// fall: the horizontal speed stays at most the launch speed. The template's 128 m terrain left ~23
// m of run-off, so a car that left the road fell off the world and read 420-470 km/h a few seconds
// later.
import test from "node:test";
import assert from "node:assert/strict";
import { HeightfieldCollider3D, MeshCollider3D, Path3D, PhysicsWorld3D, RoadMesh, Terrain3D } from "../src/3d/index.js";
import { makeCar, run } from "./support/vehicle-rig.mjs";

const H = 1 / 120;
const LAUNCH = 33.3; // m/s (120 km/h)
const HALF = 32; // the terrain is 64 m square

/** A 64 m flat terrain with a raised straight road (the template's profile) flattened into it. */
function roadOnTerrain() {
    const world = new PhysicsWorld3D();
    const path = new Path3D({ frame: "up", width: 10, points: [[0, 0.6, -30], [0, 0.6, 0], [0, 0.6, 30]] });
    const side = 33;
    const terrain = new Terrain3D({
        heights: { width: side, height: side, data: new Float32Array(side * side) }, size: [2 * HALF, 2 * HALF], heightScale: 1, chunkSize: 32,
        modifiers: [{ type: "flattenPath", path: "track", width: 0, falloff: 6, offset: -0.05 }], paths: { track: path },
    });
    const road = new RoadMesh({ path, profile: { width: 0, lanes: 2, shoulder: 1, curb: { width: 0.5, height: 0.08 } } });
    const roadBody = world.AddBody({ object: { transform: road.transform }, collider: new MeshCollider3D({ ...road.collider, friction: 1 }) });
    const field = world.AddBody({ object: terrain, collider: new HeightfieldCollider3D({ terrain }) });
    return { world, terrain, roadBody, field };
}

test("leaving a mesh road onto a heightfield at 120 km/h adds no speed; past the terrain's edge the reading is the fall", t => {
    const { world, terrain, roadBody, field } = roadOnTerrain();
    const yaw = 25 * Math.PI / 180;
    const { car, wheels, transform } = makeCar(world, { position: [0, 0.6 + 0.75, -24], yaw });
    run(world, 0.5);
    assert.equal(car.wheelsGrounded, 4);
    assert.ok(wheels.every(wheel => wheel.surface === roadBody.collider), "starts on the road");
    car.rigidbody.velocity = [LAUNCH * Math.sin(yaw), 0, LAUNCH * Math.cos(yaw)];
    for (const wheel of wheels) wheel.angularVelocity = LAUNCH / wheel.radius;
    car.ShiftTo(5);
    let last = null, worstGain = -Infinity, maxOnWorld = 0, onTerrain = 0, leftAt = null, ticks = 0;
    world.AddTickCallback(() => {
        ticks++;
        const p = transform.position, v = car.rigidbody.velocity, speed = Math.hypot(v[0], v[1], v[2]) * 3.6;
        const over = Math.abs(p[0]) < HALF && Math.abs(p[2]) < HALF;
        if (over) {
            maxOnWorld = Math.max(maxOnWorld, speed);
            if (last !== null) worstGain = Math.max(worstGain, speed - last);
            if (wheels.every(wheel => wheel.surface === field.collider)) onTerrain++;
        } else leftAt ??= ticks;
        last = speed;
    });
    run(world, 16);
    const v = car.rigidbody.velocity, horizontal = Math.hypot(v[0], v[2]) * 3.6;
    t.diagnostic(`on the road and terrain: max ${maxOnWorld.toFixed(2)} km/h (launch ${(LAUNCH * 3.6).toFixed(1)}), largest gain in one tick ${worstGain.toFixed(3)} km/h, ${onTerrain} ticks with all 4 wheels on the heightfield; left the terrain after ${(leftAt * H).toFixed(2)} s; after 16 s: speedKmh ${car.speedKmh.toFixed(1)}, horizontal ${horizontal.toFixed(1)} km/h, y ${transform.position[1].toFixed(0)} m`);
    assert.ok(onTerrain > 60, "drove on the heightfield");
    // Free fall gains g h per tick (0.29 km/h); no contact may add more.
    assert.ok(worstGain <= 9.81 * H * 3.6 + 1e-6, `largest gain in one tick ${worstGain} km/h`);
    assert.ok(maxOnWorld <= LAUNCH * 3.6 + 0.5, `max ${maxOnWorld} km/h on the road and terrain`);
    assert.ok(leftAt !== null && transform.position[1] < -100, "rolled off the terrain's edge and fell");
    assert.ok(car.speedKmh > 400, `the fall reads ${car.speedKmh} km/h`);
    assert.ok(horizontal <= LAUNCH * 3.6, `of which ${horizontal} km/h horizontal`);
    assert.equal(terrain.Contains(transform.position[0], transform.position[2]), false);
});
