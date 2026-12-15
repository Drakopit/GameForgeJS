// @ts-check
import { Component } from "../Component.js";
import { SceneComponents } from "../Scene/SceneComponents.js";
import { AnimationClip } from "./AnimationClip.js";
import { AnimationMixer } from "./AnimationMixer.js";

/** Schema family of a sequence document. */
export const SEQUENCE_SCHEMA_FAMILY = "gameforge.sequence";
/** The sequence document version this runtime writes and reads. */
export const SEQUENCE_SCHEMA_VERSION = 1;
/** `gameforge.sequence/1`. */
export const SEQUENCE_SCHEMA = `${SEQUENCE_SCHEMA_FAMILY}/${SEQUENCE_SCHEMA_VERSION}`;
/** Track kinds of a sequence. */
export const SEQUENCE_TRACK_KINDS = Object.freeze(["activation", "transform", "property", "animation", "audio", "event", "camera"]);

/**
 * A timeline over several scene nodes (the cinematics asset): tracks bound to nodes by id, each
 * of one kind. Pure data; a `SequencePlayer` plays or scrubs it.
 *
 * ```json
 * { "schema": "gameforge.sequence/1", "name": "intro", "duration": 20,
 *   "tracks": [
 *     { "kind": "camera", "shots": [{ "start": 0, "camera": "cam_wide" }, { "start": 6, "camera": "cam_close" }] },
 *     { "kind": "transform", "target": "cam_close", "tracks": [{ "property": "position", "keys": [[6, [0, 2, 5]], [12, [0, 2, 3]]] }] },
 *     { "kind": "property", "target": "lamp", "tracks": [{ "property": "Light.intensity", "keys": [[0, 0], [2, 4]] }] },
 *     { "kind": "activation", "target": "door_fx", "ranges": [[4, 9]] },
 *     { "kind": "animation", "target": "hero", "clips": [{ "start": 0, "clip": "walk", "duration": 6, "blendOut": 0.5 },
 *                                                        { "start": 5.5, "clip": "wave", "blendIn": 0.5 }] },
 *     { "kind": "audio", "clips": [{ "start": 0, "clip": "theme", "mode": "music", "volume": 0.6 }] },
 *     { "kind": "event", "keys": [{ "at": 10, "name": "explode", "target": "barrel", "data": {} }] } ] }
 * ```
 *
 * - **camera**: `shots` (`{ start, camera, ...}`): the active shot at a time is the last one
 *   started; the player's `onCamera(target, shot, time)` follows that node each evaluation
 *   (`Level3D` points the level's camera along it).
 * - **transform** / **property**: `tracks` are clip tracks (see AnimationClip) on the node, keyed
 *   in sequence time (transform tracks use the transform paths; the two kinds differ for editors only).
 * - **activation**: `ranges` `[[start, end], …]`: the node is shown inside, hidden outside.
 * - **animation**: `clips` `{ start, clip, duration?, offset?, speed?, loop?, blendIn?, blendOut?, weight? }`:
 *   a clip of the node's `AnimationPlayer` (or inline clip JSON) sampled at
 *   `offset + (t − start) · speed`, weighted by its blend ramps (overlaps crossfade). Outside
 *   every clip the track holds the last ended clip's end pose (before the first: its start).
 * - **audio**: `clips` `{ start, clip, mode?: "sound"|"music", volume? }`: started when playback
 *   crosses `start` (never when scrubbing), stopped with the sequence.
 * - **event**: `keys` `{ at, name, target?, data? }`: sent once each time playback crosses `at`
 *   (to `On` listeners and the target node's `on` lists).
 *
 * Evaluating at a time is a pure function of that time for camera, transform, property,
 * activation and animation tracks: scrubbing is deterministic.
 */
