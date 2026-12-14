import { Collider3D } from "./Collider3D.js";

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
    constructor({ radius = 0.5, offset = [0, 0, 0], isTrigger = false, friction = 0.6, restitution = 0, layer = 0, mask = Collider3D.ALL_LAYERS } = {}) {
        super({ type: "sphere", offset, isTrigger, friction, restitution, layer, mask });
        this.radius = radius;
    }

    /** @inheritdoc */
    UnitInertia() {
        const i = 0.4 * this.radius * this.radius;
        return [i, i, i];
    }
}
