// SC2-11: tyre smoke (soft, alpha and size over life) and sparks (HDR, stretched, gravity, ground
// collision), their `rate` bound to the wheel's `slip` with PropertyBinding. Acceptance (the
// canonical node model's SC2-11 row): slip under the threshold -> 0 particles; smoke without a hard
// edge (G17 `soft`); sparks above 1.0 feed the bloom (the frames are in scripts/tyre-effects-check.mjs).
// Also: the published slip is bounded at every speed (VehicleWheel.Slip), the smoke's density is
// proportional to the slip, sparks never go below the ground (plane, box collider and heightfield),
// emitters without the new fields simulate exactly as before, determinism and cost per frame.
// Every test prints what it measured (`node --test` diagnostics).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    Level3D, PhysicsWorld3D, VehicleWheel, DEFAULT_SLIP_CURVE, Terrain3D, HeightfieldCollider3D,
} from "../src/3d/index.js";
import { ParticleEmitter, PropertyBinding, SceneComponents } from "../src/core/index.js";
import { tyreScene, drive, DRIVE_PHASES, SMOKE_MAP, SPARK_MAP, TYRE_SMOKE, SPARKS } from "./support/tyre-scene.mjs";

const DT = 1 / 60;
const STRIDE = ParticleEmitter.STRIDE;
const hashOf = emitter => createHash("sha256").update(Buffer.from(emitter.data.buffer, 0, emitter.count * STRIDE * 4)).digest("hex").slice(0, 16);

