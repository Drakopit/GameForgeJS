// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { BoxCollider3D } from "./BoxCollider3D.js";
import { CapsuleCollider3D } from "./CapsuleCollider3D.js";
import { Collider3D } from "./Collider3D.js";
import { HeightfieldCollider3D } from "./HeightfieldCollider3D.js";
import { SphereCollider3D } from "./SphereCollider3D.js";
/** @import { Terrain3D } from "../Terrain/Terrain3D.js" */

/** The scene component name (`node.components.Collider`). */
export const COLLIDER_COMPONENT = "Collider";

/** Shapes a `Collider` can have, in menu order. */
export const COLLIDER_SHAPES = Object.freeze(["box", "sphere", "capsule", "heightfield"]);

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);

/**
 * The canonical `Collider` component: one collision shape for any node (a crate, a character's
 * capsule, a car's body, a terrain), the same for every gameplay that uses it. `shape` picks the
 * volume; the other fields are read by the shapes that use them (`size`: box; `radius`: sphere and
 * capsule; `height`: capsule). `heightfield` is the surface of the node's `Terrain3D` (its
 * `HeightAt` / `NormalAt` / `Raycast`), so it only makes sense on a Terrain3D node.
 *
 * The schema is backend-independent: `Create` builds the collider `PhysicsWorld3D` uses today
 * (`BoxCollider3D`, `SphereCollider3D`, `CapsuleCollider3D`, `HeightfieldCollider3D`), and a later
 * backend reads the same fields. With a `RigidBody` the node is a moving body; without one it is
 * static. `Level3D.BuildFromScene` registers both (see `ScenePhysics3D`).
 *
 * ```json
 * { "id": "crate", "type": "MeshInstance3D", "components": {
 *     "Mesh": { "type": "box" }, "Collider": { "shape": "box", "size": [1, 1, 1] } } }
 * ```
 *
 * @example
 * const collider = Collider.Create({ shape: "sphere", radius: 0.5, layer: 2 });
 * world.AddBody({ object: { transform }, rigidbody: new RigidBody({ mass: 2 }), collider });
 */
export class Collider {
    /** The `Collider` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Collider",
        fields: Object.freeze([
            field({ key: "shape", type: "select", options: COLLIDER_SHAPES, default: "box", description: "Collision volume: box, sphere, upright capsule, or the node's Terrain3D surface (heightfield)." }),
            field({ key: "size", type: "vec3", min: 0, step: 0.1, default: [1, 1, 1], description: "Box width, height and depth (world units).", unit: "m" }),
            field({ key: "radius", type: "number", min: 0.001, step: 0.05, default: 0.5, description: "Sphere and capsule radius.", unit: "m" }),
            field({ key: "height", type: "number", min: 0.002, step: 0.05, default: 2, description: "Capsule total height, caps included (at least twice the radius).", unit: "m" }),
            field({ key: "offset", type: "vec3", step: 0.05, default: [0, 0, 0], description: "Centre of the volume from the node's position.", unit: "m" }),
            field({ key: "friction", type: "range", min: 0, max: 2, step: 0.01, default: 0.6, description: "Coulomb friction coefficient; a contact uses the average of both colliders." }),
            field({ key: "isTrigger", type: "boolean", default: false, description: "Reports overlaps to gameplay instead of blocking." }),
            field({ key: "layer", type: "number", min: 0, max: 31, step: 1, default: 0, description: "Collision layer (0-31) this collider is on." }),
            field({ key: "mask", type: "number", min: 0, max: Collider3D.ALL_LAYERS, step: 1, default: Collider3D.ALL_LAYERS, description: "Layers it collides with: bit n is layer n (4294967295 = all). Two colliders touch only when each mask has the other's layer." }),
        ]),
    });

    /** A `Collider` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Collider.schema.fields, values);
    }

    /**
     * The physics collider for a `Collider` component.
     * @param {Record<string, any>} [values] - Component values (missing ones are the defaults).
     * @param {{ terrain?: Terrain3D|null }} [context] - The node's terrain, for `shape: "heightfield"`.
     * @returns {BoxCollider3D|SphereCollider3D|CapsuleCollider3D|HeightfieldCollider3D}
     */
    static Create(values = {}, { terrain = null } = {}) {
        const settings = Collider.Resolve(values);
        const common = { offset: [...settings.offset], isTrigger: settings.isTrigger, friction: settings.friction, layer: settings.layer, mask: settings.mask };
        switch (settings.shape) {
            case "sphere": return new SphereCollider3D({ ...common, radius: settings.radius });
            case "capsule": return new CapsuleCollider3D({ ...common, radius: settings.radius, height: settings.height });
            case "heightfield": {
                if (!terrain) throw new TypeError('Collider: shape "heightfield" needs the node\'s Terrain3D (put it on a Terrain3D node).');
                return new HeightfieldCollider3D({ terrain, isTrigger: settings.isTrigger, friction: settings.friction, layer: settings.layer, mask: settings.mask });
            }
            default: return new BoxCollider3D({ ...common, size: [...settings.size] });
        }
    }
}
