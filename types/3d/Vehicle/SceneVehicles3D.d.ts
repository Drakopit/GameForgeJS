/** The chassis collider a `VehicleBody` node without a `Collider` gets: a 1.8 x 0.6 x 4.2 m box. */
export const DEFAULT_VEHICLE_COLLIDER: Readonly<{
    shape: "box";
    size: readonly number[];
    offset: readonly number[];
}>;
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
    static COMPONENTS: readonly string[];
    /**
     * @param {PhysicsWorld3D} world
     * @param {SceneDocument|Object} document - The scene (document or JSON).
     * @param {Object} options
     * @param {(node: Object) => any} options.target - A node's runtime object (as for ScenePhysics3D).
     * @param {ScenePhysicsSet|null} [options.physics] - The scene's bodies (a VehicleBody uses its node's).
     * @param {ActionSource} [options.input] - Where controllers read actions (default: ActionManager).
     * @returns {SceneVehiclesSet}
     */
    static Attach(world: PhysicsWorld3D, document: SceneDocument | any, { target, physics, input }: {
        target: (node: any) => any;
        physics?: ScenePhysicsSet | null;
        input?: ActionSource;
    }): SceneVehiclesSet;
}
/** What `SceneVehicles3D.Attach` started, in scene order and by node id or name. */
export class SceneVehiclesSet {
    /** @type {VehicleBody[]} */ vehicles: VehicleBody[];
    /** @type {VehicleController[]} */ controllers: VehicleController[];
    /** @type {VehicleWheel[]} */ wheels: VehicleWheel[];
    /** @type {Map<string, { vehicle?: VehicleBody, controller?: VehicleController, wheel?: VehicleWheel }>} */
    byId: Map<string, {
        vehicle?: VehicleBody;
        controller?: VehicleController;
        wheel?: VehicleWheel;
    }>;
    /** @type {Map<string, string>} name -> id */
    names: Map<string, string>;
    /** @param {"vehicles"|"controllers"|"wheels"} list @param {{ id: string, name?: string }} node @param {any} item */
    Add(list: "vehicles" | "controllers" | "wheels", node: {
        id: string;
        name?: string;
    }, item: any): void;
    /** A node's vehicle and controller, or a wheel node's wheel (by id, else by name). @param {string} id */
    Find(id: string): {
        vehicle?: VehicleBody;
        controller?: VehicleController;
        wheel?: VehicleWheel;
    };
    /** One fixed step: controllers read input, wheel nodes follow their wheels. @param {number} dt */
    Step(dt: number): void;
    /** Level entity hook: steps the set at the fixed rate. @param {number} dt */
    OnFixedUpdate(dt: number): void;
}
import type { PhysicsWorld3D } from "../Physics/PhysicsWorld3D.js";
import { SceneDocument } from "../../core/Scene/SceneDocument.js";
import type { ScenePhysicsSet } from "../Physics/ScenePhysics3D.js";
import type { ActionSource } from "../Character/CharacterController.js";
import { VehicleBody } from "./VehicleBody.js";
import { VehicleController } from "./VehicleController.js";
import { VehicleWheel } from "./VehicleWheel.js";
