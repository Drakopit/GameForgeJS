import { BoxCollider3D } from "./BoxCollider3D.js";
import { Collider3D } from "./Collider3D.js";
import { CapsuleCollider3D } from "./CapsuleCollider3D.js";
import { HeightfieldCollider3D } from "./HeightfieldCollider3D.js";
import { FrameStats } from "../../core/Debug/FrameStats.js";
import { SphereCollider3D } from "./SphereCollider3D.js";
import { RigidState3D } from "./RigidState3D.js";
import { RigidMath3D as M } from "./RigidMath3D.js";
import { ContactSolver3D } from "./ContactSolver3D.js";
import { BoundsOf, ClosestOnPoly, Collide, CONTACT_MARGIN, ShapeOf, SurfaceContact } from "./ContactGeneration3D.js";
import { MeshCollider3D } from "./MeshCollider3D.js";
import { ConvexCollider3D } from "./ConvexCollider3D.js";

/**
 * @typedef {Object} PhysicsHit
 * @property {Object} body - The body record (`AddBody`) that was hit.
 * @property {Object} collider - Its collider.
 * @property {number[]} point - World point on the collider's surface.
 * @property {number[]} normal - World surface normal there (unit length).
 * @property {number} distance - World distance travelled from the origin.
 */

/** Default seconds per tick: 120 Hz. */
const DEFAULT_FIXED_STEP = 1 / 120;

