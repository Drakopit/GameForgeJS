// @ts-check
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { Path3D, PATH_COMPONENT } from "../Path/Path3D.js";
import { ScenePhysics3D } from "../Physics/ScenePhysics3D.js";
import { TRIGGER_COMPONENT } from "../Physics/Trigger.js";
import { LapTimer, LAP_TIMER_COMPONENT } from "./LapTimer.js";
/** @import { SceneEvents } from "../../core/Scene/SceneEvents.js" */
/** @import { ScenePhysicsSet } from "../Physics/ScenePhysics3D.js" */
/** @import { LapTimerEvent } from "./LapTimer.js" */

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
    static COMPONENTS = Object.freeze([LAP_TIMER_COMPONENT]);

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
    static Attach(document, { events = null, physics = null, target = null, log = false } = {}) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        const set = new SceneLapTimersSet({ events, log });
        const find = id => doc.Node(id) ?? doc.nodes.find(node => node.name === id) ?? null;
        const label = node => node.name ?? node.id;
        for (const node of doc.Nodes()) {
            const values = doc.Components(node)[LAP_TIMER_COMPONENT];
            if (!values) continue;
            const settings = LapTimer.Resolve(values);
            const racerNode = settings.racer ? find(settings.racer) : null;
            if (settings.racer && !racerNode) console.warn(`SceneLapTimers3D: LapTimer "${label(node)}" times "${settings.racer}", which is not a node of the scene.`);
            /** @type {LapTimerTrack|null} */
            let track = null;
            let checkpoints = [];
            if (settings.mode === "path") {
                const pathNode = settings.path ? find(settings.path) : null;
                const values = pathNode ? doc.Components(pathNode)[PATH_COMPONENT] : null;
                if (!pathNode || !values) { console.warn(`SceneLapTimers3D: LapTimer "${label(node)}" needs \`path\`: a Path3D node (got "${settings.path}").`); continue; }
                if (!racerNode) { console.warn(`SceneLapTimers3D: LapTimer "${label(node)}" in path mode needs a \`racer\` node.`); continue; }
                const path = new Path3D({ ...values, name: label(pathNode) });
                const inverse = /** @type {Float64Array} */ (Mat4.invert(new Float64Array(16), doc.WorldMatrix(pathNode)));
                track = { path, inverse, racer: SceneLapTimers3D.#positionOf(racerNode, { physics, target, doc }) };
            } else {
                checkpoints = settings.checkpoints.map(name => find(name));
                const missing = settings.checkpoints.filter((name, index) => !checkpoints[index] || !doc.Components(checkpoints[index])[TRIGGER_COMPONENT]);
                if (missing.length) console.warn(`SceneLapTimers3D: LapTimer "${label(node)}": checkpoints ${missing.map(name => JSON.stringify(name)).join(", ")} are not Trigger nodes; they never count.`);
                if (!settings.checkpoints.length) console.warn(`SceneLapTimers3D: LapTimer "${label(node)}" lists no checkpoints.`);
            }
            const timer = new LapTimer({ ...values, racer: racerNode?.id ?? "" }, { name: label(node) });
            set.Add(node, timer, track);
            checkpoints.forEach((checkpoint, index) => {
                if (!checkpoint || !events) return;
                events.On(checkpoint.id, "enter", ({ payload }) => {
                    if (timer.Accepts(String(payload.other ?? ""), index)) set.Send(node.id, timer.Pass(index));
                });
            });
        }
        for (const timer of set.timers) timer.group = set.timers;
        return set;
    }

    /** Reads a racer node's world position (its body's transform, else its runtime object, else its scene position). */
    static #positionOf(node, { physics, target, doc }) {
        const transform = physics?.Find(node.id)?.object?.transform ?? ScenePhysics3D.Placement(target?.(node))?.transform ?? null;
        if (!transform) {
            const fixed = doc.WorldPosition(node);
            return () => fixed;
        }
        const matrix = new Float64Array(16), point = [0, 0, 0];
        return () => {
            if (!transform.parent || typeof transform.GetMatrix !== "function") return transform.position;
            transform.GetMatrix(matrix);
            point[0] = matrix[12]; point[1] = matrix[13]; point[2] = matrix[14];
            return point;
        };
    }
}

