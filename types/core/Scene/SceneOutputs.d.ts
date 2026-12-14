/**
 * The published-outputs registry: which values each component's runtime object publishes (its
 * declared readable properties). A component declares them next to its fields, as
 * `static outputs` (and `schema.outputs`, so `NODE_COMPONENT_SCHEMAS` carries them):
 *
 * ```js
 * static outputs = Object.freeze([{ key: "speedKmh", type: "number", unit: "km/h" }]);
 * ```
 *
 * An editor lists them to pick a binding's `source` (`List(document)`), and `PropertyBinding`
 * checks a source's `output` against them. Outputs are read as plain properties each frame, so
 * publishing one costs nothing. The engine's 3D components register theirs when
 * `NODE_COMPONENT_SCHEMAS` loads (`VehicleBody`, `VehicleWheel`, `LapTimer`); a game registers its
 * own with `Register`.
 *
 * @example
 * SceneOutputs.Outputs("VehicleBody").map(item => item.key);   // ["speedKmh", "speed", "rpm", ...]
 * SceneOutputs.List(scene);   // [{ node: "car", component: "VehicleBody", output: { key: "speedKmh", ... } }, ...]
 */
export class SceneOutputs {
    /**
     * Declares (or replaces) the outputs a component publishes.
     * @param {string} component - Component name (`node.components.<name>`).
     * @param {readonly Partial<SceneOutput>[]} outputs
     * @returns {readonly Readonly<SceneOutput>[]} The stored (frozen) list.
     */
    static Register(component: string, outputs: readonly Partial<SceneOutput>[]): readonly Readonly<SceneOutput>[];
    /** The outputs a component publishes (empty when it publishes none). @param {string} component */
    static Outputs(component: string): readonly Readonly<SceneOutput>[];
    /** Whether a component publishes outputs. @param {string} component */
    static Has(component: string): boolean;
    /** One declared output, or null. @param {string} component @param {string} key */
    static Find(component: string, key: string): Readonly<SceneOutput>;
    /** Components that publish outputs, in registration order. */
    static Components(): string[];
    /**
     * Every output of a scene's nodes, in node order then component order then output order:
     * what a `source` picker offers.
     * @param {SceneDocument|Object} document
     * @returns {SceneOutputEntry[]}
     */
    static List(document: SceneDocument | any): SceneOutputEntry[];
}
/**
 * One value a component publishes for others to read (a `PropertyBinding` source, a HUD, a
 * telemetry panel): a plain property of the component's runtime object, by `key`.
 */
export type SceneOutput = {
    /**
     * - The runtime property (`vehicle.speedKmh`).
     */
    key: string;
    type: "number" | "boolean" | "string";
    /**
     * - Shown next to the value (`km/h`, `rpm`, `s`).
     */
    unit?: string;
    /**
     * - Short name for a picker (default: the key).
     */
    label?: string;
    description?: string;
    /**
     * - Typical range (a binding's default `map` input range).
     */
    min?: number;
    max?: number;
};
/**
 * One output of one node of a scene, as an editor's source picker lists it.
 */
export type SceneOutputEntry = {
    node: string;
    name: string;
    component: string;
    output: SceneOutput;
};
import { SceneDocument } from "./SceneDocument.js";
