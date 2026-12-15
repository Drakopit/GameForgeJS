import { PbdColliders } from "../../core/Pbd/PbdColliders.js";
import { SphereCollider3D } from "../Physics/SphereCollider3D.js";
import { CapsuleCollider3D } from "../Physics/CapsuleCollider3D.js";
import { BoxCollider3D } from "../Physics/BoxCollider3D.js";
import { MeshCollider3D } from "../Physics/MeshCollider3D.js";
import { HeightfieldCollider3D } from "../Physics/HeightfieldCollider3D.js";
import { ConvexCollider3D } from "../Physics/ConvexCollider3D.js";
import { Collider3D } from "../Physics/Collider3D.js";
/** @import { PbdSolver } from "../../core/Pbd/PbdSolver.js" */
/** @import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js" */
/** @import { PbdAnchor } from "./PbdAnchors3D.js" */

/** Scratch rotation (row-major 3x3) of the body being placed. */
const ROTATION = new Float64Array(9);

/**
 * A rotating body's rotation (its `Rigidbody3D.orientation`), a static convex hull's (its
 * transform's Euler angles, R = Rx·Ry·Rz), or null (axis-aligned / upright, as `PhysicsWorld3D`
 * places a static box or capsule). Written to `ROTATION`.
 * @param {any} body @param {any} collider @param {any} transform
 * @returns {Float64Array|null}
 */
function rotationOf(body, collider, transform) {
    const rb = body?.rigidbody;
    if (rb?.rotates && !rb.isKinematic) {
        const [x, y, z, w] = rb.orientation;
        const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
        const r = ROTATION;
        r[0] = 1 - 2 * (yy + zz); r[1] = 2 * (xy - wz); r[2] = 2 * (xz + wy);
        r[3] = 2 * (xy + wz); r[4] = 1 - 2 * (xx + zz); r[5] = 2 * (yz - wx);
        r[6] = 2 * (xz - wy); r[7] = 2 * (yz + wx); r[8] = 1 - 2 * (xx + yy);
        return r;
    }
    if (collider instanceof ConvexCollider3D && transform.rotation) {
        const e = transform.rotation;
        const cx = Math.cos(e.x), sx = Math.sin(e.x), cy = Math.cos(e.y), sy = Math.sin(e.y), cz = Math.cos(e.z), sz = Math.sin(e.z);
        // Rx * Ry * Rz, row-major.
        const r = ROTATION;
        r[0] = cy * cz; r[1] = -cy * sz; r[2] = sy;
        r[3] = sx * sy * cz + cx * sz; r[4] = -sx * sy * sz + cx * cz; r[5] = -sx * cy;
        r[6] = -cx * sy * cz + sx * sz; r[7] = cx * sy * sz + sx * cz; r[8] = cx * cy;
        return r;
    }
    return null;
}

/**
 * A static triangle mesh (`MeshCollider3D`) as a custom PBD shape: closest point over its
 * bounding-volume tree, two-sided (like the mesh's contacts with round bodies), no allocation.
 */
export class PbdMeshShape {
    /** @param {MeshCollider3D} collider @param {any} transform */
    constructor(collider, transform) {
        this.collider = collider;
        this.transform = transform;
        this.stack = new Int32Array(64);
    }

    /** Rebuilds the mesh's world triangles when its transform moved (`MeshCollider3D.Update`). */
    Update() {
        this.collider.Update(this.transform);
    }

