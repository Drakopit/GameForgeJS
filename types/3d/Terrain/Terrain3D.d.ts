/** The scene node type of a terrain (`SceneNodeTypes`). */
export const TERRAIN_NODE_TYPE: "Terrain3D";
/** The component on that node that holds the terrain's settings (`node.components.Terrain`). */
export const TERRAIN_COMPONENT: "Terrain";
/** Splat layers a terrain blends (one per channel of the splat map). */
export const TERRAIN_MAX_LAYERS: 4;
/**
 * @typedef {Object} TerrainHeights
 * @property {number} width - Samples along x.
 * @property {number} height - Samples along z.
 * @property {Float32Array} data - `width * height` samples, row by row from -z to +z, each row
 *   from -x to +x. A sample of 1 is `heightScale` world units high.
 */
/**
 * Finds the `Path3D` a terrain modifier names by node id: a function, a Map or a plain object
 * (id -> Path3D), or null (no paths: path modifiers change nothing).
 * @typedef {((id: string) => any) | Map<string, any> | Record<string, any> | null} TerrainPathResolver
 */
/**
 * @typedef {Object} TerrainHit
 * @property {number[]} point - World position on the surface.
 * @property {number[]} normal - World surface normal there (unit length).
 * @property {number} distance - World distance from the ray origin.
 * @property {number[]} uv - Terrain UV (0..1 over the whole terrain, v along +z).
 */
/**
 * A continuous height-field terrain (the canonical `Terrain3D` node, SC1-07): heights from a
 * resources.json `data` sidecar (a 16-bit grayscale PNG or raw Float32), split into square chunks
 * that are drawn and frustum-culled on their own, with a splat material of up to four layers
 * (`TerrainMaterial`, GGX + IBL like every `brdf: "ggx"` material).
 *
 * ```json
 * { "id": "valley", "type": "Terrain3D", "components": { "Terrain": {
 *     "heightmap": "valley_height", "size": [128, 128], "heightScale": 24,
 *     "layers": [{ "color": [0.3, 0.42, 0.18] }, { "color": [0.45, 0.4, 0.35], "roughness": 0.95 }],
 *     "splat": "valley_splat" } } }
 * ```
 *
 * Terrain space: the terrain is centred on its node, `size[0]` wide along x and `size[1]` deep
 * along z; sample (i, j) of a `w x h` map sits at x = -size[0]/2 + i/(w-1) size[0],
 * z = -size[1]/2 + j/(h-1) size[1], y = sample x heightScale. A PNG's top row is -z.
 * `HeightAt`, `NormalAt` and `Raycast` take world coordinates through the node's transform
 * (position, yaw and scale; a tilted terrain is treated as if it were not).
 *
 * Modifiers (SC2-04): `modifiers[]` is a non-destructive stack over the stored heights (see
 * `TerrainModifiers`; `flattenPath` flattens a road bed along a `Path3D` node). `heights` stays the
 * sculpted base a heightmap sidecar saves; `effectiveHeights` (base with the stack applied) is what
 * the chunks draw and what `HeightAt`, `NormalAt`, `Raycast` and the physics heightfield read.
 * `SetModifiers` / `UpdateModifiers` recompute it when a path or a parameter changes, refreshing
 * only the chunks that change.
 *
 * Between samples the surface is bilinear: `HeightAt` and `NormalAt` interpolate the four samples
 * around the point (normals from central differences), so they are continuous across cells and
 * chunks, and the drawn triangles (two per cell) stay within the bilinear patch's twist of it.
 *
 * @example
 * const terrain = Terrain3D.FromData(assets.GetData("valley_height"), { size: [128, 128], heightScale: 24 });
 * for (const mesh of terrain.meshes) scene.Add(mesh);
 * const y = terrain.HeightAt(player.x, player.z);
 */
