/** The scene component name (`node.components.Rope`). */
export const ROPE_COMPONENT: "Rope";
/**
 * @typedef {Object} RopeEnd - What one end of a rope is tied to.
 * @property {PbdAnchor|null} [anchor] - A frame it follows (a node, a bone; `TransformAnchor`, `BoneAnchor`).
 * @property {any} [body] - A `PhysicsWorld3D` body record: the end follows its transform and, if it
 *   is a dynamic rigid body, the rope pulls it (`pullBodies`).
 * @property {number[]} [offset=[0,0,0]] - The point in the anchor's / body's frame.
 * @property {number[]} [position] - A fixed world point (no anchor or body).
 */
/**
 * A rope, chain or cable simulated with XPBD (PHY-01): a chain of particles with stretch and
 * bending constraints, rendered as a tube. Either end may be tied to a node, a bone, a fixed point
 * or a rigid body of the physics world, which the rope then pulls (`pullBodies`: during the rope's
 * step the end particle carries the body's mass and velocity, and the velocity change the rope's
 * constraints give it goes back to the body as an impulse); a free end hangs. It
 * collides with the world's colliders (particles of `radius`) and moves in the scene's wind.
 *
 * @example
 * const rope = new Rope3D({ length: 4, segments: 32 }, { start: { anchor: new TransformAnchor(post.transform) }, end: { body: crate }, world, scene });
 * scene.Add(rope.mesh);
 * level.AddEntity(rope);
 */
export class Rope3D extends PbdBody3D {
    /** The `Rope` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "Rope";
        fields: readonly any[];
    }>;
    /** A `Rope` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * Points of a rope of `length` hung between a and b: a parabolic sag in the vertical plane
     * through both ends (scaled so the arc length is `length`), or straight when taut.
     * @param {number[]} a @param {number[]} b @param {number} length @param {number} n - Points.
     * @returns {Float64Array}
     */
    static InitialShape(a: number[], b: number[], length: number, n: number): Float64Array;
    /**
     * @param {Record<string, any>|undefined} values - `Rope` component values.
     * @param {Object} [options]
     * @param {RopeEnd} [options.start] - The start (default: the world origin).
     * @param {RopeEnd|null} [options.end] - The end (null: free, hanging below the start).
     * @param {any} [options.material] - Render material (default: a StandardMaterial of `color`).
     * @param {any} [options.world] - `PhysicsWorld3D`: gravity, colliders, bodies to pull.
     * @param {any} [options.scene] - Its wind.
     */
    constructor(values: Record<string, any> | undefined, { start, end, material, world, scene }?: {
        start?: RopeEnd;
        end?: RopeEnd | null;
        material?: any;
        world?: any;
        scene?: any;
    });
    /** @type {Array<{ anchor: PbdAnchor, body: any, local: number[], attachment: number, particle: number, tension: Float64Array, start: Float64Array }>} */
    ends: Array<{
        anchor: PbdAnchor;
        body: any;
        local: number[];
        attachment: number;
        particle: number;
        tension: Float64Array;
        start: Float64Array;
    }>;
    first: number;
    count: number;
    /** Interpolated positions (scratch). */
    positions: Float64Array<ArrayBuffer>;
    /** The tube drawn around the rope. */
    tube: PbdTube3D;
    /** The rope's render mesh (world space; add it to the scene). */
    mesh: Mesh;
    /** The force the rope exerted on each pulled rigid body during the last step (N, world). @returns {number[][]} */
    get tensions(): number[][];
    /** Writes the tube from the simulation. @param {number} [alpha=1] */
    Sync(alpha?: number): void;
    #private;
}
/**
 * - What one end of a rope is tied to.
 */
export type RopeEnd = {
    /**
     * - A frame it follows (a node, a bone; `TransformAnchor`, `BoneAnchor`).
     */
    anchor?: PbdAnchor | null;
    /**
     * - A `PhysicsWorld3D` body record: the end follows its transform and, if it
     * is a dynamic rigid body, the rope pulls it (`pullBodies`).
     */
    body?: any;
    /**
     * - The point in the anchor's / body's frame.
     */
    offset?: number[];
    /**
     * - A fixed world point (no anchor or body).
     */
    position?: number[];
};
import { PbdBody3D } from "./PbdBody3D.js";
import { PbdAnchor } from "./PbdAnchors3D.js";
import { PbdTube3D } from "./PbdTube3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
