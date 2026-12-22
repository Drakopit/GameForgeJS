// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
import { InstancedMesh } from "../Render3D/Mesh/InstancedMesh.js";
import { MaxScale } from "../Render3D/Mesh/InstanceCulling.js";
import { FoliageMaterial } from "../Render3D/Material/FoliageMaterial.js";
import { GRASS_INTERACTORS } from "../Render3D/Shader/FoliageVariant.js";
import { BRDF_MODELS } from "../Render3D/Shader/PbrVariant.js";
import { Scatter3D } from "../Scatter/Scatter3D.js";
import { Texture } from "../Render3D/Texture/Texture.js";
/** @import { Terrain3D } from "../Terrain/Terrain3D.js" */
/** @import { Transform3D } from "../Render3D/Core/Transform3D.js" */

/** The component of a `Terrain3D` node that grows grass on it (`node.components.Grass`). */
export const GRASS_COMPONENT = "Grass";
/** Spheres the blades bend away from at most (the first ones of `interactors`). */
export const GRASS_MAX_INTERACTORS = GRASS_INTERACTORS;

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

/**
 * A sphere the blades bend away from: a fixed world `position`, or a `transform` (a Transform3D,
 * read every frame; the manifest resolves `node` ids to their node's transform), and a `radius`.
 * @typedef {{ position?: number[], transform?: Transform3D|null, node?: string, radius?: number }} GrassInteractor
 */

/**
 * Blade geometries by segment count: a tapered, slightly curved blade 1 wide at the root and 1
 * high (object units), facing +z; `segments` rows of two vertices and a tip.
 * @type {Map<number, Geometry3D>}
 */
const BLADES = new Map();

/** A seeded generator (mulberry32): the same seed and chunk always give the same blades. */
function Random(seed) {
    let state = seed >>> 0;
    const next = () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    /** Skips `count` values (the state only steps by a constant), as `count` calls would. */
    next.Skip = (/** @type {number} */ count) => { state = (state + Math.imul(0x6d2b79f5, count)) >>> 0; };
    return next;
}

/** One chunk of blades: an InstancedMesh drawn with the first `count` of its blades (sorted by rank). */
class GrassChunk extends InstancedMesh {
    /** @param {any} options */
    constructor(options) {
        super(options);
        /** @type {Grass3D|null} The field that selects this chunk's count and detail each frame (the renderer calls it). */
        this.grass = null;
        /** The blades' ranks, ascending: blade i is drawn while the density at the chunk is above ranks[i]. */
        this.ranks = new Float32Array(0);
        /** Mesh-space AABB of every blade, grown by how far wind, interaction and LOD can move them. */
        this.fixedBounds = { x: 0, y: 0, z: 0, ex: 0, ey: 0, ez: 0 };
        /** World bounding sphere of the chunk (x, y, z, r), refreshed by `Select`. */
        this.sphere = new Float64Array(4);
        /** Whether the chunk draws the coarse blade (hysteresis state). */
        this.coarse = false;
    }

    /** The bounds of all the blades, whatever `count` this frame draws (count changes do not re-upload). */
    GetLocalBounds() {
        return this.count ? this.fixedBounds : null;
    }
}

