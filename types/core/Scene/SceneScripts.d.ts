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
    static NODE_REF: string;
    /** True for a stored node reference (`{ "$node": "<id>" }`). */
    /** @param {any} value */
    static IsNodeRef(value: any): boolean;
    /**
     * Registers component classes by hand; a scene names each by its class name.
     * @param {...Function} types
     * @returns {typeof SceneScripts}
     */
    static Register(...types: Function[]): typeof SceneScripts;
    /**
     * The registered class of a component name, or null.
     * @param {string} name
     * @returns {Function|null}
     */
    static Get(name: string): Function | null;
    /**
     * The names of the component classes a loaded script exports (empty when it is not loaded or
     * failed to load).
     * @param {string} path - Project-relative script path, as a node lists it.
     * @returns {string[]}
     */
    static Exports(path: string): string[];
    /** Forgets every registered class and loaded script (tests, a new game). */
    static Clear(): void;
    /**
     * The script paths the loaded scenes' and prefab files' nodes (and scene prefabs) list.
     * @param {{ jsons?: Record<string, any> } | null | undefined} assets
     * @returns {string[]}
     */
    static Paths(assets: {
        jsons?: Record<string, any>;
    } | null | undefined): string[];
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
    static Load(assets: {
        jsons?: Record<string, any>;
    } | null | undefined, importScript?: ((path: string) => Promise<Record<string, any>>) | null): Promise<typeof SceneScripts>;
    /**
     * The components a node gets: `[name, class, values]` for each registered class its
     * `components` name, then each component class its `scripts` export.
     * @param {SceneDocument} scene
     * @param {Record<string, any>} node
     * @returns {[string, Function, Record<string, any>][]}
     */
    static ComponentsOf(scene: SceneDocument, node: Record<string, any>): [string, Function, Record<string, any>][];
    /**
     * Creates a component from its scene values: constructor options, then the fields of the same
     * name. `extra` options (a screen, bounds...) go to the constructor only. Node references are
     * left null and returned in `refs` (Attach sets them).
     * @param {Function} Type - A Component class.
     * @param {Record<string, any>} [values]
     * @param {Record<string, any>} [extra]
     * @returns {{ component: any, refs: [string, string][] }} refs: [field, node id]
     */
    static Create(Type: Function, values?: Record<string, any>, extra?: Record<string, any>): {
        component: any;
        refs: [string, string][];
    };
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
    static Attach(level: {
        AddEntity?: (entity: any) => any;
    } | null, document: SceneDocument | any, { entity, object, options, skip }?: {
        entity?: (node: any) => any;
        object?: (node: any) => any;
        options?: Record<string, any> | ((name: string, node: any) => Record<string, any> | null | undefined);
        skip?: string[];
    }): SceneScriptsSet;
}
/** What `SceneScripts.Attach` created: the nodes' entities and their script components. */
export class SceneScriptsSet {
    /** @param {Map<string, any>} entities @param {any[]} components */
    constructor(entities: Map<string, any>, components: any[]);
    /** node id -> entity (the level's own, or a SceneEntity). */
    entities: Map<string, any>;
    /** Every component created, in scene order. */
    components: any[];
    /** The entity of a node id, or null. */
    /** @param {string} id */
    Find(id: string): any;
}
/**
 * The entity `SceneScripts.Attach` creates for a node the level has none for (3D scenes): it
 * carries the node's `name`, `nodeId` and runtime `object` (3D: `{ root, meshes, model }` or the
 * node's Transform3D; `mesh` is its first mesh) and runs its components' lifecycle.
 */
export class SceneEntity {
    /** @param {{ name?: string, nodeId?: string|null, object?: any }} [fields] */
    constructor({ name, nodeId, object }?: {
        name?: string;
        nodeId?: string | null;
        object?: any;
    });
    name: string;
    nodeId: string;
    object: any;
    mesh: any;
    active: boolean;
    /** @type {any[]} */
    components: any[];
    /** @type {any} */
    level: any;
    /** @type {any} */
    context: any;
    _started: boolean;
    /** Adds a component (it starts now when the entity already has). */
    /** @param {any} component */
    AddComponent(component: any): any;
    /** The first component of a class or class name, or null. */
    /** @param {Function|string} typeOrName */
    GetComponent(typeOrName: Function | string): any;
    /** Removes a component (an instance, class or class name) and destroys it. */
    /** @param {any} typeOrInstance */
    RemoveComponent(typeOrInstance: any): any;
    OnStart(): void;
    /** @param {number} deltaTime */
    OnUpdate(deltaTime: number): void;
    /** @param {number} deltaTime */
    OnFixedUpdate(deltaTime: number): void;
    OnDrawn(): void;
    OnDestroy(): void;
}
import { SceneDocument } from "./SceneDocument.js";
