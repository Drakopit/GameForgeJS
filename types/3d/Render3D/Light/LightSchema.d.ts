/**
 * The canonical schema of a scene light (CAN-02): a `Light3D` node and its `Light` component,
 * `node.components.Light`, whose `type` picks the light (`SceneManifest3D.CreateLight`). One field
 * list per type, in the `SceneComponents` field format (`key`, `type`, `min`, `max`, `step`,
 * `default`, `description`, plus `unit` and `from` here), so an editor builds the light's inspector
 * from it instead of listing the fields itself.
 *
 * ```json
 * { "id": "sun", "type": "Light3D", "components": { "Light": { "type": "directional", "castShadow": true, "shadowMapSize": 2048 } } }
 * ```
 *
 * - The defaults are the light classes' own constructor defaults (`DirectionalLight`, `PointLight`,
 *   `SpotLight`, `AmbientLight`, `HemisphereLight`): a light written with only its `type` draws
 *   exactly as before. A `Light` without `type` is directional (`SceneDocument.Lights`).
 * - `from: "transform"` marks a value a scene takes from the node, not from the component
 *   (`position` is the node's world position); editors edit it with the node's transform.
 * - `unit: "rad"`: spot cone angles are in radians.
 * - Colours are RGB (`alpha: false`), 0..1.
 * - `followParent` (point and spot, opt-in, default false): a light on a child node follows its
 *   parent every frame (SC2-06 headlights on a moving vehicle). Its `position` is then the node's
 *   local position and a spot's `direction` is in the parent's space, so it turns with the parent
 *   (`Light.FollowParent`; the renderer syncs it each frame). Without it the light is placed once,
 *   at the node's world position when the scene is built, and `direction` is world-space: a scene
 *   that does not set it draws exactly as before.
 *
 * @example
 * const fields = LightSchema.Fields("spot");             // inspector rows
 * const light = LightSchema.Resolve({ type: "spot" });   // values over the spot defaults
 */
/** The `Light.type` values, canonical ones first. */
export const LIGHT_TYPES: readonly ["directional", "point", "spot", "ambient", "hemisphere"];
/** @typedef {(typeof LIGHT_TYPES)[number]} LightType A `Light.type` value. */
/** @typedef {Readonly<{label: string, description: string, fields: readonly Readonly<SchemaField>[]}>} LightTypeSchema The schema of one light type. */
/** The node type that carries a `Light` component. */
export const LIGHT_NODE_TYPE: "Light3D";
/** The component name on that node. */
export const LIGHT_COMPONENT: "Light";
export class LightSchema {
    /** @type {Readonly<Record<LightType, LightTypeSchema>>} Per-type schemas: `{ label, description, fields }`. */
    static SCHEMAS: Readonly<Record<LightType, LightTypeSchema>>;
    /** @type {typeof LIGHT_NODE_TYPE} */
    static NODE_TYPE: typeof LIGHT_NODE_TYPE;
    /** @type {typeof LIGHT_COMPONENT} */
    static COMPONENT: typeof LIGHT_COMPONENT;
    /**
     * The light types, canonical ones (directional, point, spot) first.
     * @returns {LightType[]}
     */
    static Types(): LightType[];
    /**
     * @param {unknown} type
     * @returns {type is LightType}
     */
    static Has(type: unknown): type is LightType;
    /**
     * The type a `Light` component resolves to: its `type`, directional when missing or unknown
     * (as `SceneManifest3D.CreateLight` builds it).
     * @param {Record<string, any>} [values]
     * @returns {LightType}
     */
    static TypeOf(values?: Record<string, any>): LightType;
    /**
     * @param {string} type
     * @returns {string}
     */
    static Label(type: string): string;
    /**
     * The fields of one light type (the `type` select first). Unknown types get the directional
     * fields, the type a light without a known `type` is built as.
     * @param {string} [type="directional"]
     * @returns {readonly Readonly<SchemaField>[]}
     */
    static Fields(type?: string): readonly Readonly<SchemaField>[];
    /**
     * The default values of a light type (fresh copies).
     * @param {string} [type="directional"]
     * @returns {Record<string, any> & {type: LightType}}
     */
    static Defaults(type?: string): Record<string, any> & {
        type: LightType;
    };
    /**
     * A `Light` component's values over its type's defaults, numbers clamped to the schema's range;
     * unknown keys are kept. `Resolve({ type })` builds the same light as `new XLight()`.
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any> & {type: LightType}}
     */
    static Resolve(values?: Record<string, any>): Record<string, any> & {
        type: LightType;
    };
}
/**
 * A `Light.type` value.
 */
export type LightType = (typeof LIGHT_TYPES)[number];
/**
 * The schema of one light type.
 */
export type LightTypeSchema = Readonly<{
    label: string;
    description: string;
    fields: readonly Readonly<SchemaField>[];
}>;
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
