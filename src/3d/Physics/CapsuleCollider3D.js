import { Collider3D } from "./Collider3D.js";

/**
 * Upright capsule collision volume (a character's body): a segment along world +y with a
 * hemisphere of `radius` at each end. `height` is the total height, caps included (at least
 * `2 * radius`). Bodies do not rotate in `PhysicsWorld3D`, so the axis stays vertical.
 *
 * @param {Object} [options] - Collider settings.
 * @param {number} [options.radius=0.5] - Radius of the caps and the cylinder.
 * @param {number} [options.height=2] - Total height, caps included.
 * @param {number[]} [options.offset] - Local center offset.
 * @param {boolean} [options.isTrigger=false] - Trigger-only marker for games.
 * @param {number} [options.friction=0.6] - Coulomb friction coefficient.
 */
export class CapsuleCollider3D extends Collider3D {
    constructor({ radius = 0.5, height = 2, offset = [0, 0, 0], isTrigger = false, friction = 0.6 } = {}) {
        super({ type: "capsule", offset, isTrigger, friction });
        this.radius = radius;
        this.height = Math.max(height, 2 * radius);
    }

    /**
     * World centers of the bottom and top caps (the ends of the core segment).
     * @param {Transform3D} transform - Object transform.
     * @returns {number[][]} `[bottom, top]`.
     */
    GetSegment(transform) {
        const center = this.GetCenter(transform);
        const half = this.height / 2 - this.radius;
        return [[center[0], center[1] - half, center[2]], [center[0], center[1] + half, center[2]]];
    }
}
