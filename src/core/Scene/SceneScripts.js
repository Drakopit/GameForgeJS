// @ts-check
import { Component } from "../Component.js";
import { SceneDocument } from "./SceneDocument.js";

/**
 * Scene scripts: the project components a scene's nodes use, created on those nodes with the
 * values the editor's Inspector saved (Unity's serialized fields / Godot's `@export`).
 *
 * - `Load(assets, importScript)` imports every script a loaded scene or prefab node lists in
 *   `scripts` (project-relative paths; a `.ts` script loads as the `.js` it compiles to) with the
 *   project's `importScript` and registers the `Component` classes they export. `BootstrapGame`
 *   calls it after loading the manifest (its `importScript` option).
 *   `Register(...classes)` adds classes by hand (imported statically).
 * - `Attach(level, scene)` gives each node a component for each registered class named in its
 *   `components` and for each component class its `scripts` export. The node's values are passed
 *   to the constructor as options, then set on the instance's field of the same name, so
 *   `speed = 400` (a class field) and `constructor({ speed = 400 })` both take the Inspector's
 *   value; a `Vector2D` / `Vector3D` / colour object keeps its type and takes the stored numbers.
 *   A node reference `{ "$node": "<node id>" }` is set to that node's entity before any `OnStart`
 *   (null, with a warning, when the scene has no such node).
 *
 * `Level3D.BuildFromScene` attaches them itself; a 2D level that creates its own GameObjects
 * passes them with `entity`.
 *
 * @example
 * // A 2D level: one GameObject per node, then the scene's scripts on them.
 * const entities = new Map(scene.Nodes().map(node => [node.id, this.AddEntity(this.CreateEntity(scene, node))]));
 * SceneScripts.Attach(this, scene, { entity: node => entities.get(node.id), options: () => ({ screen: this.screen }) });
 */
export class SceneScripts {
    /** The key of a stored node reference: `{ "$node": "<node id>" }`. */
    static NODE_REF = "$node";

    /** @type {Map<string, Function>} name -> class */
    static #classes = new Map();
    /** @type {Map<string, string[]>} script path -> names of the component classes it exports */
    static #scripts = new Map();

    /** True for a stored node reference (`{ "$node": "<id>" }`). */
    /** @param {any} value */
    static IsNodeRef(value) {
        return value !== null && typeof value === "object" && !Array.isArray(value) && typeof value[SceneScripts.NODE_REF] === "string";
    }

    /**
     * Registers component classes by hand; a scene names each by its class name.
     * @param {...Function} types
     * @returns {typeof SceneScripts}
     */
    static Register(...types) {
        for (const type of types) if (typeof type === "function" && type.name) SceneScripts.#classes.set(type.name, type);
        return SceneScripts;
    }

    /**
     * The registered class of a component name, or null.
     * @param {string} name
     * @returns {Function|null}
     */
    static Get(name) {
        return SceneScripts.#classes.get(name) ?? null;
    }

