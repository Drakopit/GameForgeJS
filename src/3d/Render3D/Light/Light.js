import { Color } from "../Core/Color.js";
import { Mat4 } from "../../../core/Math/Mat4.js";

/**
 * Base class for lights stored by `Scene3D`.
 *
 * @param {Object} [options] - Light values.
 * @param {string} [options.type="light"] - Renderer light category.
 * @param {number[]|Color|string} [options.color] - RGB light color.
 * @param {number} [options.intensity=1] - Light energy.
 */
export class Light {
    constructor({ type = "light", color = Color.White(), intensity = 1 } = {}) {
        this.isLight3D = true;
        this.type = type;
        this.color = Color.ToArray3(color);
        this.intensity = intensity;
        this.enabled = true;
    }

    /**
     * Makes a point or spot light follow a parent transform (opt-in, `followParent`): its current
     * `position` becomes a position in the parent's space and its `direction` (spot) a direction in
     * the parent's space, so the light moves and turns with the parent. `SyncToParent` re-derives
     * the world values; the renderer calls it at the start of every frame. `Follow(null)` detaches
     * the light and keeps its current world values.
     * @param {{GetMatrix(out?: Float32Array): Float32Array}|null} parent - A Transform3D (or anything
     *   with a world `GetMatrix`).
     * @returns {this}
     */
    Follow(parent) {
        const own = /** @type {any} */ (this);
        /** @type {{GetMatrix(out?: Float32Array): Float32Array}|null} The transform this light follows (see `Follow`). */
        this.parent = parent ?? null;
        /** @type {boolean} Whether the light follows `parent` every frame. */
        this.followParent = Boolean(parent);
        if (!parent) return this;
        /** @type {number[]} `position` in the parent's space. */
        this.localPosition = [...(own.position ?? [0, 0, 0])];
        /** @type {number[]|null} A spot's `direction` in the parent's space (null for a point light). */
        this.localDirection = Array.isArray(own.direction) ? [...own.direction] : null;
        this.SyncToParent();
        return this;
    }

    /**
     * Writes the world `position` (and spot `direction`, normalized) of a light that follows its
     * parent (see `Follow`) from the parent's current world matrix. Does nothing otherwise.
     * @returns {boolean} Whether the light was synced.
     */
    SyncToParent() {
        if (!this.followParent || !this.parent || !this.localPosition) return false;
        const m = this.parent.GetMatrix(this.#parentMatrix ??= Mat4.create());
        const own = /** @type {any} */ (this);
        const [x, y, z] = this.localPosition;
        own.position ??= [0, 0, 0];
        own.position[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
        own.position[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        own.position[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        if (this.localDirection && Array.isArray(own.direction)) {
            const [dx, dy, dz] = this.localDirection;
            const wx = m[0] * dx + m[4] * dy + m[8] * dz;
            const wy = m[1] * dx + m[5] * dy + m[9] * dz;
            const wz = m[2] * dx + m[6] * dy + m[10] * dz;
            const length = Math.hypot(wx, wy, wz) || 1;
            own.direction[0] = wx / length;
            own.direction[1] = wy / length;
            own.direction[2] = wz / length;
        }
        return true;
    }

    /** @type {Float32Array|null} Scratch for the parent's world matrix (a sync allocates nothing). */
    #parentMatrix = null;
}

/**
 * Normalizes a three-component direction vector.
 * @param {number[]} vector - Direction candidate.
 * @param {number[]} [fallback] - Value used when fields are missing.
 * @returns {number[]} Unit length direction.
 */
export function normalize3(vector, fallback = [0, -1, 0]) {
    const x = vector?.[0] ?? fallback[0];
    const y = vector?.[1] ?? fallback[1];
    const z = vector?.[2] ?? fallback[2];
    const length = Math.hypot(x, y, z) || 1;
    return [x / length, y / length, z / length];
}
