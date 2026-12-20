/**
 * Code-first entry point: an AnimationPlayer for `target`, built with Clip / Track / Event /
 * Transition and added to a level like any entity.
 * @param {any} target @param {Record<string, any>} [settings]
 */
export function Animate(target: any, settings?: Record<string, any>): AnimationPlayer;
export { SampleTrack } from "./AnimationClip.js";
/**
 * The scene's animation component: an `AnimationMixer` on the node's object, with a state machine.
 *
 * - **clips**: `AnimationClip` JSON (tracks over property paths, events, markers, loop, speed,
 *   blend times; see AnimationClip), `{ name, asset }` (a `gameforge.anim-clip/1` document from
 *   the project's JSON resources) or `{ name, gltf, loop?, rootMotion? }` (an animation of the
 *   node's glTF model; it plays on the model's `SkeletalAnimator`, so glTF and keyframe clips mix
 *   in one player) or `{ name, skeleton }` (an animation of the node's `Skeleton2D` document).
 * - **layers**: `[{ name, weight, additive, mask }]` above the base layer (mask: bones and
 *   property paths, see AnimationMixer). `PlayOn(layer, clip)` plays on one.
 * - **transitions**: states are clips on the base layer. `[{ from, to, trigger?, when?, exitTime?,
 *   duration? }]` change state on `SetTrigger(name)`, when parameter conditions hold
 *   (`when: [{ param, op, value }]`, op one of > < >= <= == !=) or when the clip completes a pass
 *   (`exitTime: true`); `from: "*"` is any state. `duration`: crossfade seconds (default: the
 *   target clip's `blendIn`).
 * - **rootMotion**: the clips' root motion moves the node (3D: rotated by the node's yaw; 2D: x / y).
 * - Clip events go to `On(name, …)` listeners and, in a scene, to the node's `on` lists
 *   (`SceneEvents`, event name = the clip event's name, payload `{ data, clip, at }`).
 *
 * Code first and scene first build the same object: the scene's `AnimationPlayer` component is
 * exactly the `settings` argument.
 *
 * @example
 * // Code first
 * level.AddEntity(Animate(cube)
 *     .Clip("spin", 8, { loop: true }).Track("rotation", [[0, [0, 0, 0]], [8, [0, Math.PI * 2, 0]]])
 *     .Clip("hit", 0.3).Track("color", [[0, [1, 0, 0, 1]], [0.3, [1, 1, 1, 1]]])
 *     .Transition({ from: "*", to: "hit", trigger: "hit", duration: 0.1 }).Transition({ from: "hit", to: "spin", exitTime: true }));
 * // Scene first: the same settings, from components.AnimationPlayer
 * level.AddEntity(new AnimationPlayer(node.components.AnimationPlayer, { target: cube }));
 */