/** Conservative-advancement limits of `ShapeCast`. */
const CAST_TOLERANCE = 1e-5;
const CAST_MIN_STEP = 1e-4;
const CAST_ITERATIONS = 1024;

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
    constructor({ gravity = [0, -9.81, 0], bounds = null, fixedStep = DEFAULT_FIXED_STEP, maxSubSteps = 8, iterations = 10 } = {}) {
        this.gravity = [...gravity];
        this.bounds = bounds;
        this.bodies = [];
        /** Seconds per simulation tick (1/120 by default); 0 = one tick of the given `dt` per `Step` (physics v1). */
        this.fixedStep = Number(fixedStep) > 0 ? Number(fixedStep) : 0;
        /** Most ticks one `Step` runs (the rest of a long frame is dropped, as v1 clamped `dt`). */
        this.maxSubSteps = Math.max(1, Math.trunc(Number(maxSubSteps) || 1));
        /** Ticks simulated so far. */
        this.tick = 0;
        /** Simulated time not yet stepped (less than one `fixedStep`); `accumulator / fixedStep` interpolates a render. */
        this.accumulator = 0;
        /** Contact solver passes per tick (rotating bodies). */
        this.iterations = Math.max(1, Math.trunc(Number(iterations) || 1));
    }

    /**
     * Registers a game object and its optional motion and collision components. A heightfield is
     * a static body: `{ object: terrain, collider: new HeightfieldCollider3D({ terrain }) }`.
     * @param {Object} definition - Body definition.
     * @returns {Object} Stored body record.
     */
    AddBody({ object, rigidbody = null, collider = null, tag = "", enabled = true }) {
        const body = { object, rigidbody, collider, tag, enabled };
        this.bodies.push(body);
        return body;
    }

    RemoveBody(body) {
        this.bodies = this.bodies.filter(candidate => candidate !== body);
    }

    /** @type {Array<(h: number, world: PhysicsWorld3D) => void>} */
    #tickCallbacks = [];

    /**
     * Runs `callback(h, world)` at the start of every tick, before anything is integrated: forces,
     * torques and impulses it adds act on that tick. A force added between `Step` calls only acts
     * on the first tick of the next `Step` (the accumulators are cleared each tick), so anything
     * that pushes continuously at the fixed rate (a raycast vehicle's suspension and tyres) adds
     * its forces here. Callbacks run in the order they were added (deterministic).
     * @param {(h: number, world: PhysicsWorld3D) => void} callback - `h`: the tick's seconds.
     * @returns {(h: number, world: PhysicsWorld3D) => void} The callback (for `RemoveTickCallback`).
     */
    AddTickCallback(callback) {
        if (typeof callback !== "function") throw new TypeError("PhysicsWorld3D.AddTickCallback: `callback` must be a function.");
        this.#tickCallbacks.push(callback);
        return callback;
    }

    /**
     * Stops a callback of `AddTickCallback`.
     * @param {(h: number, world: PhysicsWorld3D) => void} callback
     * @returns {void}
     */
    RemoveTickCallback(callback) {
        this.#tickCallbacks = this.#tickCallbacks.filter(candidate => candidate !== callback);
    }

    /**
     * Advances the world by `dt` seconds in fixed ticks of `fixedStep` (1/120 s by default): the
     * time is accumulated and whole ticks are simulated (at most `maxSubSteps` per call; a longer
     * frame loses the rest), so the same sequence of `Step` calls gives the same state, bit for bit,
     * whatever the frame rate pattern within a tick. With `fixedStep: 0` each call is one tick of
     * `dt` (clamped to 0.05 s), as in physics v1.
     * @param {number} dt - Delta time in seconds.
     * @returns {number} Ticks simulated.
     */
    Step(dt) {
        if (!this.fixedStep) {
            this.#Tick(Math.min(dt || 0.016, 0.05));
            return 1;
        }
        const h = this.fixedStep;
        this.accumulator += Number(dt) > 0 ? Number(dt) : 0;
        let ticks = 0;
        // A relative tolerance so 1/60 = 2 x 1/120 even after rounding.
        while (this.accumulator >= h * (1 - 1e-9) && ticks < this.maxSubSteps) {
            this.#Tick(h);
            this.accumulator = Math.max(0, this.accumulator - h);
            ticks++;
        }
        if (ticks === this.maxSubSteps && this.accumulator >= h) this.accumulator %= h;
        return ticks;
    }

    /** One simulation tick of `delta` seconds. */
    #Tick(delta) {
        this.tick++;
        for (const callback of this.#tickCallbacks) callback(delta, this);
        const activeBodies = this.bodies.filter(body => body.enabled !== false);
        FrameStats.global.Observe("bodies", activeBodies.length, this);
        const dynamicBodies = activeBodies.filter(body => body.rigidbody && !body.rigidbody.isKinematic && !body.rigidbody.rotates);
        const rigidBodies = activeBodies.filter(body => body.rigidbody && !body.rigidbody.isKinematic && body.rigidbody.rotates);
        const staticBodies = activeBodies.filter(body => !body.rigidbody || body.rigidbody.isKinematic);
        const previous = new Map();

        // Translating bodies (physics v1): integrate, then push out of static colliders.
        dynamicBodies.forEach(body => {
            const transform = transformOf(body);
            previous.set(body, [...transform.position]);
            body.rigidbody.grounded = false;
            body.rigidbody.groundBody = null;
            body.rigidbody.Integrate(transform, delta, this.gravity);
            this.#resolveBounds(body);
        });

        dynamicBodies.forEach(body => {
            staticBodies.forEach(staticBody => {
                if (body.collider && staticBody.collider && body.collider.Collides(staticBody.collider)) this.#resolvePair(body, staticBody, previous.get(body));
            });
        });

        // Rotating bodies (physics v2): forces and gravity, then the new pose.
        if (!rigidBodies.length) return;
        const states = rigidBodies.map(body => RigidState3D.Of(body));
        for (const state of states) {
            state.IntegrateVelocity(delta, this.gravity);
            state.pseudoV = [0, 0, 0];
            state.pseudoW = [0, 0, 0];
            state.rb.grounded = false;
            state.rb.groundBody = null;
        }
        // Contacts at the current poses, solved into the new velocities, then the new poses.
        const manifolds = this.#Manifolds(states, [...staticBodies, ...dynamicBodies], delta);
        this.#solver.Solve(manifolds, delta, this.iterations);
        for (const manifold of manifolds) {
            for (const contact of manifold.contacts) {
                if (contact.depth < -CONTACT_MARGIN / 2) continue;
                if (contact.normal[1] > 0.55) { manifold.a.rb.grounded = true; manifold.a.rb.groundBody ??= manifold.other; }
                if (manifold.b && -contact.normal[1] > 0.55) { manifold.b.rb.grounded = true; manifold.b.rb.groundBody ??= manifold.a.body; }
            }
        }
        const solids = [...staticBodies, ...dynamicBodies].filter(body => body.collider && !body.collider.isTrigger);
        for (const state of states) {
            const before = [...state.rb.worldCenterOfMass];
            state.IntegratePose(delta, state.pseudoV, state.pseudoW);
            this.#Sweep(state, before, solids);
        }
    }

    /** The contact solver (warm-starting cache across ticks). */
    #solver = new ContactSolver3D();

    /**
     * Contact manifolds of the rotating bodies: with each other (both respond) and with static,
     * kinematic and translating bodies (which do not). Pairs come in a fixed order.
     */
    #Manifolds(states, others, h) {
        const manifolds = [];
        const solid = body => body.collider && !body.collider.isTrigger;
        const views = states.filter(state => solid(state.body)).map(state => {
            const shape = ShapeOf(state.body, state.rotation);
            if (!shape || (shape.kind !== "round" && shape.kind !== "poly")) return null;
            // Speculative reach: what the body can cover this tick (translation and turn).
            const bounds = BoundsOf(shape), extent = M.length(M.sub(bounds.max, bounds.min)) / 2;
            const reach = CONTACT_MARGIN + (M.length(state.rb.velocity) + M.length(state.rb.angularVelocity) * extent) * h;
            return { state, shape, reach, min: bounds.min.map(value => value - reach), max: bounds.max.map(value => value + reach) };
        }).filter(Boolean);
        const statics = others.filter(solid).map(body => {
            const shape = ShapeOf(body, null);
            if (!shape) return null;
            const bounds = shape.kind === "heightfield" ? fieldBounds(shape.terrain) : BoundsOf(shape);
            return { body, shape, min: bounds?.min ?? null, max: bounds?.max ?? null };
        }).filter(Boolean);
        const overlaps = (a, b) => !b.min || (a.min[0] <= b.max[0] && a.max[0] >= b.min[0] && a.min[1] <= b.max[1] && a.max[1] >= b.min[1] && a.min[2] <= b.max[2] && a.max[2] >= b.min[2]);
        const restitutionOf = (a, b) => Math.max(a.collider.restitution ?? 0, b.collider.restitution ?? 0, a.rigidbody?.bounciness ?? 0, b.rigidbody?.bounciness ?? 0);
        const add = (view, other, otherState) => {
            const margin = view.reach + (other.reach ?? (other.body?.rigidbody ? M.length(other.body.rigidbody.velocity) * h : 0));
            const contacts = Collide(view.shape, other.shape, margin);
            if (!contacts.length) return;
            const a = view.state.body, b = other.body ?? other.state.body;
            manifolds.push({
                key: `${this.#Id(a)}:${this.#Id(b)}`, a: view.state, b: otherState, other: b,
                bVelocity: otherState ? null : (b.rigidbody ? [...b.rigidbody.velocity] : null),
                friction: (a.collider.friction + b.collider.friction) / 2, restitution: restitutionOf(a, b), contacts,
            });
        };
        for (const view of views) {
            for (const other of statics) {
                if (view.state.body.collider.Collides(other.body.collider) && overlaps(view, other)) add(view, other, null);
            }
        }
        // Rotating pairs: sweep and prune along x (sorted by min x, then by body order).
        const order = views.map((view, index) => ({ view, index })).sort((p, q) => p.view.min[0] - q.view.min[0] || p.index - q.index);
        const pairs = [];
        for (let i = 0; i < order.length; i++) {
            const a = order[i];
            for (let j = i + 1; j < order.length && order[j].view.min[0] <= a.view.max[0]; j++) {
                const b = order[j];
                if (!overlaps(a.view, b.view)) continue;
                const [first, second] = a.index < b.index ? [a, b] : [b, a];
                if (first.view.state.body.collider.Collides(second.view.state.body.collider)) pairs.push([first, second]);
            }
        }
        pairs.sort((p, q) => p[0].index - q[0].index || p[1].index - q[1].index);
        for (const [first, second] of pairs) add(first.view, { shape: second.view.shape, state: second.view.state, reach: second.view.reach }, second.view.state);
        return manifolds;
    }

    /** @type {WeakMap<Object, number>} */
    #ids = new WeakMap();
    #nextId = 1;

    /** A stable number for a body record (pair keys of the warm-start cache). */
    #Id(body) {
        let id = this.#ids.get(body);
        if (id === undefined) { id = this.#nextId++; this.#ids.set(body, id); }
        return id;
    }

    /**
     * Continuous collision: when a rotating body moved more than half its inner radius this tick,
     * a sphere of 0.9 x that radius is swept along the tick's motion against the solid static (and
     * translating) colliders, and the body stops where it first touches (losing the velocity into
     * the surface). With the 120 Hz tick this catches what would cross a collider between two
     * ticks. The sphere is centred where the inner radius is measured (the collider's mass centre,
     * so the centre of mass minus `centerOfMass`), so it stays inside the collider: about a shifted
     * centre of mass (a car's low one) it would poke out, touch the ground at distance 0 and pin
     * the body in place.
     */
    #Sweep(state, before, solids) {
        const com = state.rb.worldCenterOfMass, motion = M.sub(com, before), travelled = M.length(motion);
        const inner = innerRadius(state.body.collider);
        if (!(inner > 0) || travelled <= inner / 2) return;
        const collider = state.body.collider, shift = state.rb.centerOfMass;
        const origin = shift[0] || shift[1] || shift[2] ? M.sub(before, M.mulVec(state.rotation, shift)) : before;
        const hit = this.ShapeCast({ radius: 0.9 * inner }, origin, motion, travelled, {
            mask: collider.mask, filter: body => solids.includes(body) && collider.Collides(body.collider),
        });
        if (!hit || hit.distance >= travelled) return;
        const d = M.scale(motion, 1 / travelled);
        state.MoveCenter(M.add(before, M.scale(d, hit.distance)));
        const v = state.rb.velocity, into = M.dot(v, hit.normal);
        if (into < 0) for (let k = 0; k < 3; k++) v[k] -= into * hit.normal[k];
    }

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
    Raycast(origin, direction, maxDistance = Infinity, { filter = null, includeTriggers = false, mask = Collider3D.ALL_LAYERS } = {}) {
        const length = Math.hypot(direction[0], direction[1], direction[2]);
        if (!(length > 0)) return null;
        const d = [direction[0] / length, direction[1] / length, direction[2] / length];
        let best = null;
        for (const body of this.#queryBodies(filter, includeTriggers, mask)) {
            const hit = rayCollider(body, origin, d, maxDistance);
            if (hit && hit.distance <= maxDistance && (!best || hit.distance < best.distance)) best = { body, collider: body.collider, ...hit };
        }
        return best;
    }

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
    ShapeCast(shape, origin, direction, maxDistance = Infinity, { filter = null, includeTriggers = false, mask = Collider3D.ALL_LAYERS } = {}) {
        if (shape?.type && shape.type !== "sphere") throw new TypeError(`PhysicsWorld3D.ShapeCast: only a sphere can be swept, not a ${shape.type}.`);
        const radius = Number(shape?.radius);
        if (!(radius >= 0)) throw new TypeError("PhysicsWorld3D.ShapeCast: the shape needs a radius.");
        const length = Math.hypot(direction[0], direction[1], direction[2]);
        if (!(length > 0)) return null;
        const d = [direction[0] / length, direction[1] / length, direction[2] / length];
        const bodies = this.#queryBodies(filter, includeTriggers, mask);
        let t = 0;
        for (let iteration = 0; iteration < CAST_ITERATIONS; iteration++) {
            const p = [origin[0] + d[0] * t, origin[1] + d[1] * t, origin[2] + d[2] * t];
            let clearance = Infinity, nearest = null, nearestBody = null;
            for (const body of bodies) {
                const closest = closestOnCollider(body, p, radius);
                if (closest && closest.distance - radius < clearance) { clearance = closest.distance - radius; nearest = closest; nearestBody = body; }
            }
            if (!nearest) return null;
            if (clearance <= CAST_TOLERANCE && nearest.point) {
                return { body: nearestBody, collider: nearestBody.collider, point: nearest.point, normal: nearest.normal, distance: t };
            }
            t += Math.max(clearance, CAST_MIN_STEP);
            if (t > maxDistance) return null;
        }
        return null;
    }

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
    Contacts(collider, transform, { filter = null, includeTriggers = false, mask = Collider3D.ALL_LAYERS, margin = 0 } = {}) {
        if (!(collider instanceof SphereCollider3D || collider instanceof CapsuleCollider3D)) throw new TypeError("PhysicsWorld3D.Contacts: the shape must be a sphere or a capsule.");
        const radius = collider.radius;
        const result = [];
        for (const body of this.#queryBodies(filter, includeTriggers, mask)) {
            const contact = deepestContact(body, coresOf(collider, transform), radius + Math.max(0, margin));
            if (contact) result.push({ body, collider: body.collider, point: contact.point, normal: contact.normal, distance: contact.distance, depth: radius - contact.distance });
        }
        return result.sort((a, b) => b.depth - a.depth);
    }

    #queryBodies(filter, includeTriggers, mask = Collider3D.ALL_LAYERS) {
        return this.bodies.filter(body => body.enabled !== false && body.collider
            && (includeTriggers || !body.collider.isTrigger) && Collider3D.MaskHas(mask, body.collider.layer) && (!filter || filter(body)));
    }

    #resolveBounds(body) {
        const collider = body.collider;
        if (!this.bounds || !(collider instanceof SphereCollider3D || collider instanceof CapsuleCollider3D)) return;

        const transform = transformOf(body);
        const radius = collider.radius;
        transform.position[0] = clamp(transform.position[0], this.bounds.minX + radius, this.bounds.maxX - radius);
        transform.position[2] = clamp(transform.position[2], this.bounds.minZ + radius, this.bounds.maxZ - radius);
    }

    #resolvePair(dynamicBody, staticBody, previous) {
        if (dynamicBody.collider instanceof SphereCollider3D && staticBody.collider instanceof BoxCollider3D) {
            this.#resolveSphereBox(dynamicBody, staticBody);
        } else if (staticBody.collider instanceof HeightfieldCollider3D
            && (dynamicBody.collider instanceof SphereCollider3D || dynamicBody.collider instanceof CapsuleCollider3D)) {
            this.#resolveHeightfield(dynamicBody, staticBody, previous);
        } else if ((dynamicBody.collider instanceof SphereCollider3D || dynamicBody.collider instanceof CapsuleCollider3D)
            && (staticBody.collider instanceof BoxCollider3D || staticBody.collider instanceof SphereCollider3D || staticBody.collider instanceof CapsuleCollider3D
                || staticBody.collider instanceof MeshCollider3D || staticBody.collider instanceof ConvexCollider3D)) {
            this.#resolveRound(dynamicBody, staticBody, previous);
        }
    }

    /** A sphere or capsule against a static box, sphere or capsule (the closest point to each core point). */
    #resolveRound(body, staticBody, previous) {
        if (body.collider.isTrigger || staticBody.collider.isTrigger) return;
        const contact = deepestContact(staticBody, coresOf(body.collider, transformOf(body)), body.collider.radius);
        if (contact) this.#respond(body, staticBody, contact, previous);
    }

    #resolveHeightfield(body, fieldBody, previous) {
        if (body.collider.isTrigger || fieldBody.collider.isTrigger) return;
        const terrain = fieldBody.collider.terrain;
        const transform = transformOf(body);
        const radius = body.collider.radius;
        const position = transform.position;

        // Tunnelling guard: the lowest core point crossed the surface during this step.
        const lowest = coresOf(body.collider, transform)[0];
        if (previous && lowest[1] < terrain.HeightAt(lowest[0], lowest[2])) {
            const motion = [position[0] - previous[0], position[1] - previous[1], position[2] - previous[2]];
            const start = [lowest[0] - motion[0], lowest[1] - motion[1], lowest[2] - motion[2]];
            const travelled = Math.hypot(motion[0], motion[1], motion[2]);
            if (travelled > 0 && start[1] >= terrain.HeightAt(start[0], start[2])) {
                const crossing = terrain.Raycast(start, motion, travelled);
                if (crossing) for (let k = 0; k < 3; k++) position[k] += crossing.point[k] - lowest[k];
            }
        }

        let contact = null;
        for (const core of coresOf(body.collider, transform)) {
            const candidate = SurfaceContact(terrain, core, radius);
            if (candidate.point && candidate.distance < radius && (!contact || candidate.distance < contact.distance)) contact = candidate;
        }
        if (contact) this.#respond(body, fieldBody, contact, previous);
    }

    /**
     * Pushes a round body out of a static collider along the contact normal and applies the
     * contact impulse: the inward normal velocity is removed (times `1 + bounciness`) and up to
     * `friction x` that impulse tangentially; when static friction holds, the step's tangential
     * drift is undone so the body rests on a slope.
     */
    #respond(body, staticBody, contact, previous) {
        const position = transformOf(body).position;
        const radius = body.collider.radius;
        const n = contact.normal;
        const penetration = radius - contact.distance;
        for (let k = 0; k < 3; k++) position[k] += n[k] * penetration;

        const rb = body.rigidbody;
        const v = rb.velocity;
        const normalSpeed = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
        if (normalSpeed < 0) {
            const impulse = -normalSpeed;
            for (let k = 0; k < 3; k++) v[k] += (1 + rb.bounciness) * impulse * n[k];
            const after = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
            const tangent = [v[0] - after * n[0], v[1] - after * n[1], v[2] - after * n[2]];
            const tangentSpeed = Math.hypot(tangent[0], tangent[1], tangent[2]);
            const limit = ((body.collider.friction + staticBody.collider.friction) / 2) * impulse;
            if (tangentSpeed <= limit) {
                // Static friction: no sliding this step, and none of the drift gravity added.
                for (let k = 0; k < 3; k++) v[k] -= tangent[k];
                if (previous) {
                    const drift = [position[0] - previous[0], position[1] - previous[1], position[2] - previous[2]];
                    const along = drift[0] * n[0] + drift[1] * n[1] + drift[2] * n[2];
                    for (let k = 0; k < 3; k++) position[k] -= drift[k] - along * n[k];
                }
            } else if (tangentSpeed > 0) {
                const scale = limit / tangentSpeed;
                for (let k = 0; k < 3; k++) v[k] -= tangent[k] * scale;
            }
        }

        if (n[1] > 0.55) {
            rb.grounded = true;
            rb.groundBody = staticBody;
        }
    }

    #resolveSphereBox(sphereBody, boxBody) {
        const sphereTransform = sphereBody.object.transform ?? sphereBody.object;
        const boxTransform = boxBody.object.transform ?? boxBody.object;
        const center = sphereBody.collider.GetCenter(sphereTransform);
        const bounds = boxBody.collider.GetBounds(boxTransform);

        const closest = [
            clamp(center[0], bounds.min[0], bounds.max[0]),
            clamp(center[1], bounds.min[1], bounds.max[1]),
            clamp(center[2], bounds.min[2], bounds.max[2]),
        ];
        const dx = center[0] - closest[0];
        const dy = center[1] - closest[1];
        const dz = center[2] - closest[2];
        const distanceSq = dx * dx + dy * dy + dz * dz;
        const radius = sphereBody.collider.radius;

        if (distanceSq > radius * radius) return;

        const rb = sphereBody.rigidbody;
        const distance = Math.sqrt(distanceSq) || 0.0001;
        let nx = dx / distance;
        let ny = dy / distance;
        let nz = dz / distance;

        if (distanceSq < 0.000001) {
            const penetrationTop = Math.abs(center[1] - bounds.max[1]);
            const penetrationBottom = Math.abs(center[1] - bounds.min[1]);
            ny = penetrationTop <= penetrationBottom ? 1 : -1;
            nx = 0;
            nz = 0;
        }

        const penetration = radius - distance;
        sphereTransform.position[0] += nx * penetration;
        sphereTransform.position[1] += ny * penetration;
        sphereTransform.position[2] += nz * penetration;

        const velocityAlongNormal = rb.velocity[0] * nx + rb.velocity[1] * ny + rb.velocity[2] * nz;
        if (velocityAlongNormal < 0) {
            rb.velocity[0] -= (1 + rb.bounciness) * velocityAlongNormal * nx;
            rb.velocity[1] -= (1 + rb.bounciness) * velocityAlongNormal * ny;
            rb.velocity[2] -= (1 + rb.bounciness) * velocityAlongNormal * nz;
        }

        if (ny > 0.55) {
            rb.grounded = true;
            rb.groundBody = boxBody;
            rb.velocity[1] = Math.max(0, rb.velocity[1]);
        }
    }
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function transformOf(body) {
    return body.object.transform ?? body.object;
}

