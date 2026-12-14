import { BoxCollider3D } from "./BoxCollider3D.js";
import { CapsuleCollider3D } from "./CapsuleCollider3D.js";
import { HeightfieldCollider3D } from "./HeightfieldCollider3D.js";
import { MeshCollider3D } from "./MeshCollider3D.js";
import { SphereCollider3D } from "./SphereCollider3D.js";
import { RigidMath3D as M } from "./RigidMath3D.js";
import { Mat4 } from "../../core/Math/Mat4.js";

/**
 * Contact generation (narrow phase) of physics v2 (SC2-05), internal to `PhysicsWorld3D`.
 *
 * A body's collider becomes a world-space shape view (`ShapeOf`): `round` (a sphere or a capsule:
 * a core segment and a radius), `poly` (a convex polytope: a box, a triangle, a convex hull),
 * `heightfield` or `mesh`. `Collide(a, b)` lists the contacts of a rotating body's shape `a` with
 * another shape `b`: `{ point, normal, depth }`, the normal pointing from `b` to `a` and `depth`
 * > 0 for penetration (down to `-margin`: speculative contacts that keep resting manifolds alive).
 *
 * - round x round: closest points of the core segments, plus each end against the other segment
 *   (two contacts for parallel capsules);
 * - round x poly / heightfield / mesh: the closest surface point to each core point (a sphere's
 *   centre; a capsule's ends and points at most a radius apart);
 * - poly x poly (box-box, box-triangle, hull-hull): separating axes (face normals and edge
 *   cross products, preferring faces), then the incident face clipped against the reference
 *   face's sides (Sutherland-Hodgman), or the closest points of the two edges;
 * - poly x heightfield: each vertex against the terrain's bilinear surface (its plane at the
 *   vertex's x/z), plus every terrain sample inside the polytope (a peak under a box's face);
 * - poly x mesh: poly x triangle for the triangles in its bounds, front side only.
 *
 * Manifolds of more than four points are reduced to the deepest and the three that span the
 * largest area.
 */

/** Default speculative distance (m): contacts this far apart are kept. */
export const CONTACT_MARGIN = 0.02;

// Box topology: vertex i has the signs of bits 0 (x), 1 (y), 2 (z).
const BOX_FACES = [[1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]];
const BOX_NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const BOX_EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

/**
 * A convex polytope in world space with its face planes, side planes and edges.
 * @param {number[][]} verts - World vertices.
 * @param {Array<{ normal: number[], loop: number[] }>} faces - Outward unit normals and vertex loops.
 * @param {number[][]} edges - Vertex index pairs.
 * @returns {Object}
 */
export function MakePoly(verts, faces, edges) {
    const center = [0, 0, 0];
    for (const v of verts) for (let k = 0; k < 3; k++) center[k] += v[k] / verts.length;
    const built = faces.map(({ normal, loop }) => {
        const offset = M.dot(normal, verts[loop[0]]);
        const middle = [0, 0, 0];
        for (const i of loop) for (let k = 0; k < 3; k++) middle[k] += verts[i][k] / loop.length;
        const sides = loop.map((i, s) => {
            const a = verts[i], b = verts[loop[(s + 1) % loop.length]];
            let n = M.normalize(M.cross(M.sub(b, a), normal));
            if (M.dot(n, M.sub(middle, a)) > 0) n = M.scale(n, -1);
            return { normal: n, offset: M.dot(n, a) };
        });
        return { normal, loop, offset, sides };
    });
    // Unique edge directions (parallel edges share an axis).
    const directions = [];
    for (const [i, j] of edges) {
        const d = M.normalize(M.sub(verts[j], verts[i]));
        let group = directions.find(entry => Math.abs(M.dot(entry.dir, d)) > 1 - 1e-9);
        if (!group) directions.push(group = { dir: d, edges: [] });
        group.edges.push([i, j]);
    }
    let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const v of verts) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); }
    return { verts, faces: built, edges, directions, center, min, max };
}

/**
 * A box as a world polytope.
 * @param {number[]} center @param {number[]|null} rotation - Row-major 3x3, null = axis-aligned.
 * @param {number[]} half - Half extents.
 */
