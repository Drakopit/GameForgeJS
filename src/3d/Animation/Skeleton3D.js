// @ts-check
import { Transform3D } from '../Render3D/Core/Transform3D.js';
import { SkeletonPose } from './SkeletonPose.js';
import { BoneRig } from './BoneRig.js';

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
    constructor({ bones = [] } = {}, { transform = null } = {}) {
        const names = new Map(bones.map((bone, index) => [bone.name, index]));
        if (names.size !== bones.length) throw new Error('Skeleton3D: bone names must be unique.');
        /** @type {Bone3D[]} */
        this.bones = bones.map(bone => ({ name: String(bone.name), parent: bone.parent ?? null, position: [...(bone.position ?? [0, 0, 0])], rotation: [...(bone.rotation ?? [0, 0, 0, 1])], scale: [...(bone.scale ?? [1, 1, 1])], ...(bone.length !== undefined ? { length: bone.length } : {}) }));
        const nodes = this.bones.map(bone => ({ name: bone.name, children: /** @type {number[]} */ ([]), translation: /** @type {number[]} */ (bone.position), rotation: /** @type {number[]} */ (bone.rotation), scale: /** @type {number[]} */ (bone.scale), matrix: null }));
        this.bones.forEach((bone, index) => {
            if (bone.parent === null || bone.parent === undefined) return;
            const parent = names.get(bone.parent);
            if (parent === undefined) throw new Error(`Skeleton3D: bone "${bone.name}" has an unknown parent "${bone.parent}".`);
            nodes[parent].children.push(index);
        });
        /** Root transform: world placement of the skeleton (socket objects use it as parent). */
        this.transform = transform ?? new Transform3D();
        this.pose = new SkeletonPose(nodes);
        this.rig = new BoneRig(this.pose);
        this.ApplyPose();
    }

    /** The skeleton JSON. */
    ToJSON() {
        return { bones: structuredClone(this.bones) };
    }

    /** Bone names and parents (bone masks). */
    BoneHierarchy() {
        return this.bones.map(bone => ({ name: bone.name, parent: bone.parent ?? null }));
    }

    /** Recomputes world matrices, solves IK, moves sockets (animation calls it after writing the pose). */
    ApplyPose() {
        this.pose.UpdateWorld();
        this.rig.Solve();
        this.rig.UpdateSockets();
    }

    /** Back to the rest pose. */
    Reset() {
        this.pose.Reset();
        this.ApplyPose();
    }

    /**
     * Attaches an object to a bone (see BoneRig.AttachToBone); its transform's parent becomes the
     * skeleton's root transform.
     * @param {string} bone @param {any} object @param {ArrayLike<number>|null} [offset]
     */
    AttachToBone(bone, object, offset = null) {
        const transform = object?.root ?? object?.transform ?? object;
        if (transform && 'parent' in transform && !transform.parent) transform.parent = this.transform;
        this.rig.AttachToBone(bone, object, offset);
        this.rig.UpdateSockets();
        return this;
    }

    /** @param {import('./BoneRig.js').BoneConstraint} constraint */
    AddConstraint(constraint) {
        this.rig.AddConstraint(constraint);
        this.ApplyPose();
        return this;
    }

    /** Model-space position of a bone. @param {string} name @param {number[]} [out] */
    BonePosition(name, out) {
        return this.rig.BonePosition(name, out);
    }
}
