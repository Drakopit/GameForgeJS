/**
 * glTF skeletal playback. Owns the pose per Model3D instance and skins its meshes either on the
 * GPU (`skinning: "gpu"`: only the joint palette is computed per pose and WebGL3DRenderer blends
 * vertices in its vertex shader; geometry stays shared) or on the CPU (`"cpu"`, the default:
 * deformed geometry per instance, renderer independent). Supports TRS tracks with LINEAR/STEP
 * interpolation.
 * Animation libraries must use matching node names, parent names and rest poses;
 * this is compatible-rig binding, not arbitrary animation retargeting.
 */
export class SkeletalAnimator {
    /** Skinning used when the constructor is given none: "cpu" or "gpu". */
    static defaultSkinning: string;
    /**
     * @param {Model3D} model - Model built by ModelMeshFactory (with glTF node metadata).
     * @param {Object} [options]
     * @param {"cpu"|"gpu"} [options.skinning=SkeletalAnimator.defaultSkinning] - Where vertices are skinned.
     */
    constructor(model: Model3D, { skinning }?: {
        skinning?: "cpu" | "gpu";
    });
    model: Model3D;
    skinning: "cpu" | "gpu";
    pose: SkeletonPose;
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
    ApplyPose(): void;
}
import { SkeletonPose } from './SkeletonPose.js';
