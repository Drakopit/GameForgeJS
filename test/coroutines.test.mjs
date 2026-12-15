// ENG-01: component coroutines. `this.StartCoroutine(function* () { yield this.Wait(1); })` with
// Unity-style yield instructions, driven by the global scheduler that Engine / Game tick after
// Update and after each fixed step; paused while the component is disabled, the owner inactive or
// the game paused, stopped on detach / destroy, exceptions reported and contained.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.Image ??= class { };
const { Component, Coroutine, Coroutines, Level, createGame } = await import("../src/core/index.js");
const { GameObject } = await import("../src/2d/index.js");

const DT = 1 / 60;

/** Runs `n` frames of `dt` (scaled) and `realDt` (unscaled). */
function frames(n, dt = DT, realDt = dt) {
    for (let i = 0; i < n; i++) Coroutines.Update(dt, realDt);
}

/** Captures Logger output (it prints through console.log / console.dir). */
function captureLogs(body) {
    const log = console.log, dir = console.dir, lines = [];
    console.log = (...args) => lines.push(args.map(String).join(" "));
    console.dir = value => lines.push(String(value));
    try { return { result: body(), lines }; } finally { console.log = log; console.dir = dir; }
}

function entity(component, name = "Hero") {
    const owner = new GameObject();
    owner.name = name;
    owner.AddComponent(component);
    return owner;
}

test.afterEach(() => Coroutines.StopAll());

test("StartCoroutine: generator methods and generator functions see the component as this", () => {
    class Blinker extends Component {
        constructor() { super(); this.log = []; }
        *Loop(times) {
            for (let i = 0; i < times; i++) {
                this.log.push(`tick${i}`);
                yield this.Wait(0.5);
            }
            return "done";
        }
    }
    const blinker = new Blinker();
    entity(blinker);
    const handle = blinker.StartCoroutine(blinker.Loop(2));
    assert.ok(handle instanceof Coroutine);
    assert.deepEqual(blinker.log, ["tick0"], "runs synchronously to the first yield");
    frames(29);
    assert.deepEqual(blinker.log, ["tick0"]);
    frames(1);
    assert.deepEqual(blinker.log, ["tick0", "tick1"]);
    frames(30);
    assert.equal(handle.done, true);
    assert.equal(handle.isRunning, false);
    assert.equal(handle.result, "done");

    const other = new Blinker();
    entity(other);
    const fn = other.StartCoroutine(function* (label) { this.log.push(label); yield null; this.log.push("next"); }, "start");
    assert.deepEqual(other.log, ["start"]);
    frames(1);
    assert.deepEqual(other.log, ["start", "next"]);
    assert.equal(fn.done, true);

    const named = other.StartCoroutine("Loop", 1);
    assert.deepEqual(other.log.at(-1), "tick0");
    assert.equal(named.isRunning, true);
    assert.throws(() => other.StartCoroutine("Missing"), /no method "Missing"/);
    assert.throws(() => other.StartCoroutine(42), /generator/);
});

test("Wait is scaled game time, WaitRealtime is unscaled, WaitFrames counts frames", () => {
    const component = new Component();
    entity(component);
    const marks = [];
    component.StartCoroutine(function* () { yield this.Wait(1); marks.push("scaled"); });
    component.StartCoroutine(function* () { yield this.WaitRealtime(1); marks.push("real"); });
    component.StartCoroutine(function* () { yield this.WaitFrames(3); marks.push("frames"); });
    frames(3, DT / 2, DT); // timeScale 0.5
    assert.deepEqual(marks, ["frames"]);
    frames(57, DT / 2, DT);
    assert.deepEqual(marks, ["frames", "real"]);
    frames(60, DT / 2, DT);
    assert.deepEqual(marks, ["frames", "real", "scaled"]);
});

