import { Collider3D } from "./Collider3D.js";

/** The matrix of a mesh without a transform. */
const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** @param {number} a @param {number} b */
const ascending = (a, b) => a - b;

/**
 * Static triangle-mesh collision shape (the canonical `Collider { shape: "mesh" }`): a road, a
 * ramp, a building shell. Triangles are given in the body's local space and placed by its
 * transform (rotation and scale included); a bounding-volume tree over them answers box queries
 * and rays. Only static bodies use it (a rotating body needs a closed convex shape).
 *
 * Triangles are two-sided for rays and round bodies; for a box (or convex) body only the front side
 * (counter-clockwise winding, normal `(b - a) x (c - a)`) collides, so a body that went under a
 * ground mesh comes back up through it. Moving or editing the transform rebuilds the world
 * triangles at the next query.
 *
 * @example
 * const road = new MeshCollider3D({ positions: geometry.positions, indices: geometry.indices });
 * world.AddBody({ object: { transform }, collider: road });
 */
export class MeshCollider3D extends Collider3D {
    /**
     * @param {Object} options - Collider settings.
     * @param {ArrayLike<number>} options.positions - XYZ vertex positions (local space).
     * @param {ArrayLike<number>|null} [options.indices=null] - Triangle indices (null: every 3 vertices).
     * @param {boolean} [options.isTrigger=false] - Trigger-only marker for games.
     * @param {number} [options.friction=0.6] - Coulomb friction coefficient.
     * @param {number} [options.restitution=0] - Share of the impact speed returned on contact.
     * @param {number} [options.layer=0] - Collision layer, 0..31.
     * @param {number} [options.mask=0xFFFFFFFF] - Layers it collides with (bit n = layer n).
     */
    constructor({ positions, indices = null, isTrigger = false, friction = 0.6, restitution = 0, layer = 0, mask = Collider3D.ALL_LAYERS } = /** @type {any} */ ({})) {
        if (!positions || positions.length < 9) throw new TypeError("MeshCollider3D: `positions` needs at least one triangle.");
        super({ type: "mesh", isTrigger, friction, restitution, layer, mask });
        /** Local vertex positions. */
        this.positions = Float64Array.from(positions);
        const count = indices ? indices.length - (indices.length % 3) : this.positions.length / 3 - ((this.positions.length / 3) % 3);
        /** Triangle vertex indices (3 per triangle). */
        this.indices = indices ? Uint32Array.from(Array.prototype.slice.call(indices, 0, count)) : Uint32Array.from({ length: count }, (_, i) => i);
        /** Number of triangles. */
        this.triangleCount = this.indices.length / 3;
        /** @type {Float64Array} World triangle corners, 9 per triangle. */
        this.world = new Float64Array(this.indices.length * 3);
        /** @type {Float64Array} World unit normals, 3 per triangle. */
        this.normals = new Float64Array(this.triangleCount * 3);
        /** @type {Float32Array|Float64Array} The tree's node boxes, 6 per node (min xyz, max xyz). */
        this.nodeBounds = new Float64Array(0);
        /** @type {Int32Array} Per node: [left child or -1, right child or first triangle, triangle count]. */
        this.nodes = new Int32Array(0);
        /** @type {Uint32Array} Triangles in tree order. */
        this.order = new Uint32Array(0);
        /** @type {number[]|null} The transform matrix the world triangles were built for. */
        this.builtFor = null;
    }

    /**
     * Builds a mesh collider from Render3D meshes (their geometry and transforms), in the local
     * space of `root` (the node's transform): what `Collider.Create({ shape: "mesh" })` uses.
     * @param {Array<{ geometry: { positions: ArrayLike<number>, indices?: ArrayLike<number>|null }, transform: { GetMatrix: () => ArrayLike<number> } }>} meshes
     * @param {{ GetMatrix: () => ArrayLike<number> }|null} root - The body's transform (null: world space).
     * @param {Object} [options] - The other `MeshCollider3D` options.
     * @returns {MeshCollider3D}
     */
    static FromMeshes(meshes, root, options = {}) {
        const inverse = root ? invertAffine(root.GetMatrix()) : null;
        const positions = [], indices = [];
        for (const mesh of meshes) {
            const geometry = mesh.geometry, m = mesh.transform.GetMatrix(), base = positions.length / 3;
            const p = geometry.positions;
            for (let i = 0; i + 2 < p.length; i += 3) {
                let x = m[0] * p[i] + m[4] * p[i + 1] + m[8] * p[i + 2] + m[12];
                let y = m[1] * p[i] + m[5] * p[i + 1] + m[9] * p[i + 2] + m[13];
                let z = m[2] * p[i] + m[6] * p[i + 1] + m[10] * p[i + 2] + m[14];
                if (inverse) [x, y, z] = [
                    inverse[0] * x + inverse[4] * y + inverse[8] * z + inverse[12],
                    inverse[1] * x + inverse[5] * y + inverse[9] * z + inverse[13],
                    inverse[2] * x + inverse[6] * y + inverse[10] * z + inverse[14],
                ];
                positions.push(x, y, z);
            }
            const count = p.length / 3;
            const source = geometry.indices ?? Array.from({ length: count - (count % 3) }, (_, i) => i);
            for (let i = 0; i + 2 < source.length; i += 3) indices.push(base + source[i], base + source[i + 1], base + source[i + 2]);
        }
        return new MeshCollider3D({ ...options, positions, indices });
    }

