// @ts-check
import { SceneDocument } from "./SceneDocument.js";
import { SceneOutputs } from "./SceneOutputs.js";
import { PropertyBinding, PROPERTY_BINDING_COMPONENT } from "./PropertyBinding.js";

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
    static Compile(document) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        /** @type {SceneBindingEntry[]} */
        const entries = [];
        /** @type {SceneBindingIssue[]} */
        const issues = [];
        const find = (/** @type {string} */ id) => doc.Node(id) ?? doc.nodes.find(node => node.name === id) ?? null;
        for (const node of doc.Nodes()) {
            const raw = doc.Components(node)[PROPERTY_BINDING_COMPONENT];
            if (raw === undefined) continue;
            const base = `nodes[${JSON.stringify(node.id)}].components.${PROPERTY_BINDING_COMPONENT}`;
            const list = Array.isArray(raw) ? raw : [raw];
            list.forEach((item, index) => {
                const path = Array.isArray(raw) ? `${base}[${index}]` : base;
                if (!item || typeof item !== "object" || Array.isArray(item)) { issues.push({ path, message: "must be an object { source, target, map?, format? }" }); return; }
                const values = PropertyBinding.Resolve(item);
                const { source, target } = values;
                let valid = true;
                const fail = (/** @type {string} */ key, /** @type {string} */ message) => { issues.push({ path: `${path}.${key}`, message }); valid = false; };
                const sourceNode = source.node ? find(String(source.node)) : node;
                const targetNode = target.node ? find(String(target.node)) : node;
                if (!sourceNode) fail("source.node", `no node with id or name ${JSON.stringify(source.node)}`);
                if (!targetNode) fail("target.node", `no node with id or name ${JSON.stringify(target.node)}`);
                if (typeof source.component !== "string" || !source.component) fail("source.component", "a component name is required");
                if (typeof source.output !== "string" || !source.output) fail("source.output", "an output name is required");
                if (typeof target.component !== "string" || !target.component) fail("target.component", "a component name is required");
                if (typeof target.property !== "string" || !target.property) fail("target.property", "a property name is required");
                if (!valid) return;
                if (sourceNode && !SceneBindings.#hasComponent(doc, sourceNode, source.component)) fail("source.component", `node ${JSON.stringify(sourceNode.id)} has no ${source.component}`);
                if (targetNode && !SceneBindings.#hasComponent(doc, targetNode, target.component)) fail("target.component", `node ${JSON.stringify(targetNode.id)} has no ${target.component}`);
                if (SceneOutputs.Has(source.component) && !SceneOutputs.Find(source.component, source.output)) {
                    fail("source.output", `${source.component} publishes no output ${JSON.stringify(source.output)} (outputs: ${SceneOutputs.Outputs(source.component).map(output => output.key).join(", ")})`);
                }
                if (PropertyBinding.TargetComponents().includes(target.component) && !PropertyBinding.HasProperty(target.component, target.property)) {
                    fail("target.property", `${target.component} has no bindable property ${JSON.stringify(target.property)} (properties: ${PropertyBinding.Properties(target.component).map(item => item.key).join(", ")})`);
                }
                if (values.map !== null && (typeof values.map !== "object" || Array.isArray(values.map))) fail("map", "must be { inMin, inMax, outMin, outMax, clamp?, curve? }");
                if (!valid || !sourceNode || !targetNode) return;
                entries.push({ node: node.id, index, path, values, source: sourceNode.id, target: targetNode.id });
            });
        }
        return { entries, issues };
    }

    /** Whether a node has a component (a UI node's own type counts: a UIElement node is its UIElement). */
    /** @param {any} doc @param {any} node @param {string} component */
    static #hasComponent(doc, node, component) {
        return node.type === component || doc.Components(node)[component] !== undefined;
    }

    /**
     * @param {SceneDocument|Object} document
     * @param {Object} options
     * @param {SceneBindingResolver} options.resolve - A node's runtime object for a component.
     * @param {boolean} [options.strict] - Throw on the first problem instead of skipping the binding.
     * @returns {SceneBindingsSet}
     */
    static Attach(document, { resolve, strict = false }) {
        const doc = document instanceof SceneDocument ? document : new SceneDocument(document);
        const { entries, issues } = SceneBindings.Compile(doc);
        const set = new SceneBindingsSet();
        const report = (/** @type {string} */ path, /** @type {string} */ message) => {
            if (strict) throw new TypeError(`SceneBindings: ${path}: ${message}`);
            set.issues.push({ path, message });
            console.warn(`[GameForgeJS] ${path}: ${message}`);
        };
        for (const issue of issues) report(issue.path, issue.message);
        for (const entry of entries) {
            const { source, target } = entry.values;
            const sourceObject = resolve(entry.source, source.component) ?? null;
            const targetObject = resolve(entry.target, target.component) ?? null;
            if (!sourceObject) { report(`${entry.path}.source`, `node ${JSON.stringify(entry.source)} has no running ${source.component}`); continue; }
            if (!targetObject) { report(`${entry.path}.target`, `node ${JSON.stringify(entry.target)} has no running ${target.component}`); continue; }
            set.Add(entry.node, new PropertyBinding(entry.values, { source: sourceObject, target: targetObject, name: `${entry.node}[${entry.index}]` }));
        }
        return set;
    }
}

/** The bindings `SceneBindings.Attach` started, in evaluation order. */
export class SceneBindingsSet {
    constructor() {
        this.name = "bindings";
        /** @type {PropertyBinding[]} In evaluation order. */
        this.bindings = [];
        /** @type {string[]} Node id of each binding. */
        this.nodes = [];
        /** @type {SceneBindingIssue[]} Bindings skipped, and why. */
        this.issues = [];
        /** Frames evaluated. */
        this.frames = 0;
    }

    /** @param {string} node @param {PropertyBinding} binding */
    Add(node, binding) {
        this.bindings.push(binding);
        this.nodes.push(node);
    }

    /** The bindings a node carries, in order. @param {string} node */
    Find(node) {
        return this.bindings.filter((_, index) => this.nodes[index] === node);
    }

    /** Whether the scene has any binding running. */
    get active() {
        return this.bindings.length > 0;
    }

    /**
     * Evaluates every binding once, in order (call once per frame, after the fixed steps).
     * @returns {number} Bindings that wrote (their source changed).
     */
    Evaluate() {
        this.frames++;
        let writes = 0;
        const list = this.bindings;
        for (let i = 0; i < list.length; i++) if (list[i].Evaluate()) writes++;
        return writes;
    }
}
