// SC2-09: per-object light selection (LightAssigner and WebGL3DRenderer `lightSelection`).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as E from "../src/3d/index.js";
import { NightRoad, ROAD } from "./fixtures/night-road.mjs";

const { LightAssigner, LIGHT_SELECTION_MODES, WebGL3DRenderer, PointLight, SpotLight } = E;

/** A WebGL2 stand-in that logs every call with its arguments (typed arrays by value). */
function LoggingGL() {
    const log = [];
    let id = 0;
    const show = value => value && typeof value === "object"
        ? (value.id !== undefined ? `#${value.id}` : ArrayBuffer.isView(value) ? `[${value.constructor.name}:${Array.from(value).join(",")}]` : JSON.stringify(value))
        : String(value);
    return new Proxy({ log, drawingBufferWidth: 640, drawingBufferHeight: 360 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            return (...args) => {
                // uEnvTime is the wall clock (performance.now) without an Environment: not part of the comparison.
                log.push(args[0]?.id === "u:uEnvTime" ? `${key}(#u:uEnvTime,<time>)` : `${key}(${args.map(show).join(",")})`);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "getShaderParameter" || key === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
                if (key === "getUniformLocation") return { id: `u:${args[1]}` };
                if (key === "checkFramebufferStatus") return "FRAMEBUFFER_COMPLETE";
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias: true };
                return null;
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        has(target, key) { return key in target; },
    });
}

/** Renders `frames` frames of a scene; the GL log of those frames and its SHA-256. */
function frames(engine, build, { options = {}, count = 2, step = null } = {}) {
    const gl = LoggingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new engine.WebGL3DRenderer(canvas, { assets: null, ...options });
    const world = build(engine);
    const start = gl.log.length;
    for (let frame = 0; frame < count; frame++) { step?.(world, frame); renderer.Render(world.scene, world.camera); }
    const log = gl.log.slice(start);
    return { renderer, world, log, hash: createHash("sha256").update(log.join("\n")).digest("hex"), calls: log.length };
}

/**
 * The GL hashes (2 frames) of these scenes drawn by master c6bb5ad (before SC2-09), with `aa: "fxaa"` (the
 * default): a scene within the limits (4 point + 2 spot lights) must stay byte-identical in every
 * mode, and a scene past them with `lightSelection: "scene"` must draw what master drew.
 */
const MASTER = Object.freeze({
    within: { calls: 5085, hash: "810981e91a54d162ed6634917c658178cc9ce106cc4590754381c49929c3689c" },
    sceneMode: { calls: 7855, hash: "d1a119eaacd5509768cf8dd06b25dd50e170f1cdc8771f50a8aca9e8deaa04c4" },
});
const within = engine => NightRoad(engine, { lamps: 4, headlights: 2 });
const past = engine => NightRoad(engine, { lamps: 16, headlights: 2 });

test("LIGHT_SELECTION_MODES and the renderer option", () => {
    assert.deepEqual([...LIGHT_SELECTION_MODES], ["auto", "scene"]);
    const { renderer } = frames(E, within, { count: 0 });
    assert.equal(renderer.lightSelection, "auto");
    renderer.lightSelection = "scene";
    assert.equal(renderer.lightSelection, "scene");
    assert.throws(() => { renderer.lightSelection = "nearest"; }, /lightSelection must be one of "auto", "scene"/);
    const canvas = { width: 8, height: 8, getContext: () => LoggingGL() };
    assert.throws(() => new WebGL3DRenderer(canvas, { assets: null, lightSelection: "all" }), TypeError);
});

test("within 4 point + 2 spot lights: the frames are byte-identical to master in both modes (no per-object work)", () => {
    const auto = frames(E, within);
    const scene = frames(E, within, { options: { lightSelection: "scene" } });
    assert.equal(auto.hash, scene.hash);
    assert.equal(auto.renderer.stats.lights, undefined);
    assert.equal(auto.renderer.lightAssigner.stats.objects, 0);
    assert.deepEqual({ calls: auto.calls, hash: auto.hash }, MASTER.within);
});

test("past the limits, lightSelection \"scene\" draws exactly what master drew (the first 4 + 2 for every mesh)", () => {
    const scene = frames(E, past, { options: { lightSelection: "scene" } });
    assert.deepEqual({ calls: scene.calls, hash: scene.hash }, MASTER.sceneMode);
    assert.equal(scene.renderer.stats.lights, undefined);
});

/** gf_lights' contribution scale of a point light at a point: intensity × (1 − d / range)². */
const reach = (light, point) => {
    const d = Math.hypot(...light.position.map((v, i) => v - point[i]));
    return Math.max(0, 1 - d / light.range) ** 2;
};