    /** @param {Float64Array} p @param {number} o @param {Float64Array} out - in: out[0] = reach */
    Closest(p, o, out) {
        const px = p[o], py = p[o + 1], pz = p[o + 2], reach = out[0];
        const m = this.collider, b = m.nodeBounds, nodes = m.nodes, order = m.order, w = m.world;
        if (!nodes.length) return false;
        let stack = this.stack, top = 0, best = reach * reach, hit = -1, qx = 0, qy = 0, qz = 0;
        stack[top++] = 0;
        while (top > 0) {
            const node = stack[--top], o = node * 6;
            // Squared distance from the point to the node's box.
            const dx = Math.max(b[o] - px, 0, px - b[o + 3]), dy = Math.max(b[o + 1] - py, 0, py - b[o + 4]), dz = Math.max(b[o + 2] - pz, 0, pz - b[o + 5]);
            if (dx * dx + dy * dy + dz * dz > best) continue;
            if (nodes[node * 3] < 0) {
                const first = nodes[node * 3 + 1], count = nodes[node * 3 + 2];
                for (let i = first; i < first + count; i++) {
                    const t = order[i], s = t * 9;
                    closestOnTriangle(px, py, pz, w[s], w[s + 1], w[s + 2], w[s + 3], w[s + 4], w[s + 5], w[s + 6], w[s + 7], w[s + 8], CLOSEST);
                    const ex = px - CLOSEST[0], ey = py - CLOSEST[1], ez = pz - CLOSEST[2], d2 = ex * ex + ey * ey + ez * ez;
                    if (d2 < best || (d2 === best && t < hit)) { best = d2; hit = t; qx = CLOSEST[0]; qy = CLOSEST[1]; qz = CLOSEST[2]; }
                }
            } else {
                if (top + 2 > stack.length) { const next = new Int32Array(stack.length * 2); next.set(stack); this.stack = stack = next; }
                stack[top++] = nodes[node * 3 + 1];
                stack[top++] = nodes[node * 3];
            }
        }
        if (hit < 0) return false;
        const d = Math.sqrt(best);
        out[0] = d;
        if (d > 1e-9) { out[1] = (px - qx) / d; out[2] = (py - qy) / d; out[3] = (pz - qz) / d; }
        else { out[1] = m.normals[hit * 3]; out[2] = m.normals[hit * 3 + 1]; out[3] = m.normals[hit * 3 + 2]; }
        return true;
    }
}

const CLOSEST = new Float64Array(3);

/** A terrain heightfield (`HeightfieldCollider3D`) as a custom PBD shape: below the surface is inside. */
export class PbdHeightfieldShape {
    /** @param {HeightfieldCollider3D} collider */
    constructor(collider) {
        this.terrain = collider.terrain;
    }

    /** @param {Float64Array} p @param {number} o @param {Float64Array} out - in: out[0] = reach */
    Closest(p, o, out) {
        const px = p[o], py = p[o + 1], pz = p[o + 2], reach = out[0];
        const h = this.terrain.HeightAt(px, pz);
        if (!Number.isFinite(h) || py - h > reach) return false;
        const e = 0.05, hx = this.terrain.HeightAt(px + e, pz), hz = this.terrain.HeightAt(px, pz + e);
        let nx = -((Number.isFinite(hx) ? hx : h) - h) / e, ny = 1, nz = -((Number.isFinite(hz) ? hz : h) - h) / e;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx /= l; ny /= l; nz /= l;
        out[0] = (py - h) * ny;
        out[1] = nx; out[2] = ny; out[3] = nz;
        return true;
    }
}

/** A convex hull (`ConvexCollider3D`) as a custom PBD shape: the deepest face plane (exact inside). */
export class PbdConvexShape {
    /** @param {ConvexCollider3D} collider @param {any} transform @param {any} [body] */
    constructor(collider, transform, body = null) {
        this.collider = collider;
        this.transform = transform;
        this.body = body;
        const faces = collider.faces, o = collider.offset;
        /** Local face planes: normal xyz, offset (n · p = d on the face). */
        this.planes = new Float64Array(faces.length * 4);
        faces.forEach((face, k) => {
            const v = collider.vertices[face.loop[0]];
            this.planes[k * 4] = face.normal[0]; this.planes[k * 4 + 1] = face.normal[1]; this.planes[k * 4 + 2] = face.normal[2];
            this.planes[k * 4 + 3] = face.normal[0] * (v[0] + o[0]) + face.normal[1] * (v[1] + o[1]) + face.normal[2] * (v[2] + o[2]);
        });
        this.rotation = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
        this.position = new Float64Array(3);
    }

    /** Takes the body's current pose. */
    Update() {
        const r = rotationOf(this.body, this.collider, this.transform);
        if (r) this.rotation.set(r); else this.rotation.set(IDENTITY3);
        const p = this.transform.position;
        this.position[0] = p[0]; this.position[1] = p[1]; this.position[2] = p[2];
    }

    /** @param {Float64Array} p @param {number} o @param {Float64Array} out - in: out[0] = reach */
    Closest(p, o, out) {
        const px = p[o], py = p[o + 1], pz = p[o + 2], reach = out[0];
        const R = this.rotation, P = this.position, planes = this.planes;
        const dx = px - P[0], dy = py - P[1], dz = pz - P[2];
        const lx = R[0] * dx + R[3] * dy + R[6] * dz, ly = R[1] * dx + R[4] * dy + R[7] * dz, lz = R[2] * dx + R[5] * dy + R[8] * dz;
        let best = -Infinity, face = 0;
        for (let k = 0; k < planes.length; k += 4) {
            const s = planes[k] * lx + planes[k + 1] * ly + planes[k + 2] * lz - planes[k + 3];
            if (s > best) { best = s; face = k; }
        }
        if (best > reach) return false;
        const nx = planes[face], ny = planes[face + 1], nz = planes[face + 2];
        out[0] = best;
        out[1] = R[0] * nx + R[1] * ny + R[2] * nz; out[2] = R[3] * nx + R[4] * ny + R[5] * nz; out[3] = R[6] * nx + R[7] * ny + R[8] * nz;
        return true;
    }
}

