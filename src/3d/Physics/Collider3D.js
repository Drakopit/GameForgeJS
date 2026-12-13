/**
 * Base collision volume offset from a Render3D object's transform.
 *
 * `type` is the shape (`"sphere"`, `"box"`, `"capsule"`, `"heightfield"`): the canonical
 * `Collider { shape }` of the scene model.
 *
 * @param {Object} [options] - Collider settings.
 * @param {string} [options.type="collider"] - Collision shape category.
 * @param {number[]} [options.offset] - Local center offset.
 * @param {boolean} [options.isTrigger=false] - Trigger-only marker for games.
 * @param {number} [options.friction=0.6] - Coulomb friction coefficient (contacts average the two
 *   colliders' values). Used by heightfield contacts.
 */
export class Collider3D {
    constructor({ type = "collider", offset = [0, 0, 0], isTrigger = false, friction = 0.6 } = {}) {
        this.type = type;
        this.offset = [...offset];
        this.isTrigger = isTrigger;
        this.friction = Math.max(0, Number(friction) || 0);
    }

    /**
     * Computes the collision center in world coordinates.
     * @param {Transform3D} transform - Object transform.
     * @returns {number[]} World center position.
     */
    GetCenter(transform) {
        return [
            transform.position[0] + this.offset[0],
            transform.position[1] + this.offset[1],
            transform.position[2] + this.offset[2],
        ];
    }
}
