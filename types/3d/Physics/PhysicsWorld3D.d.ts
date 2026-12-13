/**
 * Lightweight 3D physics world: gravity, sphere-versus-box platforms, sphere and upright capsule
 * versus a `Terrain3D` heightfield (with Coulomb friction), and world `Raycast` / `ShapeCast`.
 *
 * It is intended for approachable demos rather than a full general-purpose physics solver:
 * bodies translate but do not rotate.
 *
 * Heightfield contacts: the closest surface point to each core point of the shape (the sphere's
 * centre, points along the capsule's segment) is found on the terrain's own bilinear surface
 * (`HeightAt` / `NormalAt`), the deepest one is pushed out along its normal, and the velocity
 * loses its inward normal part (times `1 + bounciness`) and up to `friction x` that impulse
 * tangentially; when static friction holds, the step's tangential drift is undone so a body rests
 * on a slope. A heightfield is a function of x/z, so a centre below it is unambiguous: a body
 * whose lowest core point crossed the surface during the step is moved back to the crossing
 * (`Terrain3D.Raycast` from the previous position) before it is resolved, and cannot tunnel.
 *
 * @param {Object} [options] - Simulation settings.
 * @param {number[]} [options.gravity] - World gravity vector.
 * @param {Object|null} [options.bounds=null] - Optional horizontal movement bounds.
 */
export class PhysicsWorld3D {
    constructor({ gravity, bounds }?: {
        gravity?: number[];
        bounds?: any;
    });
    gravity: number[];
    bounds: any;
    bodies: any[];
    /**
     * Registers a game object and its optional motion and collision components. A heightfield is
     * a static body: `{ object: terrain, collider: new HeightfieldCollider3D({ terrain }) }`.
     * @param {Object} definition - Body definition.
     * @returns {Object} Stored body record.
     */
    AddBody({ object, rigidbody, collider, tag, enabled }: any): any;
    RemoveBody(body: any): void;
    /**
     * Advances enabled bodies and resolves supported solid collisions.
     * @param {number} dt - Delta time in seconds.
     * @returns {void}
     */
    Step(dt: number): void;
    /**
     * The nearest collider a world ray meets, or null. Heightfields use `Terrain3D.Raycast`;
     * spheres, boxes and capsules are exact. A collider that contains the origin is not hit
     * (like a terrain whose surface is above the origin).
     * @param {number[]} origin - World ray origin.
     * @param {number[]} direction - World ray direction (any length).
     * @param {number} [maxDistance=Infinity] - World distance limit.
     * @param {Object} [options]
     * @param {(body: Object) => boolean} [options.filter] - Bodies to consider (e.g. not the caster's own).
     * @param {boolean} [options.includeTriggers=false] - Whether trigger colliders are hit.
     * @returns {PhysicsHit|null}
     */
    Raycast(origin: number[], direction: number[], maxDistance?: number, { filter, includeTriggers }?: {
        filter?: (body: any) => boolean;
        includeTriggers?: boolean;
    }): PhysicsHit | null;
    /**
     * Sweeps a sphere of `shape.radius` (a `SphereCollider3D` or `{ radius }`) along a world ray
     * and returns the first collider it touches, or null. `distance` is how far the centre
     * travelled; `point` and `normal` are on the collider. A sphere that already overlaps a
     * collider at the origin hits it at distance 0. Conservative advancement: each step moves by
     * the clearance to the nearest collider, so the sweep never passes through one.
     * @param {{ radius: number, type?: string }} shape - The swept sphere.
     * @param {number[]} origin - World start of the sphere's centre.
     * @param {number[]} direction - World direction (any length).
     * @param {number} [maxDistance=Infinity] - World distance limit.
     * @param {Object} [options] - As for `Raycast`.
     * @param {(body: Object) => boolean} [options.filter]
     * @param {boolean} [options.includeTriggers=false]
     * @returns {PhysicsHit|null}
     */
    ShapeCast(shape: {
        radius: number;
        type?: string;
    }, origin: number[], direction: number[], maxDistance?: number, { filter, includeTriggers }?: {
        filter?: (body: any) => boolean;
        includeTriggers?: boolean;
    }): PhysicsHit | null;
    #private;
}
export type PhysicsHit = {
    /**
     * - The body record (`AddBody`) that was hit.
     */
    body: any;
    /**
     * - Its collider.
     */
    collider: any;
    /**
     * - World point on the collider's surface.
     */
    point: number[];
    /**
     * - World surface normal there (unit length).
     */
    normal: number[];
    /**
     * - World distance travelled from the origin.
     */
    distance: number;
};
