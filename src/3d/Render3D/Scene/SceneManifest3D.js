import { Environment } from "../../Environment/Environment.js";
import { ToonMaterial } from "../Material/ToonMaterial.js";
import { CelestialBodyMaterial } from "../Material/CelestialBodyMaterial.js";
import { Transform3D } from "../Core/Transform3D.js";
import { SurfaceMaterial } from '../Material/SurfaceMaterial.js';
import { WaterMaterial } from '../Material/WaterMaterial.js';
import { PerspectiveCamera } from "../Camera/PerspectiveCamera.js";
import { AmbientLight } from "../Light/AmbientLight.js";
import { DirectionalLight } from "../Light/DirectionalLight.js";
import { HemisphereLight } from "../Light/HemisphereLight.js";
import { PointLight } from "../Light/PointLight.js";
import { SpotLight } from "../Light/SpotLight.js";
import { ReflectionProbe } from "../Light/ReflectionProbe.js";
import { Decal3D } from "../Decal/Decal3D.js";
import { StandardMaterial } from "../Material/StandardMaterial.js";
import { UnlitMaterial } from "../Material/UnlitMaterial.js";
import { ShaderMaterial } from "../Material/ShaderMaterial.js";
import { ShaderAsset } from "../Shader/ShaderAsset.js";
import { Mesh } from "../Mesh/Mesh.js";
import { MeshLod } from "../Mesh/MeshLod.js";
import { SimplifyWorkers } from "../Mesh/SimplifyMeshAsync.js";
import { Mat4 } from "../../../core/Math/Mat4.js";
import { InstancedMesh } from "../Mesh/InstancedMesh.js";
import { PrimitiveMesh } from "../Mesh/PrimitiveMesh.js";
import { Texture } from "../Texture/Texture.js";
import { Skybox } from "../Skybox/Skybox.js";
import { Scene3D } from "./Scene3D.js";
import { ModelMeshFactory } from "../../Model/ModelMeshFactory.js";
import { SceneDocument } from "../../../core/Scene/SceneDocument.js";
import { AssetManager } from "../../../core/Assets/AssetManager.js";
import { TERRAIN_COMPONENT, TERRAIN_NODE_TYPE, Terrain3D } from "../../Terrain/Terrain3D.js";
import { TERRAIN_LAYER_MAPS } from "../Material/TerrainMaterial.js";
import { SCATTER_COMPONENT, SCATTER_NODE_TYPE, Scatter3D } from "../../Scatter/Scatter3D.js";
import { GRASS_COMPONENT, Grass3D } from "../../Vegetation/Grass3D.js";
import { FoliageMaterial } from "../Material/FoliageMaterial.js";
/** @import { ScatterVariant, ScatterPart } from "../../Scatter/Scatter3D.js" */
import { WATER_COMPONENT, WATER_NODE_TYPE, Water3D } from "../../Water/Water3D.js";
import { PATH_COMPONENT, PATH_NODE_TYPE, Path3D } from "../../Path/Path3D.js";
import { ROAD_COMPONENT, ROAD_MATERIAL_SLOTS, RoadMesh } from "../../Road/RoadMesh.js";
import { RIVER_COMPONENT, RIVER_NODE_TYPE, River3D } from "../../Water/River3D.js";
import { WATERFALL_COMPONENT, WATERFALL_NODE_TYPE, Waterfall3D } from "../../Water/Waterfall3D.js";

/** Texture slots a material definition may name by resources.json image name. */
const TEXTURE_SLOTS = ["albedoMap", "normalMap", "roughnessMap", "aoMap", "ormMap", "heightMap", "emissiveMap", "puddleMask", "flowMap"];
export { MATERIAL_SLOT_COLOR_SPACES, MATERIAL_COLOR_SPACES, MATERIAL_IMPORT_MODES } from "../Material/MaterialConstants.js";
import { MATERIAL_SLOT_COLOR_SPACES, MATERIAL_COLOR_SPACES, MATERIAL_IMPORT_MODES } from "../Material/MaterialConstants.js";
/** Opt-in lit-material features a model node's Material may switch on for every part of the model. */
const MODEL_FEATURES = ["vertexColors", "alphaTest", "wind"];

/**
 * Creates Render3D scenes from scene documents and JSON-compatible manifests: the one scene
 * pipeline shared by games and the GameForgeJS Editor's 3D view.
 *
 * A 3D `gameforgejs.scene` document is converted with `SceneDocument.ToManifest3D()` first
 * (prefabs resolved). Objects may be primitives (`primitive`), several parts (`parts`) or a
 * resources.json model (`model`); materials may name resources.json images (`albedoMap`,
 * `normalMap`, ...) and `.gfshader` assets (`{ type: "shader", shader }`).
 *
 * Assets come from a resolver, `{ image(name), texture(name, options), shader(name), model(name),
 * data(name) }` (each returns null / false while missing; `data` is a resources.json `data` entry
 * as `AssetManager.GetData` gives it, which a `Terrain3D` node's heights come from). The default reads the shared AssetManager, where a
 * game's resources.json is loaded; the editor passes one that reads project files and sets
 * `lenient: true` (placeholders while something loads, instead of errors).
 *
 * @example
 * const { scene, camera } = SceneManifest3D.Create(context.assets.jsons.level_1, {
 *     aspect: canvas.width / canvas.height,
 * });
 */
export class SceneManifest3D {
    /**
     * Builds a scene, camera, skybox and the manifest's lights and objects.
     * @param {Object} [manifest={}] - Scene manifest or 3D scene document.
     * @param {Object} [options] - Creation context.
     * @param {number} [options.aspect=1] - Camera aspect ratio.
     * @param {Object} [options.assets] - Asset resolver or AssetManager (default: the shared AssetManager).
     * @param {boolean|Object} [options.batch=false] - Instanced batching of static primitives (see `Populate`).
     * @param {{quality?: number, provider?: Object|null}} [options.environment] - For a manifest `environment`
     *     (profile name, `{ profile, overrides }` or inline profile): quality level 0..3 and a shared-time provider.
     * @returns {Object} `scene`, `camera`, `skybox`, `environment` (or null), `lights`, `objects`, `nodes` and `batches` (see `Populate`).
     */
    static Create(manifest = {}, { aspect = 1, assets = null, batch = false, environment: environmentOptions = {} } = {}) {
        manifest = this.Normalize(manifest);
        const resolver = this.Assets(assets);
        const backgroundColor = manifest.backgroundColor ?? [0.03, 0.04, 0.07, 1];
        const scene = new Scene3D({
            backgroundColor,
            // { color, near, far } from the scene's settings.fog; without a color it fades to the background.
            fog: manifest.fog ? { color: backgroundColor.slice(0, 3), ...manifest.fog } : null,
            planarReflection: manifest.planarReflection ?? null,
            // AAA-04: the scene's own wind ({ direction, strength, gust }), used without an Environment.
            wind: manifest.wind ?? null,
        });
        const camera = this.CreateCamera(manifest.camera, aspect);
        scene.Add(camera);
        const skybox = manifest.skybox ? this.CreateSkybox(manifest.skybox, resolver) : null;
        if (skybox) scene.Add(skybox);
        const content = this.Populate(scene, manifest, { assets: resolver, batch });
        // SC1-17: a scene without settings.planarReflection reflects in its first reflecting Water3D.
        if (!scene.planarReflection) {
            for (const node of content.nodes.values()) {
                if (node.water?.planarReflection) { scene.planarReflection = node.water.reflectionPlane; break; }
            }
        }
        const environment = manifest.environment ? this.CreateEnvironment(manifest.environment, scene, resolver, environmentOptions) : null;
        return { scene, camera, skybox, environment, ...content };
    }

    /**
     * Returns a SceneManifest3D document: scene documents are converted, manifests pass through.
     * @param {Object} manifest - SceneManifest3D or 3D gameforgejs.scene document.
     * @returns {Object}
     */
    static Normalize(manifest = {}) {
        return SceneDocument.IsScene(manifest) && manifest.dimension === "3d" ? new SceneDocument(manifest).ToManifest3D() : manifest;
    }

