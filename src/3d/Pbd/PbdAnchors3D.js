import { Mat4 } from "../../core/Math/Mat4.js";

/**
 * Something PBD particles attach to (PHY-01): a frame in the world whose matrix is read every
 * fixed step. Particles are bound in the frame's local space when they are attached
 * (`Local`) and follow it from then on (`Point`).
 */
export class PbdAnchor {
    constructor() {
        /** Scratch world matrix (column-major). */
        this.matrix = Mat4.create();
        this.inverse = Mat4.create();
    }

    /**
     * The frame's current world matrix.
     * @param {Float32Array} out
     * @returns {Float32Array}
     */
    Matrix(out) {
        return Mat4.identity(out);
    }

    /**
     * A point given in the frame, in world space, written to `out[offset..offset+2]`.
     * @param {ArrayLike<number>} local @param {Float64Array|Float32Array|number[]} out @param {number} [offset=0]
     */
    Point(local, out, offset = 0) {
        const m = this.Matrix(this.matrix);
        const x = local[0], y = local[1], z = local[2];
        out[offset] = m[0] * x + m[4] * y + m[8] * z + m[12];
        out[offset + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        out[offset + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    }

    /**
     * Many points given in the frame (3 numbers each), in world space (the matrix is read once).
     * @param {ArrayLike<number>} local @param {number} count @param {Float64Array|Float32Array} out
     * @returns {Float64Array|Float32Array}
     */
    Points(local, count, out) {
        const m = this.Matrix(this.matrix);
        for (let k = 0; k < count * 3; k += 3) {
            const x = local[k], y = local[k + 1], z = local[k + 2];
            out[k] = m[0] * x + m[4] * y + m[8] * z + m[12];
            out[k + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
            out[k + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
        return out;
    }

    /**
     * A world point in the frame's local space (binding).
     * @param {ArrayLike<number>} world
     * @returns {number[]}
     */
    Local(world) {
        const m = this.Matrix(this.matrix);
        if (!Mat4.invert(this.inverse, m)) return [world[0] - m[12], world[1] - m[13], world[2] - m[14]];
        const i = this.inverse, x = world[0], y = world[1], z = world[2];
        return [i[0] * x + i[4] * y + i[8] * z + i[12], i[1] * x + i[5] * y + i[9] * z + i[13], i[2] * x + i[6] * y + i[10] * z + i[14]];
    }
}

/** A fixed world frame (a point in space). */
export class FixedAnchor extends PbdAnchor {
    /** @param {number[]} [position=[0,0,0]] */
    constructor(position = [0, 0, 0]) {
        super();
        this.position = [...position];
    }

    /** @param {Float32Array} out */
    Matrix(out) {
        Mat4.identity(out);
        out[12] = this.position[0]; out[13] = this.position[1]; out[14] = this.position[2];
        return out;
    }
}

/**
 * A `Transform3D`'s frame (a scene node, a rigid body's transform: `PhysicsWorld3D` writes a
 * rotating body's orientation to it), parents included.
 */
export class TransformAnchor extends PbdAnchor {
    /** @param {{ GetMatrix?: (out?: Float32Array) => Float32Array, position?: number[] }} transform */
    constructor(transform) {
        super();
        this.transform = transform;
    }

    /** @param {Float32Array} out */
    Matrix(out) {
        const t = this.transform;
        if (typeof t.GetMatrix === "function") return t.GetMatrix(out);
        Mat4.identity(out);
        out[12] = t.position?.[0] ?? 0; out[13] = t.position?.[1] ?? 0; out[14] = t.position?.[2] ?? 0;
        return out;
    }
}

/**
 * A bone of an animated model (`SkeletalAnimator`): the model's transform times the bone's pose
 * world matrix (`animator.pose.world`), as the renderer places the skinned mesh. Reads the pose
 * only; whatever updates it (the animator's `Update` / `ApplyPose`) runs before the fixed step.
 */
export class BoneAnchor extends PbdAnchor {
    /**
     * @param {{ pose: { world: Float32Array[], nodes: Array<{ name?: string, index: number }> }, model?: { transform?: any } }} animator
     * @param {string|number} bone - Node name or index.
     * @param {{ transform?: any }|null} [model] - Defaults to `animator.model`.
     */
    constructor(animator, bone, model = null) {
        super();
        this.animator = animator;
        const nodes = animator.pose.nodes;
        const index = typeof bone === "number" ? bone : nodes.findIndex(node => node.name === bone);
        if (index < 0 || index >= nodes.length) throw new Error(`BoneAnchor: no bone "${bone}".`);
        this.index = index;
        this.model = model ?? animator.model ?? null;
        this.#modelMatrix = Mat4.create();
    }

    #modelMatrix;

    /** @param {Float32Array} out */
    Matrix(out) {
        const bone = this.animator.pose.world[this.index];
        const t = this.model?.transform;
        if (t && typeof t.GetMatrix === "function") return Mat4.multiply(out, t.GetMatrix(this.#modelMatrix), bone);
        return Mat4.copy(out, bone);
    }
}

/**
 * World positions of chosen vertices of a skinned mesh under an animator's current pose: linear
 * blend skinning of the mesh's bind positions (`Σ w · jointWorld · inverseBind · p`, then the
 * model's transform), on the CPU, for those vertices only. Works whether the mesh itself is
 * skinned on the GPU (`GpuSkin`) or the CPU; reads the pose and never writes it.
 */
export class SkinnedVertices {
    /**
     * @param {any} mesh - A skinned mesh (`mesh.modelPart` with `skin`, `joints`, `weights`).
     * @param {any} animator - Its `SkeletalAnimator`.
     * @param {ArrayLike<number>} vertices - Vertex indices to follow.
     * @param {ArrayLike<number>|null} [bindPositions=null] - Bind-pose positions (default: the
     *   animator's CPU deformer copy, else the mesh's geometry).
     */
    constructor(mesh, animator, vertices, bindPositions = null) {
        const part = mesh.modelPart;
        if (!part?.skin || !part.joints || !part.weights) throw new Error("SkinnedVertices: the mesh is not skinned.");
        this.mesh = mesh;
        this.animator = animator;
        this.part = part;
        this.vertices = Int32Array.from(vertices);
        const deformer = animator.deformers?.find(candidate => candidate.mesh === mesh && candidate.positions);
        /** Bind-pose positions (3 per vertex of the mesh). */
        this.bind = Float32Array.from(bindPositions ?? deformer?.positions ?? mesh.geometry.positions);
        const joints = part.skin.joints.length;
        /** Per joint: jointWorld · inverseBind (column-major 4x4s). */
        this.palette = new Float32Array(joints * 16);
        this.#scratch = Mat4.create();
        this.#model = Mat4.create();
        this.#identity = Mat4.create();
        /** @type {Float32Array[]} Each joint's inverse bind matrix (views made once). */
        this.binds = part.skin.joints.map((_, j) => part.skin.inverseBindMatrices ? part.skin.inverseBindMatrices.subarray(j * 16, j * 16 + 16) : this.#identity);
    }

    #scratch;
    #model;
    #identity;

    /**
     * Writes the world positions of the vertices (3 each, in `vertices` order).
     * @param {Float64Array|Float32Array} out
     * @returns {Float64Array|Float32Array}
     */
    Positions(out) {
        const part = this.part, pose = this.animator.pose, skin = part.skin, palette = this.palette;
        for (let j = 0; j < skin.joints.length; j++) {
            Mat4.multiply(this.#scratch, pose.world[skin.joints[j]], this.binds[j]);
            palette.set(this.#scratch, j * 16);
        }
        const t = this.animator.model?.transform;
        const m = t && typeof t.GetMatrix === "function" ? t.GetMatrix(this.#model) : Mat4.identity(this.#model);
        const J = part.joints, W = part.weights, P = this.bind;
        for (let k = 0; k < this.vertices.length; k++) {
            const v = this.vertices[k], px = P[v * 3], py = P[v * 3 + 1], pz = P[v * 3 + 2];
            let x = 0, y = 0, z = 0, total = 0;
            for (let i = 0; i < 4; i++) {
                const weight = W[v * 4 + i];
                if (weight <= 0) continue;
                const o = J[v * 4 + i] * 16;
                x += weight * (palette[o] * px + palette[o + 4] * py + palette[o + 8] * pz + palette[o + 12]);
                y += weight * (palette[o + 1] * px + palette[o + 5] * py + palette[o + 9] * pz + palette[o + 13]);
                z += weight * (palette[o + 2] * px + palette[o + 6] * py + palette[o + 10] * pz + palette[o + 14]);
                total += weight;
            }
            if (total > 0) { x /= total; y /= total; z /= total; } else { x = px; y = py; z = pz; }
            out[k * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
            out[k * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
            out[k * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
        return out;
    }
}
