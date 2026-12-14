// @ts-check
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import { ActionManager } from "../../core/Input/ActionManager.js";
import { Collider, COLLIDER_COMPONENT } from "../Physics/Collider.js";
import { ScenePhysics3D } from "../Physics/ScenePhysics3D.js";
import { CharacterBody, CHARACTER_BODY_COMPONENT } from "./CharacterBody.js";
import { CharacterController, CHARACTER_CONTROLLER_COMPONENT } from "./CharacterController.js";
import { FollowCamera, FOLLOW_CAMERA_COMPONENT } from "./FollowCamera.js";
/** @import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js" */
/** @import { ScenePhysicsSet } from "../Physics/ScenePhysics3D.js" */
/** @import { ActionSource } from "./CharacterController.js" */

/** The collider a `CharacterBody` node without a `Collider` gets: a 1.8 m capsule. */
export const DEFAULT_CHARACTER_COLLIDER = Object.freeze({ shape: "capsule", radius: 0.4, height: 1.8, offset: Object.freeze([0, 0.9, 0]) });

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
    static COMPONENTS = Object.freeze([CHARACTER_BODY_COMPONENT, CHARACTER_CONTROLLER_COMPONENT, FOLLOW_CAMERA_COMPONENT]);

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
    static Attach(world, document, { target, physics = null, camera = null, input = ActionManager }) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        const set = new SceneCharactersSet();
        const view = () => (typeof camera === "function" ? camera() : camera);
        const transforms = new Map();
        const label = node => node.name ?? node.id;
        for (const node of doc.Nodes()) {
            const components = doc.Components(node);
            if (!components[CHARACTER_BODY_COMPONENT]) continue;
            const where = ScenePhysics3D.Placement(target(node));
            if (!where) { console.warn(`SceneCharacters3D: node "${label(node)}" has no runtime transform; its character is skipped.`); continue; }
            let record = physics?.Find(node.id) ?? null;
            if (!record) {
                const collider = Collider.Create(components[COLLIDER_COMPONENT] ?? DEFAULT_CHARACTER_COLLIDER);
                record = world.AddBody({ object: { transform: where.transform }, collider, tag: label(node) });
            }
            let body;
            try {
                body = new CharacterBody(components[CHARACTER_BODY_COMPONENT], { transform: where.transform, collider: record.collider, world, body: record });
            } catch (error) {
                console.warn(`SceneCharacters3D: node "${label(node)}": ${/** @type {Error} */ (error).message}`);
                continue;
            }
            set.Add("characters", node, body);
            transforms.set(node.id, where.transform);
            if (components[CHARACTER_CONTROLLER_COMPONENT]) {
                set.Add("controllers", node, new CharacterController(components[CHARACTER_CONTROLLER_COMPONENT], { body, input, view }));
            }
        }
        for (const node of doc.Nodes()) {
            const components = doc.Components(node);
            if (components[CHARACTER_CONTROLLER_COMPONENT] && !components[CHARACTER_BODY_COMPONENT]) console.warn(`SceneCharacters3D: node "${label(node)}" has a CharacterController but no CharacterBody to move.`);
            if (!components[FOLLOW_CAMERA_COMPONENT]) continue;
            const settings = FollowCamera.Resolve(components[FOLLOW_CAMERA_COMPONENT]);
            const followed = doc.Nodes().find(candidate => candidate.id === settings.target) ?? doc.Nodes().find(candidate => candidate.name === settings.target);
            const where = followed ? transforms.get(followed.id) ?? ScenePhysics3D.Placement(target(followed))?.transform : null;
            if (!where) { console.warn(`SceneCharacters3D: FollowCamera on "${label(node)}": target "${settings.target}" is not a node with a transform.`); continue; }
            const own = followed ? physics?.Find(followed.id) ?? set.characters.find(body => body.transform === where)?.body ?? null : null;
            set.Add("cameras", node, new FollowCamera(components[FOLLOW_CAMERA_COMPONENT], { camera: view, target: where, world, ignore: body => body === own, input, source: own }));
        }
        return set;
    }
}

/** What `SceneCharacters3D.Attach` started, in scene order and by node id or name. */
export class SceneCharactersSet {
    constructor() {
        /** @type {CharacterBody[]} */ this.characters = [];
        /** @type {CharacterController[]} */ this.controllers = [];
        /** @type {FollowCamera[]} */ this.cameras = [];
        /** @type {Map<string, { character?: CharacterBody, controller?: CharacterController, camera?: FollowCamera }>} */
        this.byId = new Map();
        /** @type {Map<string, string>} name -> id */
        this.names = new Map();
    }

    /** @param {"characters"|"controllers"|"cameras"} list @param {{ id: string, name?: string }} node @param {any} item */
    Add(list, node, item) {
        this[list].push(item);
        const slot = { characters: "character", controllers: "controller", cameras: "camera" }[list];
        this.byId.set(node.id, { ...(this.byId.get(node.id) ?? {}), [slot]: item });
        if (node.name && !this.names.has(node.name)) this.names.set(node.name, node.id);
    }

    /** A node's character, controller and camera (by id, else by name). @param {string} id */
    Find(id) {
        return this.byId.get(id) ?? this.byId.get(this.names.get(id) ?? "") ?? {};
    }

    /** One fixed step: controllers read input, bodies move, cameras follow. @param {number} dt */
    Step(dt) {
        for (const controller of this.controllers) controller.Step(dt);
        for (const character of this.characters) character.Step(dt);
        for (const camera of this.cameras) camera.Step(dt);
    }

    /** Level entity hook: steps the set at the fixed rate. @param {number} dt */
    OnFixedUpdate(dt) {
        this.Step(dt);
    }
}