export function BoxPoly(center, rotation, half) {
    const r = rotation ?? M.identity();
    const verts = [];
    for (let i = 0; i < 8; i++) {
        const local = [i & 1 ? half[0] : -half[0], i & 2 ? half[1] : -half[1], i & 4 ? half[2] : -half[2]];
        verts.push(M.add(center, M.mulVec(r, local)));
    }
    const faces = BOX_FACES.map((loop, f) => ({ normal: M.mulVec(r, BOX_NORMALS[f]), loop }));
    return MakePoly(verts, faces, BOX_EDGES);
}

/** A triangle as a polytope with a front (`n`) and a back face. @param {number[][]} corners @param {number[]} n */
export function TrianglePoly(corners, n) {
    return MakePoly(corners, [{ normal: n, loop: [0, 1, 2] }, { normal: M.scale(n, -1), loop: [2, 1, 0] }], [[0, 1], [1, 2], [2, 0]]);
}

/**
 * The world shape view of a body's collider, or null when it has none it can collide with.
 * @param {Object} body - A `PhysicsWorld3D` body record.
 * @param {number[]|null} rotation - The body's rotation when it rotates.
 * @returns {Object|null}
 */
export function ShapeOf(body, rotation) {
    const collider = body.collider, transform = body.object.transform ?? body.object;
    if (collider instanceof SphereCollider3D) {
        const c = collider.GetCenter(transform, rotation);
        return { kind: "round", a: c, b: c, radius: collider.radius, body };
    }
    if (collider instanceof CapsuleCollider3D) {
        const [a, b] = collider.GetSegment(transform, rotation);
        return { kind: "round", a, b, radius: collider.radius, body };
    }
    if (collider instanceof BoxCollider3D) {
        return { kind: "poly", poly: BoxPoly(collider.GetCenter(transform, rotation), rotation, collider.size.map(value => value / 2)), body };
    }
    if (typeof collider?.WorldPoly === "function") return { kind: "poly", poly: collider.WorldPoly(transform, rotation), body };
    if (collider instanceof HeightfieldCollider3D) return { kind: "heightfield", terrain: collider.terrain, frame: TerrainFrame(collider.terrain), body };
    if (collider instanceof MeshCollider3D) {
        collider.Update(transform);
        return { kind: "mesh", mesh: collider, body };
    }
    return null;
}

/**
 * World bounds of a shape view (null for a heightfield: it is tested by its x/z extent).
 * @param {Object} shape
 * @returns {{ min: number[], max: number[] }|null}
 */
export function BoundsOf(shape) {
    if (shape.kind === "round") {
        const r = shape.radius;
        return { min: [0, 1, 2].map(k => Math.min(shape.a[k], shape.b[k]) - r), max: [0, 1, 2].map(k => Math.max(shape.a[k], shape.b[k]) + r) };
    }
    if (shape.kind === "poly") return { min: shape.poly.min, max: shape.poly.max };
    if (shape.kind === "mesh") {
        const b = shape.mesh.nodeBounds;
        return b.length ? { min: [b[0], b[1], b[2]], max: [b[3], b[4], b[5]] } : null;
    }
    return null;
}

/**
 * Contacts of shape `a` (a rotating body's) with shape `b`; normals point from b to a.
 * @param {Object} a - `round` or `poly`.
 * @param {Object} b - Any shape view.
 * @param {number} [margin=CONTACT_MARGIN]
 * @returns {Array<{ point: number[], normal: number[], depth: number }>}
 */
export function Collide(a, b, margin = CONTACT_MARGIN) {
    let contacts = [];
    if (a.kind === "round") {
        if (b.kind === "round") contacts = roundRound(a, b, margin);
        else if (b.kind === "poly") contacts = roundPoly(a, b.poly, margin, false);
        else if (b.kind === "heightfield") contacts = roundField(a, b.frame ?? TerrainFrame(b.terrain), margin);
        else if (b.kind === "mesh") contacts = roundMesh(a, b.mesh, margin);
    } else if (a.kind === "poly") {
        if (b.kind === "round") contacts = roundPoly(b, a.poly, margin, true);
        else if (b.kind === "poly") contacts = polyPoly(a.poly, b.poly, margin, null);
        else if (b.kind === "heightfield") contacts = polyField(a.poly, b.frame ?? TerrainFrame(b.terrain), margin);
        else if (b.kind === "mesh") contacts = polyMesh(a.poly, b.mesh, margin);
    }
    return contacts.length > 4 ? Reduce(contacts) : contacts;
}

