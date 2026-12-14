import { Collider3D } from "./Collider3D.js";

/**
 * Upright capsule collision volume (a character's body): a segment along world +y with a
 * hemisphere of `radius` at each end. `height` is the total height, caps included (at least
 * `2 * radius`). On a static or translating body the axis stays vertical (world +y); on a rotating
 * body (`Rigidbody3D.rotates`) it is the body's local +y and turns with it.
 *
 * @param {Object} [options] - Collider settings.
 * @param {number} [options.radius=0.5] - Radius of the caps and the cylinder.
 * @param {number} [options.height=2] - Total height, caps included.
 * @param {number[]} [options.offset] - Local center offset.
 * @param {boolean} [options.isTrigger=false] - Trigger-only marker for games.
 * @param {number} [options.friction=0.6] - Coulomb friction coefficient.
 * @param {number} [options.restitution=0] - Share of the impact speed returned on contact (rotating bodies).
 * @param {number} [options.layer=0] - Collision layer, 0..31.
 * @param {number} [options.mask=0xFFFFFFFF] - Layers it collides with (bit n = layer n).
 */
export class CapsuleCollider3D extends Collider3D {
    constructor({ radius = 0.5, height = 2, offset = [0, 0, 0], isTrigger = false, friction = 0.6, restitution = 0, layer = 0, mask = Collider3D.ALL_LAYERS } = {}) {
        super({ type: "capsule", offset, isTrigger, friction, restitution, layer, mask });
        this.radius = radius;
        this.height = Math.max(height, 2 * radius);
    }

    /**
     * World centers of the bottom and top caps (the ends of the core segment).
     * @param {Transform3D} transform - Object transform.
     * @param {number[]|null} [rotation=null] - A rotating body's rotation (row-major 3x3): the
     *   axis is its local +y. Null: upright.
     * @returns {number[][]} `[bottom, top]`.
     */
    GetSegment(transform, rotation = null) {
        const center = this.GetCenter(transform, rotation);
        const half = this.height / 2 - this.radius;
        if (rotation) {
            const axis = [rotation[1] * half, rotation[4] * half, rotation[7] * half];
            return [[center[0] - axis[0], center[1] - axis[1], center[2] - axis[2]], [center[0] + axis[0], center[1] + axis[1], center[2] + axis[2]]];
        }
        return [[center[0], center[1] - half, center[2]], [center[0], center[1] + half, center[2]]];
    }

    /** @inheritdoc */
    UnitInertia() {
        // A cylinder of length L plus two hemispheres, uniform density, axis along +y.
        const r = this.radius, length = this.height - 2 * r;
        const cylinder = Math.PI * r * r * length, caps = (4 / 3) * Math.PI * r * r * r;
        const mc = cylinder / (cylinder + caps), ms = caps / (cylinder + caps);
        const axial = mc * r * r / 2 + ms * 0.4 * r * r;
        const transverse = mc * (length * length / 12 + r * r / 4) + ms * (0.4 * r * r + length * length / 4 + 3 * length * r / 8);
        return [transverse, axial, transverse];
    }
}
