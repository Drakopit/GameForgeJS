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
    static CATEGORIES: readonly string[];
    /** Description of a type this registry does not list (kept as written). */
    static UNKNOWN: Readonly<SceneNodeType>;
    static TYPES: Readonly<{
        Node3D: Readonly<SceneNodeType>;
        MeshInstance3D: Readonly<SceneNodeType>;
        Light3D: Readonly<SceneNodeType>;
        Camera3D: Readonly<SceneNodeType>;
        Terrain3D: Readonly<SceneNodeType>;
        Water3D: Readonly<SceneNodeType>;
        Scatter3D: Readonly<SceneNodeType>;
        Path3D: Readonly<SceneNodeType>;
        River3D: Readonly<SceneNodeType>;
        Waterfall3D: Readonly<SceneNodeType>;
        UICanvas: Readonly<SceneNodeType>;
        UIElement: Readonly<SceneNodeType>;
        Node2D: Readonly<SceneNodeType>;
        Actor2D: Readonly<SceneNodeType>;
        Platform2D: Readonly<SceneNodeType>;
        Prop2D: Readonly<SceneNodeType>;
        Area2D: Readonly<SceneNodeType>;
        ParallaxLayer2D: Readonly<SceneNodeType>;
        TileMap2D: Readonly<SceneNodeType>;
    }>;
    /** Canonical type names, in declaration order. @returns {string[]} */
    static Names(): string[];
    /** Whether a name (canonical or alias) is a known type. @param {string} name */
    static Has(name: string): boolean;
    /** The canonical name of a type; an unknown name is returned unchanged. @param {string} name */
    static Canonical(name: string): string;
    /**
     * Everything known about a type (aliases resolved); an unknown type gets `UNKNOWN` with its own
     * name and `known: false`.
     * @param {string} name
     * @returns {SceneNodeTypeInfo}
     */
    static Info(name: string): SceneNodeTypeInfo;
    /** Canonical types of a category, in declaration order. @param {string} category */
    static InCategory(category: string): string[];
    /**
     * Default components of a new node of the type (fresh copies; `{}` when unknown).
     * @param {string} name
     * @returns {Record<string, Record<string, any>>}
     */
    static Components(name: string): Record<string, Record<string, any>>;
    /**
     * The name a tool shows for a node: the subtype's name when the type has one
     * (`SpotLight` for a `Light3D` whose `Light.type` is `"spot"`), else the canonical type.
     * @param {{ type: string, components?: Record<string, any> }} node
     */
    static DisplayName(node: {
        type: string;
        components?: Record<string, any>;
    }): string;
}
export type SceneNodeSubtype = {
    /**
     * - Component that carries the variant (`Light`).
     */
    component: string;
    /**
     * - Field of that component (`type`).
     */
    key: string;
    /**
     * - Value when the field is absent.
     */
    default: string;
    /**
     * - Display name per value.
     */
    names: Readonly<Record<string, string>>;
};
export type SceneNodeType = {
    /**
     * - Human-readable name.
     */
    label: string;
    /**
     * - `any`: used in both (screen-space UI).
     */
    dimension: "2d" | "3d" | "any";
    /**
     * - One of `SceneNodeTypes.CATEGORIES`.
     */
    category: string;
    /**
     * - Icon id (a tool maps it to its own glyph).
     */
    icon: string;
    description: string;
    /**
     * - Default components.
     */
    components: Readonly<Record<string, Readonly<Record<string, any>>>>;
    /**
     * - Other spellings read as this type.
     */
    aliases: readonly string[];
    subtype?: Readonly<SceneNodeSubtype>;
};
export type SceneNodeTypeInfo = SceneNodeType & {
    name: string;
    known: boolean;
};
