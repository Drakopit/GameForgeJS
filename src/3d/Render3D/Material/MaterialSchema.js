// @ts-check
import { SceneComponents } from "../../../core/Scene/SceneComponents.js";
import { FLOW_SPACES } from "./WaterMaterial.js";
import { Color } from "../Core/Color.js";
import { BRDF_MODELS } from "../Shader/PbrVariant.js";
import { SURFACE_PRESETS } from "./SurfaceMaterial.js";
import { MATERIAL_IMPORT_MODES, MATERIAL_SLOT_COLOR_SPACES } from "./MaterialConstants.js";
import { FOLIAGE_WIND_MASKS } from "./FoliageMaterial.js";
import { INTERIOR_FIELDS } from "./Interior.js";
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

/**
 * The canonical schema of a scene material (SC1-05): the `Material` component of a mesh node,
 * `node.components.Material`, whose `type` picks the material class (`SceneManifest3D.CreateMaterial`).
 * One field list per type, in the `SceneComponents` field format (`key`, `type`, `min`, `max`,
 * `step`, `options`, `default`, `description`, `unit`, `alpha`), so an editor builds the material
 * inspector from it instead of listing the fields itself.
 *
 * ```json
 * { "Material": { "brdf": "ggx", "albedoMap": "rock_albedo", "ormMap": "rock_orm" } }
 * ```
 *
 * Extra field attributes:
 * - `slot: true` + `colorSpace`: a texture slot naming a resources.json image; `colorSpace` is the
 *   space it is uploaded in under `brdf: "ggx"` (`MATERIAL_SLOT_COLOR_SPACES`, SC1-04). The
 *   material's `colorSpace` field overrides it per slot.
 * - `optional: true`: the class derives the value when it is left out (a surface preset's colour,
 *   the emissive colour that turns white under ggx with an emissive map, the name). `Resolve` does
 *   not write it; `Defaults(type, values)` shows what the class will use.
 * - `when: { brdf: "ggx" }`: read only by that lighting model (ignored, not an error, otherwise).
 * - `scope: "model"`: read only on a node that draws a resources.json model (`import`).
 * - `reserved: true`: accepted and kept, not drawn yet (none today; SC2-10 drew `puddleMask`).
 *
 * Defaults are the classes' constructor defaults: `Resolve({ type })` builds the same material as
 * `new XMaterial()`. Types without a schema here (`unlit`, `shader`, `celestial`) keep their own
 * editors; `Resolve` passes them through.
 *
 * @example
 * const fields = MaterialSchema.Fields("water");        // inspector rows
 * const values = MaterialSchema.Resolve({ type: "toon", bands: 4 });
 */

/** The material types with a schema, `standard` first. */
export const MATERIAL_TYPES = Object.freeze(/** @type {const} */ (["standard", "toon", "surface", "water", "foliage"]));
/** The component name on a mesh node. */
export const MATERIAL_COMPONENT = "Material";
/** Surface presets (SurfaceMaterial). */
export const SURFACE_PRESET_NAMES = Object.freeze(/** @type {const} */ (["stone", "water", "metal", "wood"]));
/** WaterMaterial styles. */
export const WATER_STYLES = Object.freeze(/** @type {const} */ (["river", "lake", "waterfall"]));

/** @typedef {(typeof MATERIAL_TYPES)[number]} MaterialType A material type with a schema. */
/**
 * A material field: the `SceneComponents` format plus the material attributes.
 * @typedef {SchemaField & MaterialFieldAttributes} MaterialField
 */
/**
 * @typedef {Object} MaterialFieldAttributes
 * @property {boolean} [slot] - A texture slot naming a resources.json image.
 * @property {"srgb"|"linear"} [colorSpace] - The slot's upload colour space under `brdf: "ggx"`.
 * @property {boolean} [optional] - The class derives the value when it is left out; `Resolve` does not write it.
 * @property {Readonly<{brdf: "ggx"}>} [when] - Read only by this lighting model.
 * @property {"model"} [scope] - `"model"`: read only on a node that draws a resources.json model.
 * @property {boolean} [reserved] - Accepted and kept, not drawn yet.
 */
/** @typedef {Readonly<{label: string, description: string, fields: readonly Readonly<MaterialField>[]}>} MaterialTypeSchema The schema of one material type. */

