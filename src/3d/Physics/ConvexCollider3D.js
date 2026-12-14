import { Collider3D } from "./Collider3D.js";
import { MakePoly } from "./ContactGeneration3D.js";
import { RigidMath3D as M } from "./RigidMath3D.js";

/** Most points the hull is built from (more are reduced to the extremes along fixed directions). */
const MAX_POINTS = 256;
const EPSILON = 1e-7;

/**
 * Convex-hull collision shape (the canonical `Collider { shape: "convex" }`): the smallest convex
 * polyhedron around a set of points, for a car body, a rock or a crate that is not a box. It
 * collides like a box (separating axes and face clipping against boxes, other hulls, mesh
 * triangles and the heightfield's surface; closest points for spheres and capsules), and a rotating
 * body gets its inertia tensor and centre of mass from the hull's volume (uniform density).
 *
 * Points are in the body's local space (the collider's `offset` is added). On a rotating body the
 * hull turns with the body; on a static or translating one it is placed by the transform's position
 * and Euler rotation (unlike the axis-aligned `BoxCollider3D`). Scale is not applied: bake it into
 * the points (`FromMeshes` does). Coplanar triangles of the hull are merged into polygon faces.
 *
 * @example
 * const hull = new ConvexCollider3D({ points: [[-1, 0, -2], [1, 0, -2], [0, 1, 2], [0, -0.5, 2]] });
 * world.AddBody({ object: { transform }, rigidbody: new Rigidbody3D({ rotates: true }), collider: hull });
 */
export class ConvexCollider3D extends Collider3D {
    /**
     * @param {Object} options - Collider settings.
     * @param {Array<number[]>|ArrayLike<number>} options.points - Local points: `[x, y, z]` triples or a flat XYZ array (at least 4, not coplanar).
     * @param {number[]} [options.offset] - Local offset added to every point.
     * @param {boolean} [options.isTrigger=false] - Trigger-only marker for games.
     * @param {number} [options.friction=0.6] - Coulomb friction coefficient.
     * @param {number} [options.restitution=0] - Share of the impact speed returned on contact (rotating bodies).
     * @param {number} [options.layer=0] - Collision layer, 0..31.
     * @param {number} [options.mask=0xFFFFFFFF] - Layers it collides with (bit n = layer n).
     */
    constructor({ points, offset = [0, 0, 0], isTrigger = false, friction = 0.6, restitution = 0, layer = 0, mask = Collider3D.ALL_LAYERS } = /** @type {any} */ ({})) {
        super({ type: "convex", offset, isTrigger, friction, restitution, layer, mask });
        const hull = ConvexCollider3D.Hull(points);
        /** Hull vertices (local, offset not included). */
        this.vertices = hull.vertices;
        /** Hull faces: outward unit normal and the loop of vertex indices. */
        this.faces = hull.faces;
        /** Hull edges (vertex index pairs). */
        this.edges = hull.edges;
        const mass = massProperties(this.vertices, this.faces);
        /** Volume (m^3). */
        this.volume = mass.volume;
        /** Centre of the hull's volume (local, offset not included). */
        this.centroid = mass.centroid;
        /** @type {number[]} Inertia per unit mass about the centroid (row-major 3x3). */
        this.unitInertia = mass.inertia;
    }

    /**
     * A convex hull around Render3D meshes' vertices, in the frame of `root` (position and rotation;
     * the scale stays in the points): what `Collider.Create({ shape: "convex" })` uses.
     * @param {Array<{ geometry: { positions: ArrayLike<number> }, transform: { GetMatrix: () => ArrayLike<number> } }>} meshes
     * @param {{ position: number[], rotation: { x: number, y: number, z: number } }|null} root - The body's transform.
     * @param {Object} [options] - The other `ConvexCollider3D` options.
     * @returns {ConvexCollider3D}
     */
    static FromMeshes(meshes, root, options = {}) {
        const r = root ? M.quatToMat3(M.quatFromEuler(root.rotation)) : M.identity();
        const origin = root ? root.position : [0, 0, 0];
        const points = [];
        for (const mesh of meshes) {
            const m = mesh.transform.GetMatrix(), p = mesh.geometry.positions;
            for (let i = 0; i + 2 < p.length; i += 3) {
                const world = [0, 1, 2].map(k => m[k] * p[i] + m[4 + k] * p[i + 1] + m[8 + k] * p[i + 2] + m[12 + k]);
                points.push(M.mulTVec(r, M.sub(world, origin)));
            }
        }
        return new ConvexCollider3D({ ...options, points });
    }

