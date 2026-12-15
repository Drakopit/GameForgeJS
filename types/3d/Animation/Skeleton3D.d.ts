/**
 * One bone of a `Skeleton3D`: rest transform relative to its parent (rotation XYZW).
 * @typedef {{name: string, parent?: string|null, position?: number[], rotation?: number[], scale?: number[], length?: number}} Bone3D
 */
/**
 * A 3D skeleton authored in the engine (not imported): bones with a rest pose, a pose clips
 * write (`bones/<name>.translation|rotation|scale` tracks of any `AnimationClip`, in an
 * `AnimationMixer` or `AnimationPlayer` targeting it), IK constraints and sockets (`rig`, see
 * BoneRig). Meshes attached to bones (`AttachToBone`) follow them rigidly: a character built
 * from parts, a weapon in a hand. A glTF model's `SkeletalAnimator` has the same `pose` and `rig`.
 *
 * JSON (`ToJSON` / the constructor): `{ bones: [{ name, parent, position, rotation, scale, length }] }`,
 * parents listed before their children.
 *
 * @example
 * const skeleton = new Skeleton3D({ bones: [{ name: "upper", position: [0, 2, 0] }, { name: "lower", parent: "upper", position: [0, -1, 0] }, { name: "hand", parent: "lower", position: [0, -1, 0] }] });
 * skeleton.AttachToBone("upper", upperArmMesh);
 * skeleton.AddConstraint({ type: "twoBone", root: "upper", mid: "lower", end: "hand", target: [1, 0.5, 0] });
 * const mixer = new AnimationMixer(skeleton);
 * mixer.Play(new AnimationClip({ loop: true, tracks: [{ property: "bones/upper.rotation", keys: [[0, [0, 0, 0, 1]], [1, [0, 0, 0.38, 0.92]]] }] }));
 */
export class Skeleton3D {
    /** @param {{bones?: Bone3D[]}} [json] @param {{transform?: Transform3D|null}} [options] - `transform`: the skeleton's root (default: a new one). */
    constructor({ bones }?: {
        bones?: Bone3D[];
    }, { transform }?: {
        transform?: Transform3D | null;
    });
    /** @type {Bone3D[]} */
    bones: Bone3D[];
    /** Root transform: world placement of the skeleton (socket objects use it as parent). */
    transform: Transform3D;
    pose: SkeletonPose;
    rig: BoneRig;
    /** The skeleton JSON. */
    ToJSON(): {
        bones: Bone3D[];
    };
    /** Bone names and parents (bone masks). */
    BoneHierarchy(): {
        name: string;
        parent: string;
    }[];
    /** Recomputes world matrices, solves IK, moves sockets (animation calls it after writing the pose). */
    ApplyPose(): void;
    /** Back to the rest pose. */
    Reset(): void;
    /**
     * Attaches an object to a bone (see BoneRig.AttachToBone); its transform's parent becomes the
     * skeleton's root transform.
     * @param {string} bone @param {any} object @param {ArrayLike<number>|null} [offset]
     */
    AttachToBone(bone: string, object: any, offset?: ArrayLike<number> | null): this;
    /** @param {import('./BoneRig.js').BoneConstraint} constraint */
    AddConstraint(constraint: import("./BoneRig.js").BoneConstraint): this;
    /** Model-space position of a bone. @param {string} name @param {number[]} [out] */
    BonePosition(name: string, out?: number[]): number[];
}
/**
 * One bone of a `Skeleton3D`: rest transform relative to its parent (rotation XYZW).
 */
export type Bone3D = {
    name: string;
    parent?: string | null;
    position?: number[];
    rotation?: number[];
    scale?: number[];
    length?: number;
};
import { Transform3D } from '../Render3D/Core/Transform3D.js';
import { SkeletonPose } from './SkeletonPose.js';
import { BoneRig } from './BoneRig.js';