/** World core points of a round shape, lowest first: a sphere's centre, or points along a capsule's segment at most `radius` apart. */
function coresOf(collider, transform) {
    if (!(collider instanceof CapsuleCollider3D)) return [collider.GetCenter(transform)];
    const [bottom, top] = collider.GetSegment(transform);
    const count = Math.max(2, Math.ceil((top[1] - bottom[1]) / Math.max(collider.radius, 1e-6)) + 1);
    return Array.from({ length: count }, (_, index) => {
        const s = index / (count - 1);
        return [bottom[0], bottom[1] + (top[1] - bottom[1]) * s, bottom[2]];
    });
}

/** The contact of the core point nearest a collider's surface, closer than `radius`, or null. */
function deepestContact(body, cores, radius) {
    let contact = null;
    for (const core of cores) {
        const candidate = closestOnCollider(body, core, radius);
        if (candidate?.point && candidate.distance < radius && (!contact || candidate.distance < contact.distance)) contact = candidate;
    }
    return contact;
}

/** Closest point on a collider's surface to world point `p` (`distance` signed), for `ShapeCast` and contacts. */
function closestOnCollider(body, p, radius) {
    const collider = body.collider;
    if (collider instanceof HeightfieldCollider3D) return SurfaceContact(collider.terrain, p, radius);
    const transform = transformOf(body);
    if (collider instanceof MeshCollider3D) {
        collider.Update(transform);
        return collider.Closest(p, radius + 1);
    }
    if (collider instanceof ConvexCollider3D) return ClosestOnPoly(collider.WorldPoly(transform, rotationOf(body)), p);
    const rotation = rotationOf(body);
    if (collider instanceof BoxCollider3D && rotation) {
        // An oriented box: the query in its axes.
        const center = collider.GetCenter(transform, rotation);
        const local = closestOnCollider({ collider, object: { transform: { position: [0, 0, 0] } } }, M.mulTVec(rotation, M.sub(p, center)), radius);
        return { point: M.add(center, M.mulVec(rotation, local.point)), normal: M.mulVec(rotation, local.normal), distance: local.distance };
    }
    if (collider instanceof BoxCollider3D) {
        const { min, max } = collider.GetBounds(transform);
        const q = [clamp(p[0], min[0], max[0]), clamp(p[1], min[1], max[1]), clamp(p[2], min[2], max[2])];
        const v = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
        const length = Math.hypot(v[0], v[1], v[2]);
        if (length > 0) return { point: q, normal: v.map(value => value / length), distance: length };
        // Inside: the nearest face.
        let best = { distance: Infinity, axis: 0, sign: 1 };
        for (let axis = 0; axis < 3; axis++) {
            if (p[axis] - min[axis] < best.distance) best = { distance: p[axis] - min[axis], axis, sign: -1 };
            if (max[axis] - p[axis] < best.distance) best = { distance: max[axis] - p[axis], axis, sign: 1 };
        }
        const normal = [0, 0, 0]; normal[best.axis] = best.sign;
        const point = [...p]; point[best.axis] = best.sign > 0 ? max[best.axis] : min[best.axis];
        return { point, normal, distance: -best.distance };
    }
    const [a, b, r] = coreSegment(collider, transform, rotation);
    if (!a) return null;
    const q = closestOnSegment(p, a, b);
    const v = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
    const length = Math.hypot(v[0], v[1], v[2]);
    const normal = length > 0 ? v.map(value => value / length) : [0, 1, 0];
    return { point: [q[0] + normal[0] * r, q[1] + normal[1] * r, q[2] + normal[2] * r], normal, distance: length - r };
}