    /**
     * The convex hull of points (incremental, deterministic): unique vertices, polygon faces
     * (coplanar triangles merged; loops counter-clockwise seen from outside) and edges.
     * @param {Array<number[]>|ArrayLike<number>} points
     * @returns {{ vertices: number[][], faces: Array<{ normal: number[], loop: number[] }>, edges: number[][] }}
     */
    static Hull(points) {
        let input = [];
        if (points && typeof points[0] === "number") {
            const flat = /** @type {ArrayLike<number>} */ (points);
            for (let i = 0; i + 2 < flat.length; i += 3) input.push([flat[i], flat[i + 1], flat[i + 2]]);
        } else {
            input = Array.from(/** @type {Array<number[]>} */ (points ?? []), p => [Number(p[0]), Number(p[1]), Number(p[2])]);
        }
        // Unique points (to 1e-9 m), then the extremes when there are too many.
        const seen = new Set(), unique = [];
        for (const p of input) {
            if (!p.every(Number.isFinite)) continue;
            const key = p.map(value => Math.round(value * 1e9)).join(",");
            if (!seen.has(key)) { seen.add(key); unique.push(p); }
        }
        const pts = unique.length > MAX_POINTS ? extremes(unique, 128) : unique;
        if (pts.length < 4) throw new TypeError("ConvexCollider3D: needs at least 4 distinct points.");
        const scale = Math.max(...pts.map(p => Math.abs(p[0]) + Math.abs(p[1]) + Math.abs(p[2]))) || 1;
        const eps = EPSILON * scale;

        // Initial tetrahedron: the extreme x pair, the furthest from their line, the furthest from their plane.
        let i0 = 0, i1 = 0;
        pts.forEach((p, i) => { if (p[0] < pts[i0][0]) i0 = i; if (p[0] > pts[i1][0]) i1 = i; });
        if (i0 === i1) i1 = pts.findIndex((_, i) => i !== i0);
        const line = M.sub(pts[i1], pts[i0]);
        let i2 = -1, best = eps;
        pts.forEach((p, i) => { const d = M.length(M.cross(line, M.sub(p, pts[i0]))); if (d > best) { best = d; i2 = i; } });
        if (i2 < 0) throw new TypeError("ConvexCollider3D: the points are collinear.");
        const planeNormal = M.normalize(M.cross(line, M.sub(pts[i2], pts[i0])));
        let i3 = -1; best = eps;
        pts.forEach((p, i) => { const d = Math.abs(M.dot(planeNormal, M.sub(p, pts[i0]))); if (d > best) { best = d; i3 = i; } });
        if (i3 < 0) throw new TypeError("ConvexCollider3D: the points are coplanar (a hull needs volume).");
        const inside = M.scale(M.add(M.add(pts[i0], pts[i1]), M.add(pts[i2], pts[i3])), 0.25);

        /** @type {Array<{ v: number[], n: number[], d: number }>} */
        let faces = [];
        const face = (a, b, c) => {
            let n = M.normalize(M.cross(M.sub(pts[b], pts[a]), M.sub(pts[c], pts[a])));
            let v = [a, b, c];
            if (M.dot(n, M.sub(inside, pts[a])) > 0) { n = M.scale(n, -1); v = [a, c, b]; }
            return { v, n, d: M.dot(n, pts[v[0]]) };
        };
        faces.push(face(i0, i1, i2), face(i0, i1, i3), face(i0, i2, i3), face(i1, i2, i3));
        const used = new Set([i0, i1, i2, i3]);
        for (let i = 0; i < pts.length; i++) {
            if (used.has(i)) continue;
            const p = pts[i];
            const visible = faces.filter(f => M.dot(f.n, p) - f.d > eps);
            if (!visible.length) continue;
            // Horizon: directed edges of visible faces whose reverse is not on a visible face.
            const visibleEdges = new Set();
            for (const f of visible) for (let k = 0; k < 3; k++) visibleEdges.add(`${f.v[k]},${f.v[(k + 1) % 3]}`);
            const horizon = [];
            for (const f of visible) for (let k = 0; k < 3; k++) {
                const a = f.v[k], b = f.v[(k + 1) % 3];
                if (!visibleEdges.has(`${b},${a}`)) horizon.push([a, b]);
            }
            faces = faces.filter(f => !visible.includes(f));
            for (const [a, b] of horizon) {
                const n = M.normalize(M.cross(M.sub(pts[b], pts[a]), M.sub(p, pts[a])));
                faces.push({ v: [a, b, i], n, d: M.dot(n, pts[a]) });
            }
            used.add(i);
        }

        // Merge coplanar triangles into polygons (convex: order the vertices by angle).
        const groups = [];
        for (const f of faces) {
            const group = groups.find(g => M.dot(g.n, f.n) > 1 - 1e-6 && Math.abs(g.d - f.d) < eps * 10);
            if (group) { for (const v of f.v) if (!group.v.includes(v)) group.v.push(v); }
            else groups.push({ n: f.n, d: f.d, v: [...f.v] });
        }
        const index = new Map(), vertices = [];
        const vertex = i => { if (!index.has(i)) { index.set(i, vertices.length); vertices.push([...pts[i]]); } return index.get(i); };
        const polygons = groups.map(g => {
            const center = [0, 0, 0];
            for (const v of g.v) for (let k = 0; k < 3; k++) center[k] += pts[v][k] / g.v.length;
            const [u, w] = M.tangents(g.n);
            const angle = v => { const d = M.sub(pts[v], center); return Math.atan2(M.dot(d, w), M.dot(d, u)); };
            const loop = [...g.v].sort((a, b) => angle(a) - angle(b) || a - b);
            return { normal: g.n, loop: loop.map(vertex) };
        });
        const edges = [], edgeSet = new Set();
        for (const { loop } of polygons) {
            for (let k = 0; k < loop.length; k++) {
                const a = loop[k], b = loop[(k + 1) % loop.length], key = a < b ? `${a},${b}` : `${b},${a}`;
                if (!edgeSet.has(key)) { edgeSet.add(key); edges.push([Math.min(a, b), Math.max(a, b)]); }
            }
        }
        return { vertices, faces: polygons, edges };
    }

