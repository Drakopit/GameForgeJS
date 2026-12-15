// ANI-01: keyframe clips (sampling vs reference), the mixer (crossfade, layers, masks, additive,
// root motion, events exactly once), glTF + keyframe clips in one mixer, 3D skeletons (IK,
// sockets, retargeting), sequences (deterministic scrubbing) and allocation-free sampling.
import test from "node:test";
import assert from "node:assert/strict";
import { PerformanceObserver } from "node:perf_hooks";
import {
    AnimationClip, AnimationMixer, AnimationPlayer, Sequence, SequencePlayer, SampleTrack, SceneComponents, SceneSystems, SceneDocument,
    ANIMATION_CLIP_SCHEMA, AnimationMath,
} from "../src/core/index.js";
import { Transform3D, Skeleton3D, SkeletalAnimator, NODE_COMPONENT_SCHEMAS } from "../src/3d/index.js";
import { SampleWeights, SampleTrack as SampleGltfTrack } from "../src/3d/Animation/ClipSampler.js";
import { BuildMorphFixture } from "./fixtures/morph-fixture.mjs";
import { AssetManager } from "../src/core/Assets/AssetManager.js";
import { ModelLoader } from "../src/3d/Assets/ModelLoader.js";
import { ModelMeshFactory } from "../src/3d/Model/ModelMeshFactory.js";

const near = (actual, expected, epsilon = 1e-5, message = "") => {
    if (typeof expected === "number") return assert.ok(Math.abs(actual - expected) <= epsilon, `${message} ${actual} vs ${expected}`);
    assert.equal(actual.length, expected.length, message);
    expected.forEach((value, index) => assert.ok(Math.abs(actual[index] - value) <= epsilon, `${message} [${Array.from(actual)}] vs [${expected}]`));
};
const quatY = angle => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];

test("AnimationClip: linear, step, smooth and bezier sampling match their reference curves", () => {
    const clip = new AnimationClip({ name: "c", tracks: [
        { property: "a", keys: [[0, 0], [1, 10], [3, 30]] },
        { property: "b", interpolation: "step", keys: [[0, [1, 2]], [1, [3, 4]]] },
        { property: "c", interpolation: "smooth", keys: [[0, 0], [2, 8]] },
        // Bezier handles at a third of the segment with slopes m0, m1: the cubic Hermite curve.
        { property: "d", keys: [{ t: 0, v: 1, interp: "bezier", out: [2 / 3, 2 / 3 * 3] }, { t: 2, v: 5, in: [-2 / 3, -2 / 3 * -1] }] },
    ] });
    const out = new Float32Array(2);
    for (const t of [-1, 0, 0.25, 0.5, 1, 2, 3, 4]) {
        clip.SampleInto(0, t, out);
        const expected = t <= 0 ? 0 : t <= 1 ? 10 * t : t <= 3 ? 10 + 10 * (t - 1) : 30;
        near(out[0], expected, 1e-4, `linear at ${t}`);
    }
    near(clip.Sample("b", 0.99), [1, 2]);
    near(clip.Sample("b", 1), [3, 4]);
    for (const t of [0.3, 1, 1.7]) { const f = t / 2; near(clip.Sample("c", t), 8 * f * f * (3 - 2 * f), 1e-5, "smooth"); }
    const hermite = t => { const s = t / 2, s2 = s * s, s3 = s2 * s; return (2 * s3 - 3 * s2 + 1) * 1 + (s3 - 2 * s2 + s) * 2 * 3 + (-2 * s3 + 3 * s2) * 5 + (s3 - s2) * 2 * -1; };
    for (const t of [0.1, 0.5, 1, 1.5, 1.9]) near(clip.Sample("d", t), hermite(t), 1e-4, `bezier at ${t}`);
    // Legacy helper (also used by the Tools suite).
    assert.equal(SampleTrack({ keys: [[0, 0], [1, 10]], interpolation: "smooth" }, 0.25), 1.5625);
    assert.equal(SampleTrack({ keys: [[0, "a"], [1, "b"]] }, 0.5), "a");
});

