import { AssetManager } from "../../core/Assets/AssetManager.js";
import { Geometry3D, Mesh, MeshLod, StandardMaterial, Texture } from "../Render3D/index.js";
import { Model3D } from "./Model3D.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { MeshLodBake } from "../Render3D/Mesh/MeshLodBake.js";
/** @import { TextureColorSpace } from "../Render3D/Texture/Texture.js" */

/**
 * COLOR_0 as floats 0..1: float accessors pass through, unnormalized integer ones (rare, not
 * valid glTF) are scaled by their type's maximum.
 */
function ToFloatColors(colors) {
    if (colors instanceof Float32Array) return colors;
    const max = colors instanceof Uint8Array ? 255 : colors instanceof Uint16Array ? 65535 : 1;
    return Float32Array.from(colors, value => value / max);
}

/** `materials` modes of the glTF import: today's mapping, or M3's `brdf: "ggx"` mapping. */
const MATERIAL_MODES = Object.freeze(["legacy", "pbr"]);

/** One Geometry3D per loaded model part, shared by every instance (one set of GPU buffers). */
const SharedGeometry = new WeakMap();
/** Geometries whose baked levels (`MeshLodBake`) were looked up. */
const BakeChecked = new WeakSet();

// ModelLoader reuses the glTF image record across parts and instances. Keep the
// sampler and decoding mode distinct, even when two maps use the same pixels.
// Texture itself owns separate uploads and pending loads per WebGL context.
const SharedTextures = new WeakMap();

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
    static FromAsset(modelName, { material = null, materialFactory = null, name = modelName, textureColorSpaces = false, materials = "legacy", part: only = null, lods = null, lodHysteresis = 0.1, lodAsync = true } = {}) {
        if (!MATERIAL_MODES.includes(materials)) throw new RangeError(`ModelMeshFactory: materials must be "legacy" or "pbr", got ${JSON.stringify(materials)}.`);
        const all = AssetManager.instance.GetModel(modelName);
        if (!all) throw new Error(`ModelMeshFactory: model '${modelName}' is not loaded. Await GetModelAsync before creating it.`);
        // Checked before any decimation runs (a bad list throws a RangeError).
        const chain = lods && lods.length ? MeshLod.Resolve(lods) : null;
        const parts = only ? all.filter(part => part.nodeName === only) : all;
        if (only && !parts.length) {
            const names = this.PartNames(modelName);
            throw new RangeError(`ModelMeshFactory: model '${modelName}' has no node "${only}" (nodes with meshes: ${names.slice(0, 12).join(", ")}${names.length > 12 ? ", …" : ""}).`);
        }
        const meshes = parts.map((part, index) => {
            let geometry = SharedGeometry.get(part);
            if (!geometry) {
                geometry = new Geometry3D({
                    positions: part.positions,
                    normals: part.normals,
                    uvs: part.uvs,
                    tangents: part.tangents,
                    // COLOR_0 is kept for materials that opt in (`vertexColors`); others ignore it.
                    colors: part.colors ? ToFloatColors(part.colors) : null,
                    indices: part.indices,
                });
                SharedGeometry.set(part, geometry);
            }
            const meshMaterial = materialFactory
                ? materialFactory(part, index)
                : (material ?? this.CreateMaterial(part, index, name, materials === "pbr" ? { materials } : { textureColorSpaces }));

            const mesh = Mesh.FromGeometry(geometry, meshMaterial, {
                name: part.name ? `${name}_${part.name}` : `${name}_${index}`,
            });

            this.ApplyNodeTransform(mesh, part.node);
            if (only) {
                // The piece sits at the model's origin: drop its node's translation.
                if (mesh.transform.matrix) mesh.transform.matrix[12] = mesh.transform.matrix[13] = mesh.transform.matrix[14] = 0;
                mesh.transform.position = [0, 0, 0];
            }
            mesh.modelPart = part;
            if (!part.skin && !part.morphTargets?.length && !BakeChecked.has(geometry)) {
                // Levels baked into the model's `.lods.bin` (also used by scatter variants' `ratio` levels).
                BakeChecked.add(geometry);
                const baked = MeshLodBake.PartLevels(all, all.indexOf(part), geometry);
                if (baked) MeshLod.Provide(geometry, baked);
            }
            if (chain && !part.skin && !part.morphTargets?.length) {
                mesh.meshLod = MeshLod.FromLevels(geometry, lods, { hysteresis: lodHysteresis, async: lodAsync });
            }
            return mesh;
        });

        const model = new Model3D(meshes);
        model.sourceAsset = parts;
        return model;
    }

    /**
     * DEM-02: the names of a loaded model's glTF nodes that carry meshes, in file order (each one
     * a `part` of `FromAsset`, a scene node's `modelPart`). Empty when the model is not loaded.
     * @param {string} modelName - AssetManager model key.
     * @returns {string[]}
     */
    static PartNames(modelName) {
        const parts = AssetManager.instance.GetModel(modelName) ?? [];
        return [...new Set(parts.map(part => part.nodeName).filter(Boolean))];
    }

    /**
     * The material of a model part: the part's glTF material (`materials: "pbr"`, see
     * CreatePbrMaterial) or the legacy import.
     * @param {any} part
     * @param {number} index
     * @param {string} modelName
     * @param {{textureColorSpaces?: boolean, materials?: "legacy"|"pbr"}} [options]
     * @returns {StandardMaterial}
     */
    static CreateMaterial(part, index, modelName, { textureColorSpaces = false, materials = "legacy" } = {}) {
        const material = part.material;
        if (materials === "pbr") return this.CreatePbrMaterial(material, index, modelName);
        if (!material) {
            return new StandardMaterial({ name: `${modelName}_material_${index}` });
        }

        // glTF 2.0: base colour and emissive are sRGB, the other maps linear (only when asked).
        const srgb = textureColorSpaces ? "srgb" : undefined;
        const linear = textureColorSpaces ? "linear" : undefined;
        const baseColorTexture = this.CreateTexture(material.baseColorTexture, srgb);
        const normalTexture = this.CreateTexture(material.normalTexture, linear);
        const emissiveTexture = this.CreateTexture(material.emissiveTexture, srgb);
        const occlusionTexture = this.CreateTexture(material.occlusionTexture, linear);
        const metallicRoughnessTexture = this.CreateTexture(material.metallicRoughnessTexture, linear);
        const sharedOrm = material.occlusionTexture?.source === material.metallicRoughnessTexture?.source
            ? metallicRoughnessTexture
            : null;

        const standard = new StandardMaterial({
            name: material.name ?? `${modelName}_material_${index}`,
            albedoColor: material.baseColorFactor,
            albedoMap: baseColorTexture,
            normalMap: normalTexture,
            ormMap: sharedOrm,
            aoMap: sharedOrm ? null : occlusionTexture,
            emissiveMap: emissiveTexture,
            roughness: material.roughnessFactor ?? 1,
            metallic: material.metallicFactor ?? 1,
            emissiveColor: material.emissiveFactor,
            transparent: material.alphaMode === "BLEND" || (material.baseColorFactor?.[3] ?? 1) < 1,
        });

        standard.gltf = material;
        standard.metallicRoughnessTexture = metallicRoughnessTexture;
        standard.alphaMode = material.alphaMode;
        standard.alphaCutoff = material.alphaCutoff;
        standard.doubleSided = material.doubleSided;
        return standard;
    }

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
    static CreatePbrMaterial(material, index, modelName) {
        if (!material) return new StandardMaterial({ name: `${modelName}_material_${index}`, brdf: "ggx", metallic: 1, roughness: 1 });
        const baseColorTexture = this.CreateTexture(material.baseColorTexture, "srgb");
        const normalTexture = this.CreateTexture(material.normalTexture, "linear");
        const emissiveTexture = this.CreateTexture(material.emissiveTexture, "srgb");
        const metallicRoughnessTexture = this.CreateTexture(material.metallicRoughnessTexture, "linear");
        const packed = Boolean(metallicRoughnessTexture && material.occlusionTexture
            && material.occlusionTexture.source === material.metallicRoughnessTexture.source);
        const occlusionTexture = packed ? null : this.CreateTexture(material.occlusionTexture, "linear");
        const strength = material.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
        const emissive = (material.emissiveFactor ?? [0, 0, 0]).map(value => value * strength);

        const standard = new StandardMaterial({
            name: material.name ?? `${modelName}_material_${index}`,
            brdf: "ggx",
            albedoColor: material.baseColorFactor ?? [1, 1, 1, 1],
            albedoMap: baseColorTexture,
            normalMap: normalTexture,
            normalScale: material.normalTexture?.scale ?? 1,
            ormMap: metallicRoughnessTexture,
            ormOcclusion: packed,
            aoMap: occlusionTexture,
            emissiveMap: emissiveTexture,
            emissiveColor: emissive,
            roughness: material.roughnessFactor ?? 1,
            metallic: material.metallicFactor ?? 1,
            alphaTest: material.alphaMode === "MASK" ? (material.alphaCutoff ?? 0.5) : 0,
            transparent: material.alphaMode === "BLEND",
        });
        standard.gltf = material;
        standard.metallicRoughnessTexture = metallicRoughnessTexture;
        standard.alphaMode = material.alphaMode;
        standard.alphaCutoff = material.alphaCutoff;
        standard.doubleSided = material.doubleSided;
        return standard;
    }

    /**
     * @param {any} textureInfo
     * @param {TextureColorSpace} [colorSpace]
     * @returns {Texture}
     */
    static CreateTexture(textureInfo, colorSpace = undefined) {
        const source = textureInfo?.source;
        if (!source) return null;

        const sampler = textureInfo.sampler ?? {};
        const options = {
            flipY: false,
            wrapS: sampler.wrapS ?? null,
            wrapT: sampler.wrapT ?? null,
            minFilter: sampler.minFilter ?? null,
            magFilter: sampler.magFilter ?? null,
        };
        if (colorSpace) options.colorSpace = colorSpace;

        // MF-17: the loader decoded the image (`image`); one that failed to load (`error`) has no texture.
        // Only where nothing could decode it is the URL loaded on first use.
        if (!source.image && source.error) return null;
        const input = source.image || source.uri;
        if (!input) return null;
        // MF-10: images of one URL loaded by several documents through a ModelSourceCache share one identity.
        const identity = source.shared ?? source;
        let variants = SharedTextures.get(identity);
        if (!variants) {
            variants = new Map();
            SharedTextures.set(identity, variants);
        }
        const key = JSON.stringify(options);
        let texture = variants.get(key);
        if (texture?.source !== input) {
            texture = source.image ? Texture.FromImage(source.image, options) : Texture.Load(source.uri, options);
            variants.set(key, texture);
        }
        return texture;
    }

    static ApplyNodeTransform(mesh, node) {
        if (!node) return;
        mesh.transform.matrix = node.worldMatrix ? Mat4.clone(node.worldMatrix)
            : node.matrix ? Mat4.clone(node.matrix)
            : Mat4.fromRotationTranslationScale(Mat4.create(), node.rotation ?? [0, 0, 0, 1], node.translation ?? [0, 0, 0], node.scale ?? [1, 1, 1]);

        if (node.translation) mesh.transform.position = [...node.translation];
        if (node.scale) mesh.transform.scale = [...node.scale];
        if (node.rotation) mesh.transform.rotation = this.QuaternionToEuler(node.rotation);
        mesh.gltfNode = node;
    }

    static QuaternionToEuler(rotation) {
        const [x, y, z, w] = rotation;
        const sinr = 2 * (w * x + y * z);
        const cosr = 1 - 2 * (x * x + y * y);
        const roll = Math.atan2(sinr, cosr);

        const sinp = 2 * (w * y - z * x);
        const pitch = Math.abs(sinp) >= 1
            ? Math.sign(sinp) * Math.PI / 2
            : Math.asin(sinp);

        const siny = 2 * (w * z + x * y);
        const cosy = 1 - 2 * (y * y + z * z);
        const yaw = Math.atan2(siny, cosy);

        return { x: roll, y: pitch, z: yaw };
    }
}
