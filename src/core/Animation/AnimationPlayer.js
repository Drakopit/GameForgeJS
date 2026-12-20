// @ts-check
import { Component } from "../Component.js";
import { SceneComponents } from "../Scene/SceneComponents.js";
import { AnimationClip } from "./AnimationClip.js";
import { AnimationMixer } from "./AnimationMixer.js";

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
    constructor(settings = {}, { target = null, name = "", resolve = null, assets = null } = {}) {
        super();
        this.name = name;
        this.target = target;
        this.assets = assets;
        /** @type {any} The level that runs it (set by `Level.AddEntity`). */
        this.level = null;
        this.mixer = new AnimationMixer(target, { resolve });
        /** @type {Map<string, Set<Function>>} */
        this.listeners = new Map();
        /** @type {any} Scene events of the node (`SceneEvents`, set by SceneSystems). */
        this.sceneEvents = null;
        /** The node id clip events are sent to (`sceneEvents`). */
        this.nodeId = "";
        /** @type {import("./AnimationMixer.js").AnimationState|null} The current state's mixer state. */
        this.current = null;
        this.mixer.On("*", (event, state) => {
            this.Send(event.name, event);
            this.sceneEvents?.Emit?.(this.nodeId, event.name, { data: event.data ?? null, clip: state.clip.name, at: event.at });
        });
        // What Configure fills (declared here for its types).
        /** @type {Record<string, any>} */
        this.settings = {};
        /** Clip JSON by name (compiled on first use). @type {Map<string, any>} */
        this.sources = new Map();
        /** @type {Map<string, AnimationClip>} */
        this.clips = new Map();
        /** @type {any[]} */
        this.transitions = [];
        /** @type {Record<string, any>} */
        this.parameters = {};
        /** @type {Set<string>} */
        this.triggers = new Set();
        /** @type {string|null} The current state (clip name on the base layer). */
        this.state = null;
        this.playing = false;
        /** The clip `Clip(name, duration)` is building. @type {{name: string, duration: number, tracks: any[], events: any[], [key: string]: any}|null} */
        this.building = null;
        this.Configure(settings);
    }

    /** @param {Record<string, any>} settings */
    Configure(settings) {
        this.settings = SceneComponents.Resolve("AnimationPlayer", settings);
        this.sources = new Map((Array.isArray(this.settings.clips) ? this.settings.clips : []).map((/** @type {any} */ clip) => [String(clip?.name ?? ""), clip]));
        this.clips = new Map();
        this.transitions = Array.isArray(this.settings.transitions) ? this.settings.transitions : [];
        this.parameters = { ...(this.settings.parameters ?? {}) };
        this.triggers = new Set();
        for (const layer of Array.isArray(this.settings.layers) ? this.settings.layers : []) {
            if (layer?.name) this.mixer.AddLayer(String(layer.name), { weight: layer.weight ?? 1, additive: Boolean(layer.additive), mask: layer.mask ?? null });
        }
        this.mixer.speed = this.settings.speed;

    }

    /** Current state's clip time in seconds. */
    get time() {
        return this.current?.time ?? 0;
    }

    OnStart() {
        if (this.settings.playOnStart) this.Play(this.settings.initial || this.sources.keys().next().value || "");
    }

    /** The settings (the scene's `AnimationPlayer` component values). */
    ToJSON() {
        return structuredClone(this.settings);
    }

    /**
     * The compiled clip of a state, or null (`{ asset }` and `{ gltf }` clips are loaded on first use).
     * @param {string} name
     */
    GetClip(name) {
        const cached = this.clips.get(name);
        if (cached) return cached;
        const source = this.sources.get(name);
        if (!source) return null;
        let clip = null;
        if (typeof source.asset === "string" && source.asset) {
            const assets = this.assets ?? this.level?.context?.assets ?? null;
            const json = assets?.jsons?.[source.asset];
            if (!json) throw new Error(`AnimationPlayer: clip asset "${source.asset}" is not loaded (list it in resources.json).`);
            clip = new AnimationClip({ ...json, name, ...(source.loop !== undefined ? { loop: source.loop } : {}) });
        } else if (typeof source.skeleton === "string" && source.skeleton) {
            const skeleton = this.mixer.bindings.resolve?.("Skeleton2D") ?? this.target?.skeleton2D ?? null;
            const json = (skeleton?.EnsureData?.() ?? skeleton?.data)?.animations?.[source.skeleton];
            if (!json) throw new Error(`AnimationPlayer: clip "${name}" needs the animation "${source.skeleton}" of the node's Skeleton2D.`);
            clip = new AnimationClip({ ...json, name, ...(source.loop !== undefined ? { loop: source.loop } : {}) });
        } else if (typeof source.gltf === "string" && source.gltf) {
            const asset = (this.target?.model ?? this.target)?.sourceAsset;
            if (!asset?.animations) throw new Error(`AnimationPlayer: clip "${name}" needs a glTF model on the node.`);
            clip = AnimationClip.FromGltf(asset, source.gltf, { name, loop: source.loop ?? true, rootMotion: source.rootMotion ?? null });
        } else {
            clip = new AnimationClip(source);
        }
        this.clips.set(name, clip);
        return clip;
    }

    /* Builders (code first): each adds to `settings`, so the result serializes as the scene component. */

    /**
     * Adds (or replaces) a clip; the next Track / Event calls add to it.
     * @param {string} name @param {number} duration @param {{loop?: boolean|"pingpong"}} [options]
     */
    Clip(name, duration, { loop = false } = {}) {
        const clip = { name, duration, loop, tracks: [], events: [] };
        this.settings.clips = [...this.settings.clips.filter((/** @type {any} */ item) => item.name !== name), clip];
        this.building = clip;
        this.sources.set(name, clip);
        this.clips.delete(name);
        if (!this.settings.initial) this.settings.initial = name;
        return this;
    }

    /**
     * Adds a track to the last clip.
     * @param {string} property @param {Array<any>} keys @param {"linear"|"smooth"|"step"|"bezier"} [interpolation]
     */
    Track(property, keys, interpolation = "linear") {
        const clip = this.Building("Track");
        clip.tracks.push({ property, interpolation, keys: structuredClone(keys) });
        this.clips.delete(clip.name);
        return this;
    }

    /** Adds an event to the last clip. @param {number} at @param {string} name @param {any} [data] */
    Event(at, name, data) {
        const clip = this.Building("Event");
        clip.events.push(data === undefined ? { at, name } : { at, name, data });
        this.clips.delete(clip.name);
        return this;
    }

    /** Adds a transition: {from, to, trigger?, exitTime?, when?, duration?}. @param {Record<string, any>} transition */
    Transition(transition) {
        this.settings.transitions = [...this.settings.transitions, { ...transition }];
        this.transitions = this.settings.transitions;
        return this;
    }

    /** @param {string} method */
    Building(method) {
        if (!this.building) throw new Error(`AnimationPlayer.${method}: call Clip(name, duration) first.`);
        return this.building;
    }

    /**
     * Switches to a state (clip) from its start, crossfading over `fade` seconds (default: the
     * clip's `blendIn`). Returns false for an unknown clip.
     * @param {string} name @param {{fade?: number}} [options]
     */
    Play(name, { fade } = {}) {
        const clip = this.GetClip(name);
        if (!clip) return false;
        const previous = this.state;
        this.state = name;
        this.playing = true;
        this.current = this.mixer.Play(clip, { fade });
        this.mixer.Evaluate();
        this.Send("state", { from: previous, to: name });
        return true;
    }

    /** `Play` with a crossfade. @param {string} name @param {number} duration */
    CrossFade(name, duration) {
        return this.Play(name, { fade: duration });
    }

    /**
     * Plays a clip on a layer above the base (`layers`), outside the state machine.
     * @param {string} layer @param {string} name @param {{fade?: number, weight?: number}} [options]
     */
    PlayOn(layer, name, options = {}) {
        const clip = this.GetClip(name);
        if (!clip) return null;
        if (!this.mixer.Layer(layer)) this.mixer.AddLayer(layer);
        return this.mixer.Play(clip, { ...options, layer });
    }

    /** @param {string} layer @param {number} weight */
    SetLayerWeight(layer, weight) {
        this.mixer.SetLayerWeight(layer, weight);
    }

    Stop() {
        this.playing = false;
    }

    /** @param {string} name @param {any} value */
    Set(name, value) {
        this.parameters[name] = value;
    }

    /** @param {string} name */
    SetTrigger(name) {
        this.triggers.add(name);
    }

    /**
     * Listens to clip events and "state" changes; returns a function that stops listening.
     * @param {string} name @param {Function} listener
     */
    On(name, listener) {
        if (!this.listeners.has(name)) this.listeners.set(name, new Set());
        this.listeners.get(name)?.add(listener);
        return () => this.listeners.get(name)?.delete(listener);
    }

    /** @param {string} name @param {any} [detail] */
    Send(name, detail) {
        const listeners = this.listeners.get(name);
        if (listeners) for (const listener of listeners) listener(detail, this);
    }

    /** @param {number} dt */
    OnUpdate(dt) {
        if (!this.playing || !Number.isFinite(dt) || dt < 0) return;
        const current = this.current;
        const passes = current?.passes ?? 0;
        this.mixer.Update(dt);
        if (this.settings.rootMotion) this.ApplyRootMotion(this.mixer.rootMotion);
        this.CheckTransitions(Boolean(current && current.passes > passes));
    }

    /**
     * Moves the target by a root-motion delta (clip space): 3D nodes rotated by their yaw, 2D
     * objects on x / y.
     * @param {ArrayLike<number>} delta
     */
    ApplyRootMotion(delta) {
        if (!delta[0] && !delta[1] && !delta[2]) return;
        const target = this.target;
        const transform = target?.root ?? target?.transform ?? null;
        if (transform?.SetPosition && transform.position) {
            const yaw = transform.rotation?.y ?? 0, cos = Math.cos(yaw), sin = Math.sin(yaw);
            const p = transform.position;
            transform.SetPosition(p[0] + delta[0] * cos + delta[2] * sin, p[1] + delta[1], p[2] - delta[0] * sin + delta[2] * cos);
            return;
        }
        const holder = target?.position && typeof target.position.x === "number" ? target.position : target;
        if (holder && typeof holder.x === "number") { holder.x += delta[0]; holder.y += delta[1]; }
    }

    /** @param {boolean} finished - The current clip completed a pass this frame. */
    CheckTransitions(finished) {
        for (const transition of this.transitions) {
            if (transition.from !== "*" && transition.from !== this.state) continue;
            if (transition.to === this.state && transition.from === "*") continue;
            if (transition.trigger && !this.triggers.has(transition.trigger)) continue;
            if (transition.exitTime && !finished) continue;
            if (Array.isArray(transition.when) && !transition.when.every((/** @type {any} */ condition) => Compare(this.parameters[condition.param], condition.op, condition.value))) continue;
            if (!transition.trigger && !transition.exitTime && !Array.isArray(transition.when)) continue;
            if (transition.trigger) this.triggers.delete(transition.trigger);
            this.Play(transition.to, { fade: Number.isFinite(transition.duration) ? transition.duration : undefined });
            break;
        }
        this.triggers.clear();
    }

    OnDestroy() {
        super.OnDestroy();
        this.playing = false;
        this.listeners.clear();
        this.mixer.Dispose();
        this.target = null;
    }
}

/** @param {any} left @param {string} op @param {any} right */
function Compare(left, op, right) {
    switch (op) {
        case ">": return left > right;
        case "<": return left < right;
        case ">=": return left >= right;
        case "<=": return left <= right;
        case "!=": return left !== right;
        default: return left === right;
    }
}

/**
 * Code-first entry point: an AnimationPlayer for `target`, built with Clip / Track / Event /
 * Transition and added to a level like any entity.
 * @param {any} target @param {Record<string, any>} [settings]
 */
export function Animate(target, settings = {}) {
    return new AnimationPlayer(settings, { target });
}
