import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import { ScenePhysics3D } from "../Physics/ScenePhysics3D.js";
import { Cloth3D, CLOTH_COMPONENT } from "./Cloth3D.js";
import { Rope3D, ROPE_COMPONENT } from "./Rope3D.js";
import { HairStrands, HAIR_STRANDS_COMPONENT } from "./HairStrands.js";
import { BoneAnchor, TransformAnchor } from "./PbdAnchors3D.js";
/** @import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js" */
/** @import { ScenePhysicsSet } from "../Physics/ScenePhysics3D.js" */

/** A node's skeletal animator (as `Targets` finds it): `model.animator`, `animator` or `skeletal`. */
function animatorOf(object) {
    return object?.model?.animator ?? object?.animator ?? object?.skeletal ?? null;
}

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
    static COMPONENTS = Object.freeze([CLOTH_COMPONENT, ROPE_COMPONENT, HAIR_STRANDS_COMPONENT]);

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
    static Attach(world, document, { target, scene = null, physics = null, animator = null }) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        const set = new ScenePbdSet();
        const label = node => node.name ?? node.id;
        const byName = id => doc.Nodes().find(candidate => candidate.id === id) ?? doc.Nodes().find(candidate => candidate.name === id) ?? null;
        const animatorFor = node => (animator ? animator(node) : null) ?? animatorOf(target(node));
        /** The anchor of a node (or its model's bone). */
        const anchorOf = (node, bone) => {
            const where = ScenePhysics3D.Placement(target(node));
            if (!where) return null;
            if (bone) {
                const skeletal = animatorFor(node);
                if (!skeletal) { console.warn(`ScenePbd3D: node "${label(node)}" has no animated model for bone "${bone}"; its transform is used.`); return new TransformAnchor(where.transform); }
                return new BoneAnchor(skeletal, bone);
            }
            return new TransformAnchor(where.transform);
        };
        for (const node of doc.Nodes()) {
            const components = doc.Components(node);
            if (!ScenePbd3D.COMPONENTS.some(name => components[name])) continue;
            const where = ScenePhysics3D.Placement(target(node));
            if (!where) { console.warn(`ScenePbd3D: node "${label(node)}" has no runtime transform; its secondary physics is skipped.`); continue; }
            const own = physics?.Find(node.id) ?? null;
            const skip = body => body !== own;
            try {
                if (components[CLOTH_COMPONENT]) {
                    const values = components[CLOTH_COMPONENT], settings = Cloth3D.Resolve(values);
                    const holder = settings.attachTo ? byName(settings.attachTo) : node;
                    if (!holder) console.warn(`ScenePbd3D: Cloth on "${label(node)}": attachTo "${settings.attachTo}" is not a node.`);
                    const source = settings.source === "mesh" ? (where.meshes?.find(mesh => mesh.geometry) ?? null) : null;
                    const cloth = new Cloth3D(values, {
                        transform: where.transform, source, animator: animatorFor(node), world, scene,
                        anchor: holder ? anchorOf(holder, settings.bone) : null,
                    });
                    cloth.colliders.filter = skip;
                    ScenePbd3D.#Show(scene, cloth);
                    set.Add("cloths", node, cloth);
                }
                if (components[ROPE_COMPONENT]) {
                    const values = components[ROPE_COMPONENT], settings = Rope3D.Resolve(values);
                    const end = id => {
                        const other = byName(id);
                        if (!other) return null;
                        const body = physics?.Find(other.id) ?? null;
                        return body?.rigidbody ? { body } : { anchor: anchorOf(other, "") };
                    };
                    const start = settings.start ? end(settings.start) : { anchor: new TransformAnchor(where.transform) };
                    if (settings.start && !start) console.warn(`ScenePbd3D: Rope on "${label(node)}": start "${settings.start}" is not a node.`);
                    const finish = settings.end ? end(settings.end) : null;
                    if (settings.end && !finish) console.warn(`ScenePbd3D: Rope on "${label(node)}": end "${settings.end}" is not a node.`);
                    const rope = new Rope3D(values, {
                        start: { ...(start ?? { anchor: new TransformAnchor(where.transform) }), offset: settings.startOffset },
                        end: finish ? { ...finish, offset: settings.endOffset } : null, world, scene,
                    });
                    const filter = rope.colliders.filter;
                    rope.colliders.filter = body => skip(body) && (!filter || filter(body));
                    ScenePbd3D.#Show(scene, rope);
                    set.Add("ropes", node, rope);
                }
                if (components[HAIR_STRANDS_COMPONENT]) {
                    const values = components[HAIR_STRANDS_COMPONENT], settings = HairStrands.Resolve(values);
                    const holder = settings.attachTo ? byName(settings.attachTo) : node;
                    if (!holder) console.warn(`ScenePbd3D: HairStrands on "${label(node)}": attachTo "${settings.attachTo}" is not a node.`);
                    const hair = new HairStrands(values, { anchor: anchorOf(holder ?? node, settings.bone), world, scene });
                    hair.colliders.filter = skip;
                    ScenePbd3D.#Show(scene, hair);
                    set.Add("hair", node, hair);
                }
            } catch (error) {
                console.warn(`ScenePbd3D: node "${label(node)}": ${/** @type {Error} */ (error).message}`);
            }
        }
        return set;
    }

    /** Adds a body's mesh (and its debug draw) to the scene. */
    static #Show(scene, body) {
        if (!scene) return;
        scene.Add(body.mesh);
        for (const mesh of body.debugMesh?.meshes ?? []) scene.Add(mesh);
    }
}

