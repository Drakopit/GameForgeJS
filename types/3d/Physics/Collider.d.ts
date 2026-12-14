/** The scene component name (`node.components.Collider`). */
export const COLLIDER_COMPONENT: "Collider";
/** Shapes a `Collider` can have, in menu order. */
export const COLLIDER_SHAPES: readonly string[];
/**
 * The canonical `Collider` component: one collision shape for any node (a crate, a character's
 * capsule, a car's body, a terrain), the same for every gameplay that uses it. `shape` picks the
 * volume; the other fields are read by the shapes that use them (`size`: box; `radius`: sphere and
 * capsule; `height`: capsule). `heightfield` is the surface of the node's `Terrain3D` (its
 * `HeightAt` / `NormalAt` / `Raycast`), so it only makes sense on a Terrain3D node. `mesh` is the
 * triangles of the node's own meshes (`MeshCollider3D`), for static scenery such as a road or a
 * ramp; a moving body needs a box, sphere, capsule or `convex` (the convex hull of the node's mesh
 * vertices, `ConvexCollider3D`: a car body, a rock).
 *
 * The schema is backend-independent: `Create` builds the collider `PhysicsWorld3D` uses today
 * (`BoxCollider3D`, `SphereCollider3D`, `CapsuleCollider3D`, `ConvexCollider3D`, `HeightfieldCollider3D`, `MeshCollider3D`), and a later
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
    static schema: Readonly<{
        label: "Collider";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A `Collider` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * The physics collider for a `Collider` component.
     * @param {Record<string, any>} [values] - Component values (missing ones are the defaults).
     * @param {{ terrain?: Terrain3D|null, meshes?: any[]|null, root?: any }} [context] - The node's
     *   terrain, for `shape: "heightfield"`; its Render3D meshes and transform, for `shape: "mesh"` / `"convex"`.
     * @returns {BoxCollider3D|SphereCollider3D|CapsuleCollider3D|ConvexCollider3D|HeightfieldCollider3D|MeshCollider3D}
     */
    static Create(values?: Record<string, any>, { terrain, meshes, root }?: {
        terrain?: Terrain3D | null;
        meshes?: any[] | null;
        root?: any;
    }): BoxCollider3D | SphereCollider3D | CapsuleCollider3D | ConvexCollider3D | HeightfieldCollider3D | MeshCollider3D;
}
import type { Terrain3D } from "../Terrain/Terrain3D.js";
import { BoxCollider3D } from "./BoxCollider3D.js";
import { SphereCollider3D } from "./SphereCollider3D.js";
import { CapsuleCollider3D } from "./CapsuleCollider3D.js";
import { ConvexCollider3D } from "./ConvexCollider3D.js";
import { HeightfieldCollider3D } from "./HeightfieldCollider3D.js";
import { MeshCollider3D } from "./MeshCollider3D.js";