/**
 * Mass grass over a `Terrain3D` (AAA-04): chunked instanced blades (the `Grass` component of a
 * Terrain3D node). Each chunk is one `InstancedMesh` of a `FoliageMaterial` drawn with the GF_GRASS
 * variant, so it is culled against every pass's frustum by its bounds (per-chunk culling), lit,
 * shadowed, fogged and occluded (G7) like any mesh, and moves in the scene's wind.
 *
 * ```json
 * { "id": "meadow", "type": "Terrain3D", "components": {
 *     "Terrain": { "size": [128, 128], "splat": "meadow_splat" },
 *     "Grass": { "density": 80, "layer": 0, "height": [0.3, 0.6], "interactors": [{ "node": "player", "radius": 0.6 }] } } }
 * ```
 *
 * - **Placement**: a jittered grid of `density` blades per square metre (terrain space), kept
 *   where the terrain's splat `layer` (−1: everywhere) times the optional `mask` (a grayscale
 *   `data` PNG over the terrain) allows, outside `exclude[]` (the Scatter3D areas: roads, paths).
 *   Each blade gets a random height, width, facing, lean and a rank; the colour of the terrain
 *   under it (its splat layers' colours; a textured layer's colour times its texture's average,
 *   re-read when the texture loads or changes) is blended in at the root.
 * - **Distance LOD**, CPU per chunk + GPU per blade: beyond `lodDistance` the kept density falls as
 *   (lodDistance / d)²; the blades of a chunk are sorted by rank, so a chunk draws only the first
 *   ones its nearest point can need, and in the vertex stage a blade past the density at its own
 *   distance shrinks away (no popping) while the kept ones widen to keep the coverage (up to
 *   `maxWiden`, and never thinner than a pixel). From `fadeStart` to `fadeEnd` the grass fades out
 *   as a dither over the blades: the kept density goes on down to 0 by rank (each blade's rank is
 *   its threshold), so there is no per-pixel pattern to crawl when the camera moves. Chunks beyond
 *   `detailDistance` draw a one-triangle blade.
 * - **Colour**: `color` at the root to `tipColor` at the tip, a per-blade `colorVariation`, the
 *   terrain colour over the bottom `rootBlend` of the blade; the shading normal leans to world up by
 *   `normalUp` (soft, ground-like light at a distance).
 * - **Interaction**: blades bend away from up to `GRASS_MAX_INTERACTORS` spheres (`interactors`).
 *
 * The renderer calls `Select` once per frame for the main camera (see `stats`).
 *
 * @example
 * const grass = new Grass3D({ terrain, density: 80, interactors: [{ transform: player.transform, radius: 0.6 }] });
 * for (const mesh of grass.meshes) scene.Add(mesh);
 */
