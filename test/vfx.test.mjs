// Visual effects: gameforge.vfx/1 contract, ParticleEmitter additions (backward compatible),
// VisualEffect playback (play / pause / stop / restart / seek), quality scaling, scene systems and
// the particle renderer's materials (texture, atlas frame, sheet, .gfshader).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    ParticleEmitter, VisualEffect, VisualEffectSpec, VFX_SCHEMA, SceneComponents, SceneSystems, SceneDocument, TextureAtlas, DeriveSeed,
} from "../src/core/index.js";
import { ParticleRenderer3D, ParticleShader, PARTICLE_SHADER, PARTICLE_VERTEX, Scene3D, ShaderAsset } from "../src/3d/index.js";

const SPARKS = Object.freeze({
    schema: VFX_SCHEMA,
    name: "forge-sparks",
    duration: 1.5,
    loop: true,
    seed: 7,
    quality: { scale: [0.25, 0.5, 0.75, 1] },
    emitters: [
        { id: "sparks", name: "Sparks", rate: 40, maxParticles: 120, lifetime: [0.3, 0.7], speed: [1.5, 3], shape: "cone", shapeSize: [0.1, 0, 0], spread: 35, gravity: [0, -6, 0], blend: "additive", sprite: "circle", rotation: [0, 360], spin: [-90, 90], sizeScale: [0.8, 1.2], colorOverLife: [[0, [1, 0.9, 0.5, 1]], [1, [1, 0.3, 0.05, 0]]], sizeOverLife: [[0, 0.08], [1, 0.02]] },
        { id: "puff", rate: 0, burst: 6, bursts: [[0.5, 4], [1, 4]], startDelay: 0.25, maxParticles: 40, lifetime: [0.8, 1.2], speed: [0.2, 0.5], shape: "sphere", shapeSize: [0.2, 0.2, 0.2], blend: "alpha", minQuality: 2, offset: [0, 0.5, 0] },
    ],
});

const snapshot = emitterLike => {
    const out = [];
    const each = emitter => emitter.ForEach((x, y, z, color, size, angle, frame) => out.push([x, y, z, ...color, size, angle, frame].map(value => value.toFixed(4)).join(",")));
    if (emitterLike.emitters) emitterLike.emitters.forEach(each); else each(emitterLike);
    return out.join(";");
};
const hash = text => createHash("sha256").update(text).digest("hex").slice(0, 16);

test("existing ParticleEmitter settings simulate exactly as before the vfx additions", () => {
    // Hashes recorded with GameForgeJS d771c79's ParticleEmitter (same settings, target and steps).
    const cases = [
        [{ rate: 16, maxParticles: 60, lifetime: [1, 1.8], speed: [0.35, 0.8], direction: [0, 1, 0.5], spread: 55, gravity: [0, 0.12, 0], shape: "box", shapeSize: [1.52, 0.1, 0.3], seed: 11 }, "34e6cb23cca7bd56", 13],
        [{ rate: 9, burst: 5, loop: true, duration: 0.7, lifetime: [2.6, 4.2], shape: "sphere", shapeSize: [0.12, 0.05, 0.12], seed: 3, space: "local" }, "01cffeed054ed809", 17],
        [{ rate: 22, lifetime: [0.18, 0.45], speed: [1.4, 2.8], spread: 75, gravity: [0, -7, 0], shape: "point", seed: 2, loop: false, duration: 1 }, "5de6fe7980291ab5", 7],
    ];
    for (const [settings, expected, count] of cases) {
        const emitter = new ParticleEmitter(settings, { target: [1, 2, 3] });
        emitter.Play();
        for (let i = 0; i < 50; i++) emitter.OnUpdate(1 / 60);
        const out = [];
        emitter.ForEach((x, y, z, color, size) => out.push([x, y, z, ...color, size].map(value => value.toFixed(4)).join(",")));
        assert.equal(out.length, count);
        assert.equal(hash(out.join(";")), expected);
    }
});

test("the ParticleEmitter schema gains the vfx fields with defaults and D5 type names", () => {
    const fields = new Map(SceneComponents.Fields("ParticleEmitter").map(field => [field.key, field]));
    for (const key of ["startDelay", "bursts", "rotation", "spin", "sizeScale", "texture", "frame", "sheet", "frameMode", "shader", "minQuality"]) assert.ok(fields.has(key), key);
    assert.ok(fields.get("shape").options.includes("cone"));
    assert.equal(fields.get("shader").resource, "shader");
    assert.equal(fields.get("frame").resource, "atlasFrame");
    const names = new Set(["number", "range", "boolean", "string", "select", "color", "vec2", "vec3", "audio", "image", "gradient", "curve", "json"]);
    for (const field of [...SceneComponents.Fields("ParticleEmitter"), ...SceneComponents.Fields("VisualEffect"), ...VisualEffectSpec.Fields(), ...VisualEffectSpec.EmitterFields()]) {
        assert.ok(names.has(field.type), `${field.key ?? field.path}: ${field.type}`);
    }
    assert.equal(SceneComponents.Fields("VisualEffect").find(field => field.key === "effect").resource, "vfx");
});