    /**
     * The asset resolver for `assets`: a resolver passes through; an AssetManager (or nothing,
     * meaning the shared one) is wrapped. Textures are cached per image and options.
     * @param {Object|null} [assets]
     * @returns {{image: Function, texture: Function, shader: Function, model: Function, lenient?: boolean}}
     */
    static Assets(assets = null) {
        if (assets && typeof assets.texture === "function") return assets;
        const manager = () => assets ?? AssetManager.instance;
        const cache = new Map();
        return {
            image: name => (name && manager()?.HasImage?.(name) ? manager().GetImage(name) : null),
            texture(name, options = {}) {
                const image = this.image(name);
                if (!image) return null;
                const key = `${name}|${JSON.stringify(options)}`;
                if (cache.get(key)?.image !== image) cache.set(key, { image, texture: Texture.FromImage(image, options) });
                return cache.get(key).texture;
            },
            shader: name => manager()?.GetShader?.(name) ?? manager()?.shaders?.[name] ?? null,
            model: name => Boolean(name && manager()?.models?.[name]),
            json: name => (name && manager()?.jsons?.[name]) ?? null,
            data: name => (name && manager()?.GetData?.(name)) ?? null,
        };
    }

    /**
     * Creates a perspective camera from a manifest definition.
     * @param {Object} [definition={}] - Camera values.
     * @param {number} [aspect=1] - Current viewport aspect ratio.
     * @returns {PerspectiveCamera} Created camera.
     */
    static CreateCamera(definition = {}, aspect = 1) {
        return new PerspectiveCamera({
            ...definition,
            aspect,
            position: definition.position ?? [7, 5, 9],
            target: definition.target ?? [0, 0, 0],
        });
    }

    /**
     * A skybox from a resources.json image (`settings.skybox`), or null while it is missing.
     * @param {string} name - Image name.
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @returns {Skybox|null}
     */
    static CreateSkybox(name, assets = null) {
        const image = this.Assets(assets).image(name);
        return image ? Skybox.FromImage(image, { name }) : null;
    }

    /**
     * The Environment of a manifest's `environment` (a resources.json `jsons` profile name,
     * `{ profile, overrides }` or an inline `gameforge.environment/1` profile), attached to the
     * scene. A missing or invalid profile is reported and skipped: the scene renders as without one.
     * @param {string|Object} reference
     * @param {Scene3D} scene
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @param {{quality?: number, provider?: Object|null}} [options]
     * @returns {Environment|null}
     */
    static CreateEnvironment(reference, scene, assets = null, { quality = 3, provider = null } = {}) {
        const resolver = this.Assets(assets);
        try {
            return Environment.From(reference, { assets: resolver, quality, provider }).Attach(scene);
        } catch (error) {
            console.warn(`SceneManifest3D: environment skipped: ${error.message}`);
            return null;
        }
    }

    /**
     * Adds declared lights and objects to an existing scene.
     *
     * With `manifest.transforms` (every node: id, parent, local transform) objects and point/spot
     * lights with a `parent` follow the node hierarchy; objects without one keep their own transform.
     * A light with a `parent` (its `position` is local to that node) or a `node` (the light's own
     * scene node; `position` and `direction` are in scene space, as `SceneDocument.Lights` gives
     * them) follows that node every frame, position and direction (`Light.Follow`): a headlight
     * under a moving vehicle node moves and turns with it. A light whose node never moves keeps
     * exactly the values it was built with.
     * @param {Scene3D} scene - Target scene.
     * @param {Object} [manifest={}] - Scene manifest definition.
     * @param {Object} [options]
     * @param {Object} [options.assets] - Asset resolver or AssetManager.
     * @param {boolean|Object} [options.batch=false] - Draw static primitive objects that share a
     *   primitive, material and shadow flags as one `InstancedMesh` (one draw call instead of one
     *   per object). `true` batches every such object; `{ layers, chunkSize }` only those of the
     *   named scene layers, split into square world-space chunks of `chunkSize` (each batch keeps
     *   its `chunk`, `{ x, z, size }`, and is culled on its own; the layers' unbatched meshes get a
     *   `chunk` too, for `SceneChunks` streaming). Batched objects share their
     *   geometry and material, so change their look per batch, not per object. #181:
     *   `{ instanceTints: true }` lets objects whose interior materials (`interior`, a material's or
     *   a model's `material.parts` entry's) differ only in `emissiveColor` / `emissiveIntensity`
     *   share a batch: each object's emissive becomes its instance colour (the room light).
     * @returns {{lights: Light[], objects: (Mesh|null)[], nodes: Map<string, Object>, transforms: Map<string, Transform3D>, batches: InstancedMesh[], reflectionProbes: ReflectionProbe[], decals: Decal3D[]}} `objects[i]`
     *   is the first mesh of `manifest.objects[i]` (its batch when batched); `nodes` maps each object id to
     *   `{ root, meshes, materials, model, pending }` (see `BuildObject`; batched objects have no
     *   meshes of their own and a `batch: { mesh, index }`); `transforms` maps every
     *   node of `manifest.transforms` (group nodes too) to its Transform3D.
     */
    static Populate(scene, manifest = {}, { assets = null, batch = false } = {}) {
        manifest = this.Normalize(manifest);
        const resolver = this.Assets(assets);
        const definitions = manifest.transforms ?? [];
        // Scene nodes inherit their parent's full transform, scale included (SceneDocument.WorldMatrix).
        const transforms = new Map(definitions.map(node => [node.id, new Transform3D(node.transform)]));
        for (const node of definitions) transforms.get(node.id).parent = transforms.get(node.parent) ?? null;
        const lights = (manifest.lights ?? []).map(definition => {
            const parent = transforms.get(definition.parent);
            const placed = parent && Array.isArray(definition.position)
                ? { ...definition, position: SceneDocument.TransformPoint(parent.GetMatrix(), definition.position) }
                : definition;
            const light = this.CreateLight(placed);
            // The light follows its own scene node (`node`, from SceneDocument) or its `parent`
            // node: it moves and turns with it every frame (WebGL3DRenderer calls UpdateFollow).
            const follows = transforms.get(definition.node) ?? parent;
            if (follows) light.Follow(follows);
            scene.Add(light);
            return light;
        });
        const nodes = new Map();
        const definitionsList = manifest.objects ?? [];
        const keys = definitionsList.map(definition => this.BatchKey(definition, batch, resolver));
        const sizes = new Map();
        for (const key of keys) if (key) sizes.set(key, (sizes.get(key) ?? 0) + 1);
        // key -> { meshes: InstancedMesh[], template } (template: a model built once), or null when unbatchable.
        const batches = new Map();
        const objects = definitionsList.map((definition, index) => {
            const rootTransform = transforms.get(definition.id) ?? null;
            const key = keys[index];
            let group = key && sizes.get(key) > 1 ? batches.get(key) : null;
            if (group === undefined) {
                group = this.CreateBatch(definition, sizes.get(key), batch, resolver);
                if (group) this.ApplyDecalLayers(definition, group.meshes);
                for (const mesh of group?.meshes ?? []) scene.Add(mesh);
                batches.set(key, group);
            }
            if (group) {
                const node = this.BuildObject({ ...definition, model: null, primitive: null, parts: null, nodeType: "batched" }, { assets: resolver, root: rootTransform });
                const placement = node.root.GetMatrix();
                let instance = 0;
                if (group.template) {
                    // Each part sits where the model would put it under this object's transform.
                    group.template.root.matrix = placement;
                    group.meshes.forEach((mesh, part) => { instance = mesh.Add(group.template.meshes[part].transform.GetMatrix(), group.tints?.[part]?.(definition)); });
                } else {
                    if (group.local) Mat4.multiply(placement, placement, new Transform3D(group.local).GetMatrix());
                    instance = group.meshes[0].Add(placement, group.tints?.[0]?.(definition));
                }
                Object.assign(node, { materials: group.meshes.map(mesh => mesh.material),
                    batch: { mesh: group.meshes[0], meshes: group.meshes, index: instance } });
                if (definition.id !== undefined) nodes.set(definition.id, node);
                return group.meshes[0];
            }
            const node = this.BuildObject(definition, { assets: resolver, root: rootTransform });
            this.ApplyDecalLayers(definition, node.meshes);
            if (definition.id !== undefined) nodes.set(definition.id, node);
            // Unbatched objects of a chunked layer keep their chunk too (see SceneChunks).
            const chunk = this.InBatchLayers(definition, batch) ? this.BatchChunk(definition, batch) : null;
            for (const mesh of node.meshes) {
                if (chunk) mesh.chunk = chunk;
                scene.Add(mesh);
            }
            return node.meshes[0] ?? null;
        });
        // SC2-04: terrain modifiers that name a Path3D node (`flattenPath`) find it among the built nodes.
        const paths = id => nodes.get(id)?.path ?? null;
        for (const node of nodes.values()) if (node.terrain?.modifiers.length) node.terrain.SetModifiers(node.terrain.modifiers, { paths });
        // SC2-03: a road with `conform` drapes on its Terrain3D node (after the terrain's own modifiers).
        for (const definition of definitionsList) {
            const conform = definition.components?.[ROAD_COMPONENT]?.conform, road = nodes.get(definition.id)?.road;
            if (road && conform) road.Conform(nodes.get(conform)?.terrain ?? null);
        }
        // AAA-10: wet bands along the water, over the final heights (carved river beds included).
        this.BakeWetBands(nodes);
        // AAA-04: grass on a Terrain3D node (its `Grass` component), over the final heights. #189:
        // an object with a `Grass` component whose parent is a Terrain3D object (an editor's
        // document) grows a grass layer on that terrain.
        const findTransform = id => transforms.get(id) ?? nodes.get(id)?.root ?? null;
        for (const definition of definitionsList) {
            const node = nodes.get(definition.id);
            if (!definition.components?.[GRASS_COMPONENT] || !node) continue;
            if (node.terrain) {
                this.BuildGrass(definition, node, resolver, findTransform);
                for (const mesh of node.grass?.meshes ?? []) scene.Add(mesh);
                continue;
            }
            const terrain = definition.parent !== undefined ? nodes.get(definition.parent)?.terrain : null;
            if (!terrain) continue;
            const holder = { terrain, meshes: [], materials: [] };
            node.grass = this.BuildGrass(definition, holder, resolver, findTransform);
            node.grassOf = definition.parent;
            node.meshes.push(...holder.meshes); node.materials.push(...holder.materials);
            for (const mesh of holder.meshes) scene.Add(mesh);
        }
        // #189: grass layers (`manifest.grassLayers`, from Grass components on a Terrain3D node's
        // children): more blade sets on that terrain, each its own node in `nodes` with `grass`.
        for (const entry of manifest.grassLayers ?? []) {
            const terrain = nodes.get(entry.terrain)?.terrain;
            if (!terrain || entry.id === undefined || nodes.has(entry.id)) continue;
            const holder = { terrain, meshes: [], materials: [] };
            const grass = this.BuildGrass(entry, holder, resolver, findTransform);
            for (const mesh of holder.meshes) scene.Add(mesh);
            nodes.set(entry.id, { root: transforms.get(entry.id) ?? null, meshes: holder.meshes, materials: holder.materials, grass, grassOf: entry.terrain });
        }
        // G12: reflection probes (`ReflectionProbe` components, at their node's world position).
        const reflectionProbes = (manifest.reflectionProbes ?? []).map(definition => scene.Add(this.CreateReflectionProbe(definition)));
        // AAA-06: decals (`Decal` components): on their node's transform (they follow it) when the
        // manifest has `transforms`, otherwise at their world `matrix`.
        const decals = (manifest.decals ?? []).map(definition => scene.Add(this.CreateDecal(definition, resolver, transforms.get(definition.id) ?? null)));
        return { lights, objects, nodes, transforms, batches: [...batches.values()].flatMap(group => group?.meshes ?? []), reflectionProbes, decals };
    }

