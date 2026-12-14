// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";

/** The scene component name (`node.components.LapTimer`). */
export const LAP_TIMER_COMPONENT = "LapTimer";

/** Where a `LapTimer`'s checkpoints come from: `Trigger` nodes, or sectors of a `Path3D`. */
export const LAP_TIMER_MODES = Object.freeze(["triggers", "path"]);

/** The events a `LapTimer` sends to its node, in the order they can be sent within a step. */
export const LAP_TIMER_EVENTS = Object.freeze(["checkpoint", "lapCompleted", "finished", "wrongWay"]);

/** How far (m) behind its best progress a racer on a path is said to drive the wrong way. */
const WRONG_WAY_DISTANCE = 5;

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);
/** @param {Record<string, any>} spec */
const output = spec => Object.freeze(spec);

/** What a `LapTimer` publishes (`SceneOutputs`): the race HUD binds to these. */
const OUTPUTS = Object.freeze([
    output({ key: "lap", type: "number", label: "Lap", description: "Lap being driven (0 before the start line; stays at the last lap after the finish).", min: 0, max: 10 }),
    output({ key: "laps", type: "number", label: "Laps", description: "Race length in laps (0: endless).", min: 0, max: 10 }),
    output({ key: "lapsCompleted", type: "number", label: "Laps completed", description: "Valid laps driven.", min: 0, max: 10 }),
    output({ key: "lapTime", type: "number", unit: "s", label: "Lap time", description: "Time of the lap being driven (game time).", min: 0, max: 120 }),
    output({ key: "lastLap", type: "number", unit: "s", label: "Last lap", description: "Time of the last completed lap (0: none yet).", min: 0, max: 120 }),
    output({ key: "bestLap", type: "number", unit: "s", label: "Best lap", description: "Best completed lap (0: none yet).", min: 0, max: 120 }),
    output({ key: "totalTime", type: "number", unit: "s", label: "Race time", description: "Time since the start line (stops at the finish).", min: 0, max: 600 }),
    output({ key: "checkpoint", type: "number", label: "Checkpoint", description: "Index of the last checkpoint passed in this lap (-1 before the start).", min: -1, max: 16 }),
    output({ key: "checkpoints", type: "number", label: "Checkpoints", description: "Checkpoints per lap (the start line included).", min: 1, max: 16 }),
    output({ key: "split", type: "number", unit: "s", label: "Split", description: "Lap time at the last checkpoint.", min: 0, max: 120 }),
    output({ key: "progress", type: "number", label: "Progress", description: "Laps driven, with the fraction of the current one (checkpoints, or the path).", min: 0, max: 10 }),
    output({ key: "position", type: "number", label: "Position", description: "Race position among the scene's lap timers (1 = leading).", min: 1, max: 8 }),
    output({ key: "finished", type: "boolean", label: "Finished", description: "The race's laps are done." }),
    output({ key: "wrongWay", type: "boolean", label: "Wrong way", description: "The racer drives back through the checkpoints (or along the path)." }),
    output({ key: "rejected", type: "number", label: "Rejected", description: "Checkpoints passed out of order and laps under `minLapTime` (shortcuts, wrong way).", min: 0, max: 100 }),
]);

/**
 * One event a `LapTimer` produced.
 * @typedef {{ event: "checkpoint"|"lapCompleted"|"finished"|"wrongWay", payload: Record<string, any> }} LapTimerEvent
 */

