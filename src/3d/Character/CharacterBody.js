// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { CapsuleCollider3D } from "../Physics/CapsuleCollider3D.js";
import { HeightfieldCollider3D } from "../Physics/HeightfieldCollider3D.js";
import { SphereCollider3D } from "../Physics/SphereCollider3D.js";
/** @import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js" */

/** The scene component name (`node.components.CharacterBody`). */
export const CHARACTER_BODY_COMPONENT = "CharacterBody";

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

const EPSILON = 1e-6;
const BLOCK_ITERATIONS = 3;
const PUSH_ITERATIONS = 3;

/**
 * The canonical `CharacterBody` component: a kinematic body that walks on the ground instead of
 * being thrown around by contacts. Its volume is the node's `Collider` (an upright capsule, or a
 * sphere): the same collider a dynamic body or a car uses, so others collide with it as with any
 * static collider. What moves it is gameplay: `velocity` (a `CharacterController` sets the
 * horizontal part from input) and `Jump`; `Step(dt)` then moves it through the world.
 *
 * Rules, all per fixed step and deterministic (same inputs, same positions):
 * - Ground: a `Collider { shape: "heightfield" }` is read straight from its terrain
 *   (`Terrain3D.HeightAt` / `NormalAt`) under the body's foot, so it can never end below a
 *   terrain; other colliders are found with a ray down from `stepHeight` above the foot, which
 *   lets the body climb onto a box up to `stepHeight` high.
 * - Slope limit: ground steeper than `maxSlope` is not walkable. Moving up onto it is blocked (the
 *   uphill part of the move is removed, so the body slides along the foot of the slope), and a
 *   body standing on it is not grounded: gravity slides it down.
 * - On walkable ground the body stays glued while walking downhill (`snapDistance`).
 * - Walls (any other collider) push the body out along the contact normal
 *   (`PhysicsWorld3D.Contacts`), removing the velocity into them. A contact no higher than
 *   `stepHeight` above the foot is a ledge, not a wall: the body steps onto it.
 * - Layers: only colliders the body's collider collides with (`layer` / `mask`) count.
 *
 * The foot is the bottom of the collider. Bodies do not rotate; `transform.rotation.y` (the
 * facing a controller turns) does not change the upright volume.
 *
 * @example
 * const body = new CharacterBody({ maxSlope: 40 }, { transform, collider: new CapsuleCollider3D({ radius: 0.4, height: 1.8 }), world });
 * body.velocity[0] = 3; body.Step(1 / 60);
 */
export class CharacterBody {
    /** The `CharacterBody` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Character Body",
        fields: Object.freeze([
            field({ key: "maxSlope", type: "range", min: 0, max: 89, step: 1, default: 45, description: "Steepest ground the body can walk up; steeper ground blocks it and slides it down.", unit: "deg" }),
            field({ key: "stepHeight", type: "number", min: 0, max: 2, step: 0.05, default: 0.3, description: "Highest ledge (a box, a stair) the body steps onto without jumping.", unit: "m" }),
            field({ key: "snapDistance", type: "number", min: 0, max: 2, step: 0.05, default: 0.3, description: "How far below the foot walkable ground still holds a walking body (going downhill).", unit: "m" }),
            field({ key: "gravityScale", type: "number", min: 0, max: 10, step: 0.1, default: 1, description: "Multiplier of the world's gravity." }),
        ]),
    });

    /** A `CharacterBody` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(CharacterBody.schema.fields, values);
    }

    /**
     * @param {Record<string, any> | undefined} values - `CharacterBody` component values (undefined = schema defaults).
     * @param {Object} options
     * @param {{ position: number[], rotation?: { y: number } }} options.transform - The node's transform (moved in place).
     * @param {CapsuleCollider3D|SphereCollider3D} options.collider - The body's volume (the node's `Collider`).
     * @param {PhysicsWorld3D} options.world - What it walks on and bumps into.
     * @param {any} [options.body] - Its own record in `world` (`AddBody`), ignored by its queries.
     */
    constructor(values, { transform, collider, world, body = null }) {
        if (!(collider instanceof CapsuleCollider3D || collider instanceof SphereCollider3D)) throw new TypeError("CharacterBody: the collider must be a capsule or a sphere.");
        const settings = CharacterBody.Resolve(values);
        this.settings = settings;
        this.transform = transform;
        this.collider = collider;
        this.world = world;
        this.body = body;
        /** World velocity (m/s); gameplay sets the horizontal part. */
        this.velocity = [0, 0, 0];
        /** Standing on walkable ground after the last step. */
        this.grounded = false;
        /** Normal of the ground under the foot (walkable or not), or null in the air. */
        this.groundNormal = /** @type {number[]|null} */ (null);
        /** The world body under the foot, or null. */
        this.groundBody = null;
        this.#jump = 0;
    }

    #jump;

    /** Cosine of `maxSlope`: a ground normal with a smaller y is too steep. */
    get minGroundNormalY() {
        return Math.cos((this.settings.maxSlope * Math.PI) / 180);
    }

    /** Half the collider's height (its centre to its foot). */
    get halfHeight() {
        return this.collider instanceof CapsuleCollider3D ? this.collider.height / 2 : this.collider.radius;
    }

    /** World y of the foot (the bottom of the collider). */
    get footY() {
        return this.transform.position[1] + this.collider.offset[1] - this.halfHeight;
    }

