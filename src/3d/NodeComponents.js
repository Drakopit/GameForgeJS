// @ts-check
import { TERRAIN_COMPONENT, Terrain3D } from "./Terrain/Terrain3D.js";
import { SCATTER_COMPONENT, Scatter3D } from "./Scatter/Scatter3D.js";
import { WATER_COMPONENT, Water3D } from "./Water/Water3D.js";
import { COLLIDER_COMPONENT, Collider } from "./Physics/Collider.js";
import { RIGIDBODY_COMPONENT, RigidBody } from "./Physics/RigidBody.js";
import { TRIGGER_COMPONENT, Trigger } from "./Physics/Trigger.js";

/**
 * The 3D components whose schema lives on the engine class (`static schema`), by component name:
 * the canonical world nodes' `Terrain` (Terrain3D), `Scatter` (Scatter3D) and `Water` (Water3D),
 * which a `SceneNodeTypes` type is created with, and the physics components any node can carry,
 * `Collider` and `RigidBody`, and `Trigger` (a volume that sends `enter` / `stay` / `exit` to its
 * node's `on` lists; its schema also lists those `events`). The `SceneComponents` registry holds
 * the dimension-agnostic behaviour components. An editor builds their inspector forms from this map, so a component
 * added here needs no editor change.
 * @type {Readonly<Record<string, { label: string, fields: readonly any[] }>>}
 */
export const NODE_COMPONENT_SCHEMAS = Object.freeze({
    [TERRAIN_COMPONENT]: Terrain3D.schema,
    [SCATTER_COMPONENT]: Scatter3D.schema,
    [WATER_COMPONENT]: Water3D.schema,
    [COLLIDER_COMPONENT]: Collider.schema,
    [RIGIDBODY_COMPONENT]: RigidBody.schema,
    [TRIGGER_COMPONENT]: Trigger.schema,
});