const IDENTITY3 = Object.freeze([1, 0, 0, 0, 1, 0, 0, 0, 1]);

/**
 * Feeds a `PbdSolver`'s colliders from the engine's collision shapes every fixed step (PHY-01):
 * the bodies of a `PhysicsWorld3D` (static, kinematic, translating and rotating; spheres,
 * capsules, boxes, convex hulls, triangle meshes and terrain heightfields; triggers skipped; a
 * collider is used when the cloth's `mask` has its layer) and shapes of its own: colliders placed
 * by a transform, and capsules or spheres between `PbdAnchor`s (a character's bones).
 *
 * The world's bodies are re-read each step, so bodies added or removed later are picked up. Only
 * colliders whose bounds meet the cloth's are tested (`PbdSolver` culls them each step).
 *
 * @example
 * const shapes = new PbdColliders3D(solver, { world, mask: 0xFFFFFFFF });
 * shapes.AddBoneCapsule(new BoneAnchor(animator, "Spine"), new BoneAnchor(animator, "Neck"), 0.16);
 * solver.beforeStep = () => shapes.Update();
 */
export class PbdColliders3D {
    /**
     * @param {PbdSolver} solver
     * @param {Object} [options]
     * @param {PhysicsWorld3D|null} [options.world=null] - Its bodies collide.
     * @param {number} [options.mask=0xFFFFFFFF] - Layers that collide.
     * @param {(body: any) => boolean} [options.filter] - Bodies to skip return false.
     */
    constructor(solver, { world = null, mask = Collider3D.ALL_LAYERS, filter = null } = {}) {
        this.solver = solver;
        this.world = world;
        this.mask = mask >>> 0;
        this.filter = filter;
        /** @type {Array<{ body: any, collider: any, transform: any, slot: number, shape: any, anchors?: PbdAnchor[], radius?: number, offsets?: number[][] }>} */
        this.entries = [];
        /** @type {Map<any, any>} World body -> entry. */
        this.#byBody = new Map();
    }

    #byBody;
    #scratch = new Float64Array(6);

    /**
     * Adds an engine collider placed by a transform (not part of a world).
     * @param {Collider3D} collider
     * @param {any} transform - Its `Transform3D` (or anything with `position`).
     * @returns {any} The entry.
     */
    Add(collider, transform) {
        return this.#Entry({ object: { transform }, collider }, collider, transform);
    }

    /**
     * A capsule (or a sphere, with one anchor) that follows anchors (bones, nodes): a character's
     * limbs and torso for its cape and hair.
     * @param {PbdAnchor} a @param {PbdAnchor|null} b
     * @param {number} radius
     * @param {Object} [options]
     * @param {number[]} [options.offsetA=[0,0,0]] - Point in a's frame.
     * @param {number[]} [options.offsetB=[0,0,0]] - Point in b's frame.
     * @param {number} [options.friction=0.4]
     * @returns {any} The entry.
     */
    AddBoneCapsule(a, b, radius, { offsetA = [0, 0, 0], offsetB = [0, 0, 0], friction = 0.4 } = {}) {
        const C = this.solver.colliders;
        const slot = C.Add(b ? PbdColliders.CAPSULE : PbdColliders.SPHERE, friction);
        const entry = { body: null, collider: null, transform: null, slot, shape: null, anchors: b ? [a, b] : [a], radius, offsets: [offsetA, offsetB] };
        this.entries.push(entry);
        return entry;
    }