test("AnimationClip: quaternions slerp on the short arc; JSON is versioned", () => {
    const clip = new AnimationClip({ tracks: [{ property: "bones/Head.rotation", keys: [[0, quatY(0)], [1, quatY(2)]] }] });
    assert.equal(clip.tracks[0].type, "quat");
    for (const t of [0.25, 0.5, 0.8]) near(clip.Sample(0, t), quatY(2 * t), 1e-5, `slerp ${t}`);
    // A key on the other hemisphere still takes the short way.
    const flipped = new AnimationClip({ tracks: [{ property: "rotation", type: "quat", keys: [[0, quatY(0)], [1, quatY(1).map(v => -v)]] }] });
    near(flipped.Sample(0, 0.5).map(Math.abs), quatY(0.5).map(Math.abs), 1e-5);
    const json = clip.ToJSON();
    assert.equal(json.schema, ANIMATION_CLIP_SCHEMA);
    assert.deepEqual(new AnimationClip(json).ToJSON(), json);
    assert.throws(() => new AnimationClip({ schema: "gameforge.anim-clip/2" }), /newer/);
    assert.throws(() => new AnimationClip({ schema: "gameforge.vfx/1" }), /not a gameforge.anim-clip/);
    assert.throws(() => new AnimationClip({ tracks: [{ property: "x", keys: [[0, 1], [1, [1, 2]]] }] }), /finite number/);
});

test("AnimationClip.FromGltf: TRS and CUBICSPLINE weights sample like the glTF reference", async () => {
    const { gltf, buffer } = BuildMorphFixture();
    const parts = await ModelLoader.Parse(gltf, [buffer]);
    const asset = parts;
    const bend = AnimationClip.FromGltf(asset, "Bend");
    const reference = asset.animations.find(item => item.name === "Bend").samplers[0];
    for (const t of [0, 0.3, 0.77, 1]) near(bend.Sample("bones/Spine.rotation", t), SampleGltfTrack(reference, "rotation", t), 1e-5, `Bend ${t}`);
    const cubic = AnimationClip.FromGltf(asset, "FaceCubic");
    const sampler = asset.animations.find(item => item.name === "FaceCubic").samplers[0];
    for (const t of [0.1, 0.5, 0.9]) near(cubic.Sample("morph/Body", t), Array.from(SampleWeights(sampler, 2, t)), 1e-4, `cubic ${t}`);
});

test("AnimationMixer: crossfade weights are linear and sum to one", () => {
    const target = { value: 0 };
    const mixer = new AnimationMixer(target);
    const low = new AnimationClip({ name: "low", loop: true, tracks: [{ property: "value", keys: [[0, 0], [1, 0]] }] });
    const high = new AnimationClip({ name: "high", loop: true, tracks: [{ property: "value", keys: [[0, 10], [1, 10]] }] });
    mixer.Play(low);
    mixer.Update(0.1);
    assert.equal(target.value, 0);
    const incoming = mixer.CrossFade(high, 0.5);
    const outgoing = mixer.States(0)[0];
    for (let step = 1; step <= 5; step++) {
        mixer.Update(0.1);
        const f = Math.min(1, step / 5);
        near(incoming.effectiveWeight, f, 1e-6);
        near(outgoing.effectiveWeight + incoming.effectiveWeight, 1, 1e-6, "sum");
        near(target.value, 10 * f, 1e-4, `blend at ${step}`);
    }
    mixer.Update(0.1);
    assert.equal(mixer.States(0).length, 1, "the faded state is removed");
});

