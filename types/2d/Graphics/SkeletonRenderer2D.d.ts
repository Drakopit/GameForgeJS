/**
 * Draws a `Skeleton2D` on a 2D canvas (the game's screen, or the editor's viewport): slots in
 * draw order, region attachments as transformed image frames, mesh attachments as textured
 * triangles (each triangle an affine-mapped, clipped `drawImage`), slot alpha and additive
 * blending, and the bones when `debugBones` is on. Canvas 2D has no per-draw colour multiply: a
 * slot's RGB tint is approximated by its mean as a `brightness` filter (where the browser
 * supports `filter`); alpha is exact.
 *
 * Images: an attachment's `image`, else the skeleton's `image`, looked up in `images` (a name →
 * image map) or the level's `assets.images`. Frames are in document units times the document's
 * `imageScale` (2 for a 2× atlas).
 *
 * @example
 * const hero = new Skeleton2D({}, { data: heroJson, target: player, renderer: skeleton => new SkeletonRenderer2D(skeleton, { screen }) });
 */
export class SkeletonRenderer2D extends Component {
    /**
     * @param {import("../../core/Animation/Skeleton2D.js").Skeleton2D} skeleton
     * @param {{screen?: {Context: CanvasRenderingContext2D}|null, images?: Record<string, CanvasImageSource>|null}} [options]
     */
    constructor(skeleton: import("../../core/Animation/Skeleton2D.js").Skeleton2D, { screen, images }?: {
        screen?: {
            Context: CanvasRenderingContext2D;
        } | null;
        images?: Record<string, CanvasImageSource> | null;
    });
    skeleton: import("../index.js").Skeleton2D;
    screen: {
        Context: CanvasRenderingContext2D;
    };
    images: Record<string, CanvasImageSource>;
    vertices: Float32Array<ArrayBuffer>;
    /** Draw calls of the last frame (images drawn: regions + mesh triangles). */
    drawCalls: number;
    /** @param {import("../../core/Animation/Skeleton2D.js").Skeleton2D} [skeleton] */
    Draw(skeleton?: import("../../core/Animation/Skeleton2D.js").Skeleton2D): void;
    /** @param {string} name */
    Image(name: string): any;
    /**
     * Draws the skeleton on a context (its placement on top of the context's transform).
     * @param {CanvasRenderingContext2D} ctx
     * @param {import("../../core/Animation/Skeleton2D.js").Skeleton2D} [skeleton]
     */
    DrawTo(ctx: CanvasRenderingContext2D, skeleton?: import("../../core/Animation/Skeleton2D.js").Skeleton2D): void;
    #private;
}
import { Component } from "../../core/Component.js";
