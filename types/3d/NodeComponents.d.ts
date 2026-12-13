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
export const NODE_COMPONENT_SCHEMAS: Readonly<Record<string, {
    label: string;
    fields: readonly any[];
}>>;
