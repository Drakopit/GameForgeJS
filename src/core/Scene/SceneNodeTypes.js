// @ts-check
/**
 * @typedef {Object} SceneNodeSubtype
 * @property {string} component - Component that carries the variant (`Light`).
 * @property {string} key - Field of that component (`type`).
 * @property {string} default - Value when the field is absent.
 * @property {Readonly<Record<string, string>>} names - Display name per value.
 */

/**
 * @typedef {Object} SceneNodeType
 * @property {string} label - Human-readable name.
 * @property {"2d"|"3d"|"any"} dimension - `any`: used in both (screen-space UI).
 * @property {string} category - One of `SceneNodeTypes.CATEGORIES`.
 * @property {string} icon - Icon id (a tool maps it to its own glyph).
 * @property {string} description
 * @property {Readonly<Record<string, Readonly<Record<string, any>>>>} components - Default components.
 * @property {readonly string[]} aliases - Other spellings read as this type.
 * @property {Readonly<SceneNodeSubtype>} [subtype]
 */

/** @typedef {SceneNodeType & { name: string, known: boolean }} SceneNodeTypeInfo */

/** @param {any} spec @returns {Readonly<SceneNodeType>} */
const type = ({ components = {}, aliases = [], subtype, ...rest }) => Object.freeze({
    ...rest,
    components: Object.freeze(Object.fromEntries(Object.entries(components).map(([name, values]) => [name, Object.freeze({ ...values })]))),
    aliases: Object.freeze([...aliases]),
    ...(subtype ? { subtype: Object.freeze({ ...subtype, names: Object.freeze({ ...subtype.names }) }) } : {}),
});

/**
 * The canonical scene node types (`node.type`) and what a tool needs to know about each: its
 * dimension, category, icon and default components. A node type says what a node *is* (its icon,
 * gizmo and how it is created); what it *does* lives in its components (`SceneComponents`).
 *
 * - `Names()` is the canonical names in declaration order (stable: new types are appended).
 * - Types not listed here are kept as they are: `Canonical("MyGame3D")` returns `"MyGame3D"` and
 *   `Info` describes it as `known: false`, so a tool shows it and writes it back untouched.
 * - `aliases` map other spellings to a canonical name when reading. Per the canonical-first rule
 *   (P6) an alias is only added while a current scene or test needs it; none does today.
 * - `subtype` names the component field that picks a variant shown under its own name
 *   (`Light3D` + `Light.type: "spot"` shows as `SpotLight`), with no change to the file.
 * - `components` are the components a new node of the type is created with: values over the
 *   component's schema defaults, so `{}` means "all defaults".
 *
 * @example
 * SceneNodeTypes.Canonical(node.type);              // "MeshInstance3D"
 * SceneNodeTypes.Info("Light3D").icon;              // "light"
 * SceneNodeTypes.DisplayName(node);                 // "SpotLight" for a spot Light3D
 * const node = { id, type: "Light3D", components: SceneNodeTypes.Components("Light3D") };
 */
export class SceneNodeTypes {
    /** Categories in menu order. */
    static CATEGORIES = Object.freeze(["scene", "render", "world", "ui", "2d"]);

    /** Description of a type this registry does not list (kept as written). */
    static UNKNOWN = type({
        label: "Node", dimension: "3d", category: "scene", icon: "node",
        description: "A node type this engine does not list; kept as written.",
    });

