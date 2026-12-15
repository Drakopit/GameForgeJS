import { PBD_DISTANCE_KINDS } from "./PbdSolver.js";
/** @import { PbdSolver } from "./PbdSolver.js" */

/**
 * @typedef {Object} PbdClothBuild
 * @property {number} first - First particle of the cloth in the solver.
 * @property {number} count - Its particles.
 * @property {Int32Array} vertexParticle - Particle (absolute index) of each source vertex (welded by position).
 * @property {Int32Array} triangles - Triangles in particle indices (3 per triangle; degenerate ones dropped).
 * @property {Int32Array} triangleSource - The source triangle of each kept triangle.
 * @property {Int32Array} edges - Stretch constraint of each edge: [constraint, triangle, triangle or -1] per edge.
 * @property {Int32Array} bends - Bend constraint of each interior edge: [constraint, edge] per bend.
 * @property {number} firstTriangle - First solver triangle.
 */

/**
 * Builders of PBD systems shared by the 2D and 3D components (PHY-01): a cloth from any triangle
 * mesh (vertices welded by position, so UV seams do not split it), a chain (rope, strand), and
 * long-range attachments over a mesh's edges. All allocation happens here, at build time.
 */
export class PbdBuild {
    /**
     * Adds a cloth: one particle per distinct position, a stretch constraint per edge, a bending
     * constraint across each interior edge (the distance between the two opposite corners), and
     * the triangles (wind lift, normals).
     * @param {PbdSolver} solver
     * @param {ArrayLike<number>} positions - XYZ per vertex (world space).
     * @param {ArrayLike<number>|null} indices - Triangles (null: every 3 vertices).
     * @param {Object} [options]
     * @param {number} [options.density=0.3] - Mass per area (kg/m²).
     * @param {number} [options.stretchCompliance=0] - Compliance of the edges.
     * @param {number} [options.bendCompliance=0.01] - Compliance of the bending constraints (-1: none).
     * @param {number} [options.radius=0.01] - Collision radius of the particles.
     * @param {number} [options.weld=1e-5] - Vertices closer than this share a particle.
     * @param {boolean} [options.tearable=false] - Edges may tear (`PbdSolver.tearFactor`).
     * @param {(vertex: number) => boolean} [options.pinned] - Source vertices that are kinematic.
     * @returns {PbdClothBuild}
     */
    static Cloth(solver, positions, indices, { density = 0.3, stretchCompliance = 0, bendCompliance = 0.01, radius = 0.01, weld = 1e-5, tearable = false, pinned = () => false } = {}) {
        const vertices = Math.floor(positions.length / 3);
        const first = solver.count;
        const vertexParticle = new Int32Array(vertices);
        const keys = new Map();
        const q = 1 / Math.max(1e-9, weld);
        const pin = [];
        for (let v = 0; v < vertices; v++) {
            const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
            const key = `${Math.round(x * q)},${Math.round(y * q)},${Math.round(z * q)}`;
            let particle = keys.get(key);
            if (particle === undefined) {
                particle = solver.AddParticle(x, y, z, 1, radius);
                keys.set(key, particle);
                pin.push(false);
            }
            vertexParticle[v] = particle;
            if (pinned(v)) pin[particle - first] = true;
        }
        const count = solver.count - first;
        const source = indices ?? Array.from({ length: vertices - (vertices % 3) }, (_, i) => i);
        const triangles = [], triangleSource = [];
        const mass = new Float64Array(count);
        const x = solver.x;
        for (let t = 0; t + 2 < source.length; t += 3) {
            const a = vertexParticle[source[t]], b = vertexParticle[source[t + 1]], c = vertexParticle[source[t + 2]];
            if (a === b || b === c || a === c) continue;
            const e1 = [x[b * 3] - x[a * 3], x[b * 3 + 1] - x[a * 3 + 1], x[b * 3 + 2] - x[a * 3 + 2]];
            const e2 = [x[c * 3] - x[a * 3], x[c * 3 + 1] - x[a * 3 + 1], x[c * 3 + 2] - x[a * 3 + 2]];
            const area = 0.5 * Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]);
            if (area < 1e-14) continue;
            triangles.push(a, b, c);
            triangleSource.push(t / 3);
            for (const p of [a, b, c]) mass[p - first] += (area * density) / 3;
        }
        for (let i = 0; i < count; i++) solver.w[first + i] = pin[i] ? 0 : 1 / Math.max(1e-6, mass[i] || density * 1e-4);
        const firstTriangle = solver.triangleCount;
        for (let t = 0; t < triangles.length; t += 3) solver.AddTriangle(triangles[t], triangles[t + 1], triangles[t + 2]);
        // Edges: the triangles on each side, then a stretch constraint per edge and a bend across interior ones.
        const edgeMap = new Map();
        const edgeList = [];
        for (let t = 0; t < triangles.length / 3; t++) {
            for (let k = 0; k < 3; k++) {
                const a = triangles[t * 3 + k], b = triangles[t * 3 + ((k + 1) % 3)];
                const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
                let edge = edgeMap.get(key);
                if (!edge) { edge = { a: Math.min(a, b), b: Math.max(a, b), tris: [] }; edgeMap.set(key, edge); edgeList.push(edge); }
                edge.tris.push(t);
            }
        }
        const edges = new Int32Array(edgeList.length * 3);
        const bends = [];
        edgeList.forEach((edge, e) => {
            edges[e * 3] = solver.AddDistance(edge.a, edge.b, stretchCompliance, -1, PBD_DISTANCE_KINDS.stretch, tearable);
            edges[e * 3 + 1] = edge.tris[0];
            edges[e * 3 + 2] = edge.tris.length > 1 ? edge.tris[1] : -1;
        });
        if (bendCompliance >= 0) {
            edgeList.forEach((edge, e) => {
                if (edge.tris.length !== 2) return;
                const opposite = t => {
                    for (let k = 0; k < 3; k++) { const p = triangles[t * 3 + k]; if (p !== edge.a && p !== edge.b) return p; }
                    return -1;
                };
                const c = opposite(edge.tris[0]), d = opposite(edge.tris[1]);
                if (c < 0 || d < 0 || c === d) return;
                bends.push(solver.AddDistance(c, d, bendCompliance, -1, PBD_DISTANCE_KINDS.bend), e);
            });
        }
        return {
            first, count, vertexParticle, triangles: Int32Array.from(triangles), triangleSource: Int32Array.from(triangleSource),
            edges, bends: Int32Array.from(bends), firstTriangle,
        };
    }

    /**
     * A regular grid of vertices (rows × columns) spanning `origin + u·i/(columns-1) + v·j/(rows-1)`
     * with two triangles per cell (alternating diagonals) and UVs.
     * @param {number} columns @param {number} rows
     * @param {number[]} origin @param {number[]} u @param {number[]} v
     * @returns {{ positions: Float32Array, uvs: Float32Array, indices: Uint32Array }}
     */
    static Grid(columns, rows, origin, u, v) {
        const C = Math.max(2, Math.trunc(columns)), R = Math.max(2, Math.trunc(rows));
        const positions = new Float32Array(C * R * 3), uvs = new Float32Array(C * R * 2), indices = new Uint32Array((C - 1) * (R - 1) * 6);
        for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
            const k = j * C + i, s = i / (C - 1), t = j / (R - 1);
            for (let c = 0; c < 3; c++) positions[k * 3 + c] = origin[c] + u[c] * s + v[c] * t;
            uvs[k * 2] = s; uvs[k * 2 + 1] = t;
        }
        let o = 0;
        for (let j = 0; j < R - 1; j++) for (let i = 0; i < C - 1; i++) {
            const a = j * C + i, b = a + 1, c = a + C, d = c + 1;
            if ((i + j) % 2 === 0) { indices.set([a, c, b, b, c, d], o); } else { indices.set([a, c, d, a, d, b], o); }
            o += 6;
        }
        return { positions, uvs, indices };
    }

    /**
     * Adds a chain of particles along a polyline (a rope, a strand): stretch constraints between
     * neighbours and bending constraints between every other particle.
     * @param {PbdSolver} solver
     * @param {ArrayLike<number>} points - XYZ per particle.
     * @param {Object} [options]
     * @param {number} [options.mass=0.05] - Mass of each particle (kg).
     * @param {number} [options.radius=0.01]
     * @param {number} [options.stretchCompliance=0]
     * @param {number} [options.bendCompliance=0.001] - (-1: no bending constraints)
     * @param {number} [options.bendSpan=2] - Bending constraints from each particle to the next `2..bendSpan`.
     * @param {boolean} [options.tearable=false]
     * @returns {{ first: number, count: number, stretch: number, bend: number }} First constraint indices.
     */
    static Chain(solver, points, { mass = 0.05, radius = 0.01, stretchCompliance = 0, bendCompliance = 0.001, bendSpan = 2, tearable = false } = {}) {
        const n = Math.floor(points.length / 3), first = solver.count;
        for (let k = 0; k < n; k++) solver.AddParticle(points[k * 3], points[k * 3 + 1], points[k * 3 + 2], 1 / Math.max(1e-6, mass), radius);
        const stretch = solver.distanceCount;
        for (let k = 0; k + 1 < n; k++) solver.AddDistance(first + k, first + k + 1, stretchCompliance, -1, PBD_DISTANCE_KINDS.stretch, tearable);
        const bend = solver.distanceCount;
        if (bendCompliance >= 0) {
            for (let span = 2; span <= Math.max(2, bendSpan); span++) {
                for (let k = 0; k + span < n; k++) solver.AddDistance(first + k, first + k + span, bendCompliance * span, -1, PBD_DISTANCE_KINDS.bend);
            }
        }
        return { first, count: n, stretch, bend };
    }

    /**
     * Long-range attachments: each dynamic particle of a range is tethered to the closest (along
     * the stretch constraints) kinematic particle, at that geodesic length × `slack`.
     * @param {PbdSolver} solver
     * @param {number} first @param {number} count - The particle range.
     * @param {number} [slack=1.02]
     * @returns {number} Tethers added.
     */
    static Tethers(solver, first, count, slack = 1.02) {
        const end = first + count;
        const adjacency = Array.from({ length: count }, () => []);
        for (let c = 0; c < solver.distanceCount; c++) {
            if (solver.dKind[c] !== PBD_DISTANCE_KINDS.stretch) continue;
            const i = solver.dI[c], j = solver.dJ[c];
            if (i < first || i >= end || j < first || j >= end) continue;
            adjacency[i - first].push(j - first, solver.dRest[c]);
            adjacency[j - first].push(i - first, solver.dRest[c]);
        }
        const distance = new Float64Array(count).fill(Infinity), anchor = new Int32Array(count).fill(-1);
        // Multi-source Dijkstra from the kinematic particles (a binary heap of [distance, node]).
        const heap = [];
        const push = (d, node) => {
            heap.push([d, node]);
            let k = heap.length - 1;
            while (k > 0) { const parent = (k - 1) >> 1; if (heap[parent][0] < heap[k][0] || (heap[parent][0] === heap[k][0] && heap[parent][1] <= heap[k][1])) break; [heap[parent], heap[k]] = [heap[k], heap[parent]]; k = parent; }
        };
        const pop = () => {
            const top = heap[0], last = heap.pop();
            if (heap.length && last) {
                heap[0] = last;
                let k = 0;
                for (;;) {
                    const l = 2 * k + 1, r = l + 1;
                    let m = k;
                    const less = (a, b) => heap[a][0] < heap[b][0] || (heap[a][0] === heap[b][0] && heap[a][1] < heap[b][1]);
                    if (l < heap.length && less(l, m)) m = l;
                    if (r < heap.length && less(r, m)) m = r;
                    if (m === k) break;
                    [heap[m], heap[k]] = [heap[k], heap[m]]; k = m;
                }
            }
            return top;
        };
        for (let i = 0; i < count; i++) if (solver.w[first + i] === 0) { distance[i] = 0; anchor[i] = i; push(0, i); }
        while (heap.length) {
            const [d, node] = pop();
            if (d > distance[node]) continue;
            const list = adjacency[node];
            for (let k = 0; k < list.length; k += 2) {
                const next = list[k], nd = d + list[k + 1];
                if (nd < distance[next]) { distance[next] = nd; anchor[next] = anchor[node]; push(nd, next); }
            }
        }
        let added = 0;
        for (let i = 0; i < count; i++) {
            if (solver.w[first + i] === 0 || anchor[i] < 0 || !Number.isFinite(distance[i])) continue;
            solver.AddTether(first + i, first + anchor[i], distance[i] * slack);
            added++;
        }
        return added;
    }

    /**
     * Area-weighted vertex normals of a triangle list over the solver's positions (or `positions`).
     * @param {Float64Array|Float32Array} positions - 3 per particle.
     * @param {Int32Array} triangles - Particle indices (absolute).
     * @param {number} first - Subtracted from the indices (the range's first particle).
     * @param {number} count - Particles in the range.
     * @param {Float32Array|Float64Array} out - 3 per particle of the range.
     * @param {Uint8Array|null} [hidden=null] - 1 = triangle skipped (torn).
     * @returns {Float32Array|Float64Array}
     */
    static Normals(positions, triangles, first, count, out, hidden = null) {
        out.fill(0, 0, count * 3);
        const x = positions;
        for (let t = 0, m = triangles.length / 3; t < m; t++) {
            if (hidden && hidden[t]) continue;
            const a = triangles[t * 3], b = triangles[t * 3 + 1], c = triangles[t * 3 + 2];
            const oa = a * 3, ob = b * 3, oc = c * 3;
            const e1x = x[ob] - x[oa], e1y = x[ob + 1] - x[oa + 1], e1z = x[ob + 2] - x[oa + 2];
            const e2x = x[oc] - x[oa], e2y = x[oc + 1] - x[oa + 1], e2z = x[oc + 2] - x[oa + 2];
            const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
            const pa = (a - first) * 3, pb = (b - first) * 3, pc = (c - first) * 3;
            out[pa] += nx; out[pa + 1] += ny; out[pa + 2] += nz;
            out[pb] += nx; out[pb + 1] += ny; out[pb + 2] += nz;
            out[pc] += nx; out[pc + 1] += ny; out[pc + 2] += nz;
        }
        for (let i = 0; i < count; i++) {
            const o = i * 3, l = Math.sqrt(out[o] * out[o] + out[o + 1] * out[o + 1] + out[o + 2] * out[o + 2]);
            if (l > 1e-20) { out[o] /= l; out[o + 1] /= l; out[o + 2] /= l; } else { out[o + 1] = 1; }
        }
        return out;
    }
}
