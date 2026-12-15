/** The `BoneSocket` component: a child node of a model node that follows one of its bones. */
export const BONE_SOCKET_COMPONENT: "BoneSocket";
/** The `BoneIK` component: IK constraints on a model node's bones, with scene nodes as targets. */
export const BONE_IK_COMPONENT: "BoneIK";
/** The `Skeleton3D` component: bones authored on a scene node (no glTF), posed by clips, IK and sockets. */
export const SKELETON3D_COMPONENT: "Skeleton3D";
/**
 * Scene components of 3D skeletons: `Skeleton3D` (bones authored on the node, ANI-02: a
 * `Skeleton3D` whose root is the node's transform, kept as `skeleton3D` on the node's runtime
 * object; clips' `bones/<name>.*` tracks pose it) and, on glTF models or such skeletons,
 * `BoneSocket` on a child node of the model node
 * (a weapon in a hand: the node follows the bone, `position` / `rotation` offset in the bone's
 * space) and `BoneIK` on the model node (`constraints`: `[{ type: "twoBone", root, mid, end,
 * target, pole?, weight? }, { type: "lookAt", bone, target, axis?, weight? }]` where `target` and
 * `pole` are node ids, read in the model's space every frame). Both use the model's
 * `SkeletalAnimator` (created when missing) and its `rig` (BoneRig).
 */
export class SceneBones3D {
    static SOCKET_SCHEMA: Readonly<{
        label: "Bone Socket";
        fields: readonly any[];
    }>;
    static SKELETON_SCHEMA: Readonly<{
        label: "Skeleton 3D";
        fields: readonly any[];
    }>;
    static IK_SCHEMA: Readonly<{
        label: "Bone IK";
        fields: readonly any[];
    }>;
    /**
     * Builds the `Skeleton3D` of every node with that component (once: a node keeps its
     * `skeleton3D`). Its root transform is the node's (`root`, or the node's Transform3D), so
     * child nodes and sockets move with the node. Returns the skeletons by node id.
     * @param {import('../../core/Scene/SceneDocument.js').SceneDocument} document
     * @param {{target: (node: any) => any}} options
     * @returns {Map<string, Skeleton3D>}
     */
    static Skeletons(document: import("../../core/Scene/SceneDocument.js").SceneDocument, { target }: {
        target: (node: any) => any;
    }): Map<string, Skeleton3D>;
    /**
     * Bones as `Skeleton3D` reads them from component JSON: a 3-number `rotation` is Euler XYZ
     * radians (turned into a quaternion), unnamed or repeated bones are dropped, and a bone whose
     * parent is missing hangs from the root.
     * @param {any} bones @returns {import('./Skeleton3D.js').Bone3D[]}
     */
    static Bones(bones: any): import("./Skeleton3D.js").Bone3D[];
    /**
     * Wires a scene's `BoneSocket` and `BoneIK` components. Returns the animators touched (each is
     * re-posed once per frame by `Update`, after the level's animation players).
     * @param {import('../../core/Scene/SceneDocument.js').SceneDocument} document
     * @param {{target: (node: any) => any}} options - A node's runtime object (`{ root, meshes, model }`).
     */
    static Attach(document: import("../../core/Scene/SceneDocument.js").SceneDocument, { target }: {
        target: (node: any) => any;
    }): {
        animators: (Skeleton3D | SkeletalAnimator)[];
        /** Re-poses the touched animators (IK targets moved, sockets follow). */
        OnUpdate(): void;
    };
}
import { Skeleton3D } from './Skeleton3D.js';
import { SkeletalAnimator } from './SkeletalAnimator.js';
