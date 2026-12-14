// Light3D nodes follow their node's world transform (headlights under a VehicleBody, SC2 night race):
// Light.Follow / UpdateFollow, set up by SceneManifest3D for scene nodes and run by the renderer each frame.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Level3D, PhysicsWorld3D, WebGL3DRenderer, SceneManifest3D, SpotLight, PointLight, Transform3D } from "../src/3d/index.js";
import { ActionManager, Input, SceneDocument } from "../src/core/index.js";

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

function renderer() {
    const gl = LoggingGL();
    return { gl, renderer: new WebGL3DRenderer({ width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl }, { assets: null }) };
}

const HEADLIGHT = { type: "spot", direction: [0, -0.12, 1], color: [1, 0.95, 0.85], intensity: 4, range: 32, innerAngle: 0.22, outerAngle: 0.42 };

/** A road along +z with `lamps` street lamps (Light3D point nodes) and a car whose two headlights are Light3D child nodes. */
function nightScene({ lamps = 16 } = {}) {
    const wheel = (id, x, z, front) => ({
        id, name: id, type: "Node3D", parent: "car", transform: { position: [x, -0.5, z] },
        components: { VehicleWheel: { position: [x, 0, z], steer: front ? 1 : 0, drive: !front, handbrake: !front } },
    });
    const lampNodes = Array.from({ length: lamps }, (_, i) => ({
        id: `lamp${i}`, type: "Light3D", transform: { position: [i % 2 ? 5 : -5, 5.7, 5 + i * 10] },
        components: { Light: { type: "point", color: [1, 0.78, 0.5], intensity: 2.2, range: 14 } },
    }));
    return {
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "night", name: "Night", settings: { camera: { position: [0, 4, -10], target: [0, 0, 10] } }, nodes: [
            { id: "ground", type: "MeshInstance3D", transform: { position: [0, -1, 80], scale: [40, 2, 200] }, components: { Mesh: { type: "box" }, Collider: { shape: "box", size: [400, 2, 400], friction: 1 } } },
            { id: "car", type: "Node3D", transform: { position: [0, 0.7, 0] }, components: {
                Collider: { shape: "box", size: [1.8, 0.5, 4.2] }, VehicleBody: { mass: 1200 }, VehicleController: {},
            } },
            { id: "body", type: "MeshInstance3D", parent: "car", transform: { scale: [1.8, 0.6, 4.4] }, components: { Mesh: { type: "box" } } },
            wheel("fl", 0.8, 1.3, true), wheel("fr", -0.8, 1.3, true), wheel("rl", 0.8, -1.3, false), wheel("rr", -0.8, -1.3, false),
            { id: "hl_left", type: "Light3D", parent: "car", transform: { position: [0.65, 0.1, 2.15] }, components: { Light: HEADLIGHT } },
            { id: "hl_right", type: "Light3D", parent: "car", transform: { position: [-0.65, 0.1, 2.15] }, components: { Light: HEADLIGHT } },
            ...lampNodes,
        ],
    };
}

/** Runs `body` with scripted keyboard input (ActionManager) and restores it. */
function withInput(body) {
    const pressed = new Set();
    const saved = { input: ActionManager.input, mappings: ActionManager.mappings };
    const warn = console.warn;
    console.warn = () => {};
    ActionManager.input = /** @type {any} */ ({ GetKey: key => pressed.has(key), GetKeyDown: () => false, GetKeyUp: () => false, GetConnectedGamepadIndices: () => [] });
    ActionManager.LoadMappings({ throttle: [Input.Keyboard("KeyW")], brake: [Input.Keyboard("KeyS")], steerLeft: [Input.Keyboard("KeyA")], steerRight: [Input.Keyboard("KeyD")], handbrake: [Input.Keyboard("Space")] });
    try { return body(pressed); } finally {
        ActionManager.input = saved.input;
        ActionManager.mappings = saved.mappings;
        console.warn = warn;
    }
}

const apply = (m, [x, y, z], w) => [0, 1, 2].map(i => m[i] * x + m[4 + i] * y + m[8 + i] * z + w * m[12 + i]);
const unit = v => { const l = Math.hypot(...v); return v.map(value => value / l); };

