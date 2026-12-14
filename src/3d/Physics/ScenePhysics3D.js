// @ts-check
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import { Collider, COLLIDER_COMPONENT } from "./Collider.js";
import { RigidBody, RIGIDBODY_COMPONENT } from "./RigidBody.js";
/** @import { PhysicsWorld3D } from "./PhysicsWorld3D.js" */
/** @import { Transform3D } from "../Render3D/Core/Transform3D.js" */
/** @import { Terrain3D } from "../Terrain/Terrain3D.js" */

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
    static COMPONENTS = Object.freeze([COLLIDER_COMPONENT, RIGIDBODY_COMPONENT]);

    /**
     * @param {PhysicsWorld3D} world - Receives the bodies.
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} options
     * @param {(node: Object) => any} options.target - A node's runtime object: SceneManifest3D's
     *   `{ root, terrain? }` for built nodes, or a `Transform3D` (see Level3D.BuildFromScene).
     * @returns {ScenePhysicsSet}
     */
    static Attach(world, document, { target }) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        const set = new ScenePhysicsSet();
        for (const node of doc.Nodes()) {
            const components = doc.Components(node);
            if (!components[COLLIDER_COMPONENT] && !components[RIGIDBODY_COMPONENT]) continue;
            const where = ScenePhysics3D.Placement(target(node));
            if (!where) {
                console.warn(`ScenePhysics3D: node "${node.name ?? node.id}" has no runtime transform; its body is skipped.`);
                continue;
            }
            let collider = null;
            try {
                collider = components[COLLIDER_COMPONENT] ? Collider.Create(components[COLLIDER_COMPONENT], { terrain: where.terrain, meshes: where.meshes, root: where.transform }) : null;
            } catch (error) {
                console.warn(`ScenePhysics3D: node "${node.name ?? node.id}": ${/** @type {Error} */ (error).message}`);
                continue;
            }
            // A CharacterBody moves its node itself (SceneCharacters3D): its collider is a kinematic volume.
            // A VehicleBody owns its node's rigid body (SceneVehicles3D gives the record one).
            const owner = components.CharacterBody ? "CharacterBody" : components.VehicleBody ? "VehicleBody" : null;
            if (owner && components[RIGIDBODY_COMPONENT]) console.warn(`ScenePhysics3D: node "${node.name ?? node.id}" has a ${owner}; its RigidBody is ignored.`);
            const rigidbody = components[RIGIDBODY_COMPONENT] && !owner ? new RigidBody(components[RIGIDBODY_COMPONENT]) : null;
            const body = world.AddBody({ object: where.terrain ?? { transform: where.transform }, rigidbody, collider, tag: node.name ?? node.id });
            set.Add(node, body);
        }
        return set;
    }

    /**
     * The transform (and terrain) behind a node's runtime object.
     * @param {any} object - `{ root, terrain? }`, a `Transform3D`, or anything with a `transform`.
     * @returns {{ transform: Transform3D, terrain: Terrain3D|null, meshes: any[]|null }|null}
     */
    static Placement(object) {
        if (!object) return null;
        const terrain = object.terrain ?? null;
        const transform = terrain?.transform ?? object.root ?? (Array.isArray(object.position) ? object : object.transform) ?? null;
        const meshes = Array.isArray(object.meshes) ? object.meshes : null;
        return transform && Array.isArray(transform.position) ? { transform, terrain, meshes } : null;
    }
}

/** The bodies `ScenePhysics3D.Attach` registered, in scene order and by node id and name. */
export class ScenePhysicsSet {
    constructor() {
        /** @type {any[]} Body records (`PhysicsWorld3D.AddBody`). */
        this.bodies = [];
        /** @type {Map<string, any>} */
        this.byId = new Map();
        /** @type {Map<string, any>} */
        this.byName = new Map();
    }

    /** @param {{ id: string, name?: string }} node @param {any} body */
    Add(node, body) {
        this.bodies.push(body);
        this.byId.set(node.id, body);
        if (node.name && !this.byName.has(node.name)) this.byName.set(node.name, body);
    }

    /** A node's body (by id, else by name), or null. @param {string} id */
    Find(id) {
        return this.byId.get(id) ?? this.byName.get(id) ?? null;
    }
}
