/**
 * Lightweight 3D physics world: gravity, sphere-versus-box platforms, sphere and upright capsule
 * versus a `Terrain3D` heightfield (with Coulomb friction), round bodies versus static boxes,
 * spheres and capsules (with friction), collision layers (`layer` / `mask` on each collider), and
 * world `Raycast` / `ShapeCast` / `Contacts`.
 *
 * Time: `Step(dt)` runs fixed ticks of `fixedStep` (1/120 s by default, `maxSubSteps` at most per
 * call) and keeps the remainder, so a run is deterministic: the same bodies and the same sequence
 * of `Step` calls and forces give a bit-identical state (bodies are processed in `AddBody` order).
 *
 * Two kinds of moving body (`Rigidbody3D.rotates`):
 * - translating bodies (the default, physics v1, described below) move without rotating;
 * - rotating bodies (physics v2, SC2-05) have an orientation, an angular velocity and an inertia
 *   tensor from their collider (`Rigidbody3D`): forces and impulses at points, torques, and
 *   gyroscopic motion that keeps angular momentum. Their colliders turn with them (an oriented box,
 *   a tilted capsule, a convex hull). Their contacts (box, sphere, capsule and convex hull against
 *   heightfields, triangle meshes, boxes, spheres, capsules, hulls and each other;
 *   `ContactGeneration3D`) are solved with impulses at the
 *   contact points (`ContactSolver3D`: friction, restitution, warm starting, split-impulse
 *   position correction, `iterations` passes per tick), so they slide, tip, roll, bounce and stack.
 *   Static, kinematic and translating bodies push rotating ones and are not pushed back (a
 *   translating v1 body keeps ignoring other moving bodies). Tunnelling is prevented by speculative
 *   contacts (a body's reach this tick) plus a continuous sweep: a body that moved more than half
 *   its inner radius in a tick sweeps that inner sphere (about the collider's mass centre, inside
 *   the collider whatever its `centerOfMass`) from where it was against the solid colliders and
 *   stops where it first touches.
 *
 * Static triangle meshes (`MeshCollider3D`) and convex hulls (`ConvexCollider3D`) also block
 * translating spheres and capsules, answer
 * `Raycast` / `ShapeCast` / `Contacts`, and so carry characters.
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
 * Other static colliders (a box under a capsule, a sphere or capsule under any round body) use the
 * same response with the closest point of the static collider to each core point. A sphere on a
 * box keeps its original frictionless contact. Two colliders only touch when each one's `mask`
 * has the other's `layer` (`Collider3D.Collides`); the queries take a `mask` of layers to hit.
 *
 * @param {Object} [options] - Simulation settings.
 * @param {number[]} [options.gravity] - World gravity vector.
 * @param {Object|null} [options.bounds=null] - Optional horizontal movement bounds.
 * @param {number} [options.fixedStep=1/120] - Seconds per tick; 0 = one tick per `Step` (v1).
 * @param {number} [options.maxSubSteps=8] - Most ticks per `Step`.
 * @param {number} [options.iterations=10] - Contact solver passes per tick.
 */
