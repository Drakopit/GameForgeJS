// @ts-check
import { PropertyBinding } from "../Scene/PropertyBinding.js";
import { QuatFromEulerXYZ, QuatToEulerXYZ } from "./AnimationMath.js";

/**
 * Where a track writes: a property path resolved once against a target, then read and written
 * without allocating (custom `Get` / `Set` targets excepted).
 * @typedef {Object} AnimationBinding
 * @property {string} property - The path.
 * @property {number} size - Numbers per value (0: discrete).
 * @property {string} type - Value type ("quat" values blend on the sphere).
 * @property {(out: {[i:number]:number}, offset: number) => boolean} Read - Current value (false: unknown).
 * @property {(values: ArrayLike<number>, offset: number) => void} Write
 * @property {((value: any) => void)|null} WriteDiscrete - Discrete values (null: numeric binding).
 * @property {((value: any) => void)|null} Trigger - Trigger tracks (a crossed key).
 * @property {(() => void)|null} Commit - Runs once per evaluation after every write of the
 *   owner (a skeleton's pose → matrices); bindings of one owner share the same function.
 */

/**
 * Resolves the property paths of animation tracks against a runtime object (`target`, what
 * `Targets.js` accepts: a 3D scene node `{ root, meshes, model }`, a Mesh, a Transform3D, a 2D
 * object, any object).
 *
 * Paths:
 * - `position`, `rotation`, `scale` (also `transform.position`, ...): the node's transform. 3D
 *   rotations are Euler radians (vec3) or a quaternion (`quat`, converted to the transform's
 *   Euler angles); 2D objects take `x` / `y` (`position`), a number (`rotation`) and a number or
 *   vec2 (`scale`, or `scaleX` / `scaleY`).
 * - `color`, `opacity`: the meshes' `albedoColor` (in place; a translucent value makes the
 *   material transparent) or the object's `color` / `alpha`.
 * - `material.<field>`: that field on every mesh material of the node (`material.roughness`,
 *   `material.emissiveColor`, ...).
 * - `<Component>.<field>` (capitalized first segment): a field of the node's component runtime
 *   object (`Light.intensity`, `UIElement.value`, `AudioSource.volume`, `ParticleEmitter.rate`),
 *   found by the host's `resolve(component)`; components `PropertyBinding` knows are written
 *   through its writers (a UI element relayouts, a playing sound follows).
 * - `bones/<node>.translation|rotation|scale`, `morph/<node>`: a glTF model's pose
 *   (`SkeletalAnimator`; the pose is applied once per evaluation).
 * - anything else: a dotted path on the target object (`a.b.c`): arrays and typed arrays are
 *   written in place, `{x, y, z, w}` objects by field, numbers and discrete values assigned.
 * - a target with `BindAnimationProperty(path)` resolves its own paths first (2D skeletons); so
 *   does the node's `Skeleton2D` component (`resolve("Skeleton2D")`, or `target.skeleton2D`).
 * - a target with `Get` / `Set` (and none of the above) receives `Set(property, value)` with a
 *   new value per write (not allocation-free).
 */
export class AnimationBindings {
    /**
     * @param {any} target
     * @param {{resolve?: ((component: string) => any)|null}} [options] - `resolve`: a component
     *   runtime object of the node, for `<Component>.<field>` paths.
     */
    constructor(target, { resolve = null } = {}) {
        this.target = target;
        this.resolve = resolve;
        /** @type {Map<string, AnimationBinding|null>} */
        this.cache = new Map();
    }

    /**
     * The binding of a path for values of `size` numbers (0: discrete) and `type`, or null when
     * the target has nothing there. Cached per path.
     * @param {string} property @param {number} size @param {string} type
     * @returns {AnimationBinding|null}
     */
    Bind(property, size, type) {
        const key = `${property}|${size}|${type}`;
        if (this.cache.has(key)) return this.cache.get(key) ?? null;
        const binding = this.#create(property, size, type);
        this.cache.set(key, binding);
        return binding;
    }

