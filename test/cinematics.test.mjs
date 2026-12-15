// CIN-02: camera blends between shots and the screen overlay tracks (letterbox, fade, subtitle)
// of gameforge.sequence, their canonical version, deterministic scrubbing and the overlay drawing.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Sequence, SequencePlayer, SequenceEase, SequenceVersion, SceneComponents, SEQUENCE_EASES, SEQUENCE_SCHEMA, SEQUENCE_TRACK_KINDS, SEQUENCE_OVERLAY_KINDS,
    DrawSequenceOverlay, LetterboxBar, SequenceOverlayState, SequenceOverlayVisible,
} from "../src/core/index.js";
import { Level3D, Transform3D, PerspectiveCamera } from "../src/3d/index.js";

const near = (a, b, eps = 1e-6, message = "") => assert.ok(Math.abs(a - b) <= eps, `${message} ${a} vs ${b}`);

/** Three camera nodes looking in different directions, as Transform3Ds. */
function cameras() {
    return {
        wide: new Transform3D({ position: [0, 2, 10] }),
        close: new Transform3D({ position: [3, 1.5, 2], rotation: [0, 0.9, 0] }),
        top: new Transform3D({ position: [-2, 8, 0], rotation: [-1.2, 0, 0] }),
    };
}

function director(shots, extra = []) {
    const nodes = cameras();
    const json = { schema: "gameforge.sequence/1", name: "cut", duration: 10, tracks: [{ kind: "camera", shots }, ...extra] };
    const camera = new PerspectiveCamera({ fov: 50 });
    const player = new SequencePlayer({ playOnStart: false }, { sequence: json, node: id => nodes[id] ?? null,
        onCamera: (target, shot, time, layers) => Level3D.FollowShot(camera, target, shot, { layers }) });
    return { nodes, camera, player };
}
const poseAt = (d, t) => { d.player.Seek(t); return { position: [...d.camera.position], forward: d.camera.target.map((v, k) => v - d.camera.position[k]), fov: d.camera.fov }; };
const distance = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
const angleBetween = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.reduce((s, v, k) => s + v * b[k], 0) / Math.hypot(...a) / Math.hypot(...b))));

test("ease curves: ends, monotonic, named shapes", () => {
    for (const name of SEQUENCE_EASES) {
        assert.equal(SequenceEase(name, 0), 0, name);
        assert.equal(SequenceEase(name, 1), 1, name);
        let previous = 0;
        for (let i = 1; i <= 100; i++) { const v = SequenceEase(name, i / 100); assert.ok(v >= previous - 1e-12, `${name} monotonic`); previous = v; }
    }
    near(SequenceEase("smooth", 0.5), 0.5);
    near(SequenceEase("easeIn", 0.5), 0.25);
    near(SequenceEase("easeOut", 0.5), 0.75);
    near(SequenceEase("linear", 0.3), 0.3);
    assert.equal(SequenceEase("step", 0.99), 0);
    assert.equal(SequenceEase("smooth", -1), 0);
    assert.equal(SequenceEase("smooth", 2), 1);
});

