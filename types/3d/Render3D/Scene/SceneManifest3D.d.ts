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
    static Create(manifest?: any, { aspect, assets, batch, environment: environmentOptions }?: {
        aspect?: number;
        assets?: any;
        batch?: boolean | any;
        environment?: {
            quality?: number;
            provider?: any | null;
        };
    }): any;
    /**
     * Returns a SceneManifest3D document: scene documents are converted, manifests pass through.
     * @param {Object} manifest - SceneManifest3D or 3D gameforgejs.scene document.
     * @returns {Object}
     */
    static Normalize(manifest?: any): any;
    /**
     * The asset resolver for `assets`: a resolver passes through; an AssetManager (or nothing,
     * meaning the shared one) is wrapped. Textures are cached per image and options.
     * @param {Object|null} [assets]
     * @returns {{image: Function, texture: Function, shader: Function, model: Function, lenient?: boolean}}
     */
    static Assets(assets?: any | null): {
        image: Function;
        texture: Function;
        shader: Function;
        model: Function;
        lenient?: boolean;
    };
    /**
     * Creates a perspective camera from a manifest definition.
     * @param {Object} [definition={}] - Camera values.
     * @param {number} [aspect=1] - Current viewport aspect ratio.
     * @returns {PerspectiveCamera} Created camera.
     */
    static CreateCamera(definition?: any, aspect?: number): PerspectiveCamera;
    /**
     * A skybox from a resources.json image (`settings.skybox`), or null while it is missing.
     * @param {string} name - Image name.
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @returns {Skybox|null}
     */
    static CreateSkybox(name: string, assets?: any): Skybox | null;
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
    static CreateEnvironment(reference: string | any, scene: Scene3D, assets?: any, { quality, provider }?: {
        quality?: number;
        provider?: any | null;
    }): Environment | null;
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
    static Populate(scene: Scene3D, manifest?: any, { assets, batch }?: {
        assets?: any;
        batch?: boolean | any;
    }): {
        lights: Light[];
        objects: (Mesh | null)[];
        nodes: Map<string, any>;
        transforms: Map<string, Transform3D>;
        batches: InstancedMesh[];
        reflectionProbes: ReflectionProbe[];
        decals: Decal3D[];
    };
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
    static CreateDecal(definition?: any, assets?: any, transform?: Transform3D | null): Decal3D;
    /**
     * A ReflectionProbe from a manifest entry (`reflectionProbes[i]`: the `ReflectionProbe`
     * component's fields plus `position`, the node's world position, and `id` / `name`). Values are
     * resolved over the schema defaults (numbers clamped, unknown selects reset).
     * @param {Object} definition
     * @returns {ReflectionProbe}
     */
    static CreateReflectionProbe(definition?: any): ReflectionProbe;
    /**
     * The instanced meshes of one batch, from its first object: one for a primitive or single part,
     * one per part for a model. Null when the object cannot be instanced after all (a skinned
     * model, a ShaderMaterial whose vertex stage does not use gfEmitVertex).
     */
    static CreateBatch(definition: any, capacity: any, batch: any, resolver: any): {
        meshes: InstancedMesh[];
        template: {
            root: Transform3D;
            meshes: Mesh[];
        };
        tints: ((definition: any) => number[])[];
        local?: undefined;
    } | {
        meshes: InstancedMesh[];
        local: any;
        tints: ((definition: any) => number[])[];
        template?: undefined;
    };
    /**
     * #181 (`batch.instanceTints`): a material definition without the `emissiveColor` /
     * `emissiveIntensity` of its interior entries (the material itself, or its `parts` entries).
     * @param {any} material
     * @returns {any}
     */
    static UntintedMaterial(material: any): any;
    /**
     * #181: for a batch mesh whose material has an interior, makes its emissive white × 1 and
     * returns how an object's own emissive (its entry, from `entryOf(material, definition)`, over
     * the built material's) becomes its instance colour; null for other meshes (white instances).
     * @param {any} material - The batch mesh's material (built without the objects' emissive).
     * @param {(material: any, definition: any) => any} entryOf - An object's material entry for this mesh.
     * @returns {((definition: any) => number[])|null}
     */
    static TintEmissive(material: any, entryOf: (material: any, definition: any) => any): ((definition: any) => number[]) | null;
    /**
     * What a batchable object draws: its primitive and material, or its single part's (with the
     * part's local transform), and whether it casts shadows.
     * @param {Object} definition - Manifest object.
     * @returns {{primitive: Object, material: Object, local: Object|null, castShadow: boolean}}
     */
    static BatchShape(definition: any): {
        primitive: any;
        material: any;
        local: any | null;
        castShadow: boolean;
    };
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
    static BatchKey(definition: any, batch: boolean | any, resolver?: any): string | null;
    /** AAA-06: an object's explicit `decalLayers` as a batch key part (nothing when it has none). */
    static DecalLayersKey(definition: any): any[];
    /** AAA-06: an object's explicit `decalLayers` (bits, 0..255) on its meshes; nothing without it (auto). */
    static ApplyDecalLayers(definition: any, meshes: any): void;
    /** True when an object belongs to the layers `batch` covers (batched or chunked). */
    static InBatchLayers(definition: any, batch: any): any;
    /**
     * The chunk an object falls in under `batch.chunkSize`, from its position (null without one).
     * @param {Object} definition - Manifest object.
     * @param {boolean|Object} batch - Populate's batch option.
     * @returns {{x: number, z: number, size: number}|null}
     */
    static BatchChunk(definition: any, batch: boolean | any): {
        x: number;
        z: number;
        size: number;
    } | null;
    /**
     * Creates one supported light definition.
     * @param {Object} [definition={}] - Manifest light, selected by `type`.
     * @returns {Light} Render3D light.
     */
    static CreateLight(definition?: any): Light;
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
    static BuildObject(definition?: any, { assets, root }?: {
        assets?: any;
        root?: Transform3D;
    }): {
        root: Transform3D;
        meshes: Mesh[];
        materials: any[];
        model: any | null;
        pending: boolean;
        terrain?: Terrain3D | null;
        scatter?: Scatter3D | null;
        water?: Water3D | null;
        path?: Path3D;
        road?: RoadMesh;
        river?: River3D;
        waterfall?: Waterfall3D;
    };
    /**
     * #181: a material's `interior` with its `map` (a resources.json image name) resolved to an sRGB texture.
     * @param {Record<string, any>} interior
     * @param {Object} [assets] - Asset resolver.
     * @param {Object} [options] - Texture options (anisotropy).
     * @returns {Record<string, any>}
     */
    static ResolveInterior(interior: Record<string, any>, assets?: any, options?: any): Record<string, any>;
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
    static ApplyMaterialOverrides(material: any, values: Record<string, any>, assets?: any, path?: string): any;
    /**
     * The chunks of a `Terrain3D` node (SC1-07) from its `components.Terrain`: heights and splat
     * weights from resources.json `data` (`resolver.data`), layer textures from `images` (sRGB; a
     * layer's AAA-05 `normalMap`, `packedMap`, `roughnessMap`, `aoMap` and `heightMap` linear).
     * A heightmap that is not loaded throws (list it in resources.json `data`), or with a lenient
     * resolver leaves the node `pending` with no meshes until it arrives. `result.terrain` is the
     * Terrain3D (`HeightAt`, `NormalAt`, `Raycast`, `SetHeights`, `SetWeights`).
     */
    static BuildTerrain(definition: any, resolver: any, result: any, shading?: {}): any;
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
    static BuildGrass(definition: any, node: any, assets?: any, findNode?: (id: string) => any): Grass3D | null;
    /**
     * The road of a `Path3D` node with a `RoadMesh` component (SC2-03): chunked meshes along the
     * path under the node transform, one material per slot (`lanes`, `shoulder`, `curb`) from the
     * scene `Material` schema (`brdf: "ggx"` unless given). `result.road` is the RoadMesh; a
     * `conform` terrain is applied once every node is built (`Populate`).
     */
    static BuildRoad(definition: any, path: any, resolver: any, result: any, shading?: {}): any;
    /**
     * The surface of a `Water3D` node (SC1-17) from its `components.Water`: one subdivided plane
     * with a WaterMaterial under the node transform. `result.water` is the Water3D (its
     * `reflectionPlane` is what `Create` reflects in when the scene has no `planarReflection`).
     */
    static BuildWater(definition: any, result: any, shading?: {}, resolver?: any): any;
    /**
     * AAA-10: the river of a `Path3D` node with a `River` component (or a `River3D` node): chunked
     * water strips along the path under the node transform. `result.river` is the River3D (the
     * path's `river` too, what a terrain's `carveRiver` modifier reads).
     */
    static BuildRiver(definition: any, path: any, result: any, shading?: {}): any;
    /**
     * AAA-10: the sheet and pool of a `Waterfall3D` node from its `components.Waterfall`.
     * `result.waterfall` is the Waterfall3D (its `mistSettings` and `impact` are what Level3D emits
     * the mist with).
     */
    static BuildWaterfall(definition: any, result: any, shading?: {}): any;
    /**
     * AAA-10: bakes the wet band of every terrain that has one (`Terrain.wetBand` > 0) along the
     * water nodes it names (`wetSources`; empty: every Water3D, river and waterfall pool), over its
     * final heights. A terrain without a band changes nothing.
     * @param {Map<string, any>} nodes - What `Populate` built, by id.
     */
    static BakeWetBands(nodes: Map<string, any>): void;
    /**
     * The instanced meshes of a `Scatter3D` node (SC1-11) from its `components.Scatter`: packed
     * instances from resources.json `data` (`resolver.data`, or the component's base64 `inline`),
     * and each variant built once as a template (`BuildObject` of its `model`, `primitive` or the
     * mesh nodes of its `prefab` file) whose parts become one InstancedMesh each. Missing data or
     * variant models throw, or with a lenient resolver leave the node `pending` (a variant that is
     * not loaded yet draws nothing; the others draw). `result.scatter` is the Scatter3D
     * (`SetInstances`, `drawn`).
     */
    static BuildScatter(definition: any, resolver: any, result: any, shading?: {}): any;
    /**
     * One scatter variant as `{ parts: [{ geometry, material, matrix, castShadow }], lods }`
     * (matrices in the variant's own space; `lods`: `{ parts, screenSize }` per coarser level, an
     * entry with only a `screenSize` has no parts, one with a `ratio` (and optional `maxError`)
     * instead of a model, prefab or primitive draws the variant's own parts decimated to that
     * fraction of their triangles), or null when it draws nothing (a model or
     * prefab not loaded yet, its own or a level's, with a lenient resolver marks `result.pending`).
     * @returns {ScatterVariant|null}
     */
    static ScatterVariant(variant: any, resolver: any, result: any): ScatterVariant | null;
    /**
     * The parts of a scatter variant or LOD level (`model`, `prefab` or `primitive`, with an
     * optional `material`): null while one is not loaded (lenient), [] for none.
     * @returns {ScatterPart[]|null}
     */
    static ScatterParts(variant: any, resolver: any, result: any): ScatterPart[] | null;
    /**
     * Creates one primitive mesh with its declared transform (`BuildObject` for a single mesh).
     * @param {Object} [definition={}] - Manifest object definition.
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @returns {Mesh} Scene mesh.
     */
    static CreateObject(definition?: any, assets?: any): Mesh;
    /**
     * Creates cube, beveled cube, plane, sphere or ring geometry.
     * @param {Object} [definition={}] - Primitive definition.
     * @returns {Geometry3D} Generated geometry.
     */
    static CreateGeometry(definition?: any): Geometry3D;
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
    static CreateMaterial(definition?: any, assets?: any): Material;
    /**
     * The colour space each texture slot of a material definition is uploaded in (SC1-04): the
     * definition's `colorSpace: { <slot>: "srgb" | "linear" }`, over `MATERIAL_SLOT_COLOR_SPACES`
     * when `brdf` is `"ggx"`. A slot left out of a legacy material is undefined: today's upload.
     * An invalid entry throws with its path (a lenient resolver warns and ignores it).
     * @param {Object} [definition={}] - Material definition.
     * @param {Object} [assets] - Asset resolver (for `lenient`).
     * @returns {Record<string, "srgb"|"linear"|undefined>}
     */
    static TextureColorSpaces(definition?: any, assets?: any): Record<string, "srgb" | "linear" | undefined>;
    /**
     * A model node's `material.import`: `"legacy"` (default, today's glTF materials) or `"pbr"`
     * (`ModelMeshFactory.FromAsset(name, { materials: "pbr" })`: glTF metallic-roughness as
     * `brdf: "ggx"` materials with per-map colour spaces). An unknown value throws (a lenient
     * resolver warns and imports as legacy).
     * @param {Object} [material={}] - The node's material definition.
     * @param {Object} [assets] - Asset resolver (for `lenient`).
     * @returns {"legacy"|"pbr"}
     */
    static ImportMode(material?: any, assets?: any): "legacy" | "pbr";
    /**
     * `{ type: "shader", shader: "<.gfshader name in resources.json>", properties: { … } }`, and
     * optionally `planarReflection` (see `ShaderMaterial.planarReflection`; the default follows the GLSL).
     * Texture properties naming an image use that image. A lenient resolver (the editor) gets a
     * neutral placeholder while the shader loads or fails to compile; games get the error.
     * @param {Object} definition - Material definition.
     * @param {Object} [assets] - Asset resolver or AssetManager.
     * @returns {Material}
     */
    static CreateShaderMaterial(definition: any, assets?: any): Material;
}
import { PerspectiveCamera } from "../Camera/PerspectiveCamera.js";
import { Skybox } from "../Skybox/Skybox.js";
import { Scene3D } from "./Scene3D.js";
import { Environment } from "../../Environment/Environment.js";
import { Mesh } from "../Mesh/Mesh.js";
import { Transform3D } from "../Core/Transform3D.js";
import { InstancedMesh } from "../Mesh/InstancedMesh.js";
import { ReflectionProbe } from "../Light/ReflectionProbe.js";
import { Decal3D } from "../Decal/Decal3D.js";
import { Terrain3D } from "../../Terrain/Terrain3D.js";
import { Scatter3D } from "../../Scatter/Scatter3D.js";
import { Water3D } from "../../Water/Water3D.js";
import { Path3D } from "../../Path/Path3D.js";
import { RoadMesh } from "../../Road/RoadMesh.js";
import { River3D } from "../../Water/River3D.js";
import { Waterfall3D } from "../../Water/Waterfall3D.js";
import { Grass3D } from "../../Vegetation/Grass3D.js";
import type { ScatterVariant } from "../../Scatter/Scatter3D.js";
import type { ScatterPart } from "../../Scatter/Scatter3D.js";
export { MATERIAL_SLOT_COLOR_SPACES, MATERIAL_COLOR_SPACES, MATERIAL_IMPORT_MODES } from "../Material/MaterialConstants.js";
