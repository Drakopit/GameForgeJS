// ANI-01 part 2: the engine-owned 2D skeleton (gameforge.skeleton2d/1): bone hierarchy, region and
// weighted mesh attachments, skins, IK (two-bone, CCD), draw order, slot colour / attachment
// timelines, events, its renderer, scene wiring and allocation-free playback.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PerformanceObserver } from "node:perf_hooks";
import { AnimationClip, AnimationMixer, AnimationPlayer, Skeleton2D, SkeletonData2D, SceneComponents, SceneSystems, SceneDocument, SKELETON2D_SCHEMA } from "../src/core/index.js";
import { SkeletonRenderer2D } from "../src/2d/Graphics/SkeletonRenderer2D.js";

const HERO = JSON.parse(readFileSync(new URL("./fixtures/skeleton2d-hero.json", import.meta.url), "utf8"));
const near = (actual, expected, epsilon = 1e-6, message = "") => {
    if (typeof expected === "number") return assert.ok(Math.abs(actual - expected) <= epsilon, `${message} ${actual} vs ${expected}`);
    expected.forEach((value, index) => assert.ok(Math.abs(actual[index] - value) <= epsilon, `${message} [${Array.from(actual)}] vs [${expected}]`));
};
const hero = () => new Skeleton2D({}, { data: HERO });

test("Skeleton2D: document validation and versioning", () => {
    const data = new SkeletonData2D(HERO);
    assert.equal(data.bones.length, 12);
    assert.equal(data.slots.length, 8);
    assert.deepEqual(data.ToJSON().schema, SKELETON2D_SCHEMA);
    assert.throws(() => new SkeletonData2D({ schema: "gameforge.skeleton2d/2" }), /newer/);
    assert.throws(() => new SkeletonData2D({ bones: [{ name: "a", parent: "b" }, { name: "b" }] }), /listed before/);
    assert.throws(() => new SkeletonData2D({ bones: [{ name: "a" }], slots: [{ name: "s", bone: "x" }] }), /unknown bone/);
    assert.throws(() => new SkeletonData2D({ bones: [{ name: "a" }], slots: [{ name: "s", bone: "a" }], skins: { default: { s: { m: { type: "mesh", uvs: [0, 0], triangles: [0, 1, 2], vertices: [0, 0] } } } } }), /bad uvs/);
    assert.ok(SceneComponents.Fields("Skeleton2D").some(field => field.key === "skeleton" && field.resource === "skeleton2d"));
});

test("Skeleton2D: world transforms follow the hierarchy (y down, radians)", () => {
    const s = hero();
    near(s.BonePosition("hip"), [0, -48]);
    near(s.BonePosition("head"), [0, -86], 1e-9, "head: 38 up the torso");
    near(s.BonePosition("upper_arm"), [0, -80]);
    near(s.BonePosition("hand"), [0, -42], 1e-9, "arm hangs down");
    near(s.BonePosition("shin_l"), [-6, -24], 1e-9, "left leg");
    near(s.BoneRotation("thigh_l"), Math.PI / 2, 1e-9, "pointing down");
    // Turning the torso 90° (clockwise on screen) swings the arm's shoulder to the right.
    s.local[s.Bone("torso") * 5 + 2] = Math.PI / 2;
    s.ApplyPose();
    near(s.BonePosition("upper_arm"), [32, -48], 1e-9);
    near(s.BonePosition("hand"), [32 - 38, -48], 1e-9, "the arm now points left");
});

test("Skeleton2D: weighted mesh and region vertices", () => {
    const s = hero(), out = new Float32Array(32);
    const torso = s.data.slotIndex.get("torso");
    assert.equal(s.SlotVertices(torso, out), 6);
    near(Array.from(out.slice(0, 12)), [-13, -88, 13, -88, -12, -68, 12, -68, -11, -44, 11, -44], 1e-4, "rest");
    // Bend the torso: the top follows it, the middle row is the average of both bones, the bottom stays.
    const angle = 0.5;
    s.local[s.Bone("torso") * 5 + 2] = angle;
    s.ApplyPose();
    s.SlotVertices(torso, out);
    // Torso world rotation = -π/2 + angle; a point (x, y) in torso space → hip origin + R·(x, y).
    const r = -Math.PI / 2 + angle, at = (x, y) => [Math.cos(r) * x - Math.sin(r) * y, -48 + Math.sin(r) * x + Math.cos(r) * y];
    near(Array.from(out.slice(0, 2)), at(40, -13), 1e-4, "top");
    const middle = at(20, -12), hip = [-12, -48 - 20];
    near(Array.from(out.slice(4, 6)), [(middle[0] + hip[0]) / 2, (middle[1] + hip[1]) / 2], 1e-4, "blend 50/50");
    near(Array.from(out.slice(8, 10)), [-11, -44], 1e-4, "bottom: hip only");
    // Region: the head's corners, upright, 30 × 30 centred 14 up the head bone.
    assert.equal(s.SlotVertices(s.data.slotIndex.get("head"), out), 4);
    s.Reset();
    s.SlotVertices(s.data.slotIndex.get("head"), out);
    near(Array.from(out.slice(0, 8)), [-15, -115, 15, -115, 15, -85, -15, -85], 1e-4, "TL TR BR BL");
});