test("versioned, canonical documents: /1 without overlay tracks, /2 with them; newer refused", () => {
    assert.equal(SEQUENCE_SCHEMA, "gameforge.sequence/2");
    for (const kind of SEQUENCE_OVERLAY_KINDS) assert.ok(SEQUENCE_TRACK_KINDS.includes(kind));
    const plain = { schema: "gameforge.sequence/1", name: "a", tracks: [{ kind: "camera", shots: [{ start: 0, camera: "wide" }, { start: 2, camera: "close", blend: 1, ease: "easeInOut" }] }] };
    assert.equal(SequenceVersion(plain), 1);
    assert.deepEqual(new Sequence(plain).ToJSON(), plain, "a blend is a version-1 field (an older runtime cuts instead)");
    const overlay = { schema: "gameforge.sequence/2", name: "b", tracks: [{ kind: "letterbox", keys: [{ at: 0, value: 0 }, { at: 1, value: 1 }] }, { kind: "subtitle", cues: [{ start: 1, end: 3, text: "Hi" }] }] };
    assert.equal(SequenceVersion(overlay), 2);
    assert.deepEqual(new Sequence(overlay).ToJSON(), overlay);
    // A version-1 file given overlay tracks is read and written back as /2 (the oldest that holds it).
    assert.equal(new Sequence({ ...overlay, schema: "gameforge.sequence/1" }).ToJSON().schema, "gameforge.sequence/2");
    assert.throws(() => new Sequence({ schema: "gameforge.sequence/3" }), /newer/);
    assert.throws(() => new Sequence({ tracks: [{ kind: "vignette" }] }), /kind must be one of/);
    // Duration covers blends and cues.
    assert.equal(new Sequence({ tracks: [{ kind: "camera", shots: [{ start: 0, camera: "a" }, { start: 4, camera: "b", blend: 1.5 }] }] }).duration, 5.5);
    assert.equal(new Sequence({ tracks: [{ kind: "subtitle", cues: [{ start: 1, end: 7, text: "x" }] }] }).duration, 7);
});

test("camera blend: eases from the previous shot over `blend` seconds, continuous at both ends; a cut jumps", () => {
    const blend = director([{ start: 0, camera: "wide", fov: 50 }, { start: 2, camera: "close", fov: 30, blend: 1, ease: "smooth" }]);
    const wide = poseAt(blend, 1.999), start = poseAt(blend, 2), end = poseAt(blend, 3), after = poseAt(blend, 3.001);
    assert.ok(distance(wide.position, start.position) < 1e-6, "no jump at the blend's start");
    near(start.fov, 50, 1e-9);
    assert.ok(distance(end.position, [3, 1.5, 2]) < 1e-6 && Math.abs(end.fov - 30) < 1e-9, "the shot's own pose at the blend's end");
    assert.ok(distance(end.position, after.position) < 1e-6);
    const middle = poseAt(blend, 2.5);
    assert.ok(distance(middle.position, [1.5, 1.75, 6]) < 1e-6, "smooth(0.5) = 0.5: half way");
    near(middle.fov, 40, 1e-9);
    assert.deepEqual(blend.player.cameraLayers.map(layer => [layer.shot.camera, Math.round(layer.weight * 1e6) / 1e6]), [["wide", 1], ["close", 0.5]]);
    // Continuity over the whole blend: the largest step between samples 1 ms apart.
    let largest = 0, largestAngle = 0;
    let previous = poseAt(blend, 1.9);
    for (let t = 1.901; t <= 3.1; t += 0.001) {
        const pose = poseAt(blend, t);
        largest = Math.max(largest, distance(pose.position, previous.position));
        largestAngle = Math.max(largestAngle, angleBetween(pose.forward, previous.forward));
        previous = pose;
    }
    assert.ok(largest < 0.02 && largestAngle < 0.01, `largest step ${largest} m, ${largestAngle} rad per ms`);
    // The same shots as a cut jump at 2.
    const cut = director([{ start: 0, camera: "wide" }, { start: 2, camera: "close" }]);
    assert.ok(distance(poseAt(cut, 1.999).position, poseAt(cut, 2).position) > 5);
});

test("chained blends: a blend that starts during another blends from the running blend (no jump)", () => {
    const d = director([{ start: 0, camera: "wide" }, { start: 2, camera: "close", blend: 2, ease: "linear" }, { start: 3, camera: "top", blend: 1, ease: "easeOut" }]);
    const before = poseAt(d, 2.9999), at = poseAt(d, 3);
    assert.ok(distance(before.position, at.position) < 1e-3, `${distance(before.position, at.position)}`);
    poseAt(d, 3.5);
    assert.deepEqual(d.player.cameraLayers.map(layer => layer.shot.camera), ["wide", "close", "top"]);
    // At 3.5: wide→close 75% linear, then towards top by easeOut(0.5) = 0.75.
    const mid = [0, 2, 10].map((v, k) => v + ([3, 1.5, 2][k] - v) * 0.75);
    const expected = mid.map((v, k) => v + ([-2, 8, 0][k] - v) * 0.75);
    assert.ok(distance(poseAt(d, 3.5).position, expected) < 1e-6);
    assert.ok(distance(poseAt(d, 4.2).position, [-2, 8, 0]) < 1e-6, "every blend done: the last shot's pose");
});