    /**
     * A Decal3D from a manifest entry (`decals[i]`: the `Decal` component's fields plus `matrix`,
     * the node's world matrix, or `position` / `rotation` / `scale`, and `id` / `name`). Values are
     * resolved over the schema defaults; the maps name resources.json images (albedo sRGB, normal
     * and ORM linear).
     * @param {Object} definition
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @param {Transform3D|null} [transform] - The node's transform to follow (else one from the definition).
     * @returns {Decal3D}
     */
    static CreateDecal(definition = {}, assets = null, transform = null) {
        const values = Decal3D.Resolve(definition);
        const resolver = assets ? this.Assets(assets) : null;
        const map = (name, colorSpace) => (typeof name === "string" && name && resolver ? resolver.texture(name, { colorSpace }) ?? null : null);
        return new Decal3D({
            name: definition.name ?? definition.id ?? "",
            transform: transform ?? undefined,
            matrix: Array.isArray(definition.matrix) || ArrayBuffer.isView(definition.matrix) ? definition.matrix : null,
            position: Array.isArray(definition.position) ? definition.position : [0, 0, 0],
            rotation: Array.isArray(definition.rotation) ? definition.rotation : [0, 0, 0],
            scale: Array.isArray(definition.scale) ? definition.scale : [1, 1, 1],
            size: values.size.map(value => Math.max(1e-3, Number(value) || 1e-3)),
            albedoMap: map(values.albedoMap, "srgb"), normalMap: map(values.normalMap, "linear"), ormMap: map(values.ormMap, "linear"),
            color: values.color, opacity: values.opacity, albedoBlend: values.albedoBlend, normalBlend: values.normalBlend, flatten: values.flatten,
            surfaceBlend: values.surfaceBlend, normalScale: values.normalScale, roughness: values.roughness, metallic: values.metallic, emissive: values.emissive,
            angleFade: values.angleFade, edgeFade: values.edgeFade, depthFade: values.depthFade, order: values.order, layerMask: values.layerMask,
            uvOffset: values.uvOffset, uvScale: values.uvScale, enabled: values.enabled,
        });
    }

    /**
     * A ReflectionProbe from a manifest entry (`reflectionProbes[i]`: the `ReflectionProbe`
     * component's fields plus `position`, the node's world position, and `id` / `name`). Values are
     * resolved over the schema defaults (numbers clamped, unknown selects reset).
     * @param {Object} definition
     * @returns {ReflectionProbe}
     */
    static CreateReflectionProbe(definition = {}) {
        const values = ReflectionProbe.Resolve(definition);
        return new ReflectionProbe({
            name: definition.name ?? definition.id ?? "",
            position: Array.isArray(definition.position) ? definition.position : [0, 0, 0],
            size: values.size, center: values.center, blendDistance: values.blendDistance, resolution: values.resolution, mode: values.mode,
            boxProjection: values.boxProjection, intensity: values.intensity, irradiance: values.irradiance, near: values.near, far: values.far, enabled: values.enabled,
        });
    }

    /**
     * The instanced meshes of one batch, from its first object: one for a primitive or single part,
     * one per part for a model. Null when the object cannot be instanced after all (a skinned
     * model, a ShaderMaterial whose vertex stage does not use gfEmitVertex).
     */
    static CreateBatch(definition, capacity, batch, resolver) {
        const shading = { castShadow: definition.castShadow !== false, receiveShadow: definition.receiveShadow !== false };
        // #181: with instanceTints, the batch is built without the objects' interior emissive (see TintEmissive).
        const tinted = batch?.instanceTints === true;
        if (tinted) definition = { ...definition, material: this.UntintedMaterial(definition.material) };
        const instanced = (geometry, material, castShadow = shading.castShadow) => {
            const vertex = material?.type === "shader" ? material.asset?.vertex : null;
            if (vertex && !/gfEmitVertex|gf_vertex/.test(vertex)) return null;
            const mesh = new InstancedMesh({ name: `Batch ${definition.layer ?? "scene"}`, geometry, material, capacity, ...shading, castShadow });
            Object.assign(mesh, { layer: definition.layer ?? null, chunk: this.BatchChunk(definition, batch) });
            return mesh;
        };
        if (definition.model) {
            const root = new Transform3D();
            const template = this.BuildObject({ ...definition, transform: {} }, { assets: resolver, root });
            if (template.pending || !template.meshes.length || template.meshes.some(mesh => mesh.modelPart?.skin)) return null;
            const meshes = template.meshes.map(mesh => instanced(mesh.geometry, mesh.material, mesh.castShadow));
            if (!meshes.every(Boolean)) return null;
            const tints = tinted ? meshes.map(mesh => this.TintEmissive(mesh.material, values => values?.parts?.[mesh.material.name])) : null;
            return { meshes, template: { root, meshes: template.meshes }, tints };
        }
        const shape = this.BatchShape(definition);
        const mesh = instanced(this.CreateGeometry(shape.primitive), this.CreateMaterial(shape.material, resolver), shape.castShadow);
        if (!mesh) return null;
        const tints = tinted ? [this.TintEmissive(mesh.material, (_, object) => this.BatchShape(object).material)] : null;
        return { meshes: [mesh], local: shape.local, tints };
    }

