// AAA-09 (point / spot light shadows in one atlas, contact shadows): settings and schema, the CPU
// side (tile packing, budget, priority, cube faces and the matrices the GLSL mirrors), the GLSL
// edits, and the renderer: off = the GL calls of master (hashes of fixtures/reflection-scene.mjs
// recorded on master 9c3d971, as in reflections.test.mjs / decals.test.mjs), on = the atlas, the
// cache, the passes and the programs.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as E from "../src/3d/index.js";
import { Mat4 } from "../src/core/Math/Mat4.js";
import { AllocateLocalShadows, CUBE_FACES, CubeGuard, LocalShadowFragment, LocalShadowPriority, LOCAL_SHADOW_CHUNK, NextPowerOfTwo, PackShadowTiles,
    ResolveLocalShadows, ShadowProjection, ShadowViewMatrix, SpotUp, ValidateLocalShadows, VOLUMETRIC_LOCAL_SHADOW_CHUNK } from "../src/3d/Render3D/Light/LocalShadows.js";
import { ContactShadowFragment, ContactShadowLitFragment, CONTACT_LIT_CHUNK, ResolveContactShadows, ValidateContactShadows } from "../src/3d/Render3D/Post/ContactShadows.js";
import { PbrFragment, WetFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";
import { SplatFragment } from "../src/3d/Render3D/Shader/SplatVariant.js";
import { GtaoLitFragment } from "../src/3d/Render3D/Post/Gtao.js";
import { ShadowFragment } from "../src/3d/Render3D/Shader/ShadowVariant.js";
import { VolumetricMarchFragment } from "../src/3d/Render3D/Post/Volumetric.js";
import { TaaNoiseFragment } from "../src/3d/Render3D/Post/Taa.js";
import { GPU_SCOPES, RENDER_PASSES } from "../src/3d/Render3D/Renderer/RenderProfiler.js";
import { LoggingGL, MODES, ReflectionScene } from "./fixtures/reflection-scene.mjs";

const hash = lines => createHash("sha256").update(lines.join("\n")).digest("hex");
const near = (actual, expected, epsilon = 1e-6, message = "") => assert.ok(Math.abs(actual - expected) <= epsilon, `${message} ${actual} != ${expected}`);

/** Two frames of ReflectionScene per mode, recorded on master 9c3d971 (as decals.test.mjs). */
const MASTER = Object.freeze({
    ldr: { calls: 2110, hash: "9857113e26df8595350c68e1c9f9db5bbc25ed4308d22ba9196d19f70ef481d0" },
    hdrBloomFxaa: { calls: 2556, hash: "ec639e092ede0b423c8d9a5a9e3ec511f6dba2ec025c131afe7a4af3c11585cf" },
    msaa: { calls: 2024, hash: "b77e8505731e89a137ac111138559e63f1b42722ca1c1f8e501f46b78cac0bf8" },
    ao: { calls: 2612, hash: "117915213a001405e8eaa2c7445c07e4134eccf81268629e903fb4dcd6488dcc" },
    volumetric: { calls: 2371, hash: "eb35655e611052f5938754a12759f562a10c340d5bddbe37725bdf439c9ce75d" },
});

test("off: no castShadow light, localShadows false / { enabled: false }, contactShadows off, contact flags without the setting: the GL calls of master", () => {
    const point = scene => scene.lights.find(light => light.type === "point");
    const variants = {
        none: [{}, () => {}],
        castShadowOff: [{ localShadows: false }, scene => { point(scene).castShadow = true; }],
        castShadowDisabled: [{ localShadows: { enabled: false } }, scene => { point(scene).castShadow = true; }],
        contactFalse: [{ contactShadows: false }, scene => { point(scene).contactShadows = true; }],
        contactDisabled: [{ contactShadows: { enabled: false } }, () => {}],
        contactZero: [{ contactShadows: { intensity: 0 } }, () => {}],
    };
    for (const [mode, options] of Object.entries(MODES)) {
        for (const [name, [own, edit]] of Object.entries(variants)) {
            const { gl, render, renderer, scene } = ReflectionScene(E, { options: { ...options, ...own } });
            edit(scene);
            render(2);
            const stats = renderer.stats;
            renderer.Dispose();
            assert.deepEqual({ calls: gl.log.length, hash: hash(gl.log) }, MASTER[mode], `${mode}, ${name}`);
            assert.equal(gl.log.some(line => /uLocalShadow|uContact|GF_LOCAL_SHADOWS|GF_CONTACT_SHADOWS/.test(line)), false, `${mode}, ${name}`);
            assert.equal(stats.localShadows, undefined, `${mode}, ${name}`);
        }
    }
});

test("settings: Resolve / Validate of localShadows and contactShadows; renderer accessors; settings.render keys", () => {
    assert.deepEqual(ResolveLocalShadows(undefined), E.LOCAL_SHADOW_DEFAULTS);
    assert.deepEqual(ResolveLocalShadows(true), E.LOCAL_SHADOW_DEFAULTS);
    assert.equal(ResolveLocalShadows(false), null);
    assert.equal(ResolveLocalShadows(null), null);
    assert.deepEqual(ResolveLocalShadows({ atlasSize: 4096, maxLights: 3 }), { ...E.LOCAL_SHADOW_DEFAULTS, atlasSize: 4096, maxLights: 3 });
    assert.equal(ResolveLocalShadows({ atlasSize: 3000 }).atlasSize, 4096, "rounded up to a power of two");
    assert.throws(() => ResolveLocalShadows({ atlasSize: 9000 }), TypeError);
    assert.throws(() => ResolveLocalShadows({ maxLights: 9 }), TypeError);
    assert.deepEqual(ValidateLocalShadows({ bogus: 1 }, "p").warnings.map(w => w.path), ["p.bogus"]);
    assert.equal(ResolveContactShadows(undefined), null);
    assert.equal(ResolveContactShadows(false), null);
    assert.deepEqual(ResolveContactShadows(true), E.CONTACT_SHADOW_DEFAULTS);
    assert.deepEqual(ResolveContactShadows({ steps: 8 }).steps, 8);
    for (const bad of [{ steps: 3 }, { steps: 33 }, { intensity: 2 }, { length: 0 }, { localLights: 1 }]) assert.ok(ValidateContactShadows(bad, "c").errors.length, JSON.stringify(bad));
    for (const fields of [E.LOCAL_SHADOW_FIELDS, E.CONTACT_SHADOW_FIELDS]) for (const field of fields) assert.ok(Object.isFrozen(field) && field.description.length > 8, field.key);
    assert.deepEqual(E.LOCAL_SHADOW_FIELDS.map(f => f.key), Object.keys(E.LOCAL_SHADOW_DEFAULTS));
    assert.deepEqual(E.CONTACT_SHADOW_FIELDS.map(f => f.key), Object.keys(E.CONTACT_SHADOW_DEFAULTS));
    const gl = LoggingGL();
    const renderer = new E.WebGL3DRenderer({ width: 64, height: 64, getContext: () => gl }, { assets: null });
    assert.deepEqual(renderer.localShadows, E.LOCAL_SHADOW_DEFAULTS);
    assert.equal(renderer.contactShadows, null);
    renderer.contactShadows = { length: 0.5 };
    assert.equal(renderer.contactShadows.length, 0.5);
    renderer.localShadows = false;
    assert.equal(renderer.localShadows, null);
    assert.throws(() => { renderer.contactShadows = { steps: 2 }; }, TypeError);
    // settings.render applies both in place.
    const applied = E.SceneRenderSettings.Apply(renderer, { localShadows: { maxLights: 2 }, contactShadows: true });
    assert.equal(applied.recreated, false);
    assert.equal(renderer.localShadows.maxLights, 2);
    assert.deepEqual(renderer.contactShadows, E.CONTACT_SHADOW_DEFAULTS);
    assert.deepEqual(applied.status.localShadows, { requested: { maxLights: 2 }, active: true });
    assert.deepEqual(applied.status.contactShadows, { requested: true, active: true });
    assert.deepEqual(E.SceneRenderSettings.Validate({ localShadows: { atlasSize: 7 } }).errors.map(e => e.path), ["settings.render.localShadows.atlasSize"]);
    renderer.Dispose();
});

test("light schema: point and spot shadow fields (editor inspector) with the constructor defaults; directional contactShadows", () => {
    const keys = ["castShadow", "shadowMapSize", "shadowBias", "shadowNormalBias", "shadowStrength", "shadowNear", "shadowFilter", "shadowLightSize", "shadowPriority", "shadowUpdate", "contactShadows"];
    for (const [type, Class] of [["point", E.PointLight], ["spot", E.SpotLight]]) {
        const fields = E.LightSchema.Fields(type);
        for (const key of keys) {
            const field = fields.find(entry => entry.key === key);
            assert.ok(field, `${type}.${key}`);
            assert.deepEqual(new Class()[key], field.default, `${type}.${key}`);
        }
        const light = E.SceneManifest3D.CreateLight(E.LightSchema.Resolve({ type, castShadow: true, shadowMapSize: 1024, shadowFilter: "pcss" }));
        assert.equal(light.castShadow, true);
        assert.equal(light.shadowMapSize, 1024);
        assert.equal(light.shadowFilter, "pcss");
    }
    assert.equal(new E.PointLight().castShadow, false, "off by default");
    assert.equal(E.LightSchema.Fields("directional").find(field => field.key === "contactShadows").default, true);
    assert.equal(new E.DirectionalLight().contactShadows, true);
});

test("atlas packing: Z-order, largest first, no overlap, exact fit; budget halves then drops the least important", () => {
    const tiles = [64, 256, 128, 256, 64, 64, 64, 512].map(size => ({ size }));
    assert.equal(PackShadowTiles(tiles, 1024, 64), true);
    for (let a = 0; a < tiles.length; a++) {
        const t = tiles[a];
        assert.ok(t.x % t.size === 0 && t.y % t.size === 0 && t.x + t.size <= 1024 && t.y + t.size <= 1024, `tile ${a} aligned and inside`);
        for (let b = a + 1; b < tiles.length; b++) {
            const u = tiles[b];
            assert.ok(t.x + t.size <= u.x || u.x + u.size <= t.x || t.y + t.size <= u.y || u.y + u.size <= t.y, `${a} / ${b} overlap`);
        }
    }
    assert.deepEqual([tiles[7].x, tiles[7].y], [0, 0], "the largest first");
    // Exactly full: 4 × 512² in 1024². One more texel row does not fit.
    assert.equal(PackShadowTiles([512, 512, 512, 512].map(size => ({ size })), 1024, 64), true);
    assert.equal(PackShadowTiles([512, 512, 512, 512, 64].map(size => ({ size })), 1024, 64), false);
    assert.equal(NextPowerOfTwo(300), 512);
    // Budget: 4 point lights (6 faces) asking 512 in a 1024² atlas: halved from the least important up.
    const entries = [0, 1, 2, 3].map(i => ({ priority: 4 - i, pixels: 4096, requested: 512, faces: 6, previous: 0 }));
    const used = AllocateLocalShadows(entries, { atlasSize: 1024, minResolution: 64 });
    assert.ok(used <= 1024 * 1024, `${used}`);
    assert.ok(entries[0].size >= entries[3].size, entries.map(e => e.size).join());
    assert.equal(entries.every(e => e.tiles.length === 6 && e.size >= 64), true);
    // Too many lights for the minimum size: the least important are dropped (size 0, no tiles).
    const crowd = Array.from({ length: 8 }, (_, i) => ({ priority: 8 - i, pixels: 4096, requested: 512, faces: 6, previous: 0 }));
    AllocateLocalShadows(crowd, { atlasSize: 256, minResolution: 64 });
    assert.ok(crowd.at(-1).size === 0 && crowd.at(-1).tiles.length === 0 && crowd[0].size === 64, crowd.map(e => e.size).join());
    // Screen size: smaller lights get smaller tiles; hysteresis keeps the previous size within ±0.75 octave.
    const sized = [{ priority: 1, pixels: 100, requested: 1024, faces: 1, previous: 0 }, { priority: 1, pixels: 700, requested: 1024, faces: 1, previous: 0 }, { priority: 1, pixels: 600, requested: 1024, faces: 1, previous: 512 }];
    AllocateLocalShadows(sized, { atlasSize: 2048, minResolution: 64 });
    assert.deepEqual(sized.map(e => e.size), [128, 1024, 512]);
});

test("priority: range over distance × shadowPriority; 0 outside the view; a light the camera stands in has its range at least", () => {
    const camera = new E.PerspectiveCamera({ position: [0, 0, 0], target: [0, 0, -1], fov: 60, near: 0.1, far: 100 });
    camera.UpdateProjection(1); camera.UpdateView();
    const clip = new Float64Array(16);
    Mat4.multiply(clip, camera.projectionMatrix, camera.viewMatrix);
    const planes = [];
    for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
        const a = clip[3] + sign * clip[axis], b = clip[7] + sign * clip[4 + axis], c = clip[11] + sign * clip[8 + axis], d = clip[15] + sign * clip[12 + axis];
        const l = Math.hypot(a, b, c); planes.push(a / l, b / l, c / l, d / l);
    }
    const near1 = LocalShadowPriority({ position: [0, 0, -5], range: 5 }, camera.position, planes);
    const far1 = LocalShadowPriority({ position: [0, 0, -20], range: 5 }, camera.position, planes);
    const behind = LocalShadowPriority({ position: [0, 0, 20], range: 5 }, camera.position, planes);
    const reaching = LocalShadowPriority({ position: [0, 0, 4], range: 5 }, camera.position, planes);
    const boosted = LocalShadowPriority({ position: [0, 0, -20], range: 5, shadowPriority: 4 }, camera.position, planes);
    assert.ok(near1 > far1 && far1 > 0);
    assert.equal(behind, 0);
    assert.ok(reaching > 0, "its range reaches into the view");
    near(boosted, far1 * 4);
    near(LocalShadowPriority({ position: [0, 0, 0], range: 5 }, camera.position, planes), 4, 1e-9, "inside: range / (range / 4)");
});

