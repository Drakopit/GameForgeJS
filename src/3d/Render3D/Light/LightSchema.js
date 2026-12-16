// @ts-check
import { SceneComponents } from "../../../core/Scene/SceneComponents.js";
import { MAX_SHADOW_CASCADES, SHADOW_CASCADE_FITS, SHADOW_FILTERS } from "./DirectionalLight.js";
import { LOCAL_SHADOW_FILTERS, LOCAL_SHADOW_UPDATES } from "./LocalShadows.js";
import { LIGHT_FALLOFFS } from "./ClusteredLights.js";
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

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
 *
 * @example
 * const fields = LightSchema.Fields("spot");             // inspector rows
 * const light = LightSchema.Resolve({ type: "spot" });   // values over the spot defaults
 */

/** The `Light.type` values, canonical ones first. */
export const LIGHT_TYPES = Object.freeze(/** @type {const} */ (["directional", "point", "spot", "ambient", "hemisphere"]));
/** @typedef {(typeof LIGHT_TYPES)[number]} LightType A `Light.type` value. */
/** @typedef {Readonly<{label: string, description: string, fields: readonly Readonly<SchemaField>[]}>} LightTypeSchema The schema of one light type. */
/** The node type that carries a `Light` component. */
export const LIGHT_NODE_TYPE = "Light3D";
/** The component name on that node. */
export const LIGHT_COMPONENT = "Light";

/** @type {(spec: SchemaField) => Readonly<SchemaField>} */
const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze([...spec.default]) } : {}) });
const typeField = Object.freeze(field({
    key: "type", type: "select", options: LIGHT_TYPES, default: "directional",
    description: "Which light this is. Changing it changes which fields apply.",
}));
const color = value => field({ key: "color", type: "color", alpha: false, default: value, description: "Light colour (linear RGB, 0..1)." });
const intensity = value => field({ key: "intensity", type: "number", min: 0, step: 0.05, default: value, description: "Light energy multiplier." });
const direction = value => field({ key: "direction", type: "vec3", step: 0.1, default: value, description: "World-space direction the light points along (normalized when built)." });
const position = value => field({ key: "position", type: "vec3", step: 0.1, default: value, from: "transform", description: "World-space position: the node's transform position." });
const range = value => field({ key: "range", type: "number", min: 0, step: 0.5, default: value, description: "Distance at which the light fades out." });
/** #181: the distance falloff of point and spot lights. */
const falloff = field({ key: "falloff", type: "select", options: LIGHT_FALLOFFS, default: "legacy", description: "legacy: intensity × (1 − d / range)²; physical: inverse-square (intensity = illuminance at 1 m) fading to 0 at range. Physical needs the scene's clusteredLighting." });
/** AAA-09: the shadow fields of point and spot lights (Light/LocalShadows.js), same defaults for both. */
const localShadowFields = point => [
    field({ key: "castShadow", type: "boolean", default: false, description: "Draw a shadow map for this light (within the renderer's localShadows budget: the lights largest on screen)." }),
    field({ key: "shadowMapSize", type: "number", min: 64, max: 2048, step: 64, default: 512, description: point
        ? "Largest tile side of each of the six cube faces, in texels (rounded up to a power of two); lights far away get smaller tiles."
        : "Largest shadow tile side in texels (rounded up to a power of two); lights far away get smaller tiles." }),
    field({ key: "shadowBias", type: "number", min: 0, max: 8, step: 0.05, default: 0.5, description: "Depth bias in texels of the map at the receiver: raise against acne, lower against detached (peter-panning) shadows." }),
    field({ key: "shadowNormalBias", type: "number", min: 0, max: 8, step: 0.05, default: 0.5, description: "Receiver offset along its normal in texels of the map (removes acne on surfaces at grazing angles)." }),
    field({ key: "shadowStrength", type: "range", min: 0, max: 1, step: 0.01, default: 1, description: "Share of this light a shadow removes (1 = none of it reaches the shadow)." }),
    field({ key: "shadowNear", type: "number", min: 0.01, step: 0.01, default: 0.1, description: "Near plane of the shadow map: casters closer to the light than this do not cast." }),
    field({ key: "shadowFilter", type: "select", options: LOCAL_SHADOW_FILTERS, default: "pcf", description: "pcf: soft 3x3 bilinear edge; pcss: penumbra that widens away from the contact (shadowLightSize)." }),
    field({ key: "shadowLightSize", type: "number", min: 0, step: 0.01, default: 0.1, description: "PCSS: world size of the emitter (a bulb ~0.05, a window 1): larger gives softer shadows." }),
    field({ key: "shadowPriority", type: "number", min: 0, step: 0.1, default: 1, description: "Multiplies the light's screen-size priority when more lights cast than the budget allows." }),
    field({ key: "shadowUpdate", type: "select", options: LOCAL_SHADOW_UPDATES, default: "auto", description: "auto: redraw the map only when the light or a caster in its range moves (static lamps are drawn once); always: every frame." }),
    field({ key: "contactShadows", type: "boolean", default: false, description: "Screen-space contact shadows for this light too, while the scene's contactShadows are on (up to three local lights)." }),
    field({ key: "flare", type: "number", min: 0, step: 0.1, default: 0, description: "Sprite lens flare strength while the scene's lensFlare.sprites is on, hidden by what is in front of the light (0: none)." }),
];