/** A Level3D with a physics world and a do-nothing renderer (no GPU). */
function level() {
    const result = new Level3D();
    result.physics = new PhysicsWorld3D();
    result.context = { services: { get: () => null }, assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
    return result;
}

function start(source) {
    const game = level();
    const built = game.BuildFromScene(source);
    game.renderer = { Render() {}, Dispose() {} };
    for (const entity of game.entities) game.StartEntity(entity);
    return { game, ...built };
}

/** One game frame as Game.tick runs it: OnUpdate (emitters), the fixed step (physics, vehicles), OnDrawn (bindings). */
function frame(game) {
    game.OnUpdate(DT);
    game.OnFixedUpdate(DT);
    game.OnDrawn();
}

/* ------------------------------------------------------------------------------------------ */
/* The published slip: bounded and defined at any speed                                       */
/* ------------------------------------------------------------------------------------------ */

test("SC2-11: VehicleWheel.Slip is bounded at standstill, in a burnout, locked and sideways; small slips match the force model", t => {
    const curve = { ...DEFAULT_SLIP_CURVE };
    const sinPeak = Math.sin(curve.peakAngle * Math.PI / 180), tanPeak = Math.tan(curve.peakAngle * Math.PI / 180);
    const bound = Math.hypot(2 / curve.peakRatio, 1 / sinPeak);
    const slip = (vLong, slipVelocity, vLat) => VehicleWheel.Slip(curve, vLong, slipVelocity, vLat);
    // Parked: 0, no NaN.
    assert.deepEqual(slip(0, 0, 0), { slipRatio: 0, slipAngle: 0, slip: 0 });
    // A burnout from standstill (wheel surface at 20 m/s, car still): ratio 1, slip 10 (the force
    // model's internal ratio is 20 / 1 m/s = 20, i.e. 200 peaks).
    const burnout = slip(0, 20, 0);
    assert.ok(Math.abs(burnout.slipRatio - 1) < 1e-12 && Math.abs(burnout.slip - 10) < 1e-9, JSON.stringify(burnout));
    // Locked at 20 m/s: ratio -1.
    const locked = slip(20, -20, 0);
    assert.ok(Math.abs(locked.slipRatio + 1) < 1e-12 && Math.abs(locked.slip - 10) < 1e-9);
    // Sideways at 90 degrees, 10 m/s: sin 1 -> 1 / sin(peakAngle); the tangent would be infinite.
    const sideways = slip(0, 0, 10);
    assert.ok(Math.abs(sideways.slip - 1 / sinPeak) < 1e-9 && Math.abs(sideways.slipAngle - Math.atan(10) * 180 / Math.PI) < 1e-9);
    // Never past the bound, over a grid of speeds including standstill and opposed wheel and road.
    let worst = 0;
    for (const vLong of [-30, -5, -1, -0.2, 0, 0.05, 0.5, 1, 3, 30]) for (const wheel of [-40, -3, 0, 0.1, 2, 40]) for (const vLat of [-20, -1, 0, 0.3, 20]) {
        const value = slip(vLong, wheel - vLong, vLat);
        assert.ok(Number.isFinite(value.slip) && Number.isFinite(value.slipRatio));
        worst = Math.max(worst, value.slip);
        assert.ok(Math.abs(value.slipRatio) <= 2 + 1e-12 && Math.abs(value.slipAngle) < 90);
    }
    assert.ok(worst <= bound + 1e-9, `${worst} > ${bound}`);
    // Small slips at speed: within 3% of the force model's ratio / tangent normalisation.
    const v = 20, small = slip(v, 0.02 * v, 0.02 * v);
    const internal = Math.hypot(0.02 / curve.peakRatio, 0.02 / tanPeak);
    assert.ok(Math.abs(small.slip / internal - 1) < 0.03, `${small.slip} vs ${internal}`);
    t.diagnostic(`standstill 0; burnout from 0 m/s (wheel 20 m/s): slip ${burnout.slip.toFixed(2)} (force model's ratio: ${(20 / curve.peakRatio).toFixed(0)} peaks); locked ${locked.slip.toFixed(2)}; sideways ${sideways.slip.toFixed(2)}; max over the grid ${worst.toFixed(2)} <= bound ${bound.toFixed(2)}; 2% slip at 20 m/s: ${small.slip.toFixed(4)} vs ${internal.toFixed(4)}`);
});

/* ------------------------------------------------------------------------------------------ */
/* Opt-in: emitters without the new fields                                                     */
/* ------------------------------------------------------------------------------------------ */

const FOUNTAIN = Object.freeze({ rate: 90, maxParticles: 400, lifetime: [0.5, 1.5], speed: [2, 6], spread: 50, gravity: [0, -9.81, 0], shape: "cone",
    shapeSize: [0.3, 0.3, 0.3], seed: 5, rotation: [0, 90], spin: [-30, 30], bursts: [[0.5, 20]] });
/** The FOUNTAIN particles after 150 steps on origin/master before SC2-11 (69691e2): count and SHA-256 of the particle data. */
const MASTER_FOUNTAIN = "94 aacdb909fd682127";

test("SC2-11: emitters without collision (or with the fields at their defaults) simulate exactly as before", () => {
    const run = extra => {
        const emitter = new ParticleEmitter({ ...FOUNTAIN, ...extra }, { target: [0, 0.2, 0] });
        emitter.Play();
        for (let i = 0; i < 150; i++) emitter.Step(DT);
        return `${emitter.count} ${hashOf(emitter)}`;
    };
    assert.equal(run({}), MASTER_FOUNTAIN);
    assert.equal(run({ collision: "none", collisionPlane: 3, bounce: 1, collisionFriction: 1, collisionLife: 1 }), MASTER_FOUNTAIN);
    // "scene" without a collider (no physics world) collides with nothing.
    assert.equal(run({ collision: "scene" }), MASTER_FOUNTAIN);
    const fields = SceneComponents.SCHEMAS.ParticleEmitter.fields.map(field => field.key);
    for (const key of ["collision", "collisionPlane", "bounce", "collisionFriction", "collisionLife"]) assert.ok(fields.includes(key), key);
    assert.equal(SceneComponents.Resolve("ParticleEmitter", {}).collision, "none");
});

/* ------------------------------------------------------------------------------------------ */
/* Ground collision                                                                             */
/* ------------------------------------------------------------------------------------------ */

test("SC2-11: plane collision: sparks never go below the plane, bounce keeps `bounce` of the normal speed, collisionLife 1 kills", t => {
    // One particle falling straight down onto y = 0.5 at 4 m/s (no gravity): exact bounce.
    const one = new ParticleEmitter({ rate: 0, burst: 1, maxParticles: 1, lifetime: [10, 10], speed: [4, 4], spread: 0, direction: [0, -1, 0], gravity: [0, 0, 0],
        collision: "plane", collisionPlane: 0.5, bounce: 0.4, collisionFriction: 0 }, { target: [0, 1, 0] });
    one.Play();
    for (let i = 0; i < 10; i++) one.Step(DT);
    assert.equal(one.collisions, 1);
    assert.ok(Math.abs(one.data[4] - 1.6) < 1e-5, `vy ${one.data[4]}`);
    assert.ok(one.data[1] >= 0.5);
    // A shower with gravity: none below the plane in 600 steps, every step.
    const shower = new ParticleEmitter({ ...SPARKS, rate: 200, seed: 3, collision: "plane", collisionPlane: 0 }, { target: [0, 0.3, 0] });
    shower.Play();
    let lowest = Infinity, alive = 0;
    for (let i = 0; i < 600; i++) {
        shower.Step(DT);
        shower.ForEach((x, y) => { lowest = Math.min(lowest, y); });
        alive = Math.max(alive, shower.count);
    }
    assert.ok(lowest >= 0, `${lowest}`);
    assert.ok(shower.collisions > 100);
    // collisionLife 1: a particle dies on its first hit.
    const kill = new ParticleEmitter({ ...SPARKS, rate: 200, seed: 3, collision: "plane", collisionPlane: 0, collisionLife: 1 }, { target: [0, 0.3, 0] });
    kill.Play();
    for (let i = 0; i < 600; i++) kill.Step(DT);
    assert.ok(kill.collisions > 100 && kill.count < shower.count, `${kill.count} vs ${shower.count}`);
    t.diagnostic(`bounce: 4 m/s down -> ${one.data[4].toFixed(4)} m/s up (bounce 0.4); shower (200/s, 600 steps): lowest y ${lowest.toExponential(2)} (plane 0), ${shower.collisions} hits, up to ${alive} alive; collisionLife 1: ${kill.count} alive vs ${shower.count}`);
});

/** A rough 33 x 33 hash-noise terrain (steep cells) as in physics-heightfield.test.mjs. */
function bumpy() {
    const side = 33, data = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1);
        h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
        h ^= h >>> 12;
        data[j * side + i] = (h >>> 0) / 4294967295;
    }
    return new Terrain3D({ heights: { width: side, height: side, data }, size: [32, 32], heightScale: 3, chunkSize: 16 });
}

