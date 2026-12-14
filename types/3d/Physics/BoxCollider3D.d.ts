/**
 * Box collision volume for platforms, solid scenery and crates. On a static body or a translating
 * one it is axis-aligned (`GetBounds`; the transform's rotation is not used). On a rotating body
 * (`Rigidbody3D.rotates`) it is an oriented box that turns with the body.
 *
 * @param {Object} [options] - Collider settings.
 * @param {number[]} [options.size] - Width, height and depth.
 * @param {number[]} [options.offset] - Local center offset.
 * @param {number} [options.restitution=0] - Share of the impact speed returned on contact (rotating bodies).
 * @param {number} [options.layer=0] - Collision layer, 0..31.
 * @param {number} [options.mask=0xFFFFFFFF] - Layers it collides with (bit n = layer n).
 */
export class BoxCollider3D extends Collider3D {
    constructor({ size, offset, isTrigger, friction, restitution, layer, mask }?: {
        size?: number[];
        offset?: number[];
        isTrigger?: boolean;
        friction?: number;
        restitution?: number;
        layer?: number;
        mask?: number;
    });
    size: number[];
    /**
     * Computes axis-aligned minimum and maximum world corners.
     * @param {Transform3D} transform - Object transform.
     * @returns {Object} Bounds containing `min` and `max` arrays.
     */
    GetBounds(transform: Transform3D): any;
}
import { Collider3D } from "./Collider3D.js";
