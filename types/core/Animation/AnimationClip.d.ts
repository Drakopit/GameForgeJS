/**
 * Normalizes and compiles one JSON track.
 * @param {Record<string, any>} track @param {string} where
 * @returns {CompiledTrack}
 */
export function CompileTrack(track: Record<string, any>, where?: string): CompiledTrack;
/** Index of the last key at or before `time` (0 before the first). @param {Float64Array} times @param {number} time */
export function KeyIndex(times: Float64Array, time: number): number;
/**
 * Samples a numeric track into `out[offset…]` (`track.size` numbers). No allocation besides the
 * boxed `time` argument; players use `SampleTrackAt`.
 * @param {CompiledTrack} track @param {number} time @param {{[i:number]:number}} out @param {number} offset
 */
export function SampleInto(track: CompiledTrack, time: number, out: {
    [i: number]: number;
}, offset: number): void;
/**
 * Samples a numeric track at `SAMPLE_TIME[0]` into `out[offset…]`: no allocation (no double
 * crosses a call boundary).
 * @param {CompiledTrack} track @param {{[i:number]:number}} out @param {number} offset
 */
export function SampleTrackAt(track: CompiledTrack, out: {
    [i: number]: number;
}, offset: number): void;
/** The value of a discrete / trigger track at `time` (the last key at or before it; the first before it). @param {CompiledTrack} track @param {number} time */
export function SampleDiscrete(track: CompiledTrack, time: number): any;
/** `SampleDiscrete` at `SAMPLE_TIME[0]`. @param {CompiledTrack} track */
export function SampleDiscreteAt(track: CompiledTrack): any;
/**
 * A plain track's value at `time` (`{ property?, keys, interpolation?, type? }`): numbers and
 * number lists interpolate, other values step. Compiles the track once (cached per object).
 * @param {{keys: any[], interpolation?: string, property?: string, type?: string}} track @param {number} time
 */
export function SampleTrack(track: {
    keys: any[];
    interpolation?: string;
    property?: string;
    type?: string;
}, time: number): any;
/** Schema family of a standalone clip document (`{ "schema": "gameforge.anim-clip/1", ... }`). */
export const ANIMATION_CLIP_SCHEMA_FAMILY: "gameforge.anim-clip";
/** The clip document version this runtime writes and reads. */
export const ANIMATION_CLIP_SCHEMA_VERSION: 1;
/** `gameforge.anim-clip/1`. */
export const ANIMATION_CLIP_SCHEMA: "gameforge.anim-clip/1";
/** Interpolation of the segment that starts at a key. */
export const INTERPOLATIONS: readonly string[];
/** Value types of a track. */
export const TRACK_TYPES: readonly string[];
/** Loop modes (`loop`): false (once, holds the last frame), true (wraps), "pingpong". */
export const LOOP_MODES: readonly (string | boolean)[];
/**
 * A compiled track: times and values in typed arrays, one interpolation code per key (the
 * segment that starts there), resolved bezier handles. Numeric tracks sample into a caller's
 * buffer without allocating (`SampleInto`); discrete and trigger tracks hold any JSON value.
 * @typedef {Object} CompiledTrack
 * @property {string} property - Property path (see AnimationBindings).
 * @property {string} type - One of TRACK_TYPES.
 * @property {number} size - Components per key (0 for discrete / trigger tracks).
 * @property {Float64Array} times
 * @property {Float32Array} values - `times.length * size` numbers (empty for discrete / trigger).
 * @property {any[]} discrete - Key values of a discrete / trigger track (empty otherwise).
 * @property {Uint8Array} interp - Interpolation code per key.
 * @property {Float32Array|null} handles - Per key `[outDt, outDv…, inDt, inDv…]` (bezier tracks).
 */