/** @type {Readonly<Record<LightType, LightTypeSchema>>} */
const SCHEMAS = Object.freeze({
    directional: Object.freeze({
        label: "Directional Light",
        description: "Sun-like light from one direction, with a (cascaded) shadow map.",
        fields: Object.freeze([
            typeField,
            color([1, 0.96, 0.86]),
            intensity(1.8),
            direction([-0.4, -1.0, -0.35]),
            field({ key: "castShadow", type: "boolean", default: false, description: "Render a shadow map from this light." }),
            field({ key: "shadowMapSize", type: "number", min: 128, max: 8192, step: 128, default: 1024, description: "Shadow map resolution in texels (per side). Powers of two are recommended." }),
            field({ key: "shadowDistance", type: "number", min: 1, step: 1, default: 16, description: "World-space extent the shadow camera covers around the view." }),
            field({ key: "shadowBias", type: "number", min: 0, max: 0.05, step: 0.0001, default: 0.0012, description: "Depth offset that removes shadow acne; too high detaches shadows from casters." }),
            field({ key: "shadowStrength", type: "range", min: 0, max: 1, step: 0.01, default: 0.55, description: "How dark shadowed areas get (0 = no shadow, 1 = fully dark)." }),
            field({ key: "shadowFilter", type: "select", options: SHADOW_FILTERS, default: "pcf3x3", description: "Shadow edge filter: pcf3x3 (the original 3x3 PCF), poisson (16 rotated taps of shadowRadius) or pcss (soft shadows whose penumbra grows with the distance to the blocker)." }),
            field({ key: "shadowRadius", type: "number", min: 0.5, max: 8, step: 0.25, default: 1.5, description: "Poisson filter radius, in texels of the first cascade (shadowFilter poisson)." }),
            field({ key: "shadowLightAngle", type: "range", min: 0.001, max: 0.2, step: 0.001, unit: "rad", default: 0.02, description: "Angular diameter of the light in radians, for pcss (the sun is about 0.0093): larger is softer." }),
            field({ key: "shadowCascades", type: "number", min: 1, max: MAX_SHADOW_CASCADES, step: 1, default: 1, description: "Cascaded shadow maps: 1 keeps the single map fitted to the view; 2-4 split the view up to shadowDistance into cascades of shadowMapSize each." }),
            field({ key: "shadowCascadeSplit", type: "range", min: 0, max: 1, step: 0.05, default: 0.75, description: "Where cascades split: 0 = evenly, 1 = logarithmically (more detail near the camera)." }),
            field({ key: "shadowCascadeBlend", type: "range", min: 0, max: 0.5, step: 0.01, default: 0.1, description: "Share of each cascade cross-faded into the next, hiding the seam between them." }),
            field({ key: "shadowCascadeFit", type: "select", options: SHADOW_CASCADE_FITS, default: "sphere", description: "How cascades are fitted: sphere (from the camera's near plane, each slice in its bounding sphere) or visible (only the depth range the visible meshes cover, each cascade fitted to what it shows: sharper near shadows)." }),
            field({ key: "contactShadows", type: "boolean", default: true, description: "Screen-space contact shadows from this light while the scene's contactShadows are on (small-scale grounding)." }),
        field({ key: "flare", type: "number", min: 0, step: 0.1, default: 0, description: "Sprite lens flare strength while the scene's lensFlare.sprites is on, hidden by what is in front of the light (0: none)." }),
        ]),
    }),
    point: Object.freeze({
        label: "Point Light",
        description: "Omnidirectional local light attenuated by range.",
        fields: Object.freeze([
            typeField,
            color([1, 0.85, 0.55]),
            intensity(1),
            position([0, 2, 0]),
            range(8),
            falloff,
            ...localShadowFields(true),
        ]),
    }),
    spot: Object.freeze({
        label: "Spot Light",
        description: "Cone-shaped local light: full intensity inside innerAngle, fading out to outerAngle.",
        fields: Object.freeze([
            typeField,
            color([1, 1, 1]),
            intensity(1),
            position([0, 4, 0]),
            direction([0, -1, 0]),
            range(12),
            falloff,
            field({ key: "innerAngle", type: "range", min: 0, max: Math.PI / 2, step: 0.01, unit: "rad", default: Math.PI / 8, description: "Half-angle of the fully lit cone, in radians." }),
            field({ key: "outerAngle", type: "range", min: 0, max: Math.PI / 2, step: 0.01, unit: "rad", default: Math.PI / 5, description: "Half-angle where the light reaches zero, in radians; kept above innerAngle." }),
            ...localShadowFields(false),
        ]),
    }),
    ambient: Object.freeze({
        label: "Ambient Light",
        description: "Uniform light added everywhere.",
        fields: Object.freeze([typeField, color([1, 1, 1]), intensity(0.18)]),
    }),
    hemisphere: Object.freeze({
        label: "Hemisphere Light",
        description: "Ambient light blended from a sky colour above to a ground colour below.",
        fields: Object.freeze([
            typeField,
            field({ key: "skyColor", type: "color", alpha: false, default: [0.55, 0.72, 1.0], description: "Colour from above (linear RGB, 0..1)." }),
            field({ key: "groundColor", type: "color", alpha: false, default: [0.35, 0.28, 0.22], description: "Colour from below (linear RGB, 0..1)." }),
            intensity(0.35),
        ]),
    }),
});