    /**
     * Makes the world triangles and the tree current for a transform (no work when it is unchanged).
     * Every ray, shape cast and contact query calls it, so the unchanged case allocates nothing:
     * the transform's matrix goes to a scratch array (of the type its `GetMatrix` makes) and is
     * compared with the one the triangles were built for.
     * @param {{ GetMatrix?: (out?: any) => ArrayLike<number>, position?: number[] }|null} transform - The body's transform.
     * @returns {void}
     */
    Update(transform) {
        let m = IDENTITY;
        if (transform?.GetMatrix) {
            m = this.#matrix ? transform.GetMatrix(this.#matrix) : transform.GetMatrix();
            this.#matrix ??= /** @type {any} */ (m);
        }
        const built = this.builtFor;
        if (built) {
            let same = true;
            for (let k = 0; k < 16; k++) if (built[k] !== m[k]) { same = false; break; }
            if (same) return;
        }
        this.builtFor = Array.from(m);
        const p = this.positions, w = this.world;
        for (let t = 0; t < this.indices.length; t++) {
            const i = this.indices[t] * 3;
            w[t * 3] = m[0] * p[i] + m[4] * p[i + 1] + m[8] * p[i + 2] + m[12];
            w[t * 3 + 1] = m[1] * p[i] + m[5] * p[i + 1] + m[9] * p[i + 2] + m[13];
            w[t * 3 + 2] = m[2] * p[i] + m[6] * p[i + 1] + m[10] * p[i + 2] + m[14];
        }
        for (let t = 0; t < this.triangleCount; t++) {
            const o = t * 9;
            const e1 = [w[o + 3] - w[o], w[o + 4] - w[o + 1], w[o + 5] - w[o + 2]];
            const e2 = [w[o + 6] - w[o], w[o + 7] - w[o + 1], w[o + 8] - w[o + 2]];
            const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            const length = Math.hypot(n[0], n[1], n[2]) || 1;
            this.normals[t * 3] = n[0] / length; this.normals[t * 3 + 1] = n[1] / length; this.normals[t * 3 + 2] = n[2] / length;
        }
        this.#Build();
    }

    /** @type {ArrayLike<number>|null} Scratch for the transform's matrix (`Update`). */
    #matrix = null;
    /** @type {number[]} Scratch traversal stack (`Query`, `Raycast`; neither calls the other). */
    #stack = [];
    /** Scratch inverse ray direction (`Raycast`). */
    #inverse = new Float64Array(3);

