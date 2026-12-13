/** The scene component name (`node.components.CharacterBody`). */
export const CHARACTER_BODY_COMPONENT: "CharacterBody";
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
    static schema: Readonly<{
        label: "Character Body";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `CharacterBody` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * @param {Record<string, any> | undefined} values - `CharacterBody` component values (undefined = schema defaults).
     * @param {Object} options
     * @param {{ position: number[], rotation?: { y: number } }} options.transform - The node's transform (moved in place).
     * @param {CapsuleCollider3D|SphereCollider3D} options.collider - The body's volume (the node's `Collider`).
     * @param {PhysicsWorld3D} options.world - What it walks on and bumps into.
     * @param {any} [options.body] - Its own record in `world` (`AddBody`), ignored by its queries.
     */
    constructor(values: Record<string, any> | undefined, { transform, collider, world, body }: {
        transform: {
            position: number[];
            rotation?: {
                y: number;
            };
        };
        collider: CapsuleCollider3D | SphereCollider3D;
        world: PhysicsWorld3D;
        body?: any;
    });
    settings: any;
    transform: {
        position: number[];
        rotation?: {
            y: number;
        };
    };
    collider: CapsuleCollider3D | SphereCollider3D;
    world: PhysicsWorld3D;
    body: any;
    /** World velocity (m/s); gameplay sets the horizontal part. */
    velocity: number[];
    /** Standing on walkable ground after the last step. */
    grounded: boolean;
    /** Normal of the ground under the foot (walkable or not), or null in the air. */
    groundNormal: number[];
    /** The world body under the foot, or null. */
    groundBody: any;
    /** Cosine of `maxSlope`: a ground normal with a smaller y is too steep. */
    get minGroundNormalY(): number;
    /** Half the collider's height (its centre to its foot). */
    get halfHeight(): number;
    /** World y of the foot (the bottom of the collider). */
    get footY(): number;
    /** Leaves the ground at `speed` m/s on the next step, if grounded then. @param {number} speed */
    Jump(speed: number): void;
    /**
     * Moves the body one fixed step: gravity, the horizontal move (blocked by steep slopes),
     * ground and walls.
     * @param {number} dt - Seconds.
     */
    Step(dt: number): void;
    #private;
}
import { CapsuleCollider3D } from "../Physics/CapsuleCollider3D.js";
import { SphereCollider3D } from "../Physics/SphereCollider3D.js";
import type { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