/** A sphere or capsule as a world segment and radius (a sphere's segment is a point); `rotation` for a rotating body. */
function coreSegment(collider, transform, rotation = null) {
    if (collider instanceof CapsuleCollider3D) return [...collider.GetSegment(transform, rotation), collider.radius];
    if (collider instanceof SphereCollider3D) { const c = collider.GetCenter(transform, rotation); return [c, c, collider.radius]; }
    return [null, null, 0];
}

/** World y-range of a terrain's box (for culling heightfield pairs). */
function fieldBounds(terrain) {
    const m = terrain.transform.GetMatrix(), [low, high] = terrain.range;
    let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const x of [-terrain.size[0] / 2, terrain.size[0] / 2]) for (const y of [low, high]) for (const z of [-terrain.size[1] / 2, terrain.size[1] / 2]) {
        for (let k = 0; k < 3; k++) {
            const w = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
            min[k] = Math.min(min[k], w); max[k] = Math.max(max[k], w);
        }
    }
    return { min, max };
}

/** Radius of the largest sphere around a collider's centre that it contains (continuous collision). */
function innerRadius(collider) {
    if (collider instanceof SphereCollider3D || collider instanceof CapsuleCollider3D) return collider.radius;
    if (collider instanceof BoxCollider3D) return Math.min(...collider.size) / 2;
    return typeof collider?.InnerRadius === "function" ? collider.InnerRadius() : 0;
}

