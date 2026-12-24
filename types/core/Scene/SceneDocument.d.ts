/**
 * Reader for `gameforgejs.scene` documents (`*.gfscene.json`): the one scene
 * format shared by the engine and the GameForgeJS Editor, for 2D and 3D.
 *
 * ```json
 * {
 *   "format": "gameforgejs.scene", "version": 1, "dimension": "2d" | "3d",
 *   "id": "level_1", "name": "Level 1",
 *   "settings": { ...plain game settings: world size, camera, rules... },
 *   "layers":   [{ "id": "platforms", "name": "Platforms", "type": "Platform2D" }],
 *   "prefabs":  { "enemy": { "type": "Actor2D", "components": { ... } } },
 *   "nodes": [{
 *     "id": "ground", "name": "Ground", "type": "Platform2D", "layer": "platforms",
 *     "transform": { "position": [0, 480] },        // 2D: top-left corner; 3D: also rotation/scale
 *     "size": [416, 64],                             // 2D rectangle size (optional)
 *     "components": { "Sprite": { "terrain": "snow" }, "Collider": { "solid": true } },
 *     "prefab": "enemy", "parent": "room_1",        // optional
 *     "scripts": ["src/entities/Enemy.js"],         // optional, attached scripts
 *     "links": ["other_node"]                       // optional, routes / graphs
 *   }]
 * }
 * ```
 *
 * Prefabs: a node's `prefab` names either an entry of the scene's own `prefabs` (one node
 * template) or a prefab file (`*.gfprefab.json`, format `gameforgejs.prefab`): a node
 * hierarchy saved once and reused by every scene of a game. The instance node keeps its own
 * transform and overrides; the prefab root's components are inherited and its children appear
 * under the instance with ids `<instance>/<child>` (read-only: they are never written back).
 * Prefab files are found in the AssetManager's JSONs (list them in resources.json) or in the
 * `prefabs` option.
 *
 * Transforms are local to the parent node. Games read the
 * nodes they need, usually as plain records with `Items(layer)`, and build their
 * own ECS entities; the format adds no runtime behaviour of its own.
 *
 * Tools (the GameForgeJS Editor) write scenes through the same class:
 * `AddNode`, `RemoveNode`, `SetLocalPosition`, `SetWorldPosition`, `SetTransform`,
 * `SetSize`, `SetComponentField` / `SetComponent` (values equal to the prefab's stay
 * inherited), `SetScripts`, `SetLinks`, then `ToJSON()`. Writes keep the order of
 * existing keys, so saving an unchanged scene reproduces the file exactly.
 *
 * @example
 * const scene = new SceneDocument(context.assets.jsons.level_1);
 * const platforms = scene.Items('platforms');   // [{ id, x, y, width, height, terrain, solid, ... }]
 * const spawn = scene.WorldPosition(scene.Node('spawn'));
 *
 * @example
 * const doc = new SceneDocument(json, { copy: true });          // edit a copy
 * doc.SetWorldPosition(doc.Node('crate_1'), [120, 300]);
 * doc.SetComponentField(doc.Node('crate_1'), 'Sprite', 'asset', 'crate_red');
 * save(doc.ToJSON());
 */
