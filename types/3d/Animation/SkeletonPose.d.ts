/**
 * T · R · S into `out` (XYZW quaternion; no allocation).
 * @param {Float32Array} out @param {{translation: ArrayLike<number>, rotation: ArrayLike<number>, scale: ArrayLike<number>}} pose
 */
export function ComposeTRS(out: Float32Array, pose: {
    translation: ArrayLike<number>;
    rotation: ArrayLike<number>;
    scale: ArrayLike<number>;
}): Float32Array<ArrayBufferLike>;
/**
 * Instance-local node transforms (glTF nodes, or a `Skeleton3D`'s bones), independent of the
 * shared loaded asset: `local[i]` translation / rotation (XYZW) / scale arrays, written in place
 * by animation, and `world[i]` matrices (model space). `Reset` and `UpdateWorld` allocate nothing.
 */
export class SkeletonPose {
    /** @param {{name?: string, children: number[], translation: number[], rotation: number[], scale: number[], matrix?: number[]|null}[]} nodes */
    constructor(nodes: {
        name?: string;
        children: number[];
        translation: number[];
        rotation: number[];
        scale: number[];
        matrix?: number[] | null;
    }[]);
    nodes: {
        name?: string;
        children: number[];
        translation: number[];
        rotation: number[];
        scale: number[];
        matrix?: number[] | null;
    }[];
    world: Float32Array<ArrayBuffer>[];
    parents: number[];
    /** Node indices, parents before children. */
    order: any[];
    localMatrix: Float32Array<ArrayBuffer>;
    local: {
        translation: number[];
        rotation: number[];
        scale: number[];
    }[];
    /** Back to the rest pose (in place). */
    Reset(): void;
    /** World (model-space) matrices from the local transforms, parents first. */
    UpdateWorld(): void;
}
