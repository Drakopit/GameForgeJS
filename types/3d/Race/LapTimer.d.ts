/** The scene component name (`node.components.LapTimer`). */
export const LAP_TIMER_COMPONENT: "LapTimer";
/** Where a `LapTimer`'s checkpoints come from: `Trigger` nodes, or sectors of a `Path3D`. */
export const LAP_TIMER_MODES: readonly string[];
/** The events a `LapTimer` sends to its node, in the order they can be sent within a step. */
export const LAP_TIMER_EVENTS: readonly string[];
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
    static outputs: readonly Readonly<Record<string, any>>[];
    /**
     * The `LapTimer` component's fields, in the `SceneComponents` format (an editor's inspector),
     * the events it sends (what the node's `on` list can listen to) and its published `outputs`.
     */
    static schema: Readonly<{
        label: "Lap Timer";
        events: readonly string[];
        outputs: readonly Readonly<Record<string, any>>[];
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `LapTimer` component's values over the schema defaults (checkpoints as a list of names). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /** Whether `a` is ahead of `b`. @param {LapTimer} a @param {LapTimer} b */
    static Ahead(a: LapTimer, b: LapTimer): boolean;
    /**
     * @param {Record<string, any>} [values] - `LapTimer` component values.
     * @param {Object} [options]
     * @param {string} [options.name]
     * @param {number} [options.checkpoints] - Checkpoints per lap when `values.checkpoints` does not
     *   list them (code-driven timers; path mode uses `sectors`).
     */
    constructor(values?: Record<string, any>, { name, checkpoints }?: {
        name?: string;
        checkpoints?: number;
    });
    name: string;
    settings: any;
    /** @type {string} The racer timed (`other` of the checkpoint events; locked at the start line when empty). */
    racer: string;
    /** Game time (s): the sum of `Step` dts. */
    time: number;
    checkpoints: any;
    laps: any;
    /** @type {LapTimer[]} The timers ranked together for `position` (`SceneLapTimers3D` fills it). */
    group: LapTimer[];
    /** Back to before the start line (the clock and the laps cleared). */
    Reset(): void;
    started: boolean;
    lap: number;
    lapsCompleted: number;
    lapTime: number;
    lastLap: number;
    bestLap: any;
    totalTime: number;
    checkpoint: number;
    split: number;
    finished: boolean;
    wrongWay: boolean;
    rejected: number;
    /** Index of the checkpoint expected next. */
    next: any;
    /** Game time the current lap started. */
    lapStart: number;
    /** Game time the race started (the first start-line crossing). */
    raceStart: number;
    /** Game time of the last checkpoint passed (ranks equal progress). */
    passedAt: number;
    /** Fraction of the current lap driven on a path (0 in triggers mode). */
    fraction: number;
    /** @type {number|null} Path mode: the racer's last on-track `t` (the centre of the next search window), null before the first sample. */
    lastT: number | null;
    /** Laps driven with the fraction of the current lap. */
    get progress(): number;
    /** Race position among `group` (1 = leading): finished first by finish time, then by progress, then who got there first. */
    get position(): number;
    /**
     * Advances the clock by one fixed step (call it before the step's checkpoints are checked).
     * @param {number} dt
     */
    Step(dt: number): void;
    /**
     * Whether `other` (a checkpoint event's body) is the racer; an unset racer is taken by the
     * first body to cross the start line.
     * @param {string} other @param {number} index - The checkpoint entered.
     */
    Accepts(other: string, index: number): boolean;
    /**
     * The racer passed checkpoint `index` (entered its trigger, or crossed its path boundary).
     * @param {number} index - 0 is the start / finish line.
     * @param {number} [time] - When (default: now; path mode passes the interpolated instant).
     * @returns {LapTimerEvent[]} The events, in order.
     */
    Pass(index: number, time?: number): LapTimerEvent[];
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
    Track(t: number | null, { dt, length }?: {
        dt?: number;
        length?: number;
    }): LapTimerEvent[];
    #private;
}
/**
 * One event a `LapTimer` produced.
 */
export type LapTimerEvent = {
    event: "checkpoint" | "lapCompleted" | "finished" | "wrongWay";
    payload: Record<string, any>;
};