const freezeDefault = value => (Array.isArray(value) ? Object.freeze([...value]) : value && typeof value === "object" ? Object.freeze({ ...value }) : value);
/** @type {(spec: MaterialField) => Readonly<MaterialField>} */
const field = spec => Object.freeze({ ...spec, default: freezeDefault(spec.default), ...(spec.when ? { when: Object.freeze({ ...spec.when }) } : {}) });
const rgba = hex => Color.ToArray4(hex);
const rgb = hex => Color.ToArray3(hex);
const GGX = Object.freeze(/** @type {const} */ ({ brdf: "ggx" }));

/** SC2-10: how much the scene Environment's `weather.wetness` wets a material (standard and surface). */
const wetResponseField = (extra = {}) => field({
    key: "wetResponse", type: "range", min: 0, max: 1, step: 0.01, default: 0, ...extra,
    description: "How much the scene environment's weather.wetness wets this material (drawn wetness = max(wetness, wetResponse x weather)). 0 = ignores the weather.",
});

const typeField = field({
    key: "type", type: "select", options: MATERIAL_TYPES, default: "standard",
    description: "Which material this is. Changing it keeps the values the types share.",
});
const slot = (key, colorSpace, description, extra = {}) => field({ key, type: "image", slot: true, colorSpace, default: "", description, ...extra });
const nameField = value => field({ key: "name", type: "string", optional: true, default: value, description: "Material name (debugging and tools). Left out: the class's own." });

/**
 * The lit (StandardMaterial) fields every schema type shares, overridable per type.
 * @param {{albedoColor?: number[], roughness?: number, metallic?: number, name?: string, optional?: string[], lighting?: boolean}} [options]
 */
function litFields({ albedoColor = [1, 1, 1, 1], roughness = 0.72, metallic = 0, name = "StandardMaterial", optional = [], lighting = true } = {}) {
    const derived = key => (optional.includes(key) ? { optional: true } : {});
    return [
        ...(lighting ? [field({ key: "brdf", type: "select", options: BRDF_MODELS, default: "legacy", description: "Lighting model: \"legacy\" (Lambert + Blinn-Phong) or \"ggx\" (microfacet PBR, glTF map semantics, image-based lighting)." })] : []),
        field({ key: "albedoColor", type: "color", alpha: true, default: albedoColor, ...derived("albedoColor"), description: "Base colour (linear RGBA, 0..1), multiplied by the albedo map." }),
        slot("albedoMap", MATERIAL_SLOT_COLOR_SPACES.albedoMap, "Base colour texture (sRGB under ggx)."),
        slot("normalMap", MATERIAL_SLOT_COLOR_SPACES.normalMap, "Tangent-space normal map (linear)."),
        field({ key: "normalScale", type: "number", min: 0, max: 4, step: 0.05, default: 1, description: "Strength of the normal map." }),
        slot("ormMap", MATERIAL_SLOT_COLOR_SPACES.ormMap, "Packed occlusion (R), roughness (G) and metallic (B) map (linear)."),
        ...(lighting ? [field({ key: "ormOcclusion", type: "boolean", default: true, when: GGX, description: "Read the ORM map's red channel as ambient occlusion (off for a metallic-roughness map without occlusion)." })] : []),
        field({ key: "roughness", type: "range", min: 0, max: 1, step: 0.01, default: roughness, ...derived("roughness"), description: "Surface roughness, multiplied by the roughness or ORM map." }),
        slot("roughnessMap", MATERIAL_SLOT_COLOR_SPACES.roughnessMap, "Roughness map, red channel (linear)."),
        field({ key: "metallic", type: "range", min: 0, max: 1, step: 0.01, default: metallic, ...derived("metallic"), description: "Metalness (ggx multiplies it by ORM.b; legacy uses ORM.b instead when there is an ORM map)." }),
        slot("aoMap", MATERIAL_SLOT_COLOR_SPACES.aoMap, "Ambient occlusion map, red channel (linear)."),
        field({ key: "emissiveColor", type: "color", alpha: false, default: [0, 0, 0], optional: true, description: "Emitted colour (linear RGB). Left out: black, or white under ggx with an emissive map (glTF)." }),
        field({ key: "emissiveIntensity", type: "number", min: 0, max: 100, step: 0.1, default: 1, description: "Multiplies the emitted colour; above 1 glows in HDR." }),
        slot("emissiveMap", MATERIAL_SLOT_COLOR_SPACES.emissiveMap, "Emission texture (sRGB under ggx): added to the colour (legacy) or multiplied by it (ggx)."),
        slot("heightMap", MATERIAL_SLOT_COLOR_SPACES.heightMap, "Parallax height map (linear)."),
        field({ key: "heightScale", type: "number", min: 0, max: 0.2, step: 0.005, default: 0, description: "Parallax depth of the height map (0 = off)." }),
        field({ key: "uvScale", type: "vec2", min: 0, step: 0.1, default: [1, 1], description: "Texture repeats along U and V." }),
        field({ key: "alphaTest", type: "range", min: 0, max: 1, step: 0.01, default: 0, description: "Cut out pixels whose alpha is below this (foliage cards); 0 = off." }),
        field({ key: "transparent", type: "boolean", default: false, description: "Alpha-blend the surface (sorted, drawn after opaque objects)." }),
        field({ key: "receiveShadow", type: "boolean", default: true, description: "Darken the surface where shadows fall." }),
        field({ key: "vertexColors", type: "boolean", default: false, description: "Multiply the geometry's vertex colours (COLOR_0) in." }),
        field({ key: "wind", type: "json", default: null, description: "Vegetation sway: null, true or { amplitude, frequency, height, flutter } driven by the Environment's wind." }),
        field({ key: "colorSpace", type: "json", default: {}, description: "Per-slot upload colour space override, e.g. { \"albedoMap\": \"srgb\" }. Under ggx unset slots use the slot's own." }),
        field({ key: "anisotropy", type: "number", min: 1, max: 16, step: 1, default: 1, description: "Anisotropic filtering of the texture slots." }),
        field({ key: "import", type: "select", options: MATERIAL_IMPORT_MODES, default: "legacy", scope: "model", description: "Model nodes: \"pbr\" imports the glTF's metallic-roughness materials as ggx ones with per-map colour spaces." }),
        nameField(name),
    ];
}