export class Sequence {
    /** @param {Record<string, any>} json */
    constructor(json = {}) {
        if (!json || typeof json !== "object") throw new TypeError("Sequence: a sequence is an object.");
        if (json.schema !== undefined && json.schema !== "") {
            const match = /^(.+)\/(\d+)$/.exec(String(json.schema));
            if (!match || match[1] !== SEQUENCE_SCHEMA_FAMILY) throw new Error(`Sequence: "${json.schema}" is not a ${SEQUENCE_SCHEMA_FAMILY} document.`);
            if (Number(match[2]) > SEQUENCE_SCHEMA_VERSION) throw new Error(`Sequence: "${json.schema}" is newer than this runtime reads (${SEQUENCE_SCHEMA}).`);
        }
        this.json = structuredClone(json);
        delete this.json.schema;
        this.name = String(json.name ?? "");
        /** @type {Record<string, any>[]} */
        this.tracks = (Array.isArray(json.tracks) ? json.tracks : []).map((track, index) => {
            if (!SEQUENCE_TRACK_KINDS.includes(track?.kind)) throw new RangeError(`Sequence "${this.name}" track ${index}: kind must be one of ${SEQUENCE_TRACK_KINDS.join(", ")}.`);
            const where = `Sequence "${this.name}" track ${index}`;
            const out = { ...track, target: track.target ? String(track.target) : "" };
            if (track.kind === "transform" || track.kind === "property") out.clip = new AnimationClip({ name: `${where}`, tracks: track.tracks ?? [] });
            if (track.kind === "camera") out.shots = [...(track.shots ?? [])].sort((a, b) => a.start - b.start);
            if (track.kind === "event") out.keys = [...(track.keys ?? [])].filter(key => Number.isFinite(key?.at)).sort((a, b) => a.at - b.at);
            if (track.kind === "activation") out.ranges = (track.ranges ?? []).map(range => [Number(range[0]), Number(range[1])]);
            if (track.kind === "animation" || track.kind === "audio") out.clips = [...(track.clips ?? [])].sort((a, b) => a.start - b.start);
            return out;
        });
        const ends = this.tracks.flatMap(track => [
            ...(track.clip ? [track.clip.duration] : []),
            ...(track.keys ?? []).map(key => key.at),
            ...(track.ranges ?? []).map(range => range[1]),
            ...(track.shots ?? []).map(shot => shot.start),
            ...(track.kind === "animation" ? track.clips.map(clip => clip.start + (clip.duration ?? 0)) : []),
        ]);
        this.duration = Number.isFinite(json.duration) && json.duration > 0 ? json.duration : Math.max(0, ...ends);
        this.loop = Boolean(json.loop);
    }

    /** A sequence document (another family or a newer version throws). @param {Record<string, any>|Sequence} json */
    static FromJSON(json) {
        return json instanceof Sequence ? json : new Sequence(json);
    }

    /** The sequence as a `gameforge.sequence/1` document. */
    ToJSON() {
        return { schema: SEQUENCE_SCHEMA, ...structuredClone(this.json) };
    }

    /** Node ids the tracks bind (camera shots included). */
    Targets() {
        const ids = new Set();
        for (const track of this.tracks) {
            if (track.target) ids.add(track.target);
            for (const shot of track.shots ?? []) if (shot.camera) ids.add(String(shot.camera));
            for (const key of track.keys ?? []) if (key.target) ids.add(String(key.target));
        }
        return [...ids];
    }
}

/**
 * Plays a `Sequence`: the scene's `SequencePlayer` component, and the code-first player.
 * `Evaluate(t)` / `Seek(t)` set every stateful track at t (deterministic; no events, no
 * sound); playback (`Play`, `OnUpdate`) also sends the events and starts the audio it crosses.
 * `Skip()` jumps to the end (the final state, no events), when `skippable`.
 *
 * Bindings: a track's `target` (node id) becomes a runtime object through `node(id)` (the scene's
 * `target`), `resolve(id, component)` gives component objects (`Light.intensity` paths, the
 * `AnimationPlayer` whose clips an animation track plays), `Bind(id, object)` overrides one.
 *
 * @example
 * const player = new SequencePlayer({ sequence: "intro", playOnStart: true }, { node: id => objects[id] });
 * level.AddEntity(player);
 * player.On("explode", event => shake());
 * player.Seek(12.5); // scrub
 */