/**
 * A keyframe animation clip: tracks over property paths of a node or component, events and
 * markers on the timeline, loop mode, speed and blend times. The same clip plays in 2D and 3D:
 * only the property paths differ (see `AnimationBindings`).
 *
 * JSON (a clip document carries `"schema": "gameforge.anim-clip/1"`; a clip inline in an
 * `AnimationPlayer` may omit it):
 *
 * ```json
 * { "schema": "gameforge.anim-clip/1", "name": "door_open", "duration": 1.2, "loop": false,
 *   "speed": 1, "blendIn": 0.1, "blendOut": 0.1, "additive": false,
 *   "tracks": [
 *     { "property": "position", "keys": [[0, [0, 0, 0]], [1.2, [0, 3, 0]]], "interpolation": "smooth" },
 *     { "property": "Light.intensity", "keys": [{ "t": 0, "v": 0, "interp": "bezier", "out": [0.3, 0] },
 *                                              { "t": 1.2, "v": 5, "in": [-0.3, 0] }] },
 *     { "property": "bones/Head.rotation", "type": "quat", "keys": [[0, [0, 0, 0, 1]], [1.2, [0, 0.38, 0, 0.92]]] },
 *     { "property": "clip", "keys": [[0, "Open"]] } ],
 *   "events": [{ "at": 0.6, "name": "creak", "data": { "volume": 0.8 } }],
 *   "markers": [{ "at": 1.0, "name": "fully_open" }],
 *   "rootMotion": null }
 * ```
 *
 * - **keys**: `[t, value]`, `[t, value, interp]` or `{ t, v, interp, in, out }`. `interp`
 *   (default: the track's `interpolation`, itself "linear" by default) shapes the segment that
 *   starts at the key: `step`, `linear` (quaternions: slerp), `smooth` (smoothstep timing) or
 *   `bezier` (cubic in time and value: `out` is the handle after the key, `[dt, dv…]` with
 *   dt ≥ 0, `in` the handle before it, dt ≤ 0, one dv per component; missing handles are automatic,
 *   Catmull-Rom slopes at a third of each segment). Quaternion bezier segments are cubic per
 *   component, then normalized (glTF's CUBICSPLINE rule).
 * - **type**: inferred from the values (number, vec2, vec3, vec4, `color` for `*color`
 *   properties, `quat` for 4-component `*rotation`, `array` for longer lists, `discrete` for
 *   strings / booleans / objects, `trigger` for the `clip` property) or given. Discrete tracks hold
 *   the last key; trigger tracks act when a key is crossed (`clip`: plays the target's sprite or
 *   skeletal clip).
 * - **loop**: false (play once, hold the last frame), true or "pingpong". **speed** multiplies the
 *   player's speed. **blendIn** / **blendOut**: default crossfade seconds when the clip starts /
 *   is replaced. **additive**: the clip is added to what lies under it, relative to its first frame.
 * - **events**: `{ at, name, data? }`, sent once each time playback crosses `at` (loops included);
 *   **markers** `{ at, name }` are named times (`MarkerTime`), never sent.
 * - **rootMotion**: `{ property, axes }` (axes: letters of "xyz", default "xz"): the track's motion
 *   on those axes is taken out of the pose and given to the player as a delta per update.
 *
 * @example
 * const clip = new AnimationClip({ name: "bob", loop: true, tracks: [{ property: "position", keys: [[0, [0, 0, 0]], [1, [0, 1, 0]], [2, [0, 0, 0]]] }] });
 * const out = new Float32Array(3);
 * clip.SampleInto(0, 0.5, out); // [0, 0.5, 0]
 */
