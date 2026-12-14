/**
 * Registers a scene's physics components in a `PhysicsWorld3D`: each node with a `Collider`
 * and/or a `RigidBody` becomes one body (`world.AddBody`). A `RigidBody` makes it move (the world
 * writes the node's transform position); a `Collider` alone is static (as is a `CharacterBody`'s, which moves itself); `shape: "heightfield"` on a
 * `Terrain3D` node is its terrain's surface and `shape: "mesh"` the node's built meshes. `Level3D.BuildFromScene` calls this with the level's
 * world. Positions are the node's own transform, so a body should be a root node (or under
 * parents that do not move it).
 *
 * @example
 * const physics = ScenePhysics3D.Attach(world, scene, { target: node => content.nodes.get(node.id) });
 * physics.Find("crate").rigidbody.AddForce([0, 50, 0]);
 */
export class ScenePhysics3D {
    /** The components this attaches. */
    static COMPONENTS: readonly string[];
    /**
     * @param {PhysicsWorld3D} world - Receives the bodies.
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} options
     * @param {(node: Object) => any} options.target - A node's runtime object: SceneManifest3D's
     *   `{ root, terrain? }` for built nodes, or a `Transform3D` (see Level3D.BuildFromScene).
     * @returns {ScenePhysicsSet}
     */
    static Attach(world: PhysicsWorld3D, document: SceneDocument | any, { target }: {
        target: (node: any) => any;
    }): ScenePhysicsSet;
    /**
     * The transform (and terrain) behind a node's runtime object.
     * @param {any} object - `{ root, terrain? }`, a `Transform3D`, or anything with a `transform`.
     * @returns {{ transform: Transform3D, terrain: Terrain3D|null, meshes: any[]|null }|null}
     */
    static Placement(object: any): {
        transform: Transform3D;
        terrain: Terrain3D | null;
        meshes: any[] | null;
    } | null;
}
/** The bodies `ScenePhysics3D.Attach` registered, in scene order and by node id and name. */
export class ScenePhysicsSet {
    /** @type {any[]} Body records (`PhysicsWorld3D.AddBody`). */
    bodies: any[];
    /** @type {Map<string, any>} */
    byId: Map<string, any>;
    /** @type {Map<string, any>} */
    byName: Map<string, any>;
    /** @param {{ id: string, name?: string }} node @param {any} body */
    Add(node: {
        id: string;
        name?: string;
    }, body: any): void;
    /** A node's body (by id, else by name), or null. @param {string} id */
    Find(id: string): any;
}
import type { PhysicsWorld3D } from "./PhysicsWorld3D.js";
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import type { Transform3D } from "../Render3D/Core/Transform3D.js";
import type { Terrain3D } from "../Terrain/Terrain3D.js";
