/** The scene component name (`node.components.Cloth`). */
export const CLOTH_COMPONENT: "Cloth";
/** Where a cloth's geometry comes from. */
export const CLOTH_SOURCES: readonly string[];
/** Which particles of a cloth are pinned. */
export const CLOTH_PINS: readonly string[];
/**
 * Cloth simulated with XPBD (PHY-01): a flag, a cape, a skirt, a curtain, a hammock. Built from a
 * grid or from any triangle mesh (vertices at the same position are welded into one particle, so
 * UV seams and hard edges do not split it); the edges are stretch constraints, the distance across
 * each interior edge a bending constraint, and the long-range attachments (tethers) keep it from
 * stretching under its own weight.
 *
 * Pins (`pin`): a set of vertices that follow an anchor instead of falling: the node's transform
 * (`attachTo`), a bone of an animated character (`BoneAnchor`), or, for a skinned mesh (a skirt
 * modelled on the character), each vertex's own skinned position (`skinned`). With
 * `pin: "vertexColor"` the red channel of COLOR_0 is a painted weight: ≥ `pinThreshold` pins the
 * vertex, and below it the vertex may move at most `(1 - weight) × maxDistance` from its skinned
 * or anchored position (a motion constraint), so a painted gradient blends from rigid to free.
 *
 * The result is a dynamic mesh (`mesh`, world-space positions and smooth normals, two-sided by
 * default: a back layer with flipped normals so any `StandardMaterial` lights both sides) that casts
 * and receives shadows. Its positions are rewritten each fixed step; WebGL3DRenderer keeps the
 * previous upload for TAA motion vectors, so a moving cloth does not smear.
 *
 * Optional: self-collision (a spatial hash), tearing (edges break past `tearFactor` × their rest
 * length, the triangles along a torn edge disappear).
 *
 * @example
 * const flag = new Cloth3D({ width: 1.5, height: 1, resolution: 24, pin: "left" }, { transform: pole.transform, scene, world });
 * scene.Add(flag.mesh);
 * level.AddEntity(flag); // steps at OnFixedUpdate
 */
export class Cloth3D extends PbdBody3D {
    /** The `Cloth` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "Cloth";
        fields: readonly any[];
    }>;
    /** A `Cloth` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * @param {Record<string, any>|undefined} values - `Cloth` component values (undefined = defaults).
     * @param {Object} [options]
     * @param {any} [options.transform] - The node's transform: places a grid, and the default anchor.
     * @param {any} [options.source] - Source mesh (`source: "mesh"`): a Render3D `Mesh` (its world
     *   transform applied). A skinned one needs `animator`.
     * @param {any} [options.animator] - The `SkeletalAnimator` of a skinned source mesh, or of the
     *   model a `bone` belongs to.
     * @param {PbdAnchor|null} [options.anchor] - What the pins follow (default: `transform`).
     * @param {ArrayLike<number>|null} [options.weights] - Pin weights per source vertex (0..1),
     *   in place of COLOR_0 (with `pin: "vertexColor"`).
     * @param {any} [options.material] - Render material (default: a StandardMaterial of `color`,
     *   or the source mesh's).
     * @param {any} [options.world] - `PhysicsWorld3D`: gravity and colliders.
     * @param {any} [options.scene] - Its wind.
     * @param {boolean} [options.hideSource=true] - Hide the source mesh (the cloth replaces it).
     */
    constructor(values: Record<string, any> | undefined, { transform, source, animator, anchor, weights, material, world, scene, hideSource }?: {
        transform?: any;
        source?: any;
        animator?: any;
        anchor?: PbdAnchor | null;
        weights?: ArrayLike<number> | null;
        material?: any;
        world?: any;
        scene?: any;
        hideSource?: boolean;
    });
    transform: any;
    source: any;
    animator: any;
    /** Every source vertex's skinned position (skinned source). */
    skin: SkinnedVertices;
    /** Grid size in vertices. */
    grid: {
        columns: any;
        rows: any;
    };
    weights: Float32Array<ArrayBuffer>;
    /** @type {PbdClothBuild} */
    build: PbdClothBuild;
    anchor: PbdAnchor;
    attachVertex: Int32Array<ArrayBuffer>;
    attachLocal: Float64Array<ArrayBuffer>;
    /** Attachment targets of this step (scratch). */
    attachTargets: Float64Array<ArrayBuffer>;
    vertexCount: number;
    layers: number;
    /** Source vertex corners of each kept triangle. */
    corners: Int32Array<ArrayBuffer>;
    /** 1 = triangle torn away. */
    hidden: Uint8Array<ArrayBuffer>;
    /** Interpolated particle positions and normals (scratch). */
    particlePositions: Float64Array<ArrayBuffer>;
    particleNormals: Float32Array<ArrayBuffer>;
    /** The cloth's render mesh (world space; add it to the scene). */
    mesh: Mesh;
    /**
     * Writes the render mesh from the simulation (interpolated by `alpha`), recomputing normals
     * (tears were applied after their step).
     * @param {number} [alpha=1] - 1 = the last fixed step; `solver.alpha` = between the last two.
     */
    Sync(alpha?: number): void;
    /** Edge of each stretch constraint. */
    edgeOf: Map<any, any>;
    #private;
}
import { PbdBody3D } from "./PbdBody3D.js";
import { SkinnedVertices } from "./PbdAnchors3D.js";
import type { PbdClothBuild } from "../../core/Pbd/PbdBuild.js";
import type { PbdAnchor } from "./PbdAnchors3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
