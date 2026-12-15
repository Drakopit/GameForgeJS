// @ts-check
// The material constants the scene pipeline and the material schema share. A leaf module (no
// imports), so MaterialSchema does not import SceneManifest3D, whose node builders (Water3D)
// read the schema: SceneManifest3D re-exports these.

/**
 * The colour space of each texture slot when a material has `brdf: "ggx"` and does not say
 * otherwise (SC1-04): base colour and emissive are sRGB, data maps linear (glTF 2.0). A legacy
 * material keeps today's unsized upload unless its `colorSpace` names a slot.
 */
export const MATERIAL_SLOT_COLOR_SPACES = Object.freeze({
    albedoMap: "srgb", emissiveMap: "srgb",
    normalMap: "linear", roughnessMap: "linear", aoMap: "linear", ormMap: "linear", heightMap: "linear",
    puddleMask: "linear", flowMap: "linear",
});
/** The values of a material's per-slot `colorSpace`. */
export const MATERIAL_COLOR_SPACES = Object.freeze(/** @type {const} */ (["srgb", "linear"]));
/** The values of a model node's `material.import` (passed to `ModelMeshFactory.FromAsset({ materials })`). */
export const MATERIAL_IMPORT_MODES = Object.freeze(/** @type {const} */ (["legacy", "pbr"]));