/** Core points of a round shape: its ends, and points between at most a radius apart. */
function cores(round) {
    const length = M.length(M.sub(round.b, round.a));
    if (length < 1e-12) return [round.a];
    const count = Math.max(2, Math.ceil(length / Math.max(round.radius, 1e-6)) + 1);
    return Array.from({ length: count }, (_, i) => {
        const s = i / (count - 1);
        return [round.a[0] + (round.b[0] - round.a[0]) * s, round.a[1] + (round.b[1] - round.a[1]) * s, round.a[2] + (round.b[2] - round.a[2]) * s];
    });
}

/** @param {number[]} p @param {number[]} a @param {number[]} b */
export function ClosestOnSegment(p, a, b) {
    const ab = M.sub(b, a), lengthSq = M.dot(ab, ab);
    const s = lengthSq > 0 ? Math.min(1, Math.max(0, M.dot(M.sub(p, a), ab) / lengthSq)) : 0;
    return [a[0] + ab[0] * s, a[1] + ab[1] * s, a[2] + ab[2] * s];
}

/** Closest points of segments p1-q1 and p2-q2 (Ericson 5.1.9). */
function closestSegments(p1, q1, p2, q2) {
    const d1 = M.sub(q1, p1), d2 = M.sub(q2, p2), r = M.sub(p1, p2);
    const a = M.dot(d1, d1), e = M.dot(d2, d2), f = M.dot(d2, r);
    let s = 0, t = 0;
    if (a <= 1e-12 && e <= 1e-12) return [p1, p2];
    if (a <= 1e-12) { t = Math.min(1, Math.max(0, f / e)); }
    else {
        const c = M.dot(d1, r);
        if (e <= 1e-12) { s = Math.min(1, Math.max(0, -c / a)); }
        else {
            const b = M.dot(d1, d2), denom = a * e - b * b;
            s = denom > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / denom)) : 0;
            t = (b * s + f) / e;
            if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
            else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
        }
    }
    return [M.add(p1, M.scale(d1, s)), M.add(p2, M.scale(d2, t))];
}

/** A contact between core points pa (of a, radius ra) and pb (of b, radius rb). */
function sphereContact(pa, ra, pb, rb, margin, out) {
    const v = M.sub(pa, pb), d = M.length(v);
    if (d >= ra + rb + margin) return;
    const n = d > 1e-12 ? M.scale(v, 1 / d) : [0, 1, 0];
    const sa = M.sub(pa, M.scale(n, ra)), sb = M.add(pb, M.scale(n, rb));
    const point = M.scale(M.add(sa, sb), 0.5);
    if (out.some(c => M.length(M.sub(c.point, point)) < 1e-6)) return;
    out.push({ point, normal: n, depth: ra + rb - d });
}

function roundRound(a, b, margin) {
    const out = [];
    const [pa, pb] = closestSegments(a.a, a.b, b.a, b.b);
    sphereContact(pa, a.radius, pb, b.radius, margin, out);
    for (const e of [a.a, a.b]) sphereContact(e, a.radius, ClosestOnSegment(e, b.a, b.b), b.radius, margin, out);
    for (const e of [b.a, b.b]) sphereContact(ClosestOnSegment(e, a.a, a.b), a.radius, e, b.radius, margin, out);
    return out;
}

/**
 * Closest point of a polytope's surface to p: `distance` signed (negative inside), `normal`
 * outward (from the polytope towards p).
 * @param {Object} poly @param {number[]} p
 * @returns {{ point: number[], normal: number[], distance: number }}
 */
export function ClosestOnPoly(poly, p) {
    let deepest = -Infinity, face = null;
    for (const f of poly.faces) {
        const s = M.dot(f.normal, p) - f.offset;
        if (s > deepest) { deepest = s; face = f; }
    }
    if (deepest <= 0) return { point: M.sub(p, M.scale(face.normal, deepest)), normal: face.normal, distance: deepest };
    let best = null;
    for (const f of poly.faces) {
        const s = M.dot(f.normal, p) - f.offset;
        if (s <= 0) continue;
        const q = M.sub(p, M.scale(f.normal, s));
        if (f.sides.every(side => M.dot(side.normal, q) <= side.offset + 1e-12)) {
            if (!best || s < best.distance) best = { point: q, normal: f.normal, distance: s };
        }
    }
    if (best) return best;
    for (const [i, j] of poly.edges) {
        const q = ClosestOnSegment(p, poly.verts[i], poly.verts[j]);
        const d = M.length(M.sub(p, q));
        if (!best || d < best.distance) best = { point: q, normal: d > 1e-12 ? M.scale(M.sub(p, q), 1 / d) : face.normal, distance: d };
    }
    return /** @type {{ point: number[], normal: number[], distance: number }} */ (best);
}

