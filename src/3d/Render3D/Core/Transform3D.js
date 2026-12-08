import { Mat4 } from "../../../core/Math/Mat4.js";

/**
 * Mutable 3D position, Euler rotation and scale used by Render3D meshes.
 *
 * @param {Object} [options] - Initial transform values.
 * @param {number[]} [options.position] - Three-component world position.
 * @param {Object|number[]} [options.rotation] - Euler rotation in radians.
 * @param {number[]} [options.scale] - Three-component scale.
 * @param {boolean} [options.inheritScale=true] - Opt-out: when false, the parent's scale only
 *     spaces this transform's position and never deforms its shape (`Mat4.attachRigid`).
 *     Scene nodes and model meshes use the default full inheritance.
 */
export class Transform3D {
    constructor({
        position = [0, 0, 0],
        rotation = { x: 0, y: 0, z: 0 },
        scale = [1, 1, 1],
        matrix = null,
        parent = null,
        inheritScale = true,
    } = {}) {
        this.position = [...position];
        this.rotation = {
            x: rotation.x ?? rotation[0] ?? 0,
            y: rotation.y ?? rotation[1] ?? 0,
            z: rotation.z ?? rotation[2] ?? 0,
        };
        this.scale = [...scale];
        this.matrix = matrix ? Mat4.clone(matrix) : null;
        this.parent = parent;
        this.inheritScale = inheritScale;
    }

    /**
     * Updates the transform translation.
     * @param {number} x - World x coordinate.
     * @param {number} y - World y coordinate.
     * @param {number} z - World z coordinate.
     * @returns {Transform3D} This transform.
     */
    SetPosition(x, y, z) {
        this.position[0] = x;
        this.position[1] = y;
        this.position[2] = z;
        return this;
    }

    SetRotation(x, y, z) {
        this.rotation.x = x;
        this.rotation.y = y;
        this.rotation.z = z;
        return this;
    }

    SetScale(x, y = x, z = x) {
        this.scale[0] = x;
        this.scale[1] = y;
        this.scale[2] = z;
        return this;
    }

    /**
     * Produces a local model matrix.
     * @param {Float32Array} [out] - Optional output matrix.
     * @returns {Float32Array} Model matrix.
     */
    GetMatrix(out = Mat4.create()) {
        if (this.matrix) Mat4.copy(out, this.matrix);
        else {
            Mat4.identity(out);
            Mat4.translate(out, out, this.position);
            Mat4.rotateX(out, out, this.rotation.x);
            Mat4.rotateY(out, out, this.rotation.y);
            Mat4.rotateZ(out, out, this.rotation.z);
            Mat4.scale(out, out, this.scale);
        }
        if (this.parent) {
            // The parent's matrix goes to a scratch this transform owns: a chain allocates nothing.
            const parent = this.parent.GetMatrix(this.#parentMatrix ??= Mat4.create());
            if (this.inheritScale) Mat4.multiply(out, parent, out);
            else Mat4.attachRigid(out, parent, out);
        }
        return out;
    }

    /** @type {Float32Array|null} */
    #parentMatrix = null;
}