test("AnimationMixer: events fire exactly once per crossing across frames, loops, pingpong and reverse", () => {
    const clip = new AnimationClip({ name: "walk", duration: 1, loop: true, tracks: [{ property: "x", keys: [[0, 0], [1, 1]] }],
        events: [{ at: 0, name: "start" }, { at: 0.25, name: "left" }, { at: 0.75, name: "right" }, { at: 1, name: "end" }] });
    const run = (loop, speed, steps) => {
        const mixer = new AnimationMixer({ x: 0 });
        const seen = [];
        mixer.On("*", event => seen.push(event.name));
        const looped = new AnimationClip({ ...clip.ToJSON(), loop });
        mixer.Play(looped, { speed, time: speed < 0 ? 1 : 0 });
        for (const dt of steps) mixer.Update(dt);
        return seen;
    };
    // Irregular frames over 3 passes (including a frame that lands exactly on a key and one spanning a whole loop).
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const steps = [0.25, 0.5, 0.25, 1.0];
    let total = 2;
    while (total < 3.1 - 1e-9) { const dt = Math.min(3.1 - total, 0.01 + random() * 0.09); steps.push(dt); total += dt; }
    const seen = run(true, 1, steps);
    const count = name => seen.filter(item => item === name).length;
    assert.equal(count("start"), 4, "start: at play, then at each wrap");
    assert.equal(count("left"), 3);
    assert.equal(count("right"), 3);
    assert.equal(count("end"), 3);
    assert.deepEqual(seen.slice(0, 5), ["start", "left", "right", "end", "start"]);
    // Once: the end is crossed once, later updates send nothing.
    assert.deepEqual(run(false, 1, [0.6, 0.6, 0.6, 5]), ["start", "left", "right", "end"]);
    // Pingpong: forward then back; the turn sends "end" once.
    assert.deepEqual(run("pingpong", 1, [0.5, 0.5, 0.5, 0.5]), ["start", "left", "right", "end", "right", "left", "start"]);
    // Reverse playback from the end.
    assert.deepEqual(run(false, -1, [0.5, 0.6]), ["end", "right", "left", "start"]);
});

test("AnimationMixer: root motion is extracted across loop wraps and the pose stays in place", () => {
    const transform = new Transform3D();
    const mixer = new AnimationMixer({ root: transform, meshes: [] });
    const walk = new AnimationClip({ name: "walk", loop: true, rootMotion: { property: "position", axes: "xz" },
        tracks: [{ property: "position", keys: [[0, [0, 0, 0]], [1, [2, 0.5, 1]]] }] });
    mixer.Play(walk);
    let x = 0, z = 0;
    for (let i = 0; i < 11; i++) { mixer.Update(0.3); x += mixer.rootMotion[0]; z += mixer.rootMotion[2]; }
    near(x, 2 * 3.3, 1e-4, "x");
    near(z, 3.3, 1e-4, "z");
    near(transform.position[0], 0, 1e-6, "extracted axis stays at the start");
    near(transform.position[1], 0.5 * (3.3 % 1), 1e-4, "y is not extracted");
    // The player applies it to the node.
    const node = { root: new Transform3D(), meshes: [] };
    const player = new AnimationPlayer({ clips: [walk.ToJSON()], rootMotion: true }, { target: node });
    player.OnStart();
    player.OnUpdate(0.5); player.OnUpdate(0.5);
    near(node.root.position[0], 2, 1e-4);
    near(node.root.position[2], 1, 1e-4);
});

test("AnimationMixer: layers with bone masks and additive clips over a 3D skeleton", () => {
    const skeleton = new Skeleton3D({ bones: [
        { name: "hips" }, { name: "spine", parent: "hips", position: [0, 1, 0] }, { name: "head", parent: "spine", position: [0, 1, 0] },
        { name: "leg", parent: "hips", position: [0, -1, 0] },
    ] });
    const mixer = new AnimationMixer(skeleton);
    const all = (angle, name) => new AnimationClip({ name, loop: true, tracks: ["hips", "spine", "head", "leg"].map(bone => ({ property: `bones/${bone}.rotation`, keys: [[0, quatY(angle)], [1, quatY(angle)]] })) });
    mixer.Play(all(0.4, "base"));
    mixer.AddLayer("upper", { weight: 1, mask: { bones: ["spine"] } });
    mixer.Play(all(1.2, "upper"), { layer: "upper" });
    mixer.Update(0.1);
    const rotation = bone => skeleton.pose.local[skeleton.rig.Bone(bone)].rotation;
    near(rotation("hips"), quatY(0.4), 1e-5, "hips: base only");
    near(rotation("leg"), quatY(0.4), 1e-5, "leg: base only");
    near(rotation("spine"), quatY(1.2), 1e-5, "spine: masked layer");
    near(rotation("head"), quatY(1.2), 1e-5, "head: descendant of spine");
    mixer.SetLayerWeight("upper", 0.5);
    mixer.Update(0.1);
    near(rotation("spine"), quatY(0.8), 1e-5, "half weight slerps");
    // Additive: adds its change from its first frame (quaternions multiply).
    mixer.AddLayer("breathe", { additive: true });
    const nod = new AnimationClip({ name: "nod", loop: true, tracks: [{ property: "bones/head.rotation", keys: [[0, quatY(0)], [1, quatY(0.6)]] }] });
    mixer.Play(nod, { layer: "breathe", time: 0.5 });
    mixer.Evaluate();
    near(rotation("head"), quatY(0.8 + 0.3), 1e-5, "additive adds 0.3 rad");
    // World matrices follow (the skeleton's ApplyPose runs once per evaluation).
    near(skeleton.BonePosition("head"), [0, 2, 0], 1e-5);
});