    #Entry(body, collider, transform) {
        const C = this.solver.colliders;
        let kind = -1, shape = null;
        if (collider instanceof SphereCollider3D) kind = PbdColliders.SPHERE;
        else if (collider instanceof CapsuleCollider3D) kind = PbdColliders.CAPSULE;
        else if (collider instanceof BoxCollider3D) kind = PbdColliders.BOX;
        else if (collider instanceof MeshCollider3D) { kind = PbdColliders.CUSTOM; shape = new PbdMeshShape(collider, transform); }
        else if (collider instanceof HeightfieldCollider3D) { kind = PbdColliders.CUSTOM; shape = new PbdHeightfieldShape(collider); }
        else if (collider instanceof ConvexCollider3D) { kind = PbdColliders.CUSTOM; shape = new PbdConvexShape(collider, transform, body); }
        if (kind < 0) return null;
        const slot = C.Add(kind, collider.friction ?? 0.6, shape);
        const entry = { body, collider, transform, slot, shape };
        this.entries.push(entry);
        return entry;
    }

    /** Places every shape for the coming fixed step (call from the solver's `beforeStep`). */
    Update() {
        const world = this.world;
        if (world) {
            for (const body of world.bodies) {
                const collider = body.collider;
                if (!collider || collider.isTrigger || body.enabled === false || !Collider3D.MaskHas(this.mask, collider.layer)) continue;
                if (this.filter && !this.filter(body)) continue;
                if (!this.#byBody.has(body)) this.#byBody.set(body, this.#Entry(body, collider, body.object?.transform ?? body.object));
            }
        }
        const C = this.solver.colliders, s = this.#scratch;
        for (const entry of this.entries) {
            if (!entry) continue;
            const k = entry.slot;
            if (entry.anchors) {
                const [a, b] = entry.anchors;
                a.Point(entry.offsets[0], s, 0);
                if (b) { b.Point(entry.offsets[1], s, 3); C.SetCapsule(k, s[0], s[1], s[2], s[3], s[4], s[5], entry.radius); }
                else C.SetSphere(k, s[0], s[1], s[2], entry.radius);
                continue;
            }
            const body = entry.body, collider = entry.collider, transform = entry.transform;
            if (body && world && (body.enabled === false || !world.bodies.includes(body))) {
                // Removed or disabled: park it out of reach.
                C.SetSphere(k, 0, -1e9, 0, 0);
                continue;
            }
            const p = transform.position, o = collider.offset ?? ZERO;
            const r = rotationOf(body, collider, transform);
            let cx = p[0] + o[0], cy = p[1] + o[1], cz = p[2] + o[2];
            if (r) {
                cx = p[0] + r[0] * o[0] + r[1] * o[1] + r[2] * o[2];
                cy = p[1] + r[3] * o[0] + r[4] * o[1] + r[5] * o[2];
                cz = p[2] + r[6] * o[0] + r[7] * o[1] + r[8] * o[2];
            }
            switch (C.kinds[k]) {
                case PbdColliders.SPHERE: C.SetSphere(k, cx, cy, cz, collider.radius); break;
                case PbdColliders.CAPSULE: {
                    const half = collider.height / 2 - collider.radius;
                    const ax = r ? r[1] * half : 0, ay = r ? r[4] * half : half, az = r ? r[7] * half : 0;
                    C.SetCapsule(k, cx - ax, cy - ay, cz - az, cx + ax, cy + ay, cz + az, collider.radius);
                    break;
                }
                case PbdColliders.BOX: C.SetBox(k, cx, cy, cz, collider.size[0] / 2, collider.size[1] / 2, collider.size[2] / 2, r); break;
                default: {
                    if (entry.shape?.Update) entry.shape.Update();
                    if (collider instanceof MeshCollider3D && collider.nodeBounds.length >= 6) {
                        const b = collider.nodeBounds;
                        C.SetCustomBounds(k, b[0], b[1], b[2], b[3], b[4], b[5]);
                    } else C.SetCustomBounds(k);
                }
            }
        }
    }
}

const ZERO = Object.freeze([0, 0, 0]);

/**
 * Closest point of triangle abc to p (Ericson 5.1.5), in scalars, into `out`.
 * @param {number} px @param {number} py @param {number} pz
 * @param {number} ax @param {number} ay @param {number} az
 * @param {number} bx @param {number} by @param {number} bz
 * @param {number} cx @param {number} cy @param {number} cz
 * @param {Float64Array} out
 */
export function closestOnTriangle(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz, out) {
    const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
    const apx = px - ax, apy = py - ay, apz = pz - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    if (d1 <= 0 && d2 <= 0) { out[0] = ax; out[1] = ay; out[2] = az; return; }
    const bpx = px - bx, bpy = py - by, bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { out[0] = bx; out[1] = by; out[2] = bz; return; }
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); out[0] = ax + abx * v; out[1] = ay + aby * v; out[2] = az + abz * v; return; }
    const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) { out[0] = cx; out[1] = cy; out[2] = cz; return; }
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); out[0] = ax + acx * w; out[1] = ay + acy * w; out[2] = az + acz * w; return; }
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
        const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        out[0] = bx + (cx - bx) * w; out[1] = by + (cy - by) * w; out[2] = bz + (cz - bz) * w; return;
    }
    const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
    out[0] = ax + abx * v + acx * w; out[1] = ay + aby * v + acy * w; out[2] = az + abz * v + acz * w;
}
