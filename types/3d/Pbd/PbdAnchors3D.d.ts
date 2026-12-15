/**
 * Something PBD particles attach to (PHY-01): a frame in the world whose matrix is read every
 * fixed step. Particles are bound in the frame's local space when they are attached
 * (`Local`) and follow it from then on (`Point`).
 */
export class PbdAnchor {
    /** Scratch world matrix (column-major). */
    matrix: Float32Array<ArrayBuffer>;
    inverse: Float32Array<ArrayBuffer>;
    /**
     * The frame's current world matrix.
     * @param {Float32Array} out
     * @returns {Float32Array}
     */
    Matrix(out: Float32Array): Float32Array;
    /**
     * A point given in the frame, in world space, written to `out[offset..offset+2]`.
     * @param {ArrayLike<number>} local @param {Float64Array|Float32Array|number[]} out @param {number} [offset=0]
     */
    Point(local: ArrayLike<number>, out: Float64Array | Float32Array | number[], offset?: number): void;
    /**
     * Many points given in the frame (3 numbers each), in world space (the matrix is read once).
     * @param {ArrayLike<number>} local @param {number} count @param {Float64Array|Float32Array} out
     * @returns {Float64Array|Float32Array}
     */
    Points(local: ArrayLike<number>, count: number, out: Float64Array | Float32Array): Float64Array | Float32Array;
    /**
     * A world point in the frame's local space (binding).
     * @param {ArrayLike<number>} world
     * @returns {number[]}
     */
    Local(world: ArrayLike<number>): number[];
}
/** A fixed world frame (a point in space). */
export class FixedAnchor extends PbdAnchor {
    /** @param {number[]} [position=[0,0,0]] */
    constructor(position?: number[]);
    position: number[];
}
/**
 * A `Transform3D`'s frame (a scene node, a rigid body's transform: `PhysicsWorld3D` writes a
 * rotating body's orientation to it), parents included.
 */
export class TransformAnchor extends PbdAnchor {
    /** @param {{ GetMatrix?: (out?: Float32Array) => Float32Array, position?: number[] }} transform */
    constructor(transform: {
        GetMatrix?: (out?: Float32Array) => Float32Array;
        position?: number[];
    });
    transform: {
        GetMatrix?: (out?: Float32Array) => Float32Array;
        position?: number[];
    };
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
    constructor(animator: {
        pose: {
            world: Float32Array[];
            nodes: Array<{
                name?: string;
                index: number;
            }>;
        };
        model?: {
            transform?: any;
        };
    }, bone: string | number, model?: {
        transform?: any;
    } | null);
    animator: {
        pose: {
            world: Float32Array[];
            nodes: Array<{
                name?: string;
                index: number;
            }>;
        };
        model?: {
            transform?: any;
        };
    };
    index: number;
    model: {
        transform?: any;
    };
    /** @param {Float32Array} out */
    Matrix(out: Float32Array): any;
    #private;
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
    constructor(mesh: any, animator: any, vertices: ArrayLike<number>, bindPositions?: ArrayLike<number> | null);
    mesh: any;
    animator: any;
    part: any;
    vertices: Int32Array<ArrayBuffer>;
    /** Bind-pose positions (3 per vertex of the mesh). */
    bind: Float32Array<ArrayBuffer>;
    /** Per joint: jointWorld · inverseBind (column-major 4x4s). */
    palette: Float32Array<ArrayBuffer>;
    /** @type {Float32Array[]} Each joint's inverse bind matrix (views made once). */
    binds: Float32Array[];
    /**
     * Writes the world positions of the vertices (3 each, in `vertices` order).
     * @param {Float64Array|Float32Array} out
     * @returns {Float64Array|Float32Array}
     */
    Positions(out: Float64Array | Float32Array): Float64Array | Float32Array;
    #private;
}
