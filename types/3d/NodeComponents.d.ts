/**
 * The 3D components whose schema lives on the engine class (`static schema`), by component name:
 * the canonical world nodes' `Terrain` (Terrain3D), `Scatter` (Scatter3D), `Water` (Water3D) and
 * `Path` (Path3D), which a `SceneNodeTypes` type is created with, `RoadMesh` (a road along a Path3D),
 * `Grass` (Grass3D: mass grass on a Terrain3D node, AAA-04), the physics components any node can carry,
 * `Collider` and `RigidBody`, `Trigger` (a volume that sends `enter` / `stay` / `exit` to its
 * node's `on` lists; its schema also lists those `events`), and the character ones,
 * `CharacterBody`, `CharacterController` and `FollowCamera`, `CameraLens` (AAA-08: a Camera3D node's depth of field and
 * motion blur overrides, keyable by sequences), `FreeFlyCamera` (MF-20: free flight for the level's camera), and the vehicle ones, `VehicleBody`,
 * `VehicleWheel` (on the vehicle's child nodes) and `VehicleController`, and the race ones,
 * `LapTimer` (laps over ordered checkpoints; its schema lists its `events`) and `PropertyBinding`
 * (a published output copied onto a HUD, audio, effect or light property each frame), and
 * `ReflectionProbe` (G12: a box-projected reflection cubemap captured at the node's position; an
 * editor's "Bake" calls `WebGL3DRenderer.BakeReflectionProbes`), and `Decal` (AAA-06: a box decal
 * projected along the node's −Y onto the meshes whose decal layers it shares), and the AAA-10
 * water ones, `River` (water swept along the node's Path: depth per point, flow following the
 * spline; on a Path3D or River3D node) and `Waterfall` (a falling sheet with its pool and mist), and
 * the ANI-01 skeleton ones, `Skeleton3D` (ANI-02: bones authored on the node), `BoneSocket` (a child node of a model that follows one of its bones)
 * and `BoneIK` (two-bone and look-at IK on a model's bones, scene nodes as targets), and PHY-01's
 * secondary physics, `Cloth` (Cloth3D), `Rope` (Rope3D) and `HairStrands` (XPBD). A schema
 * with `outputs` declares the values its component publishes; they are registered in
 * `SceneOutputs`, where an editor's binding source picker lists them. The `SceneComponents` registry holds
 * the dimension-agnostic behaviour components. An editor builds their inspector forms from this map, so a component
 * added here needs no editor change.
 * @type {Readonly<Record<string, { label: string, fields: readonly any[], outputs?: readonly any[], events?: readonly string[] }>>}
 */
export const NODE_COMPONENT_SCHEMAS: Readonly<Record<string, {
    label: string;
    fields: readonly any[];
    outputs?: readonly any[];
    events?: readonly string[];
}>>;