export class AnimationClip {
    /**
     * A clip document (checks the schema: another family, or a newer version, throws).
     * @param {Record<string, any>|AnimationClip} json
     */
    static FromJSON(json: Record<string, any> | AnimationClip): AnimationClip;
    /**
     * A clip from a glTF animation (`ModelLoader` asset: `nodes`, `animations` with `channels`
     * and `samplers`): one track per channel, `bones/<node name>.translation|rotation|scale`
     * (`quat` rotations) and `morph/<node name>` (morph weights, `array`). LINEAR, STEP and
     * CUBICSPLINE samplers (CUBICSPLINE becomes bezier keys with the glTF tangents). Plays in an
     * `AnimationMixer` whose target has a `SkeletalAnimator` (the model's pose).
     * @param {{nodes: any[], animations: any[]}} asset @param {string} name - glTF animation name.
     * @param {{name?: string, loop?: boolean|"pingpong", rootMotion?: any}} [options]
     */
    static FromGltf(asset: {
        nodes: any[];
        animations: any[];
    }, name: string, { name: clipName, loop, rootMotion }?: {
        name?: string;
        loop?: boolean | "pingpong";
        rootMotion?: any;
    }): AnimationClip;
    /** @param {Record<string, any>} json - A clip (document or inline). */
    constructor(json?: Record<string, any>);
    name: string;
    /** @type {CompiledTrack[]} */
    tracks: CompiledTrack[];
    /** @type {{at: number, name: string, data?: any}[]} */
    events: {
        at: number;
        name: string;
        data?: any;
    }[];
    /** @type {{at: number, name: string}[]} */
    markers: {
        at: number;
        name: string;
    }[];
    /** Length in seconds. */
    duration: any;
    /** @type {boolean|"pingpong"} */
    loop: boolean | "pingpong";
    speed: any;
    blendIn: any;
    blendOut: any;
    additive: boolean;
    /** @type {{property: string, axes: [number, number, number]}|null} */
    rootMotion: {
        property: string;
        axes: [number, number, number];
    } | null;
    /** @type {Record<string, any>} The source JSON (deep copy), what `ToJSON` returns. */
    json: Record<string, any>;
    /** The clip as a `gameforge.anim-clip/1` document. */
    ToJSON(): {
        schema: string;
    };
    /** Index of the track animating `property`, or -1. @param {string} property */
    TrackIndex(property: string): number;
    /** Time of a marker by name, or null. @param {string} name */
    MarkerTime(name: string): number;
    /**
     * Samples a numeric track at `time` into `out[offset…]` (no allocation).
     * @param {number} index - Track index. @param {number} time - Seconds (clamped to the keys).
     * @param {{[i:number]:number}} out @param {number} [offset]
     */
    SampleInto(index: number, time: number, out: {
        [i: number]: number;
    }, offset?: number): {
        [i: number]: number;
    };
    /**
     * A track's value at `time`: a number, an array of numbers, or a discrete value. Allocates;
     * players sample with `SampleInto`.
     * @param {number|string} track - Index or property path. @param {number} time
     */
    Sample(track: number | string, time: number): any;
    /**
     * Retargeting basics: the same clip for another skeleton whose bones have other names (and
     * possibly another size). Bone tracks (`bones/<name>.*`) are renamed through `map`; bones
     * missing from the map keep their name unless `dropUnmapped`. Translation tracks are kept,
     * scaled (`translation: number`, e.g. the target's leg length over the source's) or dropped
     * (`"drop"`; except the root-motion track). Rotations are copied as they are: the two skeletons
     * must share their rest orientations (same bind pose axes); no pose-space correction is made.
     * @param {Record<string, string>|((bone: string) => string|null)} map
     * @param {{translation?: "keep"|"drop"|number, dropUnmapped?: boolean, name?: string}} [options]
     */
    Retarget(map: Record<string, string> | ((bone: string) => string | null), { translation, dropUnmapped, name }?: {
        translation?: "keep" | "drop" | number;
        dropUnmapped?: boolean;
        name?: string;
    }): AnimationClip;
}
/** The time `SampleTrackAt` and `KeyIndexAt` read (see AnimationMath.REG). */
export const SAMPLE_TIME: Float64Array<ArrayBuffer>;
/**
 * A compiled track: times and values in typed arrays, one interpolation code per key (the
 * segment that starts there), resolved bezier handles. Numeric tracks sample into a caller's
 * buffer without allocating (`SampleInto`); discrete and trigger tracks hold any JSON value.
 */
export type CompiledTrack = {
    /**
     * - Property path (see AnimationBindings).
     */
    property: string;
    /**
     * - One of TRACK_TYPES.
     */
    type: string;
    /**
     * - Components per key (0 for discrete / trigger tracks).
     */
    size: number;
    times: Float64Array;
    /**
     * - `times.length * size` numbers (empty for discrete / trigger).
     */
    values: Float32Array;
    /**
     * - Key values of a discrete / trigger track (empty otherwise).
     */
    discrete: any[];
    /**
     * - Interpolation code per key.
     */
    interp: Uint8Array;
    /**
     * - Per key `[outDt, outDv…, inDt, inDv…]` (bezier tracks).
     */
    handles: Float32Array | null;
};