    /** Leaves the ground at `speed` m/s on the next step, if grounded then. @param {number} speed */
    Jump(speed) {
        this.#jump = Math.max(0, Number(speed) || 0);
    }

    /**
     * Moves the body one fixed step: gravity, the horizontal move (blocked by steep slopes),
     * ground and walls.
     * @param {number} dt - Seconds.
     */
    Step(dt) {
        const p = this.transform.position;
        const v = this.velocity;
        const lift = this.halfHeight - this.collider.offset[1];
        const wasGrounded = this.grounded;
        const minY = this.minGroundNormalY;

        // Vertical velocity: a jump leaves the ground, gravity acts in the air.
        if (this.#jump > 0 && wasGrounded) {
            v[1] = this.#jump;
            this.grounded = false;
        } else if (wasGrounded) {
            v[1] = 0;
        } else {
            v[1] += this.world.gravity[1] * this.settings.gravityScale * dt;
        }
        this.#jump = 0;
        const jumping = v[1] > 0;

        // Horizontal move, with the uphill part onto steep terrain removed.
        let foot = p[1] - lift;
        let dx = v[0] * dt, dz = v[2] * dt;
        for (let iteration = 0; iteration < BLOCK_ITERATIONS && (dx !== 0 || dz !== 0); iteration++) {
            const ground = this.#TerrainAt(p[0] + dx, p[2] + dz);
            if (!ground || ground.y <= foot + EPSILON || ground.normal[1] >= minY) break;
            const length = Math.hypot(ground.normal[0], ground.normal[2]);
            if (!(length > 0)) break;
            const nx = ground.normal[0] / length, nz = ground.normal[2] / length;
            const into = dx * nx + dz * nz;
            if (into < 0) {
                dx -= into * nx; dz -= into * nz;
                const vInto = v[0] * nx + v[2] * nz;
                if (vInto < 0) { v[0] -= vInto * nx; v[2] -= vInto * nz; }
            } else {
                dx = 0; dz = 0;
            }
        }
        p[0] += dx;
        p[2] += dz;

        // Vertical move and ground.
        const top = foot + this.settings.stepHeight;
        foot += v[1] * dt;
        this.grounded = false;
        this.groundNormal = null;
        this.groundBody = null;
        const ground = this.#GroundAt(p[0], p[2], top);
        if (ground) {
            const walkable = ground.normal[1] >= minY;
            const snap = wasGrounded && !jumping && walkable ? this.settings.snapDistance : 0;
            if (foot <= ground.y + snap) {
                foot = Math.max(foot, ground.y);
                this.groundNormal = ground.normal;
                this.groundBody = ground.body;
                if (walkable) {
                    foot = ground.y;
                    v[1] = 0;
                    this.grounded = true;
                } else {
                    // Too steep: slide along it.
                    const n = ground.normal;
                    const into = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
                    if (into < 0) for (let k = 0; k < 3; k++) v[k] -= into * n[k];
                }
            }
        }
        p[1] = foot + lift;

        this.#PushOut();
    }

    /** Pushes the body out of walls (every collider but heightfields and its own). */
    #PushOut() {
        const p = this.transform.position, v = this.velocity;
        const options = { filter: body => body !== this.body && !(body.collider instanceof HeightfieldCollider3D) && this.collider.Collides(body.collider), mask: this.collider.mask };
        for (let iteration = 0; iteration < PUSH_ITERATIONS; iteration++) {
            // A ledge up to stepHeight is not a wall: the ground probe steps onto it once the foot is over it.
            const ledge = this.footY + this.settings.stepHeight + EPSILON;
            const contact = this.world.Contacts(this.collider, this.transform, options).find(item => item.point[1] > ledge);
            if (!contact || contact.depth <= EPSILON) return;
            const n = contact.normal;
            for (let k = 0; k < 3; k++) p[k] += n[k] * contact.depth;
            const into = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
            if (into < 0) for (let k = 0; k < 3; k++) v[k] -= into * n[k];
            if (n[1] >= this.minGroundNormalY) { this.grounded = true; this.groundNormal = n; this.groundBody = contact.body; v[1] = Math.max(0, v[1]); }
        }
    }

    /** The colliders this body stands on and bumps into. */
    #Solids() {
        return this.world.bodies.filter(body => body !== this.body && body.enabled !== false && body.collider && !body.collider.isTrigger && this.collider.Collides(body.collider));
    }

    /** The highest terrain surface at x, z (heightfields only), or null. */
    #TerrainAt(x, z) {
        let best = null;
        for (const body of this.#Solids()) {
            if (!(body.collider instanceof HeightfieldCollider3D)) continue;
            const terrain = body.collider.terrain;
            if (!terrain.Contains(x, z)) continue;
            const y = terrain.HeightAt(x, z);
            if (!best || y > best.y) best = { y, normal: terrain.NormalAt(x, z), body };
        }
        return best;
    }

    /**
     * The ground at x, z: the highest terrain there (always: a body never ends below a terrain)
     * or the highest other collider top at or below `top`.
     */
    #GroundAt(x, z, top) {
        let best = this.#TerrainAt(x, z);
        const hit = this.world.Raycast([x, top, z], [0, -1, 0], Infinity, {
            filter: body => body !== this.body && !(body.collider instanceof HeightfieldCollider3D) && this.collider.Collides(body.collider),
            mask: this.collider.mask,
        });
        if (hit && (!best || hit.point[1] > best.y)) best = { y: hit.point[1], normal: hit.normal, body: hit.body };
        return best;
    }
}
