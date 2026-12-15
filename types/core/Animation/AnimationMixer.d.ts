/**
 * One clip playing on a layer: its time, weight and fade.
 */
export class AnimationState {
    /** @param {AnimationClip} clip @param {AnimationLayer} layer */
    constructor(clip: AnimationClip, layer: AnimationLayer);
    clip: AnimationClip;
    layer: AnimationLayer;
    /** Clip time in seconds. */
    time: number;
    /** Speed multiplier of this state (the clip's `speed` and the mixer's multiply it). */
    speed: number;
    /** Target weight (0..1). */
    weight: number;
    /** Fade factor (0..1): the effective weight is `weight * fade`. */
    fade: number;
    /** Fade change per second (negative: fading out). */
    fadeSpeed: number;
    /** Fading out, removed at fade 0. */
    stopping: boolean;
    /** A once clip reached its end (it holds the last frame). */
    finished: boolean;
    /** Pingpong direction (1 forward, -1 back). */
    direction: number;
    /** Passes completed (each end reached: a once clip's end, a loop wrap, a pingpong turn). */
    passes: number;
    /** @type {ClipBinding|null} */
    binding: ClipBinding | null;
    /** Weight with the fade applied. */
    get effectiveWeight(): number;
    /** Normalized time (0..1) of the current pass. */
    get normalizedTime(): number;
}
/** A blend layer: states blended together, then over the layers below with `weight`. */
export class AnimationLayer {
    /** @param {string} name @param {{weight?: number, additive?: boolean, mask?: LayerMask|null}} [options] */
    constructor(name: string, { weight, additive, mask }?: {
        weight?: number;
        additive?: boolean;
        mask?: LayerMask | null;
    });
    name: string;
    weight: number;
    additive: boolean;
    /** @type {LayerMask|null} */
    mask: LayerMask | null;
    /** Mask weight per mixer slot (null: no mask). @type {Float32Array|null} */
    maskWeights: Float32Array | null;
    /** @type {AnimationState[]} */
    states: AnimationState[];
}
/**
 * Plays keyframe clips (`AnimationClip`, glTF clips via `AnimationClip.FromGltf`) on one target
 * and blends them: layers with weights, masks (bone masks for skeletons) and additive layers,
 * crossfades, root motion and events. A glTF clip and a keyframe clip mix in one mixer: both
 * resolve to property paths (`AnimationBindings`).
 *
 * Blending, per property: on an override layer the states' values are averaged by weight (a
 * total under 1 keeps the rest from below), then laid over the layers below by the layer's
 * weight times its mask; an additive layer adds each state's change from its clip's first frame
 * (quaternions multiply). Below everything is the property's rest value, read when a clip first
 * binds it. Quaternions blend on the sphere. A property no playing clip animates is not written
 * (it keeps its value). Discrete values come from the heaviest state.
 *
 * Time: `Update(dt)` advances every state (`speed` of the mixer, the state and the clip), its fade,
 * sends the events each state crosses — exactly once per crossing, in time order, loops and
 * pingpong included (a state fading out sends none unless `eventsWhileFadingOut`) — and evaluates.
 * Sampling, blending and writing allocate nothing once every clip has played once (bindings and
 * buffers are made when a clip is first played).
 *
 * Root motion: on the first layer, a clip with `rootMotion` gives its root track's motion on the
 * chosen axes to `rootMotion` (the delta of the last update, weighted; a loop wrap adds the end
 * of one pass and the start of the next) and the pose keeps the track's start value there.
 *
 * @example
 * const mixer = new AnimationMixer(node);
 * mixer.Play(walk);
 * mixer.AddLayer("upper", { mask: { bones: ["Spine"] } });
 * mixer.Play(wave, { layer: "upper", fade: 0.2 });
 * mixer.On("footstep", event => audio.Play("step"));
 * mixer.Update(dt);
 */