test("SC2-11: scene collision on a bumpy heightfield: sparks never below the terrain (HeightAt), deterministic", t => {
    const terrain = bumpy();
    const world = new PhysicsWorld3D();
    world.AddBody({ object: terrain, collider: new HeightfieldCollider3D({ terrain }) });
    const run = () => {
        const emitters = [[-4, -3], [5, 2]].map(([x, z], index) => {
            const at = [x, terrain.HeightAt(x, z) + 0.4, z];
            const emitter = new ParticleEmitter({ ...SPARKS, rate: 150, direction: [0.3, 0.6, -1], seed: 21 + index }, { target: at, collider: world });
            emitter.Play();
            return emitter;
        });
        let clearance = Infinity, checked = 0;
        for (let i = 0; i < 600; i++) for (const emitter of emitters) {
            emitter.Step(DT);
            emitter.ForEach((x, y, z) => {
                if (Math.abs(x) > 15.9 || Math.abs(z) > 15.9) return;
                clearance = Math.min(clearance, y - terrain.HeightAt(x, z));
                checked++;
            });
        }
        return { clearance, checked, hits: emitters.reduce((sum, e) => sum + e.collisions, 0), hash: emitters.map(hashOf).join(":") };
    };
    const a = run(), b = run();
    assert.equal(a.hash, b.hash, "same seed, same particles");
    assert.ok(a.hits > 500, `${a.hits}`);
    assert.ok(a.clearance >= 0, `a spark ${a.clearance} below the terrain`);
    t.diagnostic(`2 x 150 sparks/s for 10 s on a 3 m bumpy heightfield: ${a.checked} particle-frames checked, ${a.hits} hits, lowest clearance above HeightAt ${a.clearance.toExponential(2)} m; deterministic (hash ${a.hash})`);
});

/* ------------------------------------------------------------------------------------------ */
/* The scripted drive: 4 smoke + 2 spark emitters bound to the wheels' slip                    */
/* ------------------------------------------------------------------------------------------ */