    /** @param {string} property @param {number} size @param {string} type @returns {AnimationBinding|null} */
    #create(property, size, type) {
        const target = this.target;
        if (!target) return null;
        const own = typeof target.BindAnimationProperty === "function" ? target.BindAnimationProperty(property, size, type) : null;
        if (own) return own;
        // A node with a 2D skeleton: its paths (bones/, slots/, ik/, drawOrder, skin) go to it.
        const skeleton = this.resolve?.("Skeleton2D") ?? target.skeleton2D ?? null;
        const skeletal2D = skeleton && typeof skeleton.BindAnimationProperty === "function" ? skeleton.BindAnimationProperty(property, size, type) : null;
        if (skeletal2D) return skeletal2D;
        if (property === "clip") return Make(property, 0, "trigger", { trigger: name => (target.model?.animator ?? target.animator ?? target.skeletal ?? target.skeleton ?? null)?.Play?.(name) ?? target.PlayClip?.(name) });
        const skeletal = SkeletalBinding(target, property, size, type);
        if (skeletal !== undefined) return skeletal;
        const path = property.startsWith("transform.") ? property.slice("transform.".length) : property;
        const node = NodeBinding(target, path, size, type);
        if (node) return node;
        const dot = path.indexOf(".");
        if (dot > 0 && /^[A-Z]/.test(path)) {
            const component = path.slice(0, dot);
            const object = this.resolve?.(component) ?? target.components?.[component] ?? null;
            if (!object) return null;
            const field = path.slice(dot + 1);
            const writer = !field.includes(".") ? PropertyBinding.Writer(component) : null;
            if (writer) {
                return Make(property, size, type, {
                    read: (out, o) => ReadValue(object.settings && field in object.settings ? object.settings[field] : object[field], out, o, size),
                    write: (values, o) => writer(object, field, size === 1 ? values[o] : Array.from({ length: size }, (_, c) => values[o + c])),
                    discrete: value => writer(object, field, value),
                });
            }
            return FieldBinding(property, object, field, size, type);
        }
        if (path.startsWith("material.")) {
            const field = path.slice("material.".length);
            const materials = (target.meshes ?? (target.material ? [target] : [])).map((/** @type {any} */ mesh) => mesh.material).filter(Boolean);
            if (!materials.length) return null;
            const fields = materials.map((/** @type {any} */ material) => FieldBinding(property, material, field, size, type)).filter(Boolean);
            if (!fields.length) return null;
            return Make(property, size, type, {
                read: (out, o) => /** @type {AnimationBinding} */ (fields[0]).Read(out, o),
                write: (values, o) => { for (let i = 0; i < fields.length; i++) /** @type {AnimationBinding} */ (fields[i]).Write(values, o); },
                discrete: value => { for (const item of fields) item?.WriteDiscrete?.(value); },
            });
        }
        if (typeof target.Get === "function" && typeof target.Set === "function") {
            return Make(property, size, type, {
                read: (out, o) => ReadValue(target.Get(property), out, o, size),
                write: (values, o) => target.Set(property, size === 1 ? values[o] : Array.from({ length: size }, (_, c) => values[o + c])),
                discrete: value => target.Set(property, value),
                trigger: value => target.Set(property, value),
            });
        }
        return FieldBinding(property, target, path, size, type);
    }
}

/**
 * @param {string} property @param {number} size @param {string} type
 * @param {{read?: AnimationBinding["Read"], write?: AnimationBinding["Write"], discrete?: (value: any) => void, trigger?: (value: any) => void, commit?: (() => void)|null}} parts
 * @returns {AnimationBinding}
 */
function Make(property, size, type, { read = () => false, write = () => {}, discrete, trigger, commit = null }) {
    return { property, size, type, Read: read, Write: write, WriteDiscrete: discrete ?? null, Trigger: trigger ?? null, Commit: commit };
}

/** Copies a JS value (number, array, {x,y,z,w}) into out (false when it has no numbers). @param {any} value @param {{[i:number]:number}} out @param {number} o @param {number} size */
function ReadValue(value, out, o, size) {
    if (typeof value === "number") { if (size !== 1) return false; out[o] = value; return true; }
    if (value && typeof value === "object") {
        if (typeof value.length === "number") {
            if (value.length < size) return false;
            for (let c = 0; c < size; c++) out[o + c] = Number(value[c]);
            return true;
        }
        if (typeof value.x === "number") {
            const fields = ["x", "y", "z", "w"];
            for (let c = 0; c < size; c++) out[o + c] = Number(value[fields[c]] ?? 0);
            return true;
        }
    }
    return false;
}

/**
 * A dotted field path on an object: the last field written in place (array, typed array,
 * {x,y,z,w}) or assigned. Null when the parent object does not exist.
 * @param {string} property @param {any} root @param {string} path @param {number} size @param {string} type
 * @returns {AnimationBinding|null}
 */
