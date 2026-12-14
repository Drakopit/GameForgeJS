/**
 * Sphere collision volume typically paired with a moving player body.
 *
 * @param {Object} [options] - Collider settings.
 * @param {number} [options.radius=0.5] - Sphere radius.
 * @param {number[]} [options.offset] - Local center offset.
 * @param {number} [options.restitution=0] - Share of the impact speed returned on contact (rotating bodies).
 * @param {number} [options.layer=0] - Collision layer, 0..31.
 * @param {number} [options.mask=0xFFFFFFFF] - Layers it collides with (bit n = layer n).
 */
export class SphereCollider3D extends Collider3D {
    constructor({ radius, offset, isTrigger, friction, restitution, layer, mask }?: {
        radius?: number;
        offset?: number[];
        isTrigger?: boolean;
        friction?: number;
        restitution?: number;
        layer?: number;
        mask?: number;
    });
    radius: number;
}
import { Collider3D } from "./Collider3D.js";