/** Runs the DRIVE_PHASES drive; per phase: max slip, max alive smoke / sparks, and alive once the previous phase's particles have died. */
function runDrive({ timing = false } = {}) {
    const { game, vehicles, systems, bindings } = start(tyreScene());
    const car = vehicles.Find("car").vehicle;
    const smoke = systems.emitters.filter(emitter => emitter.name.startsWith("Smoke"));
    const sparks = systems.emitters.filter(emitter => emitter.name.startsWith("Sparks"));
    const wheelOf = emitter => car.wheels.find(wheel => wheel.name === emitter.name.split(" ")[1]);
    // Emitted particles, and the sum of rate x dt each frame applied, per emitter (density ∝ slip).
    const emitted = new Map(), expected = new Map();
    for (const emitter of systems.emitters) {
        emitted.set(emitter, 0);
        expected.set(emitter, 0);
        const emit = emitter.Emit.bind(emitter);
        emitter.Emit = count => { emitted.set(emitter, emitted.get(emitter) + count); emit(count); };
    }
    // Times each emitter's update (simulation + collision + filling its batch) when timing.
    const costs = [];
    let frameCost = 0;
    if (timing) for (const emitter of systems.emitters) {
        const update = emitter.OnUpdate.bind(emitter);
        emitter.OnUpdate = dt => { const begin = process.hrtime.bigint(); update(dt); frameCost += Number(process.hrtime.bigint() - begin); };
    }
    const lifetime = Math.max(TYRE_SMOKE.lifetime[1], SPARKS.lifetime[1]);
    const phases = new Map(DRIVE_PHASES.map(([name]) => [name, { slip: 0, smoke: 0, sparks: 0, settled: 0, settledFrames: 0, rateError: 0 }]));
    let lowest = Infinity, sparkFrames = 0, maxSlip = 0, peakAlive = 0;
    const frames = Math.round(DRIVE_PHASES[DRIVE_PHASES.length - 1][2] / DT);
    for (let i = 0; i < frames; i++) {
        const t = i * DT;
        const [name, from] = drive(car, t);
        const phase = phases.get(name);
        // The rates the emitters use this frame (set by last frame's bindings).
        for (const emitter of systems.emitters) expected.set(emitter, expected.get(emitter) + emitter.settings.rate * DT);
        frameCost = 0;
        frame(game);
        if (timing) costs.push(frameCost);
        for (const emitter of systems.emitters) {
            const map = emitter.name.startsWith("Smoke") ? SMOKE_MAP : SPARK_MAP;
            phase.rateError = Math.max(phase.rateError, Math.abs(emitter.settings.rate - PropertyBinding.Map(wheelOf(emitter).slip, map)));
        }
        const slip = Math.max(...car.wheels.map(wheel => wheel.slip));
        const aliveSmoke = smoke.reduce((sum, e) => sum + e.count, 0), aliveSparks = sparks.reduce((sum, e) => sum + e.count, 0);
        phase.slip = Math.max(phase.slip, slip);
        phase.smoke = Math.max(phase.smoke, aliveSmoke);
        phase.sparks = Math.max(phase.sparks, aliveSparks);
        if (t >= from + lifetime) { phase.settled = Math.max(phase.settled, aliveSmoke + aliveSparks); phase.settledFrames++; }
        maxSlip = Math.max(maxSlip, slip);
        peakAlive = Math.max(peakAlive, aliveSmoke + aliveSparks);
        for (const emitter of sparks) emitter.ForEach((x, y) => { lowest = Math.min(lowest, y); sparkFrames++; });
    }
    return { game, car, systems, bindings, smoke, sparks, phases, lowest, sparkFrames, maxSlip, peakAlive, costs, emitted, expected,
        hash: systems.emitters.map(hashOf).join(":") };
}

test("SC2-11 acceptance: slip under the threshold -> 0 particles (rest, gentle driving, stopped); burnout and handbrake smoke and spark", t => {
    const result = runDrive();
    const { phases } = result;
    assert.deepEqual(result.bindings.issues, []);
    assert.equal(result.bindings.bindings.length, 6);
    for (const [name, phase] of phases) {
        t.diagnostic(`${name.padEnd(9)} max slip ${phase.slip.toFixed(2).padStart(5)}; max alive smoke ${String(phase.smoke).padStart(3)}, sparks ${String(phase.sparks).padStart(3)}; alive once the previous phase's particles died: ${phase.settledFrames ? phase.settled : "-"}; |rate - map(slip)| <= ${phase.rateError}`);
        assert.equal(phase.rateError, 0, `${name}: rate = map(slip) every frame`);
    }
    // Under the threshold: no particle at all.
    assert.ok(phases.get("rest").slip < SMOKE_MAP.inMin && phases.get("rest").smoke === 0 && phases.get("rest").sparks === 0);
    assert.ok(phases.get("gentle").slip < SMOKE_MAP.inMin, `gentle slip ${phases.get("gentle").slip}`);
    assert.ok(phases.get("gentle").settledFrames > 60 && phases.get("gentle").settled === 0, "gentle driving: 0 particles once the burnout's smoke died");
    assert.ok(phases.get("stopped").settledFrames > 10 && phases.get("stopped").settled === 0, "stopped: 0 particles");
    // Real sliding: smoke and sparks.
    for (const name of ["burnout", "handbrake"]) {
        const phase = phases.get(name);
        assert.ok(phase.slip > SPARK_MAP.inMin && phase.smoke > 100 && phase.sparks > 20, `${name}: ${JSON.stringify(phase)}`);
    }
    // The bounded slip: the SC2-12 drive's 179 cannot happen.
    const bound = Math.hypot(2 / DEFAULT_SLIP_CURVE.peakRatio, 1 / Math.sin(DEFAULT_SLIP_CURVE.peakAngle * Math.PI / 180));
    assert.ok(result.maxSlip <= bound, `${result.maxSlip}`);
    t.diagnostic(`max slip over the drive ${result.maxSlip.toFixed(2)} (bound ${bound.toFixed(2)}); peak alive ${result.peakAlive}`);
});