/**
 * The canonical `LapTimer` component (SC2-12): times a racer's laps over ordered checkpoints, in
 * game time (the fixed step), and publishes the race state for the HUD (`PropertyBinding`).
 *
 * ```json
 * { "id": "race", "type": "Node3D", "components": { "LapTimer": {
 *     "racer": "car", "checkpoints": ["start", "cp1", "cp2"], "laps": 3,
 *     "on": [{ "event": "lapCompleted", "action": "playAudio", "target": "chime" }] } } }
 * ```
 *
 * - **Checkpoints:** in `triggers` mode, `checkpoints` lists `Trigger` nodes in driving order, the
 *   first being the start / finish line; a checkpoint counts when the racer *enters* it. In `path`
 *   mode the racer's progress along a `Path3D` node (`path`; `Path3D.Closest` with a `near` / `range`
 *   window, so a self-crossing track cannot capture it) is cut into `sectors` equal sectors whose
 *   boundaries are the checkpoints, `t = 0` being the start line; the crossing instant is
 *   interpolated within the step.
 * - **Laps:** the clock starts when the racer first crosses the start line (a standing start is a
 *   car behind the line). Then every checkpoint must be passed in order; crossing the start line
 *   after the last one completes a lap: `lastLap`, `bestLap`, `lapsCompleted` and the events
 *   `checkpoint` then `lapCompleted` (`{ lap, time, best, racer }`); after `laps` laps (0:
 *   endless) `finished` (`{ time, best, racer }`) and the clock stops.
 * - **Shortcuts and the wrong way:** a checkpoint entered out of order does not count (it adds to
 *   `rejected`), so skipping one means no lap until the racer goes back for it. Entering the one
 *   before the last passed sets `wrongWay` (event `wrongWay`). A lap faster than `minLapTime` is
 *   rejected. On a path, progress stops while the racer is off the track (farther than half the
 *   path's width plus `margin` from it) and resumes only where it rejoins within `range` of
 *   where it left: cutting across the infield gains nothing.
 * - **Time:** `Step(dt)` adds the fixed step before the step's checkpoints are checked, so a
 *   crossing seen after physics step k happens at `k dt`: a lap time is exact to one step in
 *   `triggers` mode (a trigger sees a body at the step it overlaps), sub-step in `path` mode.
 *
 * Outputs (plain properties, `LapTimer.outputs`): `lap`, `laps`, `lapsCompleted`, `lapTime`,
 * `lastLap`, `bestLap`, `totalTime`, `checkpoint`, `checkpoints`, `split`, `progress`, `position`,
 * `finished`, `wrongWay`, `rejected`. `SceneLapTimers3D` runs the scene's lap timers.
 *
 * @example
 * const timer = new LapTimer({ checkpoints: ["start", "cp1"], laps: 2 });
 * timer.Step(1 / 60);
 * for (const { event, payload } of timer.Pass(0)) console.log(event, payload);
 */
export class LapTimer {
    /** The values a `LapTimer` publishes (plain properties; `SceneOutputs`, `PropertyBinding`). */
    static outputs = OUTPUTS;

    /**
     * The `LapTimer` component's fields, in the `SceneComponents` format (an editor's inspector),
     * the events it sends (what the node's `on` list can listen to) and its published `outputs`.
     */
    static schema = Object.freeze({
        label: "Lap Timer",
        events: LAP_TIMER_EVENTS,
        outputs: OUTPUTS,
        fields: Object.freeze([
            field({ key: "racer", type: "string", default: "", description: "Node id or name of the body timed; empty: the first body to cross the start line." }),
            field({ key: "mode", type: "select", options: LAP_TIMER_MODES, default: "triggers", description: "triggers: checkpoints are Trigger nodes; path: sectors of a Path3D node." }),
            field({ key: "checkpoints", type: "json", default: Object.freeze([]), description: "triggers mode: the Trigger node ids in driving order, the start / finish line first." }),
            field({ key: "path", type: "string", default: "", description: "path mode: the Path3D node the racer follows (t = 0 is the start line)." }),
            field({ key: "sectors", type: "number", min: 1, max: 64, step: 1, default: 4, description: "path mode: checkpoints per lap (equal sectors of the path)." }),
            field({ key: "margin", type: "number", min: 0, step: 0.5, default: 2, description: "path mode: how far outside the path's half width still counts as on the track.", unit: "m" }),
            field({ key: "range", type: "number", min: 0.1, step: 1, default: 30, description: "path mode: search window around the last progress (the longest cut that still counts).", unit: "m" }),
            field({ key: "laps", type: "number", min: 0, max: 1000, step: 1, default: 3, description: "Laps of the race (0: endless)." }),
            field({ key: "minLapTime", type: "number", min: 0, step: 0.5, default: 0, description: "A lap faster than this is rejected.", unit: "s" }),
        ]),
    });

    /** A `LapTimer` component's values over the schema defaults (checkpoints as a list of names). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        const resolved = SceneComponents.ResolveFields(LapTimer.schema.fields, values);
        const list = Array.isArray(resolved.checkpoints) ? resolved.checkpoints : String(resolved.checkpoints ?? "").split(",");
        resolved.checkpoints = list.map(name => String(name ?? "").trim()).filter(Boolean);
        resolved.sectors = Math.max(1, Math.round(resolved.sectors));
        resolved.laps = Math.max(0, Math.round(resolved.laps));
        return resolved;
    }

    /** Best progress on a path (laps), for `wrongWay`. */
    #best = -Infinity;
    /** Path progress at the previous step (laps, unwrapped), or null before the first sample. @type {number|null} */
    #s = null;
    /** Highest sector boundary crossed (path mode). */
    #boundary = 0;
    /** The last checkpoint entered, counted or not (-1: none). */
    #entered = -1;