export class LightSchema {
    /** @type {Readonly<Record<LightType, LightTypeSchema>>} Per-type schemas: `{ label, description, fields }`. */
    static SCHEMAS = SCHEMAS;
    /** @type {typeof LIGHT_NODE_TYPE} */
    static NODE_TYPE = LIGHT_NODE_TYPE;
    /** @type {typeof LIGHT_COMPONENT} */
    static COMPONENT = LIGHT_COMPONENT;

    /**
     * The light types, canonical ones (directional, point, spot) first.
     * @returns {LightType[]}
     */
    static Types() {
        return [...LIGHT_TYPES];
    }

    /**
     * @param {unknown} type
     * @returns {type is LightType}
     */
    static Has(type) {
        return typeof type === "string" && Object.hasOwn(SCHEMAS, type);
    }

    /**
     * The type a `Light` component resolves to: its `type`, directional when missing or unknown
     * (as `SceneManifest3D.CreateLight` builds it).
     * @param {Record<string, any>} [values]
     * @returns {LightType}
     */
    static TypeOf(values = {}) {
        const type = values?.type;
        return this.Has(type) ? type : "directional";
    }

    /**
     * @param {string} type
     * @returns {string}
     */
    static Label(type) {
        return SCHEMAS[type]?.label ?? type;
    }

    /**
     * The fields of one light type (the `type` select first). Unknown types get the directional
     * fields, the type a light without a known `type` is built as.
     * @param {string} [type="directional"]
     * @returns {readonly Readonly<SchemaField>[]}
     */
    static Fields(type = "directional") {
        return (SCHEMAS[type] ?? SCHEMAS.directional).fields;
    }

    /**
     * The default values of a light type (fresh copies).
     * @param {string} [type="directional"]
     * @returns {Record<string, any> & {type: LightType}}
     */
    static Defaults(type = "directional") {
        const fields = this.Fields(type);
        return { ...Object.fromEntries(fields.map(item => [item.key, structuredClone(item.default)])), type: this.Has(type) ? type : "directional" };
    }

    /**
     * A `Light` component's values over its type's defaults, numbers clamped to the schema's range;
     * unknown keys are kept. `Resolve({ type })` builds the same light as `new XLight()`.
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any> & {type: LightType}}
     */
    static Resolve(values = {}) {
        const type = this.TypeOf(values);
        return { ...SceneComponents.ResolveFields(this.Fields(type), values), type };
    }
}
