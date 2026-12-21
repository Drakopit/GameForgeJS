/**
 * Converts model asset parts already loaded by `AssetManager` into Render3D meshes.
 * Instances of a model share each part's geometry; CPU skinning deforms its own copy.
 */
export class ModelMeshFactory {
    /**
     * Builds a `Model3D` from a queued model asset.
     * @param {string} modelName - AssetManager model key.
     * @param {Object} [options] - Mesh naming and material options.
     * @param {Material|null} [options.material=null] - Shared material override.
     * @param {Function|null} [options.materialFactory=null] - Per-part material factory.
     * @param {string} [options.name=modelName] - Base name of the part meshes.
     * @param {boolean} [options.textureColorSpaces=false] - Opt in to per-map texture colour
     *   spaces: base colour and emissive upload as sRGB (`SRGB8_ALPHA8`, sampled as linear),
     *   normal / metallic-roughness / occlusion as linear `RGBA8`. Off: today's uploads.
     * @param {"legacy"|"pbr"} [options.materials="legacy"] - `"pbr"` (M3) maps glTF
     *   `pbrMetallicRoughness` to `brdf: "ggx"` materials with glTF semantics (see `CreateMaterial`)
     *   and implies `textureColorSpaces`. The default import is unchanged.
     * @param {string|null} [options.part=null] - DEM-02: one piece of a multi-piece glTF (a
     *   modular kit, a set of rocks): only the meshes of the glTF node with this name, placed at
     *   the model's origin (the node's translation in the file is dropped; its rotation and scale
     *   are kept). Unknown names throw, listing the model's node names (see `PartNames`).
     * @param {import("../Render3D/Mesh/MeshLod.js").LodLevel[]|null} [options.lods=null] - Levels of
     *   detail (opt-in): coarser levels `{ ratio, screenSize, maxError }` by descending `screenSize`,
     *   each part's geometry decimated to `ratio` of its triangles (`SimplifyMesh`, once per model
     *   part and level, shared by every instance); a last entry with only `screenSize` stops drawing.
     *   Each part mesh gets a `MeshLod`. Skinned and morphing parts keep their full geometry.
     *   Without it the meshes are built as before. Levels baked into the model's `.lods.bin`
     *   (resources.json `lods`, see `MeshLodBake`) are used as they are.
     * @param {number} [options.lodHysteresis=0.1] - How far past a `screenSize` a part must go to
     *   change level (a fraction of it).
     * @param {boolean} [options.lodAsync=true] - Levels that are not baked nor made yet are
     *   decimated in a worker (`MeshLod.GeometriesAsync`): the parts draw their full geometry
     *   until they arrive (`meshLod.pending`, `MeshLod.Settled()`). Without workers (Node), or
     *   `false`: decimated now, before this returns.
     * @returns {Model3D} Renderable model wrapper.
     */
    static FromAsset(modelName: string, { material, materialFactory, name, textureColorSpaces, materials, part: only, lods, lodHysteresis, lodAsync }?: {
        material?: Material | null;
        materialFactory?: Function | null;
        name?: string;
        textureColorSpaces?: boolean;
        materials?: "legacy" | "pbr";
        part?: string | null;
        lods?: import("../Render3D/Mesh/MeshLod.js").LodLevel[] | null;
        lodHysteresis?: number;
        lodAsync?: boolean;
    }): Model3D;
    /**
     * DEM-02: the names of a loaded model's glTF nodes that carry meshes, in file order (each one
     * a `part` of `FromAsset`, a scene node's `modelPart`). Empty when the model is not loaded.
     * @param {string} modelName - AssetManager model key.
     * @returns {string[]}
     */
    static PartNames(modelName: string): string[];
    /**
     * The material of a model part: the part's glTF material (`materials: "pbr"`, see
     * CreatePbrMaterial) or the legacy import.
     * @param {any} part
     * @param {number} index
     * @param {string} modelName
     * @param {{textureColorSpaces?: boolean, materials?: "legacy"|"pbr"}} [options]
     * @returns {StandardMaterial}
     */
    static CreateMaterial(part: any, index: number, modelName: string, { textureColorSpaces, materials }?: {
        textureColorSpaces?: boolean;
        materials?: "legacy" | "pbr";
    }): StandardMaterial;
    /**
     * M3 (`materials: "pbr"`): a glTF metallic-roughness material as a `brdf: "ggx"`
     * StandardMaterial. Base colour and emissive maps are sRGB, the others linear.
     * - baseColorFactor x baseColorTexture; metallicFactor x MR.b; roughnessFactor x MR.g;
     * - normalTexture with its `scale`; occlusionTexture (R): packed with MR when both name one
     *   image, otherwise its own map, and MR.r is then not read as occlusion;
     * - emissiveFactor (x KHR_materials_emissive_strength) x emissiveTexture;
     * - alphaMode MASK cuts out below alphaCutoff, BLEND is transparent.
     * Not mapped: occlusion `strength`, `texCoord` 1, KHR_texture_transform.
     * @param {any} material - The glTF material.
     * @param {number} index
     * @param {string} modelName
     * @returns {StandardMaterial}
     */
    static CreatePbrMaterial(material: any, index: number, modelName: string): StandardMaterial;
    /**
     * @param {any} textureInfo
     * @param {TextureColorSpace} [colorSpace]
     * @returns {Texture}
     */
    static CreateTexture(textureInfo: any, colorSpace?: TextureColorSpace): Texture;
    static ApplyNodeTransform(mesh: any, node: any): void;
    static QuaternionToEuler(rotation: any): {
        x: number;
        y: number;
        z: number;
    };
}
import { Model3D } from "./Model3D.js";
import { StandardMaterial } from "../Render3D/index.js";
import type { TextureColorSpace } from "../Render3D/Texture/Texture.js";
import { Texture } from "../Render3D/index.js";
