// CAN-02: the canonical schemas an editor builds inspectors from: the scene `Light` (per type, with
// shadow and spot-cone fields) and `settings.render`. Their defaults are the engine's own, so a
// scene written with them draws exactly as one without them.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    AmbientLight, DirectionalLight, HemisphereLight, PointLight, SpotLight,
    Level3D, LightSchema, LIGHT_TYPES, RENDER_AA_MODES, RENDER_SETTINGS_FIELDS, RENDER_SETTINGS_KEYS,
    SceneManifest3D, SceneRenderSettings, WebGL3DRenderer,
    BLOOM_FIELDS, POST_SETTINGS_FIELDS, POST_SETTINGS_PATH, ScenePostSettings,
} from "../src/3d/index.js";
import { OUTPUT_TRANSFORMS } from "../src/3d/Render3D/Grading/OutputTransform.js";
import { SceneComponents } from "../src/core/index.js";

const CLASSES = { directional: DirectionalLight, point: PointLight, spot: SpotLight, ambient: AmbientLight, hemisphere: HemisphereLight };
const FIELD_TYPES = ["number", "range", "boolean", "string", "select", "color", "vec2", "vec3", "json"];

/** The option names a light constructor destructures (`constructor({ a = 1, b = 2 } = {})`). */
function constructorOptions(Class) {
    const source = Class.toString();
    const start = source.indexOf("constructor({");
    assert.ok(start >= 0, `${Class.name} has a destructured constructor`);
    let depth = 0, end = start + "constructor(".length;
    for (; end < source.length; end++) {
        if ("{[(".includes(source[end])) depth++;
        else if ("}])".includes(source[end]) && --depth === 0) break;
    }
    // Top-level `name =` entries of the destructuring pattern.
    const body = source.slice(start + "constructor({".length, end);
    const names = [];
    let level = 0, token = "";
    for (const char of body + ",") {
        if ("{[(".includes(char)) level++;
        else if ("}])".includes(char)) level--;
        if (char === "," && level === 0) {
            const name = token.trim().split("=")[0].trim();
            if (name) names.push(name);
            token = "";
        } else token += char;
    }
    return names;
}

/** Own enumerable fields of a light, minus the ones the base class sets for itself. */
const snapshot = light => JSON.parse(JSON.stringify(light));

test("light schema: one field list per type, every field typed, ranged, defaulted and described", () => {
    assert.deepEqual(LightSchema.Types(), [...LIGHT_TYPES]);
    assert.deepEqual(LIGHT_TYPES.slice(0, 3), ["directional", "point", "spot"]);
    assert.equal(LightSchema.NODE_TYPE, "Light3D");
    assert.equal(LightSchema.COMPONENT, "Light");
    for (const type of LIGHT_TYPES) {
        const fields = LightSchema.Fields(type);
        assert.equal(fields[0].key, "type", `${type}: the type select comes first`);
        assert.deepEqual(fields[0].options, LIGHT_TYPES);
        assert.equal(new Set(fields.map(field => field.key)).size, fields.length, `${type}: keys are unique`);
        for (const field of fields) {
            assert.ok(FIELD_TYPES.includes(field.type), `${type}.${field.key}: known field type ${field.type}`);
            assert.ok(typeof field.description === "string" && field.description.length > 8, `${type}.${field.key}: described`);
            assert.ok("default" in field, `${type}.${field.key}: has a default`);
            if (field.type === "number" || field.type === "range") {
                assert.equal(typeof field.min, "number", `${type}.${field.key}: has a minimum`);
                assert.ok(field.default >= field.min && field.default <= (field.max ?? Infinity), `${type}.${field.key}: default within range`);
            }
            if (field.type === "range") assert.equal(typeof field.max, "number", `${type}.${field.key}: a slider has a maximum`);
            assert.ok(Object.isFrozen(field), `${type}.${field.key}: frozen`);
        }
        assert.ok(Object.isFrozen(fields));
    }
    const keys = type => LightSchema.Fields(type).map(field => field.key);
    assert.deepEqual(keys("directional").filter(key => key.startsWith("shadow")), ["shadowMapSize", "shadowDistance", "shadowBias", "shadowStrength",
        "shadowFilter", "shadowRadius", "shadowLightAngle", "shadowCascades", "shadowCascadeSplit", "shadowCascadeBlend", "shadowCascadeFit"]);
    assert.ok(keys("directional").includes("castShadow"));
    assert.ok(keys("spot").includes("innerAngle") && keys("spot").includes("outerAngle"));
    for (const key of ["innerAngle", "outerAngle"]) assert.equal(LightSchema.Fields("spot").find(field => field.key === key).unit, "rad");
    assert.equal(LightSchema.Fields("point").find(field => field.key === "position").from, "transform");
    // Unknown or missing types are directional, as SceneManifest3D.CreateLight builds them.
    assert.equal(LightSchema.Fields("laser"), LightSchema.Fields("directional"));
    assert.equal(LightSchema.TypeOf({}), "directional");
    assert.equal(LightSchema.TypeOf({ type: "laser" }), "directional");
    assert.equal(LightSchema.Label("spot"), "Spot Light");
});