export class PhysicsWorld3D {
    constructor({ gravity, bounds, fixedStep, maxSubSteps, iterations }?: {
        gravity?: number[];
        bounds?: any;
        fixedStep?: number;
        maxSubSteps?: number;
        iterations?: number;
    });
    gravity: number[];
    bounds: any;
    bodies: any[];
    /** Seconds per simulation tick (1/120 by default); 0 = one tick of the given `dt` per `Step` (physics v1). */
    fixedStep: number;
    /** Most ticks one `Step` runs (the rest of a long frame is dropped, as v1 clamped `dt`). */
    maxSubSteps: number;
    /** Ticks simulated so far. */
    tick: number;
    /** Simulated time not yet stepped (less than one `fixedStep`); `accumulator / fixedStep` interpolates a render. */
    accumulator: number;
    /** Contact solver passes per tick (rotating bodies). */
    iterations: number;
    /**
     * Registers a game object and its optional motion and collision components. A heightfield is
     * a static body: `{ object: terrain, collider: new HeightfieldCollider3D({ terrain }) }`.
     * @param {Object} definition - Body definition.
     * @returns {Object} Stored body record.
     */
    AddBody({ object, rigidbody, collider, tag, enabled }: any): any;
    RemoveBody(body: any): void;
    /**
     * Runs `callback(h, world)` at the start of every tick, before anything is integrated: forces,
     * torques and impulses it adds act on that tick. A force added between `Step` calls only acts
     * on the first tick of the next `Step` (the accumulators are cleared each tick), so anything
     * that pushes continuously at the fixed rate (a raycast vehicle's suspension and tyres) adds
     * its forces here. Callbacks run in the order they were added (deterministic).
     * @param {(h: number, world: PhysicsWorld3D) => void} callback - `h`: the tick's seconds.
     * @returns {(h: number, world: PhysicsWorld3D) => void} The callback (for `RemoveTickCallback`).
     */
    AddTickCallback(callback: (h: number, world: PhysicsWorld3D) => void): (h: number, world: PhysicsWorld3D) => void;
    /**
     * Stops a callback of `AddTickCallback`.
     * @param {(h: number, world: PhysicsWorld3D) => void} callback
     * @returns {void}
     */
    RemoveTickCallback(callback: (h: number, world: PhysicsWorld3D) => void): void;
    /**
     * Advances the world by `dt` seconds in fixed ticks of `fixedStep` (1/120 s by default): the
     * time is accumulated and whole ticks are simulated (at most `maxSubSteps` per call; a longer
     * frame loses the rest), so the same sequence of `Step` calls gives the same state, bit for bit,
     * whatever the frame rate pattern within a tick. With `fixedStep: 0` each call is one tick of
     * `dt` (clamped to 0.05 s), as in physics v1.
     * @param {number} dt - Delta time in seconds.
     * @returns {number} Ticks simulated.
     */
    Step(dt: number): number;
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
     * @param {number} [options.mask=0xFFFFFFFF] - Layers to hit (bit n = layer n).
     * @returns {PhysicsHit|null}
     */
    Raycast(origin: number[], direction: number[], maxDistance?: number, { filter, includeTriggers, mask }?: {
        filter?: (body: any) => boolean;
        includeTriggers?: boolean;
        mask?: number;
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
     * @param {number} [options.mask=0xFFFFFFFF]
     * @returns {PhysicsHit|null}
     */
    ShapeCast(shape: {
        radius: number;
        type?: string;
    }, origin: number[], direction: number[], maxDistance?: number, { filter, includeTriggers, mask }?: {
        filter?: (body: any) => boolean;
        includeTriggers?: boolean;
        mask?: number;
    }): PhysicsHit | null;
    /**
     * Where a sphere or upright capsule placed at `transform` overlaps the world's colliders: for
     * each collider it touches, the deepest contact of its core points (`depth` > 0 is how far it
     * is inside along `normal`, which points out of the other collider; with a `margin`, colliders
     * up to that far away are reported too, with a negative depth). Nothing moves. A character
     * controller uses it to slide along walls.
     * @param {Collider3D} collider - A `SphereCollider3D` or `CapsuleCollider3D`.
     * @param {{ position: number[] }} transform - Where the shape is (its `offset` applies).
     * @param {Object} [options] - As for `Raycast`.
     * @param {(body: Object) => boolean} [options.filter]
     * @param {boolean} [options.includeTriggers=false]
     * @param {number} [options.mask=0xFFFFFFFF]
     * @param {number} [options.margin=0] - Also report colliders up to this far from the shape.
     * @returns {Array<PhysicsHit & { depth: number }>} Deepest first.
     */
    Contacts(collider: Collider3D, transform: {
        position: number[];
    }, { filter, includeTriggers, mask, margin }?: {
        filter?: (body: any) => boolean;
        includeTriggers?: boolean;
        mask?: number;
        margin?: number;
    }): Array<PhysicsHit & {
        depth: number;
    }>;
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
import { Collider3D } from "./Collider3D.js";
