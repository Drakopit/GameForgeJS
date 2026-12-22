// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { MaterialSchema } from "../Render3D/Material/MaterialSchema.js";
import { WaterMaterial } from "../Render3D/Material/WaterMaterial.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { PrimitiveMesh } from "../Render3D/Mesh/PrimitiveMesh.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { OutlineDistance, ResolveWaterOutline, WaterOutlineGeometry } from "./WaterOutline.js";

/** The scene node type of a body of water (`SceneNodeTypes`). */
export const WATER_NODE_TYPE = "Water3D";
/** The component on that node that holds its settings (`node.components.Water`). */
export const WATER_COMPONENT = "Water";

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

/**
 * The `WaterMaterial` fields a `Water` component carries, taken from the material schema (one
 * source of truth for ranges and descriptions); `WATER_DEFAULTS` overrides some defaults for a
 * body of water in a world (a still lake that shows its bed).
 */
const MATERIAL_KEYS = Object.freeze([
    "style", "flow", "speed", "scale", "ripple", "deepColor", "shoreColor", "shoreWidth", "banks", "foamColor", "foam",
    "absorption", "refraction", "ior", "reflection", "planarReflection", "ssr", "albedoColor", "roughness", "metallic",
    // AAA-10: a flow map (and its options) over the plane's UV.
    "flowMap", "flowSpace", "flowPhase", "flowEnergy", "foamAcceleration", "foamDepth", "foamSteep", "flowReactive",
]);
const WATER_DEFAULTS = Object.freeze({ style: "lake", absorption: 0.6, refraction: 0.3 });

/** The default share of the canvas the planar reflection is drawn at (`settings.planarReflection.resolution`). */
export const WATER_REFLECTION_RESOLUTION = 0.5;

/**
 * A body of water (the canonical `Water3D` node, SC1-17): a subdivided plane centred on the node,
 * drawn with a `WaterMaterial` (ripples, foam, Fresnel with the IOR, depth absorption and
 * refraction over the scene behind it, G16) and an optional planar reflection.
 *
 * ```json
 * { "id": "lake", "type": "Water3D", "transform": { "position": [0, 1.2, 0] },
 *   "components": { "Water": { "size": [40, 30], "absorption": 0.8, "planarReflection": true } } }
 * ```
 *
 * The surface is the node's local y = 0 plane (horizontal unless the node is turned). With
 * `planarReflection` the scene's `settings.planarReflection` (`{ height, resolution }`) is the
 * mirror plane; a scene without one reflects in this node's surface (`reflectionPlane`, whose
 * `height` follows the node's world y), so a Water3D made in an editor reflects with no other
 * setting. The water casts no shadow.
 *
 * @example
 * const lake = new Water3D({ size: [40, 30], absorption: 0.8, transform: new Transform3D({ position: [0, 1.2, 0] }) });
 * scene.Add(lake.mesh);
 */
