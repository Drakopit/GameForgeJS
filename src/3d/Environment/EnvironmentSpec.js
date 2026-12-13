// @ts-check
/**
 * Field specs of environment profiles: the value kind, its constraints and the editor field type
 * (`editor`, in the editor's inspector vocabulary, D5). EnvironmentProfile validates with them and
 * builds `Fields()` / `LayerFields()` from them; layer types declare theirs with the same helpers.
 *
 * Kinds: number, number-or-null, integer, curve (a number constant or keyed over the day),
 * color-curve (a colour constant or keyed), color-curve-or-sky, image-or-sky, enum, string, boolean, vec2,
 * object, plus profile-only kinds (sky-type, uniforms, layers).
 */

/** @typedef {{kind: string, editor?: string, min?: number, max?: number, options?: string[], fields?: Record<string, FieldSpec>, group?: string, accept?: string[], default?: any, unit?: string, description?: string}} FieldSpec */

/** @returns {FieldSpec} */
export const num = (min = -Infinity, max = Infinity, editor = "number") => ({ kind: "number", min, max, editor });
/** @returns {FieldSpec} */
export const curve = (min = -Infinity, max = Infinity) => ({ kind: "curve", min, max, editor: "curve" });
/** @returns {FieldSpec} */
export const color = () => ({ kind: "color-curve", editor: "gradient" });
/** @returns {FieldSpec} */
export const choice = (...options) => ({ kind: "enum", options, editor: "select" });
/** @returns {FieldSpec} */
export const text = (editor = "string") => ({ kind: "string", editor });
/** @returns {FieldSpec} */
export const flag = () => ({ kind: "boolean", editor: "boolean" });
/** @returns {FieldSpec} */
export const integer = (min = -Infinity, max = Infinity) => ({ kind: "integer", min, max, editor: "number" });
/** @returns {FieldSpec} */
export const object = (fields, extra = {}) => ({ kind: "object", fields, ...extra });

/** Keys every layer definition may have, with their specs. */
export const COMMON_LAYER_FIELDS = Object.freeze({
    type: text(),
    id: text(),
    name: text(),
    enabled: flag(),
    minQuality: integer(0, 3),
    seed: integer(),
});