export class AnimationPlayer extends Component {
    /**
     * @param {Record<string, any>} [settings] - `AnimationPlayer` component values.
     * @param {{target?: any, name?: string, resolve?: ((component: string) => any)|null, assets?: any}} [options]
     *   `target`: what the tracks animate (see AnimationBindings). `resolve`: the node's component
     *   runtime objects (`Light.intensity` paths). `assets`: AssetManager for `{ asset }` clips
     *   (default: the level's).
     */
    constructor(settings?: Record<string, any>, { target, name, resolve, assets }?: {
        target?: any;
        name?: string;
        resolve?: ((component: string) => any) | null;
        assets?: any;
    });
    name: string;
    target: any;
    assets: any;
    /** @type {any} The level that runs it (set by `Level.AddEntity`). */
    level: any;
    mixer: AnimationMixer;
    /** @type {Map<string, Set<Function>>} */
    listeners: Map<string, Set<Function>>;
    /** @type {any} Scene events of the node (`SceneEvents`, set by SceneSystems). */
    sceneEvents: any;
    /** The node id clip events are sent to (`sceneEvents`). */
    nodeId: string;
    /** @type {import("./AnimationMixer.js").AnimationState|null} The current state's mixer state. */
    current: import("./AnimationMixer.js").AnimationState | null;
    /** @type {Record<string, any>} */
    settings: Record<string, any>;
    /** Clip JSON by name (compiled on first use). @type {Map<string, any>} */
    sources: Map<string, any>;
    /** @type {Map<string, AnimationClip>} */
    clips: Map<string, AnimationClip>;
    /** @type {any[]} */
    transitions: any[];
    /** @type {Record<string, any>} */
    parameters: Record<string, any>;
    /** @type {Set<string>} */
    triggers: Set<string>;
    /** @type {string|null} The current state (clip name on the base layer). */
    state: string | null;
    playing: boolean;
    /** The clip `Clip(name, duration)` is building. @type {{name: string, duration: number, tracks: any[], events: any[], [key: string]: any}|null} */
    building: {
        name: string;
        duration: number;
        tracks: any[];
        events: any[];
        [key: string]: any;
    } | null;
    /** @param {Record<string, any>} settings */
    Configure(settings: Record<string, any>): void;
    /** Current state's clip time in seconds. */
    get time(): number;
    /** The settings (the scene's `AnimationPlayer` component values). */
    ToJSON(): Record<string, any>;
    /**
     * The compiled clip of a state, or null (`{ asset }` and `{ gltf }` clips are loaded on first use).
     * @param {string} name
     */
    GetClip(name: string): AnimationClip;
    /**
     * Adds (or replaces) a clip; the next Track / Event calls add to it.
     * @param {string} name @param {number} duration @param {{loop?: boolean|"pingpong"}} [options]
     */
    Clip(name: string, duration: number, { loop }?: {
        loop?: boolean | "pingpong";
    }): this;
    /**
     * Adds a track to the last clip.
     * @param {string} property @param {Array<any>} keys @param {"linear"|"smooth"|"step"|"bezier"} [interpolation]
     */
    Track(property: string, keys: Array<any>, interpolation?: "linear" | "smooth" | "step" | "bezier"): this;
    /** Adds an event to the last clip. @param {number} at @param {string} name @param {any} [data] */
    Event(at: number, name: string, data?: any): this;
    /** Adds a transition: {from, to, trigger?, exitTime?, when?, duration?}. @param {Record<string, any>} transition */
    Transition(transition: Record<string, any>): this;
    /** @param {string} method */
    Building(method: string): {
        [key: string]: any;
        name: string;
        duration: number;
        tracks: any[];
        events: any[];
    };
    /**
     * Switches to a state (clip) from its start, crossfading over `fade` seconds (default: the
     * clip's `blendIn`). Returns false for an unknown clip.
     * @param {string} name @param {{fade?: number}} [options]
     */
    Play(name: string, { fade }?: {
        fade?: number;
    }): boolean;
    /** `Play` with a crossfade. @param {string} name @param {number} duration */
    CrossFade(name: string, duration: number): boolean;
    /**
     * Plays a clip on a layer above the base (`layers`), outside the state machine.
     * @param {string} layer @param {string} name @param {{fade?: number, weight?: number}} [options]
     */
    PlayOn(layer: string, name: string, options?: {
        fade?: number;
        weight?: number;
    }): import("./AnimationMixer.js").AnimationState;
    /** @param {string} layer @param {number} weight */
    SetLayerWeight(layer: string, weight: number): void;
    Stop(): void;
    /** @param {string} name @param {any} value */
    Set(name: string, value: any): void;
    /** @param {string} name */
    SetTrigger(name: string): void;
    /**
     * Listens to clip events and "state" changes; returns a function that stops listening.
     * @param {string} name @param {Function} listener
     */
    On(name: string, listener: Function): () => boolean;
    /** @param {string} name @param {any} [detail] */
    Send(name: string, detail?: any): void;
    /** @param {number} dt */
    OnUpdate(dt: number): void;
    /**
     * Moves the target by a root-motion delta (clip space): 3D nodes rotated by their yaw, 2D
     * objects on x / y.
     * @param {ArrayLike<number>} delta
     */
    ApplyRootMotion(delta: ArrayLike<number>): void;
    /** @param {boolean} finished - The current clip completed a pass this frame. */
    CheckTransitions(finished: boolean): void;
}
import { Component } from "../Component.js";
import { AnimationMixer } from "./AnimationMixer.js";
import { AnimationClip } from "./AnimationClip.js";
