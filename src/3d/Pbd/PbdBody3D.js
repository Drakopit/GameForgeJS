import { PbdSolver } from "../../core/Pbd/PbdSolver.js";
import { PbdColliders3D } from "./PbdColliders3D.js";
/** @import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js" */

/** @param {Record<string, any>} spec */
export const pbdField = spec => Object.freeze(spec);

/**
 * The schema fields every PBD component shares (solver, wind, collisions, debug), after its own.
 * @type {readonly any[]}
 */
export const PBD_COMMON_FIELDS = Object.freeze([
    pbdField({ key: "substeps", type: "number", min: 1, max: 32, step: 1, default: 8, description: "Substeps per fixed step (1/60 s): more is stiffer and more accurate, and costs more." }),
    pbdField({ key: "iterations", type: "number", min: 1, max: 8, step: 1, default: 1, description: "Constraint passes per substep." }),
    pbdField({ key: "damping", type: "number", min: 0, max: 10, step: 0.01, default: 0.1, unit: "1/s", description: "Share of the velocity lost per second." }),
    pbdField({ key: "gravityScale", type: "number", min: -10, max: 10, step: 0.1, default: 1, description: "Multiplier of the physics world's gravity (−9.81 m/s² without one)." }),
    pbdField({ key: "windInfluence", type: "number", min: 0, max: 50, step: 0.1, default: 8, unit: "m/s", description: "Wind speed per unit of the scene's wind strength (Environment `atmosphere.wind` or `settings.wind`)." }),
    pbdField({ key: "wind", type: "vec3", default: [0, 0, 0], unit: "m/s", description: "Extra wind of this body (added to the scene's)." }),
    pbdField({ key: "gust", type: "number", min: 0, max: 2, step: 0.01, default: 0.3, description: "Gust strength: share of the wind that comes and goes in waves (plus the scene's gust)." }),
    pbdField({ key: "drag", type: "number", min: 0, max: 20, step: 0.01, default: 0.05, unit: "1/s", description: "Air drag of each particle towards the wind velocity." }),
    pbdField({ key: "collide", type: "boolean", default: true, description: "Collide with the physics world's colliders (spheres, capsules, boxes, hulls, meshes, terrain)." }),
    pbdField({ key: "collisionMask", type: "number", min: 0, max: 4294967295, step: 1, default: 4294967295, description: "Collider layers it collides with (bit n = layer n)." }),
    pbdField({ key: "friction", type: "number", min: 0, max: 2, step: 0.01, default: 0.4, description: "Friction against colliders (geometric mean with each collider's)." }),
    pbdField({ key: "seed", type: "number", min: 0, max: 1000000, step: 1, default: 1, description: "Seed of the gust phases (and of random hair placement): the same seed, the same motion." }),
    pbdField({ key: "offscreenSleep", type: "number", min: 0, max: 60, step: 0.1, default: 0.5, unit: "s", description: "Stop simulating after the body has been out of the camera's view this long (0: always simulate). It resumes where it stopped when it comes back into view." }),
    pbdField({ key: "simulationDistance", type: "number", min: 0, max: 100000, step: 1, default: 0, unit: "m", description: "Stop simulating while the body is farther than this from the camera, along the view (0: any distance)." }),
    pbdField({ key: "debug", type: "boolean", default: false, description: "Draw the constraints (stretch white, shear cyan, bend yellow, attachments red, tethers magenta)." }),
]);

/**
 * What every PBD component (`Cloth3D`, `Rope3D`, `HairStrands`) does around its `PbdSolver`:
 * scene wind, the physics world's colliders, fixed-step stepping and the debug draw.
 */
export class PbdBody3D {
    /**
     * @param {Record<string, any>} settings - Resolved component values (with the common fields).
     * @param {Object} options
     * @param {PhysicsWorld3D|null} [options.world] - Gravity and colliders.
     * @param {any} [options.scene] - Wind source (`environment.state.wind` or `wind`).
     * @param {Object} [options.solver] - Extra `PbdSolver` options.
     */
    constructor(settings, { world = null, scene = null, solver = {} } = {}) {
        this.settings = settings;
        this.world = world;
        this.scene = scene;
        const g = world?.gravity ?? [0, -9.81, 0], k = settings.gravityScale ?? 1;
        /** The simulation. */
        this.solver = new PbdSolver({
            gravity: [g[0] * k, g[1] * k, g[2] * k], substeps: settings.substeps, iterations: settings.iterations,
            damping: settings.damping, drag: settings.drag, friction: settings.friction, seed: settings.seed, ...solver,
        });
        /** The colliders it collides with. */
        this.colliders = new PbdColliders3D(this.solver, { world: settings.collide ? world : null, mask: settings.collisionMask });
        /** @type {Array<() => void>} Run before each fixed step (targets, colliders). */
        this.beforeStep = [];
        this.solver.beforeStep = () => {
            this.UpdateWind();
            this.colliders.Update();
            for (const callback of this.beforeStep) callback();
            this.#Spread();
        };
        /** @type {Array<() => void>} Run after each fixed step. */
        this.afterStep = [];
        this.solver.afterStep = () => {
            this.#frame[0]++;
            for (const callback of this.afterStep) callback();
        };
        /** Whether a fixed step ran since the last `Sync`. */
        this.dirty = true;
        /** @type {any} The debug draw mesh (`PbdDebugMesh3D`), when `debug` is on. */
        this.debugMesh = null;
        /** Whether the body is simulated. */
        this.enabled = true;
        /** MF-03: whether the body is asleep (out of view or beyond `simulationDistance`; see `Awake`). */
        this.asleep = false;
    }