    /**
     * #181 (`batch.instanceTints`): a material definition without the `emissiveColor` /
     * `emissiveIntensity` of its interior entries (the material itself, or its `parts` entries).
     * @param {any} material
     * @returns {any}
     */
    static UntintedMaterial(material) {
        if (!material || typeof material !== "object") return material;
        const strip = entry => {
            if (!entry || typeof entry !== "object" || !entry.interior) return entry;
            const { emissiveColor, emissiveIntensity, ...rest } = entry;
            return rest;
        };
        const out = { ...strip(material) };
        if (out.parts && typeof out.parts === "object" && !Array.isArray(out.parts)) {
            out.parts = Object.fromEntries(Object.entries(out.parts).map(([name, entry]) => [name, strip(entry)]));
        }
        return out;
    }

    /**
     * #181: for a batch mesh whose material has an interior, makes its emissive white × 1 and
     * returns how an object's own emissive (its entry, from `entryOf(material, definition)`, over
     * the built material's) becomes its instance colour; null for other meshes (white instances).
     * @param {any} material - The batch mesh's material (built without the objects' emissive).
     * @param {(material: any, definition: any) => any} entryOf - An object's material entry for this mesh.
     * @returns {((definition: any) => number[])|null}
     */
    static TintEmissive(material, entryOf) {
        if (!material?.interior) return null;
        const base = [...(material.emissiveColor ?? [0, 0, 0])], intensity = material.emissiveIntensity ?? 1;
        material.emissiveColor = [1, 1, 1];
        material.emissiveIntensity = 1;
        return definition => {
            const entry = entryOf(definition.material, definition) ?? {};
            const color = Array.isArray(entry.emissiveColor) ? entry.emissiveColor : base;
            const k = typeof entry.emissiveIntensity === "number" ? entry.emissiveIntensity : intensity;
            return [color[0] * k, color[1] * k, color[2] * k, 1];
        };
    }

    /**
     * What a batchable object draws: its primitive and material, or its single part's (with the
     * part's local transform), and whether it casts shadows.
     * @param {Object} definition - Manifest object.
     * @returns {{primitive: Object, material: Object, local: Object|null, castShadow: boolean}}
     */
    static BatchShape(definition) {
        const part = definition.parts?.length === 1 ? definition.parts[0] : null;
        return {
            primitive: (part ? part.primitive : definition.primitive) ?? { type: "cube" },
            material: (part?.material ?? definition.material) ?? {},
            local: part?.transform ?? null,
            castShadow: (part?.castShadow ?? definition.castShadow) !== false,
        };
    }

    /**
     * The batch an object joins under `batch` (see `Populate`), or null when it is drawn on its
     * own: objects of several parts, models that are not loaded or have `lods`, hidden or subdivided objects and
     * celestial materials never batch (nor skinned models and ShaderMaterials whose vertex stage
     * does not use gfEmitVertex).
     * @param {Object} definition - Manifest object.
     * @param {boolean|Object} batch - Populate's batch option.
     * @param {Object} [resolver] - Asset resolver (models batch only once loaded).
     * @returns {string|null}
     */
    static BatchKey(definition, batch, resolver = null) {
        if (!batch || !definition || definition.parts?.length > 1) return null;
        if (definition.model) {
            // Levels of detail are per mesh: such a model is drawn on its own.
            if (definition.visible === false || !resolver?.model(definition.model) || (Array.isArray(definition.lods) && definition.lods.length)) return null;
            if (batch !== true && Array.isArray(batch.layers) && !batch.layers.includes(definition.layer)) return null;
            const chunk = this.BatchChunk(definition, batch);
            const material = batch.instanceTints === true ? this.UntintedMaterial(definition.material) : definition.material;
            return JSON.stringify([definition.layer ?? null, "model", definition.model, definition.modelPart ?? null, material ?? null,
                definition.castShadow !== false, definition.receiveShadow !== false, chunk ? [chunk.x, chunk.z] : null, ...this.DecalLayersKey(definition)]);
        }
        if (!definition.primitive && !definition.parts?.length && definition.nodeType) return null;
        if (definition.visible === false || definition.subdivision) return null;
        if (batch !== true && Array.isArray(batch.layers) && !batch.layers.includes(definition.layer)) return null;
        const shape = this.BatchShape(definition);
        if (shape.material.type === "celestial") return null;
        const chunk = this.BatchChunk(definition, batch);
        const material = batch.instanceTints === true ? this.UntintedMaterial(shape.material) : shape.material;
        return JSON.stringify([definition.layer ?? null, shape.primitive, material, shape.local,
            shape.castShadow, definition.receiveShadow !== false, chunk ? [chunk.x, chunk.z] : null, ...this.DecalLayersKey(definition)]);
    }

    /** AAA-06: an object's explicit `decalLayers` as a batch key part (nothing when it has none). */
    static DecalLayersKey(definition) {
        return Number.isInteger(definition?.decalLayers) ? [definition.decalLayers] : [];
    }

    /** AAA-06: an object's explicit `decalLayers` (bits, 0..255) on its meshes; nothing without it (auto). */
    static ApplyDecalLayers(definition, meshes) {
        if (!Number.isInteger(definition?.decalLayers)) return;
        for (const mesh of meshes) mesh.decalLayers = definition.decalLayers & 255;
    }

    /** True when an object belongs to the layers `batch` covers (batched or chunked). */
    static InBatchLayers(definition, batch) {
        if (!batch || !definition) return false;
        return batch === true || !Array.isArray(batch.layers) || batch.layers.includes(definition.layer);
    }

    /**
     * The chunk an object falls in under `batch.chunkSize`, from its position (null without one).
     * @param {Object} definition - Manifest object.
     * @param {boolean|Object} batch - Populate's batch option.
     * @returns {{x: number, z: number, size: number}|null}
     */
    static BatchChunk(definition, batch) {
        const size = batch?.chunkSize;
        if (!(size > 0)) return null;
        const position = definition.transform?.matrix
            ? [definition.transform.matrix[12], 0, definition.transform.matrix[14]]
            : definition.transform?.position ?? [0, 0, 0];
        return { x: Math.floor(position[0] / size), z: Math.floor(position[2] / size), size };
    }

    /**
     * Creates one supported light definition.
     * @param {Object} [definition={}] - Manifest light, selected by `type`.
     * @returns {Light} Render3D light.
     */
    static CreateLight(definition = {}) {
        switch (definition.type) {
            case "ambient":
                return new AmbientLight(definition);
            case "hemisphere":
                return new HemisphereLight(definition);
            case "point":
                return new PointLight(definition);
            case "spot":
                return new SpotLight(definition);
            case "directional":
            default:
                return new DirectionalLight(definition);
        }
    }

