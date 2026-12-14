/**
 * Dynamic-body state component integrated by `PhysicsWorld3D`.
 *
 * Two kinds of body share it:
 * - `rotates: false` (the default, unchanged since physics v1): the body translates only; it is
 *   resolved against static colliders by pushing it out and removing its inward velocity.
 * - `rotates: true` (physics v2, SC2-05): a rigid body with an orientation, an angular velocity and
 *   an inertia tensor from its collider's shape and `mass` (or `inertia`). Forces and impulses can
 *   be applied at a world point (`AddForceAtPosition`, `AddImpulseAtPosition`); `GetPointVelocity`
 *   gives the velocity of a point of the body (what a raycast wheel needs). Its centre of mass is
 *   the collider's centre plus `centerOfMass` (body axes). The world writes the orientation to the
 *   transform's Euler `rotation` (the `Transform3D` order); setting the transform's `position` or
 *   `rotation` from code teleports the body.
 *
 * @param {Object} [options] - Body settings.
 * @param {number} [options.mass=1] - Body mass used for forces.
 * @param {number[]} [options.velocity] - Initial velocity.
 * @param {number[]} [options.acceleration] - Initial accumulated acceleration (cleared each step).
 * @param {boolean} [options.useGravity=true] - Whether gravity affects this body.
 * @param {boolean} [options.isKinematic=false] - Whether game code controls motion.
 * @param {number} [options.damping=0.96] - Horizontal velocity kept per 1/60 s (1 = no drag).
 * @param {number} [options.bounciness=0] - Share of the impact speed returned on contact.
 * @param {boolean} [options.rotates=false] - A rotating rigid body (physics v2) instead of a translating one.
 * @param {number[]} [options.angularVelocity] - Initial angular velocity (world axes, rad/s); `rotates` only.
 * @param {number} [options.angularDamping=0.99] - Angular velocity kept per 1/60 s (1 = none); `rotates` only.
 * @param {number[]} [options.centerOfMass] - Shift of the centre of mass from the collider's centre (body axes); `rotates` only.
 * @param {number[]} [options.inertia] - Principal moments of inertia (body axes, kg m^2); zeros = from the collider's shape and `mass`.
 */
export class Rigidbody3D {
    constructor({ mass, velocity, acceleration, useGravity, isKinematic, damping, bounciness, rotates, angularVelocity, angularDamping, centerOfMass, inertia, }?: {
        mass?: number;
        velocity?: number[];
        acceleration?: number[];
        useGravity?: boolean;
        isKinematic?: boolean;
        damping?: number;
        bounciness?: number;
        rotates?: boolean;
        angularVelocity?: number[];
        angularDamping?: number;
        centerOfMass?: number[];
        inertia?: number[];
    });
    mass: number;
    velocity: number[];
    acceleration: number[];
    useGravity: boolean;
    isKinematic: boolean;
    damping: number;
    bounciness: number;
    grounded: boolean;
    groundBody: any;
    /** Physics v2: the body rotates (orientation, angular velocity, inertia). */
    rotates: boolean;
    /** World angular velocity (rad/s). */
    angularVelocity: number[];
    /** Angular velocity kept per 1/60 s (1 = none). */
    angularDamping: number;
    /** Shift of the centre of mass from the collider's centre, in body axes. */
    centerOfMass: number[];
    /** Principal moments of inertia in body axes; zeros = from the collider and `mass`. */
    inertia: number[];
    /** Accumulated torque until the next step (world axes, N m). */
    torque: number[];
    /** Orientation quaternion `[x, y, z, w]` (kept by the world for `rotates` bodies). */
    orientation: number[];
    /** World centre of mass, updated by the world each step (`rotates` bodies). */
    worldCenterOfMass: number[];
    /** @type {number[]|null} World inverse inertia (row-major 3x3), set by the world for `rotates` bodies. */
    inverseInertiaWorld: number[] | null;
    /**
     * Accumulates a force until the next integration step.
     * @param {number[]} force - XYZ force.
     * @returns {void}
     */
    AddForce(force: number[]): void;
    /**
     * Adds a torque (world axes, N m) until the next step. `rotates` bodies only.
     * @param {number[]} torque
     * @returns {void}
     */
    AddTorque(torque: number[]): void;
    /**
     * Adds a force applied at a world point until the next step: the force plus, for a `rotates`
     * body, its torque about the centre of mass.
     * @param {number[]} force - World force (N).
     * @param {number[]} point - World point of application.
     * @returns {void}
     */
    AddForceAtPosition(force: number[], point: number[]): void;
    /**
     * Changes the velocity at once by an impulse (N s) through the centre of mass.
     * @param {number[]} impulse
     * @returns {void}
     */
    AddImpulse(impulse: number[]): void;
    /**
     * Changes the linear and (for a `rotates` body) angular velocity at once by an impulse at a
     * world point. The angular part needs the inertia the world computes, so before the body's
     * first step the impulse only goes through the centre of mass.
     * @param {number[]} impulse - World impulse (N s).
     * @param {number[]} point - World point of application.
     * @returns {void}
     */
    AddImpulseAtPosition(impulse: number[], point: number[]): void;
    /**
     * World velocity of a world point moving with the body: v + w x (p - centre of mass).
     * @param {number[]} point
     * @returns {number[]}
     */
    GetPointVelocity(point: number[]): number[];
    /**
     * Advances velocity and position for one simulation step (the translating body, `rotates: false`).
     * @param {Transform3D} transform - Mutated object transform.
     * @param {number} dt - Delta time in seconds.
     * @param {number[]} gravity - World gravity vector.
     * @returns {void}
     */
    Integrate(transform: Transform3D, dt: number, gravity: number[]): void;
}
