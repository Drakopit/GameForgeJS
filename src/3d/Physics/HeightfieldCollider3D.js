import { Collider3D } from "./Collider3D.js";
/** @import { Terrain3D } from "../Terrain/Terrain3D.js" */

/**
 * Static height-field collision shape driven by a `Terrain3D` (the canonical
 * `Collider { shape: "heightfield" }`). The surface is the terrain's own bilinear surface:
 * contacts use `Terrain3D.HeightAt` / `NormalAt` and rays use `Terrain3D.Raycast`, so physics,
 * picking and rendering agree, and a sculpted terrain (`SetHeights`) collides as drawn. The
 * terrain's transform places it (its `offset` is unused); outside the terrain's x/z extent there
 * is no surface.
 *
 * @example
 * world.AddBody({ object: terrain, collider: new HeightfieldCollider3D({ terrain }) });
 */
export class HeightfieldCollider3D extends Collider3D {
    /**
     * @param {Object} options - Collider settings.
     * @param {Terrain3D} options.terrain - The terrain that is the surface.
     * @param {boolean} [options.isTrigger=false] - Trigger-only marker for games.
     * @param {number} [options.friction=0.6] - Coulomb friction coefficient.
     * @param {number} [options.restitution=0] - Share of the impact speed returned on contact (rotating bodies).
 * @param {number} [options.layer=0] - Collision layer, 0..31.
     * @param {number} [options.mask=0xFFFFFFFF] - Layers it collides with (bit n = layer n).
     */
    constructor({ terrain, isTrigger = false, friction = 0.6, restitution = 0, layer = 0, mask = Collider3D.ALL_LAYERS } = {}) {
        if (!terrain || typeof terrain.HeightAt !== "function") throw new TypeError("HeightfieldCollider3D: `terrain` must be a Terrain3D.");
        super({ type: "heightfield", isTrigger, friction, restitution, layer, mask });
        /** The terrain that is the surface. */
        this.terrain = terrain;
    }
}