test("emitter features: delay, timed bursts, cone, rotation, spin, size scale, sheet frames", () => {
    const emitter = new ParticleEmitter({ rate: 0, burst: 3, bursts: [[0.5, 2]], startDelay: 0.2, duration: 1, loop: true, lifetime: [5, 5], seed: 4 });
    emitter.Play();
    assert.equal(emitter.count, 0, "nothing before the delay");
    emitter.OnUpdate(0.1);
    assert.equal(emitter.count, 0);
    emitter.OnUpdate(0.15);
    assert.equal(emitter.count, 3, "the burst fires when the delay ends");
    emitter.OnUpdate(0.5);
    assert.equal(emitter.count, 5, "the timed burst");
    emitter.OnUpdate(0.5);
    assert.equal(emitter.count, 8, "the next cycle's burst");

    const cone = new ParticleEmitter({ rate: 0, burst: 200, maxParticles: 200, shape: "cone", shapeSize: [1, 0, 0], direction: [0, 1, 0], speed: [0, 0], lifetime: [9, 9], seed: 5 });
    cone.Play();
    let maxRadius = 0, maxHeight = 0;
    cone.ForEach((x, y, z) => { maxRadius = Math.max(maxRadius, Math.hypot(x, z)); maxHeight = Math.max(maxHeight, Math.abs(y)); });
    assert.ok(maxRadius > 0.8 && maxRadius <= 1.0001, `cone base radius ${maxRadius}`);
    assert.ok(maxHeight < 1e-6, "the cone base is across the direction");

    const spun = new ParticleEmitter({ rate: 0, burst: 20, maxParticles: 20, rotation: [10, 10], spin: [90, 90], sizeScale: [2, 2], sizeOverLife: [[0, 1], [1, 1]], lifetime: [9, 9], sheet: [2, 2], frameMode: "random", seed: 6 });
    spun.Play();
    spun.OnUpdate(1);
    const angles = [], sizes = [], frames = new Set();
    spun.ForEach((_x, _y, _z, _color, size, angle, frame) => { angles.push(angle); sizes.push(size); frames.add(frame); });
    assert.ok(angles.every(angle => Math.abs(angle - (100 * Math.PI) / 180) < 1e-4), "start rotation plus a second of spin");
    assert.ok(sizes.every(size => Math.abs(size - 2) < 1e-6));
    assert.ok(frames.size > 1 && [...frames].every(frame => frame >= 0 && frame < 4), `random frames ${[...frames]}`);

    const flip = new ParticleEmitter({ rate: 0, burst: 1, lifetime: [1, 1], sheet: [4, 1], frameMode: "life", seed: 1 });
    flip.Play();
    const seen = [];
    for (let i = 0; i < 4; i++) { flip.ForEach((...args) => seen.push(args[6])); flip.OnUpdate(0.25); }
    assert.deepEqual(seen, [0, 1, 2, 3]);
});

test("Restart and Seek replay the same particles for the same seed", () => {
    const emitter = new ParticleEmitter({ rate: 30, lifetime: [0.5, 1], spread: 40, seed: 9 });
    emitter.Seek(1.25);
    const first = snapshot(emitter);
    emitter.OnUpdate(0.3);
    emitter.Seek(1.25);
    assert.equal(snapshot(emitter), first);
    const other = new ParticleEmitter({ rate: 30, lifetime: [0.5, 1], spread: 40, seed: 9 });
    other.Play();
    for (let i = 0; i < 75; i++) other.OnUpdate(1 / 60);
    assert.equal(snapshot(other), first, "Seek equals playing in 1/60 s steps");
    emitter.paused = true;
    emitter.OnUpdate(0.5);
    assert.equal(snapshot(emitter), first, "paused: frozen");
});

