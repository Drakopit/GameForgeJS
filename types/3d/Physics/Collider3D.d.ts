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
    constructor({ type, offset, isTrigger, friction }?: {
        type?: string;
        offset?: number[];
        isTrigger?: boolean;
        friction?: number;
    });
    type: string;
    offset: number[];
    isTrigger: boolean;
    friction: number;
    /**
     * Computes the collision center in world coordinates.
     * @param {Transform3D} transform - Object transform.
     * @returns {number[]} World center position.
     */
    GetCenter(transform: Transform3D): number[];
}