test("cube faces and spot views: the matrices the shadow tiles are drawn with match the GLSL face projection", () => {
    // R × U = −F for every face (a right-handed GL camera looking down −Z).
    for (const face of CUBE_FACES) {
        const { forward: f, up: u, right: r } = face;
        const cross = [r[1] * u[2] - r[2] * u[1], r[2] * u[0] - r[0] * u[2], r[0] * u[1] - r[1] * u[0]];
        assert.deepEqual(cross.map(v => v + 0), f.map(v => -v + 0));
    }
    // The GLSL face pick and (u, v, z) of gfLocalShadowProject, in JS.
    const glsl = l => {
        const a = l.map(Math.abs);
        const face = a[0] >= a[1] && a[0] >= a[2] ? (l[0] > 0 ? 0 : 1) : a[1] >= a[2] ? (l[1] > 0 ? 2 : 3) : (l[2] > 0 ? 4 : 5);
        const s = face % 2 === 0 ? 1 : -1;
        const q = face < 2 ? [s * l[2], l[1], s * l[0]] : face < 4 ? [s * l[0], l[2], s * l[1]] : [-s * l[0], l[1], s * l[2]];
        return { face, q };
    };
    const view = new Float64Array(16), projection = new Float64Array(16), clip = new Float64Array(16);
    const origin = [1, 2, 3], t = 1.2, near0 = 0.1, far0 = 9;
    const apply = (m, p) => [0, 1, 2, 3].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
    for (const l of [[2, 0.3, -0.4], [-1.5, 0.2, 0.9], [0.1, 3, -0.2], [0.4, -2, 0.3], [-0.2, 0.1, 2.5], [0.6, -0.5, -1.9]]) {
        const { face, q } = glsl(l);
        const { forward, up } = CUBE_FACES[face];
        ShadowViewMatrix(view, origin, forward, up);
        ShadowProjection(projection, t, near0, far0);
        Mat4.multiply(clip, projection, view);
        const c = apply(clip, origin.map((v, i) => v + l[i]));
        near(c[3], q[2], 1e-9, "w = distance along the face axis");
        near(c[0] / c[3], q[0] / (q[2] * t), 1e-9, `face ${face} x`);
        near(c[1] / c[3], q[1] / (q[2] * t), 1e-9, `face ${face} y`);
        // NDC depth -> the linear distance gfLocalShadowLinear recovers.
        const d = c[2] / c[3] * 0.5 + 0.5;
        near(2 * near0 * far0 / (far0 + near0 - (d * 2 - 1) * (far0 - near0)), q[2], 1e-9, "linearized depth");
    }
    // A spot looks along its direction: its axis maps to the tile centre.
    const forward = [0.2, -1, 0.1].map((v, _, a) => v / Math.hypot(...a));
    const up = SpotUp(forward);
    near(up[0] * forward[0] + up[1] * forward[1] + up[2] * forward[2], 0, 1e-12, "up ⟂ forward");
    ShadowViewMatrix(view, origin, forward, up);
    ShadowProjection(projection, 1, 0.1, 10);
    Mat4.multiply(clip, projection, view);
    const c = apply(clip, origin.map((v, i) => v + forward[i] * 4));
    near(c[0] / c[3], 0, 1e-9); near(c[1] / c[3], 0, 1e-9); near(c[3], 4, 1e-9);
    assert.equal(CubeGuard("pcf"), 2);
    assert.equal(CubeGuard("pcss"), 6);
});

