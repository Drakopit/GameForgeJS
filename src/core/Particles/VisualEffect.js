// @ts-check
import { Component } from "../Component.js";
import { SceneComponents } from "../Scene/SceneComponents.js";
import { TargetPosition } from "../Scene/Targets.js";
import { ParticleEmitter } from "./ParticleEmitter.js";

/**
 * Visual effect documents, `schema: "gameforge.vfx/1"`: a reusable particle effect made of one or
 * more emitters, stored as plain JSON (a `*.gfvfx.json` file listed in resources.json `jsons`) and
 * placed in a scene by a node's `VisualEffect` component (`{ "effect": "<jsons name>" }`).
 *
 * ```json
 * {
 *   "schema": "gameforge.vfx/1",
 *   "name": "forge-sparks",
 *   "duration": 2, "loop": true, "seed": 7,
 *   "quality": { "scale": [0.25, 0.5, 0.75, 1] },
 *   "emitters": [
 *     { "id": "sparks", "name": "Sparks", "rate": 30, "lifetime": [0.3, 0.7], "speed": [1.5, 3],
 *       "shape": "cone", "spread": 35, "gravity": [0, -6, 0], "blend": "additive",
 *       "colorOverLife": [[0, [1, 0.9, 0.5, 1]], [1, [1, 0.3, 0.05, 0]]], "sizeOverLife": [[0, 0.08], [1, 0.02]] },
 *     { "id": "glow", "texture": "spark", "frame": "fx:glow", "sheet": [4, 4], "shader": "ember", "startDelay": 0.2 }
 *   ]
 * }
 * ```
 *
 * An emitter takes every `ParticleEmitter` component field (SceneComponents: emission, shape,
 * motion, colour / size over life, rotation, material, `space`, `minQuality`), plus `id`, `name`,
 * `enabled` and `offset` (from the effect's origin). Emitters inherit the effect's `duration` and
 * `loop` unless they set their own. `quality.scale[level]` multiplies every emitter's rate and
 * bursts at environment quality `level` (0..3); `minQuality` drops an emitter below that level.
 *
 * Within version 1, unknown keys are kept and reported as warnings (forward compatibility); a
 * different major version is an error. The runtime never rewrites the document.
 */
export const VFX_SCHEMA = "gameforge.vfx/1";
export const VFX_SCHEMA_FAMILY = "gameforge.vfx";
export const VFX_SCHEMA_VERSION = 1;

/** @typedef {{path: string, message: string}} VfxIssue */
/** @typedef {{valid: boolean, errors: VfxIssue[], warnings: VfxIssue[]}} VfxReport */

