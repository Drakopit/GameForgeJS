import { RigidMath3D as M } from "./RigidMath3D.js";

/**
 * Sequential-impulse contact solver of physics v2 (SC2-05), internal to `PhysicsWorld3D`.
 *
 * Each contact point is a non-penetration constraint along its normal plus two friction
 * constraints in its tangent plane (Coulomb pyramid: |f_t| <= friction x the normal impulse, per
 * tangent axis), solved by projected Gauss-Seidel over `iterations` passes with:
 * - warm starting: a contact that persists (same pair, same point in the first body's frame)
 *   starts from last tick's impulses, which is what keeps stacks still;
 * - restitution: an approach faster than `RESTITUTION_THRESHOLD` bounces back at `restitution` x
 *   its speed;
 * - speculative contacts: a gap of g allows an approach of g / h this tick, so close bodies meet
 *   without overshoot;
 * - split impulses for penetration: positions are corrected by separate pseudo velocities that
 *   move the bodies but are not kept, so pushing out adds no energy (no popping or jitter).
 *
 * The second body of a pair is either another rotating body (both respond) or something that
 * does not respond: a static collider, a kinematic body, or a translating (v1) body, which keeps
 * its own velocity.
 */
export class ContactSolver3D {
    /** Approach speed (m/s) under which contacts do not bounce. */
    static RESTITUTION_THRESHOLD = 1;
    /** Penetration (m) left uncorrected, so resting contacts persist. */
    static SLOP = 0.005;
    /** Share of the penetration (beyond the slop) removed per tick. */
    static BAUMGARTE = 0.2;
    /** Largest separation speed of the position correction (m/s). */
    static MAX_CORRECTION = 4;

    constructor() {
        /** @type {Map<string, Array<Object>>} Last tick's contacts per pair key, for warm starting. */
        this.cache = new Map();
    }

    /**
     * Solves one tick's manifolds: changes the rotating bodies' velocities, and leaves their
     * position-correction velocities in `state.pseudoV` / `state.pseudoW`.
     * @param {Array<Object>} manifolds - `{ key, a, b, bVelocity, friction, restitution, contacts }`.
     * @param {number} h - Seconds.
     * @param {number} iterations
     */
    Solve(manifolds, h, iterations) {
        const next = new Map();
        const points = [];
        for (const manifold of manifolds) {
            const old = this.cache.get(manifold.key) ?? [];
            const used = new Set();
            const kept = [];
            for (const contact of manifold.contacts) {
                const point = this.#prepare(manifold, contact, h);
                // Warm start from the nearest persisting point.
                let match = null, best = 0.02 * 0.02;
                for (const candidate of old) {
                    if (used.has(candidate) || M.dot(candidate.normal, point.normal) < 0.95) continue;
                    const d = M.sub(candidate.anchor, point.anchor), distanceSq = M.dot(d, d);
                    if (distanceSq < best) { best = distanceSq; match = candidate; }
                }
                if (match) {
                    used.add(match);
                    point.normalImpulse = match.normalImpulse;
                    point.tangentImpulse1 = match.tangentImpulse1;
                    point.tangentImpulse2 = match.tangentImpulse2;
                    applyRow(point.jn, point.normalImpulse, point.a, point.b);
                    applyRow(point.jt1, point.tangentImpulse1, point.a, point.b);
                    applyRow(point.jt2, point.tangentImpulse2, point.a, point.b);
                }
                kept.push(point);
                points.push(point);
            }
            next.set(manifold.key, kept);
        }
        this.cache = next;

        for (let iteration = 0; iteration < iterations; iteration++) {
            for (const point of points) {
                const a = point.a.rb, b = point.b?.rb ?? null;
                // Normal: non-penetration (restitution or speculative target).
                const vn = rowVelocity(point.jn, a, b, point.bVelocity);
                let lambda = -(vn - point.target) * point.massN;
                const total = Math.max(0, point.normalImpulse + lambda);
                lambda = total - point.normalImpulse;
                point.normalImpulse = total;
                if (lambda !== 0) applyRow(point.jn, lambda, point.a, point.b);
                // Friction, per tangent axis, inside the pyramid of the current normal impulse.
                const limit = point.friction * point.normalImpulse;
                const vt1 = rowVelocity(point.jt1, a, b, point.bVelocity);
                const t1 = Math.max(-limit, Math.min(limit, point.tangentImpulse1 - vt1 * point.massT1));
                if (t1 !== point.tangentImpulse1) { applyRow(point.jt1, t1 - point.tangentImpulse1, point.a, point.b); point.tangentImpulse1 = t1; }
                const vt2 = rowVelocity(point.jt2, a, b, point.bVelocity);
                const t2 = Math.max(-limit, Math.min(limit, point.tangentImpulse2 - vt2 * point.massT2));
                if (t2 !== point.tangentImpulse2) { applyRow(point.jt2, t2 - point.tangentImpulse2, point.a, point.b); point.tangentImpulse2 = t2; }
                // Position correction on the pseudo velocities.
                if (point.bias > 0) {
                    const vp = rowPseudo(point.jn, point.a, point.b);
                    const pTotal = Math.max(0, point.pseudoImpulse - (vp - point.bias) * point.massN);
                    const dp = pTotal - point.pseudoImpulse;
                    point.pseudoImpulse = pTotal;
                    if (dp !== 0) applyPseudoRow(point.jn, dp, point.a, point.b);
                }
            }
        }
    }

