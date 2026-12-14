/** A problem found in a binding. @typedef {{ path: string, message: string }} SceneBindingIssue */
/**
 * One binding of a scene, checked against the document (no runtime objects yet).
 * @typedef {Object} SceneBindingEntry
 * @property {string} node - Id of the node that carries it.
 * @property {number} index - Its index in the node's list (0 for a single binding).
 * @property {string} path - Where it is in the scene, for messages.
 * @property {Record<string, any>} values - Resolved values (`PropertyBinding.Resolve`).
 * @property {string} source - Source node id.
 * @property {string} target - Target node id.
 */
/**
 * Finds a node's runtime object for one of its components: `(nodeId, component) => object|null`
 * (the level's vehicles, lap timers, UI elements, audio sources, emitters, lights...).
 * @typedef {(node: string, component: string) => any} SceneBindingResolver
 */
/**
 * Starts a scene's `PropertyBinding` components: each becomes a `PropertyBinding` between the
 * runtime objects `resolve` finds, evaluated by `Evaluate()` once per frame in a fixed order
 * (scene node order, then list order). `Level3D.BuildFromScene` attaches it after the physics,
 * vehicles, triggers and lap timers, and evaluates it each frame after the fixed steps, before
 * drawing.
 *
 * A source or target node that does not exist, a component the node does not have, an output
 * the source component does not publish (`SceneOutputs`) or a property the target does not take
 * (`PropertyBinding.Properties`) is reported with its path (`issues`, and a console warning) and
 * that binding is skipped; `strict: true` throws instead. `Compile` runs the document checks
 * alone (an editor's validation).
 *
 * @example
 * const bindings = SceneBindings.Attach(scene, { resolve: (node, component) => objects[node]?.[component] });
 * bindings.Evaluate();   // each frame
 */
export class SceneBindings {
    /**
     * The scene's bindings, checked against the document.
     * @param {SceneDocument|Object} document
     * @returns {{ entries: SceneBindingEntry[], issues: SceneBindingIssue[] }}
     */
    static Compile(document: SceneDocument | any): {
        entries: SceneBindingEntry[];
        issues: SceneBindingIssue[];
    };
    /**
     * @param {SceneDocument|Object} document
     * @param {Object} options
     * @param {SceneBindingResolver} options.resolve - A node's runtime object for a component.
     * @param {boolean} [options.strict] - Throw on the first problem instead of skipping the binding.
     * @returns {SceneBindingsSet}
     */
    static Attach(document: SceneDocument | any, { resolve, strict }: {
        resolve: SceneBindingResolver;
        strict?: boolean;
    }): SceneBindingsSet;
}
/** The bindings `SceneBindings.Attach` started, in evaluation order. */
export class SceneBindingsSet {
    name: string;
    /** @type {PropertyBinding[]} In evaluation order. */
    bindings: PropertyBinding[];
    /** @type {string[]} Node id of each binding. */
    nodes: string[];
    /** @type {SceneBindingIssue[]} Bindings skipped, and why. */
    issues: SceneBindingIssue[];
    /** Frames evaluated. */
    frames: number;
    /** @param {string} node @param {PropertyBinding} binding */
    Add(node: string, binding: PropertyBinding): void;
    /** The bindings a node carries, in order. @param {string} node */
    Find(node: string): PropertyBinding[];
    /** Whether the scene has any binding running. */
    get active(): boolean;
    /**
     * Evaluates every binding once, in order (call once per frame, after the fixed steps).
     * @returns {number} Bindings that wrote (their source changed).
     */
    Evaluate(): number;
}
/**
 * A problem found in a binding.
 */
export type SceneBindingIssue = {
    path: string;
    message: string;
};
/**
 * One binding of a scene, checked against the document (no runtime objects yet).
 */
export type SceneBindingEntry = {
    /**
     * - Id of the node that carries it.
     */
    node: string;
    /**
     * - Its index in the node's list (0 for a single binding).
     */
    index: number;
    /**
     * - Where it is in the scene, for messages.
     */
    path: string;
    /**
     * - Resolved values (`PropertyBinding.Resolve`).
     */
    values: Record<string, any>;
    /**
     * - Source node id.
     */
    source: string;
    /**
     * - Target node id.
     */
    target: string;
};
/**
 * Finds a node's runtime object for one of its components: `(nodeId, component) => object|null`
 * (the level's vehicles, lap timers, UI elements, audio sources, emitters, lights...).
 */
export type SceneBindingResolver = (node: string, component: string) => any;
import { SceneDocument } from "./SceneDocument.js";
import { PropertyBinding } from "./PropertyBinding.js";