    /**
     * MF-03: whether the body should simulate now, from what the renderer's main view saw of its
     * mesh (`Mesh.testedAt` / `visibleAt` / `viewDepth`, see `RenderQueue3D.Build`): not while it
     * has been out of view for `offscreenSleep` seconds, nor beyond `simulationDistance`. Without
     * a renderer that reports views (none yet, the editor's static preview, WebGPU) it always
     * simulates. Waking up forgets the velocities and the anchors' previous places (no jump from
     * where the body fell asleep).
     * @returns {boolean}
     */
    Awake() {
        const mesh = this.mesh, s = this.settings;
        let asleep = false;
        if (mesh && Number.isFinite(mesh.testedAt)) {
            const sleep = (Number(s.offscreenSleep) || 0) * 1000, far = Number(s.simulationDistance) || 0;
            if (sleep > 0 && mesh.testedAt - mesh.visibleAt > sleep) asleep = true;
            else if (far > 0 && mesh.visibleAt === mesh.testedAt && mesh.viewDepth > far) asleep = true;
        }
        if (this.asleep && !asleep) this.solver.Teleport();
        this.asleep = asleep;
        return !asleep;
    }

    /** The scene's wind (Environment state or `scene.wind`) times `windInfluence`, plus the body's own. */
    UpdateWind() {
        const s = this.settings, W = this.solver.wind, own = s.wind ?? [0, 0, 0], scene = this.scene;
        let x = 0, z = 0, gust = 0;
        const state = scene?.environment?.state;
        if (state?.wind) { x = state.wind[0]; z = state.wind[2]; gust = state.wind[3] ?? 0; }
        else if (scene?.wind) {
            const d = Array.isArray(scene.wind.direction) ? scene.wind.direction : [1, 0];
            const l = Math.hypot(Number(d[0]) || 0, Number(d[1]) || 0) || 1, strength = Number(scene.wind.strength) || 0;
            x = ((Number(d[0]) || 0) / l) * strength; z = ((Number(d[1]) || 0) / l) * strength; gust = Number(scene.wind.gust) || 0;
        }
        const k = s.windInfluence ?? 0;
        W[0] = x * k + (own[0] ?? 0); W[1] = own[1] ?? 0; W[2] = z * k + (own[2] ?? 0);
        this.solver.gust = (s.gust ?? 0) + gust;
    }

    /** [fixed step of this frame, fixed steps this frame]. */
    #frame = new Int32Array(2);
    /** Attachment targets and collider poses at the start of the frame. */
    #startTargets = new Float64Array(0);
    #startShapes = new Float64Array(0);

    /**
     * A frame that runs several fixed steps (a low frame rate) moves its anchors and colliders
     * once, from where they were to where they are: each fixed step takes its share of the way
     * (step j of n reaches (j + 1) / n), as if the frame's motion had been spread over its steps,
     * instead of the whole jump in the first step (which a fast collider could tunnel through).
     */
    #Spread() {
        const [index, count] = this.#frame;
        if (count < 2) return;
        const solver = this.solver, C = solver.colliders, A = solver.attachmentCount * 3, K = C.count * C.constructor.STRIDE;
        if (index === 0) {
            if (this.#startTargets.length < A) this.#startTargets = new Float64Array(A);
            if (this.#startShapes.length < K) this.#startShapes = new Float64Array(K);
            this.#startTargets.set(solver.aPrev.subarray(0, A));
            this.#startShapes.set(C.prev.subarray(0, K));
        }
        const f = (index + 1) / count, a0 = this.#startTargets, s0 = this.#startShapes, T = solver.aTarget, P = C.params;
        for (let k = 0; k < A; k++) T[k] = a0[k] + (T[k] - a0[k]) * f;
        for (let k = 0; k < K; k++) P[k] = s0[k] + (P[k] - s0[k]) * f;
    }

    /**
     * Advances the simulation by `dt` (whole fixed steps of the solver's `fixedStep`).
     * @param {number} dt
     * @returns {number} Fixed steps run.
     */
    Step(dt) {
        if (!this.enabled || !this.Awake()) return 0;
        const solver = this.solver, h = solver.fixedStep;
        // The fixed steps this call will run (as PbdSolver.Step counts them).
        let time = solver.accumulator + (Number(dt) > 0 ? Number(dt) : 0), count = 0;
        while (time >= h * (1 - 1e-9) && count < solver.maxSteps) { time -= h; count++; }
        this.#frame[0] = 0; this.#frame[1] = count;
        const steps = solver.Step(dt);
        if (steps) this.dirty = true;
        return steps;
    }

    /**
     * Level entity hook: steps at the engine's fixed rate (1/60 s: one solver step each).
     * @param {number} dt
     */
    OnFixedUpdate(dt) {
        this.Step(dt);
    }

    /** Level entity hook, once per frame after its fixed steps: writes the render meshes if a step ran. */
    OnLateUpdate() {
        if (this.dirty) this.Sync();
    }

    /** Writes the render meshes (subclasses). */
    Sync() {
        this.dirty = false;
    }
}
