// @ts-check
import { SceneComponents } from "./SceneComponents.js";
import { SceneOutputs } from "./SceneOutputs.js";

/** The scene component name (`node.components.PropertyBinding`). */
export const PROPERTY_BINDING_COMPONENT = "PropertyBinding";

/** Named `map.curve` shapes (a list of `[x, y]` points, 0..1 both, is a curve too). */
export const PROPERTY_BINDING_CURVES = Object.freeze(["linear", "smooth", "easeIn", "easeOut"]);

/**
 * Where a binding reads: an output a component publishes (`SceneOutputs`).
 * @typedef {{ node?: string, component: string, output: string }} BindingSource
 */
/**
 * Where a binding writes: a bindable property of a component (`PropertyBinding.Properties`).
 * `node` defaults to the node that carries the binding.
 * @typedef {{ node?: string, component: string, property: string }} BindingTarget
 */
/**
 * How the source value becomes the target value: `inMin..inMax` onto `outMin..outMax`, along
 * `curve`, clamped to the range unless `clamp` is false.
 * @typedef {{ inMin?: number, inMax?: number, outMin?: number, outMax?: number, clamp?: boolean, curve?: string|number[][] }} BindingMap
 */
/**
 * A bindable property of a target component.
 * @typedef {{ key: string, type: "number"|"string"|"boolean", description?: string }} BindingProperty
 */
/** @typedef {(object: any, property: string, value: any) => void} BindingWriter */

/** @param {Record<string, any>} spec */
const field = spec => Object.freeze(spec);
/** @param {string} key @param {"number"|"string"|"boolean"} type @param {string} description @returns {Readonly<BindingProperty>} */
const property = (key, type, description) => Object.freeze({ key, type, description });

/** Writes `settings[key]` and bumps the canvas version only when the value changes (a HUD re-lays out on change only). */
const writeElement = (/** @type {any} */ element, /** @type {string} */ key, /** @type {any} */ value) => {
    if (element.settings[key] === value) return;
    element.settings[key] = value;
    if (element.canvas) element.canvas.version++;
};
/** @type {BindingWriter} */
const writeCanvasData = (canvas, key, value) => {
    if (canvas.data[key] === value) return;
    canvas.data[key] = value;
    canvas.version++;
};
/** @type {BindingWriter} */
const writeSettings = (object, key, value) => { object.settings[key] = value; };
/** @type {BindingWriter} */
const writeAudio = (source, key, value) => {
    if (source.settings[key] === value) return;
    if (key === "pitch" && typeof source.SetPitch === "function") source.SetPitch(value);
    else if (key === "volume" && typeof source.SetVolume === "function") source.SetVolume(value);
    else source.settings[key] = value;
};
/** @type {BindingWriter} */
const writeProperty = (object, key, value) => { object[key] = value; };

/** @type {Map<string, { properties: readonly Readonly<BindingProperty>[], any: boolean, write: BindingWriter }>} */
const TARGETS = new Map([
    ["UIElement", { any: false, write: writeElement, properties: Object.freeze([
        property("text", "string", "The element's text (a text element, a button's label)."),
        property("value", "number", "A progress or meter element's value."),
        property("max", "number", "A progress or meter element's maximum."),
        property("visible", "boolean", "Shown or hidden."),
    ]) }],
    ["UICanvas", { any: true, write: writeCanvasData, properties: Object.freeze([]) }],
    ["AudioSource", { any: false, write: writeAudio, properties: Object.freeze([
        property("pitch", "number", "Playback rate (1 = as recorded); a playing sound follows at once."),
        property("volume", "number", "Gain, 0..1; a playing sound follows at once."),
    ]) }],
    ["ParticleEmitter", { any: false, write: writeSettings, properties: Object.freeze([
        property("rate", "number", "Particles per second."),
        property("emissive", "number", "Colour multiplier (above 1: HDR light that feeds the bloom)."),
    ]) }],
    ["VisualEffect", { any: false, write: writeSettings, properties: Object.freeze([
        property("timeScale", "number", "Playback speed of the effect."),
    ]) }],
    ["Light", { any: false, write: writeProperty, properties: Object.freeze([
        property("intensity", "number", "Light energy."),
    ]) }],
]);

/** One compiled `format` (literal parts between `{value...}` tokens). @typedef {{ parts: string[], specs: (string|null)[] }} CompiledFormat */