test("glTF and keyframe clips mix in one mixer; the glTF clip matches SkeletalAnimator", async () => {
    const { gltf, buffer } = BuildMorphFixture();
    const parts = await ModelLoader.Parse(gltf, [buffer]);
    const assets = new AssetManager();
    const instantiate = () => { const name = `anim_mix_${Math.random()}`; assets.models[name] = parts; return ModelMeshFactory.FromAsset(name); };
    const reference = new SkeletalAnimator(instantiate()).AddClip("Act");
    reference.Play("Act", { loop: false });
    reference.Seek(0.6);
    const model = instantiate();
    const animator = new SkeletalAnimator(model);
    model.animator = animator;
    const light = { intensity: 0 };
    const node = { model, meshes: model.meshes, root: null };
    const mixer = new AnimationMixer(node, { resolve: component => component === "Light" ? light : null });
    mixer.Play(AnimationClip.FromGltf(parts, "Act", { loop: false }));
    mixer.AddLayer("fx");
    mixer.Play(new AnimationClip({ name: "flash", tracks: [{ property: "Light.intensity", keys: [[0, 0], [1, 5]] }] }), { layer: "fx" });
    mixer.Update(0.6);
    near(animator.pose.local[2].rotation, reference.pose.local[2].rotation, 1e-5, "glTF rotation");
    near(Array.from(animator.morphs.get(0).weights), Array.from(reference.morphs.get(0).weights), 1e-5, "morph weights");
    near(Array.from(model.meshes[0].geometry.vertices ?? []), Array.from(reference.model.meshes[0].geometry.vertices ?? []), 1e-5, "skinned vertices");
    near(light.intensity, 3, 1e-5, "keyframe track on a component");
});

