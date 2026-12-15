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
    constructor(target: any, { resolve }?: {
        resolve?: ((component: string) => any) | null;
    });
    target: any;
    resolve: (component: string) => any;
    /** @type {Map<string, AnimationBinding|null>} */
    cache: Map<string, AnimationBinding | null>;
    /**
     * The binding of a path for values of `size` numbers (0: discrete) and `type`, or null when
     * the target has nothing there. Cached per path.
     * @param {string} property @param {number} size @param {string} type
     * @returns {AnimationBinding|null}
     */
    Bind(property: string, size: number, type: string): AnimationBinding | null;
    #private;
}
/**
 * Where a track writes: a property path resolved once against a target, then read and written
 * without allocating (custom `Get` / `Set` targets excepted).
 */
export type AnimationBinding = {
    /**
     * - The path.
     */
    property: string;
    /**
     * - Numbers per value (0: discrete).
     */
    size: number;
    /**
     * - Value type ("quat" values blend on the sphere).
     */
    type: string;
    /**
     * - Current value (false: unknown).
     */
    Read: (out: {
        [i: number]: number;
    }, offset: number) => boolean;
    Write: (values: ArrayLike<number>, offset: number) => void;
    /**
     * - Discrete values (null: numeric binding).
     */
    WriteDiscrete: ((value: any) => void) | null;
    /**
     * - Trigger tracks (a crossed key).
     */
    Trigger: ((value: any) => void) | null;
    /**
     * - Runs once per evaluation after every write of the
     * owner (a skeleton's pose → matrices); bindings of one owner share the same function.
     */
    Commit: (() => void) | null;
};
