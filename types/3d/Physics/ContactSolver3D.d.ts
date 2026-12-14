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
    static RESTITUTION_THRESHOLD: number;
    /** Penetration (m) left uncorrected, so resting contacts persist. */
    static SLOP: number;
    /** Share of the penetration (beyond the slop) removed per tick. */
    static BAUMGARTE: number;
    /** Largest separation speed of the position correction (m/s). */
    static MAX_CORRECTION: number;
    /** @type {Map<string, Array<Object>>} Last tick's contacts per pair key, for warm starting. */
    cache: Map<string, Array<any>>;
    /**
     * Solves one tick's manifolds: changes the rotating bodies' velocities, and leaves their
     * position-correction velocities in `state.pseudoV` / `state.pseudoW`.
     * @param {Array<Object>} manifolds - `{ key, a, b, bVelocity, friction, restitution, contacts }`.
     * @param {number} h - Seconds.
     * @param {number} iterations
     */
    Solve(manifolds: Array<any>, h: number, iterations: number): void;
    #private;
}
