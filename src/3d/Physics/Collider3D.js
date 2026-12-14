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
 *   colliders' values). Used by heightfield contacts and by round bodies against boxes, spheres
 *   and capsules (a sphere on a box keeps its frictionless contact).
 * @param {number} [options.restitution=0] - Share of the impact speed returned on contact by a
 *   rotating body (`Rigidbody3D.rotates`); a contact uses the larger of both colliders' values and
 *   the bodies' `bounciness`.
 * @param {number} [options.layer=0] - Collision layer, 0..31: the bit this collider sets in others' `mask`.
 * @param {number} [options.mask=0xFFFFFFFF] - Layers this collider collides with (bit n = layer n).
 *   Two colliders touch only when each one's mask has the other's layer.
 */
export class Collider3D {
    /** Every layer: the default `mask`. */
    static ALL_LAYERS = 0xFFFFFFFF;

    constructor({ type = "collider", offset = [0, 0, 0], isTrigger = false, friction = 0.6, restitution = 0, layer = 0, mask = Collider3D.ALL_LAYERS } = {}) {
        this.type = type;
        this.offset = [...offset];
        this.isTrigger = isTrigger;
        this.friction = Math.max(0, Number(friction) || 0);
        this.restitution = Math.min(1, Math.max(0, Number(restitution) || 0));
        this.layer = Math.min(31, Math.max(0, Math.trunc(Number(layer) || 0)));
        this.mask = Number(mask) >>> 0;
    }

    /**
     * Whether this collider and another may touch: each one's `mask` has the other's `layer`.
     * @param {Collider3D} other
     * @returns {boolean}
     */
    Collides(other) {
        return Collider3D.MaskHas(this.mask, other.layer) && Collider3D.MaskHas(other.mask, this.layer);
    }

    /**
     * Whether a layer mask includes a layer.
     * @param {number} mask - Bit n = layer n.
     * @param {number} layer - 0..31.
     * @returns {boolean}
     */
    static MaskHas(mask, layer) {
        return ((mask >>> 0) & (1 << layer) >>> 0) !== 0;
    }

    /**
     * Computes the collision center in world coordinates.
     * @param {Transform3D} transform - Object transform.
     * @param {number[]|null} [rotation=null] - The body's rotation (row-major 3x3) for a rotating
     *   body (`Rigidbody3D.rotates`): the offset turns with it. Null: the offset is in world axes.
     * @returns {number[]} World center position.
     */
    GetCenter(transform, rotation = null) {
        const o = this.offset;
        if (rotation) {
            const r = rotation;
            return [
                transform.position[0] + r[0] * o[0] + r[1] * o[1] + r[2] * o[2],
                transform.position[1] + r[3] * o[0] + r[4] * o[1] + r[5] * o[2],
                transform.position[2] + r[6] * o[0] + r[7] * o[1] + r[8] * o[2],
            ];
        }
        return [
            transform.position[0] + o[0],
            transform.position[1] + o[1],
            transform.position[2] + o[2],
        ];
    }

    /**
     * Principal moments of inertia per unit mass about the collider's centre of mass, in body axes
     * (a rotating body's tensor is `mass` times this): 3 numbers, or a full row-major 3x3 tensor
     * (9 numbers) for a shape whose principal axes are not the body's (`ConvexCollider3D`). A shape
     * without a volume of its own (a heightfield) answers a 1 m sphere's.
     * @returns {number[]}
     */
    UnitInertia() {
        return [0.1, 0.1, 0.1];
    }

    /**
     * The centre of the shape's volume in body space (a rotating body's centre of mass before its
     * `centerOfMass` shift): the `offset`, for the symmetric shapes.
     * @returns {number[]}
     */
    MassCenter() {
        return [...this.offset];
    }
}
