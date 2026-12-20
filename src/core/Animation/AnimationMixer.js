// @ts-check
import { AnimationClip, SampleInto, SampleTrackAt, SampleDiscreteAt, SAMPLE_TIME } from "./AnimationClip.js";
import { AnimationBindings } from "./AnimationBindings.js";
import { QuatMultiply, QuatNormalize, REG, SlerpReg } from "./AnimationMath.js";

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
class ClipBinding {
    /** @param {number} count */
    constructor(count) {
        /** Slot per track (-1: the target has nothing there). */
        this.slots = new Int32Array(count).fill(-1);
        /** Additive reference (the clip's first frame) per track, at `refOffsets[track]`. */
        this.refs = new Float32Array(0);
        this.refOffsets = new Int32Array(count);
        /** Index of the root-motion track, or -1. */
        this.rootTrack = -1;
        /** The root track's value at the clip's start. */
        this.rootStart = new Float32Array(4);
    }
}

/**
 * One clip playing on a layer: its time, weight and fade.
 */
export class AnimationState {
    /** @param {AnimationClip} clip @param {AnimationLayer} layer */
    constructor(clip, layer) {
        this.clip = clip;
        this.layer = layer;
        /** Clip time in seconds. */
        this.time = 0;
        /** Speed multiplier of this state (the clip's `speed` and the mixer's multiply it). */
        this.speed = 1;
        /** Target weight (0..1). */
        this.weight = 1;
        /** Fade factor (0..1): the effective weight is `weight * fade`. */
        this.fade = 1;
        /** Fade change per second (negative: fading out). */
        this.fadeSpeed = 0;
        /** Fading out, removed at fade 0. */
        this.stopping = false;
        /** A once clip reached its end (it holds the last frame). */
        this.finished = false;
        /** Pingpong direction (1 forward, -1 back). */
        this.direction = 1;
        /** Passes completed (each end reached: a once clip's end, a loop wrap, a pingpong turn). */
        this.passes = 0;
        /** @type {ClipBinding|null} */
        this.binding = null;
    }

    /** Weight with the fade applied. */
    get effectiveWeight() {
        return this.weight * this.fade;
    }

    /** Normalized time (0..1) of the current pass. */
    get normalizedTime() {
        return this.clip.duration > 0 ? this.time / this.clip.duration : 0;
    }
}

/** A blend layer: states blended together, then over the layers below with `weight`. */
export class AnimationLayer {
    /** @param {string} name @param {{weight?: number, additive?: boolean, mask?: LayerMask|null}} [options] */
    constructor(name, { weight = 1, additive = false, mask = null } = {}) {
        this.name = name;
        this.weight = weight;
        this.additive = additive;
        /** @type {LayerMask|null} */
        this.mask = mask;
        /** Mask weight per mixer slot (null: no mask). @type {Float32Array|null} */
        this.maskWeights = null;
        /** @type {AnimationState[]} */
        this.states = [];
    }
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
    constructor(target, { resolve = null, bindings = null } = {}) {
        this.target = target;
        this.bindings = bindings ?? new AnimationBindings(target, { resolve });
        /** Speed of every state. */
        this.speed = 1;
        /** States fading out still send their events. */
        this.eventsWhileFadingOut = false;
        /** @type {AnimationLayer[]} */
        this.layers = [new AnimationLayer("base")];
        /** @type {AnimationBinding[]} */
        this.slots = [];
        /** @type {number[]} */
        this.offsets = [];
        this.rest = new Float32Array(0);
        this.result = new Float32Array(0);
        this.layerValue = new Float32Array(0);
        this.layerWeight = new Float32Array(0);
        this.touched = new Uint8Array(0);
        this.quat = new Uint8Array(0);
        /** Heaviest discrete value per slot this evaluation. @type {any[]} */
        this.discreteValue = [];
        this.discreteWeight = new Float32Array(0);
        /** Last discrete value written per slot. @type {any[]} */
        this.discreteLast = [];
        /** Distinct commit functions (a skeleton's ApplyPose) and the slot → commit index. @type {(() => void)[]} */
        this.commits = [];
        this.commitOf = new Int32Array(0);
        this.commitDirty = new Uint8Array(0);
        this.scratch = new Float32Array(64);
        this.scratch2 = new Float32Array(64);
        /** Scalars passed between the private steps (from, to, delta): no boxed double arguments. */
        this.span = new Float64Array(3);
        /** Root motion of the last update (x, y, z). */
        this.rootMotion = new Float32Array(3);
        /** @type {Map<AnimationClip, ClipBinding>} */
        this.clipBindings = new Map();
        /** @type {Map<string, AnimationEventListener[]>} */
        this.listeners = new Map();
    }

