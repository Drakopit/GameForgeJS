// @ts-check
import { BezierSolveReg, REG, SlerpReg } from "./AnimationMath.js";

/** Schema family of a standalone clip document (`{ "schema": "gameforge.anim-clip/1", ... }`). */
export const ANIMATION_CLIP_SCHEMA_FAMILY = "gameforge.anim-clip";
/** The clip document version this runtime writes and reads. */
export const ANIMATION_CLIP_SCHEMA_VERSION = 1;
/** `gameforge.anim-clip/1`. */
export const ANIMATION_CLIP_SCHEMA = `${ANIMATION_CLIP_SCHEMA_FAMILY}/${ANIMATION_CLIP_SCHEMA_VERSION}`;

/** Interpolation of the segment that starts at a key. */
export const INTERPOLATIONS = Object.freeze(["step", "linear", "smooth", "bezier"]);
/** Value types of a track. */
export const TRACK_TYPES = Object.freeze(["number", "vec2", "vec3", "vec4", "color", "quat", "array", "discrete", "trigger"]);
/** Loop modes (`loop`): false (once, holds the last frame), true (wraps), "pingpong". */
export const LOOP_MODES = Object.freeze([false, true, "pingpong"]);

const STEP = 0, LINEAR = 1, SMOOTH = 2, BEZIER = 3;
const SIZES = { number: 1, vec2: 2, vec3: 3, vec4: 4, color: 4, quat: 4 };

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
    /** @param {Record<string, any>} json - A clip (document or inline). */
    constructor(json = {}) {
        if (!json || typeof json !== "object" || Array.isArray(json)) throw new TypeError("AnimationClip: a clip is an object.");
        CheckSchema(json.schema);
        this.name = String(json.name ?? "");
        const where = `clip "${this.name}"`;
        /** @type {CompiledTrack[]} */
        this.tracks = (Array.isArray(json.tracks) ? json.tracks : []).map((track, index) => CompileTrack(track, `${where} track ${index}`));
        /** @type {{at: number, name: string, data?: any}[]} */
        this.events = (Array.isArray(json.events) ? json.events : []).map((event, index) => {
            if (!Number.isFinite(event?.at) || typeof event?.name !== "string") throw new TypeError(`${where} event ${index}: { at: number, name: string }.`);
            return event.data === undefined ? { at: event.at, name: event.name } : { at: event.at, name: event.name, data: event.data };
        }).sort((a, b) => a.at - b.at);
        /** @type {{at: number, name: string}[]} */
        this.markers = (Array.isArray(json.markers) ? json.markers : []).filter(marker => Number.isFinite(marker?.at)).map(marker => ({ at: marker.at, name: String(marker.name ?? "") })).sort((a, b) => a.at - b.at);
        const longest = Math.max(0, ...this.tracks.map(track => track.times[track.times.length - 1] ?? 0), ...this.events.map(event => event.at));
        /** Length in seconds. */
        this.duration = Number.isFinite(json.duration) && json.duration > 0 ? json.duration : longest;
        /** @type {boolean|"pingpong"} */
        this.loop = json.loop === "pingpong" ? "pingpong" : Boolean(json.loop);
        this.speed = Number.isFinite(json.speed) ? json.speed : 1;
        this.blendIn = Number.isFinite(json.blendIn) && json.blendIn > 0 ? json.blendIn : 0;
        this.blendOut = Number.isFinite(json.blendOut) && json.blendOut > 0 ? json.blendOut : 0;
        this.additive = Boolean(json.additive);
        /** @type {{property: string, axes: [number, number, number]}|null} */
        this.rootMotion = null;
        if (json.rootMotion && typeof json.rootMotion === "object") {
            const axes = String(json.rootMotion.axes ?? "xz");
            this.rootMotion = { property: String(json.rootMotion.property ?? "position"), axes: [axes.includes("x") ? 1 : 0, axes.includes("y") ? 1 : 0, axes.includes("z") ? 1 : 0] };
        }
        /** @type {Record<string, any>} The source JSON (deep copy), what `ToJSON` returns. */
        this.json = structuredClone({ ...json, schema: undefined });
        delete this.json.schema;
    }

    /**
     * A clip document (checks the schema: another family, or a newer version, throws).
     * @param {Record<string, any>|AnimationClip} json
     */
    static FromJSON(json) {
        return json instanceof AnimationClip ? json : new AnimationClip(json);
    }

    /** The clip as a `gameforge.anim-clip/1` document. */
    ToJSON() {
        return { schema: ANIMATION_CLIP_SCHEMA, ...structuredClone(this.json) };
    }

    /** Index of the track animating `property`, or -1. @param {string} property */
    TrackIndex(property) {
        return this.tracks.findIndex(track => track.property === property);
    }

    /** Time of a marker by name, or null. @param {string} name */
    MarkerTime(name) {
        return this.markers.find(marker => marker.name === name)?.at ?? null;
    }

    /**
     * Samples a numeric track at `time` into `out[offset…]` (no allocation).
     * @param {number} index - Track index. @param {number} time - Seconds (clamped to the keys).
     * @param {{[i:number]:number}} out @param {number} [offset]
     */
    SampleInto(index, time, out, offset = 0) {
        SampleInto(this.tracks[index], time, out, offset);
        return out;
    }

    /**
     * A track's value at `time`: a number, an array of numbers, or a discrete value. Allocates;
     * players sample with `SampleInto`.
     * @param {number|string} track - Index or property path. @param {number} time
     */
    Sample(track, time) {
        const compiled = this.tracks[typeof track === "number" ? track : this.TrackIndex(track)];
        if (!compiled) return undefined;
        return SampleValue(compiled, time);
    }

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
    Retarget(map, { translation = "keep", dropUnmapped = false, name = this.name } = {}) {
        const rename = typeof map === "function" ? map : (/** @type {string} */ bone) => map[bone] ?? null;
        const json = structuredClone(this.json);
        /** @param {string} property */
        const renamed = property => {
            const match = /^(bones|morph)\/([^.]+)(.*)$/.exec(property);
            if (!match) return property;
            const target = rename(match[2]);
            if (!target) return dropUnmapped ? null : property;
            return `${match[1]}/${target}${match[3]}`;
        };
        const root = json.rootMotion?.property ?? null;
        json.tracks = (json.tracks ?? []).flatMap((/** @type {any} */ track) => {
            const property = renamed(String(track.property));
            if (!property) return [];
            const isTranslation = /\.(translation|position)$/.test(property) && property.startsWith("bones/");
            if (isTranslation && translation === "drop" && track.property !== root) return [];
            const out = { ...track, property };
            if (isTranslation && typeof translation === "number") {
                out.keys = out.keys.map((/** @type {any} */ key) => {
                    const scale = (/** @type {any} */ value) => Array.isArray(value) ? value.map(item => item * translation) : value * translation;
                    if (Array.isArray(key)) return [key[0], scale(key[1]), ...key.slice(2)];
                    const handle = (/** @type {number[]|undefined} */ h) => h ? [h[0], ...h.slice(1).map(item => item * translation)] : h;
                    return { ...key, v: scale(key.v), ...(key.in ? { in: handle(key.in) } : {}), ...(key.out ? { out: handle(key.out) } : {}) };
                });
            }
            return [out];
        });
        if (root) json.rootMotion = { ...json.rootMotion, property: renamed(root) ?? root };
        return new AnimationClip({ ...json, name });
    }

    /**
     * A clip from a glTF animation (`ModelLoader` asset: `nodes`, `animations` with `channels`
     * and `samplers`): one track per channel, `bones/<node name>.translation|rotation|scale`
     * (`quat` rotations) and `morph/<node name>` (morph weights, `array`). LINEAR, STEP and
     * CUBICSPLINE samplers (CUBICSPLINE becomes bezier keys with the glTF tangents). Plays in an
     * `AnimationMixer` whose target has a `SkeletalAnimator` (the model's pose).
     * @param {{nodes: any[], animations: any[]}} asset @param {string} name - glTF animation name.
     * @param {{name?: string, loop?: boolean|"pingpong", rootMotion?: any}} [options]
     */
    static FromGltf(asset, name, { name: clipName = name, loop = true, rootMotion = null } = {}) {
        const animation = asset?.animations?.find(item => item.name === name);
        if (!animation) throw new Error(`AnimationClip.FromGltf: animation '${name}' was not found.`);
        const tracks = [];
        for (const channel of animation.channels) {
            const node = asset.nodes[channel.target.node];
            const sampler = animation.samplers[channel.sampler];
            if (!node || !sampler) throw new Error(`AnimationClip.FromGltf: '${name}' has a channel without node or sampler.`);
            const path = channel.target.path;
            const weights = path === "weights";
            const property = weights ? `morph/${node.name}` : `bones/${node.name}.${path}`;
            const count = sampler.input.length;
            const cubic = sampler.interpolation === "CUBICSPLINE";
            const size = (sampler.output.length / count) / (cubic ? 3 : 1);
            const interp = sampler.interpolation === "STEP" ? "step" : cubic ? "bezier" : "linear";
            const keys = [];
            for (let k = 0; k < count; k++) {
                const base = k * size * (cubic ? 3 : 1);
                const value = Array.from(sampler.output.slice(base + (cubic ? size : 0), base + (cubic ? 2 * size : size)));
                /** @type {Record<string, any>} */
                const key = { t: sampler.input[k], v: size === 1 && !weights ? value[0] : value, interp };
                if (cubic) {
                    const next = k + 1 < count ? sampler.input[k + 1] - sampler.input[k] : 0;
                    const previous = k > 0 ? sampler.input[k] - sampler.input[k - 1] : 0;
                    const a = sampler.output.slice(base, base + size), b = sampler.output.slice(base + 2 * size, base + 3 * size);
                    key.out = [next / 3, ...Array.from(b, value => value * next / 3)];
                    key.in = [-previous / 3, ...Array.from(a, value => -value * previous / 3)];
                }
                keys.push(key);
            }
            tracks.push({ property, type: weights ? "array" : path === "rotation" ? "quat" : "vec3", keys });
        }
        return new AnimationClip({ name: clipName, loop, tracks, ...(rootMotion ? { rootMotion } : {}) });
    }
}