    /** A median-split tree (leaves of up to 4 triangles). */
    #Build() {
        const count = this.triangleCount, w = this.world;
        const order = Uint32Array.from({ length: count }, (_, i) => i);
        const centroid = new Float64Array(count * 3);
        for (let t = 0; t < count; t++) for (let k = 0; k < 3; k++) centroid[t * 3 + k] = (w[t * 9 + k] + w[t * 9 + 3 + k] + w[t * 9 + 6 + k]) / 3;
        const bounds = [], nodes = [];
        const build = (start, end) => {
            const index = nodes.length / 3;
            nodes.push(-1, 0, 0);
            const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
            for (let i = start; i < end; i++) {
                const o = order[i] * 9;
                for (let c = 0; c < 9; c += 3) for (let k = 0; k < 3; k++) {
                    box[k] = Math.min(box[k], w[o + c + k]);
                    box[3 + k] = Math.max(box[3 + k], w[o + c + k]);
                }
            }
            bounds.push(...box);
            if (end - start <= 4) { nodes[index * 3 + 1] = start; nodes[index * 3 + 2] = end - start; return index; }
            const extent = [box[3] - box[0], box[4] - box[1], box[5] - box[2]];
            const axis = extent[0] >= extent[1] && extent[0] >= extent[2] ? 0 : extent[1] >= extent[2] ? 1 : 2;
            const slice = Array.from(order.subarray(start, end)).sort((a, b) => centroid[a * 3 + axis] - centroid[b * 3 + axis] || a - b);
            order.set(slice, start);
            const middle = (start + end) >> 1;
            const left = build(start, middle);
            const right = build(middle, end);
            nodes[index * 3] = left;
            nodes[index * 3 + 1] = right;
            return index;
        };
        build(0, count);
        this.order = order;
        this.nodes = Int32Array.from(nodes);
        this.nodeBounds = Float64Array.from(bounds);
    }

    /**
     * Triangles whose bounds overlap a world box (call `Update` first).
     * @param {number[]} min - World box minimum.
     * @param {number[]} max - World box maximum.
     * @param {number[]} [out] - Receives triangle indices.
     * @returns {number[]}
     */
    Query(min, max, out = []) {
        if (!this.nodes.length) return out;
        const b = this.nodeBounds, nodes = this.nodes, stack = this.#stack;
        stack.length = 0;
        stack.push(0);
        while (stack.length) {
            const node = /** @type {number} */ (stack.pop());
            const o = node * 6;
            if (b[o] > max[0] || b[o + 1] > max[1] || b[o + 2] > max[2] || b[o + 3] < min[0] || b[o + 4] < min[1] || b[o + 5] < min[2]) continue;
            if (nodes[node * 3] < 0) {
                const first = nodes[node * 3 + 1], count = nodes[node * 3 + 2];
                for (let i = first; i < first + count; i++) {
                    const t = this.order[i] * 9, w = this.world;
                    if (Math.min(w[t], w[t + 3], w[t + 6]) > max[0] || Math.max(w[t], w[t + 3], w[t + 6]) < min[0]) continue;
                    if (Math.min(w[t + 1], w[t + 4], w[t + 7]) > max[1] || Math.max(w[t + 1], w[t + 4], w[t + 7]) < min[1]) continue;
                    if (Math.min(w[t + 2], w[t + 5], w[t + 8]) > max[2] || Math.max(w[t + 2], w[t + 5], w[t + 8]) < min[2]) continue;
                    out.push(this.order[i]);
                }
            } else {
                stack.push(nodes[node * 3 + 1], nodes[node * 3]);
            }
        }
        return out.sort(ascending);
    }

    /**
     * World corners of a triangle.
     * @param {number} t - Triangle index.
     * @returns {number[][]} `[a, b, c]`.
     */
    Triangle(t) {
        const w = this.world, o = t * 9;
        return [[w[o], w[o + 1], w[o + 2]], [w[o + 3], w[o + 4], w[o + 5]], [w[o + 6], w[o + 7], w[o + 8]]];
    }

    /**
     * World unit normal of a triangle (its front side).
     * @param {number} t - Triangle index.
     * @returns {number[]}
     */
    Normal(t) {
        return [this.normals[t * 3], this.normals[t * 3 + 1], this.normals[t * 3 + 2]];
    }

    /**
     * The first triangle a world ray (unit direction) meets, either side (call `Update` first).
     * @param {number[]} origin
     * @param {number[]} direction - Unit direction.
     * @param {number} [maxDistance=Infinity]
     * @returns {{ point: number[], normal: number[], distance: number, triangle: number }|null} The
     *   normal faces the ray.
     */
    Raycast(origin, direction, maxDistance = Infinity) {
        if (!this.nodes.length) return null;
        const b = this.nodeBounds, nodes = this.nodes, w = this.world, o = origin, d = direction;
        const d0 = d[0], d1 = d[1], d2 = d[2], o0 = o[0], o1 = o[1], o2 = o[2];
        const inv = this.#inverse;
        inv[0] = 1 / d0; inv[1] = 1 / d1; inv[2] = 1 / d2;
        let best = maxDistance, hit = -1;
        const stack = this.#stack;
        stack.length = 0;
        stack.push(0);
        while (stack.length) {
            const node = /** @type {number} */ (stack.pop());
            const q = node * 6;
            let enter = 0, exit = best;
            for (let k = 0; k < 3; k++) {
                let t0 = (b[q + k] - o[k]) * inv[k], t1 = (b[q + 3 + k] - o[k]) * inv[k];
                if (Number.isNaN(t0) || Number.isNaN(t1)) { t0 = -Infinity; t1 = Infinity; }
                if (t0 > t1) { const swap = t0; t0 = t1; t1 = swap; }
                enter = Math.max(enter, t0);
                exit = Math.min(exit, t1);
            }
            if (enter > exit) continue;
            if (nodes[node * 3] < 0) {
                const first = nodes[node * 3 + 1], count = nodes[node * 3 + 2];
                for (let i = first; i < first + count; i++) {
                    // Moller-Trumbore, in scalars (no arrays per triangle).
                    const t = this.order[i], s = t * 9;
                    const e10 = w[s + 3] - w[s], e11 = w[s + 4] - w[s + 1], e12 = w[s + 5] - w[s + 2];
                    const e20 = w[s + 6] - w[s], e21 = w[s + 7] - w[s + 1], e22 = w[s + 8] - w[s + 2];
                    const p0 = d1 * e22 - d2 * e21, p1 = d2 * e20 - d0 * e22, p2 = d0 * e21 - d1 * e20;
                    const det = e10 * p0 + e11 * p1 + e12 * p2;
                    if (Math.abs(det) < 1e-14) continue;
                    const f = 1 / det, tv0 = o0 - w[s], tv1 = o1 - w[s + 1], tv2 = o2 - w[s + 2];
                    const u = (tv0 * p0 + tv1 * p1 + tv2 * p2) * f;
                    if (u < 0 || u > 1) continue;
                    const q0 = tv1 * e12 - tv2 * e11, q1 = tv2 * e10 - tv0 * e12, q2 = tv0 * e11 - tv1 * e10;
                    const v = (d0 * q0 + d1 * q1 + d2 * q2) * f;
                    if (v < 0 || u + v > 1) continue;
                    const distance = (e20 * q0 + e21 * q1 + e22 * q2) * f;
                    if (distance >= 0 && (distance < best || (distance === best && t < hit))) { best = distance; hit = t; }
                }
            } else {
                stack.push(nodes[node * 3 + 1], nodes[node * 3]);
            }
        }
        if (hit < 0) return null;
        const n = this.Normal(hit);
        const facing = n[0] * d0 + n[1] * d1 + n[2] * d2 > 0 ? [-n[0], -n[1], -n[2]] : n;
        return { point: [o0 + d0 * best, o1 + d1 * best, o2 + d2 * best], normal: facing, distance: best, triangle: hit };
    }

    /**
     * The closest point of the mesh to a world point within `reach` (call `Update` first), or a
     * lower bound of the distance when none is that close (`point` null).
     * @param {number[]} p
     * @param {number} reach
     * @returns {{ point: number[]|null, normal: number[]|null, distance: number, triangle: number }}
     */
    Closest(p, reach) {
        const triangles = this.Query([p[0] - reach, p[1] - reach, p[2] - reach], [p[0] + reach, p[1] + reach, p[2] + reach]);
        let best = null;
        for (const t of triangles) {
            const [a, b, c] = this.Triangle(t);
            const q = closestOnTriangle(p, a, b, c);
            const v = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
            const distance = Math.hypot(v[0], v[1], v[2]);
            if (!best || distance < best.distance) best = { q, v, distance, t };
        }
        if (!best || best.distance > reach) {
            const b = this.nodeBounds;
            const gap = b.length ? Math.hypot(
                Math.max(0, b[0] - p[0], p[0] - b[3]), Math.max(0, b[1] - p[1], p[1] - b[4]), Math.max(0, b[2] - p[2], p[2] - b[5])) : Infinity;
            return { point: null, normal: null, distance: Math.max(reach, gap), triangle: -1 };
        }
        const n = best.distance > 1e-12 ? best.v.map(value => value / best.distance) : this.Normal(best.t);
        return { point: best.q, normal: n, distance: best.distance, triangle: best.t };
    }
}