test("deterministic seek: any order of Seek gives the same camera and overlays as a linear scrub", () => {
    const extra = [
        { kind: "letterbox", aspect: 2.39, keys: [{ at: 0, value: 0 }, { at: 1, value: 1, ease: "easeOut" }, { at: 8, value: 1 }, { at: 9, value: 0 }] },
        { kind: "fade", color: [0, 0, 0], keys: [{ at: 0, value: 1 }, { at: 1.5, value: 0 }, { at: 9, value: 0 }, { at: 10, value: 1, color: [1, 1, 1] }] },
        { kind: "subtitle", cues: [{ start: 1, end: 3, text: "Where are we?", speaker: "Mira" }, { start: 3.5, end: 6, text: "Home." }] },
        // A shot node moved by a later track: cameras read their nodes after the transform tracks.
        { kind: "transform", target: "close", tracks: [{ property: "position", keys: [[1, [3, 1.5, 2]], [6, [0, 1.5, 4]]] }] },
    ];
    const shots = [{ start: 0, camera: "wide", fov: 60 }, { start: 2, camera: "close", blend: 1.5 }, { start: 5, camera: "top", fov: 35, blend: 0.8, ease: "easeInOut" }];
    const reference = director(shots, extra);
    const times = Array.from({ length: 41 }, (_, i) => i * 0.25);
    const state = d => JSON.stringify({ p: d.camera.position.map(v => v.toFixed(9)), t: d.camera.target.map(v => v.toFixed(9)), fov: d.camera.fov, o: d.player.overlay });
    const expected = times.map(t => { reference.player.Seek(t); return state(reference); });
    const scrub = director(shots, extra);
    const order = [...times.keys()].sort((a, b) => ((a * 7919) % 41) - ((b * 7919) % 41));
    for (const index of order) { scrub.player.Seek(times[index]); assert.equal(state(scrub), expected[index], `t=${times[index]}`); }
    // Playback in uneven frames reaches the same states as scrubbing.
    const play = director(shots, extra);
    play.player.Play();
    for (let i = 0; i < 37; i++) play.player.OnUpdate(0.073);
    reference.player.Seek(play.player.time);
    assert.equal(state(play), state(reference));
});

test("overlay tracks: letterbox amount, fade colour, subtitle cue with its fade", () => {
    const d = director([{ start: 0, camera: "wide" }], [
        { kind: "letterbox", aspect: 2.39, keys: [[0, 0], [1, 1]] },
        { kind: "fade", keys: [{ at: 0, value: 1, color: [0, 0, 0] }, { at: 2, value: 0 }, { at: 8, value: 0 }, { at: 10, value: 1, color: [1, 0.5, 0] }] },
        { kind: "subtitle", style: { size: 30 }, cues: [{ start: 1, end: 3, text: "Where are we?", speaker: "Mira", fade: 0.5 }, { start: 2.5, end: 4, text: "Shh." }] },
    ]);
    d.player.Seek(0);
    assert.deepEqual([d.player.overlay.letterbox, d.player.overlay.fade, d.player.overlay.subtitle], [0, 1, null]);
    d.player.Seek(0.5);
    near(d.player.overlay.letterbox, 0.5, 1e-9, "smooth by default");
    d.player.Seek(1.25);
    assert.deepEqual(d.player.overlay.subtitle && [d.player.overlay.subtitle.text, d.player.overlay.subtitle.speaker, d.player.overlay.subtitle.style.size], ["Where are we?", "Mira", 30]);
    near(d.player.overlay.subtitle.alpha, 0.5, 1e-9, "fading in over 0.5 s");
    d.player.Seek(2.75);
    assert.equal(d.player.overlay.subtitle.text, "Shh.", "the latest started cue wins");
    d.player.Seek(4.5);
    assert.equal(d.player.overlay.subtitle, null);
    d.player.Seek(9);
    near(d.player.overlay.fade, 0.5, 1e-9);
    assert.deepEqual(d.player.overlay.fadeColor.map(v => Math.round(v * 1e6) / 1e6), [0.5, 0.25, 0]);
    assert.ok(SequenceOverlayVisible(d.player.overlay));
    assert.ok(!SequenceOverlayVisible(SequenceOverlayState()));
    // The player draws on the level's UI screen (setting `overlays`, on by default).
    assert.ok(SceneComponents.Fields("SequencePlayer").some(field => field.key === "overlays" && field.default === true));
});