export class SequencePlayer extends Component {
    /**
     * @param {Record<string, any>} [settings] - `SequencePlayer` component values.
     * @param {{sequence?: Sequence|Record<string, any>|null, node?: ((id: string) => any)|null, resolve?: ((id: string, component: string) => any)|null,
     *   assets?: any, audio?: any, name?: string, onCamera?: ((target: any, shot: Record<string, any>, time: number) => void)|null}} [options]
     *   `sequence`: the document (default: `assets.jsons[settings.sequence]` when started).
     */
    constructor(settings = {}, { sequence = null, node = null, resolve = null, assets = null, audio = null, name = "", onCamera = null } = {}) {
        super();
        this.name = name;
        this.settings = SceneComponents.Resolve("SequencePlayer", settings);
        /** @type {Sequence|null} */
        this.sequence = sequence ? Sequence.FromJSON(sequence) : null;
        this.node = node;
        this.resolve = resolve;
        this.assets = assets;
        this.audio = audio;
        this.onCamera = onCamera;
        /** @type {any} */
        this.level = null;
        /** @type {any} Scene events (`SceneEvents`), set by SceneSystems. */
        this.sceneEvents = null;
        this.time = 0;
        this.playing = false;
        this.paused = false;
        /** @type {Map<string, any>} */
        this.bound = new Map();
        /** @type {Map<number, {mixer: AnimationMixer, clips: (AnimationClip|null)[], entries: {clip: AnimationClip, time: number, weight: number}[]}>} */
        this.animation = new Map();
        /** @type {Map<number, AnimationMixer>} */
        this.mixers = new Map();
        /** Playing audio handles. @type {{stop: () => void}[]} */
        this.sounds = [];
        /** @type {Map<string, Function[]>} */
        this.listeners = new Map();
        /** The camera shot last applied (null: none). @type {Record<string, any>|null} */
        this.shot = null;
    }

    /** The sequence (loaded from `assets.jsons[settings.sequence]` on first use). */
    Sequence() {
        if (this.sequence) return this.sequence;
        const name = this.settings.sequence;
        const assets = this.assets ?? this.level?.context?.assets ?? null;
        const json = name ? assets?.jsons?.[name] : null;
        if (!json) return null;
        this.sequence = Sequence.FromJSON(json);
        return this.sequence;
    }

    /** Uses `object` for a node id (instead of `node(id)`). @param {string} id @param {any} object */
    Bind(id, object) {
        this.bound.set(id, object);
        this.animation.clear();
        this.mixers.clear();
        return this;
    }

    /** @param {string} id */
    Target(id) {
        if (this.bound.has(id)) return this.bound.get(id);
        const object = this.node?.(id) ?? null;
        this.bound.set(id, object);
        return object;
    }

    /** Listens to sequence events by name ("*": all, "finish"). @param {string} name @param {Function} listener */
    On(name, listener) {
        const list = this.listeners.get(name) ?? [];
        list.push(listener);
        this.listeners.set(name, list);
        return () => { const index = list.indexOf(listener); if (index >= 0) list.splice(index, 1); };
    }

    /** @param {string} name @param {any} detail */
    Send(name, detail) {
        for (const listener of this.listeners.get(name) ?? []) listener(detail, this);
        if (name !== "finish") for (const listener of this.listeners.get("*") ?? []) listener(detail, this);
    }

    OnStart() {
        if (this.settings.playOnStart) this.Play();
    }

    /** Plays from `time` (default: the start). */
    Play(time = 0) {
        const sequence = this.Sequence();
        if (!sequence) return false;
        this.StopSounds();
        this.playing = true;
        this.paused = false;
        this.time = Math.max(0, Math.min(sequence.duration, time));
        this.Evaluate(this.time);
        this.#cross(this.time, this.time, true);
        return true;
    }

    Pause() { this.paused = true; this.StopSounds(); }
    Resume() { if (this.playing) this.paused = false; }

    /** Stops playback where it is (sounds stop). */
    Stop() {
        if (!this.playing) return;
        this.playing = false;
        this.StopSounds();
        this.Send("finish", { reason: "stopped", time: this.time });
    }

    /** Jumps to the end: the final state, no events (only when `skippable`). */
    Skip() {
        const sequence = this.Sequence();
        if (!sequence || !this.playing || !this.settings.skippable) return false;
        this.time = sequence.duration;
        this.Evaluate(this.time);
        this.playing = false;
        this.StopSounds();
        this.Send("finish", { reason: "skipped", time: this.time });
        return true;
    }