    /**
     * Builds the renderable of one object: its transform and meshes.
     *
     * - `model`: a resources.json model with its own materials (a Material with explicit colours
     *   or maps replaces them; `{ type: "toon" }` converts them); `modelPart` (DEM-02, a scene
     *   node's `Data.modelPart`): only the glTF node of that name, at the object's origin (one
     *   piece of a modular kit; see `ModelMeshFactory.FromAsset`'s `part`); `material.parts` (DEM-02)
     *   changes values of the model's own materials by glTF material name (`ApplyMaterialOverrides`:
     *   a glowing bulb, lit window glass) without replacing the others; `lods` (a scene node's
     *   `Data.lods`, opt-in): levels of detail `[{ ratio, screenSize, maxError }]`, each part
     *   decimated to `ratio` of its triangles and drawn below `screenSize` (a last entry with only
     *   `screenSize` stops drawing), with `lodHysteresis` (see `ModelMeshFactory.FromAsset`);
     * - `parts`: `[{ primitive, transform, material, castShadow }]` under the object's transform;
     * - `nodeType: "Terrain3D"`: a `Terrain3D` from `components.Terrain` (see `BuildTerrain`);
     * - `nodeType: "Scatter3D"`: a `Scatter3D` from `components.Scatter` (see `BuildScatter`);
     * - `nodeType: "Water3D"`: a `Water3D` from `components.Water` (see `BuildWater`);
     * - `nodeType: "Path3D"`: a `Path3D` from `components.Path` (`result.path`; draws nothing
     *   unless it has a `RoadMesh`: see `BuildRoad`, or a `River`: see `BuildRiver`);
     * - `nodeType: "River3D"`: a Path3D with its river (AAA-10, see `BuildRiver`);
     * - `nodeType: "Waterfall3D"`: a `Waterfall3D` from `components.Waterfall` (see `BuildWaterfall`);
     * - otherwise `primitive` (a cube when nothing is declared; nothing for group nodes, i.e.
     *   a `nodeType` without a primitive).
     * @param {Object} [definition={}] - Manifest object.
     * @param {Object} [options]
     * @param {Object} [options.assets] - Asset resolver or AssetManager.
     * @param {Transform3D} [options.root] - Use this transform (e.g. from the node hierarchy).
     * @returns {{root: Transform3D, meshes: Mesh[], materials: Object[], model: Object|null, pending: boolean, terrain?: Terrain3D|null, scatter?: Scatter3D|null, water?: Water3D|null, path?: Path3D, road?: RoadMesh, river?: River3D, waterfall?: Waterfall3D}}
     *   `pending` is true while a model, a terrain's heights or a scatter's instances or variants
     *   are not loaded yet (lenient resolvers only).
     */
    static BuildObject(definition = {}, { assets = null, root = null } = {}) {
        const resolver = this.Assets(assets);
        if (!root) {
            const transform = definition.transform ?? {};
            root = new Transform3D();
            root.SetPosition(...(transform.position ?? [0, 0, 0]))
                .SetRotation(...(transform.rotation ?? [0, 0, 0]))
                .SetScale(...(transform.scale ?? [1, 1, 1]));
            if (transform.matrix) root.matrix = new Float32Array(transform.matrix);
        }
        const shading = {
            castShadow: definition.castShadow !== false,
            receiveShadow: definition.receiveShadow !== false,
            visible: definition.visible !== false,
        };
        const result = { root, meshes: [], materials: [], model: null, pending: false };
        const add = (mesh, transform = root) => {
            mesh.transform = transform;
            if (Number.isInteger(definition.subdivision) && definition.subdivision > 0) mesh.subdivision = definition.subdivision;
            result.meshes.push(mesh);
            result.materials.push(mesh.material);
        };

        if (definition.nodeType === TERRAIN_NODE_TYPE) return this.BuildTerrain(definition, resolver, result, shading);
        if (definition.nodeType === SCATTER_NODE_TYPE) return this.BuildScatter(definition, resolver, result, shading);
        if (definition.nodeType === WATER_NODE_TYPE) return this.BuildWater(definition, result, shading, resolver);
        if (definition.nodeType === WATERFALL_NODE_TYPE) return this.BuildWaterfall(definition, result, shading);
        if (definition.nodeType === PATH_NODE_TYPE || definition.nodeType === RIVER_NODE_TYPE) {
            const path = new Path3D({ ...(definition.components?.[PATH_COMPONENT] ?? {}), transform: root, name: definition.name ?? "Path" });
            /** @type {any} */ (result).path = path;
            if (definition.components?.[ROAD_COMPONENT]) this.BuildRoad(definition, path, resolver, result, shading);
            // AAA-10: a River3D node always has its river (the River component's defaults when absent).
            if (definition.components?.[RIVER_COMPONENT] || definition.nodeType === RIVER_NODE_TYPE) this.BuildRiver(definition, path, result, shading);
            return result;
        }

        if (definition.model) {
            if (!resolver.model(definition.model)) {
                if (!resolver.lenient) throw new Error(`SceneManifest3D: model "${definition.model}" is not loaded (list it in resources.json).`);
                result.pending = true;
                return result;
            }
            const material = definition.material ?? {};
            const replaces = ["albedoColor", "albedoMap", "color"].some(key => material[key] !== undefined);
            const options = { name: definition.name ?? definition.model };
            // DEM-02: `modelPart` draws one named glTF node of a multi-piece model (a modular kit).
            if (typeof definition.modelPart === "string" && definition.modelPart) options.part = definition.modelPart;
            // Levels of detail (opt-in, a scene node's `Data.lods`): decimated levels by projected size.
            if (Array.isArray(definition.lods) && definition.lods.length) {
                options.lods = definition.lods;
                if (definition.lodHysteresis !== undefined) options.lodHysteresis = Number(definition.lodHysteresis);
            }
            // `import: "pbr"` (SC1-04): the glTF's own materials as brdf "ggx" ones (M3); unset = today's import.
            const imported = this.ImportMode(material, resolver) === "pbr" ? { materials: "pbr" } : {};
            Object.assign(options, imported);
            const own = (part, index) => ModelMeshFactory.CreateMaterial(part, index, definition.model, imported);
            if (replaces) options.material = this.CreateMaterial(material, resolver);
            else if (material.type === "toon") options.materialFactory = (part, index) => new ToonMaterial(own(part, index));
            // `vertexColors`, `alphaTest` and `wind` apply to the model's own materials too.
            const features = MODEL_FEATURES.filter(key => material[key] !== undefined);
            if (features.length && !replaces) {
                const base = options.materialFactory ?? own;
                options.materialFactory = (part, index) => {
                    const created = base(part, index);
                    for (const key of features) created[key] = material[key];
                    return created;
                };
            }
            // DEM-02: `parts` changes values of the model's own materials, by glTF material name.
            const overrides = !replaces && material.parts && typeof material.parts === "object" && !Array.isArray(material.parts) ? material.parts : null;
            if (overrides) {
                const base = options.materialFactory ?? own;
                options.materialFactory = (part, index) => {
                    const created = base(part, index);
                    const values = overrides[part.material?.name];
                    if (values) this.ApplyMaterialOverrides(created, values, resolver, `${definition.model}.${part.material?.name}`);
                    return created;
                };
            }
            let model;
            try {
                model = ModelMeshFactory.FromAsset(definition.model, options);
            } catch (error) {
                // An editor (lenient resolver) keeps the scene open: a misspelt modelPart draws nothing,
                // a bad `lods` list draws the full model.
                if (!(resolver.lenient && error instanceof RangeError && (options.part || options.lods))) throw error;
                if (options.lods && /lods/.test(error.message)) {
                    console.warn(`SceneManifest3D: model "${definition.model}": ${error.message} (drawn without levels of detail)`);
                    delete options.lods;
                    return this.BuildObject({ ...definition, lods: undefined }, { assets, root });
                }
                console.warn(`${error.message} (drawn empty)`);
                return result;
            }
            model.transform.parent = root;
            for (const mesh of model.meshes) {
                Object.assign(mesh, shading);
                result.meshes.push(mesh);
                result.materials.push(mesh.material);
            }
            result.model = model;
            return result;
        }

        if (Array.isArray(definition.parts) && definition.parts.length) {
            for (const part of definition.parts) {
                const local = part.transform ?? {};
                const mesh = Mesh.FromGeometry(
                    this.CreateGeometry(part.primitive ?? { type: "cube" }),
                    this.CreateMaterial(part.material ?? definition.material, resolver),
                    { name: `${definition.name ?? "Object"} part`, ...shading, castShadow: part.castShadow ?? shading.castShadow },
                );
                add(mesh, new Transform3D({ position: local.position, rotation: local.rotation, scale: local.scale, parent: root }));
            }
            return result;
        }

        if (definition.primitive || !definition.nodeType) {
            add(Mesh.FromGeometry(
                this.CreateGeometry(definition.primitive),
                this.CreateMaterial(definition.material, resolver),
                { name: definition.name ?? "SceneObject", ...shading },
            ));
        }
        return result;
    }

    /**
     * #181: a material's `interior` with its `map` (a resources.json image name) resolved to an sRGB texture.
     * @param {Record<string, any>} interior
     * @param {Object} [assets] - Asset resolver.
     * @param {Object} [options] - Texture options (anisotropy).
     * @returns {Record<string, any>}
     */
    static ResolveInterior(interior, assets = null, options = {}) {
        const resolver = this.Assets(assets);
        const map = interior.map;
        return { ...interior, map: typeof map === "string" ? (map && resolver ? resolver.texture(map, { ...options, colorSpace: "srgb" }) ?? null : null) : map ?? null };
    }