test("light schema introspection: every constructor option of every light class has a field", () => {
    for (const [type, Class] of Object.entries(CLASSES)) {
        const options = constructorOptions(Class);
        assert.ok(options.length >= 2, `${Class.name}: options parsed (${options})`);
        const keys = LightSchema.Fields(type).map(field => field.key);
        for (const option of options) assert.ok(keys.includes(option), `${Class.name}({ ${option} }) has a ${type} schema field`);
        // And the schema invents nothing the class does not read (besides `type`).
        for (const key of keys) if (key !== "type") assert.ok(options.includes(key), `${type}.${key} is a ${Class.name} option`);
    }
});

test("light schema defaults are the classes' defaults: Resolve({ type }) builds new XLight()", () => {
    for (const [type, Class] of Object.entries(CLASSES)) {
        const expected = snapshot(new Class());
        assert.deepEqual(snapshot(SceneManifest3D.CreateLight(LightSchema.Defaults(type))), expected, `${type}: Defaults`);
        assert.deepEqual(snapshot(SceneManifest3D.CreateLight(LightSchema.Resolve({ type }))), expected, `${type}: Resolve`);
        for (const field of LightSchema.Fields(type)) {
            if (field.key === "type") continue;
            // Raw constructor values (direction is normalized; colours are converted to arrays).
            const value = new Class()[field.key];
            if (field.key === "direction") assert.deepEqual(value, normalizeExpected(field.default), `${type}.direction`);
            else if (value !== undefined) assert.deepEqual(value, field.default, `${type}.${field.key}`);
        }
    }
    assert.deepEqual(snapshot(SceneManifest3D.CreateLight(LightSchema.Resolve({}))), snapshot(new DirectionalLight()));
});

function normalizeExpected([x, y, z]) {
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
}

test("light schema Resolve: values over the type's defaults, clamped, unknown keys kept", () => {
    const light = LightSchema.Resolve({ type: "directional", castShadow: true, shadowMapSize: 2048, shadowStrength: 4, intensity: -1, game: { tag: "x" } });
    assert.equal(light.castShadow, true);
    assert.equal(light.shadowMapSize, 2048);
    assert.equal(light.shadowStrength, 1);
    assert.equal(light.intensity, 0);
    assert.deepEqual(light.game, { tag: "x" });
    assert.equal(light.shadowDistance, 16);
    const spot = LightSchema.Resolve({ type: "spot", innerAngle: 0.2 });
    assert.equal(spot.innerAngle, 0.2);
    assert.equal(spot.outerAngle, Math.PI / 5);
    assert.equal(spot.range, 12);
    // Defaults are fresh copies.
    const a = LightSchema.Defaults("point");
    a.color[0] = 0;
    assert.equal(LightSchema.Defaults("point").color[0], 1);
    // SceneComponents.ResolveFields is the same resolver SceneComponents.Resolve uses.
    assert.deepEqual(SceneComponents.ResolveFields(SceneComponents.Fields("AudioSource"), { volume: 3 }), SceneComponents.Resolve("AudioSource", { volume: 3 }));
});