/** @param {any} schema */
function CheckSchema(schema) {
    if (schema === undefined || schema === null || schema === "") return;
    const match = /^(.+)\/(\d+)$/.exec(String(schema));
    if (!match || match[1] !== ANIMATION_CLIP_SCHEMA_FAMILY) throw new Error(`AnimationClip: "${schema}" is not a ${ANIMATION_CLIP_SCHEMA_FAMILY} document.`);
    if (Number(match[2]) > ANIMATION_CLIP_SCHEMA_VERSION) throw new Error(`AnimationClip: "${schema}" is newer than this runtime reads (${ANIMATION_CLIP_SCHEMA}).`);
}

/** @param {string} property @param {any} value @returns {string} */
function InferType(property, value) {
    if (property === "clip") return "trigger";
    if (typeof value === "number") return "number";
    if (Array.isArray(value) && value.every(item => typeof item === "number")) {
        const last = property.split(/[./]/).pop()?.toLowerCase() ?? "";
        if (value.length === 4 && (last === "rotation" || last === "quaternion")) return "quat";
        if (value.length === 4 && last.endsWith("color")) return "color";
        if (value.length >= 1 && value.length <= 4) return value.length === 1 ? "number" : `vec${value.length}`;
        return "array";
    }
    return "discrete";
}