    /**
     * DEM-02: sets a model part's material values from a model node's `Material.parts` entry (its
     * glTF material's name -> values): colours, numbers, booleans and texture slots (resources.json
     * image names, uploaded in the slot's colour space; "" removes the map). A key the material does
     * not have is reported (thrown; a lenient resolver warns) and skipped.
     * @param {any} material - The part's created material.
     * @param {Record<string, any>} values
     * @param {Object} [assets] - Asset resolver.
     * @param {string} [path] - Where the values come from (messages).
     */
    static ApplyMaterialOverrides(material, values, assets = null, path = "material.parts") {
        const resolver = this.Assets(assets);
        for (const [key, value] of Object.entries(values ?? {})) {
            if (!(key in material) || key === "type" || key === "brdf") {
                const message = `${path}.${key} is not a value of this ${material.type ?? "model"} material (ignored).`;
                if (!resolver?.lenient && key !== "type" && key !== "brdf") throw new RangeError(message);
                console.warn(message);
                continue;
            }
            if (key === "interior") {
                material.interior = value && typeof value === "object" ? this.ResolveInterior(value, resolver) : null;
            } else if (TEXTURE_SLOTS.includes(key)) {
                const space = material.brdf === "ggx" ? MATERIAL_SLOT_COLOR_SPACES[key] : undefined;
                material[key] = typeof value === "string" && value ? resolver.texture(value, space ? { colorSpace: space } : {}) : null;
            } else if (key === "emissiveColor" && Array.isArray(value)) material[key] = value.slice(0, 3).map(Number);
            else if (Array.isArray(value)) material[key] = value.map(Number);
            else material[key] = value;
        }
        return material;
    }

    /**
     * The chunks of a `Terrain3D` node (SC1-07) from its `components.Terrain`: heights and splat
     * weights from resources.json `data` (`resolver.data`), layer textures from `images` (sRGB; a
     * layer's AAA-05 `normalMap`, `packedMap`, `roughnessMap`, `aoMap` and `heightMap` linear).
     * A heightmap that is not loaded throws (list it in resources.json `data`), or with a lenient
     * resolver leaves the node `pending` with no meshes until it arrives. `result.terrain` is the
     * Terrain3D (`HeightAt`, `NormalAt`, `Raycast`, `SetHeights`, `SetWeights`).
     */
    static BuildTerrain(definition, resolver, result, shading = {}) {
        const settings = Terrain3D.Resolve(definition.components?.[TERRAIN_COMPONENT]);
        const load = (name, what) => {
            if (!name) return null;
            const value = resolver.data?.(name) ?? null;
            if (value !== null) return value;
            if (!resolver.lenient) throw new Error(`SceneManifest3D: terrain ${what} "${name}" is not loaded (list it in resources.json data).`);
            result.pending = true;
            return null;
        };
        const heights = load(settings.heightmap, "heightmap");
        const splat = load(settings.splat, "splat map");
        result.terrain = null;
        if (result.pending) return result;
        const layers = Array.isArray(settings.layers) ? settings.layers : [];
        const textures = layers.map(layer => (typeof layer?.texture === "string" && layer.texture ? resolver.texture(layer.texture, { colorSpace: "srgb" }) : null));
        // AAA-05: a layer's other maps (normalMap, packedMap, roughnessMap, aoMap, heightMap) are linear data.
        const linear = name => (typeof name === "string" && name ? resolver.texture(name, { colorSpace: "linear" }) : null);
        const layerMaps = layers.map(layer => Object.fromEntries(TERRAIN_LAYER_MAPS.map(kind => [kind, linear(layer?.[`${kind}Map`])])));
        // ENG-02: the wet film's puddle mask (linear data).
        const puddleMask = linear(settings.puddleMask);
        const terrain = new Terrain3D({
            ...settings, heights, splat, textures, layerMaps, puddleMask, transform: result.root, name: definition.name ?? "Terrain",
            castShadow: settings.castShadow, receiveShadow: settings.receiveShadow,
        });
        for (const mesh of terrain.meshes) {
            if (shading.visible === false) mesh.visible = false;
            result.meshes.push(mesh);
        }
        result.materials.push(terrain.material);
        result.terrain = terrain;
        return result;
    }

    /**
     * The grass of a `Terrain3D` node with a `Grass` component (AAA-04): a `Grass3D` over the
     * node's built terrain (`node.terrain`), its `mask` from resources.json `data` (a missing one
     * throws, or with a lenient resolver grows the grass without it), its `interactors`' `node` ids
     * resolved by `findNode` to their transforms. Adds the chunk meshes to `node.meshes` and sets
     * `node.grass` (`Populate` calls it once every node is built).
     * @param {Object} definition - The manifest object (`components.Grass`).
     * @param {Object} node - What `BuildObject` returned for it (with `terrain`).
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @param {(id: string) => any} [findNode] - A node id's Transform3D.
     * @returns {Grass3D|null}
     */
    static BuildGrass(definition, node, assets = null, findNode = () => null) {
        const resolver = this.Assets(assets);
        const values = Grass3D.Resolve(definition.components?.[GRASS_COMPONENT]);
        let maskData = null;
        if (values.mask) {
            maskData = resolver.data?.(values.mask) ?? null;
            if (maskData === null) {
                if (!resolver.lenient) throw new Error(`SceneManifest3D: grass mask "${values.mask}" is not loaded (list it in resources.json data).`);
                console.warn(`SceneManifest3D: grass mask "${values.mask}" is not loaded; the grass grows without it.`);
            }
        }
        const interactors = (Array.isArray(values.interactors) ? values.interactors : []).map(entry => (
            entry && typeof entry === "object" && typeof entry.node === "string" ? { ...entry, transform: findNode(entry.node) } : entry));
        const grass = new Grass3D({ ...values, interactors, maskData, terrain: node.terrain, name: `${definition.name ?? "Terrain"} grass` });
        if (definition.visible === false) for (const mesh of grass.meshes) mesh.visible = false;
        node.meshes.push(...grass.meshes);
        node.materials.push(grass.material);
        node.grass = grass;
        return grass;
    }

    /**
     * The road of a `Path3D` node with a `RoadMesh` component (SC2-03): chunked meshes along the
     * path under the node transform, one material per slot (`lanes`, `shoulder`, `curb`) from the
     * scene `Material` schema (`brdf: "ggx"` unless given). `result.road` is the RoadMesh; a
     * `conform` terrain is applied once every node is built (`Populate`).
     */
    static BuildRoad(definition, path, resolver, result, shading = {}) {
        const settings = RoadMesh.Resolve(definition.components[ROAD_COMPONENT]);
        const materials = Object.fromEntries(ROAD_MATERIAL_SLOTS.map(slot => [slot,
            this.CreateMaterial({ brdf: "ggx", name: `${definition.name ?? "Road"} ${slot}`, ...settings.materials[slot] }, resolver)]));
        const road = new RoadMesh({ ...settings, materials, path, transform: result.root, name: definition.name ?? "Road" });
        for (const mesh of road.meshes) {
            if (shading.visible === false) mesh.visible = false;
            result.meshes.push(mesh);
        }
        result.materials.push(...Object.values(materials));
        result.road = road;
        return result;
    }

    /**
     * The surface of a `Water3D` node (SC1-17) from its `components.Water`: one subdivided plane
     * with a WaterMaterial under the node transform. `result.water` is the Water3D (its
     * `reflectionPlane` is what `Create` reflects in when the scene has no `planarReflection`).
     */
    static BuildWater(definition, result, shading = {}, resolver = null) {
        // AAA-10: a `flowMap` names a resources.json image (linear data).
        const texture = resolver?.texture ? name => resolver.texture(name, { colorSpace: "linear" }) : null;
        const water = new Water3D({ ...(definition.components?.[WATER_COMPONENT] ?? {}), texture, transform: result.root, name: definition.name ?? "Water" });
        if (shading.visible === false) water.mesh.visible = false;
        result.meshes.push(water.mesh);
        result.materials.push(water.material);
        result.water = water;
        return result;
    }

    /**
     * AAA-10: the river of a `Path3D` node with a `River` component (or a `River3D` node): chunked
     * water strips along the path under the node transform. `result.river` is the River3D (the
     * path's `river` too, what a terrain's `carveRiver` modifier reads).
     */
    static BuildRiver(definition, path, result, shading = {}) {
        const river = new River3D({ ...(definition.components?.[RIVER_COMPONENT] ?? {}), path, transform: result.root, name: definition.name ?? "River" });
        for (const mesh of river.meshes) {
            if (shading.visible === false) mesh.visible = false;
            result.meshes.push(mesh);
        }
        result.materials.push(river.material);
        result.river = river;
        return result;
    }

