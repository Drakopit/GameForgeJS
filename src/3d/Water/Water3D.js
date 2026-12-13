// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { MaterialSchema } from "../Render3D/Material/MaterialSchema.js";
import { WaterMaterial } from "../Render3D/Material/WaterMaterial.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { PrimitiveMesh } from "../Render3D/Mesh/PrimitiveMesh.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";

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
    "absorption", "refraction", "ior", "reflection", "planarReflection", "albedoColor", "roughness", "metallic",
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
            field({ key: "size", type: "vec2", min: 0.1, step: 1, default: [20, 20], description: "World size along x and z, centred on the node." }),
            field({ key: "subdivision", type: "number", min: 1, max: 256, step: 1, default: 32, description: "Cells per side of the surface mesh (denser follows waves and fog better)." }),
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
     * @param {Record<string, any> & { transform?: Transform3D, name?: string }} [options] - `Water` component values plus
     *   the node transform the surface follows and a name.
     */
    constructor({ transform = new Transform3D(), name = "Water", ...values } = {}) {
        const settings = Water3D.Resolve(values);
        this.name = name;
        this.transform = transform;
        this.size = [Number(settings.size[0]) || 1, Number(settings.size[1]) || 1];
        this.subdivision = Math.round(settings.subdivision);
        const material = Object.fromEntries(MATERIAL_KEYS.map(key => [key, settings[key]]));
        this.material = new WaterMaterial(/** @type {any} */ ({ ...material, name: `${name} material`, receiveShadow: settings.receiveShadow }));
        this.geometry = PrimitiveMesh.Plane(this.size[0], this.size[1], { subdivisions: this.subdivision });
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

    /** Whether the surface samples the scene's planar reflection. */
    get planarReflection() {
        return this.material.planarReflection;
    }
}