/**
 * Normalizes and compiles one JSON track.
 * @param {Record<string, any>} track @param {string} where
 * @returns {CompiledTrack}
 */
export function CompileTrack(track, where = "track") {
    if (!track || typeof track !== "object") throw new TypeError(`${where}: a track is an object.`);
    const property = String(track.property ?? "");
    if (!property) throw new TypeError(`${where}: "property" is required.`);
    const fallback = INTERPOLATIONS.indexOf(track.interpolation ?? "linear");
    if (fallback < 0) throw new RangeError(`${where}: unknown interpolation "${track.interpolation}" (${INTERPOLATIONS.join(", ")}).`);
    const raw = (Array.isArray(track.keys) ? track.keys : []).map((key, index) => {
        const entry = Array.isArray(key) ? { t: key[0], v: key[1], interp: key[2] } : key && typeof key === "object" ? key : null;
        if (!entry || !Number.isFinite(entry.t)) throw new TypeError(`${where} key ${index}: [t, value] or { t, v }.`);
        return { ...entry, index };
    }).sort((a, b) => a.t - b.t || a.index - b.index);
    if (!raw.length) throw new RangeError(`${where}: a track needs at least one key.`);
    const type = track.type ?? InferType(property, raw[0].v);
    if (!TRACK_TYPES.includes(type)) throw new RangeError(`${where}: unknown type "${type}".`);
    const count = raw.length;
    const times = new Float64Array(count);
    const interp = new Uint8Array(count);
    raw.forEach((key, k) => {
        times[k] = key.t;
        const code = key.interp === undefined || key.interp === null ? fallback : INTERPOLATIONS.indexOf(key.interp);
        if (code < 0) throw new RangeError(`${where} key ${key.index}: unknown interpolation "${key.interp}".`);
        interp[k] = code;
    });
    if (type === "discrete" || type === "trigger") {
        interp.fill(STEP);
        return { property, type, size: 0, times, values: new Float32Array(0), discrete: raw.map(key => key.v), interp, handles: null };
    }
    const size = SIZES[/** @type {keyof typeof SIZES} */ (type)] ?? (Array.isArray(raw[0].v) ? raw[0].v.length : 1);
    const values = new Float32Array(count * size);
    raw.forEach((key, k) => {
        const value = typeof key.v === "number" ? [key.v] : key.v;
        if (!Array.isArray(value) || value.length !== size || !value.every(Number.isFinite)) throw new TypeError(`${where} key ${key.index}: ${size} finite number(s) expected.`);
        values.set(value, k * size);
    });
    if (type === "quat") {
        // Consecutive keys on the same hemisphere: component-wise curves take the short arc.
        for (let k = 1; k < count; k++) {
            let dot = 0;
            for (let c = 0; c < 4; c++) dot += values[(k - 1) * 4 + c] * values[k * 4 + c];
            if (dot < 0) for (let c = 0; c < 4; c++) values[k * 4 + c] = -values[k * 4 + c];
        }
    }
    /** @type {Float32Array|null} */
    let handles = null;
    if (interp.includes(BEZIER) || raw.some(key => key.in || key.out)) {
        const stride = 2 * (1 + size);
        handles = new Float32Array(count * stride);
        for (let k = 0; k < count; k++) {
            const next = k + 1 < count ? times[k + 1] - times[k] : 0;
            const previous = k > 0 ? times[k] - times[k - 1] : 0;
            const before = Math.max(0, k - 1), after = Math.min(count - 1, k + 1);
            const span = times[after] - times[before];
            const base = k * stride;
            for (const [side, dt, sign] of /** @type {const} */ ([["out", next / 3, 1], ["in", -previous / 3, -1]])) {
                const offset = side === "out" ? base : base + 1 + size;
                const given = raw[k][side];
                if (Array.isArray(given)) {
                    if (given.length !== 1 + size || !given.every(Number.isFinite)) throw new TypeError(`${where} key ${raw[k].index}: "${side}" is [dt, ${size} dv].`);
                    handles[offset] = sign > 0 ? Math.max(0, given[0]) : Math.min(0, given[0]);
                    for (let c = 0; c < size; c++) handles[offset + 1 + c] = given[1 + c];
                } else {
                    handles[offset] = dt;
                    for (let c = 0; c < size; c++) {
                        const slope = span > 0 ? (values[after * size + c] - values[before * size + c]) / span : 0;
                        handles[offset + 1 + c] = slope * dt;
                    }
                }
            }
        }
    }
    return { property, type, size, times, values, discrete: [], interp, handles };
}