    /** Scrubs to `time`: evaluates there, sends nothing and plays no sound. @param {number} time */
    Seek(time) {
        const sequence = this.Sequence();
        if (!sequence) return;
        this.StopSounds();
        this.time = Math.max(0, Math.min(sequence.duration, time));
        this.Evaluate(this.time);
    }

    /** @param {number} dt */
    OnUpdate(dt) {
        if (!this.playing || this.paused || !Number.isFinite(dt) || dt < 0) return;
        const sequence = this.Sequence();
        if (!sequence) return;
        let previous = this.time;
        let next = previous + dt * this.settings.speed;
        const loop = this.settings.loop || sequence.loop;
        if (next >= sequence.duration && loop && sequence.duration > 0) {
            this.#cross(previous, sequence.duration, false);
            this.StopSounds();
            next %= sequence.duration;
            previous = 0;
            this.#cross(0, 0, true);
        }
        next = Math.min(next, sequence.duration);
        this.time = next;
        this.Evaluate(next);
        this.#cross(previous, next, false);
        if (!loop && next >= sequence.duration && this.playing) {
            this.playing = false;
            this.StopSounds();
            this.Send("finish", { reason: "completed", time: next });
        }
    }

    /**
     * Sets every stateful track (camera, transform, property, activation, animation) at `time`.
     * @param {number} time
     */
    Evaluate(time) {
        const sequence = this.Sequence();
        if (!sequence) return;
        for (let index = 0; index < sequence.tracks.length; index++) {
            const track = sequence.tracks[index];
            switch (track.kind) {
                case "transform":
                case "property": {
                    const mixer = this.#mixer(index, track.target);
                    if (!mixer) break;
                    if (!mixer.Layer(0)?.states.length) mixer.SetStates(0, [{ clip: track.clip, time: 0, weight: 1 }]);
                    /** @type {any} */ (mixer.Layer(0)).states[0].time = time;
                    mixer.Evaluate();
                    break;
                }
                case "activation": {
                    const target = this.Target(track.target);
                    if (target) SetActive(target, track.ranges.some(range => time >= range[0] && time < range[1]));
                    break;
                }
                case "animation": this.#animation(index, track, time); break;
                case "camera": {
                    let shot = null;
                    for (const item of track.shots) if (item.start <= time) shot = item;
                    this.shot = shot;
                    if (shot) {
                        const target = this.Target(String(shot.camera));
                        if (target) this.onCamera?.(target, shot, time);
                    }
                    break;
                }
                default: break;
            }
        }
    }

