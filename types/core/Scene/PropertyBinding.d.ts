/** The scene component name (`node.components.PropertyBinding`). */
export const PROPERTY_BINDING_COMPONENT: "PropertyBinding";
/** Named `map.curve` shapes (a list of `[x, y]` points, 0..1 both, is a curve too). */
export const PROPERTY_BINDING_CURVES: readonly string[];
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
    static schema: Readonly<{
        label: "Property Binding";
        fields: readonly Readonly<Record<string, any>>[];
    }>;
    /** A binding's values over the schema defaults. @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * The properties of a component a binding can write (empty for a component it does not
     * know; a `UICanvas` takes any data key).
     * @param {string} component
     * @returns {readonly Readonly<BindingProperty>[]}
     */
    static Properties(component: string): readonly Readonly<BindingProperty>[];
    /**
     * How a known component's property is written (`writer(object, property, value)`), or null for
     * a component it does not know. Animation tracks on `<Component>.<field>` paths use it too.
     * @param {string} component
     * @returns {BindingWriter|null}
     */
    static Writer(component: string): BindingWriter | null;
    /** Components a binding knows how to write, in menu order. */
    static TargetComponents(): string[];
    /** Whether `property` is a bindable property of `component` (any key on a UICanvas). @param {string} component @param {string} key */
    static HasProperty(component: string, key: string): boolean;
    /**
     * Declares a component a binding can write (a game's own): its properties and how to write
     * one (default: `object[property] = value`).
     * @param {string} component
     * @param {readonly BindingProperty[]} properties
     * @param {BindingWriter} [write]
     */
    static RegisterTarget(component: string, properties: readonly BindingProperty[], write?: BindingWriter): void;
    /**
     * Maps a value through a `map` (see the class notes).
     * @param {number} value @param {BindingMap} map
     */
    static Map(value: number, map: BindingMap): number;
    /**
     * A `map.curve` at x (0..1): `linear`, `smooth` (smoothstep), `easeIn` (x²), `easeOut`, or
     * `[[x, y], ...]` points (linear between them, flat past the ends).
     * @param {number} x @param {string|number[][]|undefined} curve
     */
    static Curve(x: number, curve: string | number[][] | undefined): number;
    /**
     * A value as text through a `format` (see the class notes).
     * @param {any} value @param {string} [format]
     */
    static Format(value: any, format?: string): string;
    /**
     * One value as text: `spec` null (numbers to at most 2 decimals), a digit count, or `time`.
     * @param {any} value @param {string|null} spec
     */
    static FormatValue(value: any, spec: string | null): string;
    /**
     * @param {Record<string, any>} values - `PropertyBinding` component values.
     * @param {Object} options
     * @param {any} options.source - The source component's runtime object (`VehicleBody`, `LapTimer`...).
     * @param {any} options.target - The target component's runtime object (`UIElement`, `AudioSource`...).
     * @param {string} [options.name]
     */
    constructor(values: Record<string, any>, { source, target, name }: {
        source: any;
        target: any;
        name?: string;
    });
    name: string;
    settings: any;
    source: any;
    target: any;
    /** The output read (`source.output`). */
    output: string;
    /** The property written (`target.property`). */
    property: string;
    /** @type {BindingWriter} */
    write: BindingWriter;
    /** @type {"number"|"string"|"boolean"} What the property holds. */
    type: "number" | "string" | "boolean";
    /** @type {BindingMap|null} */
    map: BindingMap | null;
    format: string;
    enabled: boolean;
    /** The value last written. @type {any} */
    value: any;
    /** Writes done (the source changed). */
    writes: number;
    /** The source's output now. */
    Read(): any;
    /** The value the target gets for a source value (map, then the property's type and format). @param {any} raw */
    Convert(raw: any): string | number | boolean;
    /**
     * Reads the source and writes the target when the source changed (or on the first call).
     * @returns {boolean} Whether it wrote.
     */
    Evaluate(): boolean;
    /** Forgets the last value, so the next `Evaluate` writes. */
    Invalidate(): void;
    /** Whether the output is one the source component declares (`SceneOutputs`; true when it declares none). */
    get declared(): boolean;
    #private;
}
/**
 * Where a binding reads: an output a component publishes (`SceneOutputs`).
 */
export type BindingSource = {
    node?: string;
    component: string;
    output: string;
};
/**
 * Where a binding writes: a bindable property of a component (`PropertyBinding.Properties`).
 * `node` defaults to the node that carries the binding.
 */
export type BindingTarget = {
    node?: string;
    component: string;
    property: string;
};
/**
 * How the source value becomes the target value: `inMin..inMax` onto `outMin..outMax`, along
 * `curve`, clamped to the range unless `clamp` is false.
 */
export type BindingMap = {
    inMin?: number;
    inMax?: number;
    outMin?: number;
    outMax?: number;
    clamp?: boolean;
    curve?: string | number[][];
};
/**
 * A bindable property of a target component.
 */
export type BindingProperty = {
    key: string;
    type: "number" | "string" | "boolean";
    description?: string;
};
export type BindingWriter = (object: any, property: string, value: any) => void;
/**
 * One compiled `format` (literal parts between `{value...}` tokens).
 */
export type CompiledFormat = {
    parts: string[];
    specs: (string | null)[];
};