test("WaitForFixedUpdate resumes after the next fixed step; WaitUntil / WaitWhile poll with this", () => {
    class Door extends Component {
        constructor() { super(); this.open = false; this.log = []; }
    }
    const door = new Door();
    entity(door);
    door.StartCoroutine(function* () {
        yield this.WaitForFixedUpdate();
        this.log.push("fixed");
        yield this.WaitUntil(function () { return this.open; });
        this.log.push("opened");
        yield this.WaitWhile(() => this.open);
        this.log.push("closed");
    });
    frames(2);
    assert.deepEqual(door.log, []);
    Coroutines.FixedUpdate();
    assert.deepEqual(door.log, ["fixed"]);
    frames(3);
    door.open = true;
    assert.deepEqual(door.log, ["fixed"]);
    frames(1);
    assert.deepEqual(door.log, ["fixed", "opened"]);
    frames(2);
    door.open = false;
    frames(1);
    assert.deepEqual(door.log, ["fixed", "opened", "closed"]);
});

test("nested generators, other coroutines and promises", async () => {
    class Seq extends Component {
        *Child(value) { yield this.WaitFrames(2); return value * 2; }
    }
    const seq = new Seq();
    entity(seq);
    const log = [];
    const child = seq.StartCoroutine(seq.Child(5));
    let resolve;
    const pending = new Promise(r => { resolve = r; });
    const handle = seq.StartCoroutine(function* () {
        log.push(yield this.Child(1));     // nested generator, return value
        log.push(yield child);             // another coroutine's result
        log.push(yield pending);           // promise value
        try { yield Promise.reject(new Error("nope")); } catch (error) { log.push(error.message); }
        return "end";
    });
    frames(2);
    assert.deepEqual(log, [2, 10]);
    resolve("resolved");
    await pending;
    frames(1);
    assert.deepEqual(log, [2, 10, "resolved"]);
    await new Promise(r => setTimeout(r, 0));
    frames(1);
    assert.deepEqual(log, [2, 10, "resolved", "nope"]);
    assert.equal(await handle.promise, "end");
});

test("Stop, StopCoroutine and StopAllCoroutines run finally blocks; Stop works from inside", async () => {
    const component = new Component();
    entity(component);
    const log = [];
    const body = function* (name) { try { while (true) yield null; } finally { log.push(`${name} cleaned`); } };
    const a = component.StartCoroutine(body, "a");
    const b = component.StartCoroutine(body, "b");
    const c = component.StartCoroutine(body, "c");
    a.Stop();
    assert.equal(a.done, true);
    assert.equal(a.stopped, true);
    component.StopCoroutine(b);
    assert.deepEqual(log, ["a cleaned", "b cleaned"]);
    component.StopAllCoroutines();
    assert.deepEqual(log, ["a cleaned", "b cleaned", "c cleaned"]);
    assert.equal(c.done, true);
    assert.equal(await c.promise, undefined);

    let self;
    self = component.StartCoroutine(function* () {
        try { yield null; self.Stop(); yield null; log.push("unreachable"); } finally { log.push("self cleaned"); }
    });
    frames(3);
    assert.equal(self.done, true);
    assert.equal(log.at(-1), "self cleaned");
    assert.equal(Coroutines.count, 0);
});

test("pauses while the component is disabled, the owner inactive or the game paused", () => {
    const component = new Component();
    const owner = entity(component);
    let resumed = 0;
    component.StartCoroutine(function* () { yield this.Wait(0.5); resumed++; });
    const menu = component.StartCoroutine(function* () { yield this.WaitRealtime(0.5); resumed += 10; }).IgnorePause();
    assert.ok(menu instanceof Coroutine);

    frames(15);
    component.enabled = false;
    frames(60);
    assert.equal(resumed, 0, "disabled: nothing advances");
    component.enabled = true;
    owner.active = false;
    frames(60);
    assert.equal(resumed, 0, "inactive owner: nothing advances");
    owner.active = true;
    frames(60, 0, DT); // paused game (timeScale 0): only the IgnorePause coroutine advances
    assert.equal(resumed, 10);
    frames(15);
    assert.equal(resumed, 11);
});

test("stops on destroy and detach even when OnDestroy is overridden without super", () => {
    class NoSuper extends Component { OnDestroy() { } }
    const log = [];
    const body = function* (name) { try { while (true) yield null; } finally { log.push(name); } };

    const removed = new NoSuper();
    const owner = entity(removed);
    const h1 = removed.StartCoroutine(body, "removed");
    owner.RemoveComponent(removed);
    assert.equal(h1.done, true);

    const destroyed = new NoSuper();
    const owner2 = entity(destroyed);
    const h2 = destroyed.StartCoroutine(body, "destroyed");
    owner2.OnDestroy();
    assert.equal(h2.done, true);

    // A driver that only nulls the owner: the scheduler notices on the next frame.
    const orphan = new NoSuper();
    entity(orphan);
    const h3 = orphan.StartCoroutine(body, "orphan");
    orphan.owner = null;
    frames(1);
    assert.equal(h3.done, true);
    assert.deepEqual(log, ["removed", "destroyed", "orphan"]);
});

