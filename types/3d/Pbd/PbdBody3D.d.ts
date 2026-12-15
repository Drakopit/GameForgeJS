/** @param {Record<string, any>} spec */
export function pbdField(spec: Record<string, any>): Readonly<Record<string, any>>;
/**
 * The schema fields every PBD component shares (solver, wind, collisions, debug), after its own.
 * @type {readonly any[]}
 */
export const PBD_COMMON_FIELDS: readonly any[];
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
    constructor(settings: Record<string, any>, { world, scene, solver }?: {
        world?: PhysicsWorld3D | null;
        scene?: any;
        solver?: any;
    });
    settings: Record<string, any>;
    world: PhysicsWorld3D;
    scene: any;
    /** The simulation. */
    solver: PbdSolver;
    /** The colliders it collides with. */
    colliders: PbdColliders3D;
    /** @type {Array<() => void>} Run before each fixed step (targets, colliders). */
    beforeStep: Array<() => void>;
    /** @type {Array<() => void>} Run after each fixed step. */
    afterStep: Array<() => void>;
    /** Whether a fixed step ran since the last `Sync`. */
    dirty: boolean;
    /** @type {any} The debug draw mesh (`PbdDebugMesh3D`), when `debug` is on. */
    debugMesh: any;
    /** Whether the body is simulated. */
    enabled: boolean;
    /** The scene's wind (Environment state or `scene.wind`) times `windInfluence`, plus the body's own. */
    UpdateWind(): void;
    /**
     * Advances the simulation by `dt` (whole fixed steps of the solver's `fixedStep`).
     * @param {number} dt
     * @returns {number} Fixed steps run.
     */
    Step(dt: number): number;
    /**
     * Level entity hook: steps at the engine's fixed rate (1/60 s: one solver step each), then
     * writes the render meshes.
     * @param {number} dt
     */
    OnFixedUpdate(dt: number): void;
    /** Writes the render meshes (subclasses). */
    Sync(): void;
    #private;
}
import type { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
import { PbdSolver } from "../../core/Pbd/PbdSolver.js";
import { PbdColliders3D } from "./PbdColliders3D.js";
