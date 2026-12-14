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
    static Of(body: any): RigidState3D;
    /** @param {Object} body */
    constructor(body: any);
    body: any;
    rb: any;
    transform: any;
    /** The Euler angles last written to the transform (a change means a teleport). */
    written: {
        x: number;
        y: number;
        z: number;
    } | {
        x: any;
        y: any;
        z: any;
    };
    /** Rotation (row-major 3x3) of `rb.orientation`. */
    rotation: number[];
    /** Centre of mass in body axes, from the transform's origin. */
    localCenter: number[];
    inverseMass: number;
    /** Inertia tensor and its inverse in body axes (row-major 3x3, about the centre of mass). */
    inertiaLocal: number[];
    inverseInertiaLocal: number[];
    /** Whether every axis has a finite inertia (the gyroscopic update applies). */
    free: boolean;
    /** World inverse inertia, R diag(1/I) R^T. */
    inverseInertiaWorld: number[];
    /** Position-correction velocities of this tick (the contact solver's split impulses). */
    pseudoV: number[];
    pseudoW: number[];
    /**
     * Places the centre of mass (a continuous-collision clamp) and rewrites the transform.
     * @param {number[]} com
     */
    MoveCenter(com: number[]): void;
    /** Reads the transform (teleports), the mass properties, and the derived world quantities. */
    Sync(): void;
    /** World centre of mass and inverse inertia from the current pose. */
    UpdateWorld(): void;
    /**
     * Gravity, accumulated forces and torques, and damping over `h`; clears the accumulators.
     * @param {number} h - Seconds.
     * @param {number[]} gravity
     */
    IntegrateVelocity(h: number, gravity: number[]): void;
    /**
     * Moves the centre of mass by h (v + extra) and turns the body by h (w + extraW), keeping its
     * angular momentum, then writes the transform.
     * @param {number} h - Seconds.
     * @param {number[]} [extraV] - Position-only velocity (contact separation), not kept.
     * @param {number[]} [extraW] - Position-only angular velocity, not kept.
     */
    IntegratePose(h: number, extraV?: number[], extraW?: number[]): void;
    #private;
}
