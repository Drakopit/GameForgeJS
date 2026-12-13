// @ts-check
import { TERRAIN_COMPONENT, Terrain3D } from "./Terrain/Terrain3D.js";
import { SCATTER_COMPONENT, Scatter3D } from "./Scatter/Scatter3D.js";
import { WATER_COMPONENT, Water3D } from "./Water/Water3D.js";

/**
 * The components of the canonical world nodes whose schema lives on the engine class
 * (`static schema`), by component name: `Terrain` (Terrain3D), `Scatter` (Scatter3D) and `Water`
 * (Water3D). The `SceneComponents` registry holds the behaviour components; these are what a
 * `SceneNodeTypes` type is created with. An editor builds their inspector forms from this map,
 * so a node added here needs no editor change.
 * @type {Readonly<Record<string, { label: string, fields: readonly any[] }>>}
 */
export const NODE_COMPONENT_SCHEMAS = Object.freeze({
    [TERRAIN_COMPONENT]: Terrain3D.schema,
    [SCATTER_COMPONENT]: Scatter3D.schema,
    [WATER_COMPONENT]: Water3D.schema,
});