    /**
     * @param {Record<string, any>} [values] - `LapTimer` component values.
     * @param {Object} [options]
     * @param {string} [options.name]
     * @param {number} [options.checkpoints] - Checkpoints per lap when `values.checkpoints` does not
     *   list them (code-driven timers; path mode uses `sectors`).
     */
    constructor(values = {}, { name = "LapTimer", checkpoints } = {}) {
        this.name = name;
        this.settings = LapTimer.Resolve(values);
        /** @type {string} The racer timed (`other` of the checkpoint events; locked at the start line when empty). */
        this.racer = this.settings.racer;
        /** Game time (s): the sum of `Step` dts. */
        this.time = 0;
        this.checkpoints = this.settings.mode === "path" ? this.settings.sectors : Math.max(1, checkpoints ?? this.settings.checkpoints.length);
        this.laps = this.settings.laps;
        /** @type {LapTimer[]} The timers ranked together for `position` (`SceneLapTimers3D` fills it). */
        this.group = [this];
        this.Reset();
    }

    /** Back to before the start line (the clock and the laps cleared). */
    Reset() {
        this.started = false;
        this.lap = 0;
        this.lapsCompleted = 0;
        this.lapTime = 0;
        this.lastLap = 0;
        this.bestLap = 0;
        this.totalTime = 0;
        this.checkpoint = -1;
        this.split = 0;
        this.finished = false;
        this.wrongWay = false;
        this.rejected = 0;
        /** Index of the checkpoint expected next. */
        this.next = 0;
        /** Game time the current lap started. */
        this.lapStart = 0;
        /** Game time the race started (the first start-line crossing). */
        this.raceStart = 0;
        /** Game time of the last checkpoint passed (ranks equal progress). */
        this.passedAt = 0;
        /** Fraction of the current lap driven on a path (0 in triggers mode). */
        this.fraction = 0;
        /** @type {number|null} Path mode: the racer's last on-track `t` (the centre of the next search window), null before the first sample. */
        this.lastT = null;
        this.#best = -Infinity;
        this.#s = null;
        this.#boundary = 0;
        this.#entered = -1;
    }

    /** Laps driven with the fraction of the current lap. */
    get progress() {
        if (!this.started) return 0;
        const sector = this.checkpoint < 0 ? 0 : this.checkpoint;
        return this.lapsCompleted + (this.settings.mode === "path" ? this.fraction : sector / this.checkpoints);
    }

    /** Race position among `group` (1 = leading): finished first by finish time, then by progress, then who got there first. */
    get position() {
        let position = 1;
        for (const other of this.group) if (other !== this && LapTimer.Ahead(other, this)) position++;
        return position;
    }

    /** Whether `a` is ahead of `b`. @param {LapTimer} a @param {LapTimer} b */
    static Ahead(a, b) {
        if (a.finished !== b.finished) return a.finished;
        if (a.finished) return a.totalTime < b.totalTime;
        const pa = a.progress, pb = b.progress;
        if (pa !== pb) return pa > pb;
        return a.started && b.started && a.passedAt < b.passedAt;
    }

    /**
     * Advances the clock by one fixed step (call it before the step's checkpoints are checked).
     * @param {number} dt
     */
    Step(dt) {
        this.time += dt;
        if (this.started && !this.finished) {
            this.lapTime = this.time - this.lapStart;
            this.totalTime = this.time - this.raceStart;
        }
    }

    /**
     * Whether `other` (a checkpoint event's body) is the racer; an unset racer is taken by the
     * first body to cross the start line.
     * @param {string} other @param {number} index - The checkpoint entered.
     */
    Accepts(other, index) {
        if (this.racer) return other === this.racer;
        if (index !== 0 || !other) return false;
        this.racer = other;
        return true;
    }