test("VisualEffectSpec validates documents, keeps unknown keys as warnings and lists fields", () => {
    const report = VisualEffectSpec.Validate(SPARKS);
    assert.deepEqual(report.errors, []);
    assert.equal(report.valid, true);
    const future = VisualEffectSpec.Validate({ ...SPARKS, futureKey: 1, emitters: [{ ...SPARKS.emitters[0], glow: 2 }] });
    assert.equal(future.valid, true);
    assert.deepEqual(future.warnings.map(item => item.path), ["futureKey", "emitters[0].glow"]);
    const bad = VisualEffectSpec.Validate({ schema: "gameforge.vfx/2", emitters: [{ id: "a", rate: -1, shape: "torus", colorOverLife: [[1, [1, 1, 1, 1]], [0, [1, 1, 1, 1]]] }, { id: "a", bursts: [[0, "x"]] }], quality: { scale: [1, 1] } });
    assert.equal(bad.valid, false);
    assert.deepEqual(bad.errors.map(item => item.path).sort(), ["emitters[0].colorOverLife", "emitters[0].rate", "emitters[0].shape", "emitters[1].bursts", "emitters[1].id", "quality.scale", "schema"].sort());
    assert.equal(VisualEffectSpec.Validate([]).valid, false);
    const fields = VisualEffectSpec.EmitterFields();
    assert.ok(!fields.some(field => field.key === "playOnStart"));
    assert.deepEqual([...new Set(fields.map(field => field.group))], VisualEffectSpec.GROUPS);
    assert.equal(VisualEffectSpec.Validate(VisualEffectSpec.Default("x")).valid, true);
    assert.equal(VisualEffectSpec.Duration({ emitters: [{ startDelay: 1, duration: 3 }] }), 4);
    assert.notEqual(DeriveSeed(7, 0), DeriveSeed(7, 1));
});

test("VisualEffect plays, pauses, stops, restarts and seeks deterministically", () => {
    const effect = new VisualEffect({}, { document: structuredClone(SPARKS), target: [0, 1, 0] });
    assert.deepEqual(effect.ids, ["sparks", "puff"]);
    effect.OnStart();
    assert.ok(effect.playing);
    for (let i = 0; i < 60; i++) effect.OnUpdate(1 / 60);
    assert.ok(effect.Emitter("sparks").count > 10);
    assert.ok(effect.Emitter("puff").count >= 6, "burst after the start delay");
    // The puff starts 0.5 above the origin (its offset).
    let lowest = Infinity;
    effect.Emitter("puff").ForEach((_x, y) => { lowest = Math.min(lowest, y); });
    assert.ok(lowest > 1.1, `puff offset: ${lowest}`);

    effect.Seek(0.8);
    const at = snapshot(effect);
    effect.Pause();
    effect.OnUpdate(0.4);
    assert.equal(snapshot(effect), at, "paused");
    effect.Resume();
    effect.OnUpdate(0.4);
    assert.notEqual(snapshot(effect), at);
    const again = new VisualEffect({}, { document: structuredClone(SPARKS), target: [0, 1, 0] });
    again.Seek(0.8);
    assert.equal(snapshot(again), at, "same seed, same time, same particles");
    const reseeded = new VisualEffect({ seed: 99 }, { document: structuredClone(SPARKS), target: [0, 1, 0] });
    reseeded.Seek(0.8);
    assert.notEqual(snapshot(reseeded), at, "the component's seed overrides the effect's");

    effect.Stop();
    assert.equal(effect.count, 0);
    assert.equal(effect.playing, false);
    effect.Restart();
    assert.ok(effect.playing);
    assert.equal(effect.time, 0);

    const once = new VisualEffect({ loop: "off" }, { document: { ...structuredClone(SPARKS), emitters: [SPARKS.emitters[0]] } });
    once.Play();
    for (let i = 0; i < 180; i++) once.OnUpdate(1 / 60);
    assert.equal(once.playing, false, "a non-looping effect ends after its duration and its last particle");
});

test("VisualEffect quality scaling: rate multipliers and minQuality", () => {
    const counts = [];
    for (const level of [0, 1, 3]) {
        const effect = new VisualEffect({}, { document: structuredClone(SPARKS) });
        effect.SetQuality(level);
        effect.Seek(1);
        counts.push([effect.Emitter("sparks").count, effect.Emitter("puff").count]);
    }
    assert.ok(counts[0][0] < counts[1][0] && counts[1][0] < counts[2][0], JSON.stringify(counts));
    assert.equal(counts[0][1], 0, "puff needs quality 2");
    assert.equal(counts[1][1], 0);
    assert.ok(counts[2][1] > 0);
    const live = new VisualEffect({}, { document: structuredClone(SPARKS) });
    live.SetQuality(0);
    live.Play();
    live.SetQuality(3);
    assert.equal(live.Emitter("puff").suppressed, false);
    assert.ok(live.Emitter("puff").playing, "an emitter brought back by quality plays");
});

