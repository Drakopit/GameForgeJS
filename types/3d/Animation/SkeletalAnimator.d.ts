/**
 * glTF skeletal playback. Owns the pose per Model3D instance and skins its meshes either on the
 * GPU (`skinning: "gpu"`: only the joint palette is computed per pose and WebGL3DRenderer blends
 * vertices in its vertex shader; geometry stays shared) or on the CPU (`"cpu"`, the default:
 * deformed geometry per instance, renderer independent). Supports TRS tracks with LINEAR/STEP
 * interpolation.
 * Animation libraries must use matching node names, parent names and rest poses;
 * this is compatible-rig binding, not arbitrary animation retargeting.
 *
 * Morph targets (glTF blend shapes, `part.morphTargets` from ModelLoader) are applied on the CPU,
 * before skinning, in the instance's private geometry: both the color and the shadow pass draw
 * that stream. A mesh with morph targets always uses `CpuSkinDeformer`, even with
 * `skinning: "gpu"`, because the GPU skinning shader has no morph stage yet; meshes without
 * targets keep the requested path. Weights start at the glTF `mesh.weights` defaults, can be set
 * with `SetMorphWeight`, and are animated by `weights` channels (LINEAR, STEP, CUBICSPLINE). A
 * clip that animates a node's weights takes precedence over the weights set by `SetMorphWeight`
 * on that node while it plays; other nodes keep the set weights. Weights are recomputed from the
 * clip time on every `Seek`, so seeking is deterministic.
 *
 * Its `pose` is also what an `AnimationMixer` (ANI-01) writes: keyframe clips on
 * `bones/<node>.translation|rotation|scale` and `morph/<node>` paths, and glTF clips converted by
 * `AnimationClip.FromGltf`, blended with layers and bone masks. `rig` (BoneRig) adds IK
 * constraints and bone sockets, applied by `ApplyPose` after the pose and before skinning.
 */
export class SkeletalAnimator {
    /** Skinning used when the constructor is given none: "cpu" or "gpu". */
    static defaultSkinning: string;
    /**
     * @param {Model3D} model - Model built by ModelMeshFactory (with glTF node metadata).
     * @param {Object} [options]
     * @param {"cpu"|"gpu"} [options.skinning=SkeletalAnimator.defaultSkinning] - Where vertices are
     *   skinned (meshes with morph targets are always deformed on the CPU).
     */
    constructor(model: Model3D, { skinning }?: {
        skinning?: "cpu" | "gpu";
    });
    model: Model3D;
    skinning: "cpu" | "gpu";
    pose: SkeletonPose;
    /** IK constraints and sockets on this pose (see BoneRig). */
    rig: BoneRig;
    /** Morph weight state per mesh node index: { node, nodeName, names, defaults, base, weights, deformers }. */
    morphs: Map<any, any>;
    deformers: any;
    clips: Map<any, any>;
    current: any;
    time: number;
    loop: boolean;
    finished: boolean;
    /** Bind one clip from the model itself or a compatible loaded animation asset. */
    AddClip(name: any, source?: any, clipName?: any): this;
    /** Select a clip without restarting it on repeated calls for the same name. */
    Play(name: any, { loop, restart }?: {
        loop?: boolean;
        restart?: boolean;
    }): void;
    Update(dt: any): void;
    /** Sample a clip at an explicit time, useful for combat-timeline synchronization. */
    Seek(time: any): void;
    /**
     * Sets a morph target weight (glTF `mesh.weights` semantics: 0 = base shape, 1 = full target).
     * While the current clip animates a node's weights, the clip wins on that node; the value set
     * here is kept and used again once a clip without that track plays (or none).
     * @param {string|number} target - Target name (`mesh.extras.targetNames`) or index.
     * @param {number} weight - Finite weight (values outside 0..1 extrapolate the target).
     * @param {Object} [options]
     * @param {string|null} [options.node=null] - Mesh node name; by default every morphed node with
     *   that target.
     * @returns {SkeletalAnimator} This animator.
     */
    SetMorphWeight(target: string | number, weight: number, { node }?: {
        node?: string | null;
    }): SkeletalAnimator;
    /**
     * The current (displayed) weight of a morph target: the clip's value when it animates the node.
     * @param {string|number} target - Target name or index.
     * @param {Object} [options]
     * @param {string|null} [options.node=null] - Mesh node name; by default the first match.
     * @returns {number} The weight.
     */
    GetMorphWeight(target: string | number, { node }?: {
        node?: string | null;
    }): number;
    /** Restores every morph weight set by `SetMorphWeight` to the glTF `mesh.weights` defaults. */
    ResetMorphWeights(): this;
    /** Names of the morph targets per mesh node name. */
    GetMorphTargets(): {
        node: any;
        targets: any[];
    }[];
    /** Node names and parents (bone masks of an AnimationMixer). */
    BoneHierarchy(): {
        name: string;
        parent: string;
    }[];
    /**
     * Attaches an object to a node (socket: it follows the node, see BoneRig.AttachToBone). The
     * object's transform parent should be the model's root, like the model's meshes.
     * @param {string} bone @param {any} object @param {ArrayLike<number>|null} [offset]
     */
    AttachToBone(bone: string, object: any, offset?: ArrayLike<number> | null): this;
    /** Adds an IK constraint (see BoneRig). @param {import('./BoneRig.js').BoneConstraint} constraint */
    AddConstraint(constraint: import("./BoneRig.js").BoneConstraint): this;
    ApplyPose(): void;
    #private;
}
import { SkeletonPose } from './SkeletonPose.js';
import { BoneRig } from './BoneRig.js';