/** A rotating body's rotation (row-major 3x3), or null for a static or translating body. */
function rotationOf(body) {
    return body.rigidbody?.rotates && !body.rigidbody.isKinematic ? RigidState3D.Of(body).rotation : null;
}

function closestOnSegment(p, a, b) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const lengthSq = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
    const s = lengthSq > 0 ? clamp(((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / lengthSq, 0, 1) : 0;
    return [a[0] + ab[0] * s, a[1] + ab[1] * s, a[2] + ab[2] * s];
}

/** A unit-direction ray against one body's collider: `{ point, normal, distance }` or null. */
function rayCollider(body, o, d, maxDistance) {
    const collider = body.collider;
    if (collider instanceof HeightfieldCollider3D) {
        const hit = collider.terrain.Raycast(o, d, maxDistance);
        return hit && { point: hit.point, normal: hit.normal, distance: hit.distance };
    }
    const transform = transformOf(body);
    if (collider instanceof MeshCollider3D) {
        collider.Update(transform);
        return collider.Raycast(o, d, maxDistance);
    }
    if (collider instanceof ConvexCollider3D) return rayPoly(o, d, collider.WorldPoly(transform, rotationOf(body)));
    const rotation = rotationOf(body);
    if (collider instanceof BoxCollider3D && rotation) {
        // An oriented box: the ray in its axes.
        const center = collider.GetCenter(transform, rotation);
        const half = collider.size.map(value => value / 2);
        const hit = rayBox(M.mulTVec(rotation, M.sub(o, center)), M.mulTVec(rotation, d), { min: half.map(value => -value), max: half });
        return hit && { point: M.add(center, M.mulVec(rotation, hit.point)), normal: M.mulVec(rotation, hit.normal), distance: hit.distance };
    }
    if (collider instanceof BoxCollider3D) return rayBox(o, d, collider.GetBounds(transform));
    const [a, b, r] = coreSegment(collider, transform, rotation);
    return a ? rayCapsule(o, d, a, b, r) : null;
}

/** Unit ray against a convex polytope (its face planes); null when it starts inside or misses. */
function rayPoly(o, d, poly) {
    let enter = -Infinity, exit = Infinity, normal = null;
    for (const face of poly.faces) {
        const n = face.normal, distance = n[0] * o[0] + n[1] * o[1] + n[2] * o[2] - face.offset;
        const speed = n[0] * d[0] + n[1] * d[1] + n[2] * d[2];
        if (Math.abs(speed) < 1e-12) {
            if (distance > 0) return null;
            continue;
        }
        const t = -distance / speed;
        if (speed < 0) { if (t > enter) { enter = t; normal = n; } }
        else if (t < exit) exit = t;
    }
    if (!normal || enter > exit || enter < 0) return null;
    return { point: [o[0] + d[0] * enter, o[1] + d[1] * enter, o[2] + d[2] * enter], normal: [...normal], distance: enter };
}

function rayBox(o, d, { min, max }) {
    let enter = -Infinity, exit = Infinity, axisIn = -1, signIn = 0;
    for (let axis = 0; axis < 3; axis++) {
        if (Math.abs(d[axis]) < 1e-12) {
            if (o[axis] < min[axis] || o[axis] > max[axis]) return null;
            continue;
        }
        let t0 = (min[axis] - o[axis]) / d[axis], t1 = (max[axis] - o[axis]) / d[axis];
        let sign = -1;
        if (t0 > t1) { [t0, t1] = [t1, t0]; sign = 1; }
        if (t0 > enter) { enter = t0; axisIn = axis; signIn = sign; }
        exit = Math.min(exit, t1);
        if (enter > exit) return null;
    }
    if (enter < 0 || axisIn < 0) return null; // Starts inside (or the box is behind).
    const normal = [0, 0, 0]; normal[axisIn] = signIn;
    return { point: [o[0] + d[0] * enter, o[1] + d[1] * enter, o[2] + d[2] * enter], normal, distance: enter };
}

/** Unit ray against the capsule around segment a-b (a sphere when a = b). */
function rayCapsule(o, d, a, b, r) {
    const inside = closestOnSegment(o, a, b);
    if (Math.hypot(o[0] - inside[0], o[1] - inside[1], o[2] - inside[2]) <= r) return null;
    let best = Infinity;
    for (const c of [a, b]) {
        const oc = [o[0] - c[0], o[1] - c[1], o[2] - c[2]];
        const half = oc[0] * d[0] + oc[1] * d[1] + oc[2] * d[2];
        const disc = half * half - (oc[0] * oc[0] + oc[1] * oc[1] + oc[2] * oc[2] - r * r);
        if (disc >= 0) { const t = -half - Math.sqrt(disc); if (t >= 0 && t < best) best = t; }
    }
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const lengthSq = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
    if (lengthSq > 0) {
        // Infinite cylinder: |(p - a) x axis| = r, restricted to the segment.
        const length = Math.sqrt(lengthSq), axis = ab.map(value => value / length);
        const oa = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
        const dAxis = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
        const oAxis = oa[0] * axis[0] + oa[1] * axis[1] + oa[2] * axis[2];
        const dp = [d[0] - dAxis * axis[0], d[1] - dAxis * axis[1], d[2] - dAxis * axis[2]];
        const op = [oa[0] - oAxis * axis[0], oa[1] - oAxis * axis[1], oa[2] - oAxis * axis[2]];
        const qa = dp[0] * dp[0] + dp[1] * dp[1] + dp[2] * dp[2];
        const qb = op[0] * dp[0] + op[1] * dp[1] + op[2] * dp[2];
        const qc = op[0] * op[0] + op[1] * op[1] + op[2] * op[2] - r * r;
        const disc = qb * qb - qa * qc;
        if (qa > 1e-12 && disc >= 0) {
            const t = (-qb - Math.sqrt(disc)) / qa;
            const along = oAxis + dAxis * t;
            if (t >= 0 && along >= 0 && along <= length && t < best) best = t;
        }
    }
    if (!Number.isFinite(best)) return null;
    const point = [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best];
    const q = closestOnSegment(point, a, b);
    const v = [point[0] - q[0], point[1] - q[1], point[2] - q[2]];
    const length = Math.hypot(v[0], v[1], v[2]) || 1;
    return { point, normal: v.map(value => value / length), distance: best };
}