test("acceptance scene (2 headlights + 16 lamps): every mesh gets its 4 nearest lamps that reach it, and both headlights where they reach", () => {
    const { renderer, world } = frames(E, past, { count: 1 });
    const stats = renderer.stats.lights;
    assert.equal(stats.points, 16);
    assert.equal(stats.spots, 2);
    assert.equal(stats.maxPoints, 4);
    assert.equal(stats.maxSpots, 2);
    assert.ok(stats.objects > 30, `${stats.objects} meshes assigned`);
    let checked = 0;
    for (const mesh of world.meshes) {
        const assigned = renderer.lightAssigner.Get(mesh);
        if (!assigned) continue; // culled
        const sphere = renderer.renderQueue.WorldSphere(mesh, new Float64Array(4));
        const nearest = world.lamps
            .map(light => ({ light, gap: Math.hypot(...light.position.map((v, i) => v - sphere[i])) - sphere[3] }))
            .filter(entry => entry.gap < entry.light.range)
            .sort((a, b) => Math.max(a.gap, 0) - Math.max(b.gap, 0)).slice(0, 4).map(entry => entry.light); // stable sort: ties in scene order
        assert.deepEqual(new Set(assigned.points.slice(0, assigned.pointCount)), new Set(nearest), mesh.name);
        checked++;
    }
    assert.ok(checked > 30, `${checked} meshes checked`);
    // The car is lit by its own headlights.
    const car = renderer.lightAssigner.Get(world.car);
    assert.equal(car.spotCount, 2);
    assert.deepEqual(new Set(car.spots), new Set(world.headlights));
});

