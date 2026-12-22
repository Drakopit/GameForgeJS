/**
 * Renderable geometry instance with a material, transform and shadow flags.
 *
 * @param {Object} [options] - Mesh definition.
 * @param {string} [options.name="Mesh"] - Debug/display name.
 * @param {Geometry3D|null} [options.geometry=null] - Geometry buffers.
 * @param {Material} [options.material] - Surface material.
 * @param {Transform3D} [options.transform] - World transform.
 * @param {boolean} [options.frustumCulled=true] - Reject meshes outside camera planes; disable for custom displaced geometry.
 * @param {number|null} [options.decalLayers=null] - AAA-06: the decal layers (bits, 0..255) this mesh receives decals
 *     of (a Decal3D's `layerMask`); null = "auto": 1 for opaque lit meshes, 0 (none) for skinned ones.
 * @param {import("./MeshLod.js").MeshLod|null} [options.meshLod=null] - Levels of detail (opt-in): the
 *     renderer draws the geometry of the level the main camera's view picks, or nothing below the
 *     last size of a chain that ends without geometry (see `MeshLod`). Null: `geometry`, as always.
 */
export class Mesh {
    /**
     * Creates a mesh from existing geometry and material values.
     * @param {Geometry3D} geometry - Geometry to render.
     * @param {Material} [material] - Surface material.
     * @param {Object} [options={}] - Additional mesh options.
     * @returns {Mesh} Created mesh.
     */
    static FromGeometry(geometry: Geometry3D, material?: Material, options?: any): Mesh;
    constructor({ name, geometry, material, transform, castShadow, receiveShadow, visible, frustumCulled, decalLayers, meshLod, }?: {
        name?: string;
        geometry?: any;
        material?: StandardMaterial;
        transform?: Transform3D;
        castShadow?: boolean;
        receiveShadow?: boolean;
        visible?: boolean;
        frustumCulled?: boolean;
        decalLayers?: any;
        meshLod?: any;
    });
    name: string;
    geometry: any;
    material: StandardMaterial;
    transform: Transform3D;
    castShadow: boolean;
    receiveShadow: boolean;
    visible: boolean;
    frustumCulled: boolean;
    /** @type {number|null} AAA-06: decal layers received (bits), null = auto (see DecalLayersOf). */
    decalLayers: number | null;
    /** @type {import("./MeshLod.js").MeshLod|null} Levels of detail (null: none). */
    meshLod: import("./MeshLod.js").MeshLod | null;
    /** MF-03: when the main view last tested / accepted this mesh (ms; see `RenderQueue3D.Build`), and its view depth then. */
    testedAt: number;
    visibleAt: number;
    viewDepth: number;
}
import { StandardMaterial } from "../Material/StandardMaterial.js";
import { Transform3D } from "../Core/Transform3D.js";
