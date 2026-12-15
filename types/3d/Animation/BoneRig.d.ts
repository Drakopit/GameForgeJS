/**
 * A point in the pose's model space: `[x, y, z]`, a function returning one, or an object whose
 * position `ModelPosition` reads.
 * @typedef {ArrayLike<number>|(() => ArrayLike<number>|null)} IKTarget
 */
/**
 * Two-bone IK: rotates `root` and `mid` so the tip of `end` reaches `target` (law of cosines; the
 * chain bends in its current plane, turned towards `pole` when given). `weight` 0..1.
 * @typedef {{type: "twoBone", root: string, mid: string, end: string, target: IKTarget, pole?: IKTarget|null, weight?: number}} TwoBoneIK
 */
/**
 * Look-at: rotates `bone` so its local `axis` (default +Z) points at `target`. `weight` 0..1.
 * @typedef {{type: "lookAt", bone: string, target: IKTarget, axis?: number[], weight?: number}} LookAtIK
 */
/** @typedef {TwoBoneIK|LookAtIK} BoneConstraint */
/**
 * IK constraints and bone sockets over a `SkeletonPose` (a glTF model's `SkeletalAnimator`, or a
 * `Skeleton3D`). After animation writes the local pose: `Solve()` applies the constraints in
 * order (each starts from the animated pose of its bones, never from last frame's IK) and updates
 * the world matrices; `UpdateSockets()` moves the attached objects (`transform.matrix` = bone
 * world matrix × offset; the object's transform parent should be the model's root).
 */
export class BoneRig {
    /** @param {import('./SkeletonPose.js').SkeletonPose} pose */
    constructor(pose: import("./SkeletonPose.js").SkeletonPose);
    pose: import("./SkeletonPose.js").SkeletonPose;
    /** @type {(BoneConstraint & {indices: number[]})[]} */
    constraints: (BoneConstraint & {
        indices: number[];
    })[];
    /** @type {{bone: number, object: any, offset: Float32Array|null}[]} */
    sockets: {
        bone: number;
        object: any;
        offset: Float32Array | null;
    }[];
    /** Per bone: the rotation IK wrote last (to tell it from a new animated value) and the animated one. */
    solved: Map<any, any>;
    v: Float64Array<ArrayBuffer>;
    q: Float64Array<ArrayBuffer>;
    /** Index of a bone by name (-1: none). @param {string} name */
    Bone(name: string): number;
    /** Adds an IK constraint (solved in the order added). @param {BoneConstraint} constraint */
    AddConstraint(constraint: BoneConstraint): {
        indices: number[];
        type: "twoBone";
        root: string;
        mid: string;
        end: string;
        target: IKTarget;
        pole?: IKTarget | null;
        weight?: number;
    } | {
        indices: number[];
        type: "lookAt";
        bone: string;
        target: IKTarget;
        axis?: number[];
        weight?: number;
    };
    /** Removes every constraint. */
    ClearConstraints(): void;
    /**
     * Attaches an object (a Transform3D, a Mesh, a scene node `{ root }`) to a bone: it follows the
     * bone's model-space matrix times `offset` (a 4×4 matrix, or null).
     * @param {string} bone @param {any} object @param {ArrayLike<number>|null} [offset]
     */
    AttachToBone(bone: string, object: any, offset?: ArrayLike<number> | null): this;
    /** Detaches an object. @param {any} object */
    Detach(object: any): void;
    /** Solves the constraints on the current local pose and updates the world matrices. */
    Solve(): void;
    /** Moves the attached objects to their bones. */
    UpdateSockets(): void;
    /** Model-space position of a bone (its origin). @param {string|number} bone @param {number[]} [out] */
    BonePosition(bone: string | number, out?: number[]): number[];
    #private;
}
/**
 * A point in the pose's model space: `[x, y, z]`, a function returning one, or an object whose
 * position `ModelPosition` reads.
 */
export type IKTarget = ArrayLike<number> | (() => ArrayLike<number> | null);
/**
 * Two-bone IK: rotates `root` and `mid` so the tip of `end` reaches `target` (law of cosines; the
 * chain bends in its current plane, turned towards `pole` when given). `weight` 0..1.
 */
export type TwoBoneIK = {
    type: "twoBone";
    root: string;
    mid: string;
    end: string;
    target: IKTarget;
    pole?: IKTarget | null;
    weight?: number;
};
/**
 * Look-at: rotates `bone` so its local `axis` (default +Z) points at `target`. `weight` 0..1.
 */
export type LookAtIK = {
    type: "lookAt";
    bone: string;
    target: IKTarget;
    axis?: number[];
    weight?: number;
};
export type BoneConstraint = TwoBoneIK | LookAtIK;