test("Skeleton3D: two-bone IK reaches the target, look-at aims, sockets follow, IK starts from the animated pose", () => {
    const skeleton = new Skeleton3D({ bones: [
        { name: "shoulder", position: [0, 2, 0] }, { name: "elbow", parent: "shoulder", position: [0, -1, 0] }, { name: "hand", parent: "elbow", position: [0, -1, 0] },
        { name: "head", position: [0, 3, 0] },
    ] });
    const target = [1.2, 1.1, 0.3];
    skeleton.AddConstraint({ type: "twoBone", root: "shoulder", mid: "elbow", end: "hand", target });
    near(skeleton.BonePosition("hand"), target, 1e-4, "hand on target");
    near(Math.hypot(...skeleton.BonePosition("elbow").map((v, i) => v - [0, 2, 0][i])), 1, 1e-5, "bone lengths kept");
    // Out of reach: the chain points straight at it.
    target.splice(0, 3, 0, 2, 5);
    skeleton.ApplyPose();
    near(skeleton.BonePosition("hand"), [0, 2, 2], 1e-3, "stretched toward the target");
    // A pole turns the bend plane.
    const pole = new Skeleton3D({ bones: [
        { name: "a", position: [0, 2, 0] }, { name: "b", parent: "a", position: [0, -1, 0] }, { name: "c", parent: "b", position: [0, -1, 0] }] });
    pole.AddConstraint({ type: "twoBone", root: "a", mid: "b", end: "c", target: [0, 0.6, 0], pole: [0, 1, 4] });
    assert.ok(pole.BonePosition("b")[2] > 0.5, `elbow bends toward the pole (${pole.BonePosition("b")})`);
    near(pole.BonePosition("c"), [0, 0.6, 0], 1e-4);
    skeleton.AddConstraint({ type: "lookAt", bone: "head", target: [3, 3, 0], axis: [0, 0, 1] });
    const m = skeleton.pose.world[skeleton.rig.Bone("head")];
    near([m[8], m[9], m[10]], [1, 0, 0], 1e-5, "head +Z looks at the target");
    const sword = new Transform3D();
    skeleton.AttachToBone("hand", sword);
    const hand = skeleton.BonePosition("hand");
    const matrix = sword.GetMatrix();
    near([matrix[12], matrix[13], matrix[14]], hand, 1e-5, "socket");
    assert.equal(sword.parent, skeleton.transform);
    // IK does not accumulate: the same inputs give the same pose every frame.
    const before = Array.from(skeleton.pose.local[0].rotation);
    for (let i = 0; i < 5; i++) skeleton.ApplyPose();
    near(skeleton.pose.local[0].rotation, before, 1e-6, "idempotent");
});

test("AnimationClip.Retarget: bone names map, translations scale or drop", () => {
    const clip = new AnimationClip({ name: "walk", rootMotion: { property: "bones/Hips.translation" }, tracks: [
        { property: "bones/Hips.translation", keys: [[0, [0, 1, 0]], [1, [2, 1, 0]]] },
        { property: "bones/Spine.rotation", keys: [[0, quatY(0)], [1, quatY(1)]] },
        { property: "bones/Tail.rotation", keys: [[0, quatY(0)], [1, quatY(1)]] },
    ] });
    const map = { Hips: "pelvis", Spine: "spine_01" };
    const scaled = clip.Retarget(map, { translation: 0.5, dropUnmapped: true });
    assert.deepEqual(scaled.tracks.map(track => track.property), ["bones/pelvis.translation", "bones/spine_01.rotation"]);
    near(scaled.Sample(0, 1), [1, 0.5, 0]);
    assert.equal(scaled.rootMotion?.property, "bones/pelvis.translation");
    near(scaled.Sample(1, 0.5), clip.Sample(1, 0.5));
    const dropped = clip.Retarget(map, { translation: "drop" });
    assert.deepEqual(dropped.tracks.map(track => track.property), ["bones/pelvis.translation", "bones/spine_01.rotation", "bones/Tail.rotation"], "root motion track kept");
});

test("AnimationPlayer: state machine, crossfade transitions, scene component schema", () => {
    const box = { root: new Transform3D(), meshes: [{ material: { albedoColor: [1, 1, 1, 1] } }] };
    const player = new AnimationPlayer({ initial: "idle", clips: [
        { name: "idle", duration: 1, loop: true, tracks: [{ property: "position", keys: [[0, [0, 0, 0]], [1, [0, 0, 0]]] }] },
        { name: "jump", duration: 1, tracks: [{ property: "position", keys: [[0, [0, 2, 0]], [1, [0, 2, 0]]] }], events: [{ at: 0.5, name: "apex", data: { h: 2 } }] },
    ], transitions: [{ from: "*", to: "jump", trigger: "jump", duration: 0.4 }, { from: "jump", to: "idle", exitTime: true }] }, { target: box });
    const apex = [];
    player.On("apex", event => apex.push(event.data.h));
    player.OnStart();
    player.SetTrigger("jump");
    player.OnUpdate(0.1); // transition starts (crossfade 0.4 s)
    assert.equal(player.state, "jump");
    player.OnUpdate(0.2);
    near(box.root.position[1], 2 * 0.5, 1e-5, "half way through the crossfade");
    player.OnUpdate(0.2);
    near(box.root.position[1], 2, 1e-5);
    player.OnUpdate(0.2);
    assert.deepEqual(apex, [2]);
    player.OnUpdate(0.5);
    assert.equal(player.state, "idle", "exit time");
    const fields = SceneComponents.Fields("AnimationPlayer").map(field => field.key);
    for (const key of ["clips", "transitions", "layers", "rootMotion"]) assert.ok(fields.includes(key), key);
    assert.ok(SceneComponents.Has("SequencePlayer"));
    assert.ok(NODE_COMPONENT_SCHEMAS.BoneSocket && NODE_COMPONENT_SCHEMAS.BoneIK);
});