test("per-object uploads: each mesh's own lamps reach the program as whole arrays, only when they differ", () => {
    const { log, world, renderer } = frames(E, past, { count: 1 });
    const positions = log.filter(line => line.startsWith("uniform3fv(#u:uPointLightPositions[0]"));
    assert.ok(positions.length > 4, `${positions.length} position uploads`);
    // The car's lamps (its own assignment) were uploaded at some point of the frame.
    const car = renderer.lightAssigner.Get(world.car);
    const expected = `uniform3fv(#u:uPointLightPositions[0],[Float32Array:${Array.from(car.pointPositions).join(",")}])`;
    assert.ok(log.includes(expected));
    // No per-slot uploads of point lights in a per-object frame.
    assert.ok(!log.some(line => line.startsWith("uniform3fv(#u:uPointLightPositions[1]")));
    // Fewer array uploads than draws × arrays: unchanged arrays are skipped.
    const draws = log.filter(line => line.startsWith("draw")).length;
    const arrays = log.filter(line => /^uniform(3|1)fv\(#u:u(Point|Spot)Light/.test(line)).length;
    assert.ok(arrays < draws * 11, `${arrays} array uploads for ${draws} draws`);
});

test("camera dolly: the light sets never change (the score ignores the camera)", () => {
    const run = frames(E, past, {
        count: 40,
        step: (world, frame) => {
            world.camera.position = [ROAD.start + frame * 3, 9, 16];
            world.camera.target = [ROAD.start + frame * 3 + 12, 0, 0];
        },
    });
    // Meshes leave and enter the view (a culled mesh starts over); none changes its set while drawn.
    assert.equal(run.renderer.lightAssigner.stats.changes, 0);
    let total = 0;
    for (const mesh of run.world.meshes) total += run.renderer.lightAssigner.Get(mesh)?.changes ?? 0;
    assert.equal(total, 0);
});

/** The weighted light the assigner gives a point (Σ intensity × weight × reach), and the full-scene light. */
function lightAt(assigned, lights, point) {
    let got = 0;
    for (let slot = 0; slot < assigned.pointCount; slot++) got += assigned.pointIntensities[slot] * reach({ position: [...assigned.pointPositions.subarray(slot * 3, slot * 3 + 3)], range: assigned.pointRanges[slot] }, point);
    let full = 0;
    for (const light of lights) full += light.intensity * reach(light, point);
    return { got, full };
}

/**
 * Drives a mesh (sphere radius 2.5) along dense lamps (one every 3 m, range 14 m: ~9 reach it, it
 * always has more than its 4 slots) in steps of `step` m. Returns the largest change of the light
 * it receives (Σ intensity × weight × (1 − d / range)² at its centre) between two steps, the sets in
 * order, and how many times the set changed.
 */
function drive(step, options) {
    const lamps = Array.from({ length: 40 }, (_, i) => new PointLight({ position: [i * 3, 6, i % 2 ? 5 : -5], intensity: 2, range: 14 }));
    const assigner = new LightAssigner(options);
    const car = {};
    let previous = null, largest = 0, changes = 0;
    const sets = [];
    for (let x = 10; x <= 130; x += step) {
        assigner.BeginFrame(lamps, []);
        const assigned = assigner.Assign(car, x, 0.8, 0, 2.5);
        const key = assigned.points.slice(0, assigned.pointCount).map(light => lamps.indexOf(light)).sort((a, b) => a - b).join(",");
        const { got } = lightAt(assigned, lamps, [x, 0.8, 0]);
        if (previous !== null) largest = Math.max(largest, Math.abs(got - previous));
        if (sets.at(-1) !== key) { if (sets.length) changes++; sets.push(key); }
        previous = got;
    }
    return { largest, sets, changes };
}

test("driving along the road: sets change only forward (no back-and-forth) and a change never pops the light", () => {
    // 0.1 m per frame: 6 m/s at 60 Hz.
    const run = drive(0.1);
    // Every set appears once: the car never goes back to a set it left.
    assert.equal(new Set(run.sets).size, run.sets.length);
    assert.ok(run.changes > 20, `${run.changes} set changes`);
    // Continuous: ten times smaller steps give a ~ten times smaller largest change (a pop would not shrink).
    const fine = drive(0.01);
    assert.ok(fine.largest < run.largest / 5, `0.1 m: ${run.largest.toFixed(4)}, 0.01 m: ${fine.largest.toFixed(4)}`);
    // Without the fade (hard switching) the same drive pops: a 0.01 m step changes the light by
    // about as much as a 0.1 m one.
    const hard = drive(0.01, { fade: 1e-9 });
    assert.ok(hard.largest > 10 * fine.largest, `hard ${hard.largest.toFixed(4)} vs faded ${fine.largest.toFixed(4)}`);
});

test("a set change happens while the leaving and the entering light both have weight 0", () => {
    const lamps = Array.from({ length: 12 }, (_, i) => new PointLight({ position: [i * 4, 5, 0], intensity: 1, range: 12 }));
    const assigner = new LightAssigner();
    const mesh = {};
    let before = null;
    let checked = 0;
    for (let step = 0; step <= 4000; step++) {
        assigner.BeginFrame(lamps, []);
        const assigned = assigner.Assign(mesh, step * 0.01, 0, 0, 1);
        const now = new Map(assigned.points.slice(0, assigned.pointCount).map((light, slot) => [light, assigned.pointWeights[slot]]));
        if (before) {
            for (const [light, weight] of before) if (!now.has(light)) { assert.equal(weight, 0, `leaving at step ${step}`); checked++; }
            // An entering light starts at weight 0, or (with 4 or fewer lights reaching the mesh) right at the edge of its range.
            for (const [light, weight] of now) if (!before.has(light)) {
                const gap = Math.max(Math.hypot(light.position[0] - step * 0.01, light.position[1], light.position[2]) - 1, 0);
                const contribution = weight * Math.max(0, 1 - gap / light.range) ** 2;
                assert.ok(contribution < 0.01, `entering at step ${step}: weight ${weight}, ${contribution}`);
            }
        }
        before = now;
    }
    assert.ok(checked > 5, `${checked} swaps`);
});

test("hysteresis: an object oscillating around the point where two lights tie keeps its set", () => {
    const lamps = [0, 10, 20, 30, 40, 50].map(x => new PointLight({ position: [x, 3, 0], intensity: 1, range: 30 }));
    const assigner = new LightAssigner();
    const mesh = {};
    // At x = 25 lamps 0 and 50 tie for the 5th place.
    for (let step = 0; step < 200; step++) {
        assigner.BeginFrame(lamps, []);
        assigner.Assign(mesh, 25 + Math.sin(step) * 0.3, 0, 0, 0.5);
    }
    assert.equal(assigner.Get(mesh).changes, 0);
});

test("spot cone: a spot that cannot reach a mesh (outside its cone or range) is not assigned; a light inside the mesh always is", () => {
    const assigner = new LightAssigner();
    const ahead = new SpotLight({ position: [0, 1, 0], direction: [1, 0, 0], range: 20, innerAngle: 0.3, outerAngle: 0.45 });
    const spots = [ahead, new SpotLight({ position: [0, 1, 0], direction: [-1, 0, 0], range: 20 }), new SpotLight({ position: [50, 1, 0], direction: [1, 0, 0], range: 5 })];
    assigner.BeginFrame([], spots);
    const front = assigner.Assign({}, 10, 1, 0, 1);
    assert.deepEqual(front.spots.slice(0, front.spotCount), [ahead]);
    assigner.BeginFrame([], spots);
    const beside = assigner.Assign({}, 0, 1, 10, 1);
    assert.equal(beside.spotCount, 0, "90° off both axes");
    assigner.BeginFrame([], spots);
    const around = assigner.Assign({}, 0, 1, 0, 2);
    assert.equal(around.spotCount, 2, "both spots sit inside the sphere");
    assert.deepEqual(Array.from(around.spotWeights), [1, 1]);
});

test("cost: 500 meshes × 64 lights assign in a few milliseconds of CPU", () => {
    const lights = Array.from({ length: 64 }, (_, i) => new PointLight({ position: [(i % 8) * 12, 5, Math.floor(i / 8) * 12], range: 14 }));
    const meshes = Array.from({ length: 500 }, (_, i) => ({ x: (i % 25) * 4, z: Math.floor(i / 25) * 4 }));
    const assigner = new LightAssigner();
    const samples = [];
    for (let frame = 0; frame < 30; frame++) {
        assigner.BeginFrame(lights, []);
        const start = performance.now();
        for (const mesh of meshes) assigner.Assign(mesh, mesh.x, 0.5, mesh.z, 1);
        samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    assert.ok(samples[15] < 20, `median ${samples[15].toFixed(2)} ms`);
});