test("Load keeps the time and rebuilds emitters; invalid documents build nothing", () => {
    const effect = new VisualEffect({}, { document: structuredClone(SPARKS) });
    effect.OnStart();
    effect.Seek(0.6);
    const edited = structuredClone(SPARKS);
    edited.emitters[0].rate = 80;
    effect.Load(edited);
    assert.equal(effect.time, 0.6);
    assert.ok(effect.Emitter("sparks").count > 30);
    effect.Load({ ...edited, emitters: [{ ...edited.emitters[0], enabled: false }] });
    assert.deepEqual(effect.ids, []);
    effect.Load({ schema: VFX_SCHEMA, emitters: "nope" });
    assert.equal(effect.document, null);
    assert.ok(effect.problems.length);
});

test("SceneSystems starts a VisualEffect from a scene node, its document from assets.jsons", () => {
    const scene = new SceneDocument({
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "s", name: "s",
        nodes: [{ id: "fx", name: "Forge sparks", type: "Node3D", transform: { position: [2, 0, -1] }, components: { VisualEffect: { effect: "forge-sparks", seed: 3 } } }],
    });
    const added = [];
    const systems = SceneSystems.Attach({ AddEntity: entity => added.push(entity) }, scene, { assets: { jsons: { "forge-sparks": structuredClone(SPARKS) } } });
    assert.equal(systems.effects.length, 1);
    const effect = systems.Find("fx").effect;
    assert.ok(effect instanceof VisualEffect);
    assert.deepEqual(added, [effect]);
    effect.OnStart();
    effect.Seek(0.5);
    let near = true;
    effect.Emitter("sparks").ForEach(x => { near &&= Math.abs(x - 2) < 3; });
    assert.ok(near && effect.Emitter("sparks").count > 0);
    assert.ok(systems.All().includes(effect));
});

test("ParticleRenderer3D draws textures, atlas frames, sheets and .gfshader fragments", () => {
    const image = { width: 64, height: 32, naturalWidth: 64, naturalHeight: 32 };
    const atlas = new TextureAtlas(image, { glow: { x: 16, y: 0, width: 16, height: 16 } }, { name: "fx" });
    const ember = {
        format: "gameforge.shader", version: 1, name: "Ember", domain: "unlit",
        properties: [{ name: "uHeat", type: "float", default: 2 }, { name: "uMap", type: "texture", default: "white" }],
        render: { transparent: true },
        glsl: { fragment: "#version 300 es\nprecision highp float;\n#include <gf_fragment>\nin vec4 vInstanceColor;\nuniform float uHeat;\nuniform sampler2D uMap;\nvoid main() { outColor = vInstanceColor * texture(uMap, vUv) * uHeat; }" },
    };
    const assets = { images: { spark: image }, atlases: { fx: atlas }, shaders: { ember } };
    const scene = new Scene3D();
    const emitter = new ParticleEmitter({ rate: 0, burst: 4, lifetime: [5, 5], rotation: [45, 45], sheet: [2, 1], frameMode: "random", seed: 2 }, { assets });
    const renderer = new ParticleRenderer3D(scene, emitter);
    emitter.renderer = renderer;
    emitter.OnStart();
    emitter.OnUpdate(0.1);
    assert.equal(renderer.material.GetProperty("gfParticleTextured"), 0, "no texture: the built-in sprite");
    const normals = renderer.geometry.normals;
    assert.ok(Math.abs(normals[1] - Math.PI / 4) < 1e-6, "rotation goes to the vertex stage");
    assert.ok([0, 1].includes(normals[2]));

    emitter.Configure({ ...emitter.settings, texture: "spark" });
    emitter.OnUpdate(0);
    assert.equal(renderer.material.GetProperty("gfParticleTextured"), 1);
    assert.equal(renderer.material.GetProperty("gfParticleTexture"), image);
    assert.deepEqual(renderer.material.GetProperty("gfParticleFrame"), [0, 0, 1, 1]);
    assert.deepEqual(renderer.material.GetProperty("gfParticleSheet"), [2, 1]);

    emitter.Configure({ ...emitter.settings, frame: "fx:glow" });
    emitter.OnUpdate(0);
    assert.deepEqual(renderer.material.GetProperty("gfParticleFrame"), [0.25, 0.5, 0.25, 0.5], "the region in uv (bottom-left origin)");

    emitter.Configure({ ...emitter.settings, shader: "ember" });
    emitter.OnUpdate(0);
    assert.equal(renderer.material.asset.name, "Ember (particles)");
    assert.equal(renderer.material.asset.vertex, PARTICLE_VERTEX);
    assert.equal(renderer.material.GetProperty("uHeat"), 2);
    assert.equal(renderer.material.GetProperty("uMap"), image, "the shader's texture property takes the frame's image");
    assert.equal(renderer.mesh.material, renderer.material);

    emitter.Configure({ ...emitter.settings, shader: "missing", frame: "", texture: "" });
    const warn = console.warn;
    const warnings = [];
    console.warn = message => warnings.push(message);
    try { emitter.OnUpdate(0); } finally { console.warn = warn; }
    assert.equal(renderer.material, renderer.defaultMaterial);
    assert.match(renderer.materialProblem, /shader "missing" is not loaded/);
    assert.equal(warnings.length, 1);

    assert.throws(() => ParticleShader({ format: "nope" }));
    assert.ok(ShaderAsset.Parse(PARTICLE_SHADER).properties.some(property => property.name === "gfParticleTexture"));
});