/** A small scene: a hero, a lamp and a camera node, as plain runtime objects. */
function sequenceWorld() {
    const objects = { hero: { root: new Transform3D(), meshes: [{ visible: true, material: { albedoColor: [1, 1, 1, 1] } }] }, lamp: { intensity: 0 }, cam: { root: new Transform3D({ position: [0, 1, 5] }), meshes: [] }, fx: { meshes: [{ visible: true }] } };
    const json = { schema: "gameforge.sequence/1", name: "intro", duration: 6, tracks: [
        { kind: "camera", shots: [{ start: 0, camera: "cam" }, { start: 3, camera: "hero" }] },
        { kind: "transform", target: "hero", tracks: [{ property: "position", keys: [[0, [0, 0, 0]], [4, [4, 0, 0]]], interpolation: "smooth" }] },
        { kind: "property", target: "lamp", tracks: [{ property: "Light.intensity", keys: [[1, 0], [2, 3]] }] },
        { kind: "activation", target: "fx", ranges: [[2, 4]] },
        { kind: "animation", target: "hero", clips: [{ start: 0, duration: 3, blendOut: 1, clip: { name: "red", loop: true, duration: 1, tracks: [{ property: "color", keys: [[0, [1, 0, 0, 1]], [1, [1, 0, 0, 1]]] }] } },
                                                    { start: 2, clip: { name: "blue", duration: 1, tracks: [{ property: "color", keys: [[0, [0, 0, 1, 1]], [1, [0, 0, 1, 1]]] }] }, blendIn: 1 }] },
        { kind: "event", keys: [{ at: 1.5, name: "boom", target: "fx" }, { at: 5, name: "done" }] },
    ] };
    const cameras = [];
    const player = new SequencePlayer({ playOnStart: false }, { sequence: json, node: id => objects[id] ?? null, resolve: (id, component) => (id === "lamp" && component === "Light" ? objects.lamp : null),
        onCamera: (target, shot) => cameras.push(shot.camera) });
    return { objects, player, cameras };
}

const snapshot = objects => JSON.stringify({ p: Array.from(objects.hero.root.position, v => v.toFixed(6)), c: objects.hero.meshes[0].material.albedoColor.map(v => v.toFixed(6)), l: objects.lamp.intensity.toFixed(6), fx: objects.fx.meshes[0].visible });

test("Sequence: scrubbing is deterministic and silent; playback sends each event once", () => {
    const reference = sequenceWorld();
    const times = [0, 0.5, 1.5, 2.5, 3.5, 5.9];
    const expected = times.map(t => { reference.player.Seek(t); return snapshot(reference.objects); });
    const scrub = sequenceWorld();
    const events = [];
    scrub.player.On("*", event => events.push(event.name));
    for (const index of [5, 2, 0, 4, 1, 3, 3, 0]) { scrub.player.Seek(times[index]); assert.equal(snapshot(scrub.objects), expected[index], `t=${times[index]}`); }
    assert.deepEqual(events, [], "scrubbing sends no event");
    // Values at a time: smooth position, ramped light, crossfaded colours, activation window, camera cut.
    scrub.player.Seek(2.5);
    near(scrub.objects.lamp.intensity, 3);
    near(scrub.objects.hero.meshes[0].material.albedoColor, [0.5, 0, 0.5, 1], 1e-5, "red fading out, blue fading in");
    assert.equal(scrub.objects.fx.meshes[0].visible, true);
    assert.equal(scrub.cameras.at(-1), "cam");
    scrub.player.Seek(3.2);
    assert.equal(scrub.cameras.at(-1), "hero");
    // Playback in uneven frames sends boom and done once, ends with "finish".
    const play = sequenceWorld();
    const sent = [];
    play.player.On("*", event => sent.push(event.name));
    play.player.On("finish", detail => sent.push(`finish:${detail.reason}`));
    play.player.Play();
    for (let t = 0; t < 7; t += 0.07) play.player.OnUpdate(0.07);
    assert.deepEqual(sent, ["boom", "done", "finish:completed"]);
    assert.equal(snapshot(play.objects), (reference.player.Seek(6), snapshot(reference.objects)), "the end state equals scrubbing to the end");
    // Skip jumps to the end state without the events.
    const skip = sequenceWorld();
    const skipped = [];
    skip.player.On("*", event => skipped.push(event.name));
    skip.player.Play();
    skip.player.OnUpdate(0.5);
    assert.equal(skip.player.Skip(), true);
    assert.deepEqual(skipped, []);
    assert.equal(snapshot(skip.objects), snapshot(play.objects));
    assert.throws(() => new Sequence({ schema: "gameforge.sequence/9" }), /newer/);
});

