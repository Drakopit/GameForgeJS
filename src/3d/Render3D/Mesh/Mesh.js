import { Transform3D } from "../Core/Transform3D.js";
import { StandardMaterial } from "../Material/StandardMaterial.js";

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
 */
export class Mesh {
    constructor({
        name = "Mesh",
        geometry = null,
        material = new StandardMaterial(),
        transform = new Transform3D(),
        castShadow = true,
        receiveShadow = true,
        visible = true,
        frustumCulled = true,
        decalLayers = null,
    } = {}) {
        this.name = name;
        this.geometry = geometry;
        this.material = material;
        this.transform = transform;
        this.castShadow = castShadow;
        this.receiveShadow = receiveShadow;
        this.visible = visible;
        this.frustumCulled = frustumCulled;
        /** @type {number|null} AAA-06: decal layers received (bits), null = auto (see DecalLayersOf). */
        this.decalLayers = decalLayers;
    }

    /**
     * Creates a mesh from existing geometry and material values.
     * @param {Geometry3D} geometry - Geometry to render.
     * @param {Material} [material] - Surface material.
     * @param {Object} [options={}] - Additional mesh options.
     * @returns {Mesh} Created mesh.
     */
    static FromGeometry(geometry, material = new StandardMaterial(), options = {}) {
        return new Mesh({ ...options, geometry, material });
    }
}
