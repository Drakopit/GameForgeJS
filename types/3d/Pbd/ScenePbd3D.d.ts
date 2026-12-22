/**
 * Starts a scene's secondary physics (PHY-01): each node with a `Cloth`, `Rope` or `HairStrands`
 * component gets its `Cloth3D`, `Rope3D` or `HairStrands`, whose mesh is added to the scene.
 * They collide with the physics world's colliders (the node's own body excepted) and move in the
 * scene's wind. `Level3D.BuildFromScene` calls this after the physics, characters and vehicles
 * and adds the set as an entity: every fixed step (after the physics world) each awake body steps;
 * once per frame (`OnLateUpdate`) the bodies that stepped rewrite their meshes.
 *
 * Anchors: a cloth's pins and a hair's roots follow the node named by `attachTo` (default: the
 * node itself), or with `bone` that node's animated model's bone; a rope's start and end follow
 * the nodes `start` (default: the node) and `end` (empty: free); an end on a node with a dynamic
 * `RigidBody` pulls it.
 *
 * @example
 * const pbd = ScenePbd3D.Attach(world, scene, { target, physics, scene: level.scene });
 * pbd.Find("flag").cloth.mesh;
 */
export class ScenePbd3D {
    /** The components this attaches. */
    static COMPONENTS: readonly string[];
    /**
     * @param {PhysicsWorld3D|null} world - Gravity and colliders (null: none).
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} options
     * @param {(node: Object) => any} options.target - A node's runtime object (as for ScenePhysics3D).
     * @param {any} [options.scene] - The `Scene3D` the meshes are added to (and whose wind blows).
     * @param {ScenePhysicsSet|null} [options.physics] - The scene's bodies (ropes pull them; own bodies do not collide).
     * @param {(node: Object) => any} [options.animator] - A node's skeletal animator (default: its runtime object's).
     * @returns {ScenePbdSet}
     */
    static Attach(world: PhysicsWorld3D | null, document: SceneDocument | any, { target, scene, physics, animator }: {
        target: (node: any) => any;
        scene?: any;
        physics?: ScenePhysicsSet | null;
        animator?: (node: any) => any;
    }): ScenePbdSet;
}
/** What `ScenePbd3D.Attach` started, in scene order and by node id or name. */
export class ScenePbdSet {
    /** @type {Cloth3D[]} */ cloths: Cloth3D[];
    /** @type {Rope3D[]} */ ropes: Rope3D[];
    /** @type {HairStrands[]} */ hair: HairStrands[];
    /** @type {Map<string, { cloth?: Cloth3D, rope?: Rope3D, hair?: HairStrands }>} */
    byId: Map<string, {
        cloth?: Cloth3D;
        rope?: Rope3D;
        hair?: HairStrands;
    }>;
    /** @type {Map<string, string>} name -> id */
    names: Map<string, string>;
    /** Whether anything was started. */
    get active(): boolean;
    /** Every body, in scene order by kind. */
    get bodies(): (Cloth3D | Rope3D | HairStrands)[];
    /** @param {"cloths"|"ropes"|"hair"} list @param {Record<string, any>} node @param {any} item */
    Add(list: "cloths" | "ropes" | "hair", node: Record<string, any>, item: any): void;
    /** A node's cloth, rope and hair (by id, else by name). @param {string} id */
    Find(id: string): {
        cloth?: Cloth3D;
        rope?: Rope3D;
        hair?: HairStrands;
    };
    /**
     * Steps every awake body (fixed step). The meshes are written once per frame (`Sync`), not per
     * step. @param {number} dt
     */
    Step(dt: number): void;
    /** Rewrites the meshes of the bodies that stepped since the last call. */
    Sync(): void;
    /** Level entity hook: steps at the fixed rate. @param {number} dt */
    OnFixedUpdate(dt: number): void;
    /** Level entity hook: once per frame after the fixed steps, the meshes of the bodies that moved. */
    OnLateUpdate(): void;
}
import type { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import type { ScenePhysicsSet } from "../Physics/ScenePhysics3D.js";
import { Cloth3D } from "./Cloth3D.js";
import { Rope3D } from "./Rope3D.js";
import { HairStrands } from "./HairStrands.js";