/** A round shape against a polytope; `flip`: the polytope is the rotating body `a`. */
function roundPoly(round, poly, margin, flip) {
    const out = [];
    for (const c of cores(round)) {
        const hit = ClosestOnPoly(poly, c);
        if (hit.distance >= round.radius + margin) continue;
        const surface = M.sub(c, M.scale(hit.normal, round.radius));
        const point = M.scale(M.add(surface, hit.point), 0.5);
        out.push({ point, normal: flip ? M.scale(hit.normal, -1) : hit.normal, depth: round.radius - hit.distance });
    }
    return out;
}

/**
 * A terrain's transform and inverse, computed once, with the same `HeightAt` / `NormalAt` /
 * `Contains` arithmetic as `Terrain3D` (which recomputes them per call): bit-identical results.
 * @param {Object} terrain - A `Terrain3D`.
 */
export function TerrainFrame(terrain) {
    const matrix = terrain.transform.GetMatrix(Mat4.create()), inverse = Mat4.create();
    if (!Mat4.invert(inverse, matrix)) Mat4.identity(inverse);
    const local = (x, z) => [inverse[0] * x + inverse[8] * z + inverse[12], inverse[2] * x + inverse[10] * z + inverse[14]];
    return {
        terrain, matrix, inverse,
        local,
        contains(x, z) { const [lx, lz] = local(x, z); return Math.abs(lx) <= terrain.size[0] / 2 && Math.abs(lz) <= terrain.size[1] / 2; },
        heightAt(x, z) {
            const [lx, lz] = local(x, z), y = terrain.LocalHeightAt(lx, lz);
            return matrix[1] * lx + matrix[5] * y + matrix[9] * lz + matrix[13];
        },
        normalAt(x, z) {
            const [lx, lz] = local(x, z), n = terrain.LocalNormalAt(lx, lz);
            const w = [0, 1, 2].map(row => inverse[row * 4] * n[0] + inverse[row * 4 + 1] * n[1] + inverse[row * 4 + 2] * n[2]);
            const length = Math.hypot(w[0], w[1], w[2]) || 1;
            return [w[0] / length, w[1] / length, w[2] / length];
        },
    };
}

/**
 * The terrain's closest surface point to c (PhysicsWorld3D's heightfield contacts): the foot of
 * the perpendicular, iterated on `HeightAt` / `NormalAt`. `frame` (a `TerrainFrame`) saves the
 * terrain's matrix work.
 */
export function SurfaceContact(terrain, c, reach, frame = null) {
    const gap = EdgeGap(terrain, c, frame);
    if (gap > 0 && gap >= reach) return { point: null, normal: null, distance: gap };
    const heightAt = frame ? frame.heightAt : (x, z) => terrain.HeightAt(x, z);
    const normalAt = frame ? frame.normalAt : (x, z) => terrain.NormalAt(x, z);
    let x = c[0], z = c[2], n = [0, 1, 0];
    // The terrain's own calls converge to 1e-10; a frame (rotating bodies, every tick) to 1e-6 m.
    const tolerance = frame ? 1e-6 : 1e-10;
    for (let iteration = 0; iteration < 16; iteration++) {
        const y = heightAt(x, z);
        n = normalAt(x, z);
        const s = (c[0] - x) * n[0] + (c[1] - y) * n[1] + (c[2] - z) * n[2];
        const nx = c[0] - s * n[0], nz = c[2] - s * n[2];
        const moved = Math.abs(nx - x) + Math.abs(nz - z);
        x = nx; z = nz;
        if (moved < tolerance) break;
    }
    const y = heightAt(x, z);
    n = normalAt(x, z);
    const s = (c[0] - x) * n[0] + (c[1] - y) * n[1] + (c[2] - z) * n[2];
    return { point: [x, y, z], normal: n, distance: s };
}