/** `fields` with `extra` inserted before the field `before`. */
function insertBefore(fields, before, extra) {
    const at = fields.findIndex(item => item.key === before);
    return [...fields.slice(0, at), ...extra, ...fields.slice(at)];
}

const stone = SURFACE_PRESETS.stone;
/** @type {Readonly<Record<MaterialType, MaterialTypeSchema>>} */
const SCHEMAS = Object.freeze({
    standard: Object.freeze({
        label: "Standard",
        description: "Lit PBR-style material: colour, texture slots, shadows; brdf \"ggx\" for microfacet lighting.",
        fields: Object.freeze([
            typeField,
            ...insertBefore(litFields(), "alphaTest", [
                field({ key: "wetness", type: "range", min: 0, max: 1, step: 0.01, default: 0, when: GGX, description: "Wet look under ggx: darker albedo, lower roughness; with a puddle mask, puddles. 0 = dry (no change)." }),
                wetResponseField({ when: GGX }),
                slot("puddleMask", MATERIAL_SLOT_COLOR_SPACES.puddleMask, "Where puddles form when wet, red channel (1 = deepest; linear): the water level rises with wetness; puddles mirror the sky (IBL) and the planar reflection.", { when: GGX }),
                field({ key: "puddleScale", type: "vec2", min: 0, step: 0.1, default: [1, 1], when: GGX, description: "Puddle mask repeats along U and V (independent of uvScale)." }),
                field({ key: "puddleRipples", type: "range", min: 0, max: 1, step: 0.01, default: 0, when: GGX, description: "Rain falling on the puddles: rings expanding from raindrops on the standing water. 0 = still water." }),
                field({ key: "puddleRippleScale", type: "number", min: 0.1, max: 40, step: 0.1, default: 3, when: GGX, description: "Raindrop cells per metre of the puddle ripples (higher: smaller, denser rings)." }),
                field({ key: "interior", type: "json", default: null, fields: INTERIOR_FIELDS, description: "Rooms behind a window pane (interior mapping, #181): null or { map, cells, roomSize, depth, backWall, intensity, transmission, seed }. The emissive colour × intensity lights the rooms." }),
            ]),
        ]),
    }),
    toon: Object.freeze({
        label: "Toon",
        description: "Matte material with discrete diffuse-light bands (its own lighting, no brdf).",
        fields: Object.freeze([
            typeField,
            field({ key: "bands", type: "number", min: 2, max: 8, step: 1, default: 3, description: "Number of diffuse-light bands (integer 2..8)." }),
            ...litFields({ name: "ToonMaterial", lighting: false }),
        ]),
    }),
    surface: Object.freeze({
        label: "Surface preset",
        description: "Procedural surface (stone, water, metal, wood) with analytic reflection; preset values unless set.",
        fields: Object.freeze([
            typeField,
            field({ key: "preset", type: "select", options: SURFACE_PRESET_NAMES, default: "stone", description: "Preset: sets the colour, roughness, metallic and reflection you leave unset." }),
            field({ key: "scale", type: "number", min: 0.01, max: 100, step: 0.05, default: 1, description: "Procedural pattern repeats per world unit." }),
            field({ key: "wetness", type: "range", min: 0, max: 1, step: 0.01, default: 0, description: "Wet look: darker colour, lower roughness." }),
            wetResponseField(),
            field({ key: "reflection", type: "range", min: 0, max: 1, step: 0.01, default: stone.reflection, optional: true, description: "Strength of the sky (or planar) reflection. Left out: the preset's." }),
            field({ key: "planarReflection", type: "boolean", default: false, description: "Reflect the scene through settings.planarReflection." }),
            field({ key: "waterDepth", type: "number", min: 0, max: 20, step: 0.05, default: 0, description: "Water preset: depth tint away from the UV edges (0 = off)." }),
            ...litFields({ albedoColor: rgba(stone.albedoColor), roughness: stone.roughness, metallic: stone.metallic, name: "stone surface", optional: ["albedoColor", "roughness", "metallic"] }),
        ]),
    }),
    foliage: Object.freeze({
        label: "Foliage",
        description: "Trees, bushes and grass: wind (trunk sway, branch bend, leaf flutter), two-sided lighting, translucency and an anti-aliased cut-out.",
        fields: Object.freeze([
            typeField,
            field({ key: "trunkSway", type: "number", min: 0, max: 10, step: 0.01, default: 0.08, unit: "m", description: "How far the plant bends downwind at `height`, at a wind strength of 1 (grows with the square of the height)." }),
            field({ key: "branchBend", type: "number", min: 0, max: 10, step: 0.01, default: 0.05, unit: "m", description: "Branch bob along the wind and up and down, at a wind strength of 1." }),
            field({ key: "leafFlutter", type: "number", min: 0, max: 1, step: 0.005, default: 0.015, unit: "m", description: "Fast leaf flutter along the leaf normal, at a wind strength of 1." }),
            field({ key: "frequency", type: "number", min: 0, max: 20, step: 0.1, default: 1.4, unit: "rad/s", description: "Sway frequency (branches and leaves move faster)." }),
            field({ key: "height", type: "number", min: 0.0001, max: 1000, step: 0.1, default: 4, description: "Object units over which the trunk sway grows from the base (y = 0)." }),
            field({ key: "windMask", type: "select", options: FOLIAGE_WIND_MASKS, default: "auto", description: "Wind weights: \"vertexColor\" reads COLOR_0 (red flutter, green branch phase, blue branch bend; not a tint then), \"height\" derives them from the vertex, \"auto\" uses the colours when the geometry has them." }),
            field({ key: "gustScale", type: "number", min: 0.01, max: 1000, step: 0.5, default: 16, unit: "m", description: "Length of the gust waves travelling downwind." }),
            field({ key: "gustSpeed", type: "number", min: 0, max: 100, step: 0.1, default: 5, unit: "m/s", description: "Speed of the gust waves." }),
            field({ key: "translucency", type: "range", min: 0, max: 1, step: 0.01, default: 0.5, description: "Light from behind the leaves shining through them." }),
            field({ key: "translucencyColor", type: "color", alpha: false, default: [1, 1, 1], description: "Tint of the light through the leaves (times the albedo)." }),
            field({ key: "twoSided", type: "boolean", default: true, description: "Draw back faces, lit with flipped normals." }),
            // The scene's wind drives it; StandardMaterial's simple `wind` sway is not used.
            ...litFields({ name: "FoliageMaterial" }).filter(item => item.key !== "wind"),
        ]),
    }),
    water: Object.freeze({
        label: "Water",
        description: "Animated water: flowing ripples and foam, depth and shoreline colours (its own lighting, no brdf).",
        fields: Object.freeze([
            typeField,
            field({ key: "style", type: "select", options: WATER_STYLES, default: "river", description: "river and lake are patterned in world X/Z; waterfall in UV (V runs down)." }),
            field({ key: "flow", type: "vec2", step: 0.1, default: [1, 0], description: "Flow direction (world X/Z; UV for a waterfall). Not zero." }),
            field({ key: "speed", type: "number", min: 0, max: 50, step: 0.05, default: 0.35, description: "Flow speed in pattern units per second." }),
            field({ key: "scale", type: "number", min: 0, max: 100, step: 0.05, default: 0.8, description: "Pattern repeats per world unit (per UV for a waterfall)." }),
            field({ key: "ripple", type: "range", min: 0, max: 4, step: 0.01, default: 0.35, description: "Ripple normal strength." }),
            field({ key: "deepColor", type: "color", alpha: false, default: rgb("#1d5868"), description: "Colour away from the banks." }),
            field({ key: "shoreColor", type: "color", alpha: false, default: rgb("#8fc9c0"), description: "Shoreline tint." }),
            field({ key: "shoreWidth", type: "range", min: 0, max: 0.5, step: 0.01, default: 0.16, description: "Shoreline width, 0..0.5 of the UV." }),
            field({ key: "banks", type: "vec2", min: 0, step: 0.1, default: [1, 1], description: "Weight of the U and V edges in the shoreline ([1, 0]: a river's two banks)." }),
            field({ key: "foamColor", type: "color", alpha: false, default: rgb("#f2f7f4"), description: "Foam colour." }),
            field({ key: "foam", type: "range", min: 0, max: 1, step: 0.01, default: 0.45, description: "Foam amount." }),
            field({ key: "reflection", type: "range", min: 0, max: 1, step: 0.01, default: 0.55, description: "Strength of the sky (or planar) reflection." }),
            field({ key: "planarReflection", type: "boolean", default: false, description: "Reflect the scene through settings.planarReflection." }),
            field({ key: "ssr", type: "boolean", default: true, description: "Screen-space reflections from the rippled surface while the scene traces them (settings.render.ssr, its waterSteps); the sky / planar reflection remains where a ray misses." }),
            field({ key: "absorption", type: "number", min: 0, max: 50, step: 0.05, default: 0, unit: "1/m", description: "Light absorbed per metre seen through the water, from the scene depth (red first, by deepColor); also gives a depth-based shoreline. 0 = off." }),
            field({ key: "refraction", type: "range", min: 0, max: 1, step: 0.01, default: 0, description: "How far the ripples bend what is seen through the water (screen space). 0 = off." }),
            field({ key: "ior", type: "number", min: 1, max: 3, step: 0.001, default: 1.333, description: "Index of refraction: Fresnel F0 = ((ior - 1) / (ior + 1))², 0.0204 for water (with absorption or refraction)." }),
            // AAA-10: flow that varies over the surface (GF_FLOW); off without a flow map or vertex flow.
            slot("flowMap", MATERIAL_SLOT_COLOR_SPACES.flowMap, "AAA-10 flow map over the surface UV (linear): rg = flow (0.5 = still; world x/z, or u/v with flowSpace uv) times speed, b = extra foam. Empty: the uniform flow."),
            field({ key: "vertexFlow", type: "boolean", default: false, description: "AAA-10: the flow comes from the mesh's vertex colours (rg flow, b speed change, a width; what River3D and Waterfall3D build)." }),
            field({ key: "flowSpace", type: "select", options: FLOW_SPACES, default: "world", description: "AAA-10: pattern space of a varying flow: world x/z, or uv (u across times the width, v along in metres: a river strip)." }),
            field({ key: "flowPhase", type: "number", min: 0.1, max: 20, step: 0.05, default: 1.5, unit: "s", description: "AAA-10: seconds per advection cycle (two phases half a cycle apart, cross-faded so the pattern never stretches)." }),
            field({ key: "flowEnergy", type: "boolean", default: true, description: "AAA-10: keep the ripple energy constant across the two-phase blend (off: plain linear blend, which pulses)." }),
            field({ key: "foamAcceleration", type: "number", min: 0, max: 10, step: 0.05, default: 1, description: "AAA-10: foam per unit of speed change along the flow (rapids, the foot of a fall)." }),
            field({ key: "foamDepth", type: "number", min: 0, max: 20, step: 0.05, default: 0, unit: "m", description: "AAA-10: water shallower than this foams (shores and obstacles; needs absorption or refraction). 0 = off." }),
            field({ key: "foamSteep", type: "range", min: 0, max: 1, step: 0.01, default: 1, description: "AAA-10: foam on steep water (a falling sheet)." }),
            field({ key: "flowReactive", type: "range", min: 0, max: 1, step: 0.01, default: 0.5, description: "AAA-10: under TAA, the least weight of the new frame on a flowing surface (stops the moving pattern smearing)." }),
            field({ key: "twoSided", type: "boolean", default: false, description: "AAA-10: draw the back faces too (a waterfall's sheet seen from behind)." }),
            ...litFields({ albedoColor: rgba("#3f93a3"), roughness: 0.12, metallic: 0.05, name: "WaterMaterial", lighting: false }),
        ]),
    }),
});