test("render settings schema mirrors SceneRenderSettings: keys, options, defaults that validate", () => {
    assert.equal(SceneRenderSettings.Fields(), RENDER_SETTINGS_FIELDS);
    // settings.render's keys, plus `post` (SC1-23), which lives at settings.post (its `path`).
    const own = RENDER_SETTINGS_FIELDS.filter(field => !field.path);
    assert.deepEqual(own.map(field => field.key).sort(), [...RENDER_SETTINGS_KEYS].sort());
    assert.deepEqual(RENDER_SETTINGS_FIELDS.filter(field => field.path).map(field => [field.key, field.path]), [["post", POST_SETTINGS_PATH]]);
    assert.equal(RENDER_SETTINGS_FIELDS.at(-1).key, "post", "post is listed last (its pass runs after the others)");
    const byKey = Object.fromEntries(RENDER_SETTINGS_FIELDS.map(field => [field.key, field]));
    assert.deepEqual(byKey.outputTransform.options, OUTPUT_TRANSFORMS);
    assert.deepEqual(byKey.aa.options, RENDER_AA_MODES);
    for (const field of RENDER_SETTINGS_FIELDS) {
        assert.ok(FIELD_TYPES.includes(field.type), field.key);
        assert.ok(field.description.length > 8, `${field.key}: described`);
        assert.ok(Object.isFrozen(field));
        // Each default alone, and all together, are valid values without warnings (post: settings.post).
        const check = field.path ? ScenePostSettings.Validate(field.default) : SceneRenderSettings.Validate({ [field.key]: field.default });
        assert.deepEqual(check, { valid: true, errors: [], warnings: [] }, field.key);
    }
    // SC1-23: post's object form is { shader (a post .gfshader), properties }.
    assert.equal(byKey.post.fields, POST_SETTINGS_FIELDS);
    assert.deepEqual(POST_SETTINGS_FIELDS.map(field => field.key), ["shader", "properties"]);
    assert.deepEqual([POST_SETTINGS_FIELDS[0].resource, POST_SETTINGS_FIELDS[0].domain, POST_SETTINGS_FIELDS[0].required], ["shader", "post", true]);
    for (const field of POST_SETTINGS_FIELDS) assert.ok(FIELD_TYPES.includes(field.type) && Object.isFrozen(field), `post.${field.key}`);
    const defaults = SceneRenderSettings.Defaults();
    assert.deepEqual(defaults, { hdr: false, exposure: 1, outputTransform: "none", aa: "fxaa", batch: false, bloom: false });
    // H5: the bloom field's object form has its own fields (an editor's sub-group), defaults valid too.
    assert.equal(byKey.bloom.fields, BLOOM_FIELDS);
    for (const field of BLOOM_FIELDS) assert.ok(FIELD_TYPES.includes(field.type), `bloom.${field.key}`);
    const bloomDefaults = Object.fromEntries(BLOOM_FIELDS.map(field => [field.key, field.default]));
    assert.deepEqual(SceneRenderSettings.Validate({ bloom: bloomDefaults }), { valid: true, errors: [], warnings: [] });
    assert.deepEqual(SceneRenderSettings.schema, { label: "Render", fields: RENDER_SETTINGS_FIELDS });
    assert.deepEqual(SceneRenderSettings.Validate(defaults), { valid: true, errors: [], warnings: [] });
    // The schema's minimum is a valid exposure; Validate's "> 0" rejects what the schema rejects.
    assert.ok(SceneRenderSettings.Validate({ exposure: byKey.exposure.min }).valid);
    assert.ok(!SceneRenderSettings.Validate({ exposure: 0 }).valid);
});

/* -------------------------------------------------------------------------- */
/* Same frames: a scene written with the schema defaults draws as one without  */
/* -------------------------------------------------------------------------- */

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
                log.push(/Time$/.test(args[0]?.id ?? "") ? `${key}(${show(args[0])},<time>)` : `${key}(${args.map(show).join(",")})`);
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