/** World horizontal distance (a lower bound) from x/z of `c` to the terrain's extent; 0 inside. */
export function EdgeGap(terrain, c, frame = null) {
    const [lx, lz] = frame ? frame.local(c[0], c[2]) : terrain.ToLocal(c[0], c[2]);
    const gx = Math.max(0, Math.abs(lx) - terrain.size[0] / 2), gz = Math.max(0, Math.abs(lz) - terrain.size[1] / 2);
    if (gx === 0 && gz === 0) return 0;
    const m = frame ? frame.matrix : terrain.transform.GetMatrix();
    const scale = Math.min(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[8], m[9], m[10]));
    return Math.hypot(gx, gz) * scale;
}

function roundField(round, frame, margin) {
    const out = [];
    for (const c of cores(round)) {
        // Far above the surface (more than the reach, vertically): no contact.
        if (frame.contains(c[0], c[2]) && c[1] - frame.heightAt(c[0], c[2]) > 2 * (round.radius + margin) + 1) continue;
        const hit = SurfaceContact(frame.terrain, c, round.radius + margin, frame);
        if (!hit.point || hit.distance >= round.radius + margin) continue;
        const surface = M.sub(c, M.scale(hit.normal, round.radius));
        out.push({ point: M.scale(M.add(surface, hit.point), 0.5), normal: hit.normal, depth: round.radius - hit.distance });
    }
    return out;
}

function roundMesh(round, mesh, margin) {
    const out = [];
    for (const c of cores(round)) {
        const hit = mesh.Closest(c, round.radius + margin);
        if (!hit.point || hit.distance >= round.radius + margin) continue;
        const surface = M.sub(c, M.scale(hit.normal, round.radius));
        out.push({ point: M.scale(M.add(surface, hit.point), 0.5), normal: hit.normal, depth: round.radius - hit.distance });
    }
    return out;
}

/** [min, max] of a polytope's projection on an axis. */
function project(poly, axis) {
    let min = Infinity, max = -Infinity;
    for (const v of poly.verts) {
        const d = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
        if (d < min) min = d;
        if (d > max) max = d;
    }
    return [min, max];
}

/**
 * Polytope a against polytope b. `front`: b is a one-sided triangle with this front normal (a
 * body behind it does not touch it, and its face is the preferred axis).
 */
function polyPoly(a, b, margin, front) {
    // Overlap on an axis, oriented so the normal points from b to a.
    const test = axis => {
        const [minA, maxA] = project(a, axis), [minB, maxB] = project(b, axis);
        const up = maxB - minA, down = maxA - minB;
        return up <= down ? { depth: up, normal: axis } : { depth: down, normal: M.scale(axis, -1) };
    };
    let faceA = null, faceB = null;
    for (const f of a.faces) {
        const r = test(f.normal);
        if (r.depth < -margin) return [];
        if (!faceA || r.depth < faceA.depth) faceA = r;
    }
    if (front) {
        const [minA] = project(a, front), offset = M.dot(front, b.verts[0]);
        faceB = { depth: offset - minA, normal: front };
        if (faceB.depth < -margin) return [];
        const [, maxA] = project(a, front);
        if (maxA < offset) return []; // Wholly behind the front side.
    } else {
        for (const f of b.faces) {
            const r = test(f.normal);
            if (r.depth < -margin) return [];
            if (!faceB || r.depth < faceB.depth) faceB = r;
        }
    }
    let edge = null;
    for (const da of a.directions) for (const db of b.directions) {
        const c = M.cross(da.dir, db.dir), length = M.length(c);
        if (length < 1e-6) continue;
        const r = test(M.scale(c, 1 / length));
        if (r.depth < -margin) return [];
        if (!edge || r.depth < edge.depth) edge = { ...r, da, db };
    }
    // Prefer b's face (the static one), then a's, then an edge axis that is clearly better.
    const faceTolerance = front ? 0.02 : 0.005;
    const useB = faceB.depth <= faceA.depth + faceTolerance + 0.05 * Math.abs(faceA.depth);
    const face = useB ? faceB : faceA;
    if (edge && edge.depth < face.depth - 0.005 - 0.05 * Math.abs(face.depth) && !front) return edgeContact(a, b, edge);
    if (edge && front && edge.depth < face.depth - 0.02 - 0.1 * Math.abs(face.depth)) return edgeContact(a, b, edge);
    return faceContacts(a, b, useB ? "b" : "a", face.normal, margin);
}

