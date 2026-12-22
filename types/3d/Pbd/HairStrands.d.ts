/** The scene component name (`node.components.HairStrands`). */
export const HAIR_STRANDS_COMPONENT: "HairStrands";
/** How guide strands are laid out on the head. */
export const HAIR_LAYOUTS: readonly string[];
/**
 * Hair simulated as guide strands (PHY-01): each guide is a chain of particles rooted on a head
 * (its first two particles follow the head's anchor: a node or a bone such as a skinned
 * character's `Head`), with stretch and bending constraints, optional shape stiffness (each
 * particle softly held at its rest place in the head's frame, weaker towards the tip, so a styled
 * cut keeps its shape) and optional follow-the-leader (`followTheLeader`, DFTL: exact lengths).
 * It collides with a sphere around the head and the physics world's colliders, and moves in the
 * scene's wind.
 *
 * Drawn as ribbons (cards facing away from the head) for the guides and `children` interpolated
 * strands per guide (between the guide and its nearest neighbour, offset in the head's frame and
 * clumped towards the tip), with `HairMaterial`: Kajiya-Kay with two shifted specular lobes, a
 * root-to-tip colour and alpha-tested strand coverage. Positions, normals and tangents (the strand
 * direction) are rewritten once per frame in which a fixed step ran (`OnLateUpdate`), with the
 * ribbons' bounds, so the renderer culls the hair; the UVs are sent once. TAA reads the previous
 * upload. Out of view for `offscreenSleep` seconds (or beyond `simulationDistance`) it stops
 * simulating (`PbdBody3D.Awake`).
 *
 * Layouts (`layout`): `scalp` (guides spread over a spherical cap of `headRadius`, falling around
 * the head), `ponytail` (guides from a tie point behind the head, `tie`) or `hang` (#189: guides
 * hanging straight down from a level disc of `spread` around `tie`, roots staggered a little in
 * height: moss and lichen hanging from a branch, tassels, a strand curtain; the head sphere still
 * collides, so give a branch a small `headRadius`). Custom guides: pass
 * `guides` (polylines in the anchor's frame) to the constructor.
 *
 * @example
 * const hair = new HairStrands({ layout: "ponytail", length: 0.45 }, { anchor: new BoneAnchor(animator, "Head"), scene, world });
 * scene.Add(hair.mesh);
 * level.AddEntity(hair);
 */
export class HairStrands extends PbdBody3D {
    /** The `HairStrands` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "Hair Strands";
        fields: readonly any[];
    }>;
    /** A `HairStrands` component's values over the schema defaults. @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * Guide polylines in the head's frame for a layout.
     * @param {Record<string, any>} settings - Resolved values.
     * @returns {Float64Array[]} One polyline (XYZ per point, `segments + 1` points) per guide.
     */
    static Layout(settings: Record<string, any>): Float64Array[];
    /**
     * @param {Record<string, any>|undefined} values - `HairStrands` component values.
     * @param {Object} [options]
     * @param {PbdAnchor|null} [options.anchor] - The head's frame (a `BoneAnchor`, a `TransformAnchor`).
     * @param {any} [options.transform] - Or the head node's transform.
     * @param {Float64Array[]|Array<number[]>|null} [options.guides] - Custom guide polylines (XYZ per point) in the anchor's frame.
     * @param {any} [options.material] - Render material (default: `HairMaterial` from the colours).
     * @param {any} [options.world] - `PhysicsWorld3D`: gravity and colliders.
     * @param {any} [options.scene] - Its wind.
     */
    constructor(values: Record<string, any> | undefined, { anchor, transform, guides, material, world, scene }?: {
        anchor?: PbdAnchor | null;
        transform?: any;
        guides?: Float64Array[] | Array<number[]> | null;
        material?: any;
        world?: any;
        scene?: any;
    });
    /** The head's frame. */
    anchor: PbdAnchor;
    /** Guide polylines at rest, in the anchor's frame. */
    restGuides: Float64Array<ArrayBuffer>[];
    /** First particle of each guide. */
    guideFirst: Int32Array<ArrayBuffer>;
    guideCount: Int32Array<ArrayBuffer>;
    attachLocal: Float64Array<ArrayBuffer>;
    attachTargets: Float64Array<ArrayBuffer>;
    strands: {
        a: number;
        b: number;
        t: number;
        offset: number[];
    }[];
    strandA: Int32Array<ArrayBuffer>;
    strandB: Int32Array<ArrayBuffer>;
    strandT: Float64Array<ArrayBuffer>;
    strandOffset: Float64Array<ArrayBuffer>;
    positions: Float64Array<ArrayBuffer>;
    /** The hair's render mesh (world space; add it to the scene). */
    mesh: Mesh;
    /** Writes the ribbons from the simulation. @param {number} [alpha=1] */
    Sync(alpha?: number): void;
    #private;
}
import { PbdBody3D } from "./PbdBody3D.js";
import type { PbdAnchor } from "./PbdAnchors3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