    /** The centre of mass in body space: the offset plus the hull's centroid. @returns {number[]} */
    MassCenter() {
        return M.add(this.offset, this.centroid);
    }

    /** @inheritdoc */
    UnitInertia() {
        return [...this.unitInertia];
    }

    /** Radius of the largest sphere around the centroid inside the hull. @returns {number} */
    InnerRadius() {
        let r = Infinity;
        for (const f of this.faces) r = Math.min(r, M.dot(f.normal, this.vertices[f.loop[0]]) - M.dot(f.normal, this.centroid));
        return Math.max(0, r);
    }

    /**
     * The hull in world space as a polytope (`ContactGeneration3D`).
     * @param {{ position: number[], rotation: { x: number, y: number, z: number } }} transform
     * @param {number[]|null} rotation - A rotating body's rotation; null: the transform's Euler rotation.
     * @returns {Object}
     */
    WorldPoly(transform, rotation) {
        const r = rotation ?? M.quatToMat3(M.quatFromEuler(transform.rotation));
        const p = transform.position, o = this.offset;
        const verts = this.vertices.map(v => M.add(p, M.mulVec(r, [v[0] + o[0], v[1] + o[1], v[2] + o[2]])));
        return MakePoly(verts, this.faces.map(f => ({ normal: M.mulVec(r, f.normal), loop: f.loop })), this.edges);
    }
}

/** The points furthest along `count` fixed directions (a Fibonacci sphere), each once. */
function extremes(points, count) {
    const chosen = new Set();
    for (let i = 0; i < count; i++) {
        const y = 1 - (2 * (i + 0.5)) / count, radius = Math.sqrt(1 - y * y), phi = i * 2.399963229728653;
        const d = [Math.cos(phi) * radius, y, Math.sin(phi) * radius];
        let best = 0, score = -Infinity;
        points.forEach((p, k) => { const s = M.dot(p, d); if (s > score) { score = s; best = k; } });
        chosen.add(best);
    }
    return [...chosen].sort((a, b) => a - b).map(k => points[k]);
}

/**
 * Volume, centroid and inertia per unit mass (about the centroid) of a closed convex polyhedron of
 * uniform density, from the tetrahedra fanned from a vertex to each face triangle.
 */
function massProperties(vertices, faces) {
    const o = vertices[0];
    let volume = 0;
    const first = [0, 0, 0];
    // Second moments about o: C = sum over tetrahedra of det(A) A C0 A^T, C0 = [[2,1,1],[1,2,1],[1,1,2]] / 120.
    const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const { loop } of faces) {
        for (let k = 1; k + 1 < loop.length; k++) {
            const a = M.sub(vertices[loop[0]], o), b = M.sub(vertices[loop[k]], o), c = M.sub(vertices[loop[k + 1]], o);
            const det = M.dot(a, M.cross(b, c));
            volume += det / 6;
            for (let i = 0; i < 3; i++) first[i] += det / 24 * (a[i] + b[i] + c[i]);
            for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
                C[i * 3 + j] += det / 120 * (2 * (a[i] * a[j] + b[i] * b[j] + c[i] * c[j])
                    + a[i] * b[j] + b[i] * a[j] + a[i] * c[j] + c[i] * a[j] + b[i] * c[j] + c[i] * b[j]);
            }
        }
    }
    if (!(volume > 0)) throw new TypeError("ConvexCollider3D: the hull has no volume.");
    const local = M.scale(first, 1 / volume); // centroid relative to o
    const centroid = M.add(o, local);
    // About the centroid, per unit mass: C' = C / V - c c^T; I = trace(C') Id - C'.
    const Cc = C.map((value, k) => value / volume - local[Math.floor(k / 3)] * local[k % 3]);
    const trace = Cc[0] + Cc[4] + Cc[8];
    const inertia = Cc.map((value, k) => (k % 4 === 0 ? trace - value : -value));
    return { volume, centroid, inertia };
}