function edgeContact(a, b, edge) {
    const n = edge.normal;
    // a's edge furthest towards b (-n), b's edge furthest towards a (+n).
    const pick = (poly, group, sign) => {
        let best = null, score = -Infinity;
        for (const [i, j] of group.edges) {
            const s = sign * (M.dot(poly.verts[i], n) + M.dot(poly.verts[j], n));
            if (s > score) { score = s; best = [poly.verts[i], poly.verts[j]]; }
        }
        return best;
    };
    const [a0, a1] = pick(a, edge.da, -1), [b0, b1] = pick(b, edge.db, 1);
    const [pa, pb] = closestSegments(a0, a1, b0, b1);
    return [{ point: M.scale(M.add(pa, pb), 0.5), normal: n, depth: edge.depth }];
}

/** Clips the incident face against the reference face's sides; `owner` has the reference face. */
function faceContacts(a, b, owner, n, margin) {
    // n points from b to a. The reference face faces the other polytope.
    const refPoly = owner === "b" ? b : a, incPoly = owner === "b" ? a : b;
    const toward = owner === "b" ? n : M.scale(n, -1);
    let ref = null, refDot = -Infinity, inc = null, incDot = Infinity;
    for (const f of refPoly.faces) { const d = M.dot(f.normal, toward); if (d > refDot) { refDot = d; ref = f; } }
    for (const f of incPoly.faces) { const d = M.dot(f.normal, toward); if (d < incDot) { incDot = d; inc = f; } }
    let polygon = inc.loop.map(i => incPoly.verts[i]);
    for (const side of ref.sides) {
        const next = [];
        for (let i = 0; i < polygon.length; i++) {
            const p = polygon[i], q = polygon[(i + 1) % polygon.length];
            const dp = M.dot(side.normal, p) - side.offset, dq = M.dot(side.normal, q) - side.offset;
            if (dp <= 0) next.push(p);
            if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) next.push(M.add(p, M.scale(M.sub(q, p), dp / (dp - dq))));
        }
        polygon = next;
        if (!polygon.length) break;
    }
    const out = [];
    const normal = owner === "b" ? ref.normal : M.scale(ref.normal, -1);
    for (const p of polygon) {
        const s = M.dot(ref.normal, p) - ref.offset;
        if (s > margin) continue;
        out.push({ point: M.sub(p, M.scale(ref.normal, s / 2)), normal, depth: -s });
    }
    return out;
}

function polyField(poly, frame, margin) {
    const out = [], terrain = frame.terrain;
    for (const v of poly.verts) {
        if (!frame.contains(v[0], v[2])) continue;
        const height = frame.heightAt(v[0], v[2]);
        // The plane distance is (y - height) n_y: with n_y >= 0.3 (slopes up to ~73 degrees) a
        // vertex this high above is out of reach.
        if (v[1] - height > margin / 0.3) continue;
        const n = frame.normalAt(v[0], v[2]);
        const s = (v[1] - height) * n[1];
        if (s >= margin) continue;
        out.push({ point: M.sub(v, M.scale(n, s / 2)), normal: n, depth: -s });
    }
    // Terrain samples inside the polytope (a bump under a face).
    const m = frame.matrix;
    const corners = [[poly.min[0], poly.min[2]], [poly.max[0], poly.min[2]], [poly.min[0], poly.max[2]], [poly.max[0], poly.max[2]]].map(([x, z]) => frame.local(x, z));
    const [cx, cz] = terrain.cellSize;
    const lx0 = Math.min(...corners.map(c => c[0])), lx1 = Math.max(...corners.map(c => c[0]));
    const lz0 = Math.min(...corners.map(c => c[1])), lz1 = Math.max(...corners.map(c => c[1]));
    const i0 = Math.max(0, Math.ceil((lx0 + terrain.size[0] / 2) / cx)), i1 = Math.min(terrain.width - 1, Math.floor((lx1 + terrain.size[0] / 2) / cx));
    const j0 = Math.max(0, Math.ceil((lz0 + terrain.size[1] / 2) / cz)), j1 = Math.min(terrain.depth - 1, Math.floor((lz1 + terrain.size[1] / 2) / cz));
    if (i1 < i0 || j1 < j0) return out;
    const stride = Math.max(1, Math.ceil(Math.max(i1 - i0 + 1, j1 - j0 + 1) / 16));
    for (let j = j0; j <= j1; j += stride) for (let i = i0; i <= i1; i += stride) {
        const lx = -terrain.size[0] / 2 + i * cx, lz = -terrain.size[1] / 2 + j * cz, ly = (terrain.effectiveHeights ?? terrain.heights)[j * terrain.width + i] * terrain.heightScale;
        const g = [0, 1, 2].map(k => m[k] * lx + m[4 + k] * ly + m[8 + k] * lz + m[12 + k]);
        if (g[1] < poly.min[1] - margin || g[1] > poly.max[1]) continue;
        if (poly.faces.some(f => M.dot(f.normal, g) - f.offset > 0)) continue;
        const n = frame.normalAt(g[0], g[2]);
        let lowest = Infinity;
        for (const v of poly.verts) lowest = Math.min(lowest, M.dot(v, n));
        const depth = M.dot(g, n) - lowest;
        if (depth > 0) out.push({ point: g, normal: n, depth });
    }
    return out;
}

