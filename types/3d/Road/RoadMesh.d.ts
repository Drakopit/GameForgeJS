/** The component on a `Path3D` node that builds a road along it (`node.components.RoadMesh`). */
export const ROAD_COMPONENT: "RoadMesh";
/** The road's material slots, in draw order: the lanes, the shoulders, the curbs. */
export const ROAD_MATERIAL_SLOTS: readonly ["lanes", "shoulder", "curb"];
/**
 * The cross-section of a road, in the `RoadMesh` component's `profile`.
 * @typedef {Object} RoadProfile
 * @property {number} width - Paved width, shoulders included (world units); 0 follows the path's
 *   own per-point width.
 * @property {number} lanes - Lanes between the shoulders (their `u` runs 0..lanes across them).
 * @property {number} shoulder - Width of each shoulder.
 * @property {{ width: number, height: number }} curb - Each curb, outside the paved width (width 0: none).
 */
/**
 * The road's triangles as one static collision soup, in the node's space (what a
 * `Collider { shape: "mesh" }` / `MeshCollider3D` consumes): counter-clockwise from the front.
 * @typedef {Object} RoadColliderData
 * @property {Float32Array} positions - XYZ per vertex.
 * @property {Uint32Array} indices - Three per triangle.
 */
/**
 * The surface a road conforms to (`Terrain3D` gives it): world height and normal at world x, z.
 * @typedef {{ HeightAt(x: number, z: number): number, NormalAt(x: number, z: number): number[] }} RoadGround
 */
/**
 * A road mesh generated along a `Path3D` (the canonical `RoadMesh` component on a Path3D node,
 * SC2-03), deterministically at load: a cross-section `profile` of lanes, shoulders and curbs swept
 * along the path's frames, in three material slots (`lanes`, `shoulder`, `curb`: GGX materials in
 * the scene `Material` schema), cut into chunks of `chunkLength` world units that are drawn and
 * frustum-culled on their own.
 *
 * ```json
 * { "id": "road", "type": "Path3D", "components": {
 *     "Path": { "frame": "up", "width": 9, "points": [[0, 0, 0], [80, 2, -10], [160, 4, 30]] },
 *     "RoadMesh": { "profile": { "width": 0, "lanes": 2, "shoulder": 1, "curb": { "width": 0.3, "height": 0.15 } },
 *                   "materials": { "lanes": { "brdf": "ggx", "albedoMap": "asphalt_lanes" } } } } }
 * ```
 *
 * Geometry. A ring of the cross-section is placed every `step` world units or less along the arc
 * length (rings at every chunk boundary), across the frame's binormal and up its normal, so the
 * path's `tilt` banks the road; use the path's `frame: "up"` for a road (no roll on climbing
 * turns). Left to right: curb (outer face, top, inner face), shoulder, lanes, shoulder, curb. The
 * paved width is `profile.width`, or the path's width at each point when 0, the same band a
 * terrain's `flattenPath` modifier flattens by default. Strips are flat-shaded per face (vertices
 * are not shared between strips of different direction) and wound counter-clockwise from outside.
 *
 * Chunks and seams. A chunk boundary ring is computed once from its arc length and written into
 * both chunks, so adjacent chunks share their boundary vertices bit for bit (gap 0). `v` is the arc
 * length over `uvScale` everywhere, so it is continuous across chunks (a closed path's last ring
 * repeats the first with `v` = length / uvScale). Across, the lanes' `u` runs 0..lanes (one lane
 * per texture repeat: lane markings line up), the shoulders' and curbs' `u` is world units over
 * `uvScale`.
 *
 * Ground. `conform` names a `Terrain3D` node: every vertex is dropped onto it (`HeightAt` +
 * `conformOffset`, curb tops `curb.height` above), and the top normals are the terrain's.
 *
 * Collision. With `collider` (default), `collider` holds the road's triangles in the node's space
 * (`RoadColliderData`), and the road's chunk meshes are the node's meshes, which is what a
 * `Collider { shape: "mesh" }` on the node consumes.
 *
 * Space. Positions are in the path node's space (the path's points), drawn under the node
 * `transform`.
 *
 * @example
 * const road = new RoadMesh({ path, profile: { lanes: 2, shoulder: 1, curb: { width: 0.3, height: 0.15 } } });
 * for (const mesh of road.meshes) scene.Add(mesh);
 * world.AddBody({ object: { transform: road.transform }, collider: new MeshCollider3D(road.collider) });
 */