function FieldBinding(property, root, path, size, type) {
    const parts = path.split(".");
    let parent = root;
    for (let i = 0; i < parts.length - 1; i++) {
        parent = parent?.[parts[i]];
        if (parent === null || typeof parent !== "object") return null;
    }
    if (!parent || typeof parent !== "object") return null;
    const field = /** @type {string} */ (parts[parts.length - 1]);
    if (size === 0) return Make(property, 0, type, { discrete: value => { parent[field] = value; }, trigger: value => { parent[field] = value; } });
    let current = parent[field];
    if (size > 1 && (current === undefined || current === null)) parent[field] = current = new Array(size).fill(0);
    if (size > 1 && current && typeof current === "object" && typeof current.length === "number") {
        return Make(property, size, type, {
            read: (out, o) => ReadValue(parent[field], out, o, size),
            write: (values, o) => { const array = parent[field]; for (let c = 0; c < size; c++) array[c] = values[o + c]; },
        });
    }
    if (size > 1 && current && typeof current === "object" && typeof current.x === "number") {
        return Make(property, size, type, {
            read: (out, o) => ReadValue(parent[field], out, o, size),
            write: (values, o) => {
                const object = parent[field];
                object.x = values[o]; if (size > 1) object.y = values[o + 1]; if (size > 2) object.z = values[o + 2]; if (size > 3) object.w = values[o + 3];
            },
        });
    }
    if (size === 1) {
        return Make(property, 1, type, {
            read: (out, o) => ReadValue(parent[field], out, o, 1),
            write: (values, o) => { parent[field] = values[o]; },
        });
    }
    return null;
}

/** @param {any} target */
function TransformOf(target) {
    if (!target || typeof target !== "object") return null;
    if (typeof target.GetMatrix === "function" && target.rotation && typeof target.SetPosition === "function") return target;
    return TransformOf(target.root ?? target.transform ?? target.meshes?.[0] ?? null);
}

/**
 * The node-level paths: position, rotation, scale, color, opacity.
 * @param {any} target @param {string} path @param {number} size @param {string} type
 * @returns {AnimationBinding|null}
 */
function NodeBinding(target, path, size, type) {
    if (!["position", "rotation", "scale", "color", "opacity"].includes(path)) return null;
    const transform = TransformOf(target);
    if (transform && size === 3 && (path === "position" || path === "scale")) {
        return Make(path, 3, type, {
            read: (out, o) => ReadValue(transform[path], out, o, 3),
            // In place (what SetPosition / SetScale do), without passing doubles through a call.
            write: (values, o) => { const array = transform[path]; array[0] = values[o]; array[1] = values[o + 1]; array[2] = values[o + 2]; },
        });
    }
    if (transform && path === "rotation" && size === 3) {
        return Make(path, 3, type, {
            read: (out, o) => { out[o] = transform.rotation.x; out[o + 1] = transform.rotation.y; out[o + 2] = transform.rotation.z; return true; },
            write: (values, o) => { const rotation = transform.rotation; rotation.x = values[o]; rotation.y = values[o + 1]; rotation.z = values[o + 2]; },
        });
    }
    if (transform && path === "rotation" && size === 4) {
        return Make(path, 4, "quat", {
            read: (out, o) => { QuatFromEulerXYZ(out, o, transform.rotation.x, transform.rotation.y, transform.rotation.z); return true; },
            write: (values, o) => { QuatToEulerXYZ(EULER, 0, values, o); const rotation = transform.rotation; rotation.x = EULER[0]; rotation.y = EULER[1]; rotation.z = EULER[2]; },
        });
    }
    if (path === "color" || path === "opacity") {
        const materials = (target.meshes ?? (target.material ? [target] : [])).map((/** @type {any} */ mesh) => mesh?.material).filter((/** @type {any} */ material) => material?.albedoColor);
        if (materials.length) {
            return Make(path, size, type, {
                read: (out, o) => path === "color" ? ReadValue(materials[0].albedoColor, out, o, size) : ReadValue(materials[0].albedoColor[3], out, o, 1),
                write: (values, o) => {
                    for (let i = 0; i < materials.length; i++) {
                        const color = materials[i].albedoColor;
                        if (path === "color") for (let c = 0; c < size && c < 4; c++) color[c] = values[o + c];
                        else color[3] = values[o];
                        if (color[3] < 1) materials[i].transparent = true;
                    }
                },
            });
        }
        if (path === "opacity" && size === 1 && !transform) {
            return Make(path, 1, type, {
                read: (out, o) => ReadValue(target.alpha ?? target.opacity, out, o, 1),
                write: (values, o) => { target.alpha = values[o]; target.opacity = values[o]; },
            });
        }
        return null;
    }
    if (transform) return null;
    // 2D objects.
    if (path === "position") {
        const holder = target.position && typeof target.position.x === "number" ? target.position : typeof target.x === "number" || "x" in target ? target : null;
        if (!holder) return null;
        return Make(path, size, type, {
            read: (out, o) => { out[o] = holder.x; if (size > 1) out[o + 1] = holder.y; if (size > 2) out[o + 2] = holder.z ?? 0; return typeof holder.x === "number"; },
            write: (values, o) => { holder.x = values[o]; if (size > 1) holder.y = values[o + 1]; },
        });
    }
    if (path === "rotation") {
        // A 2D object turns about z: a vec3's last component, or a number.
        const index = size === 3 ? 2 : 0;
        return Make(path, size, type, {
            read: (out, o) => { if (typeof target.rotation !== "number") return false; for (let c = 0; c < size; c++) out[o + c] = c === index ? target.rotation : 0; return true; },
            write: (values, o) => { target.rotation = values[o + index]; },
        });
    }
    if (path === "scale") {
        return Make(path, size, type, {
            read: (out, o) => {
                if (typeof target.scale === "number") { for (let c = 0; c < size; c++) out[o + c] = target.scale; return true; }
                return ReadValue(target.scale, out, o, size);
            },
            write: size === 1 ? (values, o) => { target.scale = values[o]; } : (values, o) => {
                if (target.scale && typeof target.scale === "object") { if ("x" in target.scale) { target.scale.x = values[o]; target.scale.y = values[o + 1]; } else { target.scale[0] = values[o]; target.scale[1] = values[o + 1]; } }
                else { target.scaleX = values[o]; target.scaleY = values[o + 1]; }
            },
        });
    }
    return null;
}