    /**
     * AAA-10: the sheet and pool of a `Waterfall3D` node from its `components.Waterfall`.
     * `result.waterfall` is the Waterfall3D (its `mistSettings` and `impact` are what Level3D emits
     * the mist with).
     */
    static BuildWaterfall(definition, result, shading = {}) {
        const waterfall = new Waterfall3D({ ...(definition.components?.[WATERFALL_COMPONENT] ?? {}), transform: result.root, name: definition.name ?? "Waterfall" });
        for (const mesh of waterfall.meshes) {
            if (shading.visible === false) mesh.visible = false;
            result.meshes.push(mesh);
        }
        result.materials.push(waterfall.sheetMaterial, waterfall.poolMaterial);
        result.waterfall = waterfall;
        return result;
    }

    /**
     * AAA-10: bakes the wet band of every terrain that has one (`Terrain.wetBand` > 0) along the
     * water nodes it names (`wetSources`; empty: every Water3D, river and waterfall pool), over its
     * final heights. A terrain without a band changes nothing.
     * @param {Map<string, any>} nodes - What `Populate` built, by id.
     */
    static BakeWetBands(nodes) {
        const water = [...nodes.entries()].map(([id, node]) => [id, node?.river ?? node?.water ?? node?.waterfall ?? null]).filter(([, source]) => source);
        for (const node of nodes.values()) {
            const terrain = node?.terrain;
            if (!terrain?.wetBand) continue;
            const ids = terrain.wetSources;
            terrain.SetWetBand(water.filter(([id]) => !ids.length || ids.includes(id)).map(([, source]) => source));
        }
    }

    /**
     * The instanced meshes of a `Scatter3D` node (SC1-11) from its `components.Scatter`: packed
     * instances from resources.json `data` (`resolver.data`, or the component's base64 `inline`),
     * and each variant built once as a template (`BuildObject` of its `model`, `primitive` or the
     * mesh nodes of its `prefab` file) whose parts become one InstancedMesh each. Missing data or
     * variant models throw, or with a lenient resolver leave the node `pending` (a variant that is
     * not loaded yet draws nothing; the others draw). `result.scatter` is the Scatter3D
     * (`SetInstances`, `drawn`).
     */
    static BuildScatter(definition, resolver, result, shading = {}) {
        const settings = Scatter3D.Resolve(definition.components?.[SCATTER_COMPONENT]);
        result.scatter = null;
        let instances = null;
        if (settings.instances) {
            instances = resolver.data?.(settings.instances) ?? null;
            if (instances === null) {
                if (!resolver.lenient) throw new Error(`SceneManifest3D: scatter instances "${settings.instances}" are not loaded (list them in resources.json data).`);
                result.pending = true;
                return result;
            }
        } else if (settings.inline) {
            instances = settings.inline;
        }
        const variants = (Array.isArray(settings.variants) ? settings.variants : []).map(variant => this.ScatterVariant(variant, resolver, result));
        const scatter = new Scatter3D({ ...settings, instances, variants, transform: result.root, name: definition.name ?? "Scatter" });
        // Decimated levels still in a worker (ScatterVariant): their meshes take the geometry when it arrives.
        for (const { variant, level, part, mesh } of scatter.parts) {
            const pending = level > 0 ? variants[variant]?.lods?.[level - 1]?.parts?.[part]?.pending : null;
            if (pending) pending.then(geometry => { mesh.geometry = geometry; }, error => console.warn(`SceneManifest3D: a scatter level of detail was not made (${error?.message ?? error}); drawing the full variant.`));
        }
        for (const mesh of scatter.meshes) {
            if (shading.visible === false) mesh.visible = false;
            result.meshes.push(mesh);
            result.materials.push(mesh.material);
        }
        result.scatter = scatter;
        return result;
    }

    /**
     * One scatter variant as `{ parts: [{ geometry, material, matrix, castShadow }], lods }`
     * (matrices in the variant's own space; `lods`: `{ parts, screenSize }` per coarser level, an
     * entry with only a `screenSize` has no parts, one with a `ratio` (and optional `maxError`)
     * instead of a model, prefab or primitive draws the variant's own parts decimated to that
     * fraction of their triangles), or null when it draws nothing (a model or
     * prefab not loaded yet, its own or a level's, with a lenient resolver marks `result.pending`).
     * @returns {ScatterVariant|null}
     */
    static ScatterVariant(variant, resolver, result) {
        if (!variant || typeof variant !== "object") return null;
        const parts = this.ScatterParts(variant, resolver, result);
        if (!parts?.length) return null;
        if (!Array.isArray(variant.lods) || !variant.lods.length) return { parts };
        // Every decimated level of a part in one pass (each is then read from the cache).
        const ratios = variant.lods.filter(level => level && !(level.model || level.prefab || level.primitive) && Number(level.ratio) > 0 && Number(level.ratio) <= 1)
            .map(level => ({ ratio: Number(level.ratio), maxError: level.maxError === undefined || level.maxError === null ? Infinity : Number(level.maxError) }));
        // Levels not baked nor made yet are decimated in a worker when the platform has them: the
        // level draws the full parts until they arrive (`pending`, see BuildScatter).
        const deferred = ratios.length > 0 && SimplifyWorkers.available && parts.some(part => !MeshLod.Cached(part.geometry, ratios));
        if (ratios.length > 1 && !deferred) for (const part of parts) MeshLod.Geometries(part.geometry, ratios);
        const lods = [];
        for (const level of variant.lods) {
            const screenSize = Number(level?.screenSize);
            if (!(screenSize > 0)) throw new Error(`SceneManifest3D: a scatter LOD needs a positive screenSize (got ${JSON.stringify(level?.screenSize)}).`);
            const drawn = level.model || level.prefab || level.primitive;
            // A `ratio` alone: the variant's own parts, decimated (`MeshLod.Geometries`, shared).
            const ratio = !drawn && level.ratio !== undefined && level.ratio !== null ? Number(level.ratio) : null;
            if (ratio !== null && !(ratio > 0 && ratio <= 1)) throw new Error(`SceneManifest3D: a scatter LOD ratio must be in (0, 1] (got ${JSON.stringify(level.ratio)}).`);
            const maxError = level.maxError === undefined || level.maxError === null ? Infinity : Number(level.maxError);
            const levelParts = drawn ? this.ScatterParts(level, resolver, result)
                : ratio !== null ? parts.map(part => (deferred
                    ? { ...part, pending: MeshLod.GeometriesAsync(part.geometry, [{ ratio, maxError }]).then(([geometry]) => geometry) }
                    : { ...part, geometry: MeshLod.Geometries(part.geometry, [{ ratio, maxError }])[0] })) : [];
            if (levelParts === null) return null;
            lods.push({ parts: levelParts, screenSize });
        }
        return { parts, lods };
    }

    /**
     * The parts of a scatter variant or LOD level (`model`, `prefab` or `primitive`, with an
     * optional `material`): null while one is not loaded (lenient), [] for none.
     * @returns {ScatterPart[]|null}
     */
    static ScatterParts(variant, resolver, result) {
        const material = variant.material;
        let objects;
        if (variant.prefab) {
            const prefab = resolver.json?.(variant.prefab) ?? SceneDocument.LoadedPrefabs()[variant.prefab] ?? null;
            if (!SceneDocument.IsPrefab(prefab)) {
                if (!resolver.lenient) throw new Error(`SceneManifest3D: scatter prefab "${variant.prefab}" is not loaded (list it in resources.json jsons).`);
                result.pending = true;
                return null;
            }
            const document = new SceneDocument({ format: SceneDocument.FORMAT, version: SceneDocument.VERSION, id: prefab.id ?? variant.prefab,
                dimension: "3d", nodes: prefab.nodes }, { prefabs: {} });
            objects = document.ToManifest3D().objects.filter(object => !object.nodeType)
                .map(object => (material !== undefined ? { ...object, material } : object));
        } else if (variant.model) {
            if (!resolver.model(variant.model)) {
                if (!resolver.lenient) throw new Error(`SceneManifest3D: scatter model "${variant.model}" is not loaded (list it in resources.json).`);
                result.pending = true;
                return null;
            }
            objects = [{ model: variant.model, ...(material !== undefined ? { material } : {}), transform: {} }];
        } else if (variant.primitive) {
            objects = [{ primitive: variant.primitive, ...(material !== undefined ? { material } : {}), transform: {} }];
        } else {
            return [];
        }
        const parts = [];
        for (const object of objects) {
            const built = this.BuildObject(object, { assets: resolver });
            if (built.pending) { result.pending = true; return null; }
            for (const mesh of built.meshes) {
                parts.push({ geometry: mesh.geometry, material: mesh.material, matrix: mesh.transform.GetMatrix(), castShadow: mesh.castShadow !== false });
            }
        }
        return parts;
    }