test("overlay drawing: letterbox bars to the target aspect, the fade over them, the subtitle panel and text", () => {
    const calls = [];
    const ctx = new Proxy({ canvas: { width: 1920, height: 1080 }, globalAlpha: 1 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (key === "measureText") return text => ({ width: String(text).length * 10 });
            return (...args) => calls.push([key, ...args]);
        },
        set(target, key, value) { if (key === "fillStyle") calls.push(["fillStyle", value]); target[key] = value; return true; },
    });
    const state = { ...SequenceOverlayState(), letterbox: 1, aspect: 2.39, fade: 0.25, subtitle: { text: "Home.", speaker: "", alpha: 1, style: {} } };
    const bar = LetterboxBar(state, 1920, 1080);
    near(bar, (1080 - 1920 / 2.39) / 2, 1e-9);
    DrawSequenceOverlay(ctx, state);
    const rects = calls.filter(call => call[0] === "fillRect").map(call => call.slice(1));
    assert.deepEqual(rects.slice(0, 2), [[0, 0, 1920, bar], [0, 1080 - bar, 1920, bar]], "bars top and bottom");
    assert.deepEqual(rects[2], [0, 0, 1920, 1080], "then the fade over everything");
    assert.ok(calls.some(call => call[0] === "fillStyle" && call[1] === "rgba(0, 0, 0, 0.25)"));
    const text = calls.find(call => call[0] === "fillText");
    assert.ok(text && text[1] === "Home." && text[3] < 1080 - bar, "the caption above the bottom bar");
    assert.equal(LetterboxBar({ ...state, aspect: 1.5 }, 1920, 1080), 0, "a screen wider than the aspect gets no bars");
    const none = [];
    DrawSequenceOverlay(new Proxy({ canvas: { width: 10, height: 10 } }, { get: (t, k) => (k in t ? t[k] : (...a) => none.push(k)) }), SequenceOverlayState());
    assert.deepEqual(none, [], "nothing drawn when nothing shows");
});

test("FollowShot keeps both: a blend's pose and the active shot's CameraLens overrides", async () => {
    const { CameraLens } = await import("../src/3d/index.js");
    const a = new Transform3D({ position: [0, 0, 10] }), b = new Transform3D({ position: [10, 0, 10] });
    const camera = new PerspectiveCamera({ fov: 50 });
    const lens = new CameraLens({ dof: "on", focusDistance: 3 });
    Level3D.FollowShot(camera, b, { camera: "b" }, { layers: [{ target: a, shot: { camera: "a" }, weight: 1 }, { target: b, shot: { camera: "b" }, weight: 0.5 }], lens });
    assert.ok(Math.abs(camera.position[0] - 5) < 1e-9, "half way");
    assert.equal(camera.dof.focusDistance, 3);
    Level3D.FollowShot(camera, a, { camera: "a" });
    assert.equal(camera.dof, null, "a shot without a lens clears it");
});