/** Scratch Euler angles (quaternion → Transform3D rotation). */
const EULER = new Float64Array(3);
/** @type {WeakMap<object, () => void>} One commit (ApplyPose) per animator. */
const COMMITS = new WeakMap();

const CHANNELS = { translation: "translation", position: "translation", rotation: "rotation", scale: "scale" };

/**
 * `bones/<node>.<channel>` and `morph/<node>` on a glTF model's `SkeletalAnimator` (undefined:
 * not a skeletal path).
 * @param {any} target @param {string} property @param {number} size @param {string} type
 * @returns {AnimationBinding|null|undefined}
 */
function SkeletalBinding(target, property, size, type) {
    const bone = /^bones\/(.+)\.(translation|position|rotation|scale)$/.exec(property);
    const morph = bone ? null : /^morph\/(.+)$/.exec(property);
    if (!bone && !morph) return undefined;
    const animator = target?.pose && target?.ApplyPose ? target : target?.skeleton3D ?? target?.model?.animator ?? target?.animator ?? target?.skeletal ?? null;
    if (!animator?.pose) return null;
    let commit = COMMITS.get(animator);
    if (!commit) COMMITS.set(animator, commit = () => animator.ApplyPose());
    if (morph) {
        const state = [...(animator.morphs?.values() ?? [])].find(item => item.nodeName === morph[1]);
        if (!state || state.weights.length !== size) return null;
        return Make(property, size, type, {
            read: (out, o) => ReadValue(state.base, out, o, size),
            write: (values, o) => { for (let c = 0; c < size; c++) state.weights[c] = values[o + c]; },
            commit,
        });
    }
    const index = animator.pose.nodes.findIndex((/** @type {any} */ node) => node.name === bone?.[1]);
    if (index < 0) return null;
    const channel = CHANNELS[/** @type {keyof typeof CHANNELS} */ (bone?.[2])];
    const rest = animator.pose.nodes[index][channel];
    const expected = channel === "rotation" ? 4 : 3;
    if (size !== expected) return null;
    return Make(property, size, type, {
        read: (out, o) => ReadValue(rest, out, o, size),
        write: (values, o) => { const array = animator.pose.local[index][channel]; for (let c = 0; c < size; c++) array[c] = values[o + c]; },
        commit,
    });
}