test("an exception is logged with the component name and does not stop other coroutines", async () => {
    class Turret extends Component { }
    const turret = new Turret();
    entity(turret, "TurretA");
    let ticks = 0;
    const healthy = turret.StartCoroutine(function* () { while (true) { ticks++; yield null; } });
    const broken = turret.StartCoroutine(function* () { yield null; throw new Error("boom"); });
    const rejection = broken.promise.catch(error => error.message);
    const { lines } = captureLogs(() => frames(3));
    assert.equal(broken.done, true);
    assert.equal(broken.error.message, "boom");
    assert.equal(await rejection, "boom");
    assert.ok(lines.some(line => line.includes('Coroutine in Turret on "TurretA" failed: boom')), lines.join("\n"));
    assert.equal(healthy.isRunning, true);
    assert.equal(ticks, 4);

    // A failing nested generator throws at the outer yield, where it can be caught.
    const caught = [];
    turret.StartCoroutine(function* () {
        try { yield (function* () { yield null; throw new Error("inner"); })(); } catch (error) { caught.push(error.message); }
    });
    frames(1);
    assert.deepEqual(caught, ["inner"]);
    // A throwing predicate fails only its coroutine.
    const pred = turret.StartCoroutine(function* () { yield this.WaitUntil(() => { throw new Error("pred"); }); });
    captureLogs(() => frames(1));
    assert.equal(pred.error.message, "pred");
});

test("steady state: the scheduler and the component list do not grow", () => {
    const component = new Component();
    entity(component);
    for (let i = 0; i < 100; i++) component.StartCoroutine(function* () { while (true) yield this.WaitForFixedUpdate(); });
    frames(10);
    assert.equal(Coroutines.count, 100);
    assert.equal(component._coroutines.length, 100);
    for (let i = 0; i < 10; i++) { Coroutines.FixedUpdate(); frames(1); }
    assert.equal(Coroutines.count, 100);
});

test("Unity sample: Update / FixedUpdate counters sampled once a second by a coroutine (Game loop)", async () => {
    class UpdateCounter extends Component {
        constructor() {
            super();
            this.updateCount = 0;
            this.fixedUpdateCount = 0;
            this.updatesPerSecond = 0;
            this.fixedUpdatesPerSecond = 0;
        }
        OnStart() { this.StartCoroutine(this.Loop()); }
        OnUpdate() { this.updateCount += 1; }
        OnFixedUpdate() { this.fixedUpdateCount += 1; }
        *Loop() {
            while (true) {
                yield this.Wait(1);
                this.updatesPerSecond = this.updateCount;
                this.fixedUpdatesPerSecond = this.fixedUpdateCount;
                this.updateCount = 0;
                this.fixedUpdateCount = 0;
            }
        }
    }
    const level = new Level();
    const counter = new UpdateCounter();
    level.AddEntity(entity(counter, "Counter"));
    const game = createGame({ levels: [level], requestFrame: () => 1, cancelFrame: () => { } });
    await game.start();
    // 120 Hz display, 60 Hz fixed step: 2.5 seconds of frames.
    let time = 0;
    game.frame(time);
    for (let i = 0; i < 300; i++) game.frame(time += 1000 / 120);
    assert.equal(counter.updatesPerSecond, 120);
    assert.ok(Math.abs(counter.fixedUpdatesPerSecond - 60) <= 1, String(counter.fixedUpdatesPerSecond));
    // Paused game (timeScale 0): the coroutine does not sample.
    game.timeScale = 0;
    const sampled = counter.updatesPerSecond;
    counter.updateCount = 0;
    for (let i = 0; i < 240; i++) game.frame(time += 1000 / 120);
    assert.equal(counter.updatesPerSecond, sampled);
    await game.dispose();
    assert.equal(Coroutines.count, 0, "level cleanup destroyed the entity and its coroutines");
});
