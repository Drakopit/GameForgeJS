import { RigidMath3D as M } from "./RigidMath3D.js";

/** @type {WeakMap<Object, RigidState3D>} */
const states = new WeakMap();

/**
 * The simulation state of one rotating body (`Rigidbody3D.rotates`) of `PhysicsWorld3D`: its pose
 * (centre of mass, orientation), mass properties in world axes, and the integrator (physics v2,
 * SC2-05). Internal to the world: games read and write the `Rigidbody3D` and the transform.
 *
 * Integration per tick of `h` (semi-implicit Euler):
 * 1. `IntegrateVelocity`: v += h (g + F/m), w += h I^-1 T, then damping (`damping` horizontal, as a
 *    translating body; `angularDamping` on w).
 * 2. Contacts change v and w (`ContactSolver3D`) and set this tick's position-correction velocities.
 * 3. `IntegratePose`: the centre of mass moves by h v, the orientation by h w (quaternion), and the
 *    angular momentum `I w` is carried across the rotation (w = I'^-1 I w): the gyroscopic effect,
 *    so a torque-free body keeps its angular momentum.
 */
export class RigidState3D {
    /**
     * The state of a body record (created on first use).
     * @param {Object} body - A `PhysicsWorld3D` body record with a rotating rigidbody.
     * @returns {RigidState3D}
     */
    static Of(body) {
        let state = states.get(body);
        if (!state) { state = new RigidState3D(body); states.set(body, state); }
        state.Sync();
        return state;
    }

    /** @param {Object} body */
    constructor(body) {
        this.body = body;
        this.rb = body.rigidbody;
        this.transform = body.object.transform ?? body.object;
        /** The Euler angles last written to the transform (a change means a teleport). */
        this.written = null;
        /** Rotation (row-major 3x3) of `rb.orientation`. */
        this.rotation = M.identity();
        /** Centre of mass in body axes, from the transform's origin. */
        this.localCenter = [0, 0, 0];
        this.inverseMass = 1;
        /** Inertia tensor and its inverse in body axes (row-major 3x3, about the centre of mass). */
        this.inertiaLocal = M.identity();
        this.inverseInertiaLocal = M.identity();
        /** Whether every axis has a finite inertia (the gyroscopic update applies). */
        this.free = true;
        /** World inverse inertia, R diag(1/I) R^T. */
        this.inverseInertiaWorld = M.identity();
        /** Position-correction velocities of this tick (the contact solver's split impulses). */
        this.pseudoV = [0, 0, 0];
        this.pseudoW = [0, 0, 0];
    }

    /**
     * Places the centre of mass (a continuous-collision clamp) and rewrites the transform.
     * @param {number[]} com
     */
    MoveCenter(com) {
        this.rb.worldCenterOfMass = [...com];
        this.#write(this.rb.worldCenterOfMass);
    }

    /** Reads the transform (teleports), the mass properties, and the derived world quantities. */
    Sync() {
        const rb = this.rb, rotation = this.transform.rotation;
        if (!this.written || rotation.x !== this.written.x || rotation.y !== this.written.y || rotation.z !== this.written.z) {
            rb.orientation = M.quatFromEuler(rotation);
            this.written = { x: rotation.x, y: rotation.y, z: rotation.z };
        }
        this.rotation = M.quatToMat3(rb.orientation);
        const collider = this.body.collider;
        const center = collider?.MassCenter?.() ?? [0, 0, 0];
        this.localCenter = [center[0] + rb.centerOfMass[0], center[1] + rb.centerOfMass[1], center[2] + rb.centerOfMass[2]];
        this.inverseMass = 1 / rb.mass;
        // A collider gives its principal moments (3 numbers) or a full tensor (9); `inertia` overrides.
        const unit = collider?.UnitInertia?.() ?? [0.1, 0.1, 0.1];
        if (unit.length === 9 && !rb.inertia.some(value => value > 0)) {
            this.inertiaLocal = unit.map(value => value * rb.mass);
        } else {
            const diagonal = unit.length === 9 ? [unit[0], unit[4], unit[8]] : unit;
            const moments = [0, 1, 2].map(k => (rb.inertia[k] > 0 ? rb.inertia[k] : diagonal[k] * rb.mass));
            this.inertiaLocal = [moments[0], 0, 0, 0, moments[1], 0, 0, 0, moments[2]];
        }
        this.inverseInertiaLocal = M.inverse(this.inertiaLocal);
        this.free = this.inverseInertiaLocal.some(value => value !== 0);
        this.UpdateWorld();
    }