const isObject = (/** @type {any} */ value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isNumber = (/** @type {any} */ value) => typeof value === "number" && Number.isFinite(value);

/** Effect-level fields (the editor's form; `Fields()`), in the D5 type names. @type {ReadonlyArray<Record<string, any>>} */
const EFFECT_FIELDS = Object.freeze([
    { path: "name", type: "string", group: "effect", default: "" },
    { path: "description", type: "string", group: "effect", default: "" },
    { path: "duration", type: "number", group: "effect", min: 0.05, max: 600, step: 0.1, default: 2 },
    { path: "loop", type: "boolean", group: "effect", default: true },
    { path: "seed", type: "number", group: "effect", min: 0, max: 2147483647, step: 1, integer: true, default: 0 },
    { path: "quality.scale", type: "json", group: "quality", default: [0.25, 0.5, 0.75, 1] },
].map(Object.freeze));

/** Where each emitter field shows in an editor (D1: the engine says, the editor draws). */
const EMITTER_GROUPS = Object.freeze({
    id: "emitter", name: "emitter", enabled: "emitter", offset: "emitter",
    duration: "emission", loop: "emission", startDelay: "emission", rate: "emission", burst: "emission", bursts: "emission", maxParticles: "emission",
    shape: "shape", shapeSize: "shape", direction: "shape", spread: "shape", speed: "shape", space: "shape",
    lifetime: "motion", gravity: "motion", rotation: "motion", spin: "motion",
    sizeOverLife: "look", sizeScale: "look", colorOverLife: "look", emissive: "look",
    blend: "material", sprite: "material", texture: "material", frame: "material", sheet: "material", frameMode: "material", shader: "material",
    align: "material", renderMode: "material", stretch: "material", soft: "material", shaderProperties: "material", lifeProperty: "material",
    seed: "advanced", minQuality: "advanced",
});

/** Emitter keys of the effect document that are not ParticleEmitter settings. @type {ReadonlyArray<Record<string, any>>} */
const EMITTER_OWN_FIELDS = Object.freeze([
    { key: "id", type: "string", default: "" },
    { key: "name", type: "string", default: "" },
    { key: "enabled", type: "boolean", default: true },
    { key: "offset", type: "vec3", step: 0.05, default: [0, 0, 0] },
].map(Object.freeze));

/** ParticleEmitter keys an effect controls itself (not listed per emitter). */
const EFFECT_CONTROLLED = new Set(["playOnStart"]);

const ROOT_KEYS = new Set(["schema", "name", "description", "duration", "loop", "seed", "quality", "emitters", "preview"]);

/**
 * The `gameforge.vfx/1` contract: validation, field descriptors and new documents.
 * @example
 * const report = VisualEffectSpec.Validate(json);
 * if (!report.valid) console.warn(report.errors);
 */
export class VisualEffectSpec {
    /** Emitter field groups, in the order an editor shows them. */
    static GROUPS = Object.freeze(["emitter", "emission", "shape", "motion", "look", "material", "advanced"]);

    /**
     * Effect-level field descriptors: `{ path, type, group, min?, max?, step?, default }`.
     * Types are the SceneComponents names (D5).
     */
    static Fields() {
        return EFFECT_FIELDS.map(field => ({ ...field, default: structuredClone(field.default) }));
    }

    /**
     * Emitter field descriptors: the `ParticleEmitter` component schema (minus what the effect
     * controls) plus `id`, `name`, `enabled` and `offset`, each with its editor `group`
     * (emitter, emission, shape, motion, look, material, advanced).
     * @returns {Array<{key: string, path: string, type: string, group: string, default: any, min?: number, max?: number, step?: number, options?: string[], resource?: string}>}
     */
    static EmitterFields() {
        const fields = [...EMITTER_OWN_FIELDS, ...SceneComponents.Fields("ParticleEmitter").filter(field => !EFFECT_CONTROLLED.has(field.key))];
        const order = VisualEffectSpec.GROUPS;
        return fields.map(field => ({ ...field, path: field.key, group: /** @type {Record<string, string>} */ (EMITTER_GROUPS)[field.key] ?? "advanced", default: structuredClone(field.default) }))
            .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
    }

    /** A new effect document with one emitter. @param {string} [name] */
    static Default(name = "effect") {
        return { schema: VFX_SCHEMA, name, duration: 2, loop: true, seed: 1, emitters: [VisualEffectSpec.NewEmitter("emitter-1")] };
    }

    /**
     * A new emitter: a soft warm fountain, with the fields an author usually changes written out.
     * @param {string} id @param {Record<string, any>} [values]
     */
    static NewEmitter(id, values = {}) {
        return {
            id, name: values.name ?? id,
            rate: 20, maxParticles: 100, lifetime: [0.8, 1.6], speed: [1, 2.5],
            shape: "cone", shapeSize: [0.2, 0.2, 0.2], direction: [0, 1, 0], spread: 20, gravity: [0, -1, 0],
            colorOverLife: [[0, [1, 0.85, 0.4, 1]], [1, [1, 0.3, 0.1, 0]]], sizeOverLife: [[0, 0.25], [1, 0.05]],
            blend: "additive", sprite: "soft",
            ...values,
        };
    }

    /**
     * Checks a document against the contract. Never throws.
     * @param {unknown} json
     * @returns {VfxReport}
     */
    static Validate(json) {
        /** @type {VfxReport} */
        const report = { valid: false, errors: [], warnings: [] };
        const error = (/** @type {string} */ path, /** @type {string} */ message) => report.errors.push({ path, message });
        const warn = (/** @type {string} */ path, /** @type {string} */ message) => report.warnings.push({ path, message });
        if (!isObject(json)) {
            error("", "an effect is a JSON object");
            return report;
        }
        const document = /** @type {Record<string, any>} */ (json);
        const schema = document.schema;
        const match = typeof schema === "string" ? /^gameforge\.vfx\/(\d+)$/.exec(schema) : null;
        if (!match) error("schema", `expected "${VFX_SCHEMA}"`);
        else if (Number(match[1]) !== VFX_SCHEMA_VERSION) error("schema", `version ${match[1]} is not read by this engine (${VFX_SCHEMA})`);
        for (const key of Object.keys(document)) if (!ROOT_KEYS.has(key)) warn(key, "unknown key (kept, ignored)");
        for (const field of EFFECT_FIELDS) {
            const value = field.path.split(".").reduce((/** @type {any} */ node, /** @type {string} */ key) => (isObject(node) ? node[key] : undefined), document);
            if (value === undefined) continue;
            if (field.path === "quality.scale") {
                if (!Array.isArray(value) || value.length !== 4 || !value.every(item => isNumber(item) && item >= 0 && item <= 4)) error(field.path, "expected four multipliers 0..4 (quality 0, 1, 2, 3)");
                continue;
            }
            for (const message of checkField(field, value)) error(field.path, message);
        }
        if (document.quality !== undefined) {
            if (!isObject(document.quality)) error("quality", "expected an object");
            else for (const key of Object.keys(document.quality)) if (key !== "scale") warn(`quality.${key}`, "unknown key (kept, ignored)");
        }
        if (document.preview !== undefined && !isObject(document.preview)) error("preview", "expected an object");
        const emitters = document.emitters;
        if (!Array.isArray(emitters)) error("emitters", "expected an array of emitters");
        else {
            const fields = new Map(VisualEffectSpec.EmitterFields().map(field => [field.key, field]));
            const ids = new Set();
            emitters.forEach((emitter, index) => {
                const at = `emitters[${index}]`;
                if (!isObject(emitter)) return error(at, "expected an emitter object");
                if (typeof emitter.id !== "string" || !emitter.id) error(`${at}.id`, "expected an id");
                else if (ids.has(emitter.id)) error(`${at}.id`, `duplicate emitter id "${emitter.id}"`);
                else ids.add(emitter.id);
                for (const [key, value] of Object.entries(emitter)) {
                    const field = fields.get(key);
                    if (!field) { warn(`${at}.${key}`, "unknown key (kept, ignored)"); continue; }
                    for (const message of checkField(field, value)) error(`${at}.${key}`, message);
                }
                if (emitter.shader && emitter.texture === undefined && emitter.sprite !== undefined) {
                    // Allowed; a shader decides the look itself. Nothing to report.
                }
            });
        }
        report.valid = report.errors.length === 0;
        return report;
    }

    /**
     * The ParticleEmitter settings of one emitter of an effect: the effect's duration / loop / seed
     * under the emitter's own values. `index` derives a distinct seed per emitter from the effect's.
     * @param {Record<string, any>} effect @param {Record<string, any>} emitter @param {number} index
     * @param {{loop?: boolean|null, seed?: number}} [options] - Overrides from the scene component.
     */
    static EmitterSettings(effect, emitter, index, { loop = null, seed = 0 } = {}) {
        const { id, name, enabled, offset, ...values } = emitter ?? {};
        const effectSeed = seed > 0 ? seed : isNumber(effect?.seed) && effect.seed > 0 ? effect.seed : 0;
        /** @type {Record<string, any>} */
        const settings = {
            ...(isNumber(effect?.duration) ? { duration: effect.duration } : {}),
            ...(typeof effect?.loop === "boolean" ? { loop: effect.loop } : {}),
            ...values,
            playOnStart: false,
        };
        if (!(isNumber(values.seed) && values.seed > 0) && effectSeed > 0) settings.seed = DeriveSeed(effectSeed, index);
        if (loop !== null) settings.loop = loop;
        return settings;
    }

    /** The playing length of an effect: its `duration`, or its longest emitter's delay + duration. @param {any} effect */
    static Duration(effect) {
        if (isNumber(effect?.duration) && effect.duration > 0) return effect.duration;
        let longest = 0;
        for (const emitter of Array.isArray(effect?.emitters) ? effect.emitters : []) {
            longest = Math.max(longest, (emitter?.startDelay ?? 0) + (emitter?.duration ?? 2));
        }
        return longest || 2;
    }
}

/** A distinct positive seed for emitter `index` of an effect seeded `seed`. @param {number} seed @param {number} index */
export function DeriveSeed(seed, index) {
    let h = (Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
    return (h % 2147483646) + 1;
}

/** Problems of one value against its field descriptor (empty when it is fine). */
/** @param {any} field @param {any} value */
function checkField(field, value) {
    switch (field.type) {
        case "number":
        case "range":
            if (!isNumber(value)) return ["expected a number"];
            if (field.integer && !Number.isInteger(value)) return ["expected a whole number"];
            if (value < (field.min ?? -Infinity) || value > (field.max ?? Infinity)) return [`${value} is outside ${field.min ?? "-∞"}..${field.max ?? "∞"}`];
            return [];
        case "boolean": return typeof value === "boolean" ? [] : ["expected true or false"];
        case "string":
        case "image": return typeof value === "string" ? [] : ["expected a string"];
        case "select": return field.options.includes(value) ? [] : [`expected one of ${field.options.join(", ")}`];
        case "vec2":
        case "vec3": {
            const size = field.type === "vec2" ? 2 : 3;
            if (!Array.isArray(value) || value.length !== size || !value.every(isNumber)) return [`expected ${size} numbers`];
            if (field.min !== undefined && value.some(item => item < field.min)) return [`values below ${field.min}`];
            return [];
        }
        case "gradient": {
            if (!Array.isArray(value) || !value.length) return ["expected [[t, [r, g, b, a]], …]"];
            const ok = value.every(stop => Array.isArray(stop) && isNumber(stop[0]) && Array.isArray(stop[1]) && stop[1].length >= 3 && stop[1].length <= 4 && stop[1].every(isNumber));
            if (!ok) return ["expected [[t, [r, g, b, a]], …]"];
            return ascending(value) ? [] : ["stops must go up in t (0..1)"];
        }
        case "curve": {
            if (!Array.isArray(value) || !value.length || !value.every(point => Array.isArray(point) && point.length === 2 && point.every(isNumber))) return ["expected [[t, value], …]"];
            return ascending(value) ? [] : ["points must go up in t (0..1)"];
        }
        case "json":
            if (field.key === "shaderProperties" && !isObject(value)) return ["expected { propertyName: value }"];
            if (field.key === "bursts") {
                if (!Array.isArray(value) || !value.every(entry => Array.isArray(entry) && entry.length === 2 && isNumber(entry[0]) && entry[0] >= 0 && isNumber(entry[1]) && entry[1] >= 0)) return ["expected [[time, count], …] (seconds into each cycle, particles)"];
            }
            return [];
        default: return [];
    }
}

const ascending = (/** @type {number[][]} */ list) => list.every((item, index) => index === 0 || item[0] >= list[index - 1][0]);

/**
 * A playing `gameforge.vfx/1` effect: one ParticleEmitter per enabled emitter, drawn by the
 * renderer factory it is given (`ParticleRenderer3D` in 3D, `ParticleRenderer2D` in 2D), so the
 * editor's preview and the game run the same code. Scene nodes get one through their
 * `VisualEffect` component (SceneSystems); code can create one directly.
 *
 * Playback: `Play`, `Pause`, `Resume`, `Stop`, `Restart`, and `Seek(time)`, which restarts and
 * simulates in fixed steps, so the same seed and time show the same particles everywhere.
 *
 * @example
 * const fx = new VisualEffect({ effect: "forge-sparks" }, { target: anvil, renderer: e => new ParticleRenderer3D(scene, e), assets });
 * level.AddEntity(fx);
 * fx.Seek(1.5); // the same frame in the editor and in the game
 */
export class VisualEffect extends Component {
    /**
     * @param {Record<string, any>} [settings] - `VisualEffect` component values (`effect`, `playOnStart`, `loop`, `seed`, `timeScale`).
     * @param {{target?: any, renderer?: ((emitter: ParticleEmitter) => any)|null, assets?: any, name?: string, document?: any}} [options]
     *   `document`: the effect JSON (default: `assets.jsons[effect]`); `renderer`: an emitter's renderer factory.
     */
    constructor(settings = {}, { target = null, renderer = null, assets = null, name = "", document = null } = {}) {
        super();
        this.name = name;
        this.target = target;
        this.rendererFactory = typeof renderer === "function" ? renderer : null;
        this.assets = assets;
        this.settings = SceneComponents.Resolve("VisualEffect", settings);
        /** @type {import("./ParticleEmitter.js").ParticleCollider|null} What its `collision: "scene"` emitters hit (each emitter's `collider`). */
        this.collider = null;
        /** @type {ParticleEmitter[]} */
        this.emitters = [];
        /** Emitter ids, in the same order as `emitters`. @type {string[]} */
        this.ids = [];
        this.document = null;
        this.time = 0;
        this.playing = false;
        this.paused = false;
        this.started = false;
        this.quality = 3;
        this.context = null;
        if (document) this.Load(document);
    }

    /** Applies new component values (editor changes). @param {Record<string, any>} settings */
    Configure(settings) {
        const previous = this.settings.effect;
        this.settings = SceneComponents.Resolve("VisualEffect", settings);
        if (this.settings.effect !== previous) this.document = null;
        this.Load(this.document ?? this.Lookup());
    }

    /** The effect JSON named by `settings.effect` in the assets, or null. */
    Lookup() {
        const name = this.settings.effect;
        if (!name) return null;
        const assets = this.assets;
        return assets?.jsons?.[name] ?? assets?.GetJson?.(name) ?? null;
    }

    /** The effect's playing length (seconds). */
    get duration() {
        return VisualEffectSpec.Duration(this.document);
    }

    /** Whether the effect loops (the component's `loop` over the document's). */
    get loop() {
        if (this.settings.loop === "on") return true;
        if (this.settings.loop === "off") return false;
        return this.document?.loop !== false;
    }

    /** Live particles over every emitter. */
    get count() {
        return this.emitters.reduce((sum, emitter) => sum + emitter.count, 0);
    }

    /**
     * (Re)builds the emitters from an effect document. Invalid documents build nothing and report
     * through `problems`. When the effect was playing it seeks back to the time it was at, so an
     * edit in the editor shows at once without a jump.
     * @param {any} document
     */
    Load(document) {
        const report = document ? VisualEffectSpec.Validate(document) : null;
        /** Validation errors of the loaded document (empty when it is valid or absent). */
        this.problems = report?.errors ?? [];
        for (const emitter of this.emitters) emitter.OnDestroy();
        this.emitters = [];
        this.ids = [];
        this.document = report?.valid ? document : null;
        if (!this.document) return this;
        const loop = this.settings.loop === "effect" ? null : this.settings.loop === "on";
        this.document.emitters.forEach((/** @type {any} */ entry, /** @type {number} */ index) => {
            if (entry.enabled === false) return;
            const settings = VisualEffectSpec.EmitterSettings(this.document, entry, index, { loop, seed: this.settings.seed });
            const offset = Array.isArray(entry.offset) ? entry.offset : null;
            const emitter = new ParticleEmitter(settings, { target: offset ? () => this.Point(offset) : () => this.Point(null), name: entry.name ?? entry.id, collider: this.collider });
            emitter.assets = this.assets;
            emitter.renderer = this.rendererFactory ? this.rendererFactory(emitter) : null;
            emitter.SetQuality(this.quality, this.QualityScale(this.quality));
            this.emitters.push(emitter);
            this.ids.push(entry.id);
        });
        if (this.started) {
            for (const emitter of this.emitters) emitter.renderer?.OnStart?.(this.context);
            if (this.playing) this.Seek(this.time);
            else this.Sync();
        }
        return this;
    }

    /** The emitter of an id. @param {string} id */
    Emitter(id) {
        const index = this.ids.indexOf(id);
        return index >= 0 ? this.emitters[index] : null;
    }

    /**
     * The effect's origin plus an offset (moved, turned and scaled with the target when it has a transform).
     * @param {number[]|null} offset
     */
    Point(offset) {
        const target = this.target;
        const transform = target && typeof target === "object" ? (target.GetMatrix ? target : target.root ?? target.transform ?? null) : null;
        if (offset && transform?.GetMatrix) {
            const m = transform.GetMatrix();
            return [
                m[0] * offset[0] + m[4] * offset[1] + m[8] * offset[2] + m[12],
                m[1] * offset[0] + m[5] * offset[1] + m[9] * offset[2] + m[13],
                m[2] * offset[0] + m[6] * offset[1] + m[10] * offset[2] + m[14],
            ];
        }
        const origin = TargetPosition(target) ?? [0, 0, 0];
        return offset ? [origin[0] + offset[0], origin[1] + offset[1], origin[2] + (offset[2] ?? 0)] : origin;
    }

    /** The rate multiplier at a quality level. @param {number} level */
    QualityScale(level) {
        const scale = this.document?.quality?.scale;
        return Array.isArray(scale) && isNumber(scale[level]) ? scale[level] : [0.25, 0.5, 0.75, 1][level] ?? 1;
    }

    /** Quality 0..3: scales emission and drops emitters under their `minQuality`. @param {number} level */
    SetQuality(level) {
        this.quality = Math.max(0, Math.min(3, Math.round(Number(level) || 0)));
        for (const emitter of this.emitters) {
            const was = emitter.suppressed;
            emitter.SetQuality(this.quality, this.QualityScale(this.quality));
            if (was && !emitter.suppressed && this.playing) emitter.Play();
        }
    }

    /** @param {any} [context] */
    OnStart(context) {
        this.context = context ?? null;
        this.assets ??= context?.assets ?? null;
        if (!this.document) this.Load(this.Lookup());
        this.started = true;
        for (const emitter of this.emitters) emitter.renderer?.OnStart?.(context);
        if (this.settings.playOnStart) this.Play();
    }

    /** Loads the named effect from the assets when nothing is loaded yet (code that plays before OnStart). */
    EnsureLoaded() {
        if (!this.document && this.settings.effect) this.Load(this.Lookup());
        return this;
    }

    /** Plays from the start. */
    Play() {
        this.EnsureLoaded();
        this.playing = true;
        this.paused = false;
        this.time = 0;
        for (const emitter of this.emitters) if (!emitter.suppressed) emitter.Restart();
    }

    /** Holds every particle still (Resume continues). */
    Pause() {
        this.paused = true;
        for (const emitter of this.emitters) emitter.paused = true;
    }

    Resume() {
        this.paused = false;
        for (const emitter of this.emitters) emitter.paused = false;
    }

    /** Stops emitting; `clear` also removes the live particles. @param {{clear?: boolean}} [options] */
    Stop({ clear = true } = {}) {
        this.playing = false;
        this.paused = false;
        this.time = 0;
        for (const emitter of this.emitters) { emitter.paused = false; emitter.Stop({ clear }); }
        this.Sync();
    }

    /** Clears and plays again with the same random sequence. */
    Restart() {
        this.Play();
        this.Sync();
    }

    /**
     * Shows the effect `time` seconds after a restart, deterministically (fixed steps, same seeds).
     * Keeps the paused state, so scrubbing a paused effect stays paused.
     * @param {number} time
     */
    Seek(time) {
        this.EnsureLoaded();
        const paused = this.paused;
        this.playing = true;
        this.time = Math.max(0, Number(time) || 0);
        for (const emitter of this.emitters) {
            if (emitter.suppressed) continue;
            emitter.paused = false;
            emitter.Seek(this.time);
            emitter.paused = paused;
        }
        this.paused = paused;
    }

    /** Copies the particles to the renderers without advancing them. */
    Sync() {
        for (const emitter of this.emitters) emitter.renderer?.OnUpdate?.(0);
    }

    /** @param {number} dt */
    OnUpdate(dt = 1 / 60) {
        if (!Number.isFinite(dt) || dt < 0) return;
        const step = this.paused ? 0 : dt * this.settings.timeScale;
        if (this.playing && !this.paused) {
            this.time += step;
            if (this.loop && this.duration > 0 && this.time >= this.duration) this.time %= this.duration;
            else if (!this.loop && this.time >= this.duration && this.emitters.every(emitter => !emitter.playing && emitter.count === 0)) this.playing = false;
        }
        for (const emitter of this.emitters) emitter.OnUpdate(step);
    }

    OnDrawn() {
        for (const emitter of this.emitters) emitter.OnDrawn();
    }

    OnDestroy() {
        for (const emitter of this.emitters) emitter.OnDestroy();
        this.emitters = [];
        this.ids = [];
        this.target = null;
        this.started = false;
    }
}