/** A scene with one light of each canonical type and two cubes; `light(type)` writes each Light. */
function sceneJson(light, render) {
    const cube = x => ({ id: `cube${x}`, type: "Node3D", transform: { position: [x, 0, 0] }, components: { Mesh: "cube", Material: { color: [0.8, 0.6, 0.4, 1] } } });
    return {
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "s", name: "s",
        settings: { camera: { position: [6, 5, 8], target: [0, 0, 0] }, ...(render === undefined ? {} : { render }) },
        nodes: [
            { id: "sun", type: "Light3D", transform: { position: [0, 5, 0] }, components: { Light: light("directional", { castShadow: true }) } },
            { id: "lamp", type: "Light3D", transform: { position: [1, 2, 0] }, components: { Light: light("point") } },
            { id: "cone", type: "Light3D", transform: { position: [0, 4, 1] }, components: { Light: light("spot") } },
            cube(-1), cube(1),
        ],
    };
}

function frameHash(source) {
    const gl = LoggingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const level = new Level3D({ width: 640, height: 360, useUI: false, usePhysics: false });
    level.context = { assets: null, services: new Map() };
    level.renderer = new WebGL3DRenderer(canvas, { clearColor: level.clearColor, assets: null });
    level.BuildFromScene(source);
    const start = gl.log.length;
    for (let frame = 0; frame < 2; frame++) level.renderer.Render(level.scene, level.camera);
    return createHash("sha256").update(gl.log.slice(start).join("\n")).digest("hex");
}

test("a scene written with every schema default draws the same frames as one without them", () => {
    const bare = frameHash(sceneJson((type, extra = {}) => ({ type, ...extra })));
    const lightsWithDefaults = frameHash(sceneJson((type, extra = {}) => {
        const values = LightSchema.Resolve({ type, ...extra });
        delete values.position; // the node's transform is the light's position
        return values;
    }));
    assert.equal(lightsWithDefaults, bare, "Light defaults");
    const renderDefaults = frameHash(sceneJson((type, extra = {}) => ({ type, ...extra }), SceneRenderSettings.Defaults()));
    assert.equal(renderDefaults, bare, "settings.render defaults");
});

/* -------------------------------------------------------------------------- */
/* followParent: point/spot lights that follow a moving parent node (opt-in)   */
/* -------------------------------------------------------------------------- */

/** A car node (a cube) with a followed spot headlight, a baked spot and a followed point light. */
function carScene({ follow = true, carRotation = [0, 0, 0] } = {}) {
    const headlight = extra => ({ type: "spot", direction: [0, 0, 1], range: 20, ...extra });
    return {
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "car", name: "car",
        settings: { camera: { position: [6, 5, 8], target: [0, 0, 0] } },
        nodes: [
            { id: "car", type: "Node3D", transform: { position: [0, 0, 0], rotation: carRotation }, components: { Mesh: "cube", Material: { color: [0.8, 0.6, 0.4, 1] } } },
            { id: "left", type: "Light3D", parent: "car", transform: { position: [-0.5, 1, 2] }, components: { Light: headlight(follow ? { followParent: true } : {}) } },
            { id: "baked", type: "Light3D", parent: "car", transform: { position: [0.5, 1, 2] }, components: { Light: headlight() } },
            { id: "cabin", type: "Light3D", parent: "car", transform: { position: [0, 2, 0] }, components: { Light: { type: "point", ...(follow ? { followParent: true } : {}) } } },
            { id: "ground", type: "Node3D", transform: { position: [0, -1, 0], scale: [20, 0.1, 20] }, components: { Mesh: "cube" } },
        ],
    };
}

function buildLevel(source) {
    const gl = LoggingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const level = new Level3D({ width: 640, height: 360, useUI: false, usePhysics: false });
    level.context = { assets: null, services: new Map() };
    level.renderer = new WebGL3DRenderer(canvas, { clearColor: level.clearColor, assets: null });
    const content = level.BuildFromScene(source);
    const frames = (count = 2) => {
        const start = gl.log.length;
        for (let frame = 0; frame < count; frame++) level.renderer.Render(level.scene, level.camera);
        return createHash("sha256").update(gl.log.slice(start).join("\n")).digest("hex");
    };
    return { level, content, frames };
}

const close = (actual, expected, message) => {
    assert.equal(actual.length, expected.length, message);
    actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-5, `${message}: [${actual}] vs [${expected}]`));
};

