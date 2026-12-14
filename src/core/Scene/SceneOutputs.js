// @ts-check
import { SceneDocument } from "./SceneDocument.js";

/**
 * One value a component publishes for others to read (a `PropertyBinding` source, a HUD, a
 * telemetry panel): a plain property of the component's runtime object, by `key`.
 * @typedef {Object} SceneOutput
 * @property {string} key - The runtime property (`vehicle.speedKmh`).
 * @property {"number"|"boolean"|"string"} type
 * @property {string} [unit] - Shown next to the value (`km/h`, `rpm`, `s`).
 * @property {string} [label] - Short name for a picker (default: the key).
 * @property {string} [description]
 * @property {number} [min] - Typical range (a binding's default `map` input range).
 * @property {number} [max]
 */

/**
 * One output of one node of a scene, as an editor's source picker lists it.
 * @typedef {{ node: string, name: string, component: string, output: SceneOutput }} SceneOutputEntry
 */

/** @param {SceneOutput} spec @returns {Readonly<SceneOutput>} */
const output = spec => Object.freeze({ ...spec });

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
    /** @type {Map<string, readonly Readonly<SceneOutput>[]>} */
    static #byComponent = new Map([
        ["ParticleEmitter", Object.freeze([
            output({ key: "count", type: "number", label: "Particles", description: "Particles alive.", min: 0 }),
        ])],
        ["AudioSource", Object.freeze([
            output({ key: "playing", type: "boolean", description: "The clip is playing." }),
        ])],
    ]);

    /**
     * Declares (or replaces) the outputs a component publishes.
     * @param {string} component - Component name (`node.components.<name>`).
     * @param {readonly Partial<SceneOutput>[]} outputs
     * @returns {readonly Readonly<SceneOutput>[]} The stored (frozen) list.
     */
    static Register(component, outputs) {
        if (typeof component !== "string" || !component) throw new TypeError("SceneOutputs.Register: a component name is required.");
        if (!Array.isArray(outputs)) throw new TypeError(`SceneOutputs.Register(${JSON.stringify(component)}): outputs must be a list of { key, type }.`);
        const list = Object.freeze(outputs.map(item => {
            if (!item || typeof item.key !== "string" || !item.key) throw new TypeError(`SceneOutputs.Register(${JSON.stringify(component)}): every output needs a key.`);
            return Object.isFrozen(item) ? /** @type {Readonly<SceneOutput>} */ (item) : output(/** @type {SceneOutput} */ ({ type: "number", ...item }));
        }));
        SceneOutputs.#byComponent.set(component, list);
        return list;
    }

    /** The outputs a component publishes (empty when it publishes none). @param {string} component */
    static Outputs(component) {
        return SceneOutputs.#byComponent.get(component) ?? [];
    }

    /** Whether a component publishes outputs. @param {string} component */
    static Has(component) {
        return SceneOutputs.#byComponent.has(component);
    }

    /** One declared output, or null. @param {string} component @param {string} key */
    static Find(component, key) {
        return SceneOutputs.Outputs(component).find(item => item.key === key) ?? null;
    }

    /** Components that publish outputs, in registration order. */
    static Components() {
        return [...SceneOutputs.#byComponent.keys()];
    }

    /**
     * Every output of a scene's nodes, in node order then component order then output order:
     * what a `source` picker offers.
     * @param {SceneDocument|Object} document
     * @returns {SceneOutputEntry[]}
     */
    static List(document) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        /** @type {SceneOutputEntry[]} */
        const result = [];
        for (const node of doc.Nodes()) {
            for (const component of Object.keys(doc.Components(node))) {
                for (const item of SceneOutputs.Outputs(component)) result.push({ node: node.id, name: node.name ?? node.id, component, output: item });
            }
        }
        return result;
    }
}