    /**
     * The racer passed checkpoint `index` (entered its trigger, or crossed its path boundary).
     * @param {number} index - 0 is the start / finish line.
     * @param {number} [time] - When (default: now; path mode passes the interpolated instant).
     * @returns {LapTimerEvent[]} The events, in order.
     */
    Pass(index, time = this.time) {
        /** @type {LapTimerEvent[]} */
        const events = [];
        if (this.finished || !Number.isInteger(index) || index < 0 || index >= this.checkpoints) return events;
        const n = this.checkpoints;
        if (!this.started) {
            if (index !== 0) return events;
            this.#entered = 0;
            this.started = true;
            this.lap = 1;
            this.lapStart = this.raceStart = this.passedAt = time;
            this.lapTime = this.time - time;
            this.totalTime = this.time - time;
            this.checkpoint = 0;
            this.split = 0;
            this.next = n > 1 ? 1 : 0;
            events.push({ event: "checkpoint", payload: { index: 0, lap: 1, split: 0, racer: this.racer } });
            return events;
        }
        const previous = this.#entered;
        this.#entered = index;
        if (index !== this.next) {
            // Back over the checkpoint just passed: nothing. From it straight to the one before: the wrong way.
            if (index === this.checkpoint) return events;
            this.rejected++;
            if (n > 2 && index === (this.checkpoint - 1 + n) % n && previous === this.checkpoint && !this.wrongWay) {
                this.wrongWay = true;
                events.push({ event: "wrongWay", payload: { index, expected: this.next, racer: this.racer } });
            }
            return events;
        }
        this.wrongWay = false;
        const split = time - this.lapStart;
        if (index === 0) {
            if (split < this.settings.minLapTime) { this.rejected++; return events; }
            this.lastLap = split;
            this.bestLap = this.bestLap > 0 ? Math.min(this.bestLap, split) : split;
            this.lapsCompleted++;
            this.checkpoint = 0;
            this.split = split;
            this.passedAt = time;
            this.next = n > 1 ? 1 : 0;
            events.push({ event: "checkpoint", payload: { index: 0, lap: this.lap, split, racer: this.racer } });
            events.push({ event: "lapCompleted", payload: { lap: this.lapsCompleted, time: split, best: this.bestLap, racer: this.racer } });
            if (this.laps > 0 && this.lapsCompleted >= this.laps) {
                this.finished = true;
                this.totalTime = time - this.raceStart;
                this.lapTime = split;
                events.push({ event: "finished", payload: { time: this.totalTime, best: this.bestLap, racer: this.racer } });
            } else {
                this.lap++;
                this.lapStart = time;
                this.lapTime = this.time - time;
            }
            return events;
        }
        this.checkpoint = index;
        this.split = split;
        this.passedAt = time;
        this.next = (index + 1) % n;
        events.push({ event: "checkpoint", payload: { index, lap: this.lap, split, racer: this.racer } });
        return events;
    }

    /**
     * Path mode: the racer's position along the path at the end of this step (`t`, 0..1 from
     * `Path3D.Closest`), or `null` when it is off the track (progress holds). Sector boundaries
     * crossed forward since the last step are passed in order, at the instant interpolated
     * between the two samples.
     * @param {number|null} t
     * @param {Object} [options]
     * @param {number} [options.dt] - The step's length (for the interpolation; default: no interpolation).
     * @param {number} [options.length] - The path's length (m), for `wrongWay`.
     * @returns {LapTimerEvent[]}
     */
    Track(t, { dt = 0, length = 0 } = {}) {
        /** @type {LapTimerEvent[]} */
        const events = [];
        if (t === null || !Number.isFinite(t)) return events;
        const n = this.checkpoints;
        if (this.#s === null) {
            // The first sample: just behind the start line counts as before it.
            this.#s = t >= 0.5 ? t - 1 : t;
            this.#best = this.#s;
            this.#boundary = Math.floor(this.#s * n);
            this.#fraction();
            return events;
        }
        const previous = this.#s;
        let delta = t - (previous - Math.floor(previous));
        delta -= Math.round(delta);
        const s = previous + delta;
        this.#s = s;
        if (s > this.#best) this.#best = s;
        const behind = length > 0 ? (this.#best - s) * length > WRONG_WAY_DISTANCE : false;
        if (behind && !this.wrongWay && this.started && !this.finished) events.push({ event: "wrongWay", payload: { racer: this.racer } });
        this.wrongWay = behind;
        while (Math.floor(s * n) > this.#boundary) {
            this.#boundary++;
            const at = this.#boundary / n;
            const f = delta > 0 ? (at - previous) / delta : 1;
            const when = this.time - dt * (1 - Math.min(1, Math.max(0, f)));
            const index = ((this.#boundary % n) + n) % n;
            events.push(...this.Pass(index, when));
        }
        this.#fraction();
        return events;
    }

    /** The fraction of the current lap on a path. */
    #fraction() {
        const s = this.#s ?? 0;
        this.fraction = this.started ? Math.min(1, Math.max(0, s - Math.floor(s))) : 0;
    }
}