export class Grass3D {
    /** The `Grass` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Grass",
        fields: Object.freeze([
            field({ key: "density", type: "number", min: 0, max: 2000, step: 1, default: 64, unit: "1/m²", description: "Blades per square metre where the mask is full." }),
            field({ key: "layer", type: "number", min: -1, max: 3, step: 1, default: 0, description: "Terrain layer whose weight paints the grass (0-3; with layer `rules` (AAA-05), the weight after them); -1: everywhere." }),
            field({ key: "mask", type: "string", resource: "data", default: "", description: "resources.json `data` name of a grayscale PNG over the terrain (first channel) that multiplies the density. Empty: no mask." }),
            field({ key: "height", type: "vec2", min: 0.01, step: 0.05, default: [0.35, 0.7], description: "Blade height range (world units)." }),
            field({ key: "width", type: "vec2", min: 0.001, step: 0.005, default: [0.035, 0.06], description: "Blade width range at the root (world units)." }),
            field({ key: "color", type: "color", alpha: false, default: [0.16, 0.3, 0.07], description: "Blade colour (linear RGB), towards the root." }),
            field({ key: "tipColor", type: "color", alpha: false, default: [0.42, 0.5, 0.16], description: "Colour at the blade tip (linear RGB)." }),
            field({ key: "colorVariation", type: "range", min: 0, max: 1, step: 0.01, default: 0.35, description: "Random hue and brightness change per blade." }),
            field({ key: "rootBlend", type: "range", min: 0, max: 1, step: 0.01, default: 0.25, description: "Share of the blade height (from the root) blended with the terrain colour under it." }),
            field({ key: "normalUp", type: "range", min: 0, max: 1, step: 0.01, default: 0.5, description: "How far the shading normal leans to world up (0: the blade's own; 1: like the ground)." }),
            field({ key: "bend", type: "number", min: 0, max: 5, step: 0.01, default: 0.22, unit: "m", description: "How far the tips bend downwind at a wind strength of 1." }),
            field({ key: "flutter", type: "number", min: 0, max: 1, step: 0.005, default: 0.02, unit: "m", description: "Fast blade flutter at a wind strength of 1." }),
            field({ key: "frequency", type: "number", min: 0, max: 20, step: 0.1, default: 1.8, unit: "rad/s", description: "Sway frequency." }),
            field({ key: "gustScale", type: "number", min: 0.5, max: 500, step: 0.5, default: 12, unit: "m", description: "Length of the gust waves rolling over the grass." }),
            field({ key: "gustSpeed", type: "number", min: 0, max: 100, step: 0.1, default: 4, unit: "m/s", description: "Speed of the gust waves downwind." }),
            field({ key: "translucency", type: "range", min: 0, max: 1, step: 0.01, default: 0.4, description: "Sunlight shining through the blades from behind." }),
            field({ key: "brdf", type: "select", options: BRDF_MODELS, default: "ggx", description: "Lighting model of the blades (\"ggx\" matches the terrain)." }),
            field({ key: "chunkSize", type: "number", min: 2, max: 256, step: 1, default: 16, unit: "m", description: "Chunk side (terrain units): each chunk is one draw, culled and LOD-selected on its own." }),
            field({ key: "lodDistance", type: "number", min: 0.5, max: 1000, step: 0.5, default: 12, unit: "m", description: "Distance from the camera where the grass starts to thin out ((lodDistance / d)² of the blades kept)." }),
            field({ key: "fadeStart", type: "number", min: 0, max: 5000, step: 1, default: 50, unit: "m", description: "Distance where the grass starts to fade out (a dither over the blades: fewer and fewer kept, by rank)." }),
            field({ key: "fadeEnd", type: "number", min: 0.01, max: 5000, step: 1, default: 70, unit: "m", description: "Distance beyond which no grass is drawn." }),
            field({ key: "maxWiden", type: "number", min: 1, max: 16, step: 0.5, default: 4, description: "Most a thinned-out blade widens to keep the coverage (×its width)." }),
            field({ key: "minPixelWidth", type: "number", min: 0, max: 8, step: 0.25, default: 1.5, unit: "px", description: "Narrowest a blade is drawn on screen (it widens, within maxWiden), so far blades do not flicker in and out of pixels." }),
            field({ key: "detailDistance", type: "number", min: 0, max: 5000, step: 1, default: 20, unit: "m", description: "Chunks farther than this draw a one-triangle blade instead of the curved one." }),
            field({ key: "castShadow", type: "boolean", default: false, description: "The blades cast shadows (costly over large fields)." }),
            field({ key: "receiveShadow", type: "boolean", default: true, description: "Shadows fall on the blades." }),
            field({ key: "interactors", type: "json", default: [], description: `Up to ${GRASS_INTERACTORS} spheres the blades bend away from: \`{ node, radius }\` (a scene node, followed every frame) or \`{ position: [x, y, z], radius }\`.` }),
            field({ key: "exclude", type: "json", default: [], description: "Areas with no grass, in the terrain node's space: `{ polygon: [[x, z], ...] }` or `{ path: [[x, z], ...], width }` (as Scatter3D)." }),
            field({ key: "seed", type: "number", step: 1, default: 1, description: "Placement seed (the same seed gives the same blades)." }),
        ]),
    });

    /** A `Grass` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Grass3D.schema.fields, values);
    }

    /**
     * The shared blade geometry with `segments` rows (1: a single triangle).
     * @param {number} segments
     * @returns {Geometry3D}
     */
    static Blade(segments) {
        const n = Math.max(1, Math.round(segments));
        let geometry = BLADES.get(n);
        if (geometry) return geometry;
        const positions = [], normals = [], uvs = [], tangents = [], indices = [];
        const curve = 0.22;
        for (let i = 0; i < n; i++) {
            const y = i / n, half = 0.5 * Math.pow(1 - y, 0.7), z = curve * y * y, slope = 2 * curve * y;
            for (const side of [-1, 1]) {
                positions.push(side * half, y, z);
                const nx = side * 0.35, ny = -slope, length = Math.hypot(nx, ny, 1);
                normals.push(nx / length, ny / length, 1 / length);
                uvs.push(side < 0 ? 0 : 1, y);
                tangents.push(1, 0, 0, 1);
            }
        }
        positions.push(0, 1, curve);
        const tipLength = Math.hypot(0, 2 * curve, 1);
        normals.push(0, -2 * curve / tipLength, 1 / tipLength);
        uvs.push(0.5, 1);
        tangents.push(1, 0, 0, 1);
        for (let i = 0; i < n - 1; i++) {
            const l = i * 2, r = l + 1, l1 = l + 2, r1 = l + 3;
            indices.push(l, r, r1, l, r1, l1);
        }
        indices.push((n - 1) * 2, (n - 1) * 2 + 1, n * 2);
        geometry = new Geometry3D({ positions, normals, uvs, tangents, indices });
        BLADES.set(n, geometry);
        return geometry;
    }

