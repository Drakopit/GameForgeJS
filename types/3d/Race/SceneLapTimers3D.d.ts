/** One event a lap timer sent, as `SceneLapTimersSet.log` records it. @typedef {{ step: number, node: string, event: string, payload: Record<string, any> }} SceneLapTimerLogEntry */
/**
 * Path mode of one timer: the path, the node's inverse world matrix (world -> path space) and
 * where the racer's position is read.
 * @typedef {{ path: Path3D, inverse: Float64Array, racer: (() => number[]|null) }} LapTimerTrack
 */
/**
 * Starts a scene's `LapTimer` components. In `triggers` mode a timer listens to the `enter`
 * events its checkpoint `Trigger` nodes send (`systems.events`, the CAN-09 runtime); in `path`
 * mode it samples its racer's position along the `Path3D` node each fixed step. What a timer
 * reports goes to its own node as the events `checkpoint`, `lapCompleted`, `finished` and
 * `wrongWay`, where its `on` lists run. The timers of a scene rank each other (`position`).
 *
 * `Level3D.BuildFromScene` attaches it after the vehicles and adds it to the level *before*
 * the triggers, so each fixed step it advances the clocks first and the triggers' crossings of
 * that step are stamped with the step's time.
 *
 * @example
 * const laps = SceneLapTimers3D.Attach(scene, { events: systems.events, physics, target });
 * laps.Find("race").bestLap;
 */
export class SceneLapTimers3D {
    /** The components this attaches. */
    static COMPONENTS: readonly string[];
    /**
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} [options]
     * @param {SceneEvents|null} [options.events] - The scene's Event → Action runtime (checkpoint
     *   `enter`s come from it, the timers' events go to it).
     * @param {ScenePhysicsSet|null} [options.physics] - The scene's bodies (a path-mode racer's position).
     * @param {((node: Object) => any)|null} [options.target] - A node's runtime object (a racer without a body).
     * @param {boolean} [options.log] - Record every event sent in `log`.
     * @returns {SceneLapTimersSet}
     */
    static Attach(document: SceneDocument | any, { events, physics, target, log }?: {
        events?: SceneEvents | null;
        physics?: ScenePhysicsSet | null;
        target?: ((node: any) => any) | null;
        log?: boolean;
    }): SceneLapTimersSet;
}
/** The lap timers `SceneLapTimers3D.Attach` started (a level entity: it advances them each fixed step). */
export class SceneLapTimersSet {
    /**
     * Where a racer is along a path (t), or null when it is off the track: the closest point
     * within `range` of its last progress (anywhere on the first sample), farther than half the
     * width plus `margin` from the path counting as off.
     * @param {Path3D} path @param {LapTimer} timer @param {number[]} point - In the path's space.
     * @returns {number|null}
     */
    static Sample(path: Path3D, timer: LapTimer, point: number[]): number | null;
    /**
     * @param {{ events?: SceneEvents|null, log?: boolean }} [options]
     */
    constructor({ events, log }?: {
        events?: SceneEvents | null;
        log?: boolean;
    });
    name: string;
    events: SceneEvents;
    /** @type {LapTimer[]} In scene order. */
    timers: LapTimer[];
    /** @type {string[]} Node id of each timer. */
    nodes: string[];
    /** @type {(LapTimerTrack|null)[]} Path mode of each timer (null: triggers mode). */
    tracks: (LapTimerTrack | null)[];
    /** @type {Map<string, LapTimer>} */
    byId: Map<string, LapTimer>;
    /** @type {Map<string, LapTimer>} */
    byName: Map<string, LapTimer>;
    /** Fixed steps run. */
    steps: number;
    /** @type {SceneLapTimerLogEntry[]|null} Every event sent, in order (with `log: true`). */
    log: SceneLapTimerLogEntry[] | null;
    point: number[];
    /** @param {{ id: string, name?: string }} node @param {LapTimer} timer @param {LapTimerTrack|null} [track] */
    Add(node: {
        id: string;
        name?: string;
    }, timer: LapTimer, track?: LapTimerTrack | null): void;
    /** A node's timer (by id, else by name), or null. @param {string} id */
    Find(id: string): LapTimer;
    /** Whether the scene has any lap timer. */
    get active(): boolean;
    /** Sends a timer's events to its node. @param {string} node @param {LapTimerEvent[]} events */
    Send(node: string, events: LapTimerEvent[]): void;
    /**
     * One fixed step: every clock advances by `dt`, then each path-mode timer samples its racer
     * (scene order). Trigger-mode crossings arrive afterwards, from the triggers' step.
     * @param {number} dt
     */
    Step(dt: number): void;
    OnFixedUpdate(dt: any): void;
}
/**
 * One event a lap timer sent, as `SceneLapTimersSet.log` records it.
 */
export type SceneLapTimerLogEntry = {
    step: number;
    node: string;
    event: string;
    payload: Record<string, any>;
};
/**
 * Path mode of one timer: the path, the node's inverse world matrix (world -> path space) and
 * where the racer's position is read.
 */
export type LapTimerTrack = {
    path: Path3D;
    inverse: Float64Array;
    racer: (() => number[] | null);
};
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import type { SceneEvents } from "../../core/Scene/SceneEvents.js";
import type { ScenePhysicsSet } from "../Physics/ScenePhysics3D.js";
import { LapTimer } from "./LapTimer.js";
import type { LapTimerEvent } from "./LapTimer.js";
import { Path3D } from "../Path/Path3D.js";
