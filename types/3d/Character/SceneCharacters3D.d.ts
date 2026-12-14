/** The collider a `CharacterBody` node without a `Collider` gets: a 1.8 m capsule. */
export const DEFAULT_CHARACTER_COLLIDER: Readonly<{
    shape: "capsule";
    radius: 0.4;
    height: 1.8;
    offset: readonly number[];
}>;
/**
 * Starts a scene's characters: each node with a `CharacterBody` walks in the physics world (its
 * `Collider`, registered by `ScenePhysics3D`, is its volume; without one it gets
 * `DEFAULT_CHARACTER_COLLIDER`, feet at the node's position), a `CharacterController` on the same
 * node drives it from input, and each `FollowCamera` drives the level's camera around its
 * `target` node (a `chase` camera reads the target's body for its velocity; `Level3D` makes a
 * followed vehicle its source). `Level3D.BuildFromScene` calls this after `ScenePhysics3D.Attach` and steps the
 * set every fixed step (after the physics world): controllers, then bodies, then cameras.
 *
 * @example
 * const characters = SceneCharacters3D.Attach(world, scene, { target, physics, camera: () => level.camera });
 * characters.Step(1 / 60);
 */
export class SceneCharacters3D {
    /** The components this attaches. */
    static COMPONENTS: readonly string[];
    /**
     * @param {PhysicsWorld3D} world
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} options
     * @param {(node: Object) => any} options.target - A node's runtime object (as for ScenePhysics3D).
     * @param {ScenePhysicsSet|null} [options.physics] - The scene's bodies (a CharacterBody uses its node's).
     * @param {any} [options.camera] - The camera FollowCameras drive (or a getter of it).
     * @param {ActionSource} [options.input] - Where controllers and cameras read actions (default: ActionManager).
     * @returns {SceneCharactersSet}
     */
    static Attach(world: PhysicsWorld3D, document: SceneDocument | any, { target, physics, camera, input }: {
        target: (node: any) => any;
        physics?: ScenePhysicsSet | null;
        camera?: any;
        input?: ActionSource;
    }): SceneCharactersSet;
}
/** What `SceneCharacters3D.Attach` started, in scene order and by node id or name. */
export class SceneCharactersSet {
    /** @type {CharacterBody[]} */ characters: CharacterBody[];
    /** @type {CharacterController[]} */ controllers: CharacterController[];
    /** @type {FollowCamera[]} */ cameras: FollowCamera[];
    /** @type {Map<string, { character?: CharacterBody, controller?: CharacterController, camera?: FollowCamera }>} */
    byId: Map<string, {
        character?: CharacterBody;
        controller?: CharacterController;
        camera?: FollowCamera;
    }>;
    /** @type {Map<string, string>} name -> id */
    names: Map<string, string>;
    /** @param {"characters"|"controllers"|"cameras"} list @param {{ id: string, name?: string }} node @param {any} item */
    Add(list: "characters" | "controllers" | "cameras", node: {
        id: string;
        name?: string;
    }, item: any): void;
    /** A node's character, controller and camera (by id, else by name). @param {string} id */
    Find(id: string): {
        character?: CharacterBody;
        controller?: CharacterController;
        camera?: FollowCamera;
    };
    /** One fixed step: controllers read input, bodies move, cameras follow. @param {number} dt */
    Step(dt: number): void;
    /** Level entity hook: steps the set at the fixed rate. @param {number} dt */
    OnFixedUpdate(dt: number): void;
}
import type { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import type { ScenePhysicsSet } from "../Physics/ScenePhysics3D.js";
import type { ActionSource } from "./CharacterController.js";
import { CharacterBody } from "./CharacterBody.js";
import { CharacterController } from "./CharacterController.js";
import { FollowCamera } from "./FollowCamera.js";