test("an ability-style ground pulse is expressible: ground quads, shader properties and a life-driven phase", () => {
    // The shape of a one-shot impact pulse (a ring shader whose uPhase follows the pulse's life).
    const pulse = {
        format: "gameforge.shader", version: 1, name: "Pulse", domain: "unlit",
        properties: [{ name: "uPhase", type: "float", default: 0 }, { name: "uTint", type: "color", default: [1, 1, 1, 1] }, { name: "uStrength", type: "float", default: 1 }],
        render: { transparent: true, depthWrite: false, blend: "additive" },
        glsl: { fragment: "#version 300 es\nprecision highp float;\n#include <gf_fragment>\nuniform float uPhase;\nuniform vec4 uTint;\nuniform float uStrength;\nvoid main() { float r = abs(length(vUv - 0.5) - mix(0.03, 0.39, uPhase)); outColor = vec4(uTint.rgb, (1.0 - smoothstep(0.0, 0.03, r)) * uStrength * (1.0 - uPhase)); }" },
    };
    const document = {
        schema: VFX_SCHEMA, name: "impact", duration: 0.5, loop: false, seed: 1,
        emitters: [
            { id: "pulse", rate: 0, burst: 1, maxParticles: 1, lifetime: [0.46, 0.46], speed: [0, 0], gravity: [0, 0, 0], align: "ground", shader: "pulse", lifeProperty: "uPhase", shaderProperties: { uTint: "#e99235", uStrength: 0.48 }, sizeOverLife: [[0, 1.55], [1, 1.55]], blend: "additive", offset: [0, 0.055, 0] },
            { id: "sparks", rate: 0, burst: 12, maxParticles: 12, lifetime: [0.33, 0.33], speed: [1.2, 1.6], spread: 80, gravity: [0, -4, 0], colorOverLife: [[0, [1, 0.79, 0.45, 1]], [1, [0.91, 0.57, 0.21, 0]]], sizeOverLife: [[0, 0.06], [1, 0.02]] },
        ],
    };
    assert.deepEqual(VisualEffectSpec.Validate(document).errors, []);
    const scene = new Scene3D();
    const effect = new VisualEffect({}, { document, target: [2, 0, 3], assets: { shaders: { pulse } }, renderer: emitter => new ParticleRenderer3D(scene, emitter) });
    effect.OnStart();
    effect.Seek(0.23);
    const renderer = effect.Emitter("pulse").renderer;
    assert.equal(renderer.material.GetProperty("gfParticleAlign"), 1);
    assert.ok(Math.abs(renderer.material.GetProperty("uPhase") - 0.5) < 0.05, `phase ${renderer.material.GetProperty("uPhase")}`);
    assert.equal(renderer.material.GetProperty("uStrength"), 0.48);
    assert.ok(Math.abs(renderer.material.GetProperty("uTint")[0] - 0xe9 / 255) < 1e-3);
    assert.equal(effect.Emitter("sparks").count, 12);
    effect.OnUpdate(0.5);
    effect.OnUpdate(0.1);
    assert.equal(effect.count, 0);
    assert.equal(effect.playing, false, "a one-shot effect ends");
    assert.match(PARTICLE_VERTEX, /gfParticleAlign/);
});

test("a VisualEffect built from a scene plays or seeks before OnStart (its document loads from the assets)", () => {
    const effect = new VisualEffect({ effect: "fx" }, { assets: { jsons: { fx: structuredClone(SPARKS) } }, target: [0, 0, 0] });
    assert.equal(effect.document, null);
    effect.Seek(0.5);
    assert.deepEqual(effect.ids, ["sparks", "puff"]);
    assert.ok(effect.count > 0);
});
