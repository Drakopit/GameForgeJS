/** The component on a `Path3D` (or `River3D`) node that builds a river along it (`node.components.River`). */
export const RIVER_COMPONENT: "River";
/** The scene node type of a river: a Path3D node created with a `River` component. */
export const RIVER_NODE_TYPE: "River3D";
/**
 * A river along a spline (the `River` component on a `Path3D` node, or a `River3D` node; AAA-10,
 * ENG-02): a water strip swept along the path, with the flow following it.
 *
 * ```json
 * { "id": "river", "type": "River3D", "components": {
 *     "Path": { "width": 6, "points": [[0, 2, 0], { "position": [30, 1.5, 10], "width": 9 }, [60, 1, 0]] },
 *     "River": { "depth": 1.2, "depths": [1, 1.6, 1], "absorption": 0.9, "foamDepth": 0.3 } } }
 * ```
 *
 * Shape. The path's points are the centre line in the node's space; the path's `y` is the water
 * level and its per-point `width` the water's width between the banks (editable as the Path's
 * `points`: `[x, y, z]` or `{ position, width }`; an editor path gizmo is planned). `depth` (or the
 * per-point `depths`, interpolated like the widths) is the channel depth at the centre, which a
 * terrain's `carveRiver` modifier cuts. A ring of `across + 1` vertices is laid every `step` metres
 * of arc length or less (one at each chunk boundary, written into both chunks: the seams share
 * their vertices bit for bit), level across (the binormal's x-z direction) and `overlap` metres past
 * each bank, so the edge is where the water meets the ground (with `absorption` the shoreline is
 * drawn from the scene depth there: no UV step). A steep stretch (the path dropping) is a sheet of
 * falling water (the shader foams it by its slope).
 *
 * Flow (per vertex, `vertexFlow`, `flowSpace: "uv"`: u across, v = arc length in metres). Speed
 * along the river: `speed` at the first point's cross-section, scaled by continuity (width × depth
 * there over here, 0.3-4×), raised by the slope (`1 + slopeSpeed × drop per metre`) up to
 * `maxSpeed`, slower toward the banks (1 − 0.45 (2l / w)²). Foam where it speeds up or slows down:
 * |dv/ds| per ring, carried `foamLength` metres downstream (exp decay).
 *
 * Space. Positions are in the path node's space, drawn under the node `transform`.
 * `WaterDistance` answers in world space for a terrain's wet band (`Terrain3D.SetWetBand`).
 *
 * @example
 * const river = new River3D({ path, depth: 1.2, absorption: 0.9 });
 * for (const mesh of river.meshes) scene.Add(mesh);
 */
export class River3D {
    /** The `River` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "River";
        fields: readonly any[];
    }>;
    /** The `River` component's fields (an editor's inspector). */
    static Fields(): readonly any[];
    /** A `River` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * @param {Record<string, any> & { path: Path3D, transform?: Transform3D, name?: string }} options - `River`
     *   component values, the Path3D it follows, the node transform and a name.
     */
    constructor({ path, transform, name, ...values }: Record<string, any> & {
        path: Path3D;
        transform?: Transform3D;
        name?: string;
    });
    name: string;
    path: Path3D;
    transform: any;
    settings: any;
    depth: any;
    depths: any;
    material: WaterMaterial;
    /** Channel depth at arc length `distance`. @param {number} distance */
    DepthAtDistance(distance: number): number;
    /**
     * The rings along the river (arc length, centre, level right vector, half width, depth, speed and
     * speed change at each), in the node's space.
     * @type {{ distance: Float64Array, center: Float64Array, right: Float64Array, along: Float64Array, half: Float64Array, depth: Float64Array, speed: Float64Array, change: Float64Array }}
     */
    rings: {
        distance: Float64Array;
        center: Float64Array;
        right: Float64Array;
        along: Float64Array;
        half: Float64Array;
        depth: Float64Array;
        speed: Float64Array;
        change: Float64Array;
    };
    /** @type {{ start: number, end: number, mesh: Mesh }[]} */
    chunks: {
        start: number;
        end: number;
        mesh: Mesh;
    }[];
    /** @type {Mesh[]} */
    meshes: Mesh[];
    /**
     * The water near a world point (a terrain sample of a wet band): the planar distance outside
     * the river's edge (negative inside) and the height above its level at the nearest point of
     * the centre line; null farther than `reach` from the edge.
     * @param {number} x @param {number} y @param {number} z
     * @param {number} [reach=8]
     * @returns {{ edge: number, above: number } | null}
     */
    WaterDistance(x: number, y: number, z: number, reach?: number): {
        edge: number;
        above: number;
    } | null;
    /** Rebuilds the meshes (after the path or the settings changed); the old meshes are replaced. */
    Rebuild(): Mesh[];
    #private;
}
import type { Path3D } from "../Path/Path3D.js";
import { WaterMaterial } from "../Render3D/Material/WaterMaterial.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";