test("followParent: schema field on point and spot only, default false, and a light class option", () => {
    for (const type of ["point", "spot"]) {
        const field = LightSchema.Fields(type).find(item => item.key === "followParent");
        assert.equal(field?.type, "boolean", type);
        assert.equal(field.default, false, type);
        assert.equal(new CLASSES[type]().followParent, false, type);
        assert.equal(new CLASSES[type]({ followParent: true }).followParent, true, type);
    }
    for (const type of ["directional", "ambient", "hemisphere"]) assert.ok(!LightSchema.Fields(type).some(item => item.key === "followParent"), type);
});

test("followParent: a light on a moving node follows it every frame; its direction turns with it", () => {
    const { content, frames } = buildLevel(carScene());
    const [left, baked, cabin] = content.lights;
    const car = content.nodes.get("car").root;
    assert.equal(left.followedParent, car);
    assert.equal(cabin.followedParent, car);
    assert.equal(baked.followedParent, null);
    // Built where the scene puts them.
    close(left.position, [-0.5, 1, 2], "left at build");
    close(left.direction, [0, 0, 1], "left direction at build");
    close(cabin.position, [0, 2, 0], "cabin at build");
    frames(); // first frames: programs and buffers
    const before = frames();
    assert.equal(frames(), before, "a still car draws the same frames");
    // Drive 10 m along x and turn 90° left (yaw +90°: local +z points to world +x).
    car.SetPosition(10, 0, -3);
    car.SetRotation(0, Math.PI / 2, 0);
    const after = frames();
    assert.notEqual(after, before, "the moved lights change the frame");
    close(left.position, [10 + 2, 1, -3 + 0.5], "left follows the car");
    close(left.direction, [1, 0, 0], "left turns with the car");
    close(cabin.position, [10, 2, -3], "cabin follows the car");
    // Without followParent the light stays where it was built, pointing the same way.
    close(baked.position, [0.5, 1, 2], "baked stays");
    close(baked.direction, [0, 0, 1], "baked direction stays world-space");
});

test("followParent: a still, unrotated parent draws the same frames as baked lights; false draws as before", () => {
    // Same world positions and directions: following an identity-rotation parent changes no GL call.
    assert.equal(buildLevel(carScene({ follow: true })).frames(), buildLevel(carScene({ follow: false })).frames());
    // A rotated parent: a followed spot's direction is in the parent's space, a baked one's in world space.
    const turned = buildLevel(carScene({ follow: true, carRotation: [0, Math.PI / 2, 0] })).content.lights;
    close(turned[0].direction, [1, 0, 0], "followed spot turns with its parent");
    close(turned[1].direction, [0, 0, 1], "baked spot keeps its world direction");
    // followParent: false written out is the same scene as without it.
    const explicit = carScene({ follow: false });
    for (const node of explicit.nodes) if (node.type === "Light3D") node.components.Light.followParent = false;
    assert.equal(buildLevel(explicit).frames(), buildLevel(carScene({ follow: false })).frames());
});

test("followParent: SceneManifest3D.Populate with manifest.transforms; FollowParent(null) detaches", async () => {
    const { Scene3D, Transform3D } = await import("../src/3d/index.js");
    const scene = new Scene3D();
    const manifest = {
        transforms: [{ id: "car", transform: { position: [1, 0, 0] } }],
        lights: [
            { type: "spot", parent: "car", followParent: true, position: [0, 1, 2], direction: [0, 0, 1] },
            { type: "spot", parent: "car", position: [0, 1, 2], direction: [0, 0, 1] },
            { type: "directional", parent: "car", followParent: true },
        ],
    };
    const { lights, transforms } = SceneManifest3D.Populate(scene, manifest);
    const car = transforms.get("car");
    assert.ok(car instanceof Transform3D);
    close(lights[0].position, [1, 1, 2], "followed");
    close(lights[1].position, [1, 1, 2], "baked");
    assert.equal(lights[2].followedParent, null, "directional lights do not follow");
    car.SetPosition(5, 0, 0);
    lights[0].SyncParent();
    lights[1].SyncParent();
    close(lights[0].position, [5, 1, 2], "followed moves");
    close(lights[1].position, [1, 1, 2], "baked stays");
    lights[0].FollowParent(null);
    car.SetPosition(9, 0, 0);
    lights[0].SyncParent();
    close(lights[0].position, [5, 1, 2], "detached light stays where it was");
});
