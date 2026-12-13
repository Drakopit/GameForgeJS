import type { SchemaField } from "../Scene/SceneRenderSettings.js";

/** The `Light.type` values, canonical ones (directional, point, spot) first. */
export const LIGHT_TYPES: readonly ["directional", "point", "spot", "ambient", "hemisphere"];
/** The node type that carries a `Light` component. */
export const LIGHT_NODE_TYPE: "Light3D";
/** The component name on that node. */
export const LIGHT_COMPONENT: "Light";

export type LightType = (typeof LIGHT_TYPES)[number];
export type LightTypeSchema = Readonly<{ label: string; description: string; fields: readonly Readonly<SchemaField>[] }>;

/**
 * The canonical schema of a scene light (CAN-02): a `Light3D` node's `Light` component, one field
 * list per `type`, in the `SceneComponents` field format. Defaults equal the light classes'
 * constructor defaults: `Resolve({ type })` builds the same light as `new XLight()`.
 */
export class LightSchema {
    static SCHEMAS: Readonly<Record<LightType, LightTypeSchema>>;
    static NODE_TYPE: "Light3D";
    static COMPONENT: "Light";
    /** The light types, canonical ones first. */
    static Types(): LightType[];
    static Has(type: unknown): type is LightType;
    /** The type a `Light` component resolves to: its `type`, directional when missing or unknown. */
    static TypeOf(values?: Record<string, any>): LightType;
    static Label(type: string): string;
    /** The fields of one light type (the `type` select first); unknown types get the directional fields. */
    static Fields(type?: string): readonly Readonly<SchemaField>[];
    /** The default values of a light type (fresh copies). */
    static Defaults(type?: string): Record<string, any> & { type: LightType };
    /** A `Light` component's values over its type's defaults, numbers clamped; unknown keys kept. */
    static Resolve(values?: Record<string, any>): Record<string, any> & { type: LightType };
}