test("Skeleton2D: two-bone and CCD IK reach their targets, mix blends, bend side flips", () => {
    const s = hero();
    const tip = () => { const f = s.Bone("forearm") * 6; return [s.world[f] * 18 + s.world[f + 4], s.world[f + 2] * 18 + s.world[f + 5]]; };
    s.ikMix[0] = 1;
    s.ApplyPose();
    near(tip(), [34, -64], 1e-6, "forearm tip on the aim bone");
    const elbow = s.BonePosition("forearm").slice();
    s.ikBend[0] = true;
    s.ApplyPose();
    near(tip(), [34, -64], 1e-6);
    assert.ok(Math.abs(elbow[1] - s.BonePosition("forearm")[1]) > 1, "the elbow moves to the other side");
    // Half mix: halfway between the animated (hanging) and solved rotations; repeated poses do not drift.
    s.ikMix[0] = 0.5;
    s.ApplyPose();
    const half = s.local[s.Bone("upper_arm") * 5 + 2];
    for (let i = 0; i < 5; i++) s.ApplyPose();
    near(s.local[s.Bone("upper_arm") * 5 + 2], half, 1e-12, "no accumulation");
    // CCD over a 4-bone tail.
    const tail = new Skeleton2D({}, { data: { bones: [
        { name: "t0", length: 10 }, { name: "t1", parent: "t0", x: 10, length: 10 }, { name: "t2", parent: "t1", x: 10, length: 10 }, { name: "t3", parent: "t2", x: 10, length: 10 },
        { name: "goal", x: 18, y: 22 }], ik: [{ name: "tail", type: "ccd", bones: ["t0", "t1", "t2", "t3"], target: "goal", iterations: 20 }] } });
    const t = tail.Bone("t3") * 6;
    near([tail.world[t] * 10 + tail.world[t + 4], tail.world[t + 2] * 10 + tail.world[t + 5]], [18, 22], 0.05, "CCD tip");
});

test("Skeleton2D clips: bones, events, IK mix, slot colour, draw order and skin timelines through the mixer", () => {
    const s = hero();
    const mixer = new AnimationMixer(s);
    const steps = [];
    mixer.On("step", event => steps.push(event.data.foot));
    mixer.Play(new AnimationClip(s.data.animations.walk));
    mixer.Update(0.25);
    near(s.local[s.Bone("thigh_l") * 5 + 2], Math.PI, 1e-6, "smooth midpoint");
    near(s.local[s.Bone("hip") * 5 + 1], -51, 1e-5);
    mixer.Update(0.5);
    mixer.Update(0.5);
    assert.deepEqual(steps, ["left", "right", "left"], "at 0 (play), 0.5, and the wrap at 1");
    // Wave on an upper layer masked to the arm chain.
    mixer.AddLayer("arm", { mask: { bones: ["upper_arm"], properties: ["ik/reach.mix", "bones/aim.position", "slots/hand.color", "drawOrder", "skin"] } });
    const hello = [];
    mixer.On("hello", () => hello.push(true));
    mixer.Play(new AnimationClip(s.data.animations.wave), { layer: "arm" });
    mixer.Update(0.6);
    near(s.ikMix[0], 1, 1e-9);
    near(Array.from(s.colors.slice(s.data.slotIndex.get("hand") * 4, s.data.slotIndex.get("hand") * 4 + 4)), [1, 0.6, 0.2, 1], 1e-6);
    assert.deepEqual(s.drawOrder.map(index => s.data.slots[index].name).slice(-2), ["arm", "hand"], "arm drawn in front");
    const f = s.Bone("forearm") * 6;
    near([s.world[f] * 18 + s.world[f + 4], s.world[f + 2] * 18 + s.world[f + 5]], [30, -96], 1e-5, "IK follows the animated aim");
    assert.deepEqual(hello, [true]);
    assert.equal(s.skin, "default");
    mixer.Update(0.4);
    assert.equal(s.skin, "armor");
    assert.equal(s.Attachment(s.data.slotIndex.get("head")).frame[0], 64, "helmet from the armor skin");
    assert.equal(s.Attachment(s.data.slotIndex.get("torso")).type, "mesh", "default skin where armor has nothing");
});