/** Scratch of `polyMesh` (not re-entered): the query box and the triangles in it. */
const meshMin = [0, 0, 0], meshMax = [0, 0, 0], meshTriangles = [];

function polyMesh(poly, mesh, margin) {
    const out = [];
    for (let k = 0; k < 3; k++) { meshMin[k] = poly.min[k] - margin; meshMax[k] = poly.max[k] + margin; }
    meshTriangles.length = 0;
    const w = mesh.world, normals = mesh.normals, center = poly.center, verts = poly.verts;
    for (const t of mesh.Query(meshMin, meshMax, meshTriangles)) {
        const o = t * 9, nx = normals[t * 3], ny = normals[t * 3 + 1], nz = normals[t * 3 + 2];
        // One-sided: a body whose centre is behind the triangle does not touch it.
        if ((center[0] - w[o]) * nx + (center[1] - w[o + 1]) * ny + (center[2] - w[o + 2]) * nz < 0) continue;
        // The front-face test of `polyPoly`, before the triangle's polytope is built: farther than
        // the margin above its plane, or wholly behind it, gives no contact (same arithmetic).
        const offset = nx * w[o] + ny * w[o + 1] + nz * w[o + 2];
        let lowest = Infinity, highest = -Infinity;
        for (const v of verts) {
            const d = v[0] * nx + v[1] * ny + v[2] * nz;
            if (d < lowest) lowest = d;
            if (d > highest) highest = d;
        }
        if (offset - lowest < -margin || highest < offset) continue;
        const n = mesh.Normal(t);
        for (const c of polyPoly(poly, TrianglePoly(mesh.Triangle(t), n), margin, n)) out.push(c);
    }
    return out;
}

/**
 * The deepest contact and the three that span the largest area with it.
 * @param {Array<{ point: number[], normal: number[], depth: number }>} contacts
 */
export function Reduce(contacts) {
    let a = contacts[0];
    for (const c of contacts) if (c.depth > a.depth) a = c;
    let b = null, far = -1;
    for (const c of contacts) { const d = M.length(M.sub(c.point, a.point)); if (d > far) { far = d; b = c; } }
    let c3 = null, area = -1;
    for (const c of contacts) { const s = M.length(M.cross(M.sub(c.point, a.point), M.sub(c.point, b.point))); if (s > area) { area = s; c3 = c; } }
    let d4 = null, added = -1;
    for (const c of contacts) {
        if (c === a || c === b || c === c3) continue;
        const s = M.length(M.cross(M.sub(c.point, a.point), M.sub(c.point, b.point)))
            + M.length(M.cross(M.sub(c.point, b.point), M.sub(c.point, c3.point)))
            + M.length(M.cross(M.sub(c.point, c3.point), M.sub(c.point, a.point)));
        if (s > added) { added = s; d4 = c; }
    }
    const result = [a];
    for (const c of [b, c3, d4]) if (c && !result.includes(c)) result.push(c);
    return result;
}