/**
 * Closest point of triangle abc to p (Ericson, Real-Time Collision Detection 5.1.5).
 * @param {number[]} p @param {number[]} a @param {number[]} b @param {number[]} c
 * @returns {number[]}
 */
export function closestOnTriangle(p, a, b, c) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0 && d2 <= 0) return [...a];
    const bp = [p[0] - b[0], p[1] - b[1], p[2] - b[2]];
    const d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) return [...b];
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v]; }
    const cp = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0 && d5 <= d6) return [...c];
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w]; }
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
        const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return [b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w];
    }
    const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
    return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
}

/** Inverse of an affine column-major 4x4. @param {ArrayLike<number>} m @returns {number[]} */
function invertAffine(m) {
    const a = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]]; // row-major 3x3
    const c00 = a[4] * a[8] - a[5] * a[7], c01 = a[5] * a[6] - a[3] * a[8], c02 = a[3] * a[7] - a[4] * a[6];
    const det = a[0] * c00 + a[1] * c01 + a[2] * c02 || 1;
    const i = [
        c00 / det, (a[2] * a[7] - a[1] * a[8]) / det, (a[1] * a[5] - a[2] * a[4]) / det,
        c01 / det, (a[0] * a[8] - a[2] * a[6]) / det, (a[2] * a[3] - a[0] * a[5]) / det,
        c02 / det, (a[1] * a[6] - a[0] * a[7]) / det, (a[0] * a[4] - a[1] * a[3]) / det,
    ];
    const t = [m[12], m[13], m[14]];
    const it = [0, 1, 2].map(r => -(i[r * 3] * t[0] + i[r * 3 + 1] * t[1] + i[r * 3 + 2] * t[2]));
    return [i[0], i[3], i[6], 0, i[1], i[4], i[7], 0, i[2], i[5], i[8], 0, it[0], it[1], it[2], 1];
}
