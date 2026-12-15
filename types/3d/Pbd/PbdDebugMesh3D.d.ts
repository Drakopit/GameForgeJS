/** Colours of the constraint kinds: stretch, shear, bend, attachment, tether. */
export const PBD_DEBUG_COLORS: readonly number[][];
/**
 * Debug draw of a `PbdSolver`'s constraints (PHY-01): one unlit mesh per constraint kind (stretch
 * white, shear cyan, bend yellow, attachments red, tethers magenta), each segment a thin cross of
 * two quads, rewritten by `Update` (no allocation after the first call). Broken constraints
 * collapse to nothing.
 *
 * @example
 * const debug = new PbdDebugMesh3D(cloth.solver);
 * debug.meshes.forEach(mesh => scene.Add(mesh));
 * debug.Update();
 */
export class PbdDebugMesh3D {
    /**
     * @param {PbdSolver} solver
     * @param {Object} [options]
     * @param {number} [options.width=0.004] - Line width (m).
     * @param {number[]} [options.kinds=[0,1,2,3,4]] - Kinds drawn.
     */
    constructor(solver: PbdSolver, { width, kinds }?: {
        width?: number;
        kinds?: number[];
    });
    solver: PbdSolver;
    width: number;
    segments: {
        points: Float32Array;
        kinds: Uint8Array;
        strain: Float32Array;
        count: number;
    };
    /** @type {Mesh[]} */
    meshes: Mesh[];
    /** @type {Array<{ mesh: Mesh, kind: number, capacity: number }>} */
    layers: Array<{
        mesh: Mesh;
        kind: number;
        capacity: number;
    }>;
    /** Rewrites the segments from the solver's current state. */
    Update(): void;
}
import type { PbdSolver } from "../../core/Pbd/PbdSolver.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
