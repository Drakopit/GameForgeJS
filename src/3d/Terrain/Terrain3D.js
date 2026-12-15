// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { TerrainMaterial, TERRAIN_ANTI_TILING } from "../Render3D/Material/TerrainMaterial.js";
import { TerrainLayerWeights } from "./TerrainLayers.js";
import { TERRAIN_MODIFIER_SCHEMAS, TerrainModifiers } from "./TerrainModifiers.js";
import { WetBandDistance, WetBandSettings } from "../Water/WaterFlow.js";
/** @import { TerrainModifierCoverage } from "./TerrainModifiers.js" */

/** The scene node type of a terrain (`SceneNodeTypes`). */
export const TERRAIN_NODE_TYPE = "Terrain3D";
/** The component on that node that holds the terrain's settings (`node.components.Terrain`). */
export const TERRAIN_COMPONENT = "Terrain";
/** Splat layers a terrain blends (one per channel of the splat map). */
export const TERRAIN_MAX_LAYERS = 4;

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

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
    static schema = Object.freeze({
        label: "Terrain",
        fields: Object.freeze([
            field({ key: "heightmap", type: "string", resource: "data", default: "", description: "resources.json `data` name of the heights: a 16-bit (or 8-bit) grayscale PNG, or raw Float32 little-endian samples (a square map). Empty: a flat terrain." }),
            field({ key: "size", type: "vec2", min: 1, step: 1, default: [64, 64], description: "World size along x and z, centred on the node." }),
            field({ key: "heightScale", type: "number", min: 0, step: 0.1, default: 16, description: "World height of a sample of 1 (a PNG's white)." }),
            field({ key: "resolution", type: "number", min: 2, max: 4097, step: 1, default: 129, description: "Samples per side of a flat terrain; a heightmap's own size wins." }),
            field({ key: "chunkSize", type: "number", min: 8, max: 255, step: 1, default: 64, description: "Cells per chunk side: each chunk is one draw, culled on its own." }),
            field({ key: "splat", type: "string", resource: "data", default: "", description: "resources.json `data` name of an RGBA PNG: the weight of layers 0-3 in its channels. Empty: layer 0 everywhere." }),
            field({ key: "layers", type: "json", default: [{ color: [0.3, 0.42, 0.18], roughness: 0.9, metallic: 0, texture: "", tiling: 4 }], description: "Up to four layers: `color` (linear RGB), `roughness`, `metallic`, `texture` (an images name, sRGB) repeated every `tiling` world units. Layered (AAA-05, opt-in): `name`; `normalMap`, `packedMap` (R AO, G roughness, B metallic, A height) or `roughnessMap` / `aoMap` / `heightMap` (images names, linear); `normalScale`; `triplanar` (slope in degrees from which the layer is projected on the three world axes); `rules`: `{ slope: [min, max] (degrees), height: [min, max] (terrain units), facing: { direction: [x, y, z], min }, noise: { scale, threshold, softness, seed }, softness: { slope, height, facing }, strength }` — a layer with rules covers the painted weights (and earlier layers) where they hold." }),
            field({ key: "castShadow", type: "boolean", default: true, description: "The terrain casts shadows." }),
            field({ key: "receiveShadow", type: "boolean", default: true, description: "Shadows fall on the terrain." }),
            field({ key: "heightBlend", type: "number", min: 0, max: 64, step: 0.5, default: 0, description: "AAA-05: sharpness of the transitions between layers by their height maps (0: linear weights; 8: a band of 1/8 of the height range)." }),
            field({ key: "antiTiling", type: "select", options: TERRAIN_ANTI_TILING, default: "none", description: "AAA-05: \"hex\" samples the layer maps with hex-tile stochastic tiling (three random offsets per tile, blended by height) so their repeats do not show." }),
            field({ key: "hexScale", type: "number", min: 0.05, max: 16, step: 0.05, default: 1, description: "AAA-05: hex tiles per map repeat (about)." }),
            field({ key: "detailFade", type: "vec2", min: 0, step: 1, default: [0, 0], unit: "m", description: "AAA-05: camera distance where the layer maps start and finish fading to their mean colour (end 0: off)." }),
            field({ key: "triplanarSharpness", type: "number", min: 1, max: 64, step: 0.5, default: 4, description: "AAA-05: exponent of the triplanar axis weights (higher: narrower blends between the projections)." }),
            field({ key: "layerAnisotropy", type: "number", min: 1, max: 16, step: 1, default: 1, description: "AAA-05: anisotropic filtering of a layered terrain's maps (1: off; sharper at grazing angles, costs fetches)." }),
            field({ key: "modifiers", type: "json", itemSchemas: TERRAIN_MODIFIER_SCHEMAS, default: [], description: "Non-destructive modifier stack over the stored heights, applied in order: `{ type: \"flattenPath\", path, width, falloff, offset, enabled }` flattens the terrain along a Path3D node (a road bed); `{ type: \"carveRiver\", path, depth, bank, bankSlope, enabled }` cuts a river's bed under a River (AAA-10). The heightmap keeps the sculpted heights." }),
            field({ key: "generator", type: "json", default: {}, description: "ED-06: the settings of an editor's terrain generator (seed, noise / stamp / path layers, erosion, layer-paint and mask rules) that wrote `heightmap`, `splat` and a Grass `mask`; drawing reads only those files." }),
            // ENG-02 / AAA-10: wetness (the TerrainMaterial's ggx wet film and puddles) and the wet band along the water.
            field({ key: "wetness", type: "range", min: 0, max: 1, step: 0.01, default: 0, description: "Wet film over the whole terrain (darker albedo, lower roughness; with a puddle mask, puddles). 0 = dry (no change)." }),
            field({ key: "puddleMask", type: "image", colorSpace: "linear", default: "", description: "Where puddles form when wet, red channel (1 = deepest; linear), over the terrain's UV (0..1 across the whole terrain)." }),
            field({ key: "puddleScale", type: "vec2", min: 0, step: 0.1, default: [1, 1], description: "Puddle mask repeats across the terrain." }),
            field({ key: "wetBand", type: "number", min: 0, max: 100, step: 0.1, default: 0, unit: "m", description: "AAA-10: width of a wet band along the water's edge (darker, glossier ground); 0 = off (no change)." }),
            field({ key: "wetBandHeight", type: "number", min: 0.01, max: 50, step: 0.05, default: 0.5, unit: "m", description: "AAA-10: height above the water level the band reaches (it counts as wetBand metres out)." }),
            field({ key: "wetDarken", type: "range", min: 0, max: 1, step: 0.01, default: 0.35, description: "AAA-10: how much the band darkens the albedo at full wetness." }),
            field({ key: "wetRoughness", type: "range", min: 0, max: 1, step: 0.01, default: 0.45, description: "AAA-10: the roughness the band moves the ground to at full wetness." }),
            field({ key: "wetBreakup", type: "number", min: 0, max: 20, step: 0.05, default: 0.6, unit: "m", description: "AAA-10: noise that breaks the band's edge (metres it moves in and out)." }),
            field({ key: "wetSources", type: "json", default: [], description: "AAA-10: ids of the water nodes (Water3D, River, Waterfall3D) the band follows; empty: every one in the scene." }),
        ]),
    });

    /** A `Terrain` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Terrain3D.schema.fields, values);
    }

    /**
     * Heights from a `data` resource as `GetData` gives it: a decoded PNG (`{ width, height,
     * channels, bitDepth, data }`, the first channel, scaled to 0..1), raw Float32 little-endian
     * bytes (an `ArrayBuffer` of a square map), a `Float32Array` (square) or `TerrainHeights`.
     * @param {any} source
     * @returns {TerrainHeights}
     */
    static Heights(source) {
        if (source && typeof source === "object" && "bitDepth" in source && "channels" in source) {
            const { width, height, channels, bitDepth } = source;
            const max = 2 ** bitDepth - 1;
            const data = new Float32Array(width * height);
            for (let index = 0; index < data.length; index++) data[index] = source.data[index * channels] / max;
            return Terrain3D.#Checked({ width, height, data });
        }
        if (source instanceof ArrayBuffer) {
            if (source.byteLength % 4) throw new RangeError(`Terrain3D: a raw heightmap is Float32 samples; ${source.byteLength} bytes is not a whole number of them.`);
            const view = new DataView(source);
            const data = new Float32Array(source.byteLength / 4);
            for (let index = 0; index < data.length; index++) data[index] = view.getFloat32(index * 4, true);
            return Terrain3D.#Square(data);
        }
        if (source instanceof Float32Array) return Terrain3D.#Square(source);
        if (source && source.data instanceof Float32Array) return Terrain3D.#Checked(source);
        throw new TypeError("Terrain3D: heights must be a decoded PNG, Float32 bytes, a Float32Array or { width, height, data }.");
    }

    static #Square(data) {
        const side = Math.round(Math.sqrt(data.length));
        if (side * side !== data.length) throw new RangeError(`Terrain3D: a raw heightmap must be square; ${data.length} samples is not.`);
        return Terrain3D.#Checked({ width: side, height: side, data });
    }

    static #Checked(heights) {
        const { width, height, data } = heights;
        if (!(Number.isInteger(width) && Number.isInteger(height) && width >= 2 && height >= 2)) throw new RangeError("Terrain3D: a heightmap needs at least 2 x 2 samples.");
        if (data.length !== width * height) throw new RangeError(`Terrain3D: ${data.length} samples for a ${width} x ${height} map.`);
        return { width, height, data };
    }

    /**
     * A terrain from `GetData` values (see `Heights`) and `Terrain` component settings.
     * @param {any} heights - The heightmap, or null for a flat `resolution`² terrain.
     * @param {Record<string, any>} [settings] - `Terrain` component values (and `transform`, `splat`
     *   as decoded weights, `textures` as layer textures).
     */
    static FromData(heights, settings = {}) {
        return new Terrain3D({ ...settings, heights });
    }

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
    constructor({ heights = null, splat = null, textures = [], layerMaps = [], puddleMask = null, transform = new Transform3D(), name = "Terrain", paths = null, ...values } = {}) {
        const settings = Terrain3D.Resolve(values);
        this.name = name;
        this.size = [Math.max(1e-6, Number(settings.size[0]) || 1), Math.max(1e-6, Number(settings.size[1]) || 1)];
        this.heightScale = settings.heightScale;
        this.chunkSize = Math.round(settings.chunkSize);
        const resolution = Math.round(settings.resolution);
        const source = heights === null || heights === undefined
            ? { width: resolution, height: resolution, data: new Float32Array(resolution * resolution) }
            : Terrain3D.Heights(heights);
        this.width = source.width;
        this.depth = source.height;
        /** The stored (sculpted) samples, what a heightmap sidecar saves (owned: `SetHeights` copies into it). */
        this.heights = new Float32Array(source.data);
        /**
         * The samples of the surface: `heights` with the `modifiers` applied (the same array when
         * no modifier changes anything). Drawing, `HeightAt`, `NormalAt`, `Raycast` and physics read it.
         */
        this.effectiveHeights = this.heights;
        this.transform = transform;
        this.#paths = paths;
        this.#SetStack(settings.modifiers);
        this.#Recompute(this.#Union(this.#coverages.map(entry => entry.coverage)));
        // ENG-02: wetness only when set (a dry terrain builds exactly the material it did before).
        const wet = settings.wetness > 0 || puddleMask ? { wetness: settings.wetness, puddleMask: puddleMask ?? null, puddleScale: [...settings.puddleScale] } : {};
        this.material = new TerrainMaterial({ name: `${name} material`, layers: settings.layers, textures, layerMaps,
            heightBlend: settings.heightBlend, antiTiling: settings.antiTiling, hexScale: settings.hexScale,
            detailFade: settings.detailFade, triplanarSharpness: settings.triplanarSharpness, anisotropy: settings.layerAnisotropy, ...wet });
        /** AAA-10: the wet band's settings (null: off), see `SetWetBand`. */
        this.wetBand = WetBandSettings(settings);
        /** AAA-10: the ids of the water nodes the wet band follows (empty: all). */
        this.wetSources = Array.isArray(settings.wetSources) ? settings.wetSources.filter(id => typeof id === "string") : [];
        this.weights = Terrain3D.#Weights(splat, this.width, this.depth);
        /**
         * AAA-05: the layer weights per sample with the layers' `rules` applied over the painted
         * `weights` (normalised; the same array as `weights` when no layer has rules). What
         * `Grass3D`'s `layer` reads. The GPU applies the same rules per pixel (and the height
         * blend, which needs the height maps: the CPU weights do not include it).
         * @type {Float32Array}
         */
        this.layerWeights = this.weights;
        this.#UpdateLayerWeights(null);
        /** @type {{ mesh: Mesh, i0: number, j0: number, i1: number, j1: number }[]} */
        this.chunks = [];
        for (let j0 = 0; j0 < this.depth - 1; j0 += this.chunkSize) {
            for (let i0 = 0; i0 < this.width - 1; i0 += this.chunkSize) {
                const i1 = Math.min(i0 + this.chunkSize, this.width - 1), j1 = Math.min(j0 + this.chunkSize, this.depth - 1);
                const geometry = this.#ChunkGeometry(i0, j0, i1, j1);
                const mesh = new Mesh({ name: `${name} chunk ${i0 / this.chunkSize},${j0 / this.chunkSize}`, geometry, material: this.material,
                    transform, castShadow: settings.castShadow, receiveShadow: settings.receiveShadow });
                this.chunks.push({ mesh, i0, j0, i1, j1 });
            }
        }
        /** One mesh per chunk, in row order (-z first). */
        this.meshes = this.chunks.map(chunk => chunk.mesh);
        this.#UpdateRange();
    }

    /** Splat weights per sample (RGBA, 0..1), bilinearly resampled from a decoded PNG. */
    static #Weights(splat, width, depth) {
        const weights = new Float32Array(width * depth * 4);
        if (!splat || !splat.data || !(splat.width >= 1 && splat.height >= 1)) {
            for (let index = 0; index < width * depth; index++) weights[index * 4] = 1;
            return weights;
        }
        const { channels = 4, bitDepth = 8 } = splat, max = 2 ** bitDepth - 1;
        const at = (x, y, c) => (c < channels ? splat.data[(y * splat.width + x) * channels + c] / max : 0);
        for (let j = 0; j < depth; j++) {
            const fy = depth > 1 ? (j / (depth - 1)) * (splat.height - 1) : 0;
            const y0 = Math.floor(fy), y1 = Math.min(y0 + 1, splat.height - 1), ty = fy - y0;
            for (let i = 0; i < width; i++) {
                const fx = width > 1 ? (i / (width - 1)) * (splat.width - 1) : 0;
                const x0 = Math.floor(fx), x1 = Math.min(x0 + 1, splat.width - 1), tx = fx - x0;
                for (let c = 0; c < 4; c++) {
                    const top = at(x0, y0, c) * (1 - tx) + at(x1, y0, c) * tx;
                    const bottom = at(x0, y1, c) * (1 - tx) + at(x1, y1, c) * tx;
                    weights[(j * width + i) * 4 + c] = top * (1 - ty) + bottom * ty;
                }
            }
        }
        return weights;
    }

    /** World distance between samples along x and z. */
    get cellSize() {
        return [this.size[0] / (this.width - 1), this.size[1] / (this.depth - 1)];
    }

    /** The lowest and highest sample, in terrain-space units (`heightScale` applied). */
    get range() {
        return [this.#min, this.#max];
    }

    #min = 0;
    #max = 0;

    #UpdateRange() {
        let min = Infinity, max = -Infinity;
        for (const value of this.effectiveHeights) { if (value < min) min = value; if (value > max) max = value; }
        this.#min = min * this.heightScale;
        this.#max = max * this.heightScale;
    }

    /** Sample (i, j), clamped to the map. */
    Sample(i, j) {
        const x = i < 0 ? 0 : i >= this.width ? this.width - 1 : i;
        const z = j < 0 ? 0 : j >= this.depth ? this.depth - 1 : j;
        return this.effectiveHeights[z * this.width + x];
    }

    /** Terrain-space normal at sample (i, j) from central differences (one-sided at the edges). */
    #SampleNormal(i, j, out, offset) {
        const dx = this.size[0] / (this.width - 1), dz = this.size[1] / (this.depth - 1);
        const left = Math.max(0, i - 1), right = Math.min(this.width - 1, i + 1);
        const back = Math.max(0, j - 1), front = Math.min(this.depth - 1, j + 1);
        const gx = ((this.Sample(right, j) - this.Sample(left, j)) * this.heightScale) / ((right - left) * dx);
        const gz = ((this.Sample(i, front) - this.Sample(i, back)) * this.heightScale) / ((front - back) * dz);
        const length = Math.hypot(gx, 1, gz);
        out[offset] = -gx / length; out[offset + 1] = 1 / length; out[offset + 2] = -gz / length;
    }

    #ChunkGeometry(i0, j0, i1, j1) {
        const columns = i1 - i0 + 1, rows = j1 - j0 + 1, count = columns * rows;
        const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
        const uvs = new Float32Array(count * 2), tangents = new Float32Array(count * 4), colors = new Float32Array(count * 4);
        const [dx, dz] = this.cellSize, x0 = -this.size[0] / 2, z0 = -this.size[1] / 2;
        let vertex = 0;
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++, vertex++) {
                positions[vertex * 3] = x0 + i * dx;
                positions[vertex * 3 + 1] = this.effectiveHeights[j * this.width + i] * this.heightScale;
                positions[vertex * 3 + 2] = z0 + j * dz;
                this.#SampleNormal(i, j, normals, vertex * 3);
                uvs[vertex * 2] = i / (this.width - 1);
                uvs[vertex * 2 + 1] = j / (this.depth - 1);
                tangents[vertex * 4] = 1; tangents[vertex * 4 + 3] = -1;
                colors.set(this.weights.subarray((j * this.width + i) * 4, (j * this.width + i) * 4 + 4), vertex * 4);
            }
        }
        const cells = (columns - 1) * (rows - 1);
        const indices = count > 65535 ? new Uint32Array(cells * 6) : new Uint16Array(cells * 6);
        let index = 0;
        for (let z = 0; z < rows - 1; z++) {
            for (let x = 0; x < columns - 1; x++) {
                const a = z * columns + x, b = a + 1, c = a + columns + 1, d = a + columns;
                indices[index++] = a; indices[index++] = c; indices[index++] = b;
                indices[index++] = a; indices[index++] = d; indices[index++] = c;
            }
        }
        return new Geometry3D(/** @type {any} */ ({ positions, normals, uvs, tangents, colors, indices }));
    }

    /**
     * Replaces stored samples and refreshes only the chunks they touch (positions and normals in
     * place, one buffer update per chunk on the next draw). The modifiers apply over the new
     * samples (a sculpted bump under a flattened road stays flat).
     * @param {ArrayLike<number>} values - All `width * depth` samples (a sculpting tool's copy).
     * @param {{ i0: number, j0: number, i1: number, j1: number }} [region] - The samples that changed
     *   (inclusive); all of them when left out.
     * @returns {number} How many chunks were refreshed.
     */
    SetHeights(values, region = null) {
        if (values.length !== this.heights.length) throw new RangeError(`Terrain3D.SetHeights: ${values.length} samples for a ${this.width} x ${this.depth} terrain.`);
        const r = region ?? { i0: 0, j0: 0, i1: this.width - 1, j1: this.depth - 1 };
        // Normals read the neighbours: one more sample around the region.
        const i0 = Math.max(0, Math.floor(r.i0) - 1), j0 = Math.max(0, Math.floor(r.j0) - 1);
        const i1 = Math.min(this.width - 1, Math.ceil(r.i1) + 1), j1 = Math.min(this.depth - 1, Math.ceil(r.j1) + 1);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.heights[j * this.width + i] = values[j * this.width + i];
        this.#Recompute({ i0, j0, i1, j1 });
        this.#UpdateLayerWeights({ i0: Math.max(0, i0 - 1), j0: Math.max(0, j0 - 1), i1: Math.min(this.width - 1, i1 + 1), j1: Math.min(this.depth - 1, j1 + 1) });
        return this.#Refresh(i0, j0, i1, j1);
    }

    /** Rewrites positions and normals of the chunks around samples i0..i1, j0..j1 (normals read one more sample). */
    #Refresh(i0, j0, i1, j1) {
        let refreshed = 0;
        for (const chunk of this.chunks) {
            if (chunk.i1 < i0 - 1 || chunk.i0 > i1 + 1 || chunk.j1 < j0 - 1 || chunk.j0 > j1 + 1) continue;
            this.#RefreshChunk(chunk, i0, j0, i1, j1);
            refreshed++;
        }
        this.#UpdateRange();
        return refreshed;
    }

    /** Rewrites one chunk's positions and normals around samples i0..i1, j0..j1. */
    #RefreshChunk(chunk, i0, j0, i1, j1) {
        const geometry = chunk.mesh.geometry, columns = chunk.i1 - chunk.i0 + 1;
        for (let j = Math.max(chunk.j0, j0 - 1); j <= Math.min(chunk.j1, j1 + 1); j++) {
            for (let i = Math.max(chunk.i0, i0 - 1); i <= Math.min(chunk.i1, i1 + 1); i++) {
                const vertex = (j - chunk.j0) * columns + (i - chunk.i0);
                geometry.positions[vertex * 3 + 1] = this.effectiveHeights[j * this.width + i] * this.heightScale;
                this.#SampleNormal(i, j, geometry.normals, vertex * 3);
            }
        }
        // AAA-10: the band's distances read the heights (height above the water).
        if (this.#wetSourceList.length && geometry.wetDistances) this.#ChunkWetDistances(chunk);
        geometry.MarkUpdated();
    }

    /* Wet band (AAA-10) ----------------------------------------------------------------------- */

    /** @type {{ WaterDistance(x: number, y: number, z: number, reach?: number): ({ edge: number, above: number } | null) }[]} */
    #wetSourceList = [];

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
    SetWetBand(sources = this.#wetSourceList) {
        this.#wetSourceList = this.wetBand ? (sources ?? []).filter(source => typeof source?.WaterDistance === "function") : [];
        let near = 0;
        for (const chunk of this.chunks) {
            const geometry = chunk.mesh.geometry;
            if (!this.#wetSourceList.length) {
                if (geometry.wetDistances) { geometry.wetDistances = null; geometry.MarkUpdated(); }
                continue;
            }
            near += this.#ChunkWetDistances(chunk);
            geometry.MarkUpdated();
        }
        this.material.wetBand = this.#wetSourceList.length ? this.wetBand : null;
        return near;
    }

    /** Fills one chunk's `wetDistances`; returns how many vertices are within reach. */
    #ChunkWetDistances(chunk) {
        const band = /** @type {{ width: number, height: number, breakup: number }} */ (this.wetBand);
        const geometry = chunk.mesh.geometry, count = geometry.vertexCount;
        if (!(geometry.wetDistances instanceof Float32Array) || geometry.wetDistances.length !== count) geometry.wetDistances = new Float32Array(count);
        const m = this.#Matrices().matrix, positions = geometry.positions, out = geometry.wetDistances;
        const reach = band.width + band.breakup + 1;
        let near = 0;
        for (let v = 0; v < count; v++) {
            const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
            const wx = m[0] * x + m[4] * y + m[8] * z + m[12], wy = m[1] * x + m[5] * y + m[9] * z + m[13], wz = m[2] * x + m[6] * y + m[10] * z + m[14];
            let best = Infinity;
            for (const source of this.#wetSourceList) best = Math.min(best, WetBandDistance(source.WaterDistance(wx, wy, wz, reach), band));
            if (best < reach) near++;
            out[v] = Math.min(1e4, Math.max(-1e4, best));
        }
        return near;
    }

    /* Modifiers ------------------------------------------------------------------------------ */

    /** @type {TerrainPathResolver} */
    #paths = null;
    /** @type {{ modifier: Record<string, any>, key: string, coverage: TerrainModifierCoverage|null }[]} */
    #coverages = [];

    /** The modifier stack, resolved (unknown types dropped), in order. @returns {Record<string, any>[]} */
    get modifiers() {
        return this.#coverages.map(entry => structuredClone(entry.modifier));
    }

    /** The `Path3D` a modifier's `path` names (an instance passes through). */
    #Path(reference) {
        if (reference && typeof reference === "object") return reference;
        const paths = this.#paths;
        if (!reference || !paths) return null;
        if (typeof paths === "function") return paths(reference) ?? null;
        if (paths instanceof Map) return paths.get(reference) ?? null;
        return paths[reference] ?? null;
    }

    /** What a modifier's coverage depends on: its values, its path and both placements. */
    #Key(modifier, path, inverse) {
        const placement = path?.transform?.GetMatrix ? Array.from(path.transform.GetMatrix()) : null;
        // AAA-10: a carved river's depths are part of what its coverage depends on.
        const river = modifier.type === "carveRiver" && path?.river ? [path.river.depth, path.river.depths] : null;
        return JSON.stringify([modifier, path ? path.ToJSON?.() ?? null : null, placement, Array.from(inverse), this.heightScale, ...(river ? [river] : [])]);
    }

    /** Replaces the stack (coverages computed for entries that changed); returns the samples that may differ. */
    #SetStack(modifiers) {
        const inverse = this.#Matrices().inverse;
        const before = this.#coverages;
        const resolved = (Array.isArray(modifiers) ? modifiers : []).map(value => TerrainModifiers.Resolve(value)).filter(value => value !== null);
        /** @type {(TerrainModifierCoverage|null)[]} */
        const changed = [];
        this.#coverages = resolved.map((modifier, index) => {
            const path = this.#Path(modifier.path);
            const key = this.#Key(modifier, path, inverse);
            const old = before[index];
            if (old && old.key === key) return old;
            const coverage = modifier.type === "flattenPath" ? TerrainModifiers.FlattenPath(this, modifier, path, inverse)
                : modifier.type === "carveRiver" ? TerrainModifiers.CarveRiver(this, modifier, path, inverse) : null;
            changed.push(old?.coverage ?? null, coverage);
            return { modifier, key, coverage };
        });
        for (const old of before.slice(resolved.length)) changed.push(old.coverage);
        return this.#Union(changed);
    }

    /** The box (inclusive sample indices) around coverages, or null. */
    #Union(coverages) {
        let box = null;
        for (const c of coverages) {
            if (!c) continue;
            box = box ? { i0: Math.min(box.i0, c.i0), j0: Math.min(box.j0, c.j0), i1: Math.max(box.i1, c.i1), j1: Math.max(box.j1, c.j1) } : { i0: c.i0, j0: c.j0, i1: c.i1, j1: c.j1 };
        }
        return box;
    }

    /**
     * Recomputes `effectiveHeights` over a region: the stored samples, then each modifier in order.
     * With `dirty`, adds the index of every chunk whose drawn samples (or normals) changed.
     * @param {{ i0: number, j0: number, i1: number, j1: number }|null} region
     * @param {Set<number>|null} [dirty]
     */
    #Recompute(region, dirty = null) {
        const active = this.#coverages.filter(entry => entry.coverage);
        const before = this.effectiveHeights;
        if (!active.length) {
            this.effectiveHeights = this.heights;
            if (dirty && region && before !== this.heights) this.#Compare(before, region, dirty);
            return;
        }
        if (this.effectiveHeights === this.heights) {
            // First active modifier: a separate surface, equal to the stored samples outside the coverages.
            this.effectiveHeights = new Float32Array(this.heights);
            region = this.#Union([region, ...active.map(entry => entry.coverage)]);
        }
        if (!region) return;
        const { i0, j0, i1, j1 } = region, w = this.width, span = i1 - i0 + 1;
        const old = dirty ? new Float32Array(span * (j1 - j0 + 1)) : null;
        for (let j = j0; j <= j1; j++) {
            if (old) old.set(this.effectiveHeights.subarray(j * w + i0, j * w + i1 + 1), (j - j0) * span);
            this.effectiveHeights.set(this.heights.subarray(j * w + i0, j * w + i1 + 1), j * w + i0);
        }
        for (const entry of active) TerrainModifiers.Apply(this.effectiveHeights, w, /** @type {TerrainModifierCoverage} */ (entry.coverage), region);
        if (old) this.#Compare(old, region, dirty, span);
    }

    /**
     * Marks the chunks around every sample of `region` whose value in `old` differs from the
     * surface now (a sample's normal reads its neighbours: the chunks within one sample of it).
     * `old` is the whole map, or (with `span`) the region alone, row by row.
     */
    #Compare(old, region, dirty, span = 0) {
        const { i0, j0, i1, j1 } = region, w = this.width, size = this.chunkSize;
        const across = Math.ceil((this.width - 1) / size), down = Math.ceil((this.depth - 1) / size);
        const now = this.effectiveHeights;
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                const previous = span ? old[(j - j0) * span + (i - i0)] : old[j * w + i];
                if (previous === now[j * w + i]) continue;
                // Chunk c holds samples c * size .. c * size + size.
                const c0 = Math.max(0, Math.ceil((i - 1 - size) / size)), c1 = Math.min(across - 1, Math.floor((i + 1) / size));
                const r0 = Math.max(0, Math.ceil((j - 1 - size) / size)), r1 = Math.min(down - 1, Math.floor((j + 1) / size));
                for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) dirty.add(r * across + c);
            }
        }
    }

    /**
     * Replaces the modifier stack (`components.Terrain.modifiers`). Only the entries that changed
     * (values, path, or either node's placement) are re-evaluated, the surface is recomputed under
     * their old and new coverage, and only the chunks whose drawn samples (or normals) differ are
     * refreshed. The stored `heights` are never written.
     * @param {Object[]} modifiers - Entries like `{ type: "flattenPath", path: "road", width: 0, falloff: 4, offset: 0 }`.
     * @param {{ paths?: TerrainPathResolver }} [options] - A new path resolver (the scene's nodes).
     * @returns {number} How many chunks were refreshed.
     */
    SetModifiers(modifiers, { paths } = {}) {
        if (paths !== undefined) this.#paths = paths;
        const region = this.#SetStack(modifiers);
        /** @type {Set<number>} */
        const dirty = new Set();
        this.#Recompute(region, dirty);
        for (const index of dirty) this.#RefreshChunk(this.chunks[index], 0, 0, this.width - 1, this.depth - 1);
        if (dirty.size) { this.#UpdateRange(); if (this.layerWeights !== this.weights) this.#UpdateLayerWeights(null); }
        return dirty.size;
    }

    /**
     * Re-evaluates the modifiers against their paths (a path was edited or moved, or the terrain
     * moved) and refreshes only the chunks of the ones that changed.
     * @returns {number} How many chunks were refreshed.
     */
    UpdateModifiers() {
        return this.SetModifiers(this.#coverages.map(entry => entry.modifier));
    }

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
    SetWeights(splat, region = null) {
        const same = splat?.data && splat.width === this.width && splat.height === this.depth;
        let r = { i0: 0, j0: 0, i1: this.width - 1, j1: this.depth - 1 };
        if (same && region) {
            r = { i0: Math.max(0, Math.floor(region.i0)), j0: Math.max(0, Math.floor(region.j0)),
                i1: Math.min(this.width - 1, Math.ceil(region.i1)), j1: Math.min(this.depth - 1, Math.ceil(region.j1)) };
            const { channels = 4, bitDepth = 8 } = splat, max = 2 ** bitDepth - 1;
            for (let j = r.j0; j <= r.j1; j++) {
                for (let i = r.i0; i <= r.i1; i++) {
                    const index = j * this.width + i;
                    for (let c = 0; c < 4; c++) this.weights[index * 4 + c] = c < channels ? splat.data[index * channels + c] / max : 0;
                }
            }
        } else {
            this.weights.set(Terrain3D.#Weights(splat, this.width, this.depth));
        }
        this.#UpdateLayerWeights(r);
        let refreshed = 0;
        for (const chunk of this.chunks) {
            if (chunk.i1 < r.i0 || chunk.i0 > r.i1 || chunk.j1 < r.j0 || chunk.j0 > r.j1) continue;
            const geometry = chunk.mesh.geometry, columns = chunk.i1 - chunk.i0 + 1;
            for (let j = Math.max(chunk.j0, r.j0); j <= Math.min(chunk.j1, r.j1); j++) {
                for (let i = Math.max(chunk.i0, r.i0); i <= Math.min(chunk.i1, r.i1); i++) {
                    const sample = (j * this.width + i) * 4;
                    geometry.colors.set(this.weights.subarray(sample, sample + 4), ((j - chunk.j0) * columns + (i - chunk.i0)) * 4);
                }
            }
            geometry.MarkUpdated();
            refreshed++;
        }
        return refreshed;
    }

    /**
     * AAA-05: recomputes `layerWeights` over a region of samples (all of them with null) when a
     * layer has rules: the painted weights with the rules at each sample's height, normal and
     * world position (`TerrainLayers.js`, the CPU form of the GPU rules).
     * @param {{ i0: number, j0: number, i1: number, j1: number }|null} region
     */
    #UpdateLayerWeights(region) {
        if (!this.material.hasLayerRules) { this.layerWeights = this.weights; return; }
        if (this.layerWeights === this.weights) { this.layerWeights = new Float32Array(this.weights.length); region = null; }
        const { i0, j0, i1, j1 } = region ?? { i0: 0, j0: 0, i1: this.width - 1, j1: this.depth - 1 };
        const rules = this.material.layerRules, matrix = this.#Matrices().matrix;
        const [dx, dz] = this.cellSize, x0 = -this.size[0] / 2, z0 = -this.size[1] / 2;
        const local = new Float32Array(3), world = [0, 0, 0], weights = new Float32Array(4);
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                const index = j * this.width + i, lx = x0 + i * dx, lz = z0 + j * dz;
                this.#SampleNormal(i, j, local, 0);
                // World normal through the node's rotation (and uniform scale), as the vertex stage does.
                for (let k = 0; k < 3; k++) world[k] = matrix[k] * local[0] + matrix[4 + k] * local[1] + matrix[8 + k] * local[2];
                const length = Math.hypot(world[0], world[1], world[2]) || 1;
                for (let k = 0; k < 3; k++) world[k] /= length;
                const wx = matrix[0] * lx + matrix[8] * lz + matrix[12], wz = matrix[2] * lx + matrix[10] * lz + matrix[14];
                weights.set(this.weights.subarray(index * 4, index * 4 + 4));
                TerrainLayerWeights(weights, rules, world, this.effectiveHeights[index] * this.heightScale, wx, wz);
                this.layerWeights.set(weights, index * 4);
            }
        }
    }

    /**
     * AAA-05: the four layer weights at world x, z (bilinear between samples of `layerWeights`: the
     * painted weights with the layers' rules, normalised). Without rules, the painted weights normalised.
     * @param {number} x
     * @param {number} z
     * @returns {number[]}
     */
    LayerWeightsAt(x, z) {
        const inverse = this.#Matrices().inverse;
        this.#Cell(inverse[0] * x + inverse[8] * z + inverse[12], inverse[2] * x + inverse[10] * z + inverse[14]);
        const i = this.#cellI, j = this.#cellJ, tx = this.#cellTx, tz = this.#cellTz;
        const w = this.width, data = this.layerWeights, out = [0, 0, 0, 0];
        const corner = (a, b, f) => { for (let c = 0; c < 4; c++) out[c] += data[(b * w + a) * 4 + c] * f; };
        corner(i, j, (1 - tx) * (1 - tz)); corner(i + 1, j, tx * (1 - tz)); corner(i, j + 1, (1 - tx) * tz); corner(i + 1, j + 1, tx * tz);
        const total = out[0] + out[1] + out[2] + out[3];
        return total > 1e-6 ? out.map(value => value / total) : [1, 0, 0, 0];
    }

    /* Queries ------------------------------------------------------------------------------- */

    /**
     * The node's world matrix and its inverse (recomputed per call: the node may move). The
     * returned object and both matrices are scratch this terrain owns.
     */
    #Matrices() {
        const matrix = this.transform.GetMatrix(this.#matrix);
        if (!Mat4.invert(this.#inverse, matrix)) Mat4.identity(this.#inverse);
        return this.#matrices;
    }

    #matrix = Mat4.create();
    #inverse = Mat4.create();
    #matrices = { matrix: this.#matrix, inverse: this.#inverse };

    /** Terrain-space x, z of a world x, z. */
    #ToLocal(x, z, inverse) {
        return [inverse[0] * x + inverse[8] * z + inverse[12], inverse[2] * x + inverse[10] * z + inverse[14]];
    }

    // Scratch results of the queries below: plain numbers, so a query allocates nothing.
    #cellI = 0;
    #cellJ = 0;
    #cellTx = 0;
    #cellTz = 0;
    #normalX = 0;
    #normalY = 0;
    #normalZ = 0;
    /** The four corner normals of `LocalNormalAt` (float32, as `#SampleNormal` stores them). */
    #corners = new Float32Array(12);

    /** Fractional sample coordinates (clamped) of a terrain-space x, z, into `#cellI/J/Tx/Tz`. */
    #Cell(lx, lz) {
        const fx = Math.min(this.width - 1, Math.max(0, ((lx + this.size[0] / 2) / this.size[0]) * (this.width - 1)));
        const fz = Math.min(this.depth - 1, Math.max(0, ((lz + this.size[1] / 2) / this.size[1]) * (this.depth - 1)));
        const i = Math.min(this.width - 2, Math.floor(fx)), j = Math.min(this.depth - 2, Math.floor(fz));
        this.#cellI = i; this.#cellJ = j; this.#cellTx = fx - i; this.#cellTz = fz - j;
    }

    /** Bilinear terrain-space height at terrain-space x, z (clamped to the edges). */
    LocalHeightAt(lx, lz) {
        this.#Cell(lx, lz);
        const i = this.#cellI, j = this.#cellJ, tx = this.#cellTx, tz = this.#cellTz;
        const w = this.width, h = this.effectiveHeights;
        const a = h[j * w + i], b = h[j * w + i + 1], c = h[(j + 1) * w + i], d = h[(j + 1) * w + i + 1];
        return ((a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz) * this.heightScale;
    }

    /** Bilinear terrain-space normal (unit) at terrain-space x, z. */
    LocalNormalAt(lx, lz) {
        this.#LocalNormal(lx, lz);
        return [this.#normalX, this.#normalY, this.#normalZ];
    }

    /** `LocalNormalAt` into `#normalX/Y/Z`. */
    #LocalNormal(lx, lz) {
        this.#Cell(lx, lz);
        const i = this.#cellI, j = this.#cellJ, tx = this.#cellTx, tz = this.#cellTz;
        const corners = this.#corners;
        this.#SampleNormal(i, j, corners, 0); this.#SampleNormal(i + 1, j, corners, 3);
        this.#SampleNormal(i, j + 1, corners, 6); this.#SampleNormal(i + 1, j + 1, corners, 9);
        const x = (corners[0] * (1 - tx) + corners[3] * tx) * (1 - tz) + (corners[6] * (1 - tx) + corners[9] * tx) * tz;
        const y = (corners[1] * (1 - tx) + corners[4] * tx) * (1 - tz) + (corners[7] * (1 - tx) + corners[10] * tx) * tz;
        const z = (corners[2] * (1 - tx) + corners[5] * tx) * (1 - tz) + (corners[8] * (1 - tx) + corners[11] * tx) * tz;
        const length = Math.hypot(x, y, z) || 1;
        this.#normalX = x / length; this.#normalY = y / length; this.#normalZ = z / length;
    }

    /**
     * Terrain-space x, z of a world x, z (the inverse of the node transform; a sculpting tool's
     * brush centre). Sample (i, j) is at x = -size[0]/2 + i * cellSize[0], z = -size[1]/2 + j * cellSize[1].
     * @param {number} x
     * @param {number} z
     * @returns {number[]}
     */
    ToLocal(x, z) {
        return this.#ToLocal(x, z, this.#Matrices().inverse);
    }

    /** Whether a world x, z is over the terrain. */
    Contains(x, z) {
        const inverse = this.#Matrices().inverse;
        const lx = inverse[0] * x + inverse[8] * z + inverse[12], lz = inverse[2] * x + inverse[10] * z + inverse[14];
        return Math.abs(lx) <= this.size[0] / 2 && Math.abs(lz) <= this.size[1] / 2;
    }

    /**
     * World height of the surface at world x, z (bilinear between samples; clamped to the edge
     * outside the terrain).
     * @param {number} x
     * @param {number} z
     */
    HeightAt(x, z) {
        const { matrix, inverse } = this.#Matrices();
        const lx = inverse[0] * x + inverse[8] * z + inverse[12], lz = inverse[2] * x + inverse[10] * z + inverse[14];
        const y = this.LocalHeightAt(lx, lz);
        return matrix[1] * lx + matrix[5] * y + matrix[9] * lz + matrix[13];
    }

    /**
     * World surface normal (unit) at world x, z: the bilinear blend of the four samples' normals.
     * @param {number} x
     * @param {number} z
     */
    NormalAt(x, z) {
        this.#WorldNormal(x, z);
        return [this.#normalX, this.#normalY, this.#normalZ];
    }

    /** `NormalAt` into `#normalX/Y/Z`. */
    #WorldNormal(x, z) {
        const inverse = this.#Matrices().inverse;
        this.#LocalNormal(inverse[0] * x + inverse[8] * z + inverse[12], inverse[2] * x + inverse[10] * z + inverse[14]);
        const nx = this.#normalX, ny = this.#normalY, nz = this.#normalZ;
        // Normals transform by the inverse transpose.
        const wx = inverse[0] * nx + inverse[1] * ny + inverse[2] * nz;
        const wy = inverse[4] * nx + inverse[5] * ny + inverse[6] * nz;
        const wz = inverse[8] * nx + inverse[9] * ny + inverse[10] * nz;
        const length = Math.hypot(wx, wy, wz) || 1;
        this.#normalX = wx / length; this.#normalY = wy / length; this.#normalZ = wz / length;
    }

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
    Raycast(origin, direction, maxDistance = Infinity) {
        const { matrix, inverse } = this.#Matrices();
        const x = origin[0], y = origin[1], z = origin[2], u = direction[0], v = direction[1], w = direction[2];
        const ox = inverse[0] * x + inverse[4] * y + inverse[8] * z + inverse[12];
        const oy = inverse[1] * x + inverse[5] * y + inverse[9] * z + inverse[13];
        const oz = inverse[2] * x + inverse[6] * y + inverse[10] * z + inverse[14];
        const dx = inverse[0] * u + inverse[4] * v + inverse[8] * w;
        const dy = inverse[1] * u + inverse[5] * v + inverse[9] * w;
        const dz = inverse[2] * u + inverse[6] * v + inverse[10] * w;
        const worldLength = Math.hypot(u, v, w);
        if (!(worldLength > 0)) return null;
        // Parameter t runs along the local direction; world distance = t * worldLength.
        let enter = 0, exit = maxDistance / worldLength;
        for (let axis = 0; axis < 3; axis++) {
            const o = axis === 0 ? ox : axis === 1 ? oy : oz, d = axis === 0 ? dx : axis === 1 ? dy : dz;
            const low = axis === 0 ? -this.size[0] / 2 : axis === 1 ? this.#min - 1e-6 : -this.size[1] / 2;
            const high = axis === 0 ? this.size[0] / 2 : axis === 1 ? this.#max + 1e-6 : this.size[1] / 2;
            if (Math.abs(d) < 1e-12) {
                if (o < low || o > high) return null;
                continue;
            }
            const a = (low - o) / d, b = (high - o) / d;
            enter = Math.max(enter, a > b ? b : a);
            exit = Math.min(exit, a > b ? a : b);
            if (enter > exit) return null;
        }
        // Entering the terrain's box under the surface (from below, or through a side under an
        // edge): the ray is under the terrain and hits nothing.
        const entry = this.#Above(enter, ox, oy, oz, dx, dy, dz);
        if (entry < 0 || (entry === 0 && enter === 0)) return null;
        if (entry === 0) return this.#Hit(enter, ox, oz, dx, dz, matrix, worldLength);
        const horizontal = Math.hypot(dx, dz);
        const cell = Math.min(this.size[0] / (this.width - 1), this.size[1] / (this.depth - 1));
        const step = horizontal > 1e-12 ? (0.5 * cell) / horizontal : exit - enter;
        let previous = enter;
        for (let t = Math.min(exit, enter + step); ; t = Math.min(exit, t + step)) {
            if (this.#Above(t, ox, oy, oz, dx, dy, dz) <= 0) {
                let low = previous, high = t;
                for (let iteration = 0; iteration < 48; iteration++) {
                    const middle = (low + high) / 2;
                    if (this.#Above(middle, ox, oy, oz, dx, dy, dz) > 0) low = middle; else high = middle;
                }
                return this.#Hit(high, ox, oz, dx, dz, matrix, worldLength);
            }
            if (t >= exit) return null;
            previous = t;
        }
    }

    /** Terrain-space height of the ray point at t above the surface below it (negative under it). */
    #Above(t, ox, oy, oz, dx, dy, dz) {
        return oy + dy * t - this.LocalHeightAt(ox + dx * t, oz + dz * t);
    }

    #Hit(t, ox, oz, dx, dz, matrix, worldLength) {
        const lx = ox + dx * t, lz = oz + dz * t, ly = this.LocalHeightAt(lx, lz);
        const px = matrix[0] * lx + matrix[4] * ly + matrix[8] * lz + matrix[12];
        const py = matrix[1] * lx + matrix[5] * ly + matrix[9] * lz + matrix[13];
        const pz = matrix[2] * lx + matrix[6] * ly + matrix[10] * lz + matrix[14];
        this.#WorldNormal(px, pz);
        return {
            point: [px, py, pz],
            normal: [this.#normalX, this.#normalY, this.#normalZ],
            distance: t * worldLength,
            uv: [(lx + this.size[0] / 2) / this.size[0], (lz + this.size[1] / 2) / this.size[1]],
        };
    }
}