export class MaterialSchema {
    /** @type {Readonly<Record<MaterialType, MaterialTypeSchema>>} Per-type schemas: `{ label, description, fields }`. */
    static SCHEMAS = SCHEMAS;
    /** @type {typeof MATERIAL_COMPONENT} */
    static COMPONENT = MATERIAL_COMPONENT;

    /**
     * The material types with a schema, `standard` first.
     * @returns {MaterialType[]}
     */
    static Types() {
        return [...MATERIAL_TYPES];
    }

    /**
     * @param {unknown} type
     * @returns {type is MaterialType}
     */
    static Has(type) {
        return typeof type === "string" && Object.hasOwn(SCHEMAS, type);
    }

    /**
     * The type a `Material` resolves to: its `type`, standard when missing (as `CreateMaterial`
     * builds it). Types without a schema (`unlit`, `shader`, `celestial`) are returned as they are.
     * @param {Record<string, any>} [values]
     * @returns {string}
     */
    static TypeOf(values = {}) {
        const type = values?.type;
        return typeof type === "string" && type ? type : "standard";
    }

    /**
     * @param {string} type
     * @returns {string}
     */
    static Label(type) {
        return SCHEMAS[type]?.label ?? type;
    }

    /**
     * The fields of one material type (the `type` select first). Types without a schema get the
     * standard fields.
     * @param {string} [type="standard"]
     * @returns {readonly Readonly<MaterialField>[]}
     */
    static Fields(type = "standard") {
        return (SCHEMAS[type] ?? SCHEMAS.standard).fields;
    }

