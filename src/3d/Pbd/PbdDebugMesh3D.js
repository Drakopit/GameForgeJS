import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { UnlitMaterial } from "../Render3D/Material/UnlitMaterial.js";
/** @import { PbdSolver } from "../../core/Pbd/PbdSolver.js" */

/** Colours of the constraint kinds: stretch, shear, bend, attachment, tether. */
export const PBD_DEBUG_COLORS = Object.freeze([[0.95, 0.95, 0.95, 1], [0.2, 0.85, 1, 1], [1, 0.85, 0.1, 1], [1, 0.2, 0.2, 1], [1, 0.3, 1, 1]]);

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
    constructor(solver, { width = 0.004, kinds = [0, 1, 2, 3, 4] } = {}) {
        this.solver = solver;
        this.width = width;
        this.segments = solver.DebugSegments();
        const counts = [0, 0, 0, 0, 0];
        for (let k = 0; k < this.segments.count; k++) counts[this.segments.kinds[k]]++;
        /** @type {Mesh[]} */
        this.meshes = [];
        /** @type {Array<{ mesh: Mesh, kind: number, capacity: number }>} */
        this.layers = [];
        for (const kind of kinds) {
            const capacity = counts[kind] ?? 0;
            if (!capacity) continue;
            const indices = new Uint32Array(capacity * 12);
            for (let s = 0; s < capacity; s++) {
                const v = s * 8;
                indices.set([v, v + 1, v + 2, v + 2, v + 1, v + 3, v + 4, v + 5, v + 6, v + 6, v + 5, v + 7], s * 12);
            }
            const geometry = new Geometry3D({ positions: new Float32Array(capacity * 24), normals: new Float32Array(capacity * 24).fill(0), uvs: new Float32Array(capacity * 16), indices });
            for (let k = 1; k < geometry.normals.length; k += 3) geometry.normals[k] = 1;
            const mesh = new Mesh({ name: `PBD debug ${kind}`, geometry, material: new UnlitMaterial({ color: PBD_DEBUG_COLORS[kind] }), castShadow: false, receiveShadow: false, frustumCulled: false });
            /** @type {any} */ (mesh.material).twoSided = true;
            this.meshes.push(mesh);
            this.layers.push({ mesh, kind, capacity });
        }
        this.Update();
    }

    /** Rewrites the segments from the solver's current state. */
    Update() {
        const seg = this.solver.DebugSegments(this.segments);
        this.segments = seg;
        const fill = new Int32Array(5);
        const half = this.width / 2;
        for (const layer of this.layers) layer.mesh.geometry.positions.fill(0);
        const byKind = [];
        for (const layer of this.layers) byKind[layer.kind] = layer;
        for (let s = 0; s < seg.count; s++) {
            const kind = seg.kinds[s], layer = byKind[kind];
            if (!layer || fill[kind] >= layer.capacity) continue;
            const p = seg.points, o = s * 6, out = layer.mesh.geometry.positions, v = fill[kind]++ * 24;
            const ax = p[o], ay = p[o + 1], az = p[o + 2], bx = p[o + 3], by = p[o + 4], bz = p[o + 5];
            let dx = bx - ax, dy = by - ay, dz = bz - az;
            const l = Math.hypot(dx, dy, dz) || 1;
            dx /= l; dy /= l; dz /= l;
            // Two perpendiculars to the segment.
            let ux = dy * 0 - dz * 1, uy = dz * 0 - dx * 0, uz = dx * 1 - dy * 0;
            if (Math.abs(dy) > 0.9) { ux = 0; uy = dz; uz = -dy; }
            const ul = Math.hypot(ux, uy, uz) || 1;
            ux *= half / ul; uy *= half / ul; uz *= half / ul;
            const wx = dy * uz - dz * uy, wy = dz * ux - dx * uz, wz = dx * uy - dy * ux;
            const quad = (offset, px, py, pz) => {
                out[v + offset] = ax - px; out[v + offset + 1] = ay - py; out[v + offset + 2] = az - pz;
                out[v + offset + 3] = ax + px; out[v + offset + 4] = ay + py; out[v + offset + 5] = az + pz;
                out[v + offset + 6] = bx - px; out[v + offset + 7] = by - py; out[v + offset + 8] = bz - pz;
                out[v + offset + 9] = bx + px; out[v + offset + 10] = by + py; out[v + offset + 11] = bz + pz;
            };
            quad(0, ux, uy, uz);
            quad(12, wx, wy, wz);
        }
        for (const layer of this.layers) layer.mesh.geometry.MarkUpdated(["positions"]);
    }
}
