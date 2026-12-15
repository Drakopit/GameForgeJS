// @ts-check
import { Mat4 } from '../../core/Math/Mat4.js';
import { SceneComponents } from '../../core/Scene/SceneComponents.js';
import { SkeletalAnimator } from './SkeletalAnimator.js';
import { QuatFromEulerXYZ } from '../../core/Animation/AnimationMath.js';
import { Skeleton3D } from './Skeleton3D.js';

/** The `BoneSocket` component: a child node of a model node that follows one of its bones. */
export const BONE_SOCKET_COMPONENT = "BoneSocket";
/** The `BoneIK` component: IK constraints on a model node's bones, with scene nodes as targets. */
export const BONE_IK_COMPONENT = "BoneIK";
/** The `Skeleton3D` component: bones authored on a scene node (no glTF), posed by clips, IK and sockets. */
export const SKELETON3D_COMPONENT = "Skeleton3D";

const field = spec => Object.freeze(spec);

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
    static SOCKET_SCHEMA = Object.freeze({
        label: "Bone Socket",
        fields: Object.freeze([
            field({ key: "bone", type: "string", default: "", description: "Bone (glTF node) name of the parent model node." }),
            field({ key: "position", type: "vec3", step: 0.01, default: [0, 0, 0], description: "Offset in the bone's space." }),
            field({ key: "rotation", type: "vec3", step: 0.01, default: [0, 0, 0], description: "Rotation offset (radians, X·Y·Z)." }),
        ]),
    });

    static SKELETON_SCHEMA = Object.freeze({
        label: "Skeleton 3D",
        fields: Object.freeze([
            field({ key: "bones", type: "json", default: Object.freeze([]), description: "[{ name, parent?, position: [x, y, z], rotation: [x, y, z, w], scale?, length? }]: rest pose relative to the parent bone (parents first)." }),
        ]),
    });

    static IK_SCHEMA = Object.freeze({
        label: "Bone IK",
        fields: Object.freeze([
            field({ key: "constraints", type: "json", default: Object.freeze([]), description: "[{ type: \"twoBone\", root, mid, end, target, pole?, weight? } | { type: \"lookAt\", bone, target, axis?, weight? }] (target, pole: node ids)." }),
            field({ key: "enabled", type: "boolean", default: true, description: "Off: no constraint is solved." }),
        ]),
    });

    /**
     * Builds the `Skeleton3D` of every node with that component (once: a node keeps its
     * `skeleton3D`). Its root transform is the node's (`root`, or the node's Transform3D), so
     * child nodes and sockets move with the node. Returns the skeletons by node id.
     * @param {import('../../core/Scene/SceneDocument.js').SceneDocument} document
     * @param {{target: (node: any) => any}} options
     * @returns {Map<string, Skeleton3D>}
     */
    static Skeletons(document, { target }) {
        /** @type {Map<string, Skeleton3D>} */
        const skeletons = new Map();
        for (const node of document.Nodes()) {
            const component = document.Components(node)[SKELETON3D_COMPONENT];
            if (!component) continue;
            const object = target(node);
            if (!object) continue;
            if (!object.skeleton3D) {
                const values = SceneComponents.ResolveFields(SceneBones3D.SKELETON_SCHEMA.fields, component);
                const transform = object.root ?? object.transform ?? object;
                object.skeleton3D = new Skeleton3D({ bones: SceneBones3D.Bones(values.bones) }, { transform });
            }
            skeletons.set(node.id, object.skeleton3D);
        }
        return skeletons;
    }

    /**
     * Bones as `Skeleton3D` reads them from component JSON: a 3-number `rotation` is Euler XYZ
     * radians (turned into a quaternion), unnamed or repeated bones are dropped, and a bone whose
     * parent is missing hangs from the root.
     * @param {any} bones @returns {import('./Skeleton3D.js').Bone3D[]}
     */
    static Bones(bones) {
        const out = [];
        const seen = new Set();
        for (const bone of Array.isArray(bones) ? bones : []) {
            const name = typeof bone?.name === 'string' ? bone.name : '';
            if (!name || seen.has(name)) continue;
            let rotation = Array.isArray(bone.rotation) ? bone.rotation.map(Number) : [0, 0, 0, 1];
            if (rotation.length === 3) { const q = [0, 0, 0, 1]; QuatFromEulerXYZ(q, 0, rotation[0], rotation[1], rotation[2]); rotation = q; }
            const parent = typeof bone.parent === 'string' && seen.has(bone.parent) ? bone.parent : null;
            out.push({ name, parent, position: Array.isArray(bone.position) ? bone.position.map(Number) : [0, 0, 0], rotation, scale: Array.isArray(bone.scale) ? bone.scale.map(Number) : [1, 1, 1], ...(Number.isFinite(bone.length) ? { length: bone.length } : {}) });
            seen.add(name);
        }
        return out;
    }

    /**
     * Wires a scene's `BoneSocket` and `BoneIK` components. Returns the animators touched (each is
     * re-posed once per frame by `Update`, after the level's animation players).
     * @param {import('../../core/Scene/SceneDocument.js').SceneDocument} document
     * @param {{target: (node: any) => any}} options - A node's runtime object (`{ root, meshes, model }`).
     */
    static Attach(document, { target }) {
        /** @type {Set<SkeletalAnimator|Skeleton3D>} */
        const animators = new Set();
        SceneBones3D.Skeletons(document, { target });
        const animatorOf = (/** @type {any} */ node) => {
            const object = node ? target(node) : null;
            if (object?.skeleton3D) { animators.add(object.skeleton3D); return { object, animator: object.skeleton3D }; }
            const model = object?.model;
            if (!model?.sourceAsset?.nodes?.length) return { object, animator: null };
            model.animator ??= new SkeletalAnimator(model);
            animators.add(model.animator);
            return { object, animator: model.animator };
        };
        for (const node of document.Nodes()) {
            const components = document.Components(node);
            if (components[BONE_SOCKET_COMPONENT]) {
                const values = SceneComponents.ResolveFields(SceneBones3D.SOCKET_SCHEMA.fields, components[BONE_SOCKET_COMPONENT]);
                const parent = node.parent ? document.Node(node.parent) : null;
                const { animator } = animatorOf(parent);
                const object = target(node);
                if (animator && object && values.bone) {
                    const q = [0, 0, 0, 1];
                    QuatFromEulerXYZ(q, 0, values.rotation[0], values.rotation[1], values.rotation[2]);
                    const offset = Mat4.fromRotationTranslationScale(Mat4.create(), q, values.position, [1, 1, 1]);
                    animator.AttachToBone(String(values.bone), object, offset);
                }
            }
            if (components[BONE_IK_COMPONENT]) {
                const values = SceneComponents.ResolveFields(SceneBones3D.IK_SCHEMA.fields, components[BONE_IK_COMPONENT]);
                const { object, animator } = animatorOf(node);
                if (!animator || !values.enabled || !Array.isArray(values.constraints)) continue;
                const root = object?.root ?? null;
                const inverse = Mat4.create(), world = Mat4.create();
                const modelSpace = (/** @type {string} */ id) => {
                    const other = id ? document.Node(id) : null;
                    const holder = other ? target(other) : null;
                    const transform = holder?.root ?? holder?.transform ?? holder;
                    if (typeof transform?.GetMatrix !== 'function') return null;
                    return () => {
                        const m = transform.GetMatrix(world);
                        const p = [m[12], m[13], m[14]];
                        if (!root) return p;
                        Mat4.invert(inverse, root.GetMatrix(Mat4.create()));
                        return [inverse[0] * p[0] + inverse[4] * p[1] + inverse[8] * p[2] + inverse[12], inverse[1] * p[0] + inverse[5] * p[1] + inverse[9] * p[2] + inverse[13], inverse[2] * p[0] + inverse[6] * p[1] + inverse[10] * p[2] + inverse[14]];
                    };
                };
                for (const constraint of values.constraints) {
                    const resolved = modelSpace(String(constraint.target ?? ''));
                    if (!resolved) continue;
                    const pole = constraint.pole ? modelSpace(String(constraint.pole)) : null;
                    animator.AddConstraint({ ...constraint, target: resolved, ...(pole ? { pole } : {}) });
                }
            }
        }
        return {
            animators: [...animators],
            /** Re-poses the touched animators (IK targets moved, sockets follow). */
            OnUpdate() { for (const animator of animators) animator.ApplyPose(); },
        };
    }
}