    /**
     * Adds a layer above the others (or returns the one of that name).
     * @param {string} name @param {{weight?: number, additive?: boolean, mask?: LayerMask|null}} [options]
     */
    AddLayer(name, options = {}) {
        let layer = this.layers.find(item => item.name === name);
        if (!layer) {
            layer = new AnimationLayer(name, options);
            this.layers.push(layer);
        } else {
            if (options.weight !== undefined) layer.weight = options.weight;
            if (options.additive !== undefined) layer.additive = options.additive;
            if (options.mask !== undefined) layer.mask = options.mask;
        }
        this.#compileMask(layer);
        return layer;
    }

    /** A layer by index or name (null when missing). @param {number|string} layer */
    Layer(layer) {
        return (typeof layer === "number" ? this.layers[layer] : this.layers.find(item => item.name === layer)) ?? null;
    }

    /** @param {number|string} layer @param {number} weight */
    SetLayerWeight(layer, weight) {
        const found = this.Layer(layer);
        if (found) found.weight = Math.max(0, Math.min(1, weight));
    }

    /** @param {number|string} layer @param {LayerMask|null} mask */
    SetLayerMask(layer, mask) {
        const found = this.Layer(layer);
        if (!found) return;
        found.mask = mask;
        this.#compileMask(found);
    }

    /**
     * Plays a clip on a layer, fading the layer's other states out over `fade` seconds (0: at once).
     * Events at the start time are sent now.
     * @param {AnimationClip|Record<string, any>} clip
     * @param {{layer?: number|string, fade?: number, weight?: number, time?: number, speed?: number, restart?: boolean}} [options]
     *   `restart` false: a state of this clip already playing on the layer is kept.
     * @returns {AnimationState}
     */
    Play(clip, { layer = 0, fade, weight = 1, time = 0, speed = 1, restart = true } = {}) {
        const source = AnimationClip.FromJSON(clip);
        const found = this.Layer(layer);
        if (!found) throw new Error(`AnimationMixer.Play: no layer "${layer}".`);
        const duration = Math.max(0, fade ?? source.blendIn);
        if (!restart) {
            const current = found.states.find(state => state.clip === source && !state.stopping);
            if (current) return current;
        }
        for (const state of found.states) this.#fadeOut(state, duration);
        const state = new AnimationState(source, found);
        state.binding = this.#bindClip(source);
        state.time = Math.max(0, Math.min(source.duration, time));
        state.speed = speed;
        state.weight = weight;
        state.fade = duration > 0 ? 0 : 1;
        state.fadeSpeed = duration > 0 ? 1 / duration : 0;
        found.states.push(state);
        this.span[0] = state.time; this.span[1] = state.time;
        this.#cross(state, true);
        return state;
    }

    /** `Play` with a crossfade of `duration` seconds. @param {AnimationClip|Record<string, any>} clip @param {number} duration @param {Parameters<AnimationMixer["Play"]>[1]} [options] */
    CrossFade(clip, duration, options = {}) {
        return this.Play(clip, { ...options, fade: duration });
    }

    /**
     * Fades a state (or every state of a clip, or every state) out over `fade` seconds
     * (default: the clip's `blendOut`).
     * @param {AnimationState|AnimationClip|null} [which] @param {{fade?: number}} [options]
     */
    Stop(which = null, { fade } = {}) {
        for (const layer of this.layers) {
            for (const state of layer.states) {
                if (which && state !== which && state.clip !== which) continue;
                this.#fadeOut(state, Math.max(0, fade ?? state.clip.blendOut));
            }
        }
        this.#sweep();
    }

