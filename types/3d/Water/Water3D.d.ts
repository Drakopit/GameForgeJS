/** The scene node type of a body of water (`SceneNodeTypes`). */
export const WATER_NODE_TYPE: "Water3D";
/** The component on that node that holds its settings (`node.components.Water`). */
export const WATER_COMPONENT: "Water";
/** The default share of the canvas the planar reflection is drawn at (`settings.planarReflection.resolution`). */
export const WATER_REFLECTION_RESOLUTION: 0.5;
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
    static schema: Readonly<{
        label: "Water";
        fields: readonly any[];
    }>;
    /** A `Water` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * @param {Record<string, any> & { transform?: Transform3D, name?: string, texture?: (name: string) => any }} [options] - `Water`
     *   component values plus the node transform the surface follows, a name and how a `flowMap` name
     *   resolves to a texture (AAA-10; a Texture passes through).
     */
    constructor({ transform, name, texture, ...values }?: Record<string, any> & {
        transform?: Transform3D;
        name?: string;
        texture?: (name: string) => any;
    });
    name: string;
    transform: Transform3D;
    size: number[];
    subdivision: number;
    /** DEM-02: the free outline (`[x, z]` points in the node's space), or null for the `size` rectangle. */
    outline: number[][];
    material: WaterMaterial;
    geometry: import("../index.js").Geometry3D;
    mesh: Mesh;
    /** Everything the node draws (one mesh). */
    meshes: Mesh[];
    /**
     * The mirror plane a scene without `settings.planarReflection` uses when the water reflects:
     * `height` is the node's world y (read each frame, so moving the node moves the plane).
     */
    reflectionPlane: Readonly<{
        readonly height: number;
        resolution: 0.5;
    }>;
    /**
     * AAA-10: the water near a world point for a terrain's wet band: the planar distance outside the
     * plane's rectangle or outline (negative inside) and the height above its surface; null beyond `reach`.
     * @param {number} x @param {number} y @param {number} z
     * @param {number} [reach=8]
     * @returns {{ edge: number, above: number } | null}
     */
    WaterDistance(x: number, y: number, z: number, reach?: number): {
        edge: number;
        above: number;
    } | null;
    /** Whether the surface samples the scene's planar reflection. */
    get planarReflection(): boolean;
    #private;
}
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { WaterMaterial } from "../Render3D/Material/WaterMaterial.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