/** Index of the last key at or before `time` (0 before the first). @param {Float64Array} times @param {number} time */
export function KeyIndex(times, time) {
    let low = 0, high = times.length - 1;
    if (time >= times[high]) return high;
    while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (times[middle] <= time) low = middle;
        else high = middle - 1;
    }
    return low;
}

/** The time `SampleTrackAt` and `KeyIndexAt` read (see AnimationMath.REG). */
export const SAMPLE_TIME = new Float64Array(1);

/**
 * Samples a numeric track into `out[offset…]` (`track.size` numbers). No allocation besides the
 * boxed `time` argument; players use `SampleTrackAt`.
 * @param {CompiledTrack} track @param {number} time @param {{[i:number]:number}} out @param {number} offset
 */
export function SampleInto(track, time, out, offset) {
    SAMPLE_TIME[0] = time;
    SampleTrackAt(track, out, offset);
}

/** `KeyIndex` at `SAMPLE_TIME[0]`. @param {Float64Array} times */
function KeyIndexAt(times) {
    const time = SAMPLE_TIME[0];
    let low = 0, high = times.length - 1;
    if (time >= times[high]) return high;
    while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (times[middle] <= time) low = middle;
        else high = middle - 1;
    }
    return low;
}

/**
 * Samples a numeric track at `SAMPLE_TIME[0]` into `out[offset…]`: no allocation (no double
 * crosses a call boundary).
 * @param {CompiledTrack} track @param {{[i:number]:number}} out @param {number} offset
 */