    /**
     * Replaces a layer's states with clips at given times and weights, without events or fades:
     * the pose then depends on those values only (a sequence scrubbing its animation track).
     * Reuses one state per clip; call `Evaluate` after.
     * @param {number|string} layer
     * @param {{clip: AnimationClip, time: number, weight: number}[]} entries
     */
    SetStates(layer, entries) {
        const found = this.Layer(layer);
        if (!found) throw new Error(`AnimationMixer.SetStates: no layer "${layer}".`);
        found.states.length = 0;
        for (let i = 0; i < entries.length; i++) {
            const { clip, time, weight } = entries[i];
            let state = this.#pooled.get(clip);
            if (!state || state.layer !== found) {
                state = new AnimationState(clip, found);
                state.binding = this.#bindClip(clip);
                this.#pooled.set(clip, state);
            }
            state.time = time; state.weight = weight; state.fade = 1; state.fadeSpeed = 0; state.stopping = false; state.finished = false;
            found.states.push(state);
        }
    }

    /** @type {Map<AnimationClip, AnimationState>} */
    #pooled = new Map();

    /** The states playing on a layer (fading out included). @param {number|string} [layer] */
    States(layer = 0) {
        return this.Layer(layer)?.states ?? [];
    }

    /**
     * Listens to a clip event by name ("*": every event); returns a function that stops listening.
     * @param {string} name @param {AnimationEventListener} listener
     */
    On(name, listener) {
        const list = this.listeners.get(name) ?? [];
        list.push(listener);
        this.listeners.set(name, list);
        return () => {
            const index = list.indexOf(listener);
            if (index >= 0) list.splice(index, 1);
        };
    }

    /**
     * Advances every state by `dt` seconds (events, fades, root motion) and evaluates.
     * @param {number} dt
     */
    Update(dt) {
        if (!Number.isFinite(dt) || dt < 0) return;
        const motion = this.rootMotion;
        motion[0] = 0; motion[1] = 0; motion[2] = 0;
        for (let l = 0; l < this.layers.length; l++) {
            const states = this.layers[l].states;
            for (let s = 0; s < states.length; s++) {
                const state = states[s];
                if (state.fadeSpeed !== 0) {
                    state.fade += state.fadeSpeed * dt;
                    if (state.fade >= 1) { state.fade = 1; state.fadeSpeed = 0; }
                    if (state.fade <= 0) { state.fade = 0; state.fadeSpeed = 0; }
                }
                this.span[2] = dt * this.speed * state.speed * state.clip.speed;
                this.#advance(state, l === 0);
            }
        }
        this.#sweep();
        this.Evaluate();
    }

