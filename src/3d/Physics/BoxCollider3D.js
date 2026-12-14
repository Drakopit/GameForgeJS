import { Collider3D } from "./Collider3D.js";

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
    constructor({ size = [1, 1, 1], offset = [0, 0, 0], isTrigger = false, friction = 0.6, restitution = 0, layer = 0, mask = Collider3D.ALL_LAYERS } = {}) {
        super({ type: "box", offset, isTrigger, friction, restitution, layer, mask });
        this.size = [...size];
    }

    /** @inheritdoc */
    UnitInertia() {
        const [x, y, z] = this.size.map(value => value * value);
        return [(y + z) / 12, (x + z) / 12, (x + y) / 12];
    }

    /**
     * Computes axis-aligned minimum and maximum world corners.
     * @param {Transform3D} transform - Object transform.
     * @returns {Object} Bounds containing `min` and `max` arrays.
     */
    GetBounds(transform) {
        const center = this.GetCenter(transform);
        const half = [this.size[0] / 2, this.size[1] / 2, this.size[2] / 2];

        return {
            min: [center[0] - half[0], center[1] - half[1], center[2] - half[2]],
            max: [center[0] + half[0], center[1] + half[1], center[2] + half[2]],
        };
    }
}