export class Terrain3D {
    /** The `Terrain` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "Terrain";
        fields: readonly any[];
    }>;
    /** A `Terrain` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * Heights from a `data` resource as `GetData` gives it: a decoded PNG (`{ width, height,
     * channels, bitDepth, data }`, the first channel, scaled to 0..1), raw Float32 little-endian
     * bytes (an `ArrayBuffer` of a square map), a `Float32Array` (square) or `TerrainHeights`.
     * @param {any} source
     * @returns {TerrainHeights}
     */
    static Heights(source: any): TerrainHeights;
    /**
     * A terrain from `GetData` values (see `Heights`) and `Terrain` component settings.
     * @param {any} heights - The heightmap, or null for a flat `resolution`² terrain.
     * @param {Record<string, any>} [settings] - `Terrain` component values (and `transform`, `splat`
     *   as decoded weights, `textures` as layer textures).
     */
    static FromData(heights: any, settings?: Record<string, any>): Terrain3D;
    /**
     * @param {Object} [options]
     * @param {any} [options.heights] - See `Heights`; null: flat.
     * @param {number[]} [options.size]
     * @param {number} [options.heightScale]
     * @param {number} [options.resolution] - Samples per side when flat.
     * @param {number} [options.chunkSize] - Cells per chunk side.
     * @param {any} [options.splat] - Decoded RGBA PNG weights (`GetData` of a PNG), or null.
     * @param {Object[]} [options.layers]
     * @param {(any|null)[]} [options.textures] - Texture per layer (resolved from `layers[i].texture`).
     * @param {Object[]} [options.layerMaps] - AAA-05: per layer `{ normal, packed, roughness, ao, height }`
     *   Textures (resolved from `layers[i].normalMap` etc.).
     * @param {number} [options.heightBlend] - AAA-05 (see the schema).
     * @param {string} [options.antiTiling] - AAA-05 (see the schema).
     * @param {number} [options.hexScale] - AAA-05 (see the schema).
     * @param {number[]} [options.detailFade] - AAA-05 (see the schema).
     * @param {number} [options.triplanarSharpness] - AAA-05 (see the schema).
     * @param {number} [options.layerAnisotropy] - AAA-05 (see the schema).
     * @param {boolean} [options.castShadow]
     * @param {boolean} [options.receiveShadow]
     * @param {Transform3D} [options.transform] - The node's transform (shared by every chunk).
     * @param {Object[]} [options.modifiers] - The modifier stack (see `SetModifiers`).
     * @param {TerrainPathResolver} [options.paths] - Finds the `Path3D` a modifier names.
     * @param {any} [options.puddleMask] - ENG-02: the puddle mask Texture (resolved from `puddleMask`).
     * @param {string} [options.name]
     */
    constructor({ heights, splat, textures, layerMaps, puddleMask, transform, name, paths, ...values }?: {
        heights?: any;
        size?: number[];
        heightScale?: number;
        resolution?: number;
        chunkSize?: number;
        splat?: any;
        layers?: any[];
        textures?: (any | null)[];
        layerMaps?: any[];
        heightBlend?: number;
        antiTiling?: string;
        hexScale?: number;
        detailFade?: number[];
        triplanarSharpness?: number;
        layerAnisotropy?: number;
        castShadow?: boolean;
        receiveShadow?: boolean;
        transform?: Transform3D;
        modifiers?: any[];
        paths?: TerrainPathResolver;
        puddleMask?: any;
        name?: string;
    });
    name: string;
    size: number[];
    heightScale: any;
    chunkSize: number;
    width: number;
    depth: number;
    /** The stored (sculpted) samples, what a heightmap sidecar saves (owned: `SetHeights` copies into it). */
    heights: Float32Array<ArrayBuffer>;
    /**
     * The samples of the surface: `heights` with the `modifiers` applied (the same array when
     * no modifier changes anything). Drawing, `HeightAt`, `NormalAt`, `Raycast` and physics read it.
     */
    effectiveHeights: Float32Array<ArrayBuffer>;
    transform: Transform3D;
    material: TerrainMaterial;
    /** AAA-10: the wet band's settings (null: off), see `SetWetBand`. */
    wetBand: {
        width: number;
        height: number;
        darken: number;
        roughness: number;
        breakup: number;
    };
    /** AAA-10: the ids of the water nodes the wet band follows (empty: all). */
    wetSources: any;
    weights: Float32Array<ArrayBuffer>;
    /**
     * AAA-05: the layer weights per sample with the layers' `rules` applied over the painted
     * `weights` (normalised; the same array as `weights` when no layer has rules). What
     * `Grass3D`'s `layer` reads. The GPU applies the same rules per pixel (and the height
     * blend, which needs the height maps: the CPU weights do not include it).
     * @type {Float32Array}
     */
    layerWeights: Float32Array;
    /** @type {{ mesh: Mesh, i0: number, j0: number, i1: number, j1: number }[]} */
    chunks: {
        mesh: Mesh;
        i0: number;
        j0: number;
        i1: number;
        j1: number;
    }[];
    /** One mesh per chunk, in row order (-z first). */
    meshes: Mesh[];
    /** World distance between samples along x and z. */
    get cellSize(): number[];
    /** The lowest and highest sample, in terrain-space units (`heightScale` applied). */
    get range(): number[];
    /** Sample (i, j), clamped to the map. */
    Sample(i: any, j: any): number;
    /**
     * Replaces stored samples and refreshes only the chunks they touch (positions and normals in
     * place, one buffer update per chunk on the next draw). The modifiers apply over the new
     * samples (a sculpted bump under a flattened road stays flat).
     * @param {ArrayLike<number>} values - All `width * depth` samples (a sculpting tool's copy).
     * @param {{ i0: number, j0: number, i1: number, j1: number }} [region] - The samples that changed
     *   (inclusive); all of them when left out.
     * @returns {number} How many chunks were refreshed.
     */
    SetHeights(values: ArrayLike<number>, region?: {
        i0: number;
        j0: number;
        i1: number;
        j1: number;
    }): number;
    /**
     * AAA-10: bakes the wet band along the given water (`Water3D`, `River3D`, `Waterfall3D`: anything
     * with `WaterDistance(x, y, z, reach)`) into each chunk's `wetDistances` (one float per vertex:
     * the larger of the planar distance outside the water's edge and the height above its level
     * scaled by `wetBand / wetBandHeight`, the nearest water winning), and gives the material its
     * `wetBand`, so the renderer draws GF_WET_BAND. Without a band (`wetBand` 0) or water it
     * removes them: the terrain draws as before. Called by the scene once every node is built and
     * again (per chunk) when the heights change.
     * @param {any[]} [sources] - The water; the last list when left out.
     * @returns {number} How many vertices are within the band's reach.
     */
    SetWetBand(sources?: any[]): number;
    /** The modifier stack, resolved (unknown types dropped), in order. @returns {Record<string, any>[]} */
    get modifiers(): Record<string, any>[];
    /**
     * Replaces the modifier stack (`components.Terrain.modifiers`). Only the entries that changed
     * (values, path, or either node's placement) are re-evaluated, the surface is recomputed under
     * their old and new coverage, and only the chunks whose drawn samples (or normals) differ are
     * refreshed. The stored `heights` are never written.
     * @param {Object[]} modifiers - Entries like `{ type: "flattenPath", path: "road", width: 0, falloff: 4, offset: 0 }`.
     * @param {{ paths?: TerrainPathResolver }} [options] - A new path resolver (the scene's nodes).
     * @returns {number} How many chunks were refreshed.
     */
    SetModifiers(modifiers: any[], { paths }?: {
        paths?: TerrainPathResolver;
    }): number;
    /**
     * Re-evaluates the modifiers against their paths (a path was edited or moved, or the terrain
     * moved) and refreshes only the chunks of the ones that changed.
     * @returns {number} How many chunks were refreshed.
     */
    UpdateModifiers(): number;
    /**
     * Replaces the splat weights and refreshes the vertex colours of only the chunks they touch
     * (one buffer update per chunk on the next draw): a splat painting tool's live view.
     * @param {any} splat - Decoded RGBA weights like the constructor's `splat` (`GetData` of a PNG:
     *   `{ width, height, channels, bitDepth, data }`), or null for layer 0 everywhere. A map of the
     *   terrain's own size is copied sample for sample; any other size is resampled whole.
     * @param {{ i0: number, j0: number, i1: number, j1: number }} [region] - The samples that changed
     *   (inclusive, a map of the terrain's size only); all of them when left out.
     * @returns {number} How many chunks were refreshed.
     */
    SetWeights(splat: any, region?: {
        i0: number;
        j0: number;
        i1: number;
        j1: number;
    }): number;
    /**
     * AAA-05: the four layer weights at world x, z (bilinear between samples of `layerWeights`: the
     * painted weights with the layers' rules, normalised). Without rules, the painted weights normalised.
     * @param {number} x
     * @param {number} z
     * @returns {number[]}
     */
    LayerWeightsAt(x: number, z: number): number[];
    /** Bilinear terrain-space height at terrain-space x, z (clamped to the edges). */
    LocalHeightAt(lx: any, lz: any): number;
    /** Bilinear terrain-space normal (unit) at terrain-space x, z. */
    LocalNormalAt(lx: any, lz: any): number[];
    /**
     * Terrain-space x, z of a world x, z (the inverse of the node transform; a sculpting tool's
     * brush centre). Sample (i, j) is at x = -size[0]/2 + i * cellSize[0], z = -size[1]/2 + j * cellSize[1].
     * @param {number} x
     * @param {number} z
     * @returns {number[]}
     */
    ToLocal(x: number, z: number): number[];
    /** Whether a world x, z is over the terrain. */
    Contains(x: any, z: any): boolean;
    /**
     * World height of the surface at world x, z (bilinear between samples; clamped to the edge
     * outside the terrain).
     * @param {number} x
     * @param {number} z
     */
    HeightAt(x: number, z: number): number;
    /**
     * World surface normal (unit) at world x, z: the bilinear blend of the four samples' normals.
     * @param {number} x
     * @param {number} z
     */
    NormalAt(x: number, z: number): number[];
    /**
     * The first point where a world ray meets the surface (the same bilinear surface as
     * `HeightAt`), or null. Marches half a cell at a time inside the terrain's box, then bisects.
     * A ray that starts below the surface, or enters the terrain's box below it, hits nothing.
     * Allocates only the hit it returns.
     * @param {number[]} origin - World ray origin.
     * @param {number[]} direction - World ray direction (any length).
     * @param {number} [maxDistance=Infinity] - World distance limit.
     * @returns {TerrainHit|null}
     */
    Raycast(origin: number[], direction: number[], maxDistance?: number): TerrainHit | null;
    #private;
}
export type TerrainHeights = {
    /**
     * - Samples along x.
     */
    width: number;
    /**
     * - Samples along z.
     */
    height: number;
    /**
     * - `width * height` samples, row by row from -z to +z, each row
     * from -x to +x. A sample of 1 is `heightScale` world units high.
     */
    data: Float32Array;
};
/**
 * Finds the `Path3D` a terrain modifier names by node id: a function, a Map or a plain object
 * (id -> Path3D), or null (no paths: path modifiers change nothing).
 */
export type TerrainPathResolver = ((id: string) => any) | Map<string, any> | Record<string, any> | null;
export type TerrainHit = {
    /**
     * - World position on the surface.
     */
    point: number[];
    /**
     * - World surface normal there (unit length).
     */
    normal: number[];
    /**
     * - World distance from the ray origin.
     */
    distance: number;
    /**
     * - Terrain UV (0..1 over the whole terrain, v along +z).
     */
    uv: number[];
};
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { TerrainMaterial } from "../Render3D/Material/TerrainMaterial.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
