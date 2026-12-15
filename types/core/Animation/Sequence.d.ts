/**
 * An ease curve at `x` (0..1, clamped): "linear", "smooth" (smoothstep), "easeIn" / "easeOut"
 * (quadratic), "easeInOut" (cubic), "step" (0 until 1). An unknown name is "smooth".
 * @param {string} name
 * @param {number} x
 * @returns {number}
 */
export function SequenceEase(name: string, x: number): number;
/**
 * The oldest `gameforge.sequence` version that holds a document: 2 with an overlay track, 1 otherwise.
 * @param {Record<string, any>} json
 * @returns {number}
 */
export function SequenceVersion(json: Record<string, any>): number;
/**
 * Shows or hides a node's runtime object: `SetActive`, the meshes' `visible`, or `active` /
 * `visible` fields.
 * @param {any} target @param {boolean} active
 */
export function SetActive(target: any, active: boolean): void;
/** Schema family of a sequence document. */
export const SEQUENCE_SCHEMA_FAMILY: "gameforge.sequence";
/**
 * The newest sequence document version this runtime reads and writes. CIN-02 added the screen
 * overlay tracks (`letterbox`, `fade`, `subtitle`) in version 2; `ToJSON` writes the oldest version
 * that holds the document (see `SequenceVersion`), so a sequence without overlays stays a
 * `gameforge.sequence/1` document, byte for byte, and an older runtime reads it.
 */