/** A 2D context that records what it is asked to draw. */
function recordingContext() {
    const calls = [];
    let transform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    const ctx = {
        calls, globalAlpha: 1, globalCompositeOperation: "source-over", filter: "none", lineWidth: 1, strokeStyle: "", fillStyle: "",
        save() {}, restore() {}, translate(x, y) { transform = { ...transform, e: transform.e + x, f: transform.f + y }; }, rotate() {}, scale() {},
        getTransform() { return { ...transform }; }, setTransform() {}, transform() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, clip() {}, stroke() {}, arc() {}, fill() {},
        drawImage(image, ...rest) { calls.push({ image: image.name, args: rest, alpha: ctx.globalAlpha, op: ctx.globalCompositeOperation }); },
    };
    return ctx;
}

test("SkeletonRenderer2D: draw order, regions, mesh triangles, skins and alpha", () => {
    const s = hero();
    const atlas = { name: "hero_atlas", width: 128, height: 64 };
    const renderer = new SkeletonRenderer2D(s, { images: { hero_atlas: atlas } });
    const ctx = recordingContext();
    renderer.DrawTo(ctx);
    // 2 leg regions, arm mesh (4 triangles), torso mesh (4), 2 legs, head, hand.
    assert.equal(ctx.calls.length, 2 + 4 + 4 + 2 + 1 + 1);
    assert.deepEqual(ctx.calls[0].args.slice(0, 4), [112, 0, 16, 34], "first: the right leg (back)");
    assert.deepEqual(ctx.calls.at(-1).args.slice(0, 4), [32, 32, 16, 16], "last: the hand");
    assert.deepEqual(ctx.calls.at(-2).args.slice(0, 4), [32, 0, 32, 32], "the face");
    s.SetSkin("armor");
    s.colors[s.data.slotIndex.get("hand") * 4 + 3] = 0.5;
    const second = recordingContext();
    renderer.DrawTo(second);
    assert.deepEqual(second.calls.at(-2).args.slice(0, 4), [64, 0, 32, 32], "the helmet");
    assert.equal(second.calls.at(-1).alpha, 0.5);
    s.SetAttachment("head", null);
    const third = recordingContext();
    renderer.DrawTo(third);
    assert.equal(third.calls.length, 13, "a hidden attachment is not drawn");
});

test("SceneSystems: Skeleton2D + AnimationPlayer on a 2D node play the skeleton's own animations", () => {
    const player = { x: 100, y: 200 };
    const doc = new SceneDocument({ format: "gameforgejs.scene", version: 1, dimension: "2d", nodes: [
        { id: "hero", type: "Prop2D", components: { Skeleton2D: { skeleton: "hero", skin: "armor", scale: 2 },
            AnimationPlayer: { clips: [{ name: "walk", skeleton: "walk" }], initial: "walk", on: [] } } },
    ] });
    const drawn = [];
    const systems = SceneSystems.Attach(null, doc, { target: node => (node.id === "hero" ? player : null), assets: { jsons: { hero: HERO } },
        skeletons: skeleton => ({ Draw: () => drawn.push(skeleton.Placement()) }) });
    const { skeleton, animation } = systems.Find("hero");
    assert.ok(skeleton instanceof Skeleton2D && animation instanceof AnimationPlayer);
    assert.equal(skeleton.skin, "armor");
    animation.OnStart();
    animation.OnUpdate(0.25);
    near(skeleton.local[skeleton.Bone("hip") * 5 + 1], -51, 1e-5, "the player animates the skeleton's bones");
    skeleton.OnDrawn();
    assert.deepEqual(drawn, [{ x: 100, y: 200, rotation: 0, scaleX: 2, scaleY: 2 }]);
});

test("Skeleton2D playback allocates nothing in steady state (bones, IK, mesh skinning)", async () => {
    const s = hero();
    const mixer = new AnimationMixer(s);
    mixer.Play(new AnimationClip(s.data.animations.walk));
    mixer.AddLayer("arm", { mask: { bones: ["upper_arm"], properties: ["ik/reach.mix", "bones/aim.position", "slots/hand.color"] } });
    const wave = new AnimationClip({ ...s.data.animations.wave, loop: true, tracks: s.data.animations.wave.tracks.filter(track => track.property !== "drawOrder" && track.property !== "skin") });
    mixer.Play(wave, { layer: "arm" });
    const vertices = new Float32Array(32), torso = s.data.slotIndex.get("torso");
    for (let i = 0; i < 30000; i++) { mixer.Update(1 / 60); s.SlotVertices(torso, vertices); }
    await new Promise(resolve => setTimeout(resolve, 50));
    let collections = 0;
    const observer = new PerformanceObserver(list => { collections += list.getEntries().length; });
    observer.observe({ entryTypes: ["gc"] });
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 200000; i++) { mixer.Update(1 / 60); s.SlotVertices(torso, vertices); }
    const growth = process.memoryUsage().heapUsed - before;
    await new Promise(resolve => setTimeout(resolve, 20));
    observer.disconnect();
    assert.ok(growth < 1 << 20, `heap grew ${growth} bytes (${collections} collections)`);
    assert.equal(collections, 0);
});
