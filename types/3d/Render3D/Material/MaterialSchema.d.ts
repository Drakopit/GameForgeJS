import type { SchemaField } from "../Scene/SceneRenderSettings.js";

/** The material types with a schema, `standard` first. */
export const MATERIAL_TYPES: readonly ["standard", "toon", "surface", "water"];
/** The component name on a mesh node. */
export const MATERIAL_COMPONENT: "Material";
/** SurfaceMaterial presets. */
export const SURFACE_PRESET_NAMES: readonly ["stone", "water", "metal", "wood"];
/** WaterMaterial styles. */
export const WATER_STYLES: readonly ["river", "lake", "waterfall"];

export type MaterialType = (typeof MATERIAL_TYPES)[number];

/** A material field: the `SceneComponents` format plus the material attributes. */
export type MaterialField = SchemaField & {
    /** A texture slot naming a resources.json image. */
    slot?: boolean;
    /** The slot's upload colour space under `brdf: "ggx"`. */
    colorSpace?: "srgb" | "linear";
    /** The class derives the value when it is left out; `Resolve` does not write it. */
    optional?: boolean;
    /** Read only by this lighting model. */
    when?: Readonly<{ brdf: "ggx" }>;
    /** `"model"`: read only on a node that draws a resources.json model. */
    scope?: "model";
    /** Accepted and kept, not drawn yet. */
    reserved?: boolean;
};
export type MaterialTypeSchema = Readonly<{ label: string; description: string; fields: readonly Readonly<MaterialField>[] }>;

/**
 * The canonical schema of a scene material (SC1-05): a mesh node's `Material` component, one field
 * list per `type` (standard, toon, surface, water). Defaults equal the classes' constructor
 * defaults: `Resolve({ type })` builds the same material as `new XMaterial()`.
 */
export class MaterialSchema {
    static SCHEMAS: Readonly<Record<MaterialType, MaterialTypeSchema>>;
    static COMPONENT: "Material";
    static Types(): MaterialType[];
    static Has(type: unknown): type is MaterialType;
    /** The material's `type`, "standard" when missing; types without a schema are returned as they are. */
    static TypeOf(values?: Record<string, any>): string;
    static Label(type: string): string;
    /** The fields of one type (the `type` select first); unknown types get the standard fields. */
    static Fields(type?: string): readonly Readonly<MaterialField>[];
    /** The texture-slot fields of a type. */
    static Slots(type?: string): readonly Readonly<MaterialField>[];
    /** Every field's value for a type (fresh copies); `values` refines the derived ones (surface preset, ggx emissive). */
    static Defaults(type?: string, values?: Record<string, any>): Record<string, any>;
    /** Values over the type's defaults, clamped; unknown keys kept, optional fields left out stay out. */
    static Resolve(values?: Record<string, any>): Record<string, any>;
}