/**
 * The canonical `PropertyBinding` component (SC2-12): copies a value a component publishes onto a
 * property of another, once per frame, so a HUD, a sound or an effect follows the game with no code.
 *
 * ```json
 * { "id": "speedText", "type": "UIElement", "parent": "hud", "components": {
 *     "UIElement": { "kind": "text" },
 *     "PropertyBinding": { "source": { "node": "car", "component": "VehicleBody", "output": "speedKmh" },
 *                          "target": { "component": "UIElement", "property": "text" }, "format": "{value:0} km/h" } } }
 * { "id": "engine", "type": "Node3D", "parent": "car", "components": {
 *     "AudioSource": { "clip": "engine", "loop": true },
 *     "PropertyBinding": { "source": { "node": "car", "component": "VehicleBody", "output": "rpm" },
 *                          "target": { "component": "AudioSource", "property": "pitch" },
 *                          "map": { "inMin": 900, "inMax": 7000, "outMin": 0.8, "outMax": 2.2 } } } }
 * ```
 *
 * - **`source`** `{ node, component, output }`: an output the component publishes (its
 *   `static outputs`, listed by `SceneOutputs`), read as a plain property of its runtime object:
 *   `VehicleBody.speedKmh`, `VehicleWheel.slip`, `LapTimer.lapTime`... `node` defaults to the
 *   binding's own node.
 * - **`target`** `{ node?, component, property }`: a bindable property (`Properties`): a
 *   `UIElement`'s `text` / `value` / `max` / `visible`, any data key of a `UICanvas` (what its
 *   `{key}` texts show), an `AudioSource`'s `pitch` / `volume`, a `ParticleEmitter`'s `rate` /
 *   `emissive`, a `VisualEffect`'s `timeScale`, a `Light`'s `intensity`. `node` defaults to the
 *   binding's own node.
 * - **`map`** `{ inMin, inMax, outMin, outMax, clamp, curve }` (optional): the value's place in
 *   `inMin..inMax` (0..1, clamped unless `clamp: false`) shaped by `curve` (`linear`, `smooth`,
 *   `easeIn`, `easeOut`, or `[[x, y], ...]` points in 0..1) onto `outMin..outMax`. Without a map
 *   the value is copied.
 * - **`format`** (text targets): `{value}` is replaced by the value; `{value:N}` with N decimals
 *   (`{value:0}` rounds to the nearest integer), `{value:time}` as `m:ss.mmm`. Empty: the value
 *   itself (numbers to at most 2 decimals).
 * - A node with several bindings lists them: `"PropertyBinding": [{ ... }, { ... }]`.
 *
 * Evaluation (`SceneBindings`): once per frame after the fixed steps (physics, vehicles,
 * triggers, lap timers) and before drawing, in scene node order then list order; a binding whose
 * source did not change since the last frame writes nothing. Reading and writing are plain
 * property accesses; text is formatted only when the value changes. The same values give the
 * same writes.
 *
 * @example
 * const binding = new PropertyBinding({ source: { component: "VehicleBody", output: "rpm" },
 *     target: { component: "AudioSource", property: "pitch" }, map: { inMin: 900, inMax: 7000, outMin: 0.8, outMax: 2 } },
 *     { source: car, target: engineSound });
 * binding.Evaluate();
 */
export class PropertyBinding {
    /**
     * The `PropertyBinding` component's fields, in the `SceneComponents` format. `source` and
     * `target` carry `picker` (`output` / `property`): an editor offers the outputs `SceneOutputs`
     * lists and the properties `Properties` lists.
     */
    static schema = Object.freeze({
        label: "Property Binding",
        fields: Object.freeze([
            field({ key: "source", type: "json", picker: "output", default: Object.freeze({ node: "", component: "", output: "" }), description: "What it reads: { node, component, output }, an output the component publishes (node: empty = this node)." }),
            field({ key: "target", type: "json", picker: "property", default: Object.freeze({ node: "", component: "", property: "" }), description: "What it writes: { node, component, property } (node: empty = this node)." }),
            field({ key: "map", type: "json", default: null, description: "Optional { inMin, inMax, outMin, outMax, clamp, curve }: maps the value from the input range onto the output range (curve: linear, smooth, easeIn, easeOut or [[x, y], ...])." }),
            field({ key: "format", type: "string", default: "", description: "Text targets: {value}, {value:N} (N decimals) or {value:time} (m:ss.mmm) are replaced by the value; empty: the value itself." }),
            field({ key: "enabled", type: "boolean", default: true, description: "Off: the target keeps its value." }),
        ]),
    });