export class AnimationMixer {
    /**
     * @param {any} target - What the clips animate (see AnimationBindings).
     * @param {{resolve?: ((component: string) => any)|null, bindings?: AnimationBindings|null}} [options]
     *   `resolve`: a component runtime object of the node (`<Component>.<field>` paths).
     */
    constructor(target: any, { resolve, bindings }?: {
        resolve?: ((component: string) => any) | null;
        bindings?: AnimationBindings | null;
    });
    target: any;
    bindings: AnimationBindings;
    /** Speed of every state. */
    speed: number;
    /** States fading out still send their events. */
    eventsWhileFadingOut: boolean;
    /** @type {AnimationLayer[]} */
    layers: AnimationLayer[];
    /** @type {AnimationBinding[]} */
    slots: AnimationBinding[];
    /** @type {number[]} */
    offsets: number[];
    rest: Float32Array<ArrayBuffer>;
    result: Float32Array<ArrayBuffer>;
    layerValue: Float32Array<ArrayBuffer>;
    layerWeight: Float32Array<ArrayBuffer>;
    touched: Uint8Array<ArrayBuffer>;
    quat: Uint8Array<ArrayBuffer>;
    /** Heaviest discrete value per slot this evaluation. @type {any[]} */
    discreteValue: any[];
    discreteWeight: Float32Array<ArrayBuffer>;
    /** Last discrete value written per slot. @type {any[]} */
    discreteLast: any[];
    /** Distinct commit functions (a skeleton's ApplyPose) and the slot → commit index. @type {(() => void)[]} */
    commits: (() => void)[];
    commitOf: Int32Array<ArrayBuffer>;
    commitDirty: Uint8Array<ArrayBuffer>;
    scratch: Float32Array<ArrayBuffer>;
    scratch2: Float32Array<ArrayBuffer>;
    /** Scalars passed between the private steps (from, to, delta): no boxed double arguments. */
    span: Float64Array<ArrayBuffer>;
    /** Root motion of the last update (x, y, z). */
    rootMotion: Float32Array<ArrayBuffer>;
    /** @type {Map<AnimationClip, ClipBinding>} */
    clipBindings: Map<AnimationClip, ClipBinding>;
    /** @type {Map<string, AnimationEventListener[]>} */
    listeners: Map<string, AnimationEventListener[]>;
    /**
     * Adds a layer above the others (or returns the one of that name).
     * @param {string} name @param {{weight?: number, additive?: boolean, mask?: LayerMask|null}} [options]
     */
    AddLayer(name: string, options?: {
        weight?: number;
        additive?: boolean;
        mask?: LayerMask | null;
    }): AnimationLayer;
    /** A layer by index or name (null when missing). @param {number|string} layer */
    Layer(layer: number | string): AnimationLayer;
    /** @param {number|string} layer @param {number} weight */
    SetLayerWeight(layer: number | string, weight: number): void;
    /** @param {number|string} layer @param {LayerMask|null} mask */
    SetLayerMask(layer: number | string, mask: LayerMask | null): void;
    /**
     * Plays a clip on a layer, fading the layer's other states out over `fade` seconds (0: at once).
     * Events at the start time are sent now.
     * @param {AnimationClip|Record<string, any>} clip
     * @param {{layer?: number|string, fade?: number, weight?: number, time?: number, speed?: number, restart?: boolean}} [options]
     *   `restart` false: a state of this clip already playing on the layer is kept.
     * @returns {AnimationState}
     */
    Play(clip: AnimationClip | Record<string, any>, { layer, fade, weight, time, speed, restart }?: {
        layer?: number | string;
        fade?: number;
        weight?: number;
        time?: number;
        speed?: number;
        restart?: boolean;
    }): AnimationState;
    /** `Play` with a crossfade of `duration` seconds. @param {AnimationClip|Record<string, any>} clip @param {number} duration @param {Parameters<AnimationMixer["Play"]>[1]} [options] */
    CrossFade(clip: AnimationClip | Record<string, any>, duration: number, options?: Parameters<AnimationMixer["Play"]>[1]): AnimationState;
    /**
     * Fades a state (or every state of a clip, or every state) out over `fade` seconds
     * (default: the clip's `blendOut`).
     * @param {AnimationState|AnimationClip|null} [which] @param {{fade?: number}} [options]
     */
    Stop(which?: AnimationState | AnimationClip | null, { fade }?: {
        fade?: number;
    }): void;
    /**
     * Replaces a layer's states with clips at given times and weights, without events or fades:
     * the pose then depends on those values only (a sequence scrubbing its animation track).
     * Reuses one state per clip; call `Evaluate` after.
     * @param {number|string} layer
     * @param {{clip: AnimationClip, time: number, weight: number}[]} entries
     */
    SetStates(layer: number | string, entries: {
        clip: AnimationClip;
        time: number;
        weight: number;
    }[]): void;
    /** The states playing on a layer (fading out included). @param {number|string} [layer] */
    States(layer?: number | string): AnimationState[];
    /**
     * Listens to a clip event by name ("*": every event); returns a function that stops listening.
     * @param {string} name @param {AnimationEventListener} listener
     */
    On(name: string, listener: AnimationEventListener): () => void;
    /**
     * Advances every state by `dt` seconds (events, fades, root motion) and evaluates.
     * @param {number} dt
     */
    Update(dt: number): void;
    /**
     * Blends the playing states at their current times and writes the target. Pure: the same
     * states and times give the same writes (scrubbing calls this after setting `state.time`).
     */
    Evaluate(): void;
    /** The current blended value of a property (after `Evaluate`), or null. @param {string} property */
    Value(property: string): any;
    /** Removes every state and listener. */
    Dispose(): void;
    #private;
}
export type AnimationBinding = import("./AnimationBindings.js").AnimationBinding;
export type CompiledTrack = import("./AnimationClip.js").CompiledTrack;
/**
 * A layer mask: property paths and bones a layer animates (everything else keeps the layers
 * under it). `bones` names bone nodes (`bones/<name>.*` paths); with `descendants` (default
 * true) their child bones too. A plain array lists bones and properties together.
 */