    /** World centre of mass and inverse inertia from the current pose. */
    UpdateWorld() {
        const p = this.transform.position, c = M.mulVec(this.rotation, this.localCenter);
        this.rb.worldCenterOfMass = [p[0] + c[0], p[1] + c[1], p[2] + c[2]];
        this.inverseInertiaWorld = M.rotateTensor(this.rotation, this.inverseInertiaLocal);
        this.rb.inverseInertiaWorld = this.inverseInertiaWorld;
    }

    /**
     * Gravity, accumulated forces and torques, and damping over `h`; clears the accumulators.
     * @param {number} h - Seconds.
     * @param {number[]} gravity
     */
    IntegrateVelocity(h, gravity) {
        const rb = this.rb, v = rb.velocity, w = rb.angularVelocity, a = rb.acceleration;
        const g = rb.useGravity ? gravity : [0, 0, 0];
        for (let k = 0; k < 3; k++) v[k] += (a[k] + g[k]) * h;
        const dw = M.mulVec(this.inverseInertiaWorld, rb.torque);
        for (let k = 0; k < 3; k++) w[k] += dw[k] * h;
        if (rb.damping !== 1) {
            const drag = Math.pow(rb.damping, h * 60);
            v[0] *= drag;
            v[2] *= drag;
        }
        if (rb.angularDamping !== 1) {
            const drag = Math.pow(rb.angularDamping, h * 60);
            for (let k = 0; k < 3; k++) w[k] *= drag;
        }
        a[0] = a[1] = a[2] = 0;
        rb.torque[0] = rb.torque[1] = rb.torque[2] = 0;
    }

    /**
     * Moves the centre of mass by h (v + extra) and turns the body by h (w + extraW), keeping its
     * angular momentum, then writes the transform.
     * @param {number} h - Seconds.
     * @param {number[]} [extraV] - Position-only velocity (contact separation), not kept.
     * @param {number[]} [extraW] - Position-only angular velocity, not kept.
     */
    IntegratePose(h, extraV = null, extraW = null) {
        const rb = this.rb, v = rb.velocity, w = rb.angularVelocity;
        const com = rb.worldCenterOfMass;
        for (let k = 0; k < 3; k++) com[k] += (v[k] + (extraV ? extraV[k] : 0)) * h;
        // World angular momentum before the turn: L = R I R^T w (the turn keeps it).
        const L = M.mulVec(this.rotation, M.mulVec(this.inertiaLocal, M.mulTVec(this.rotation, w)));
        // L is unchanged by the turn: w = R' I^-1 R'^T L. The turn uses the mean of the start and
        // end angular velocities (two corrector passes: second order, so the energy of a free
        // spin stays put as well as its momentum).
        const start = rb.orientation, extra = extraW ?? [0, 0, 0];
        const free = this.free;
        let end = [...w];
        for (let pass = 0; pass < (free ? 3 : 1); pass++) {
            const mean = pass === 0 ? w : [0, 1, 2].map(k => (w[k] + end[k]) / 2);
            rb.orientation = M.quatIntegrate(start, [mean[0] + extra[0], mean[1] + extra[1], mean[2] + extra[2]], h);
            this.rotation = M.quatToMat3(rb.orientation);
            if (!free) break;
            const next = M.mulTVec(this.rotation, L);
            end = M.mulVec(this.rotation, M.mulVec(this.inverseInertiaLocal, next));
        }
        if (free) for (let k = 0; k < 3; k++) w[k] = end[k];
        this.#write(com);
    }

    /** The transform from the centre of mass and orientation. */
    #write(com) {
        const c = M.mulVec(this.rotation, this.localCenter), p = this.transform.position;
        p[0] = com[0] - c[0];
        p[1] = com[1] - c[1];
        p[2] = com[2] - c[2];
        const euler = M.eulerFromMat3(this.rotation);
        const r = this.transform.rotation;
        r.x = euler.x; r.y = euler.y; r.z = euler.z;
        this.written = euler;
        this.UpdateWorld();
    }
}