    /**
     * The names of the component classes a loaded script exports (empty when it is not loaded or
     * failed to load).
     * @param {string} path - Project-relative script path, as a node lists it.
     * @returns {string[]}
     */
    static Exports(path) {
        return [...(SceneScripts.#scripts.get(path) ?? [])];
    }

    /** Forgets every registered class and loaded script (tests, a new game). */
    static Clear() {
        SceneScripts.#classes.clear();
        SceneScripts.#scripts.clear();
    }

    /**
     * The script paths the loaded scenes' and prefab files' nodes (and scene prefabs) list.
     * @param {{ jsons?: Record<string, any> } | null | undefined} assets
     * @returns {string[]}
     */
    static Paths(assets) {
        const paths = new Set();
        for (const data of Object.values(assets?.jsons ?? {})) {
            if (!SceneDocument.IsScene(data) && !SceneDocument.IsPrefab(data)) continue;
            const holders = [...(Array.isArray(data.nodes) ? data.nodes : []), ...Object.values(data.prefabs ?? {})];
            for (const holder of holders) for (const path of Array.isArray(holder?.scripts) ? holder.scripts : []) paths.add(String(path));
        }
        return [...paths];
    }

    /**
     * Imports the scripts the loaded scenes list (see `Paths`) with the project's `importScript`
     * and registers the component classes they export. A script that fails to load is reported
     * and gives no components. Without `importScript` nothing is loaded (the engine never builds
     * an import path itself: the project's own module imports its files).
     * @param {{ jsons?: Record<string, any> } | null | undefined} assets - The game's assets (AssetManager).
     * @param {((path: string) => Promise<Record<string, any>>) | null} [importScript] - Imports a project
     *   file by its project-relative path (`.ts` scripts are passed as the `.js` they compile to),
     *   e.g. ``path => import(`./${path}`)`` in the project's root main.js.
     * @returns {Promise<typeof SceneScripts>}
     */
    static async Load(assets, importScript = null) {
        if (typeof importScript !== "function") return SceneScripts;
        const paths = SceneScripts.Paths(assets).filter(path => !SceneScripts.#scripts.has(path));
        await Promise.all(paths.map(async path => {
            const names = [];
            try {
                const module = await importScript(path.replace(/\.ts$/i, ".js"));
                for (const value of Object.values(module ?? {})) {
                    if (typeof value !== "function" || !(value.prototype instanceof Component)) continue;
                    SceneScripts.#classes.set(value.name, value);
                    names.push(value.name);
                }
            } catch (error) {
                console.error(`[GameForgeJS] Script ${path} could not be loaded:`, error);
            }
            SceneScripts.#scripts.set(path, names);
        }));
        return SceneScripts;
    }

    /**
     * The components a node gets: `[name, class, values]` for each registered class its
     * `components` name, then each component class its `scripts` export.
     * @param {SceneDocument} scene
     * @param {Record<string, any>} node
     * @returns {[string, Function, Record<string, any>][]}
     */
    static ComponentsOf(scene, node) {
        const values = scene.Components(node);
        const names = Object.keys(values).filter(name => SceneScripts.#classes.has(name));
        for (const path of scene.Scripts(node)) {
            for (const name of SceneScripts.#scripts.get(path) ?? []) if (!names.includes(name)) names.push(name);
        }
        return names.map(name => [name, /** @type {Function} */ (SceneScripts.#classes.get(name)), values[name] ?? {}]);
    }

    /**
     * Creates a component from its scene values: constructor options, then the fields of the same
     * name. `extra` options (a screen, bounds...) go to the constructor only. Node references are
     * left null and returned in `refs` (Attach sets them).
     * @param {Function} Type - A Component class.
     * @param {Record<string, any>} [values]
     * @param {Record<string, any>} [extra]
     * @returns {{ component: any, refs: [string, string][] }} refs: [field, node id]
     */
    static Create(Type, values = {}, extra = {}) {
        /** @type {Record<string, any>} */
        const plain = {};
        /** @type {[string, string][]} */
        const refs = [];
        for (const [key, value] of Object.entries(values ?? {})) {
            if (SceneScripts.IsNodeRef(value)) refs.push([key, value[SceneScripts.NODE_REF]]);
            else plain[key] = value;
        }
        const component = new /** @type {any} */ (Type)({ ...copy(plain), ...extra });
        for (const [key, value] of Object.entries(plain)) if (key in component && !(key in extra)) assign(component, key, value);
        for (const [key] of refs) if (key in component) component[key] = null;
        return { component, refs };
    }

    /**
     * Adds the scene's scripts to its nodes' entities and sets their node references, before any
     * `OnStart` (call it before the level starts, or the entities are added). A node with
     * components and a node one references get an entity: `entity(node)`'s, else a new
     * `SceneEntity` (with `object(node)` as its `object`) added to the level.
     * @param {{ AddEntity?: (entity: any) => any } | null} level
     * @param {SceneDocument|Object} document - Scene (document or JSON).
     * @param {Object} [options]
     * @param {(node: any) => any} [options.entity] - The level's own entity of a node (or null).
     * @param {(node: any) => any} [options.object] - A node's runtime object (3D: its meshes or Transform3D).
     * @param {Record<string, any> | ((name: string, node: any) => Record<string, any> | null | undefined)} [options.options] - Constructor-only options (per component name).
     * @param {string[]} [options.skip] - Component names the level creates itself.
     * @returns {SceneScriptsSet}
     */
    static Attach(level, document, { entity = () => null, object = () => null, options = {}, skip = [] } = {}) {
        const scene = document instanceof SceneDocument ? document : new SceneDocument(document);
        /** @type {Map<string, any>} */
        const entities = new Map();
        const entityOf = (/** @type {any} */ node) => {
            if (entities.has(node.id)) return entities.get(node.id);
            let target = entity(node) ?? null;
            if (!target) {
                target = new SceneEntity({ name: node.name ?? node.id, nodeId: node.id, object: object(node) ?? null });
                level?.AddEntity?.(target);
            }
            target.nodeId ??= node.id;
            entities.set(node.id, target);
            return target;
        };
        const components = [];
        const refs = [];
        for (const node of scene.Nodes()) {
            const list = SceneScripts.ComponentsOf(scene, node).filter(([name]) => !skip.includes(name));
            if (!list.length) continue;
            const owner = entityOf(node);
            for (const [name, Type, values] of list) {
                const extra = (typeof options === "function" ? options(name, node) : options) ?? {};
                const created = SceneScripts.Create(Type, values, extra);
                owner.AddComponent(created.component);
                components.push(created.component);
                for (const [key, id] of created.refs) refs.push({ component: created.component, key, id });
            }
        }
        for (const { component, key, id } of refs) {
            const node = scene.Node(id);
            if (!node) console.warn(`[GameForgeJS] ${component.constructor.name}.${key}: no node "${id}" in the scene.`);
            component[key] = node ? entityOf(node) : null;
        }
        return new SceneScriptsSet(entities, components);
    }
}

/** What `SceneScripts.Attach` created: the nodes' entities and their script components. */
export class SceneScriptsSet {
    /** @param {Map<string, any>} entities @param {any[]} components */
    constructor(entities, components) {
        /** node id -> entity (the level's own, or a SceneEntity). */
        this.entities = entities;
        /** Every component created, in scene order. */
        this.components = components;
    }

    /** The entity of a node id, or null. */
    /** @param {string} id */
    Find(id) {
        return this.entities.get(id) ?? null;
    }
}

/**
 * The entity `SceneScripts.Attach` creates for a node the level has none for (3D scenes): it
 * carries the node's `name`, `nodeId` and runtime `object` (3D: `{ root, meshes, model }` or the
 * node's Transform3D; `mesh` is its first mesh) and runs its components' lifecycle.
 */
export class SceneEntity {
    /** @param {{ name?: string, nodeId?: string|null, object?: any }} [fields] */
    constructor({ name = "Entity", nodeId = null, object = null } = {}) {
        this.name = name;
        this.nodeId = nodeId;
        this.object = object;
        this.mesh = object?.meshes?.[0] ?? null;
        this.active = true;
        /** @type {any[]} */
        this.components = [];
        /** @type {any} */
        this.level = null;
        /** @type {any} */
        this.context = null;
        this._started = false;
    }

    /** Adds a component (it starts now when the entity already has). */
    /** @param {any} component */
    AddComponent(component) {
        if (!component) return null;
        if (this.components.includes(component)) return component;
        if (component.owner && component.owner !== this) throw new Error("A component already belongs to another entity.");
        component.Attach?.(this);
        component.owner ??= this;
        this.components.push(component);
        if (this._started && component.enabled !== false) component.OnStart?.(this.context);
        return component;
    }

    /** The first component of a class or class name, or null. */
    /** @param {Function|string} typeOrName */
    GetComponent(typeOrName) {
        return this.components.find(component => (typeof typeOrName === "string" ? component.constructor.name === typeOrName : component instanceof typeOrName)) ?? null;
    }

    /** Removes a component (an instance, class or class name) and destroys it. */
    /** @param {any} typeOrInstance */
    RemoveComponent(typeOrInstance) {
        const index = this.components.findIndex(component => component === typeOrInstance
            || (typeof typeOrInstance === "string" && component.constructor.name === typeOrInstance)
            || (typeof typeOrInstance === "function" && component instanceof typeOrInstance));
        if (index < 0) return null;
        const [component] = this.components.splice(index, 1);
        try { component.OnDestroy?.(); } finally { component.Detach?.(); }
        return component;
    }

    OnStart() {
        if (this._started) return;
        this._started = true;
        for (const component of this.components) if (component.enabled !== false) component.OnStart?.(this.context);
    }

    /** @param {number} deltaTime */
    OnUpdate(deltaTime) {
        for (const component of this.components) if (component.enabled !== false) component.OnUpdate?.(deltaTime);
    }

    /** @param {number} deltaTime */
    OnFixedUpdate(deltaTime) {
        for (const component of this.components) if (component.enabled !== false) component.OnFixedUpdate?.(deltaTime);
    }

    OnDrawn() {
        for (const component of this.components) if (component.enabled !== false) component.OnDrawn?.();
    }

    OnDestroy() {
        for (const component of [...this.components]) this.RemoveComponent(component);
        this._started = false;
    }
}

/** A deep copy of an object or array value; other values as they are. */
/** @param {any} value @returns {any} */
function copy(value) {
    return value !== null && typeof value === "object" ? structuredClone(value) : value;
}

/** Sets one stored value on a field, keeping vector / colour objects (Vector3D, Color) as they are. */
/** @param {any} component @param {string} key @param {any} value */
function assign(component, key, value) {
    const current = component[key];
    if (Array.isArray(value) && current !== null && typeof current === "object" && !Array.isArray(current)) {
        const axes = "x" in current ? ["x", "y", "z", "w"] : "r" in current ? ["r", "g", "b", "a"] : null;
        if (axes) {
            value.forEach((item, index) => { if (axes[index] in current) current[axes[index]] = item; });
            return;
        }
    }
    try {
        component[key] = copy(value);
    } catch {
        // A getter without a setter: the constructor already had its option.
    }
}