export class RoadMesh {
    /** The `RoadMesh` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "Road Mesh";
        fields: readonly any[];
    }>;
    /** A `RoadMesh` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * A profile with every field present and clamped (`lanes` >= 1, widths >= 0).
     * @param {any} value
     * @returns {RoadProfile}
     */
    static Profile(value: any): RoadProfile;
    /**
     * @param {Record<string, any> & { path: Path3D, transform?: Transform3D, name?: string, ground?: RoadGround|null, materials?: any }} options
     *   - `RoadMesh` component values, the path, the node transform (default: the path's), a name,
     *   the ground to conform to (`conform` is the scene's id of it), and `materials`: per slot
     *   either a material instance or a definition (definitions here become `StandardMaterial`s;
     *   `SceneManifest3D` creates them with textures).
     */
    constructor({ path, transform, name, ground, ...values }: Record<string, any> & {
        path: Path3D;
        transform?: Transform3D;
        name?: string;
        ground?: RoadGround | null;
        materials?: any;
    });
    name: string;
    path: Path3D;
    /** @type {Transform3D} */
    transform: Transform3D;
    profile: any;
    uvScale: any;
    step: any;
    chunkLength: any;
    conformOffset: any;
    /** @type {Record<string, any>} One material per slot. */
    materials: Record<string, any>;
    /** @type {RoadColliderData|null} The static collision soup (null without `collider`). */
    collider: RoadColliderData | null;
    /** The ground the road is draped on, or null. */
    get ground(): RoadGround;
    /** @type {{ start: number, end: number, meshes: Record<string, Mesh|null> }[]} */
    chunks: {
        start: number;
        end: number;
        meshes: Record<string, Mesh | null>;
    }[];
    /** @type {Mesh[]} Every chunk's meshes, chunk by chunk in slot order. */
    meshes: Mesh[];
    /**
     * Drapes the road on a ground (a `Terrain3D`), or lifts it back onto the path with null, and
     * rebuilds the chunks' vertices in place (same topology; one buffer update per mesh).
     * @param {RoadGround|null} ground
     */
    Conform(ground: RoadGround | null): void;
    /** Triangles drawn, all chunks and slots. */
    get triangleCount(): number;
    /**
     * Every triangle of the road as one soup in the node's space (`RoadColliderData`), chunk by
     * chunk in slot order: what a static `Collider { shape: "mesh" }` / `MeshCollider3D` takes.
     * @returns {RoadColliderData}
     */
    ColliderData(): RoadColliderData;
    #private;
}
/**
 * The cross-section of a road, in the `RoadMesh` component's `profile`.
 */
export type RoadProfile = {
    /**
     * - Paved width, shoulders included (world units); 0 follows the path's
     * own per-point width.
     */
    width: number;
    /**
     * - Lanes between the shoulders (their `u` runs 0..lanes across them).
     */
    lanes: number;
    /**
     * - Width of each shoulder.
     */
    shoulder: number;
    /**
     * - Each curb, outside the paved width (width 0: none).
     */
    curb: {
        width: number;
        height: number;
    };
};
/**
 * The road's triangles as one static collision soup, in the node's space (what a
 * `Collider { shape: "mesh" }` / `MeshCollider3D` consumes): counter-clockwise from the front.
 */
export type RoadColliderData = {
    /**
     * - XYZ per vertex.
     */
    positions: Float32Array;
    /**
     * - Three per triangle.
     */
    indices: Uint32Array;
};
/**
 * The surface a road conforms to (`Terrain3D` gives it): world height and normal at world x, z.
 */
export type RoadGround = {
    HeightAt(x: number, z: number): number;
    NormalAt(x: number, z: number): number[];
};
import type { Path3D } from "../Path/Path3D.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
