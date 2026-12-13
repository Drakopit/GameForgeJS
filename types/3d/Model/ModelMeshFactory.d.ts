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
     * @returns {Model3D} Renderable model wrapper.
     */
    static FromAsset(modelName: string, { material, materialFactory, name, textureColorSpaces }?: {
        material?: Material | null;
        materialFactory?: Function | null;
        name?: string;
        /** Opt in: base colour / emissive maps as sRGB, normal / metallic-roughness / occlusion as linear. */
        textureColorSpaces?: boolean;
    }): Model3D;
    static CreateMaterial(part: any, index: any, modelName: any, options?: { textureColorSpaces?: boolean }): StandardMaterial;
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
import { Texture } from "../Render3D/index.js";
import type { TextureColorSpace } from "../Render3D/Texture/Texture.js";