export class SceneDocument {
    /**
     * Components whose runtime moves or finds nodes (animation, particles, audio, physics bodies
     * and characters): a 3D scene with any of them gives every node a transform in `ToManifest3D`.
     */
    static MOVING_COMPONENTS: readonly string[];
    /** Current format identifier. */
    static FORMAT: string;
    /** Earlier identifier, still accepted when reading. */
    static LEGACY_FORMATS: readonly string[];
    /** Highest format version this runtime understands. */
    static VERSION: number;
    /** Prefab file identifier (`*.gfprefab.json`). */
    static PREFAB_FORMAT: string;
    /** True when a value is a prefab file document. */
    static IsPrefab(value: any): boolean;
    /**
     * A new prefab file document from scene nodes: the first node without a parent (among them)
     * is the root; its position is cleared so instances place it.
     * @param {Record<string, any>} fields
     * @param {string} fields.id - Prefab id (what nodes write in `prefab`).
     * @param {"2d"|"3d"} fields.dimension
     * @param {Record<string, any>[]} fields.nodes - The root and its descendants (scene node shape).
     * @param {string} [fields.name]
     * @returns {Record<string, any>}
     */
    static CreatePrefab({ id, name, dimension, nodes }: Record<string, any>): Record<string, any>;
    /** Prefab documents loaded as JSON assets, by prefab id (and by resource name). */
    static LoadedPrefabs(assets?: any): {};
    /**
     * A new, empty scene document (plain JSON, ready for `new SceneDocument(...)`).
     * @param {Record<string, any>} fields
     * @param {"2d"|"3d"} fields.dimension
     * @param {string} [fields.id="scene"]
     * @param {string} [fields.name]
     * @param {Record<string, any>} [fields.settings]
     * @param {Record<string, any>[]} [fields.layers]
     * @param {Record<string, Record<string, any>>} [fields.prefabs]
     * @param {Record<string, any>[]} [fields.nodes]
     * @returns {Record<string, any>}
     */
    static Create({ dimension, id, name, settings, layers, prefabs, nodes }: Record<string, any>): Record<string, any>;
    /**
     * Prefab components merged under own components (own values win per field).
     * The same rule `Components(node)` applies; exposed for tools working on copies.
     * @param {Record<string, Record<string, any>>} [inherited={}] - Prefab components.
     * @param {Record<string, Record<string, any>>} [own={}] - Node components.
     * @returns {Record<string, Record<string, any>>}
     */
    static MergeComponents(inherited?: Record<string, Record<string, any>>, own?: Record<string, Record<string, any>>): Record<string, Record<string, any>>;
    /**
     * Returns true when a value looks like a scene document (any supported format id).
     * @param {*} value - Candidate JSON value.
     * @returns {boolean}
     */
    static IsScene(value: any): boolean;
    /**
     * Validates a scene document and returns it upgraded to the current format id.
     * @param {Record<string, any>} document - Parsed scene JSON.
     * @returns {Record<string, any>} The validated document (never mutated; legacy ids are normalized on a copy).
     */
    static Validate(document: Record<string, any>): Record<string, any>;
    /** Transforms a point using a scene matrix. */
    static TransformPoint(matrix: any, [x, y, z]: [any, any, number?]): any[];
    /**
     * @param {Record<string, any>} document - Parsed scene JSON.
     * @param {Record<string, any>} [options]
     * @param {boolean} [options.copy=false] - Work on a deep copy (use it before writing).
     * @param {Record<string, Record<string, any>>} [options.prefabs] - Prefab files by id (default: the prefab
     *   documents among the AssetManager's JSONs).
     * @param {{ ApplyComponents(components: Record<string, Record<string, any>>): Record<string, Record<string, any>> }|null} [options.quality]
     *   MF-16: a quality profile (`QualityProfile` of `gameforgejs/3d`) whose light, material and component
     *   overrides `Components` applies to what it returns. The scene data is not changed (a
     *   runtime view: `Level3D.BuildFromScene` builds through one).
     * @throws {TypeError|RangeError} When the document is not a valid scene.
     */
    constructor(document: Record<string, any>, { copy, prefabs, quality }?: Record<string, any>);
    data: any;
    library: any;
    /** The quality profile `Components` applies (null: the components as authored). */
    quality: any;
    /** Nodes with prefab children expanded (Reindex). @type {Record<string, any>[]} */
    nodes: Record<string, any>[];
    /** @type {Map<string, Record<string, any>>} */
    byId: Map<string, Record<string, any>>;
    /** The root node of a prefab file, or null. */
    PrefabFile(name: any): any;
    /**
     * Rebuilds the node index: the document's nodes plus, right after each instance of a prefab
     * file, that prefab's children (ids `<instance>/<child>`, `instance` set to the instance id).
     * Called by the write methods; call it after editing `data.nodes` directly.
     */
    Reindex(): void;
    /** @returns {string} Scene display name. */
    get name(): string;
    /** @returns {"2d"|"3d"} Scene dimension. */
    get dimension(): "2d" | "3d";
    /** @returns {Record<string, any>} Free-form scene settings (world size, camera, rules...). */
    get settings(): Record<string, any>;
    /** @returns {Record<string, any>[]} Declared layers, in draw order. */
    get layers(): Record<string, any>[];
    /** @returns {Record<string, Record<string, any>>} Prefabs nodes can inherit from. */
    get prefabs(): Record<string, Record<string, any>>;
    /**
     * @param {string} id - Node id.
     * @returns {Record<string, any>|null} The node, or null.
     */
    Node(id: string): Record<string, any> | null;
    /**
     * Nodes filtered by layer, type and/or parent, in document order.
     * @param {Record<string, any>} [filter] - Optional filters.
     * @param {string} [filter.layer] - Layer id.
     * @param {string} [filter.type] - Node type (e.g. "Prop2D").
     * @param {string|null} [filter.parent] - Parent id; null selects root nodes.
     * @returns {Record<string, any>[]}
     */
    Nodes({ layer, type, parent }?: Record<string, any>): Record<string, any>[];
    /**
     * Local position of a node (relative to its parent).
     * @param {Record<string, any>} node - Scene node.
     * @returns {number[]} [x, y] or [x, y, z].
     */
    LocalPosition(node: Record<string, any>): number[];
    /**
     * Composes the local transform and every ancestor into a scene-space matrix.
     * Children inherit their parent's full transform, scale included (as in most engines):
     * a part authored under a scaled parent keeps its proportions relative to that parent.
     */
    WorldMatrix(node: any): any;
    /** Returns the scene-space origin of a local node. */
    WorldPosition(node: any): any[];
    /**
     * Size of a node: `size` when present, otherwise `fallback`.
     * @param {Record<string, any>} node - Scene node.
     * @param {number[]} [fallback=[0, 0]] - Size used when the node has none.
     * @returns {number[]}
     */
    Size(node: Record<string, any>, fallback?: number[]): number[];
    /**
     * Axis-aligned rectangle of a 2D node in scene space.
     * @param {Record<string, any>} node - Scene node.
     * @returns {{x: number, y: number, width: number, height: number}}
     */
    Rect(node: Record<string, any>): {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    /**
     * Center of a 2D node's rectangle in scene space (its position when it has no size).
     * @param {Record<string, any>} node - Scene node.
     * @returns {number[]} [x, y].
     */
    Center(node: Record<string, any>): number[];
    /**
     * The prefab a node inherits from, or null.
     * @param {Record<string, any>} node - Scene node.
     * @returns {Record<string, any>|null}
     */
    Prefab(node: Record<string, any>): Record<string, any> | null;
    /**
     * All components of a node, merged over its prefab's (node values win per field), with the
     * document's quality profile applied (see the constructor's `quality`). A fresh copy.
     * @param {Record<string, any>} node - Scene node.
     * @param {Record<string, any>} [options]
     * @param {boolean} [options.inherit=true] - Include the prefab's components.
     * @returns {Record<string, Record<string, any>>}
     */
    Components(node: Record<string, any>, { inherit }?: Record<string, any>): Record<string, Record<string, any>>;
    /**
     * A named component of a node (merged over its prefab's), or `fallback`.
     * @param {Record<string, any>} node - Scene node.
     * @param {string} name - Component name (e.g. "Data", "Sprite").
     * @param {Record<string, any>} [fallback={}] - Returned when the component is missing.
     * @returns {Record<string, any>}
     */
    Component(node: Record<string, any>, name: string, fallback?: Record<string, any>): Record<string, any>;
    /**
     * A node as one plain record: identity, transform and every component field.
     * 2D: `{ id, name?, x, y, width?, height?, ...fields }` (x/y in scene space).
     * 3D: `{ id, name?, position, rotation, scale, ...fields }` (position in scene space).
     * @param {Record<string, any>} node - Scene node.
     * @param {Record<string, any>} [options]
     * @param {boolean} [options.inherit=true] - Include the prefab's component fields.
     * @returns {Record<string, any>}
     */
    Item(node: Record<string, any>, { inherit }?: Record<string, any>): Record<string, any>;
    /**
     * The nodes of a layer as plain records (see `Item`), in document order.
     * @param {string} layer - Layer id.
     * @param {Record<string, any>} [options] - Passed to `Item`.
     * @returns {Record<string, any>[]}
     */
    Items(layer: string, options?: Record<string, any>): Record<string, any>[];
    /**
     * A prefab's component fields as one plain record (e.g. enemy defaults).
     * @param {string} name - Prefab name.
     * @returns {Record<string, any>}
     */
    PrefabItem(name: string): Record<string, any>;
    /**
     * Scripts attached to a node (project-relative paths).
     * @param {Record<string, any>} node - Scene node.
     * @returns {string[]}
     */
    Scripts(node: Record<string, any>): string[];
    /**
     * Nodes a node links to (`links` ids that exist in the scene), in order.
     * @param {Record<string, any>} node - Scene node.
     * @returns {Record<string, any>[]}
     */
    Links(node: Record<string, any>): Record<string, any>[];
    /**
     * Light definitions of a 3D scene (`Light3D` nodes), ready for
     * `SceneManifest3D.CreateLight`: the `Light` component plus `position`.
     * @returns {Record<string, any>[]}
     */
    Lights(): Record<string, any>[];
    /**
     * Adds a node (at `index`, default last) and returns it.
     * @param {Record<string, any>} node - At least `{ id, type }`.
     * @param {Record<string, any>} [options]
     * @param {number} [options.index]
     * @returns {Record<string, any>} The stored node.
     */
    AddNode(node: Record<string, any>, { index }?: Record<string, any>): Record<string, any>;
    /**
     * Removes a node; its children are re-parented to its parent (keeping their scene position).
     * @param {string} id
     * @returns {boolean} True when a node was removed.
     */
    RemoveNode(id: string): boolean;
    /**
     * Sets or clears a node's parent.
     * @param {Record<string, any>} node
     * @param {string|null} parentId
     * @param {Record<string, any>} [options]
     * @param {boolean} [options.keepWorld=true] - Keep the node's scene position.
     */
    SetParent(node: Record<string, any>, parentId: string | null, { keepWorld }?: Record<string, any>): void;
    /** Sets a node's position relative to its parent. */
    SetLocalPosition(node: any, position: any): void;
    /**
     * Sets a node's scene-space position.
     * Axes that only differ by floating-point rounding keep their stored value.
     */
    SetWorldPosition(node: any, position: any): void;
    /**
     * Sets transform fields (position, rotation, scale) without touching the others.
     * @param {Record<string, any>} node
     * @param {{position?: number[], rotation?: number[]|number, scale?: number[]}} transform
     */
    SetTransform(node: Record<string, any>, transform: {
        position?: number[];
        rotation?: number[] | number;
        scale?: number[];
    }): void;
    /** Sets (or, with null, removes) a 2D node's size. */
    SetSize(node: any, size: any): void;
    /**
     * Sets one component field. A value equal to the node's prefab value stays
     * inherited (it is not written) unless the node already overrides that field.
     * `undefined` removes the node's own value.
     * @returns {boolean} True when the node's own data changed.
     */
    SetComponentField(node: any, component: any, field: any, value: any): boolean;
    /**
     * Replaces a component with `values`, writing only what differs from the prefab
     * (so an instance stores its overrides). Existing key order is kept.
     */
    SetComponent(node: any, component: any, values: any): void;
    /** Removes a node's own component (prefab components stay inherited). */
    RemoveComponent(node: any, component: any): void;
    /** Sets the attached scripts (project-relative paths); an empty list removes the field. */
    SetScripts(node: any, scripts: any): void;
    /** Sets the linked node ids (unknown ids are dropped); an empty list removes the field. */
    SetLinks(node: any, links: any): void;
    /** A deep copy of the scene as plain JSON. */
    ToJSON(): any;
    /**
     * Converts a 3D scene to a SceneManifest3D document (`SceneManifest3D.Create` input):
     * `Light3D` nodes become lights (with `node`, their node id, when the manifest has
     * `transforms`: the light then follows that node, see `SceneManifest3D.Populate`); other nodes with a `Mesh` (or a `Data.model` / `Data.parts`)
     * become objects (`Mesh` -> primitive, `Material` -> material, `Data` fields copied);
     * `Terrain3D`, `Scatter3D`, `Water3D` and `Path3D` nodes become `{ nodeType, components: { Terrain } }`,
     * `{ nodeType, components: { Scatter } }`, `{ nodeType, components: { Water } }` and
     * `{ nodeType, components: { Path } }` objects (with its `RoadMesh` or `River` when it has one;
     * a `River3D` node is a Path3D with its `River`, AAA-10), and `Waterfall3D` nodes
     * `{ nodeType, components: { Waterfall } }`;
     * nodes with a `ReflectionProbe` component also become `reflectionProbes` entries (the
     * component's fields, `position`: the node's world position), and nodes with a `Decal`
     * component `decals` entries (the component's fields, `matrix`: the node's world matrix), and
     * nodes with a `Grass` component under a `Terrain3D` node `grassLayers` entries
     * (`{ id, name, terrain, components: { Grass } }`, #189). Prefab-file children are included.
     * @returns {Record<string, any>}
     */
    ToManifest3D(): Record<string, any>;
}