    /**
     * @param {Object} options - `Grass` component values, plus:
     * @param {Terrain3D} options.terrain - The terrain the grass grows on (its transform places the chunks).
     * @param {any} [options.maskData] - The decoded `mask` PNG (`GetData`), or null.
     * @param {GrassInteractor[]} [options.interactors]
     * @param {string} [options.name]
     */
    constructor({ terrain, maskData = null, name = "Grass", ...values }) {
        if (!terrain || typeof terrain.LocalHeightAt !== "function") throw new TypeError("Grass3D: `terrain` must be a Terrain3D.");
        const settings = Grass3D.Resolve(values);
        this.name = name;
        this.terrain = terrain;
        this.transform = terrain.transform;
        this.settings = settings;
        /** The blades' material (a FoliageMaterial, height 1: the blade geometry is 1 high). */
        this.material = new FoliageMaterial(/** @type {any} */ ({
            name: `${name} material`, albedoColor: [...settings.color.slice(0, 3), 1], roughness: 0.8, brdf: settings.brdf,
            trunkSway: settings.bend, branchBend: 0, leafFlutter: settings.flutter, frequency: settings.frequency, height: 1,
            windMask: "height", gustScale: settings.gustScale, gustSpeed: settings.gustSpeed,
            translucency: settings.translucency, translucencyColor: [1, 1, 0.7], twoSided: true, receiveShadow: settings.receiveShadow,
        }));
        /** uGrassLod: thinning distance, fade start, fade end, widest blade. */
        this.lodUniform = new Float32Array([settings.lodDistance, Math.min(settings.fadeStart, settings.fadeEnd - 0.01), settings.fadeEnd, settings.maxWiden]);
        /** uGrassStyle: colour variation, narrowest blade (pixels). */
        this.styleUniform = new Float32Array([settings.colorVariation, settings.minPixelWidth, 0, 0]);
        /** uGrassTip: tip colour, root blend. */
        this.tipUniform = new Float32Array([...settings.tipColor.slice(0, 3), settings.rootBlend]);
        this.normalUp = settings.normalUp;
        /** @type {GrassInteractor[]} */
        this.interactors = [];
        this.SetInteractors(values.interactors ?? settings.interactors);
        /** The renderer frame that last selected (once per frame). */
        this.frame = -1;
        /**
         * The last `Select`: chunks within the fade distance and their blade counts (before frustum
         * culling, which the renderer does per chunk, and before the per-blade thinning).
         */
        this.stats = { chunks: 0, blades: 0 };
        this.fine = Grass3D.Blade(4);
        this.coarse = Grass3D.Blade(1);
        /** @type {GrassChunk[]} One InstancedMesh per chunk with blades. */
        this.meshes = [];
        /** Blades placed. */
        this.count = 0;
        this.#Build(maskData);
        this.#interactFrame = -1;
    }

    #interactFrame = -1;
    #matrix = Mat4.create();

    /**
     * Replaces the interaction spheres (the first `GRASS_MAX_INTERACTORS` with a radius are used).
     * @param {GrassInteractor[]} list
     */
    SetInteractors(list) {
        this.interactors = (Array.isArray(list) ? list : []).filter(entry => entry && typeof entry === "object");
        this.#interactFrame = -1;
        return this;
    }