const lit = E.BuiltinShaders.standard.fragment;

test("GLSL: GF_LOCAL_SHADOWS and GF_CONTACT_SHADOWS edit every lit form (legacy, PBR, IBL, wet, splat, with G4/G5 and GTAO); overrides get null", () => {
    const forms = {
        legacy: lit,
        pbr: PbrFragment(lit),
        ibl: IblFragment(PbrFragment(lit)),
        wet: WetFragment(IblFragment(PbrFragment(lit))),
        splat: SplatFragment(lit),
        shadowGtao: GtaoLitFragment(ShadowFragment(PbrFragment(lit))),
    };
    for (const [name, source] of Object.entries(forms)) {
        assert.ok(source, name);
        const local = LocalShadowFragment(source);
        assert.ok(local, name);
        const pbr = source.includes("gfLightingPbr(vec3");
        assert.equal(local.split("gfLocalShadow(uLocalShadowPoint[i], worldPosition, gfLocalShadowN)").length - 1, pbr ? 2 : 1, name);
        assert.equal(local.split("gfLocalShadow(uLocalShadowSpot[i], worldPosition, gfLocalShadowN)").length - 1, pbr ? 2 : 1, name);
        assert.equal(LocalShadowFragment(local), null, `${name}: once`);
        const contact = ContactShadowLitFragment(source);
        assert.ok(contact.includes("uDirectionalIntensity * readShadow(shadowCoord) * gfContactShadow(0),"), name);
        if (pbr) assert.ok(contact.includes("vec3 light = uDirectionalColor * uDirectionalIntensity * readShadow(shadowCoord) * gfContactShadow(0);"), name);
        assert.equal(ContactShadowLitFragment(contact), null, `${name}: once`);
        // Both: the contact chunk (defining gfContactShadow) before the local chunk (declaring it).
        const both = LocalShadowFragment(contact);
        assert.ok(both.indexOf("float gfContactShadow(int channel) {") < both.indexOf("float gfLocalShadow(int record"), name);
    }
    assert.equal(LocalShadowFragment("#version 300 es\nvoid main() {\n}"), null);
    assert.equal(ContactShadowLitFragment("#version 300 es\nvoid main() {\n}"), null);
    // Uniform names: uLocalShadow* / uContact* / uVol* (gf_lights owns uAmbient* / uShadow* / uPointLight* / uSpotLight*).
    for (const source of [LOCAL_SHADOW_CHUNK, CONTACT_LIT_CHUNK, ContactShadowFragment(12), VOLUMETRIC_LOCAL_SHADOW_CHUNK]) {
        for (const [, name] of source.matchAll(/uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?\w+\s+(\w+)/g)) {
            assert.ok(/^(uLocalShadow|uContact|uVol)/.test(name) || ["uDepth", "uProjection", "uInverseProjection"].includes(name), name);
            assert.ok(!/^u(Ambient|Hemisphere|Directional|PointLight|SpotLight|Shadow)/.test(name), name);
        }
    }
    // The volumetric march: local shadows only on request; without them, the master source.
    assert.equal(VolumetricMarchFragment({ steps: 24, lights: true, localShadows: false }).includes("gfVolLocalShadow"), false);
    assert.ok(VolumetricMarchFragment({ steps: 24, lights: true, localShadows: true }).includes("gfVolLocalShadow(uVolSpotShadow[i], p)"));
    assert.equal(VolumetricMarchFragment({ steps: 24, lights: false, localShadows: true }).includes("gfVolLocalShadow"), false);
    // TAA rotates the contact march's noise.
    assert.ok(TaaNoiseFragment(ContactShadowFragment(12), "contact").includes("jitter = fract(jitter + uTaaNoise);"));
});