export const SEQUENCE_SCHEMA_VERSION: 2;
/** `gameforge.sequence/2`: the newest schema (a document without overlay tracks is written as `/1`). */
export const SEQUENCE_SCHEMA: "gameforge.sequence/2";
/** CIN-02: the screen overlay track kinds (version 2). */
export const SEQUENCE_OVERLAY_KINDS: readonly string[];
/** Track kinds of a sequence. */
export const SEQUENCE_TRACK_KINDS: readonly string[];
/** CIN-02: the ease curves of camera blends and overlay keys. */
export const SEQUENCE_EASES: readonly string[];
/** Aspect ratio a `letterbox` track frames by default (anamorphic scope). */
export const LETTERBOX_ASPECT: 2.39;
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
 * - **camera**: `shots` (`{ start, camera, fov?, blend?, ease? }`; a shot without `fov` keeps the
 *   latest earlier shot's): the active shot at a time is
 *   the last one started; the player's `onCamera(target, shot, time, layers)` follows that node
 *   each evaluation (`Level3D` points the level's camera along it). CIN-02: a shot with `blend`
 *   (seconds) eases from the camera before it over that long from its `start` (`ease`, one of
 *   SEQUENCE_EASES, default "smooth") instead of cutting: `layers` lists the shots still blending
 *   at that time, oldest first (`{ target, shot, weight }`, the first one's weight 1), and the pose
 *   is the oldest one's, mixed in turn towards each later one by its weight (position, direction
 *   and field of view). A blend that starts while the previous one runs blends from that running
 *   blend, so the camera never jumps. A shot without `blend` cuts.
 * - **letterbox** (CIN-02, version 2): `keys` `[{ at, value, ease? }]` (or `[[at, value], …]`):
 *   how far the bars are in (0 none, 1 the frame cropped to `aspect`, default 2.39), `color`
 *   (default black).
 * - **fade** (version 2): `keys` `[{ at, value, color?, ease? }]`: a full-screen colour
 *   (`color`, default black, or per key) at opacity `value`, for fades to / from a colour.
 * - **subtitle** (version 2): `cues` `[{ start, end, text, speaker?, fade? }]`: the caption
 *   shown from `start` to `end` (the latest started wins), fading in and out over `fade` seconds
 *   (default 0.15); `style` `{ size?, color?, speakerColor?, background?, position?: "bottom"|"top", margin? }`.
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
 * Evaluating at a time is a pure function of that time for camera (blends included), transform,
 * property, activation, animation and overlay tracks: scrubbing is deterministic.
 *
 * The overlay tracks evaluate into `SequencePlayer.overlay` (see UI/SequenceOverlay.js), which the
 * player draws on the level's UI screen (`overlays` setting) and an editor's preview can draw with
 * `DrawSequenceOverlay`.
 */
export class Sequence {
    /** A sequence document (another family or a newer version throws). @param {Record<string, any>|Sequence} json */
    static FromJSON(json: Record<string, any> | Sequence): Sequence;
    /** @param {Record<string, any>} json */
    constructor(json?: Record<string, any>);
    json: Record<string, any>;
    name: string;
    /** @type {Record<string, any>[]} */
    tracks: Record<string, any>[];
    duration: any;
    loop: boolean;
    /** The sequence as a `gameforge.sequence` document of the oldest version that holds it (`/1` without overlay tracks, `/2` with). */
    ToJSON(): {
        schema: string;
    };
    /** Node ids the tracks bind (camera shots included). */
    Targets(): any[];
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
     *   assets?: any, audio?: any, name?: string, onCamera?: ((target: any, shot: Record<string, any>, time: number, layers: {target: any, shot: Record<string, any>, weight: number}[]) => void)|null}} [options]
     *   `sequence`: the document (default: `assets.jsons[settings.sequence]` when started).
     */
    constructor(settings?: Record<string, any>, { sequence, node, resolve, assets, audio, name, onCamera }?: {
        sequence?: Sequence | Record<string, any> | null;
        node?: ((id: string) => any) | null;
        resolve?: ((id: string, component: string) => any) | null;
        assets?: any;
        audio?: any;
        name?: string;
        onCamera?: ((target: any, shot: Record<string, any>, time: number, layers: {
            target: any;
            shot: Record<string, any>;
            weight: number;
        }[]) => void) | null;
    });
    name: string;
    settings: any;
    /** @type {Sequence|null} */
    sequence: Sequence | null;
    node: (id: string) => any;
    resolve: (id: string, component: string) => any;
    assets: any;
    audio: any;
    onCamera: (target: any, shot: Record<string, any>, time: number, layers: {
        target: any;
        shot: Record<string, any>;
        weight: number;
    }[]) => void;
    /** @type {any} */
    level: any;
    /** @type {any} Scene events (`SceneEvents`), set by SceneSystems. */
    sceneEvents: any;
    time: number;
    playing: boolean;
    paused: boolean;
    /** @type {Map<string, any>} */
    bound: Map<string, any>;
    /** @type {Map<number, {mixer: AnimationMixer, clips: (AnimationClip|null)[], entries: {clip: AnimationClip, time: number, weight: number}[]}>} */
    animation: Map<number, {
        mixer: AnimationMixer;
        clips: (AnimationClip | null)[];
        entries: {
            clip: AnimationClip;
            time: number;
            weight: number;
        }[];
    }>;
    /** @type {Map<number, AnimationMixer>} */
    mixers: Map<number, AnimationMixer>;
    /** Playing audio handles. @type {{stop: () => void}[]} */
    sounds: {
        stop: () => void;
    }[];
    /** @type {Map<string, Function[]>} */
    listeners: Map<string, Function[]>;
    /** The camera shot last applied (null: none). @type {Record<string, any>|null} */
    shot: Record<string, any> | null;
    /**
     * CIN-02: the camera layers of the last evaluation, oldest first: one entry while a shot
     * holds, more while shots blend (see the `camera` track).
     * @type {{target: any, shot: Record<string, any>, weight: number}[]}
     */
    cameraLayers: {
        target: any;
        shot: Record<string, any>;
        weight: number;
    }[];
    /** CIN-02: the overlay tracks at the last evaluation (see UI/SequenceOverlay.js). */
    overlay: SequenceOverlayState;
    /** @type {{target: any, shot: Record<string, any>, weight: number}[]} */
    layerPool: {
        target: any;
        shot: Record<string, any>;
        weight: number;
    }[];
    sample: number[];
    /** The sequence (loaded from `assets.jsons[settings.sequence]` on first use). */
    Sequence(): Sequence;
    /** Uses `object` for a node id (instead of `node(id)`). @param {string} id @param {any} object */
    Bind(id: string, object: any): this;
    /** @param {string} id */
    Target(id: string): any;
    /** Listens to sequence events by name ("*": all, "finish"). @param {string} name @param {Function} listener */
    On(name: string, listener: Function): () => void;
    /** @param {string} name @param {any} detail */
    Send(name: string, detail: any): void;
    /** Plays from `time` (default: the start). */
    Play(time?: number): boolean;
    Pause(): void;
    Resume(): void;
    /** Stops playback where it is (sounds stop). */
    Stop(): void;
    /** Jumps to the end: the final state, no events (only when `skippable`). */
    Skip(): boolean;
    /** Scrubs to `time`: evaluates there, sends nothing and plays no sound. @param {number} time */
    Seek(time: number): void;
    /** @param {number} dt */
    OnUpdate(dt: number): void;
    /**
     * Sets every stateful track (camera, transform, property, activation, animation) at `time`.
     * @param {number} time
     */
    Evaluate(time: number): void;
    /** CIN-02: draws the overlay tracks on the level's UI screen (setting `overlays`), when any shows. */
    OnGUI(): void;
    /** Stops the sounds this player started. */
    StopSounds(): void;
    #private;
}
import { Component } from "../Component.js";
import { AnimationMixer } from "./AnimationMixer.js";
import { AnimationClip } from "./AnimationClip.js";
import { SequenceOverlayState } from "../UI/SequenceOverlay.js";