test("ToManifest3D names each light's Light3D node when the manifest has transforms; without them nothing changes", () => {
    const manifest = new SceneDocument(nightScene({ lamps: 1 })).ToManifest3D();
    assert.deepEqual(manifest.lights.map(light => light.node), ["hl_left", "hl_right", "lamp0"]);
    const plain = new SceneDocument({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "s", settings: {}, nodes: [
        { id: "sun", type: "Light3D", components: { Light: { type: "directional" } } },
        { id: "lamp", type: "Light3D", transform: { position: [1, 2, 3] }, components: { Light: { type: "point" } } },
        { id: "box", type: "MeshInstance3D", components: { Mesh: { type: "box" } } },
    ] }).ToManifest3D();
    assert.equal(plain.transforms, undefined);
    assert.deepEqual(plain.lights, [{ type: "directional" }, { type: "point", position: [1, 2, 3] }]);
    const content = SceneManifest3D.Create(plain);
    assert.ok(content.lights.every(light => light.follow === null), "lights without a node transform follow nothing");
});

test("headlights under a driving VehicleBody track the car every frame (position and direction error ~0)", t => {
    const run = withInput(pressed => {
        const level = new Level3D();
        level.physics = new PhysicsWorld3D();
        level.context = { assets: { jsons: {}, GetData: () => null, GetImage: () => null, GetModel: () => null, GetJson: () => null, GetShader: () => null } };
        const content = level.BuildFromScene(nightScene());
        const { renderer: r } = renderer();
        const car = content.transforms.get("car");
        const headlights = content.lights.slice(0, 2);
        assert.ok(headlights.every(light => light instanceof SpotLight && light.follow));
        const locals = [[0.65, 0.1, 2.15], [-0.65, 0.1, 2.15]];
        // The authored direction is in scene space at build time: it keeps its angle to the car.
        const start = car.GetMatrix(), startInverse = new Float64Array(16);
        // (rotation only: invert the 3x3 of an orthonormal frame = transpose)
        for (let c = 0; c < 3; c++) for (let r2 = 0; r2 < 3; r2++) startInverse[c * 4 + r2] = start[r2 * 4 + c];
        const localDirection = apply(startInverse, unit(HEADLIGHT.direction), 0);
        let position = 0, angle = 0, carMesh = null, spotsOnCar = 0, drawnFrames = 0, quickReturns = 0;
        const sets = [];
        const yaw0 = Math.atan2(start[8], start[10]);
        for (let frame = 0; frame < 360; frame++) {
            if (frame === 30) pressed.add("KeyW");
            if (frame === 150) pressed.add("KeyD");
            level.OnFixedUpdate(1 / 60);
            const m = car.GetMatrix();
            // Chase camera: behind and above the car.
            const back = apply(m, [0, 3, -9], 1), ahead = apply(m, [0, 0, 12], 1);
            level.camera.position = back; level.camera.target = ahead;
            r.Render(level.scene, level.camera);
            headlights.forEach((light, index) => {
                const expected = apply(m, locals[index], 1);
                position = Math.max(position, Math.hypot(...expected.map((v, i) => v - light.position[i])));
                const want = unit(apply(m, localDirection, 0));
                const dot = want.reduce((sum, v, i) => sum + v * light.direction[i], 0);
                angle = Math.max(angle, Math.acos(Math.min(1, dot)));
            });
            // SC2-09 per-object selection (16 lamps + 2 spots: past the 4 + 2 limits): the car is lit by its own headlights.
            carMesh ??= content.nodes.get("body").meshes[0];
            const assigned = r.lightAssigner.Get(carMesh);
            if (assigned) {
                drawnFrames++;
                // Hysteresis: the car's lamp set never goes back to a set it left within 10 frames (A -> B -> A).
                const key = assigned.points.slice(0, assigned.pointCount).map(light => content.lights.indexOf(light)).sort((a, b) => a - b).join(",");
                if (sets.at(-1)?.key !== key) {
                    if (sets.length >= 2 && sets.at(-2).key === key && frame - sets.at(-1).frame <= 10) quickReturns++;
                    sets.push({ key, frame });
                }
                if (assigned.spotCount === 2 && new Set(assigned.spots).size === 2 && assigned.spots.every(light => headlights.includes(light))) spotsOnCar++;
            }
        }
        const m = car.GetMatrix();
        return {
            position, angle, spotsOnCar, drawnFrames, quickReturns, changes: sets.length - 1, stats: r.stats.lights,
            travelled: Math.hypot(m[12], m[14] - 0), yaw: Math.atan2(m[8], m[10]) - yaw0,
            lights: headlights.map(light => light.position),
        };
    });
    t.diagnostic(`travelled ${run.travelled.toFixed(1)} m, turned ${run.yaw.toFixed(2)} rad; largest headlight error ${run.position.toExponential(2)} m, ${run.angle.toExponential(2)} rad; car lamp-set changes ${run.changes}, quick returns ${run.quickReturns}`);
    // The car really moved and turned.
    assert.ok(run.travelled > 20, `travelled ${run.travelled.toFixed(1)} m`);
    assert.ok(Math.abs(run.yaw) > 0.3, `turned ${run.yaw.toFixed(2)} rad`);
    assert.ok(run.position < 1e-4, `largest position error ${run.position.toExponential(2)} m`);
    assert.ok(run.angle < 1e-4, `largest direction error ${run.angle.toExponential(2)} rad`);
    assert.equal(run.stats.points, 16);
    assert.equal(run.stats.spots, 2);
    assert.equal(run.spotsOnCar, run.drawnFrames, "the car mesh gets both of its own headlights in every drawn frame");
    assert.ok(run.drawnFrames > 300);
    assert.ok(run.changes > 3, `${run.changes} lamp-set changes along the road`);
    assert.equal(run.quickReturns, 0);
});

