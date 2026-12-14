import { RigidMath3D as M } from "./RigidMath3D.js";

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
    constructor({
        mass = 1,
        velocity = [0, 0, 0],
        acceleration = [0, 0, 0],
        useGravity = true,
        isKinematic = false,
        damping = 0.96,
        bounciness = 0.0,
        rotates = false,
        angularVelocity = [0, 0, 0],
        angularDamping = 0.99,
        centerOfMass = [0, 0, 0],
        inertia = [0, 0, 0],
    } = {}) {
        this.mass = Math.max(0.0001, mass);
        this.velocity = [...velocity];
        this.acceleration = [...acceleration];
        this.useGravity = useGravity;
        this.isKinematic = isKinematic;
        this.damping = damping;
        this.bounciness = bounciness;
        this.grounded = false;
        this.groundBody = null;
        /** Physics v2: the body rotates (orientation, angular velocity, inertia). */
        this.rotates = Boolean(rotates);
        /** World angular velocity (rad/s). */
        this.angularVelocity = [...angularVelocity];
        /** Angular velocity kept per 1/60 s (1 = none). */
        this.angularDamping = angularDamping;
        /** Shift of the centre of mass from the collider's centre, in body axes. */
        this.centerOfMass = [...centerOfMass];
        /** Principal moments of inertia in body axes; zeros = from the collider and `mass`. */
        this.inertia = [...inertia];
        /** Accumulated torque until the next step (world axes, N m). */
        this.torque = [0, 0, 0];
        /** Orientation quaternion `[x, y, z, w]` (kept by the world for `rotates` bodies). */
        this.orientation = [0, 0, 0, 1];
        /** World centre of mass, updated by the world each step (`rotates` bodies). */
        this.worldCenterOfMass = [0, 0, 0];
        /** @type {number[]|null} World inverse inertia (row-major 3x3), set by the world for `rotates` bodies. */
        this.inverseInertiaWorld = null;
    }

    /**
     * Accumulates a force until the next integration step.
     * @param {number[]} force - XYZ force.
     * @returns {void}
     */
    AddForce(force) {
        this.acceleration[0] += (force[0] ?? 0) / this.mass;
        this.acceleration[1] += (force[1] ?? 0) / this.mass;
        this.acceleration[2] += (force[2] ?? 0) / this.mass;
    }

    /**
     * Adds a torque (world axes, N m) until the next step. `rotates` bodies only.
     * @param {number[]} torque
     * @returns {void}
     */
    AddTorque(torque) {
        this.torque[0] += torque[0] ?? 0;
        this.torque[1] += torque[1] ?? 0;
        this.torque[2] += torque[2] ?? 0;
    }

    /**
     * Adds a force applied at a world point until the next step: the force plus, for a `rotates`
     * body, its torque about the centre of mass.
     * @param {number[]} force - World force (N).
     * @param {number[]} point - World point of application.
     * @returns {void}
     */
    AddForceAtPosition(force, point) {
        this.AddForce(force);
        if (this.rotates) this.AddTorque(M.cross(M.sub(point, this.worldCenterOfMass), force));
    }

    /**
     * Changes the velocity at once by an impulse (N s) through the centre of mass.
     * @param {number[]} impulse
     * @returns {void}
     */
    AddImpulse(impulse) {
        for (let k = 0; k < 3; k++) this.velocity[k] += (impulse[k] ?? 0) / this.mass;
    }

    /**
     * Changes the linear and (for a `rotates` body) angular velocity at once by an impulse at a
     * world point. The angular part needs the inertia the world computes, so before the body's
     * first step the impulse only goes through the centre of mass.
     * @param {number[]} impulse - World impulse (N s).
     * @param {number[]} point - World point of application.
     * @returns {void}
     */
    AddImpulseAtPosition(impulse, point) {
        this.AddImpulse(impulse);
        if (!this.rotates || !this.inverseInertiaWorld) return;
        const dw = M.mulVec(this.inverseInertiaWorld, M.cross(M.sub(point, this.worldCenterOfMass), impulse));
        for (let k = 0; k < 3; k++) this.angularVelocity[k] += dw[k];
    }

    /**
     * World velocity of a world point moving with the body: v + w x (p - centre of mass).
     * @param {number[]} point
     * @returns {number[]}
     */
    GetPointVelocity(point) {
        if (!this.rotates) return [...this.velocity];
        const w = M.cross(this.angularVelocity, M.sub(point, this.worldCenterOfMass));
        return [this.velocity[0] + w[0], this.velocity[1] + w[1], this.velocity[2] + w[2]];
    }

    /**
     * Advances velocity and position for one simulation step (the translating body, `rotates: false`).
     * @param {Transform3D} transform - Mutated object transform.
     * @param {number} dt - Delta time in seconds.
     * @param {number[]} gravity - World gravity vector.
     * @returns {void}
     */
    Integrate(transform, dt, gravity) {
        if (this.isKinematic) return;

        const gx = this.useGravity ? gravity[0] : 0;
        const gy = this.useGravity ? gravity[1] : 0;
        const gz = this.useGravity ? gravity[2] : 0;

        this.velocity[0] += (this.acceleration[0] + gx) * dt;
        this.velocity[1] += (this.acceleration[1] + gy) * dt;
        this.velocity[2] += (this.acceleration[2] + gz) * dt;

        const drag = Math.pow(this.damping, dt * 60);
        this.velocity[0] *= drag;
        this.velocity[2] *= drag;

        transform.position[0] += this.velocity[0] * dt;
        transform.position[1] += this.velocity[1] * dt;
        transform.position[2] += this.velocity[2] * dt;

        this.acceleration[0] = 0;
        this.acceleration[1] = 0;
        this.acceleration[2] = 0;
    }
}
