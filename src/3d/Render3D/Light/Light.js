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
     * Makes this light follow a parent transform: from now on `position` (and `direction`, when
     * the light has one) are relative to `parent` and `SyncParent` places the light in world
     * space. `SceneManifest3D.Populate` binds point and spot lights with `followParent: true`;
     * the renderer syncs every enabled light that follows a parent once per frame.
     *
     * @param {{ GetMatrix(out?: Float32Array): Float32Array }|null} parent - The Transform3D to follow; null detaches (the light stays where it is).
     * @param {Object} [local] - Parent-relative values; default the light's current ones.
     * @param {number[]} [local.position]
     * @param {number[]} [local.direction]
     * @returns {this}
     */
    FollowParent(parent, { position = /** @type {any} */ (this).position, direction = /** @type {any} */ (this).direction } = {}) {
        if (!parent) {
            this.#follow = null;
            return this;
        }
        this.#follow = {
            parent,
            position: Array.isArray(position) ? [position[0] ?? 0, position[1] ?? 0, position[2] ?? 0] : null,
            direction: Array.isArray(direction) ? normalize3(direction) : null,
            matrix: Mat4.create(),
        };
        return this.SyncParent();
    }

    /**
     * The transform this light follows (see `FollowParent`), or null.
     * @returns {{ GetMatrix(out?: Float32Array): Float32Array }|null}
     */
    get followedParent() {
        return this.#follow?.parent ?? null;
    }

    /**
     * Places a light that follows a parent (`FollowParent`) at its parent's current transform:
     * world position = parent matrix × local position; world direction = the parent's rotation
     * (and scale) applied to the local direction, normalized. Does nothing for other lights.
     * @returns {this}
     */
    SyncParent() {
        const follow = this.#follow;
        if (!follow) return this;
        const m = follow.parent.GetMatrix(follow.matrix);
        // Written in place: the light's own arrays (PointLight / SpotLight always have them).
        const { position, direction } = /** @type {{position?: number[], direction?: number[]}} */ (this);
        if (follow.position && Array.isArray(position)) {
            const [x, y, z] = follow.position;
            position[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
            position[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
            position[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
        if (follow.direction && Array.isArray(direction)) {
            const [x, y, z] = follow.direction;
            const dx = m[0] * x + m[4] * y + m[8] * z;
            const dy = m[1] * x + m[5] * y + m[9] * z;
            const dz = m[2] * x + m[6] * y + m[10] * z;
            const length = Math.hypot(dx, dy, dz);
            if (length > 0) {
                direction[0] = dx / length; direction[1] = dy / length; direction[2] = dz / length;
            }
        }
        return this;
    }

    /** @type {{parent: {GetMatrix(out?: Float32Array): Float32Array}, position: number[]|null, direction: number[]|null, matrix: Float32Array}|null} */
    #follow = null;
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
