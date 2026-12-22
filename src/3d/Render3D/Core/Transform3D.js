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
     * Produces the model matrix (world, with the parent chain).
     *
     * MF-07: the matrix is cached. It is rebuilt only when the position, rotation, scale or
     * `matrix` values (compared by value, so writing `position[0] = x` directly is seen), or the
     * parent's matrix, changed since the last call; otherwise the cached one is copied. `version`
     * changes exactly when it is rebuilt.
     * @param {Float32Array} [out] - Optional output matrix.
     * @returns {Float32Array} Model matrix.
     */
    GetMatrix(out = Mat4.create()) {
        return Mat4.copy(out, this.#World());
    }

    /** Bumped each time the model matrix changes (read it after, or instead of, `GetMatrix`). */
    get version() {
        this.#World();
        return this.#version;
    }

    /** The cached model matrix, rebuilt when an input changed. */
    #World() {
        let changed = this.#version === 0;
        const local = this.#local, key = this.#key;
        if (this.matrix) {
            const m = this.matrix;
            if (!key.fromMatrix) { key.fromMatrix = true; changed = true; }
            for (let i = 0; i < 16; i++) if (local[i] !== m[i]) { local.set(m); changed = true; break; }
        } else {
            const p = this.position, r = this.rotation, s = this.scale, k = key.values;
            if (key.fromMatrix || k[0] !== p[0] || k[1] !== p[1] || k[2] !== p[2] || k[3] !== r.x || k[4] !== r.y || k[5] !== r.z
                || k[6] !== s[0] || k[7] !== s[1] || k[8] !== s[2]) {
                key.fromMatrix = false;
                k[0] = p[0]; k[1] = p[1]; k[2] = p[2]; k[3] = r.x; k[4] = r.y; k[5] = r.z; k[6] = s[0]; k[7] = s[1]; k[8] = s[2];
                Mat4.identity(local);
                Mat4.translate(local, local, p);
                Mat4.rotateX(local, local, r.x);
                Mat4.rotateY(local, local, r.y);
                Mat4.rotateZ(local, local, r.z);
                Mat4.scale(local, local, s);
                changed = true;
            }
        }
        const parent = this.parent;
        let parentMatrix = null;
        if (parent) {
            if (parent instanceof Transform3D) {
                parentMatrix = parent.#World();
                if (parent.#version !== this.#parentVersion || parent !== this.#parentSeen) { this.#parentVersion = parent.#version; changed = true; }
            } else {
                // Another kind of parent (anything with GetMatrix): read it every time.
                parentMatrix = parent.GetMatrix(this.#parentMatrix ??= Mat4.create());
                changed = true;
            }
        } else if (this.#parentSeen) changed = true;
        this.#parentSeen = parent;
        if (changed) {
            const world = this.#world;
            if (!parentMatrix) world.set(local);
            else if (this.inheritScale) Mat4.multiply(world, parentMatrix, local);
            else Mat4.attachRigid(world, parentMatrix, local);
            this.#version++;
        }
        return this.#world;
    }

    #local = Mat4.create();
    #world = Mat4.create();
    #key = { fromMatrix: false, values: new Float64Array(9).fill(NaN) };
    #version = 0;
    #parentVersion = -1;
    /** @type {any} */
    #parentSeen = null;
    /** @type {Float32Array|null} */
    #parentMatrix = null;
}