    /**
     * The texture-slot fields of a type (`slot: true`), with their ggx colour space.
     * @param {string} [type="standard"]
     * @returns {Readonly<MaterialField>[]}
     */
    static Slots(type = "standard") {
        return this.Fields(type).filter(item => item.slot);
    }

    /**
     * The values a material of `type` has for every field (fresh copies). `values` refines the
     * derived ones: a surface `preset`'s colour, roughness, metallic, reflection and name, and the
     * emissive colour that is white under ggx with an emissive map.
     * @param {string} [type="standard"]
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any>}
     */
    static Defaults(type = "standard", values = {}) {
        const resolved = this.Has(type) ? type : "standard";
        const result = Object.fromEntries(this.Fields(resolved).map(item => [item.key, structuredClone(item.default)]));
        result.type = resolved;
        if (resolved === "surface") {
            const preset = SURFACE_PRESET_NAMES.includes(values?.preset) ? values.preset : "stone";
            const { albedoColor, roughness, metallic, reflection } = SURFACE_PRESETS[preset];
            Object.assign(result, { albedoColor: rgba(albedoColor), roughness, metallic, reflection, name: `${preset} surface` });
        }
        if (values?.brdf === "ggx" && values?.emissiveMap && resolved !== "toon" && resolved !== "water") result.emissiveColor = [1, 1, 1];
        return result;
    }

    /**
     * A `Material`'s values over its type's defaults, numbers clamped to the schema's range; unknown
     * keys are kept and `optional` fields left out stay out (the class derives them). Types without
     * a schema pass through unchanged. `Resolve({ type })` builds the same material as `new X()`.
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any>}
     */
    static Resolve(values = {}) {
        const type = this.TypeOf(values);
        if (!this.Has(type)) return structuredClone(values ?? {});
        const fields = this.Fields(type).filter(item => !item.optional || values?.[item.key] !== undefined);
        return { ...SceneComponents.ResolveFields(fields, values), type };
    }
}
