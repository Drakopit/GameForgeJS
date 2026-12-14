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
        /**
         * The node transform this light follows (see `Follow`), or null: a light without one
         * keeps the position and direction it was given.
         * @type {{transform: {GetMatrix: (out?: Float32Array) => Float32Array}, matrix: Float32Array, seen: Float32Array, local: number[]|null, localDirection: number[]|null}|null}
         */
        this.follow = null;
    }

    /**
     * Makes the light follow a node transform (a `Transform3D`, usually a scene node's, whose
     * parent chain moves it): its current `position` and `direction` (when it has them) are kept
     * as offsets in that transform's current frame, and `UpdateFollow` re-applies them whenever
     * the transform's world matrix changes. The renderer calls `UpdateFollow` at the start of
     * every frame. While the transform does not move, the light's values are never written, so a
     * static scene draws exactly as without it. `SceneManifest3D` makes `Light3D` scene nodes
     * follow their node (and so their parent: headlights under a vehicle).
     * @param {{GetMatrix: (out?: Float32Array) => Float32Array}|null} transform - Null stops following.
     * @returns {this}
     */
    Follow(transform) {
        if (!transform) { this.follow = null; return this; }
        const matrix = transform.GetMatrix(Mat4.create());
        const inverse = Mat4.invert(new Float64Array(16), matrix);
        if (!inverse) throw new RangeError("A light cannot follow a singular transform.");
        const self = /** @type {any} */ (this);
        const local = Array.isArray(self.position) ? transformPoint(inverse, self.position) : null;
        const localDirection = Array.isArray(self.direction) ? transformVector(inverse, self.direction) : null;
        this.follow = { transform, matrix, seen: Mat4.clone(matrix), local, localDirection };
        return this;
    }

    /**
     * Places the light from the transform it follows (see `Follow`), when that transform's world
     * matrix changed since it was last seen. Without `follow` this does nothing.
     * @returns {boolean} True when the light was moved.
     */
    UpdateFollow() {
        const follow = this.follow;
        if (!follow) return false;
        const matrix = follow.transform.GetMatrix(follow.matrix);
        const seen = follow.seen;
        let same = true;
        for (let i = 0; i < 16; i++) if (matrix[i] !== seen[i]) { same = false; break; }
        if (same) return false;
        seen.set(matrix);
        const self = /** @type {any} */ (this);
        if (follow.local) self.position = transformPoint(matrix, follow.local);
        if (follow.localDirection) self.direction = normalize3(transformVector(matrix, follow.localDirection), self.direction);
        return true;
    }
}

/** A column-major 4x4 matrix applied to a point. */
function transformPoint(m, [x, y, z]) {
    return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
    ];
}

/** A column-major 4x4 matrix applied to a direction (no translation). */
function transformVector(m, [x, y, z]) {
    return [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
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