    /**
     * The uGrassInteract uniform (world centre and radius per sphere; radius 0 = unused), filled
     * once per renderer frame.
     * @param {Float32Array} out
     * @param {number} [frame]
     */
    InteractUniforms(out, frame = -1) {
        if (frame === this.#interactFrame && frame !== -1 && this.#interact) { out.set(this.#interact); return out; }
        out.fill(0);
        let slot = 0;
        for (const entry of this.interactors) {
            if (slot >= GRASS_INTERACTORS) break;
            const radius = Number(entry.radius);
            if (!(radius > 0)) continue;
            let x, y, z;
            if (entry.transform && typeof entry.transform.GetMatrix === "function") {
                const m = entry.transform.GetMatrix(this.#matrix);
                x = m[12]; y = m[13]; z = m[14];
            } else if (Array.isArray(entry.position)) {
                [x, y, z] = entry.position.map(Number);
            } else continue;
            if (![x, y, z].every(Number.isFinite)) continue;
            out[slot * 4] = x; out[slot * 4 + 1] = y; out[slot * 4 + 2] = z; out[slot * 4 + 3] = radius;
            slot++;
        }
        this.#interact = Float32Array.from(out);
        this.#interactFrame = frame;
        return out;
    }

    /** @type {Float32Array|null} */
    #interact = null;

    /** The splat-layer and mask weight at terrain sample space fractional (fx, fz), 0..1. */
    #Weight(lx, lz, maskData) {
        const terrain = this.terrain, layer = Math.round(this.settings.layer);
        const fx = Math.min(terrain.width - 1, Math.max(0, ((lx + terrain.size[0] / 2) / terrain.size[0]) * (terrain.width - 1)));
        const fz = Math.min(terrain.depth - 1, Math.max(0, ((lz + terrain.size[1] / 2) / terrain.size[1]) * (terrain.depth - 1)));
        let weight = 1;
        // AAA-05: the layer weights with the terrain's rules (the painted weights when it has none).
        if (layer >= 0) weight = Grass3D.#Bilinear(terrain.layerWeights ?? terrain.weights, terrain.width, terrain.depth, fx, fz, 4, layer);
        if (maskData && maskData.data && maskData.width >= 1 && maskData.height >= 1) {
            const { width, height, channels = 1, bitDepth = 8 } = maskData;
            const u = (fx / Math.max(1, terrain.width - 1)) * (width - 1), v = (fz / Math.max(1, terrain.depth - 1)) * (height - 1);
            weight *= Grass3D.#Bilinear(maskData.data, width, height, u, v, channels, 0) / (2 ** bitDepth - 1);
        }
        return weight;
    }

    static #Bilinear(data, width, height, fx, fz, stride, channel) {
        const x0 = Math.min(width - 1, Math.floor(fx)), z0 = Math.min(height - 1, Math.floor(fz));
        const x1 = Math.min(width - 1, x0 + 1), z1 = Math.min(height - 1, z0 + 1), tx = fx - x0, tz = fz - z0;
        // Phase 5 (MF-12): indexed in place (no closure per sample); the same arithmetic.
        const r0 = z0 * width, r1 = z1 * width;
        return (data[(r0 + x0) * stride + channel] * (1 - tx) + data[(r0 + x1) * stride + channel] * tx) * (1 - tz)
            + (data[(r1 + x0) * stride + channel] * (1 - tx) + data[(r1 + x1) * stride + channel] * tx) * tz;
    }