export class Water3D {
    /** The `Water` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Water",
        fields: Object.freeze([
            field({ key: "size", type: "vec2", min: 0.1, step: 1, default: [20, 20], description: "World size along x and z, centred on the node (without an outline)." }),
            field({ key: "outline", type: "json", points: Object.freeze({ space: "xz", closed: true, min: 3, rect: "size" }), default: [], description: "DEM-02: a closed polygon of [x, z] points in the node's space (three or more) that replaces the size rectangle: a pond that meets a channel, a pool between roots. Empty: the rectangle." }),
            field({ key: "subdivision", type: "number", min: 1, max: 256, step: 1, default: 32, description: "Cells per side of the surface mesh (with an outline: across its longer side; denser follows waves and fog better)." }),
            ...MATERIAL_KEYS.map(key => {
                const source = MaterialSchema.Fields("water").find(item => item.key === key);
                if (!source) throw new Error(`Water3D: the water material schema has no "${key}" field.`);
                return Object.hasOwn(WATER_DEFAULTS, key) ? field({ ...source, default: WATER_DEFAULTS[key] }) : source;
            }),
            field({ key: "receiveShadow", type: "boolean", default: true, description: "Shadows fall on the water." }),
        ]),
    });

    /** A `Water` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Water3D.schema.fields, values);
    }

    /**
     * @param {Record<string, any> & { transform?: Transform3D, name?: string, texture?: (name: string) => any }} [options] - `Water`
     *   component values plus the node transform the surface follows, a name and how a `flowMap` name
     *   resolves to a texture (AAA-10; a Texture passes through).
     */
    constructor({ transform = new Transform3D(), name = "Water", texture = null, ...values } = {}) {
        const settings = Water3D.Resolve(values);
        this.name = name;
        this.transform = transform;
        this.size = [Number(settings.size[0]) || 1, Number(settings.size[1]) || 1];
        this.subdivision = Math.round(settings.subdivision);
        /** DEM-02: the free outline (`[x, z]` points in the node's space), or null for the `size` rectangle. */
        this.outline = ResolveWaterOutline(settings.outline);
        const material = Object.fromEntries(MATERIAL_KEYS.map(key => [key, settings[key]]));
        if (typeof material.flowMap === "string") material.flowMap = material.flowMap && texture ? texture(material.flowMap) ?? null : null;
        this.material = new WaterMaterial(/** @type {any} */ ({ ...material, name: `${name} material`, receiveShadow: settings.receiveShadow }));
        this.geometry = this.outline ? WaterOutlineGeometry(this.outline, this.subdivision) : PrimitiveMesh.Plane(this.size[0], this.size[1], { subdivisions: this.subdivision });
        this.mesh = new Mesh({ name, geometry: this.geometry, material: this.material, transform, castShadow: false, receiveShadow: settings.receiveShadow });
        /** Everything the node draws (one mesh). */
        this.meshes = [this.mesh];
        const water = this;
        /**
         * The mirror plane a scene without `settings.planarReflection` uses when the water reflects:
         * `height` is the node's world y (read each frame, so moving the node moves the plane).
         */
        this.reflectionPlane = Object.freeze({
            get height() { return water.transform.GetMatrix(water.#matrix)[13]; },
            resolution: WATER_REFLECTION_RESOLUTION,
        });
    }

    #matrix = new Float32Array(16);
    /** The inverse of the last matrix `WaterDistance` saw (a terrain asks once per vertex). */
    #inverse = { matrix: new Float32Array(16), inverse: /** @type {Float32Array|null} */ (null), valid: false };
    /** The outline's bounding box (minX, minZ, maxX, maxZ), for the outline it was made from. */
    #bounds = { outline: /** @type {number[][]|null} */ (null), box: new Float64Array(4) };

    /** `Mat4.invert` of `m`, recomputed only when `m` changed. @param {Float32Array} m */
    #Inverse(m) {
        const cache = this.#inverse;
        if (cache.valid && cache.matrix.every((value, i) => value === m[i])) return cache.inverse;
        cache.matrix.set(m);
        cache.inverse = Mat4.invert(Mat4.create(), m);
        cache.valid = true;
        return cache.inverse;
    }

    /** @param {number[][]} outline */
    #Bounds(outline) {
        const cache = this.#bounds;
        if (cache.outline !== outline) {
            const box = cache.box;
            box[0] = box[1] = Infinity; box[2] = box[3] = -Infinity;
            for (const [px, pz] of outline) {
                box[0] = Math.min(box[0], px); box[1] = Math.min(box[1], pz);
                box[2] = Math.max(box[2], px); box[3] = Math.max(box[3], pz);
            }
            cache.outline = outline;
        }
        return cache.box;
    }

    /**
     * AAA-10: the water near a world point for a terrain's wet band: the planar distance outside the
     * plane's rectangle or outline (negative inside) and the height above its surface; null beyond `reach`.
     * @param {number} x @param {number} y @param {number} z
     * @param {number} [reach=8]
     * @returns {{ edge: number, above: number } | null}
     */
    WaterDistance(x, y, z, reach = 8) {
        const m = this.transform.GetMatrix(this.#matrix);
        const inverse = this.#Inverse(m);
        if (!inverse) return null;
        const lx = inverse[0] * x + inverse[4] * y + inverse[8] * z + inverse[12];
        const lz = inverse[2] * x + inverse[6] * y + inverse[10] * z + inverse[14];
        let edge;
        if (this.outline) {
            // Phase 5 (MF-12): a point farther than `reach` from the outline's bounding box is farther
            // from the outline too (and outside it), so the per-edge distance is skipped. Same result.
            const b = this.#Bounds(this.outline);
            const dx = Math.max(b[0] - lx, 0, lx - b[2]), dz = Math.max(b[1] - lz, 0, lz - b[3]);
            if (dx * dx + dz * dz > reach * reach * (1 + 1e-6) + 1e-9) return null;
            edge = OutlineDistance(this.outline, lx, lz);
        } else {
            const ex = Math.abs(lx) - this.size[0] / 2, ez = Math.abs(lz) - this.size[1] / 2;
            edge = ex > 0 && ez > 0 ? Math.hypot(ex, ez) : Math.max(ex, ez);
        }
        return edge <= reach ? { edge, above: y - m[13] } : null;
    }

    /** Whether the surface samples the scene's planar reflection. */
    get planarReflection() {
        return this.material.planarReflection;
    }
}