    /**
     * Creates one primitive mesh with its declared transform (`BuildObject` for a single mesh).
     * @param {Object} [definition={}] - Manifest object definition.
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @returns {Mesh} Scene mesh.
     */
    static CreateObject(definition = {}, assets = null) {
        const { model, parts, nodeType, ...rest } = definition;
        return this.BuildObject(rest, { assets }).meshes[0];
    }

    /**
     * Creates cube, beveled cube, plane, sphere or ring geometry.
     * @param {Object} [definition={}] - Primitive definition.
     * @returns {Geometry3D} Generated geometry.
     */
    static CreateGeometry(definition = {}) {
        definition ??= {};
        switch (definition.type) {
            case "plane":
                return PrimitiveMesh.Plane(
                    definition.width ?? 10,
                    definition.depth ?? 10,
                    { subdivisions: definition.subdivisions ?? 1 },
                );
            case "sphere":
                return PrimitiveMesh.Sphere(definition.radius ?? 0.5, {
                    widthSegments: definition.widthSegments ?? 24,
                    heightSegments: definition.heightSegments ?? 12,
                });
            case "ring":
                return PrimitiveMesh.Ring(
                    definition.innerRadius ?? 0.75,
                    definition.outerRadius ?? 1,
                    { segments: definition.segments ?? 48 },
                );
            case "beveledCube":
                return PrimitiveMesh.BeveledCube(definition.bevel ?? 0.08);
            case "cube":
            default:
                return PrimitiveMesh.Cube(definition.size ?? 1);
        }
    }

    /**
     * Creates a material from JSON-compatible scene values: standard (default), `toon`, `unlit`,
     * `surface` (preset), `water` (WaterMaterial), `foliage` (FoliageMaterial, AAA-04), `celestial` or `shader` (a `.gfshader` asset
     * with per-object `properties`). Lit materials also take `vertexColors`, `alphaTest` and `wind`. Texture slots and texture properties may name resources.json images
     * (`anisotropy` applies to them; `""` is no map). Each slot is uploaded in the colour space
     * `TextureColorSpaces` gives (`colorSpace: { <slot>: "srgb" | "linear" }`; with `brdf: "ggx"`
     * albedo and emissive default to sRGB and the data maps to linear). `import` is read by the
     * model path (`ImportMode`), not here.
     * @param {Object} [definition={}] - Material definition.
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @returns {Material} Created material.
     */
    static CreateMaterial(definition = {}, assets = null) {
        definition ??= {};
        const resolver = this.Assets(assets);
        if (definition.type === "shader") return this.CreateShaderMaterial(definition, resolver);
        const textureOptions = definition.anisotropy ? { anisotropy: definition.anisotropy } : {};
        const spaces = this.TextureColorSpaces(definition, resolver);
        const { type, anisotropy, colorSpace, import: _import, ...values } = definition;
        for (const slot of TEXTURE_SLOTS) {
            if (values[slot] === "") values[slot] = null;
            else if (typeof values[slot] === "string") {
                values[slot] = resolver.texture(values[slot], spaces[slot] ? { ...textureOptions, colorSpace: spaces[slot] } : textureOptions);
            }
        }
        // #181: an interior's room atlas is an sRGB image.
        if (values.interior && typeof values.interior === "object") values.interior = this.ResolveInterior(values.interior, resolver, textureOptions);
        switch (type) {
            case "toon":
                return new ToonMaterial({ ...values, bands: definition.bands ?? 3 });
            case "celestial":
                return new CelestialBodyMaterial(values);
            case "surface":
                return new SurfaceMaterial(values);
            case "water":
                return new WaterMaterial(values);
            case "foliage":
                return new FoliageMaterial(values);
            case "unlit":
                return new UnlitMaterial({
                    name: definition.name,
                    color: definition.color ?? definition.albedoColor,
                    albedoMap: values.albedoMap,
                    transparent: definition.transparent,
                });
            default:
                return new StandardMaterial(values);
        }
    }

    /**
     * The colour space each texture slot of a material definition is uploaded in (SC1-04): the
     * definition's `colorSpace: { <slot>: "srgb" | "linear" }`, over `MATERIAL_SLOT_COLOR_SPACES`
     * when `brdf` is `"ggx"`. A slot left out of a legacy material is undefined: today's upload.
     * An invalid entry throws with its path (a lenient resolver warns and ignores it).
     * @param {Object} [definition={}] - Material definition.
     * @param {Object} [assets] - Asset resolver (for `lenient`).
     * @returns {Record<string, "srgb"|"linear"|undefined>}
     */
    static TextureColorSpaces(definition = {}, assets = null) {
        const lenient = Boolean(assets?.lenient);
        const result = definition?.brdf === "ggx" ? { ...MATERIAL_SLOT_COLOR_SPACES } : {};
        const given = definition?.colorSpace;
        if (given === undefined || given === null) return result;
        const fail = (path, message) => {
            if (!lenient) throw new RangeError(`${path} ${message}`);
            console.warn(`${path} ${message} (ignored)`);
        };
        if (typeof given !== "object" || Array.isArray(given)) {
            fail("material.colorSpace", `must be an object of texture slots, e.g. { "albedoMap": "srgb" }; got ${JSON.stringify(given)}.`);
            return result;
        }
        for (const [slot, space] of Object.entries(given)) {
            if (!TEXTURE_SLOTS.includes(slot)) fail(`material.colorSpace.${slot}`, `is not a texture slot (${TEXTURE_SLOTS.join(", ")}).`);
            else if (!MATERIAL_COLOR_SPACES.includes(space)) fail(`material.colorSpace.${slot}`, `must be "srgb" or "linear", got ${JSON.stringify(space)}.`);
            else result[slot] = space;
        }
        return result;
    }

    /**
     * A model node's `material.import`: `"legacy"` (default, today's glTF materials) or `"pbr"`
     * (`ModelMeshFactory.FromAsset(name, { materials: "pbr" })`: glTF metallic-roughness as
     * `brdf: "ggx"` materials with per-map colour spaces). An unknown value throws (a lenient
     * resolver warns and imports as legacy).
     * @param {Object} [material={}] - The node's material definition.
     * @param {Object} [assets] - Asset resolver (for `lenient`).
     * @returns {"legacy"|"pbr"}
     */
    static ImportMode(material = {}, assets = null) {
        const mode = material?.import ?? "legacy";
        if (MATERIAL_IMPORT_MODES.includes(mode)) return mode;
        const message = `material.import must be "legacy" or "pbr", got ${JSON.stringify(mode)}.`;
        if (!assets?.lenient) throw new RangeError(message);
        console.warn(`${message} (imported as "legacy")`);
        return "legacy";
    }

    /**
     * `{ type: "shader", shader: "<.gfshader name in resources.json>", properties: { … } }`, and
     * optionally `planarReflection` (see `ShaderMaterial.planarReflection`; the default follows the GLSL).
     * Texture properties naming an image use that image. A lenient resolver (the editor) gets a
     * neutral placeholder while the shader loads or fails to compile; games get the error.
     * @param {Object} definition - Material definition.
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @returns {Material}
     */
    static CreateShaderMaterial(definition, assets = null) {
        const resolver = this.Assets(assets);
        const source = resolver.shader(definition.shader);
        if (source == null) {
            if (resolver.lenient) return new StandardMaterial({ albedoColor: [0.55, 0.55, 0.58, 1], roughness: 0.8 });
            throw new Error(`ShaderMaterial: shader asset "${definition.shader}" is not loaded.`);
        }
        try {
            const material = new ShaderMaterial({
                shader: ShaderAsset.Parse(source, { name: definition.shader }),
                name: definition.name,
                properties: definition.properties,
                transparent: definition.transparent,
                receiveShadow: definition.receiveShadow !== false,
                toonBands: definition.toonBands,
                planarReflection: definition.planarReflection,
            });
            for (const property of material.asset.properties) {
                const value = material.GetProperty(property.name);
                const texture = property.type === "texture" && typeof value === "string" ? resolver.texture(value) : null;
                if (texture) material.SetProperty(property.name, texture);
            }
            return material;
        } catch (error) {
            if (!resolver.lenient) throw error;
            console.warn(`Shader material "${definition.shader}":`, error.message);
            return new StandardMaterial({ albedoColor: [1, 0, 1, 1] });
        }
    }
}
