// @ts-check
import { TERRAIN_COMPONENT, Terrain3D } from "./Terrain/Terrain3D.js";
import { SCATTER_COMPONENT, Scatter3D } from "./Scatter/Scatter3D.js";
import { GRASS_COMPONENT, Grass3D } from "./Vegetation/Grass3D.js";
import { WATER_COMPONENT, Water3D } from "./Water/Water3D.js";
import { PATH_COMPONENT, Path3D } from "./Path/Path3D.js";
import { ROAD_COMPONENT, RoadMesh } from "./Road/RoadMesh.js";
import { COLLIDER_COMPONENT, Collider } from "./Physics/Collider.js";
import { RIGIDBODY_COMPONENT, RigidBody } from "./Physics/RigidBody.js";
import { TRIGGER_COMPONENT, Trigger } from "./Physics/Trigger.js";
import { CHARACTER_BODY_COMPONENT, CharacterBody } from "./Character/CharacterBody.js";
import { CHARACTER_CONTROLLER_COMPONENT, CharacterController } from "./Character/CharacterController.js";
import { FOLLOW_CAMERA_COMPONENT, FollowCamera } from "./Character/FollowCamera.js";
import { CAMERA_LENS_COMPONENT, CameraLens } from "./Camera/CameraLens.js";
import { FREE_FLY_CAMERA_COMPONENT, FreeFlyCamera } from "./Camera/FreeFlyCamera.js";
import { VEHICLE_BODY_COMPONENT, VehicleBody } from "./Vehicle/VehicleBody.js";
import { VEHICLE_WHEEL_COMPONENT, VehicleWheel } from "./Vehicle/VehicleWheel.js";
import { VEHICLE_CONTROLLER_COMPONENT, VehicleController } from "./Vehicle/VehicleController.js";
import { LAP_TIMER_COMPONENT, LapTimer } from "./Race/LapTimer.js";
import { PROPERTY_BINDING_COMPONENT, PropertyBinding } from "../core/Scene/PropertyBinding.js";
import { REFLECTION_PROBE_COMPONENT, ReflectionProbe } from "./Render3D/Light/ReflectionProbe.js";
import { DECAL_COMPONENT, Decal3D } from "./Render3D/Decal/Decal3D.js";
import { RIVER_COMPONENT, River3D } from "./Water/River3D.js";
import { WATERFALL_COMPONENT, Waterfall3D } from "./Water/Waterfall3D.js";
import { BONE_IK_COMPONENT, BONE_SOCKET_COMPONENT, SKELETON3D_COMPONENT, SceneBones3D } from "./Animation/SceneBones3D.js";
import { CLOTH_COMPONENT, Cloth3D } from "./Pbd/Cloth3D.js";
import { ROPE_COMPONENT, Rope3D } from "./Pbd/Rope3D.js";
import { HAIR_STRANDS_COMPONENT, HairStrands } from "./Pbd/HairStrands.js";
import { SceneOutputs } from "../core/Scene/SceneOutputs.js";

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
export const NODE_COMPONENT_SCHEMAS = Object.freeze({
    [TERRAIN_COMPONENT]: Terrain3D.schema,
    [SCATTER_COMPONENT]: Scatter3D.schema,
    [GRASS_COMPONENT]: Grass3D.schema,
    [WATER_COMPONENT]: Water3D.schema,
    [COLLIDER_COMPONENT]: Collider.schema,
    [RIGIDBODY_COMPONENT]: RigidBody.schema,
    [TRIGGER_COMPONENT]: Trigger.schema,
    [CHARACTER_BODY_COMPONENT]: CharacterBody.schema,
    [CHARACTER_CONTROLLER_COMPONENT]: CharacterController.schema,
    [FOLLOW_CAMERA_COMPONENT]: FollowCamera.schema,
    [CAMERA_LENS_COMPONENT]: CameraLens.schema,
    [FREE_FLY_CAMERA_COMPONENT]: FreeFlyCamera.schema,
    [PATH_COMPONENT]: Path3D.schema,
    [ROAD_COMPONENT]: RoadMesh.schema,
    [VEHICLE_BODY_COMPONENT]: VehicleBody.schema,
    [VEHICLE_WHEEL_COMPONENT]: VehicleWheel.schema,
    [VEHICLE_CONTROLLER_COMPONENT]: VehicleController.schema,
    [LAP_TIMER_COMPONENT]: LapTimer.schema,
    [PROPERTY_BINDING_COMPONENT]: PropertyBinding.schema,
    [REFLECTION_PROBE_COMPONENT]: ReflectionProbe.schema,
    [DECAL_COMPONENT]: Decal3D.schema,
    [RIVER_COMPONENT]: River3D.schema,
    [WATERFALL_COMPONENT]: Waterfall3D.schema,
    [BONE_SOCKET_COMPONENT]: SceneBones3D.SOCKET_SCHEMA,
    [BONE_IK_COMPONENT]: SceneBones3D.IK_SCHEMA,
    [SKELETON3D_COMPONENT]: SceneBones3D.SKELETON_SCHEMA,
    [CLOTH_COMPONENT]: Cloth3D.schema,
    [ROPE_COMPONENT]: Rope3D.schema,
    [HAIR_STRANDS_COMPONENT]: HairStrands.schema,
});

for (const [name, schema] of Object.entries(NODE_COMPONENT_SCHEMAS)) {
    const outputs = /** @type {{ outputs?: readonly any[] }} */ (schema).outputs;
    if (outputs) SceneOutputs.Register(name, outputs);
}