test("SC2-11: smoke density is proportional to the slip: particles emitted = sum of map(slip) x dt (each emitter, ±1)", t => {
    const { systems, emitted, expected } = runDrive();
    const lines = [];
    for (const emitter of systems.emitters) {
        const count = emitted.get(emitter), integral = expected.get(emitter);
        assert.equal(emitter.dropped, 0, `${emitter.name}: none dropped`);
        assert.ok(Math.abs(count - integral) <= 1, `${emitter.name}: ${count} vs ${integral}`);
        lines.push(`${emitter.name} ${count} (∫ ${integral.toFixed(2)})`);
    }
    t.diagnostic(`emitted over the 14 s drive: ${lines.join("; ")}`);
});

test("SC2-11: sparks collide with the ground (never below y = 0), are HDR (> 1) and stretched; smoke is soft with alpha and size over life", t => {
    const result = runDrive();
    assert.ok(result.lowest >= 0, `lowest spark ${result.lowest}`);
    const hits = result.sparks.reduce((sum, e) => sum + e.collisions, 0);
    assert.ok(hits > 100, `${hits}`);
    // Vertex colours the renderer writes: sparks x emissive 8 (above 1: HDR, bloom); smoke soft.
    const spark = result.sparks[0], smoke = result.smoke[0];
    assert.equal(spark.renderer.material.asset.GetProperty("gfParticleStretch") !== null, true);
    assert.equal(smoke.renderer.material.asset.GetProperty("gfParticleSoft") !== null, true);
    // Re-run until sparks are alive, then read the colours the renderer wrote.
    const { game, vehicles, systems } = start(tyreScene());
    const car = vehicles.Find("car").vehicle;
    const sparks = systems.emitters.find(emitter => emitter.name === "Sparks rl");
    let i = 0;
    while (sparks.count < 20 && i < 600) { drive(car, i++ * DT); frame(game); }
    let brightest = 0;
    const colours = sparks.renderer.geometry.tangents;
    for (let v = 0; v < sparks.count * 4; v++) brightest = Math.max(brightest, colours[v * 4], colours[v * 4 + 1], colours[v * 4 + 2]);
    assert.ok(brightest > 1, `${brightest}`);
    assert.equal(sparks.renderer.velocitiesBuilt, true);
    t.diagnostic(`${result.sparkFrames} spark-frames over the drive: lowest y ${result.lowest.toExponential(2)} (ground 0), ${hits} ground hits; brightest spark vertex colour ${brightest.toFixed(2)} (emissive ${SPARKS.emissive}); smoke soft ${TYRE_SMOKE.soft} m, alpha 0 -> ${TYRE_SMOKE.colorOverLife[1][1][3]} -> 0, size ${TYRE_SMOKE.sizeOverLife[0][1]} -> ${TYRE_SMOKE.sizeOverLife[1][1]}`);
});

test("SC2-11: deterministic drive (same seeds, same particles) and cost per frame of 4 smoke + 2 spark emitters", t => {
    const a = runDrive({ timing: true }), b = runDrive();
    assert.equal(a.hash, b.hash);
    const costs = a.costs.map(ns => ns / 1000).sort((x, y) => x - y);
    const mean = costs.reduce((sum, value) => sum + value, 0) / costs.length;
    const p95 = costs[Math.floor(costs.length * 0.95)];
    assert.ok(mean < 2000, `${mean} µs per frame`);
    t.diagnostic(`6 emitters (simulation, ground rays, batch fill) over ${costs.length} frames: mean ${mean.toFixed(1)} µs, median ${costs[costs.length >> 1].toFixed(1)} µs, p95 ${p95.toFixed(1)} µs, max ${costs[costs.length - 1].toFixed(1)} µs per frame; peak ${a.peakAlive} particles alive (Node ${process.version}, CPU)`);
});