export function SampleTrackAt(track, out, offset) {
    const time = SAMPLE_TIME[0];
    const times = track.times, values = track.values, size = track.size;
    const last = times.length - 1;
    const k = KeyIndexAt(times);
    const code = track.interp[k];
    if (k === last || time <= times[0] || code === STEP) {
        const base = (time < times[0] ? 0 : k) * size;
        for (let c = 0; c < size; c++) out[offset + c] = values[base + c];
        return;
    }
    const t0 = times[k], t1 = times[k + 1], span = t1 - t0;
    let f = span > 0 ? (time - t0) / span : 1;
    const a = k * size, b = a + size;
    const handles = track.handles;
    if (code === BEZIER && handles) {
        const stride = 2 * (1 + size), h0 = k * stride, h1 = (k + 1) * stride + 1 + size;
        REG[1] = f; REG[2] = span > 0 ? handles[h0] / span : 1 / 3; REG[3] = span > 0 ? 1 + handles[h1] / span : 2 / 3;
        BezierSolveReg();
        const s = REG[0], u = 1 - s;
        const w0 = u * u * u, w1 = 3 * u * u * s, w2 = 3 * u * s * s, w3 = s * s * s;
        for (let c = 0; c < size; c++) {
            const v0 = values[a + c], v1 = values[b + c];
            out[offset + c] = w0 * v0 + w1 * (v0 + handles[h0 + 1 + c]) + w2 * (v1 + handles[h1 + 1 + c]) + w3 * v1;
        }
        if (track.type === "quat") {
            const length = Math.sqrt(out[offset] * out[offset] + out[offset + 1] * out[offset + 1] + out[offset + 2] * out[offset + 2] + out[offset + 3] * out[offset + 3]) || 1;
            for (let c = 0; c < 4; c++) out[offset + c] /= length;
        }
        return;
    }
    if (code === SMOOTH) f = f * f * (3 - 2 * f);
    if (track.type === "quat") { REG[0] = f; SlerpReg(out, offset, values, a, values, b); return; }
    for (let c = 0; c < size; c++) out[offset + c] = values[a + c] + (values[b + c] - values[a + c]) * f;
}

/** The value of a discrete / trigger track at `time` (the last key at or before it; the first before it). @param {CompiledTrack} track @param {number} time */
export function SampleDiscrete(track, time) {
    return track.discrete[KeyIndex(track.times, time)];
}

/** `SampleDiscrete` at `SAMPLE_TIME[0]`. @param {CompiledTrack} track */
export function SampleDiscreteAt(track) {
    return track.discrete[KeyIndexAt(track.times)];
}

/** @param {CompiledTrack} track @param {number} time */
function SampleValue(track, time) {
    if (!track.size) return SampleDiscrete(track, time);
    const out = new Array(track.size).fill(0);
    SampleInto(track, time, out, 0);
    return track.size === 1 && track.type === "number" ? out[0] : out;
}

/** @type {WeakMap<object, CompiledTrack>} */
const compiledTracks = new WeakMap();

/**
 * A plain track's value at `time` (`{ property?, keys, interpolation?, type? }`): numbers and
 * number lists interpolate, other values step. Compiles the track once (cached per object).
 * @param {{keys: any[], interpolation?: string, property?: string, type?: string}} track @param {number} time
 */
export function SampleTrack(track, time) {
    let compiled = compiledTracks.get(track);
    if (!compiled) compiledTracks.set(track, compiled = CompileTrack({ property: "value", ...track }));
    return SampleValue(compiled, time);
}