/** What `ScenePbd3D.Attach` started, in scene order and by node id or name. */
export class ScenePbdSet {
    constructor() {
        /** @type {Cloth3D[]} */ this.cloths = [];
        /** @type {Rope3D[]} */ this.ropes = [];
        /** @type {HairStrands[]} */ this.hair = [];
        /** @type {Map<string, { cloth?: Cloth3D, rope?: Rope3D, hair?: HairStrands }>} */
        this.byId = new Map();
        /** @type {Map<string, string>} name -> id */
        this.names = new Map();
    }

    /** Whether anything was started. */
    get active() {
        return this.cloths.length + this.ropes.length + this.hair.length > 0;
    }

    /** Every body, in scene order by kind. */
    get bodies() {
        return [...this.cloths, ...this.ropes, ...this.hair];
    }

    /** @param {"cloths"|"ropes"|"hair"} list @param {Record<string, any>} node @param {any} item */
    Add(list, node, item) {
        this[list].push(item);
        const slot = { cloths: "cloth", ropes: "rope", hair: "hair" }[list];
        this.byId.set(node.id, { ...(this.byId.get(node.id) ?? {}), [slot]: item });
        if (node.name && !this.names.has(node.name)) this.names.set(node.name, node.id);
    }

    /** A node's cloth, rope and hair (by id, else by name). @param {string} id */
    Find(id) {
        return this.byId.get(id) ?? this.byId.get(this.names.get(id) ?? "") ?? {};
    }

    /**
     * Steps every awake body (fixed step). The meshes are written once per frame (`Sync`), not per
     * step. @param {number} dt
     */
    Step(dt) {
        for (const list of [this.cloths, this.ropes, this.hair]) for (const body of list) body.Step(dt);
    }

    /** Rewrites the meshes of the bodies that stepped since the last call. */
    Sync() {
        for (const list of [this.cloths, this.ropes, this.hair]) for (const body of list) if (body.dirty) body.Sync();
    }

    /** Level entity hook: steps at the fixed rate. @param {number} dt */
    OnFixedUpdate(dt) {
        this.Step(dt);
    }

    /** Level entity hook: once per frame after the fixed steps, the meshes of the bodies that moved. */
    OnLateUpdate() {
        this.Sync();
    }
}