    /**
     * Whether no point of the terrain-space rectangle can keep a blade: the largest sample the
     * layer's (or the mask's) bilinear lookups there can read is 0. A NaN sample never counts as 0.
     */
    #Barren(lx0, lz0, lx1, lz1, maskData) {
        const terrain = this.terrain, layer = Math.round(this.settings.layer);
        const fx = lx => Math.min(terrain.width - 1, Math.max(0, ((lx + terrain.size[0] / 2) / terrain.size[0]) * (terrain.width - 1)));
        const fz = lz => Math.min(terrain.depth - 1, Math.max(0, ((lz + terrain.size[1] / 2) / terrain.size[1]) * (terrain.depth - 1)));
        const fx0 = fx(Math.min(lx0, lx1)), fx1 = fx(Math.max(lx0, lx1)), fz0 = fz(Math.min(lz0, lz1)), fz1 = fz(Math.max(lz0, lz1));
        const zero = (data, width, height, u0, v0, u1, v1, stride, channel) => {
            const i0 = Math.max(0, Math.min(width - 1, Math.floor(u0) - 1)), i1 = Math.min(width - 1, Math.floor(u1) + 2);
            const j0 = Math.max(0, Math.min(height - 1, Math.floor(v0) - 1)), j1 = Math.min(height - 1, Math.floor(v1) + 2);
            for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (!(data[(j * width + i) * stride + channel] === 0)) return false;
            return true;
        };
        if (layer >= 0 && zero(terrain.layerWeights ?? terrain.weights, terrain.width, terrain.depth, fx0, fz0, fx1, fz1, 4, layer)) return true;
        if (maskData && maskData.data && maskData.width >= 1 && maskData.height >= 1) {
            const { width, height, channels = 1 } = maskData;
            const u = f => (f / Math.max(1, terrain.width - 1)) * (width - 1), v = f => (f / Math.max(1, terrain.depth - 1)) * (height - 1);
            if (zero(maskData.data, width, height, u(fx0), v(fz0), u(fx1), v(fz1), channels, 0)) return true;
        }
        return false;
    }

    /**
     * The colour of each splat layer as the terrain draws it, flat (rgb per layer): its `color`,
     * times the average of its albedo texture once that can be read (a textured layer's `color` is
     * only a tint). The texels are averaged as the terrain samples them: decoded from sRGB for an
     * sRGB texture or a layered material (GF_TERRAIN_LAYERS decodes every albedo), as stored
     * otherwise. Layers without a texture give their `color` as it is.
     * @returns {number[]}
     */
    LayerColors() {
        const material = this.terrain.material, layers = material?.splatLayers ?? [], out = [];
        for (const layer of layers) {
            const map = layer.map, color = layer.color;
            let average = null;
            if (map) {
                const texture = map instanceof Texture ? map : (this.#wrapped.get(map) ?? this.#wrapped.set(map, new Texture(map)).get(map));
                average = texture.Average({ decodeSrgb: Boolean(material.layered) || texture.colorSpace === "srgb" });
            }
            for (let k = 0; k < 3; k++) out.push(average ? color[k] * average[k] : color[k]);
        }
        return out;
    }

    /** Raw images used as layer maps (the renderer wraps them in a Texture too), for `LayerColors`. */
    #wrapped = new WeakMap();
    /** @type {number[]} The layer colours the blades' root colours were made with. */
    #layerColors = [];

    /**
     * Re-tints the blades' roots when the terrain's layer colours changed (a layer texture loaded
     * or was replaced, another material): the renderer calls it with `Select`. Returns whether
     * anything changed (then every chunk re-uploads its colours once).
     * @returns {boolean}
     */
    RefreshRootColors() {
        const colors = this.LayerColors(), previous = this.#layerColors;
        if (colors.length === previous.length && colors.every((value, i) => value === previous[i])) return false;
        this.#layerColors = colors;
        const root = [0, 0, 0];
        for (const mesh of this.meshes) {
            const m = mesh.matrices, out = mesh.colors;
            for (let k = 0; k < mesh.ranks.length; k++) {
                this.#RootColor(m[k * 16 + 12], m[k * 16 + 14], root);
                out[k * 4] = root[0]; out[k * 4 + 1] = root[1]; out[k * 4 + 2] = root[2];
            }
            mesh.MarkUpdated();
        }
        return true;
    }

    /** The terrain colour under terrain-space (lx, lz): its splat layers' colours (`LayerColors`) by weight. */
    #RootColor(lx, lz, out) {
        const terrain = this.terrain, layers = this.#layerColors, count = layers.length / 3;
        const fx = Math.min(terrain.width - 1, Math.max(0, ((lx + terrain.size[0] / 2) / terrain.size[0]) * (terrain.width - 1)));
        const fz = Math.min(terrain.depth - 1, Math.max(0, ((lz + terrain.size[1] / 2) / terrain.size[1]) * (terrain.depth - 1)));
        out[0] = out[1] = out[2] = 0;
        let total = 0;
        for (let c = 0; c < count; c++) {
            const w = Grass3D.#Bilinear(terrain.layerWeights ?? terrain.weights, terrain.width, terrain.depth, fx, fz, 4, c);
            total += w;
            for (let k = 0; k < 3; k++) out[k] += w * layers[c * 3 + k];
        }
        if (total > 1e-6) for (let k = 0; k < 3; k++) out[k] /= total;
        else if (count) for (let k = 0; k < 3; k++) out[k] = layers[k];
        return out;
    }

    /** Places the blades chunk by chunk (terrain space), each chunk's blades sorted by rank. */
    #Build(maskData) {
        const s = this.settings, terrain = this.terrain;
        const [sizeX, sizeZ] = terrain.size;
        const chunk = s.chunkSize, density = s.density;
        this.#layerColors = this.LayerColors();
        if (!(density > 0)) return;
        const cell = 1 / Math.sqrt(density);
        const exclude = Array.isArray(s.exclude) ? s.exclude : [];
        const [h0, h1] = [Math.min(s.height[0], s.height[1]), Math.max(s.height[0], s.height[1])];
        const [w0, w1] = [Math.min(s.width[0], s.width[1]), Math.max(s.width[0], s.width[1])];
        const root = [0, 0, 0];
        const chunksX = Math.max(1, Math.ceil(sizeX / chunk)), chunksZ = Math.max(1, Math.ceil(sizeZ / chunk));
        // Scratch per chunk (grown as needed): x, y, z, yaw, height, width, leanX, leanZ, rank, r, g, b.
        let scratch = new Float32Array(0);
        for (let cz = 0; cz < chunksZ; cz++) {
            for (let cx = 0; cx < chunksX; cx++) {
                const x0 = -sizeX / 2 + cx * chunk, z0 = -sizeZ / 2 + cz * chunk;
                const x1 = Math.min(sizeX / 2, x0 + chunk), z1 = Math.min(sizeZ / 2, z0 + chunk);
                // Phase 5 (MF-12): a chunk where the layer weight or the mask is 0 everywhere keeps no
                // blade (every `keep` is >= 0); its generator is its own, so skipping it changes nothing.
                if (this.#Barren(x0, z0, x1, z1, maskData)) continue;
                const random = Random((Math.imul(Math.round(s.seed) | 0, 73856093) ^ Math.imul(cx + 1, 19349663) ^ Math.imul(cz + 1, 83492791)) >>> 0);
                const nx = Math.max(1, Math.round((x1 - x0) / cell)), nz = Math.max(1, Math.round((z1 - z0) / cell));
                const stepX = (x1 - x0) / nx, stepZ = (z1 - z0) / nz;
                if (scratch.length < nx * nz * 12) scratch = new Float32Array(nx * nz * 12);
                let n = 0;
                for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
                    const x = x0 + (i + random()) * stepX, z = z0 + (j + random()) * stepZ, keep = random();
                    // Phase 5 (MF-12): a dropped blade skips its six other draws without computing them.
                    if (keep >= this.#Weight(x, z, maskData)) { random.Skip(6); continue; }
                    const rank = random(), yaw = random() * Math.PI * 2, size = random(), thick = random();
                    const leanA = random() * Math.PI * 2, leanR = random() * 0.25;
                    if (exclude.length && Scatter3D.Excluded(x, z, exclude)) continue;
                    const o = n * 12;
                    scratch[o] = x; scratch[o + 1] = terrain.LocalHeightAt(x, z); scratch[o + 2] = z;
                    scratch[o + 3] = yaw; scratch[o + 4] = h0 + (h1 - h0) * size; scratch[o + 5] = w0 + (w1 - w0) * thick;
                    scratch[o + 6] = Math.cos(leanA) * leanR; scratch[o + 7] = Math.sin(leanA) * leanR; scratch[o + 8] = rank;
                    this.#RootColor(x, z, root);
                    scratch[o + 9] = root[0]; scratch[o + 10] = root[1]; scratch[o + 11] = root[2];
                    n++;
                }
                if (!n) continue;
                const order = new Uint32Array(n);
                for (let k = 0; k < n; k++) order[k] = k;
                order.sort((a, b) => scratch[a * 12 + 8] - scratch[b * 12 + 8] || a - b);
                const mesh = new GrassChunk({
                    name: `${this.name} chunk ${cx},${cz}`, geometry: this.fine, material: this.material, transform: this.transform,
                    capacity: n, castShadow: s.castShadow, receiveShadow: s.receiveShadow,
                });
                const m = mesh.matrices, colors = mesh.colors, ranks = new Float32Array(n);
                let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity, tallest = 0;
                for (let k = 0; k < n; k++) {
                    const o = order[k] * 12, b = k * 16;
                    const x = scratch[o], y = scratch[o + 1], z = scratch[o + 2], yaw = scratch[o + 3], h = scratch[o + 4], w = scratch[o + 5];
                    const c = Math.cos(yaw), sn = Math.sin(yaw);
                    // Columns: width along the blade's x, height up (leaning), depth (the curve) with the height.
                    m[b] = c * w; m[b + 1] = 0; m[b + 2] = -sn * w; m[b + 3] = 0;
                    m[b + 4] = scratch[o + 6] * h; m[b + 5] = h; m[b + 6] = scratch[o + 7] * h; m[b + 7] = 0;
                    m[b + 8] = sn * h; m[b + 9] = 0; m[b + 10] = c * h; m[b + 11] = 0;
                    m[b + 12] = x; m[b + 13] = y; m[b + 14] = z; m[b + 15] = 1;
                    colors[k * 4] = scratch[o + 9]; colors[k * 4 + 1] = scratch[o + 10]; colors[k * 4 + 2] = scratch[o + 11];
                    colors[k * 4 + 3] = ranks[k] = scratch[o + 8];
                    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
                    minY = Math.min(minY, y); maxY = Math.max(maxY, y + h); tallest = Math.max(tallest, h);
                }
                mesh.count = n;
                mesh.ranks = ranks;
                // Wind and interaction bend a blade at most its height sideways; LOD widens it up to maxWiden.
                const reach = tallest * 1.1 + w1 * s.maxWiden;
                mesh.fixedBounds = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2,
                    ex: (maxX - minX) / 2 + reach, ey: (maxY - minY) / 2 + 0.1, ez: (maxZ - minZ) / 2 + reach };
                mesh.MarkUpdated();
                mesh.grass = this;
                this.meshes.push(mesh);
                this.count += n;
            }
        }
    }

    /**
     * Picks each chunk's blade count and detail for a camera (the renderer calls it once per
     * frame, before culling): a chunk beyond `fadeEnd` draws nothing; otherwise the blades whose
     * rank is below the density at its nearest point; beyond `detailDistance` (± 10%) the
     * one-triangle blade.
     * @param {{ position: ArrayLike<number> }} camera
     */
    Select(camera) {
        this.RefreshRootColors();
        const s = this.settings, model = this.transform.GetMatrix(this.#matrix), scale = MaxScale(model);
        const ex = camera.position[0], ey = camera.position[1], ez = camera.position[2];
        const lod = s.lodDistance, fadeStart = this.lodUniform[1], fadeEnd = s.fadeEnd, detail = s.detailDistance;
        let chunks = 0, blades = 0;
        for (const mesh of this.meshes) {
            const b = mesh.fixedBounds, sphere = mesh.sphere;
            sphere[0] = model[0] * b.x + model[4] * b.y + model[8] * b.z + model[12];
            sphere[1] = model[1] * b.x + model[5] * b.y + model[9] * b.z + model[13];
            sphere[2] = model[2] * b.x + model[6] * b.y + model[10] * b.z + model[14];
            sphere[3] = Math.hypot(b.ex, b.ey, b.ez) * scale;
            const d = Math.max(0, Math.hypot(sphere[0] - ex, sphere[1] - ey, sphere[2] - ez) - sphere[3]);
            let count = 0;
            if (d < fadeEnd) {
                // The density at the chunk's nearest point: thinning times the fade (as in the vertex stage).
                const thin = d > lod ? (lod / d) * (lod / d) : 1, density = thin * Fade(fadeStart, fadeEnd, d);
                count = density >= 1 ? mesh.ranks.length : UpperBound(mesh.ranks, density);
            }
            mesh.count = count;
            if (!count) continue;
            mesh.coarse = mesh.coarse ? d > detail * 0.9 : d > detail * 1.1;
            mesh.geometry = mesh.coarse ? this.coarse : this.fine;
            chunks++; blades += count;
        }
        this.stats.chunks = chunks;
        this.stats.blades = blades;
        return this;
    }
}

/** 1 - smoothstep(start, end, d): the share of the grass kept at distance d (GLSL's smoothstep). */
function Fade(start, end, d) {
    const t = Math.min(1, Math.max(0, (d - start) / Math.max(end - start, 1e-6)));
    return 1 - t * t * (3 - 2 * t);
}

/** How many of the ascending `values` are below `limit`. */
function UpperBound(values, limit) {
    let low = 0, high = values.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (values[middle] < limit) low = middle + 1;
        else high = middle;
    }
    return low;
}