    /**
     * Blends the playing states at their current times and writes the target. Pure: the same
     * states and times give the same writes (scrubbing calls this after setting `state.time`).
     */
    Evaluate() {
        const slotCount = this.slots.length;
        if (!slotCount) return;
        const result = this.result, rest = this.rest, offsets = this.offsets, touched = this.touched, isQuat = this.quat;
        touched.fill(0);
        this.discreteWeight.fill(0);
        const scratch = this.scratch;
        for (let l = 0; l < this.layers.length; l++) {
            const layer = this.layers[l];
            if (layer.weight <= 0) continue;
            const mask = layer.maskWeights;
            const states = layer.states;
            if (layer.additive) {
                for (let s = 0; s < states.length; s++) {
                    const state = states[s], weight = state.weight * state.fade * layer.weight;
                    if (weight <= 0) continue;
                    const clip = state.clip, binding = /** @type {ClipBinding} */ (state.binding);
                    for (let i = 0; i < clip.tracks.length; i++) {
                        const slot = binding.slots[i];
                        if (slot < 0) continue;
                        const track = clip.tracks[i];
                        if (!track.size) { SAMPLE_TIME[0] = state.time; REG[0] = weight; this.#discrete(slot, track); continue; }
                        const amount = mask ? weight * mask[slot] : weight;
                        if (amount <= 0) continue;
                        const offset = offsets[slot];
                        if (!touched[slot]) { touched[slot] = 1; for (let c = 0; c < track.size; c++) result[offset + c] = rest[offset + c]; }
                        SAMPLE_TIME[0] = state.time;
                        SampleTrackAt(track, scratch, 0);
                        const ref = binding.refOffsets[i];
                        if (isQuat[slot]) {
                            // delta = conj(ref) · sample, scaled by slerp from identity, applied after the base.
                            const refs = binding.refs, s2 = this.scratch2;
                            s2[0] = -refs[ref]; s2[1] = -refs[ref + 1]; s2[2] = -refs[ref + 2]; s2[3] = refs[ref + 3];
                            QuatMultiply(s2, 0, s2, 0, scratch, 0);
                            s2[4] = 0; s2[5] = 0; s2[6] = 0; s2[7] = 1;
                            REG[0] = amount > 1 ? 1 : amount;
                            SlerpReg(s2, 0, s2, 4, s2, 0);
                            QuatMultiply(result, offset, result, offset, s2, 0);
                            QuatNormalize(result, offset);
                        } else {
                            for (let c = 0; c < track.size; c++) result[offset + c] += amount * (scratch[c] - binding.refs[ref + c]);
                        }
                    }
                }
                continue;
            }
            const layerValue = this.layerValue, layerWeight = this.layerWeight;
            layerWeight.fill(0);
            for (let s = 0; s < states.length; s++) {
                const state = states[s], weight = state.weight * state.fade;
                if (weight <= 0) continue;
                const clip = state.clip, binding = /** @type {ClipBinding} */ (state.binding);
                for (let i = 0; i < clip.tracks.length; i++) {
                    const slot = binding.slots[i];
                    if (slot < 0) continue;
                    const track = clip.tracks[i];
                    if (!track.size) { if (!mask || mask[slot] > 0) { SAMPLE_TIME[0] = state.time; REG[0] = weight * layer.weight; this.#discrete(slot, track); } continue; }
                    SAMPLE_TIME[0] = state.time;
                    SampleTrackAt(track, scratch, 0);
                    if (i === binding.rootTrack && l === 0) {
                        // Extracted axes keep the target's current value (the motion goes to rootMotion).
                        const axes = /** @type {{axes: number[]}} */ (clip.rootMotion).axes, current = this.scratch2;
                        const known = this.slots[slot].Read(current, 0);
                        for (let c = 0; c < 3 && c < track.size; c++) if (axes[c]) scratch[c] = known ? current[c] : binding.rootStart[c];
                    }
                    const offset = offsets[slot], size = track.size;
                    if (layerWeight[slot] === 0) {
                        for (let c = 0; c < size; c++) layerValue[offset + c] = scratch[c] * weight;
                    } else {
                        let sign = 1;
                        if (isQuat[slot]) {
                            let dot = 0;
                            for (let c = 0; c < 4; c++) dot += layerValue[offset + c] * scratch[c];
                            if (dot < 0) sign = -1;
                        }
                        for (let c = 0; c < size; c++) layerValue[offset + c] += sign * scratch[c] * weight;
                    }
                    layerWeight[slot] += weight;
                }
            }
            for (let slot = 0; slot < slotCount; slot++) {
                const total = layerWeight[slot];
                if (total <= 0) continue;
                const alpha = mask ? layer.weight * mask[slot] : layer.weight;
                if (alpha <= 0) continue;
                const offset = offsets[slot], size = this.slots[slot].size;
                if (!touched[slot]) { touched[slot] = 1; for (let c = 0; c < size; c++) result[offset + c] = rest[offset + c]; }
                if (isQuat[slot]) {
                    if (total < 1) {
                        // The missing weight keeps what lies below (on the same hemisphere).
                        let dot = 0;
                        for (let c = 0; c < 4; c++) dot += layerValue[offset + c] * result[offset + c];
                        const sign = dot < 0 ? -1 : 1;
                        for (let c = 0; c < 4; c++) layerValue[offset + c] += sign * (1 - total) * result[offset + c];
                    }
                    QuatNormalize(layerValue, offset);
                    if (alpha >= 1) for (let c = 0; c < 4; c++) result[offset + c] = layerValue[offset + c];
                    else { REG[0] = alpha; SlerpReg(result, offset, result, offset, layerValue, offset); }
                } else {
                    for (let c = 0; c < size; c++) {
                        const value = total >= 1 ? layerValue[offset + c] / total : layerValue[offset + c] + (1 - total) * result[offset + c];
                        result[offset + c] += (value - result[offset + c]) * (alpha > 1 ? 1 : alpha);
                    }
                }
            }
        }
        const commitDirty = this.commitDirty;
        commitDirty.fill(0);
        for (let slot = 0; slot < slotCount; slot++) {
            const binding = this.slots[slot];
            if (binding.size === 0) {
                if (this.discreteWeight[slot] > 0 && this.discreteValue[slot] !== this.discreteLast[slot]) {
                    this.discreteLast[slot] = this.discreteValue[slot];
                    binding.WriteDiscrete?.(this.discreteValue[slot]);
                }
                continue;
            }
            if (!touched[slot]) continue;
            binding.Write(result, offsets[slot]);
            if (this.commitOf[slot] >= 0) commitDirty[this.commitOf[slot]] = 1;
        }
        for (let c = 0; c < this.commits.length; c++) if (commitDirty[c]) this.commits[c]();
    }

    /** The current blended value of a property (after `Evaluate`), or null. @param {string} property */
    Value(property) {
        const slot = this.slots.findIndex(binding => binding.property === property);
        if (slot < 0) return null;
        const binding = this.slots[slot];
        if (!binding.size) return this.discreteLast[slot];
        return Array.from(this.result.subarray(this.offsets[slot], this.offsets[slot] + binding.size));
    }

    /** Removes every state and listener. */
    Dispose() {
        for (const layer of this.layers) layer.states.length = 0;
        this.listeners.clear();
    }

    /** Discrete value at SAMPLE_TIME[0] with weight REG[0]. @param {number} slot @param {CompiledTrack} track */
    #discrete(slot, track) {
        if (track.type === "trigger") return;
        const weight = REG[0];
        if (weight > this.discreteWeight[slot]) {
            this.discreteWeight[slot] = weight;
            this.discreteValue[slot] = SampleDiscreteAt(track);
        }
    }

    /** @param {AnimationState} state @param {number} duration */
    #fadeOut(state, duration) {
        if (state.stopping && duration > 0) return;
        state.stopping = true;
        if (duration <= 0 || state.fade <= 0) { state.fade = 0; state.fadeSpeed = 0; return; }
        state.fadeSpeed = -state.fade / duration;
    }

    /** Removes the states that faded out. */
    #sweep() {
        for (let l = 0; l < this.layers.length; l++) {
            const states = this.layers[l].states;
            for (let s = states.length - 1; s >= 0; s--) if (states[s].stopping && states[s].fade <= 0) states.splice(s, 1);
        }
    }