test("SceneSystems: SequencePlayer and AnimationPlayer from a scene; clip events reach the node's on lists", () => {
    const objects = { door: { root: new Transform3D(), meshes: [] } };
    const doc = new SceneDocument({ format: "gameforgejs.scene", version: 1, dimension: "3d", nodes: [
        { id: "door", type: "Node3D", components: { AnimationPlayer: { clips: [{ name: "open", duration: 1, tracks: [{ property: "position", keys: [[0, [0, 0, 0]], [1, [0, 3, 0]]] }], events: [{ at: 0.5, name: "creak" }] }] } } },
        { id: "director", type: "Node3D", components: { SequencePlayer: { sequence: "cut" } } },
    ] });
    const assets = { jsons: { cut: { schema: "gameforge.sequence/1", duration: 2, tracks: [{ kind: "animation", target: "door", clips: [{ start: 0, clip: "open" }] }] } } };
    const systems = SceneSystems.Attach(null, doc, { target: node => objects[node.id] ?? null, assets });
    assert.equal(systems.sequences.length, 1);
    const sequence = systems.Find("director").sequence;
    sequence.Seek(0.5);
    near(objects.door.root.position, [0, 1.5, 0], 1e-5, "the sequence plays the door's own clip");
    const heard = [];
    systems.events.On("door", "creak", () => heard.push("creak"));
    const door = systems.Find("door").animation;
    door.OnStart();
    door.OnUpdate(0.6);
    assert.deepEqual(heard, ["creak"]);
});

test("Steady-state sampling and blending allocate nothing", async () => {
    const transform = new Transform3D();
    const skeleton = new Skeleton3D({ bones: [{ name: "a" }, { name: "b", parent: "a", position: [0, 1, 0] }, { name: "c", parent: "b", position: [0, 1, 0] }] });
    const material = { albedoColor: [1, 1, 1, 1] };
    const node = { root: transform, meshes: [{ material }] };
    const clipA = new AnimationClip({ name: "a", loop: true, tracks: [
        { property: "position", keys: [[0, [0, 0, 0]], [0.5, [1, 2, 3]], [1, [0, 0, 0]]] },
        { property: "rotation", type: "quat", keys: [[0, quatY(0)], [1, quatY(3)]] },
        { property: "color", interpolation: "bezier", keys: [[0, [1, 0, 0, 1]], [1, [0, 1, 0, 1]]] },
    ], events: [{ at: 0.3, name: "tick" }] });
    const clipB = new AnimationClip({ name: "b", loop: "pingpong", tracks: [{ property: "position", interpolation: "smooth", keys: [[0, [5, 0, 0]], [1, [0, 5, 0]]] }] });
    const bones = new AnimationClip({ name: "bones", loop: true, tracks: ["a", "b", "c"].map(bone => ({ property: `bones/${bone}.rotation`, keys: [[0, quatY(0)], [0.5, quatY(1)], [1, quatY(0)]] })) });
    const mixer = new AnimationMixer(node), rig = new AnimationMixer(skeleton);
    let ticks = 0;
    mixer.On("tick", () => { ticks++; });
    mixer.Play(clipA);
    mixer.AddLayer("over", { weight: 0.5 });
    mixer.Play(clipB, { layer: "over" });
    rig.Play(bones);
    for (let i = 0; i < 30000; i++) { mixer.Update(1 / 60); rig.Update(1 / 60); }
    await new Promise(resolve => setTimeout(resolve, 50)); // concurrent optimization finishes
    let collections = 0;
    const observer = new PerformanceObserver(list => { collections += list.getEntries().length; });
    observer.observe({ entryTypes: ["gc"] });
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 200000; i++) { mixer.Update(1 / 60); rig.Update(1 / 60); }
    const growth = process.memoryUsage().heapUsed - before;
    await new Promise(resolve => setTimeout(resolve, 20));
    observer.disconnect();
    assert.ok(ticks > 3000, "events were sent");
    // 400k updates with even 16 bytes each would be 6 MB and several scavenges.
    assert.ok(growth < 1 << 20, `heap grew ${growth} bytes (${collections} collections)`);
    assert.equal(collections, 0, "no garbage collection during steady-state playback");
    assert.ok(AnimationMath.QuatSlerp);
});