    /** The solver's data for one contact. */
    #prepare(manifold, contact, h) {
        const a = manifold.a, b = manifold.b, n = contact.normal;
        const rA = M.sub(contact.point, a.rb.worldCenterOfMass);
        const rB = b ? M.sub(contact.point, b.rb.worldCenterOfMass) : null;
        const [t1, t2] = M.tangents(n);
        // A constraint row: the axis, the angular parts r x axis, and I^-1 (r x axis) to apply it.
        const row = axis => {
            const ra = M.cross(rA, axis), ia = M.mulVec(a.inverseInertiaWorld, ra);
            const rb = b ? M.cross(rB, axis) : null, ib = b ? M.mulVec(b.inverseInertiaWorld, rb) : null;
            let k = a.inverseMass + M.dot(ra, ia);
            if (b) k += b.inverseMass + M.dot(rb, ib);
            return { axis, ra, ia, rb, ib, mass: k > 0 ? 1 / k : 0 };
        };
        const jn = row(n), jt1 = row(t1), jt2 = row(t2);
        const point = {
            a, b, bVelocity: manifold.bVelocity, rA, rB, normal: n, t1, t2, jn, jt1, jt2,
            massN: jn.mass, massT1: jt1.mass, massT2: jt2.mass,
            friction: manifold.friction, normalImpulse: 0, tangentImpulse1: 0, tangentImpulse2: 0, pseudoImpulse: 0,
            anchor: M.mulTVec(a.rotation, rA), target: 0, bias: 0,
        };
        const vn = rowVelocity(jn, a.rb, b?.rb ?? null, manifold.bVelocity);
        const depth = contact.depth;
        if (depth < 0) {
            // Speculative: may close the gap this tick, no more.
            point.target = depth / h;
            if (manifold.restitution > 0 && -vn > ContactSolver3D.RESTITUTION_THRESHOLD && -vn * h > -depth) point.target = -manifold.restitution * vn;
        } else {
            if (manifold.restitution > 0 && -vn > ContactSolver3D.RESTITUTION_THRESHOLD) point.target = -manifold.restitution * vn;
            point.bias = Math.min(ContactSolver3D.MAX_CORRECTION, ContactSolver3D.BAUMGARTE * Math.max(0, depth - ContactSolver3D.SLOP) / h);
        }
        return point;
    }
}

/** Relative velocity of the pair along a row (positive = separating). */
function rowVelocity(row, a, b, bVelocity) {
    const n = row.axis, va = a.velocity, wa = a.angularVelocity;
    let v = n[0] * va[0] + n[1] * va[1] + n[2] * va[2] + row.ra[0] * wa[0] + row.ra[1] * wa[1] + row.ra[2] * wa[2];
    if (b) {
        const vb = b.velocity, wb = b.angularVelocity;
        v -= n[0] * vb[0] + n[1] * vb[1] + n[2] * vb[2] + row.rb[0] * wb[0] + row.rb[1] * wb[1] + row.rb[2] * wb[2];
    } else if (bVelocity) {
        v -= n[0] * bVelocity[0] + n[1] * bVelocity[1] + n[2] * bVelocity[2];
    }
    return v;
}

/** An impulse `lambda` along a row: + on the first body, - on the second. */
function applyRow(row, lambda, a, b) {
    const n = row.axis, va = a.rb.velocity, wa = a.rb.angularVelocity, ma = a.inverseMass * lambda;
    va[0] += n[0] * ma; va[1] += n[1] * ma; va[2] += n[2] * ma;
    wa[0] += row.ia[0] * lambda; wa[1] += row.ia[1] * lambda; wa[2] += row.ia[2] * lambda;
    if (b) {
        const vb = b.rb.velocity, wb = b.rb.angularVelocity, mb = b.inverseMass * lambda;
        vb[0] -= n[0] * mb; vb[1] -= n[1] * mb; vb[2] -= n[2] * mb;
        wb[0] -= row.ib[0] * lambda; wb[1] -= row.ib[1] * lambda; wb[2] -= row.ib[2] * lambda;
    }
}

function rowPseudo(row, a, b) {
    const n = row.axis, va = a.pseudoV, wa = a.pseudoW;
    let v = n[0] * va[0] + n[1] * va[1] + n[2] * va[2] + row.ra[0] * wa[0] + row.ra[1] * wa[1] + row.ra[2] * wa[2];
    if (b) v -= n[0] * b.pseudoV[0] + n[1] * b.pseudoV[1] + n[2] * b.pseudoV[2] + row.rb[0] * b.pseudoW[0] + row.rb[1] * b.pseudoW[1] + row.rb[2] * b.pseudoW[2];
    return v;
}

function applyPseudoRow(row, lambda, a, b) {
    const n = row.axis, ma = a.inverseMass * lambda;
    for (let k = 0; k < 3; k++) { a.pseudoV[k] += n[k] * ma; a.pseudoW[k] += row.ia[k] * lambda; }
    if (b) {
        const mb = b.inverseMass * lambda;
        for (let k = 0; k < 3; k++) { b.pseudoV[k] -= n[k] * mb; b.pseudoW[k] -= row.ib[k] * lambda; }
    }
}