    /**
     * Moves a state's time by `span[2]` (signed clip seconds), sending what it crosses.
     * @param {AnimationState} state @param {boolean} base - First layer (root motion).
     */
    #advance(state, base) {
        const span = this.span, delta = span[2];
        const clip = state.clip, duration = clip.duration;
        if (delta === 0 || duration <= 0) return;
        let time = state.time;
        let remaining = Math.abs(delta);
        let direction = (delta > 0 ? 1 : -1) * state.direction;
        if (clip.loop === false && (direction > 0 ? time >= duration : time <= 0)) { state.finished = true; return; }
        const root = base && state.binding && state.binding.rootTrack >= 0 && !state.stopping ? state.binding : null;
        for (let guard = 0; remaining > 0 && guard < 256; guard++) {
            const end = direction > 0 ? duration : 0;
            const room = Math.abs(end - time);
            const next = remaining <= room ? time + direction * remaining : end;
            span[0] = time; span[1] = next;
            if (root) this.#rootMotion(state, root);
            this.#cross(state, false);
            if (remaining <= room) {
                time = next;
                remaining = 0;
                break;
            }
            remaining -= room;
            time = end;
            state.passes++;
            if (clip.loop === false) {
                state.finished = true;
                break;
            }
            if (clip.loop === "pingpong") {
                direction = -direction;
                state.direction = -state.direction;
                continue;
            }
            time = direction > 0 ? 0 : duration;
            span[0] = time; span[1] = time;
            this.#cross(state, true);
        }
        if (remaining > 0 && clip.loop === true) time = ((time + direction * remaining) % duration + duration) % duration;
        state.time = time;
    }

    /**
     * Sends the events and trigger keys of a state between span[0] (from) and span[1] (to):
     * (from, to] forward, [to, from) backward, [from, from] with `start`.
     * @param {AnimationState} state @param {boolean} start
     */
    #cross(state, start) {
        if (state.stopping && !this.eventsWhileFadingOut) return;
        const from = this.span[0], to = this.span[1];
        const clip = state.clip, binding = /** @type {ClipBinding} */ (state.binding);
        const forward = to >= from;
        const low = forward ? from : to, high = forward ? to : from;
        for (let i = 0; i < clip.tracks.length; i++) {
            const track = clip.tracks[i];
            if (track.type !== "trigger") continue;
            const slot = binding.slots[i];
            const trigger = slot >= 0 ? this.slots[slot].Trigger : null;
            if (!trigger) continue;
            const times = track.times, count = times.length;
            for (let n = 0; n < count; n++) {
                const k = forward ? n : count - 1 - n, at = times[k];
                if (start ? at === from : forward ? at > low && at <= high : at >= low && at < high) trigger(track.discrete[k]);
            }
        }
        const events = clip.events, count = events.length;
        if (!count || !this.listeners.size) return;
        for (let n = 0; n < count; n++) {
            const k = forward ? n : count - 1 - n, at = events[k].at;
            if (start ? at === from : forward ? at > low && at <= high : at >= low && at < high) this.#send(events[k], state);
        }
    }

    /** @param {{at: number, name: string, data?: any}} event @param {AnimationState} state */
    #send(event, state) {
        const named = this.listeners.get(event.name);
        if (named) for (let i = 0; i < named.length; i++) named[i](event, state, this);
        const all = this.listeners.get("*");
        if (all) for (let i = 0; i < all.length; i++) all[i](event, state, this);
    }

    /** Root motion between span[0] and span[1]. @param {AnimationState} state @param {ClipBinding} binding */
    #rootMotion(state, binding) {
        const clip = state.clip, track = clip.tracks[binding.rootTrack];
        const axes = /** @type {{axes: number[]}} */ (clip.rootMotion).axes;
        const a = this.scratch, b = this.scratch2, weight = state.weight * state.fade;
        SAMPLE_TIME[0] = this.span[0];
        SampleTrackAt(track, a, 0);
        SAMPLE_TIME[0] = this.span[1];
        SampleTrackAt(track, b, 0);
        for (let c = 0; c < 3 && c < track.size; c++) if (axes[c]) this.rootMotion[c] += (b[c] - a[c]) * weight;
    }

    /** Binds a clip's tracks to slots (once per clip). @param {AnimationClip} clip */
    #bindClip(clip) {
        let binding = this.clipBindings.get(clip);
        if (binding) return binding;
        binding = new ClipBinding(clip.tracks.length);
        let refSize = 0;
        clip.tracks.forEach((track, index) => {
            binding.refOffsets[index] = refSize;
            refSize += track.size;
            const resolved = this.bindings.Bind(track.property, track.size, track.type);
            if (!resolved) return;
            binding.slots[index] = this.#slot(resolved, track);
        });
        binding.refs = new Float32Array(refSize);
        clip.tracks.forEach((track, index) => { if (track.size) SampleInto(track, track.times[0] > 0 ? 0 : track.times[0], binding.refs, binding.refOffsets[index]); });
        if (clip.rootMotion) {
            binding.rootTrack = clip.TrackIndex(clip.rootMotion.property);
            if (binding.rootTrack >= 0) SampleInto(clip.tracks[binding.rootTrack], 0, binding.rootStart, 0);
        }
        this.clipBindings.set(clip, binding);
        const size = Math.max(...clip.tracks.map(track => track.size), 4);
        if (size > this.scratch.length) { this.scratch = new Float32Array(size); this.scratch2 = new Float32Array(size); }
        return binding;
    }

    /** The slot of a binding (made on first use; buffers grow). @param {AnimationBinding} binding @param {CompiledTrack} track */
    #slot(binding, track) {
        const existing = this.slots.indexOf(binding);
        if (existing >= 0) return existing;
        const slot = this.slots.length;
        const offset = this.slots.length ? this.offsets[slot - 1] + this.slots[slot - 1].size : 0;
        this.slots.push(binding);
        this.offsets.push(offset);
        const total = offset + binding.size;
        const grow = (/** @type {Float32Array} */ array, /** @type {number} */ length) => { const next = new Float32Array(length); next.set(array.subarray(0, Math.min(array.length, length))); return next; };
        this.rest = grow(this.rest, total);
        this.result = grow(this.result, total);
        this.layerValue = new Float32Array(total);
        this.layerWeight = new Float32Array(this.slots.length);
        this.discreteWeight = new Float32Array(this.slots.length);
        this.touched = new Uint8Array(this.slots.length);
        const quat = new Uint8Array(this.slots.length);
        quat.set(this.quat);
        quat[slot] = track.type === "quat" ? 1 : 0;
        this.quat = quat;
        this.discreteValue.push(undefined);
        this.discreteLast.push(undefined);
        const commitOf = new Int32Array(this.slots.length);
        commitOf.set(this.commitOf);
        let commit = -1;
        if (binding.Commit) {
            commit = this.commits.indexOf(binding.Commit);
            if (commit < 0) { this.commits.push(binding.Commit); commit = this.commits.length - 1; }
        }
        commitOf[slot] = commit;
        this.commitOf = commitOf;
        this.commitDirty = new Uint8Array(this.commits.length);
        if (binding.size) {
            if (!binding.Read(this.rest, offset)) SampleInto(track, track.times[0], this.rest, offset);
            if (track.type === "quat") QuatNormalize(this.rest, offset);
            for (let c = 0; c < binding.size; c++) this.result[offset + c] = this.rest[offset + c];
        }
        for (const layer of this.layers) if (layer.mask) this.#compileMask(layer);
        return slot;
    }

    /** Mask weight per slot for a layer. @param {AnimationLayer} layer */
    #compileMask(layer) {
        if (!layer.mask) { layer.maskWeights = null; return; }
        const spec = Array.isArray(layer.mask) ? { bones: layer.mask, properties: layer.mask, descendants: true } : layer.mask;
        const bones = new Set(spec.bones ?? []);
        if (spec.descendants !== false && bones.size) {
            const hierarchy = BoneHierarchy(this.target);
            let grew = true;
            while (grew) {
                grew = false;
                for (const bone of hierarchy) if (bone.parent !== null && bones.has(bone.parent) && !bones.has(bone.name)) { bones.add(bone.name); grew = true; }
            }
        }
        const properties = new Set(spec.properties ?? []);
        layer.maskWeights = new Float32Array(this.slots.length);
        this.slots.forEach((binding, slot) => {
            const bone = /^(?:bones|slots)\/(.+)\.[^.]+$/.exec(binding.property)?.[1];
            /** @type {Float32Array} */ (layer.maskWeights)[slot] = properties.has(binding.property) || (bone !== undefined && bones.has(bone)) ? 1 : 0;
        });
    }
}

/**
 * Bone names and parents of a target's skeleton: `BoneHierarchy()` on the target (2D skeletons)
 * or its glTF `SkeletalAnimator` pose.
 * @param {any} target @returns {{name: string, parent: string|null}[]}
 */
function BoneHierarchy(target) {
    if (typeof target?.BoneHierarchy === "function") return target.BoneHierarchy();
    if (typeof target?.skeleton3D?.BoneHierarchy === "function") return target.skeleton3D.BoneHierarchy();
    const animator = target?.pose ? target : target?.model?.animator ?? target?.animator ?? target?.skeletal ?? null;
    const pose = animator?.pose;
    if (!pose?.nodes) return [];
    return pose.nodes.map((/** @type {any} */ node, /** @type {number} */ index) => ({ name: node.name, parent: pose.parents[index] >= 0 ? pose.nodes[pose.parents[index]].name : null }));
}