test("a static scene with parented lights: the lights are never written and the frames are byte-identical to not following", () => {
    const scene = {
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "s", settings: {}, nodes: [
            { id: "rig", type: "Node3D", transform: { position: [2, 1, -3], rotation: [0, 0.7, 0], scale: [2, 2, 2] } },
            { id: "box", type: "MeshInstance3D", parent: "rig", components: { Mesh: { type: "box" } } },
            { id: "spot", type: "Light3D", parent: "rig", transform: { position: [0.5, 2, 0.25] }, components: { Light: { type: "spot", direction: [0.2, -1, 0.1] } } },
            { id: "lamp", type: "Light3D", parent: "rig", transform: { position: [-1, 1.5, 0] }, components: { Light: { type: "point" } } },
        ],
    };
    const doc = new SceneDocument(scene);
    const draw = follow => {
        const content = SceneManifest3D.Create(scene);
        if (!follow) for (const light of content.lights) light.Follow(null);
        const { gl, renderer: r } = renderer();
        const start = gl.log.length;
        for (let i = 0; i < 3; i++) r.Render(content.scene, content.camera);
        return { content, hash: createHash("sha256").update(gl.log.slice(start).join("\n")).digest("hex") };
    };
    const followed = draw(true), fixed = draw(false);
    assert.equal(followed.hash, fixed.hash);
    const [spot, lamp] = followed.content.lights;
    assert.ok(spot.follow && lamp.follow);
    assert.deepEqual(spot.position, doc.WorldPosition(doc.Node("spot")));
    assert.deepEqual(lamp.position, doc.WorldPosition(doc.Node("lamp")));
    const authored = Math.hypot(0.2, -1, 0.1);
    assert.deepEqual(spot.direction, [0.2 / authored, -1 / authored, 0.1 / authored]);
    assert.equal(spot.UpdateFollow(), false);
});

test("Light.Follow: a manifest light with a `parent` (local position) follows it; null stops", () => {
    const rig = new Transform3D({ position: [10, 0, 0] });
    const lamp = new PointLight({ position: [11, 2, 0] }).Follow(rig);
    assert.equal(lamp.UpdateFollow(), false);
    rig.SetPosition(10, 0, 5);
    rig.SetRotation(0, Math.PI / 2, 0);
    assert.equal(lamp.UpdateFollow(), true);
    // Local offset (1, 2, 0) turned 90 degrees about y: (0, 2, -1).
    assert.ok(Math.hypot(lamp.position[0] - 10, lamp.position[1] - 2, lamp.position[2] - 4) < 1e-6, String(lamp.position));
    lamp.Follow(null);
    rig.SetPosition(0, 0, 0);
    assert.equal(lamp.UpdateFollow(), false);
    const content = SceneManifest3D.Create({
        transforms: [{ id: "pole", transform: { position: [0, 0, 4] } }],
        lights: [{ type: "point", parent: "pole", position: [0, 3, 0] }],
    });
    const [light] = content.lights;
    assert.deepEqual(light.position, [0, 3, 4]);
    content.transforms.get("pole").SetPosition(1, 0, 4);
    assert.equal(light.UpdateFollow(), true);
    assert.ok(Math.hypot(light.position[0] - 1, light.position[1] - 3, light.position[2] - 4) < 1e-6);
    assert.throws(() => new SpotLight().Follow(new Transform3D({ scale: [0, 1, 1] })), /singular/);
});
