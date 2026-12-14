// @ts-check
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import { ActionManager } from "../../core/Input/ActionManager.js";
import { Collider, COLLIDER_COMPONENT } from "../Physics/Collider.js";
import { ScenePhysics3D } from "../Physics/ScenePhysics3D.js";
import { VehicleBody, VEHICLE_BODY_COMPONENT } from "./VehicleBody.js";
import { VehicleWheel, VEHICLE_WHEEL_COMPONENT } from "./VehicleWheel.js";
import { VehicleController, VEHICLE_CONTROLLER_COMPONENT } from "./VehicleController.js";
/** @import { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js" */
/** @import { ScenePhysicsSet } from "../Physics/ScenePhysics3D.js" */
/** @import { ActionSource } from "../Character/CharacterController.js" */

/** The chassis collider a `VehicleBody` node without a `Collider` gets: a 1.8 x 0.6 x 4.2 m box. */
export const DEFAULT_VEHICLE_COLLIDER = Object.freeze({ shape: "box", size: Object.freeze([1.8, 0.6, 4.2]), offset: Object.freeze([0, 0, 0]) });

/**
 * Starts a scene's vehicles: each node with a `VehicleBody` drives in the physics world on the
 * `VehicleWheel` components of its child nodes (in scene order), its `Collider` (registered by
 * `ScenePhysics3D`; without one, `DEFAULT_VEHICLE_COLLIDER`) as the chassis, and a
 * `VehicleController` on the same node drives it from input. `Level3D.BuildFromScene` calls this
 * after `ScenePhysics3D.Attach` and steps the set every fixed step: controllers read input, then
 * the wheel nodes are placed (the physics runs the vehicles at its own 120 Hz ticks).
 *
 * @example
 * const vehicles = SceneVehicles3D.Attach(world, scene, { target, physics });
 * vehicles.Find("car").vehicle.speedKmh;
 */
export class SceneVehicles3D {
    /** The components this attaches. */
    static COMPONENTS = Object.freeze([VEHICLE_BODY_COMPONENT, VEHICLE_WHEEL_COMPONENT, VEHICLE_CONTROLLER_COMPONENT]);

    /**
     * @param {PhysicsWorld3D} world
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} options
     * @param {(node: Object) => any} options.target - A node's runtime object (as for ScenePhysics3D).
     * @param {ScenePhysicsSet|null} [options.physics] - The scene's bodies (a VehicleBody uses its node's).
     * @param {ActionSource} [options.input] - Where controllers read actions (default: ActionManager).
     * @returns {SceneVehiclesSet}
     */
    static Attach(world, document, { target, physics = null, input = ActionManager }) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        const set = new SceneVehiclesSet();
        const label = node => node.name ?? node.id;
        for (const node of doc.Nodes()) {
            const components = doc.Components(node);
            if (!components[VEHICLE_BODY_COMPONENT]) {
                if (components[VEHICLE_CONTROLLER_COMPONENT]) console.warn(`SceneVehicles3D: node "${label(node)}" has a VehicleController but no VehicleBody to drive.`);
                if (components[VEHICLE_WHEEL_COMPONENT] && !(node.parent && doc.Components(doc.Node(node.parent))[VEHICLE_BODY_COMPONENT])) {
                    console.warn(`SceneVehicles3D: VehicleWheel "${label(node)}" is not a child of a VehicleBody node; it is ignored.`);
                }
                continue;
            }
            const where = ScenePhysics3D.Placement(target(node));
            if (!where) { console.warn(`SceneVehicles3D: node "${label(node)}" has no runtime transform; its vehicle is skipped.`); continue; }
            let record = physics?.Find(node.id) ?? null;
            if (!record) {
                const collider = Collider.Create(components[COLLIDER_COMPONENT] ?? DEFAULT_VEHICLE_COLLIDER, { meshes: where.meshes, root: where.transform });
                record = world.AddBody({ object: { transform: where.transform }, collider, tag: label(node) });
            }
            const wheels = [];
            for (const child of doc.Nodes({ parent: node.id })) {
                const values = doc.Components(child)[VEHICLE_WHEEL_COMPONENT];
                if (!values) continue;
                const wheel = new VehicleWheel(values, { transform: ScenePhysics3D.Placement(target(child))?.transform ?? null, name: label(child) });
                wheels.push(wheel);
                set.Add("wheels", child, wheel);
            }
            if (!wheels.length) console.warn(`SceneVehicles3D: VehicleBody "${label(node)}" has no VehicleWheel child nodes.`);
            const vehicle = new VehicleBody(components[VEHICLE_BODY_COMPONENT], { world, body: record, wheels, name: label(node) });
            set.Add("vehicles", node, vehicle);
            if (components[VEHICLE_CONTROLLER_COMPONENT]) set.Add("controllers", node, new VehicleController(components[VEHICLE_CONTROLLER_COMPONENT], { vehicle, input }));
        }
        return set;
    }
}

/** What `SceneVehicles3D.Attach` started, in scene order and by node id or name. */
export class SceneVehiclesSet {
    constructor() {
        /** @type {VehicleBody[]} */ this.vehicles = [];
        /** @type {VehicleController[]} */ this.controllers = [];
        /** @type {VehicleWheel[]} */ this.wheels = [];
        /** @type {Map<string, { vehicle?: VehicleBody, controller?: VehicleController, wheel?: VehicleWheel }>} */
        this.byId = new Map();
        /** @type {Map<string, string>} name -> id */
        this.names = new Map();
    }

    /** @param {"vehicles"|"controllers"|"wheels"} list @param {{ id: string, name?: string }} node @param {any} item */
    Add(list, node, item) {
        this[list].push(item);
        const slot = { vehicles: "vehicle", controllers: "controller", wheels: "wheel" }[list];
        this.byId.set(node.id, { ...(this.byId.get(node.id) ?? {}), [slot]: item });
        if (node.name && !this.names.has(node.name)) this.names.set(node.name, node.id);
    }

    /** A node's vehicle and controller, or a wheel node's wheel (by id, else by name). @param {string} id */
    Find(id) {
        return this.byId.get(id) ?? this.byId.get(this.names.get(id) ?? "") ?? {};
    }

    /** One fixed step: controllers read input, wheel nodes follow their wheels. @param {number} dt */
    Step(dt) {
        for (const controller of this.controllers) controller.Step(dt);
        for (const vehicle of this.vehicles) vehicle.SyncWheels();
    }

    /** Level entity hook: steps the set at the fixed rate. @param {number} dt */
    OnFixedUpdate(dt) {
        this.Step(dt);
    }
}
