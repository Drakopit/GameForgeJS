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
export const MATERIAL_TYPES: readonly ["standard", "toon", "surface", "water", "foliage"];
/** The component name on a mesh node. */
export const MATERIAL_COMPONENT: "Material";
/** Surface presets (SurfaceMaterial). */
export const SURFACE_PRESET_NAMES: readonly ["stone", "water", "metal", "wood"];
/** WaterMaterial styles. */
export const WATER_STYLES: readonly ["river", "lake", "waterfall"];
export class MaterialSchema {
    /** @type {Readonly<Record<MaterialType, MaterialTypeSchema>>} Per-type schemas: `{ label, description, fields }`. */
    static SCHEMAS: Readonly<Record<MaterialType, MaterialTypeSchema>>;
    /** @type {typeof MATERIAL_COMPONENT} */
    static COMPONENT: typeof MATERIAL_COMPONENT;
    /**
     * The material types with a schema, `standard` first.
     * @returns {MaterialType[]}
     */
    static Types(): MaterialType[];
    /**
     * @param {unknown} type
     * @returns {type is MaterialType}
     */
    static Has(type: unknown): type is MaterialType;
    /**
     * The type a `Material` resolves to: its `type`, standard when missing (as `CreateMaterial`
     * builds it). Types without a schema (`unlit`, `shader`, `celestial`) are returned as they are.
     * @param {Record<string, any>} [values]
     * @returns {string}
     */
    static TypeOf(values?: Record<string, any>): string;
    /**
     * @param {string} type
     * @returns {string}
     */
    static Label(type: string): string;
    /**
     * The fields of one material type (the `type` select first). Types without a schema get the
     * standard fields.
     * @param {string} [type="standard"]
     * @returns {readonly Readonly<MaterialField>[]}
     */
    static Fields(type?: string): readonly Readonly<MaterialField>[];
    /**
     * The texture-slot fields of a type (`slot: true`), with their ggx colour space.
     * @param {string} [type="standard"]
     * @returns {Readonly<MaterialField>[]}
     */
    static Slots(type?: string): Readonly<MaterialField>[];
    /**
     * The values a material of `type` has for every field (fresh copies). `values` refines the
     * derived ones: a surface `preset`'s colour, roughness, metallic, reflection and name, and the
     * emissive colour that is white under ggx with an emissive map.
     * @param {string} [type="standard"]
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any>}
     */
    static Defaults(type?: string, values?: Record<string, any>): Record<string, any>;
    /**
     * A `Material`'s values over its type's defaults, numbers clamped to the schema's range; unknown
     * keys are kept and `optional` fields left out stay out (the class derives them). Types without
     * a schema pass through unchanged. `Resolve({ type })` builds the same material as `new X()`.
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any>}
     */
    static Resolve(values?: Record<string, any>): Record<string, any>;
}
/**
 * A material type with a schema.
 */
export type MaterialType = (typeof MATERIAL_TYPES)[number];
/**
 * A material field: the `SceneComponents` format plus the material attributes.
 */
export type MaterialField = SchemaField & MaterialFieldAttributes;
export type MaterialFieldAttributes = {
    /**
     * - A texture slot naming a resources.json image.
     */
    slot?: boolean;
    /**
     * - The slot's upload colour space under `brdf: "ggx"`.
     */
    colorSpace?: "srgb" | "linear";
    /**
     * - The class derives the value when it is left out; `Resolve` does not write it.
     */
    optional?: boolean;
    /**
     * - Read only by this lighting model.
     */
    when?: Readonly<{
        brdf: "ggx";
    }>;
    /**
     * - `"model"`: read only on a node that draws a resources.json model.
     */
    scope?: "model";
    /**
     * - Accepted and kept, not drawn yet.
     */
    reserved?: boolean;
};
/**
 * The schema of one material type.
 */
export type MaterialTypeSchema = Readonly<{
    label: string;
    description: string;
    fields: readonly Readonly<MaterialField>[];
}>;
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