function ShadowScene(options = {}) {
    const fixture = ReflectionScene(E, { options });
    const point = fixture.scene.lights.find(light => light.type === "point");
    point.castShadow = true;
    return { ...fixture, point };
}

test("on: a point light with castShadow: the atlas, six tiles drawn once (cached), GF_LOCAL_SHADOWS programs, stats, profiler pass and ledger", () => {
    const { gl, render, renderer, scene, point } = ShadowScene();
    renderer.EnableProfiling({ passes: true });
    const first = render(1);
    const stats1 = { ...renderer.stats.localShadows };
    const second = render(1);
    const stats2 = { ...renderer.stats.localShadows };
    assert.equal(stats1.lights, 1);
    assert.equal(stats1.views, 6);
    assert.equal(stats1.rendered, 6, "first frame: every face");
    assert.ok(stats1.casters > 0);
    assert.equal(stats2.rendered, 0, "nothing moved: cached");
    assert.equal(stats2.cached, 6);
    assert.equal(stats1.atlasSize, 2048);
    assert.ok(first.some(line => /texImage2D\(TEXTURE_2D,0,DEPTH_COMPONENT24,2048,2048/.test(line)), "the atlas");
    assert.ok(first.some(line => line.includes("#define GF_LOCAL_SHADOWS")), "the variant");
    assert.ok(second.some(line => line.includes("uLocalShadowData")), "records bound");
    assert.equal(second.some(line => /texImage2D\(TEXTURE_2D,0,DEPTH_COMPONENT24/.test(line)), false, "no reallocation");
    assert.deepEqual(renderer.localShadowLayout.map(entry => [entry.type, entry.size, entry.tiles.length]), [["point", 512, 6]]);
    assert.ok(renderer.renderTargets.has("localShadowAtlas"));
    assert.ok(RENDER_PASSES.indexOf("localShadows") === RENDER_PASSES.indexOf("shadow") + 1 && GPU_SCOPES.includes("localShadows") && GPU_SCOPES.includes("contact"));
    assert.ok(RENDER_PASSES.indexOf("contact") > RENDER_PASSES.indexOf("decals") && RENDER_PASSES.indexOf("contact") < RENDER_PASSES.indexOf("color"));
    // The light moves: its six faces again. Then a caster moves: only the faces that see it.
    point.position = [2, 3.2, 1];
    render(1);
    assert.equal(renderer.stats.localShadows.rendered, 6);
    const box = scene.objects.find(mesh => mesh.transform.position[0] === 1.5);
    box.transform.position = [1.6, 0.6, -2];
    render(1);
    const moved = renderer.stats.localShadows.rendered;
    assert.ok(moved >= 1 && moved < 6, `${moved}`);
    render(1);
    assert.equal(renderer.stats.localShadows.rendered, 0);
    // "always": every frame.
    point.shadowUpdate = "always";
    render(1);
    assert.equal(renderer.stats.localShadows.rendered, 6);
    // Turned off: no record, no variant.
    renderer.localShadows = false;
    const off = render(1);
    assert.equal(off.some(line => line.includes("uLocalShadowData")), false);
    renderer.Dispose();
    void gl;
});

test("budget: maxLights records by priority; per-object light slots get their records (-1 for lights past the budget)", () => {
    const { render, renderer, scene } = ShadowScene({ localShadows: { maxLights: 2 } });
    for (let i = 0; i < 6; i++) scene.Add(new E.SpotLight({ position: [-6 + i * 2.4, 4, -2], direction: [0, -1, 0], range: 6, castShadow: true }));
    render(1);
    assert.equal(renderer.stats.localShadows.lights, 2);
    assert.equal(renderer.stats.localShadows.candidates, 7);
    assert.ok(renderer.stats.lights, "more than 2 spots: per-object selection");
    const sizes = renderer.localShadowLayout.map(entry => entry.priority);
    assert.ok(sizes[0] >= sizes[1]);
    renderer.Dispose();
});

test("contact shadows: depth pre-pass and mask, GF_CONTACT_SHADOWS on opaque lit meshes of the main pass, local lights' channels, stats", () => {
    const { gl, render, renderer, point } = ShadowScene({ contactShadows: true });
    point.contactShadows = true;
    const log = render(1);
    const stats = renderer.stats.contactShadows;
    assert.equal(stats.drawn, 1);
    assert.ok(stats.casters > 0);
    assert.equal(stats.lights, 1);
    assert.ok(log.some(line => /texImage2D\(TEXTURE_2D,0,DEPTH_COMPONENT32F,640,360/.test(line)), "full-resolution depth");
    assert.ok(log.some(line => line.includes("#define GF_CONTACT_SHADOWS")));
    assert.ok(log.some(line => line.includes("uContactShadowMap")));
    assert.deepEqual(renderer.localShadowLayout.map(entry => entry.channel), [1]);
    assert.ok(renderer.renderTargets.has("contactShadows"));
    // A contact-only light (no castShadow): a record without a map, no atlas needed.
    const only = ShadowScene({ contactShadows: true });
    only.point.castShadow = false;
    only.point.contactShadows = true;
    const onlyLog = only.render(1);
    assert.deepEqual(only.renderer.localShadowLayout.map(entry => [entry.type, entry.size, entry.channel]), [["contact", 0, 1]]);
    assert.equal(onlyLog.some(line => /DEPTH_COMPONENT24,2048/.test(line)), false);
    only.renderer.Dispose();
    renderer.Dispose();
    void gl;
});
