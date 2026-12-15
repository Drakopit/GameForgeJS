// @ts-check
import { Component } from "../../core/Component.js";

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
    constructor(skeleton, { screen = null, images = null } = {}) {
        super();
        this.skeleton = skeleton;
        this.screen = screen;
        this.images = images;
        this.vertices = new Float32Array(8);
        /** Draw calls of the last frame (images drawn: regions + mesh triangles). */
        this.drawCalls = 0;
    }

    /** @param {import("../../core/Animation/Skeleton2D.js").Skeleton2D} [skeleton] */
    Draw(skeleton = this.skeleton) {
        const screen = this.screen ?? skeleton?.level?.screen;
        if (screen?.Context) this.DrawTo(screen.Context, skeleton);
    }

    /** @param {string} name */
    Image(name) {
        if (!name) return null;
        return this.images?.[name] ?? this.skeleton?.assets?.images?.[name] ?? this.skeleton?.level?.context?.assets?.images?.[name] ?? null;
    }

    /**
     * Draws the skeleton on a context (its placement on top of the context's transform).
     * @param {CanvasRenderingContext2D} ctx
     * @param {import("../../core/Animation/Skeleton2D.js").Skeleton2D} [skeleton]
     */
    DrawTo(ctx, skeleton = this.skeleton) {
        const data = skeleton?.data;
        if (!data) return;
        this.drawCalls = 0;
        const place = skeleton.Placement();
        ctx.save();
        ctx.translate(place.x, place.y);
        if (place.rotation) ctx.rotate(place.rotation);
        ctx.scale(place.scaleX, place.scaleY);
        const base = ctx.getTransform();
        for (const slot of skeleton.drawOrder) {
            const attachment = skeleton.Attachment(slot);
            if (!attachment) continue;
            const image = this.Image(attachment.image || data.image);
            if (!image) continue;
            const alpha = skeleton.colors[slot * 4 + 3];
            if (alpha <= 0) continue;
            const r = skeleton.colors[slot * 4], g = skeleton.colors[slot * 4 + 1], b = skeleton.colors[slot * 4 + 2];
            ctx.globalAlpha = alpha;
            ctx.globalCompositeOperation = data.slots[slot].blend === "additive" ? "lighter" : "source-over";
            const tinted = r < 1 || g < 1 || b < 1;
            if (tinted && "filter" in ctx) ctx.filter = Tint(r, g, b);
            const width = /** @type {any} */ (image).width ?? 0, height = /** @type {any} */ (image).height ?? 0;
            // Frames are in document units; `imageScale` maps them to the image's pixels (2× atlases).
            const k = data.imageScale;
            const [fx, fy, fw, fh] = attachment.frame ? attachment.frame.map((/** @type {number} */ value) => value * k) : [0, 0, width, height];
            if (attachment.type === "region") this.#region(ctx, skeleton, slot, attachment, image, fx, fy, fw, fh, base);
            else this.#mesh(ctx, skeleton, slot, attachment, image, fx, fy, fw, fh, base);
            if (tinted && "filter" in ctx) ctx.filter = "none";
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
        ctx.setTransform(base);
        if (skeleton.settings?.debugBones) this.#bones(ctx, skeleton);
        ctx.restore();
    }

    /** @param {CanvasRenderingContext2D} ctx @param {any} skeleton @param {number} slot @param {any} attachment @param {CanvasImageSource} image @param {number} fx @param {number} fy @param {number} fw @param {number} fh @param {DOMMatrix} base */
    #region(ctx, skeleton, slot, attachment, image, fx, fy, fw, fh, base) {
        const data = skeleton.data, w = /** @type {number} */ (data.boneIndex.get(data.slots[slot].bone)) * 6, world = skeleton.world;
        const cos = Math.cos(attachment.rotation), sin = Math.sin(attachment.rotation);
        // bone world · T(x, y) · R · S
        const a = world[w] * cos + world[w + 1] * sin, b = -world[w] * sin + world[w + 1] * cos;
        const c = world[w + 2] * cos + world[w + 3] * sin, d = -world[w + 2] * sin + world[w + 3] * cos;
        const tx = world[w] * attachment.x + world[w + 1] * attachment.y + world[w + 4], ty = world[w + 2] * attachment.x + world[w + 3] * attachment.y + world[w + 5];
        ctx.setTransform(base);
        ctx.transform(a * attachment.scaleX, c * attachment.scaleX, b * attachment.scaleY, d * attachment.scaleY, tx, ty);
        ctx.drawImage(image, fx, fy, fw, fh, -attachment.width / 2, -attachment.height / 2, attachment.width, attachment.height);
        this.drawCalls++;
    }

    /** @param {CanvasRenderingContext2D} ctx @param {any} skeleton @param {number} slot @param {any} attachment @param {CanvasImageSource} image @param {number} fx @param {number} fy @param {number} fw @param {number} fh @param {DOMMatrix} base */
    #mesh(ctx, skeleton, slot, attachment, image, fx, fy, fw, fh, base) {
        if (this.vertices.length < attachment.count * 2) this.vertices = new Float32Array(attachment.count * 2);
        const v = this.vertices, uvs = attachment.uvs, triangles = attachment.triangles;
        skeleton.SlotVertices(slot, v);
        // Each triangle is clipped grown by about a device pixel, so neighbours overlap without seams.
        const pixel = 1.2 / Math.max(1e-6, Math.sqrt(base.a * base.a + base.b * base.b));
        for (let t = 0; t < triangles.length; t += 3) {
            const i0 = triangles[t], i1 = triangles[t + 1], i2 = triangles[t + 2];
            const x0 = v[i0 * 2], y0 = v[i0 * 2 + 1], x1 = v[i1 * 2], y1 = v[i1 * 2 + 1], x2 = v[i2 * 2], y2 = v[i2 * 2 + 1];
            const u0 = fx + uvs[i0 * 2] * fw, v0 = fy + uvs[i0 * 2 + 1] * fh, u1 = fx + uvs[i1 * 2] * fw, v1 = fy + uvs[i1 * 2 + 1] * fh, u2 = fx + uvs[i2 * 2] * fw, v2 = fy + uvs[i2 * 2 + 1] * fh;
            // Affine map from image (u, v) to skeleton space (x, y).
            const det = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
            if (Math.abs(det) < 1e-9) continue;
            const a = ((x1 - x0) * (v2 - v0) - (x2 - x0) * (v1 - v0)) / det;
            const b = ((y1 - y0) * (v2 - v0) - (y2 - y0) * (v1 - v0)) / det;
            const c = ((x2 - x0) * (u1 - u0) - (x1 - x0) * (u2 - u0)) / det;
            const d = ((y2 - y0) * (u1 - u0) - (y1 - y0) * (u2 - u0)) / det;
            const e = x0 - a * u0 - c * v0, f = y0 - b * u0 - d * v0;
            ctx.setTransform(base);
            ctx.save();
            // Clip to the triangle, pushed out by half a pixel so neighbours meet without seams.
            const cx = (x0 + x1 + x2) / 3, cy = (y0 + y1 + y2) / 3;
            ctx.beginPath();
            const g0 = pixel / (Math.sqrt((x0 - cx) * (x0 - cx) + (y0 - cy) * (y0 - cy)) || 1), g1 = pixel / (Math.sqrt((x1 - cx) * (x1 - cx) + (y1 - cy) * (y1 - cy)) || 1), g2 = pixel / (Math.sqrt((x2 - cx) * (x2 - cx) + (y2 - cy) * (y2 - cy)) || 1);
            ctx.moveTo(x0 + (x0 - cx) * g0 * 2, y0 + (y0 - cy) * g0 * 2);
            ctx.lineTo(x1 + (x1 - cx) * g1 * 2, y1 + (y1 - cy) * g1 * 2);
            ctx.lineTo(x2 + (x2 - cx) * g2 * 2, y2 + (y2 - cy) * g2 * 2);
            ctx.closePath();
            ctx.clip();
            ctx.transform(a, b, c, d, e, f);
            ctx.drawImage(image, 0, 0);
            ctx.restore();
            this.drawCalls++;
        }
    }

    /** @param {CanvasRenderingContext2D} ctx @param {any} skeleton */
    #bones(ctx, skeleton) {
        const world = skeleton.world;
        ctx.lineWidth = 2 / Math.max(1e-3, Math.abs(skeleton.settings.scale));
        ctx.strokeStyle = "rgba(80, 220, 255, 0.9)";
        ctx.fillStyle = "rgba(255, 220, 80, 0.9)";
        skeleton.data.bones.forEach((/** @type {any} */ bone, /** @type {number} */ index) => {
            const w = index * 6, x = world[w + 4], y = world[w + 5];
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + world[w] * bone.length, y + world[w + 2] * bone.length);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(x, y, 3 * ctx.lineWidth, 0, Math.PI * 2);
            ctx.fill();
        });
    }

    OnDestroy() {
        super.OnDestroy();
        this.skeleton = /** @type {any} */ (null);
        this.screen = null;
    }
}

/** The tint approximation: a brightness filter at the colour's mean. @param {number} r @param {number} g @param {number} b */
function Tint(r, g, b) {
    const mean = (r + g + b) / 3;
    return `brightness(${mean.toFixed(3)})`;
}