    /** @param {number} index @param {string} id */
    #mixer(index, id) {
        let mixer = this.mixers.get(index);
        if (mixer) return mixer;
        const target = this.Target(id);
        if (!target) return null;
        mixer = new AnimationMixer(target, { resolve: component => this.resolve?.(id, component) ?? null });
        this.mixers.set(index, mixer);
        return mixer;
    }

    /** @param {number} index @param {Record<string, any>} track @param {number} time */
    #animation(index, track, time) {
        let state = this.animation.get(index);
        if (!state) {
            const mixer = this.#mixer(index, track.target);
            if (!mixer) return;
            const player = this.resolve?.(track.target, "AnimationPlayer") ?? null;
            const clips = track.clips.map(/** @param {any} item */ item => {
                if (item.clip && typeof item.clip === "object") return new AnimationClip(item.clip);
                return player?.GetClip?.(String(item.clip)) ?? null;
            });
            state = { mixer, clips, entries: [] };
            this.animation.set(index, state);
        }
        const entries = state.entries;
        entries.length = 0;
        for (let i = 0; i < track.clips.length; i++) {
            const item = track.clips[i], clip = state.clips[i];
            if (!clip) continue;
            const length = Number.isFinite(item.duration) ? item.duration : clip.duration / (Math.abs(item.speed ?? 1) || 1);
            const local = time - item.start;
            if (local < 0 || local > length) continue;
            const blendIn = item.blendIn ?? 0, blendOut = item.blendOut ?? 0;
            let weight = item.weight ?? 1;
            if (blendIn > 0 && local < blendIn) weight *= local / blendIn;
            if (blendOut > 0 && local > length - blendOut) weight *= (length - local) / blendOut;
            let clipTime = (item.offset ?? 0) + local * (item.speed ?? 1);
            const loop = item.loop ?? clip.loop;
            if (loop && clip.duration > 0) clipTime = ((clipTime % clip.duration) + clip.duration) % clip.duration;
            else clipTime = Math.max(0, Math.min(clip.duration, clipTime));
            entries.push({ clip, time: clipTime, weight });
        }
        if (!entries.length) {
            // Between and around clips the track holds: the last clip that ended (its end pose),
            // else the first one's start; the pose depends on the time only.
            let hold = -1;
            for (let i = 0; i < track.clips.length; i++) if (state.clips[i] && track.clips[i].start <= time) hold = i;
            if (hold < 0) hold = state.clips.findIndex(Boolean);
            const clip = hold >= 0 ? state.clips[hold] : null;
            if (clip) {
                const item = track.clips[hold];
                const end = Number.isFinite(item.duration) ? (item.offset ?? 0) + item.duration * (item.speed ?? 1) : clip.duration;
                const after = time >= item.start;
                const local = after ? end : item.offset ?? 0;
                const loop = item.loop ?? clip.loop;
                const clipTime = loop && clip.duration > 0 && local !== clip.duration ? ((local % clip.duration) + clip.duration) % clip.duration : Math.max(0, Math.min(clip.duration, local));
                entries.push({ clip, time: clipTime, weight: item.weight ?? 1 });
            }
        }
        state.mixer.SetStates(0, entries);
        state.mixer.Evaluate();
    }

    /**
     * Sends the event keys and starts the audio clips between `from` and `to`: (from, to], or
     * [from, from] with `start`.
     * @param {number} from @param {number} to @param {boolean} start
     */
    #cross(from, to, start) {
        const sequence = this.Sequence();
        if (!sequence) return;
        const inside = (/** @type {number} */ at) => start ? at === from : at > from && at <= to;
        for (const track of sequence.tracks) {
            if (track.kind === "event") {
                for (const key of track.keys) {
                    if (!inside(key.at)) continue;
                    const detail = { at: key.at, name: key.name, target: key.target ?? track.target ?? "", data: key.data ?? null };
                    this.Send(key.name, detail);
                    if (detail.target) this.sceneEvents?.Emit?.(detail.target, key.name, { data: detail.data, sequence: sequence.name });
                }
            } else if (track.kind === "audio") {
                for (const clip of track.clips) if (inside(clip.start)) this.#sound(clip);
            }
        }
    }

    /** @param {Record<string, any>} clip */
    #sound(clip) {
        const audio = this.audio ?? this.level?.context?.services?.get?.("audio") ?? null;
        if (!audio) return;
        if (clip.mode === "music") {
            const handle = audio.PlayMusic?.(clip.clip, { volume: clip.volume ?? 0.5, fade: clip.fade ?? 0, loop: Boolean(clip.loop) });
            if (handle) this.sounds.push({ stop: () => audio.StopMusic?.({ fade: clip.fadeOut ?? 0 }) });
        } else {
            const handle = audio.PlaySound?.(clip.clip, { volume: clip.volume ?? 1, loop: Boolean(clip.loop), force: true });
            if (handle) this.sounds.push({ stop: () => handle.Stop() });
        }
    }

    /** Stops the sounds this player started. */
    StopSounds() {
        for (const sound of this.sounds.splice(0)) sound.stop();
    }

    OnDestroy() {
        super.OnDestroy();
        this.playing = false;
        this.StopSounds();
        this.listeners.clear();
    }
}

/**
 * Shows or hides a node's runtime object: `SetActive`, the meshes' `visible`, or `active` /
 * `visible` fields.
 * @param {any} target @param {boolean} active
 */
export function SetActive(target, active) {
    if (typeof target.SetActive === "function") { target.SetActive(active); return; }
    if (Array.isArray(target.meshes)) { for (const mesh of target.meshes) mesh.visible = active; return; }
    if ("visible" in target || target.material) { target.visible = active; return; }
    target.active = active;
}