    static TYPES = Object.freeze({
        // 3D scene, render and world.
        Node3D: type({
            label: "Node 3D", dimension: "3d", category: "scene", icon: "node",
            description: "Group and transform in the hierarchy.",
        }),
        MeshInstance3D: type({
            label: "Mesh Instance", dimension: "3d", category: "render", icon: "mesh",
            description: "Visible geometry: a primitive or a glTF model.",
            components: { Mesh: { type: "box" }, Material: {} },
        }),
        Light3D: type({
            label: "Light", dimension: "3d", category: "render", icon: "light",
            description: "A light; its kind is `Light.type`.",
            components: { Light: { type: "directional" } },
            subtype: {
                component: "Light", key: "type", default: "directional",
                names: { directional: "DirectionalLight", point: "PointLight", spot: "SpotLight", ambient: "AmbientLight", hemisphere: "HemisphereLight" },
            },
        }),
        Camera3D: type({
            label: "Camera", dimension: "3d", category: "render", icon: "camera",
            description: "Game camera; the one marked current is active.",
        }),
        Terrain3D: type({
            label: "Terrain", dimension: "3d", category: "world", icon: "terrain",
            description: "Continuous chunked terrain with splat layers.",
            components: { Terrain: {} },
        }),
        Water3D: type({
            label: "Water", dimension: "3d", category: "world", icon: "water",
            description: "Water plane with ripples, Fresnel, depth absorption, refraction and planar reflection.",
            components: { Water: {} },
        }),
        Scatter3D: type({
            label: "Scatter", dimension: "3d", category: "world", icon: "scatter",
            description: "Mass-instanced vegetation and rocks.",
            components: { Scatter: {} },
        }),
        Path3D: type({
            label: "Path", dimension: "3d", category: "world", icon: "path",
            description: "Generic spline: road, camera rail, AI route.",
            components: { Path: {} },
        }),
        River3D: type({
            label: "River", dimension: "3d", category: "world", icon: "water",
            description: "Water along a spline: width and depth per point, flow following it, foam, wet banks (AAA-10).",
            components: { Path: { width: 6, points: [[-12, 0, 0], [0, 0, 4], [12, 0, 0]] }, River: {} },
        }),
        Waterfall3D: type({
            label: "Waterfall", dimension: "3d", category: "world", icon: "water",
            description: "A falling sheet of water with a foaming pool and mist at its foot (AAA-10).",
            components: { Waterfall: {} },
        }),
        // Screen-space UI (2D and 3D scenes).
        UICanvas: type({
            label: "UI Canvas", dimension: "any", category: "ui", icon: "canvas",
            description: "Screen-space HUD root.",
            components: { UICanvas: {} },
        }),
        UIElement: type({
            label: "UI Element", dimension: "any", category: "ui", icon: "ui",
            description: "Text, meter, button, panel or image on a UI canvas.",
            components: { UIElement: {} },
        }),
        // 2D scenes.
        Node2D: type({ label: "Node 2D", dimension: "2d", category: "2d", icon: "node", description: "Group and transform in a 2D hierarchy." }),
        Actor2D: type({ label: "Actor 2D", dimension: "2d", category: "2d", icon: "actor", description: "A moving 2D entity." }),
        Platform2D: type({ label: "Platform 2D", dimension: "2d", category: "2d", icon: "platform", description: "A solid 2D rectangle." }),
        Prop2D: type({ label: "Prop 2D", dimension: "2d", category: "2d", icon: "prop", description: "A static 2D object." }),
        Area2D: type({ label: "Area 2D", dimension: "2d", category: "2d", icon: "area", description: "A 2D region." }),
        ParallaxLayer2D: type({ label: "Parallax Layer", dimension: "2d", category: "2d", icon: "parallax", description: "A scrolling background layer." }),
        TileMap2D: type({ label: "Tile Map", dimension: "2d", category: "2d", icon: "tilemap", description: "A grid of tiles." }),
    });

    /** @type {Map<string, string> | null} */
    static #aliases = null;

    /** Alias → canonical name. */
    static #AliasMap() {
        if (!this.#aliases) {
            this.#aliases = new Map();
            for (const [name, spec] of Object.entries(this.TYPES)) {
                for (const alias of spec.aliases) this.#aliases.set(alias, name);
            }
        }
        return this.#aliases;
    }

    /** Canonical type names, in declaration order. @returns {string[]} */
    static Names() {
        return Object.keys(this.TYPES);
    }

    /** Whether a name (canonical or alias) is a known type. @param {string} name */
    static Has(name) {
        return Object.hasOwn(this.TYPES, name) || this.#AliasMap().has(name);
    }

    /** The canonical name of a type; an unknown name is returned unchanged. @param {string} name */
    static Canonical(name) {
        return Object.hasOwn(this.TYPES, name) ? name : this.#AliasMap().get(name) ?? name;
    }

    /**
     * Everything known about a type (aliases resolved); an unknown type gets `UNKNOWN` with its own
     * name and `known: false`.
     * @param {string} name
     * @returns {SceneNodeTypeInfo}
     */
    static Info(name) {
        const canonical = this.Canonical(name);
        const known = Object.hasOwn(this.TYPES, canonical);
        const spec = known ? /** @type {Record<string, any>} */ (this.TYPES)[canonical] : this.UNKNOWN;
        return { ...spec, name: canonical, known, ...(known ? {} : { label: canonical }) };
    }

    /** Canonical types of a category, in declaration order. @param {string} category */
    static InCategory(category) {
        return this.Names().filter(name => /** @type {Record<string, any>} */ (this.TYPES)[name].category === category);
    }

    /**
     * Default components of a new node of the type (fresh copies; `{}` when unknown).
     * @param {string} name
     * @returns {Record<string, Record<string, any>>}
     */
    static Components(name) {
        return structuredClone({ ...this.Info(name).components });
    }

    /**
     * The name a tool shows for a node: the subtype's name when the type has one
     * (`SpotLight` for a `Light3D` whose `Light.type` is `"spot"`), else the canonical type.
     * @param {{ type: string, components?: Record<string, any> }} node
     */
    static DisplayName(node) {
        const info = this.Info(node.type);
        const subtype = info.subtype;
        if (!subtype) return info.name;
        const value = node.components?.[subtype.component]?.[subtype.key] ?? subtype.default;
        return subtype.names[value] ?? info.name;
    }
}
