/**
 * The components of the canonical world nodes whose schema lives on the engine class
 * (`static schema`), by component name: `Terrain` (Terrain3D), `Scatter` (Scatter3D) and `Water`
 * (Water3D). The `SceneComponents` registry holds the behaviour components; these are what a
 * `SceneNodeTypes` type is created with. An editor builds their inspector forms from this map,
 * so a node added here needs no editor change.
 * @type {Readonly<Record<string, { label: string, fields: readonly any[] }>>}
 */
export const NODE_COMPONENT_SCHEMAS: Readonly<Record<string, {
    label: string;
    fields: readonly any[];
}>>;