export type LayerMask = {
    bones?: string[];
    properties?: string[];
    descendants?: boolean;
} | string[];
/**
 * An animation event being sent: the clip's entry ({ at, name, data? }) with its state.
 */
export type AnimationEventListener = (event: {
    at: number;
    name: string;
    data?: any;
}, state: AnimationState, mixer: AnimationMixer) => void;
import { AnimationClip } from "./AnimationClip.js";
/** @typedef {import("./AnimationBindings.js").AnimationBinding} AnimationBinding */
/** @typedef {import("./AnimationClip.js").CompiledTrack} CompiledTrack */
/**
 * A layer mask: property paths and bones a layer animates (everything else keeps the layers
 * under it). `bones` names bone nodes (`bones/<name>.*` paths); with `descendants` (default
 * true) their child bones too. A plain array lists bones and properties together.
 * @typedef {{bones?: string[], properties?: string[], descendants?: boolean}|string[]} LayerMask
 */
/**
 * An animation event being sent: the clip's entry ({ at, name, data? }) with its state.
 * @typedef {(event: {at: number, name: string, data?: any}, state: AnimationState, mixer: AnimationMixer) => void} AnimationEventListener
 */
/** How a clip's tracks map onto the mixer's slots. */
declare class ClipBinding {
    /** @param {number} count */
    constructor(count: number);
    /** Slot per track (-1: the target has nothing there). */
    slots: Int32Array<ArrayBuffer>;
    /** Additive reference (the clip's first frame) per track, at `refOffsets[track]`. */
    refs: Float32Array<ArrayBuffer>;
    refOffsets: Int32Array<ArrayBuffer>;
    /** Index of the root-motion track, or -1. */
    rootTrack: number;
    /** The root track's value at the clip's start. */
    rootStart: Float32Array<ArrayBuffer>;
}
import { AnimationBindings } from "./AnimationBindings.js";
export {};