/** The lap timers `SceneLapTimers3D.Attach` started (a level entity: it advances them each fixed step). */
export class SceneLapTimersSet {
    /**
     * @param {{ events?: SceneEvents|null, log?: boolean }} [options]
     */
    constructor({ events = null, log = false } = {}) {
        this.name = "lapTimers";
        this.events = events;
        /** @type {LapTimer[]} In scene order. */
        this.timers = [];
        /** @type {string[]} Node id of each timer. */
        this.nodes = [];
        /** @type {(LapTimerTrack|null)[]} Path mode of each timer (null: triggers mode). */
        this.tracks = [];
        /** @type {Map<string, LapTimer>} */
        this.byId = new Map();
        /** @type {Map<string, LapTimer>} */
        this.byName = new Map();
        /** Fixed steps run. */
        this.steps = 0;
        /** @type {SceneLapTimerLogEntry[]|null} Every event sent, in order (with `log: true`). */
        this.log = log ? [] : null;
        this.point = [0, 0, 0];
    }

    /** @param {{ id: string, name?: string }} node @param {LapTimer} timer @param {LapTimerTrack|null} [track] */
    Add(node, timer, track = null) {
        this.timers.push(timer);
        this.nodes.push(node.id);
        this.tracks.push(track);
        this.byId.set(node.id, timer);
        if (node.name && !this.byName.has(node.name)) this.byName.set(node.name, timer);
    }

    /** A node's timer (by id, else by name), or null. @param {string} id */
    Find(id) {
        return this.byId.get(id) ?? this.byName.get(id) ?? null;
    }

    /** Whether the scene has any lap timer. */
    get active() {
        return this.timers.length > 0;
    }

    /** Sends a timer's events to its node. @param {string} node @param {LapTimerEvent[]} events */
    Send(node, events) {
        for (const { event, payload } of events) {
            this.log?.push({ step: this.steps, node, event, payload });
            this.events?.Emit(node, event, payload);
        }
    }

    /**
     * One fixed step: every clock advances by `dt`, then each path-mode timer samples its racer
     * (scene order). Trigger-mode crossings arrive afterwards, from the triggers' step.
     * @param {number} dt
     */
    Step(dt) {
        this.steps++;
        for (const timer of this.timers) timer.Step(dt);
        for (let index = 0; index < this.timers.length; index++) {
            const track = this.tracks[index];
            if (!track) continue;
            const timer = this.timers[index];
            const world = track.racer();
            if (!world) continue;
            const m = track.inverse, p = this.point;
            p[0] = m[0] * world[0] + m[4] * world[1] + m[8] * world[2] + m[12];
            p[1] = m[1] * world[0] + m[5] * world[1] + m[9] * world[2] + m[13];
            p[2] = m[2] * world[0] + m[6] * world[1] + m[10] * world[2] + m[14];
            this.Send(this.nodes[index], timer.Track(SceneLapTimersSet.Sample(track.path, timer, p), { dt, length: track.path.Length() }));
        }
    }

    /**
     * Where a racer is along a path (t), or null when it is off the track: the closest point
     * within `range` of its last progress (anywhere on the first sample), farther than half the
     * width plus `margin` from the path counting as off.
     * @param {Path3D} path @param {LapTimer} timer @param {number[]} point - In the path's space.
     * @returns {number|null}
     */
    static Sample(path, timer, point) {
        const near = timer.lastT;
        const closest = near === null ? path.Closest(point) : path.Closest(point, { near, range: timer.settings.range });
        if (closest.gap > path.WidthAt(closest.t) / 2 + timer.settings.margin) return null;
        timer.lastT = closest.t;
        return closest.t;
    }

    OnFixedUpdate(dt) {
        this.Step(dt);
    }
}