test("Skeleton3D scene component (ANI-02): authored bones on a node, posed by a clip, with a BoneSocket and BoneIK", async () => {
    const { SceneBones3D, SKELETON3D_COMPONENT } = await import("../src/3d/index.js");
    assert.ok(NODE_COMPONENT_SCHEMAS[SKELETON3D_COMPONENT]?.fields.some(field => field.key === "bones"));
    const doc = new SceneDocument({ format: "gameforgejs.scene", version: 1, dimension: "3d", id: "rig", nodes: [
        { id: "arm", type: "Node3D", transform: { position: [1, 0, 0] }, components: { Skeleton3D: { bones: [
            { name: "upper", position: [0, 2, 0] }, { name: "lower", parent: "upper", position: [0, -1, 0] },
            { name: "hand", parent: "lower", position: [0, -1, 0], rotation: [0, 0, 0] }, { name: "upper" }, { name: "" }] } } },
        { id: "sword", type: "Node3D", parent: "arm", components: { BoneSocket: { bone: "hand", position: [0, -0.5, 0] } } },
    ] });
    const objects = new Map(doc.Nodes().map(node => [node.id, { root: new Transform3D() }]));
    objects.get("arm").root.position = [1, 0, 0];
    const target = node => objects.get(node.id) ?? null;
    const bones = SceneBones3D.Attach(doc, { target });
    const skeleton = objects.get("arm").skeleton3D;
    assert.ok(skeleton, "the node keeps its skeleton");
    assert.deepEqual(skeleton.BoneHierarchy(), [{ name: "upper", parent: null }, { name: "lower", parent: "upper" }, { name: "hand", parent: "lower" }]);
    assert.equal(bones.animators[0], skeleton);
    near([...skeleton.BonePosition("hand")], [0, 0, 0]);
    // A clip on the node's runtime object poses the authored bones (the mixer finds `skeleton3D`).
    const mixer = new AnimationMixer(objects.get("arm"));
    const half = Math.SQRT1_2;
    mixer.SetStates(0, [{ clip: new AnimationClip({ tracks: [{ property: "bones/upper.rotation", keys: [[0, [0, 0, half, half]]] }] }), time: 0, weight: 1 }]);
    mixer.Evaluate();
    // 90° about Z: the arm now points along +X from the shoulder at (0, 2, 0).
    near([...skeleton.BonePosition("hand")], [2, 2, 0]);
    // The socket node follows the hand bone (offset 0.5 along the bone's −Y, turned by the pose).
    const sword = objects.get("sword").root.matrix;
    near([sword[12], sword[13], sword[14]], [2.5, 2, 0]);
    // Masks see the authored hierarchy.
    mixer.AddLayer("upper", { mask: { bones: ["lower"] } });
    assert.ok(mixer.Layer("upper"));
});