    /** A binding's values over the schema defaults. @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        const resolved = SceneComponents.ResolveFields(PropertyBinding.schema.fields, values);
        const object = (/** @type {any} */ value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
        resolved.source = { node: "", component: "", output: "", ...object(resolved.source) };
        resolved.target = { node: "", component: "", property: "", ...object(resolved.target) };
        return resolved;
    }

    /**
     * The properties of a component a binding can write (empty for a component it does not
     * know; a `UICanvas` takes any data key).
     * @param {string} component
     * @returns {readonly Readonly<BindingProperty>[]}
     */
    static Properties(component) {
        return TARGETS.get(component)?.properties ?? [];
    }

    /**
     * How a known component's property is written (`writer(object, property, value)`), or null for
     * a component it does not know. Animation tracks on `<Component>.<field>` paths use it too.
     * @param {string} component
     * @returns {BindingWriter|null}
     */
    static Writer(component) {
        return TARGETS.get(component)?.write ?? null;
    }

    /** Components a binding knows how to write, in menu order. */
    static TargetComponents() {
        return [...TARGETS.keys()];
    }

    /** Whether `property` is a bindable property of `component` (any key on a UICanvas). @param {string} component @param {string} key */
    static HasProperty(component, key) {
        const target = TARGETS.get(component);
        return Boolean(target && (target.any || target.properties.some(item => item.key === key)));
    }

    /**
     * Declares a component a binding can write (a game's own): its properties and how to write
     * one (default: `object[property] = value`).
     * @param {string} component
     * @param {readonly BindingProperty[]} properties
     * @param {BindingWriter} [write]
     */
    static RegisterTarget(component, properties, write = writeProperty) {
        TARGETS.set(component, { any: false, write, properties: Object.freeze(properties.map(item => Object.freeze({ ...item }))) });
    }

    /**
     * Maps a value through a `map` (see the class notes).
     * @param {number} value @param {BindingMap} map
     */
    static Map(value, map) {
        const inMin = Number(map.inMin ?? 0), inMax = Number(map.inMax ?? 1), outMin = Number(map.outMin ?? 0), outMax = Number(map.outMax ?? 1);
        let x = inMax !== inMin ? (value - inMin) / (inMax - inMin) : value >= inMin ? 1 : 0;
        if (map.clamp !== false) x = x < 0 ? 0 : x > 1 ? 1 : x;
        return outMin + (outMax - outMin) * PropertyBinding.Curve(x, map.curve);
    }

    /**
     * A `map.curve` at x (0..1): `linear`, `smooth` (smoothstep), `easeIn` (x²), `easeOut`, or
     * `[[x, y], ...]` points (linear between them, flat past the ends).
     * @param {number} x @param {string|number[][]|undefined} curve
     */
    static Curve(x, curve) {
        if (Array.isArray(curve)) {
            if (!curve.length) return x;
            if (x <= curve[0][0]) return curve[0][1];
            for (let i = 1; i < curve.length; i++) {
                const [x1, y1] = curve[i];
                if (x <= x1) {
                    const [x0, y0] = curve[i - 1];
                    return x1 > x0 ? y0 + (y1 - y0) * (x - x0) / (x1 - x0) : y1;
                }
            }
            return curve[curve.length - 1][1];
        }
        if (curve === "smooth") return x * x * (3 - 2 * x);
        if (curve === "easeIn") return x * x;
        if (curve === "easeOut") return 1 - (1 - x) * (1 - x);
        return x;
    }

    /** @param {string} format @returns {CompiledFormat} */
    static #compile(format) {
        /** @type {CompiledFormat} */
        const compiled = { parts: [], specs: [] };
        let last = 0;
        for (const match of format.matchAll(/\{value(?::([^}]*))?\}/g)) {
            compiled.parts.push(format.slice(last, match.index));
            compiled.specs.push(match[1] ?? null);
            last = (match.index ?? 0) + match[0].length;
        }
        compiled.parts.push(format.slice(last));
        return compiled;
    }

    /** @type {Map<string, CompiledFormat>} */
    static #formats = new Map();

    /**
     * A value as text through a `format` (see the class notes).
     * @param {any} value @param {string} [format]
     */
    static Format(value, format = "") {
        if (!format) return PropertyBinding.FormatValue(value, null);
        let compiled = PropertyBinding.#formats.get(format);
        if (!compiled) PropertyBinding.#formats.set(format, compiled = PropertyBinding.#compile(format));
        let text = compiled.parts[0];
        for (let i = 0; i < compiled.specs.length; i++) text += PropertyBinding.FormatValue(value, compiled.specs[i]) + compiled.parts[i + 1];
        return text;
    }

    /**
     * One value as text: `spec` null (numbers to at most 2 decimals), a digit count, or `time`.
     * @param {any} value @param {string|null} spec
     */
    static FormatValue(value, spec) {
        if (typeof value !== "number") return String(value);
        if (!Number.isFinite(value)) return String(value);
        if (spec === "time") {
            const sign = value < 0 ? "-" : "";
            const ms = Math.round(Math.abs(value) * 1000);
            const minutes = Math.floor(ms / 60000), seconds = Math.floor(ms / 1000) % 60;
            return `${sign}${minutes}:${String(seconds).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
        }
        if (spec !== null && /^\d$/.test(spec)) {
            const text = value.toFixed(Number(spec));
            return /^-0(\.0*)?$/.test(text) ? text.slice(1) : text;
        }
        return String(Math.round(value * 100) / 100);
    }

    /** The source value of the last write (a binding writes only when it changes). */
    #last = undefined;
    #written = false;

    /**
     * @param {Record<string, any>} values - `PropertyBinding` component values.
     * @param {Object} options
     * @param {any} options.source - The source component's runtime object (`VehicleBody`, `LapTimer`...).
     * @param {any} options.target - The target component's runtime object (`UIElement`, `AudioSource`...).
     * @param {string} [options.name]
     */
    constructor(values, { source, target, name = "binding" }) {
        const settings = PropertyBinding.Resolve(values);
        if (!source || typeof source !== "object") throw new TypeError("PropertyBinding: `source` must be the source component's runtime object.");
        if (!target || typeof target !== "object") throw new TypeError("PropertyBinding: `target` must be the target component's runtime object.");
        this.name = name;
        this.settings = settings;
        this.source = source;
        this.target = target;
        /** The output read (`source.output`). */
        this.output = String(settings.source.output);
        /** The property written (`target.property`). */
        this.property = String(settings.target.property);
        const component = String(settings.target.component);
        const known = TARGETS.get(component);
        /** @type {BindingWriter} */
        this.write = known?.write ?? writeProperty;
        /** @type {"number"|"string"|"boolean"} What the property holds. */
        this.type = known?.properties.find(item => item.key === this.property)?.type
            ?? (typeof target.settings?.[this.property] === "string" || typeof target[this.property] === "string" || settings.format ? "string" : "number");
        /** @type {BindingMap|null} */
        this.map = settings.map && typeof settings.map === "object" && !Array.isArray(settings.map) ? settings.map : null;
        this.format = String(settings.format ?? "");
        this.enabled = settings.enabled !== false;
        /** The value last written. @type {any} */
        this.value = undefined;
        /** Writes done (the source changed). */
        this.writes = 0;
    }

    /** The source's output now. */
    Read() {
        return this.source[this.output];
    }

    /** The value the target gets for a source value (map, then the property's type and format). @param {any} raw */
    Convert(raw) {
        let value = raw;
        if (this.map) value = PropertyBinding.Map(typeof value === "boolean" ? (value ? 1 : 0) : Number(value), this.map);
        if (this.type === "string") return PropertyBinding.Format(value, this.format);
        if (this.type === "boolean") return typeof value === "boolean" ? value : Number(value) > 0;
        return typeof value === "boolean" ? (value ? 1 : 0) : Number(value);
    }

    /**
     * Reads the source and writes the target when the source changed (or on the first call).
     * @returns {boolean} Whether it wrote.
     */
    Evaluate() {
        if (!this.enabled) return false;
        const raw = this.source[this.output];
        if (this.#written && (raw === this.#last || (raw !== raw && this.#last !== this.#last))) return false;
        this.#last = raw;
        this.#written = true;
        const value = this.Convert(raw);
        if (this.type === "number" && !Number.isFinite(value)) return false;
        this.value = value;
        this.write(this.target, this.property, value);
        this.writes++;
        return true;
    }

    /** Forgets the last value, so the next `Evaluate` writes. */
    Invalidate() {
        this.#written = false;
    }

    /** Whether the output is one the source component declares (`SceneOutputs`; true when it declares none). */
    get declared() {
        const component = String(this.settings.source.component);
        return !SceneOutputs.Has(component) || SceneOutputs.Find(component, this.output) !== null;
    }
}
