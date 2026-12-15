// @ts-check
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

/**
 * AAA-08: validation and resolution shared by the field-described post effects (motion blur, depth
 * of field, lens flare): a value is `undefined` / `null` / `false` (off), `true` (the defaults) or
 * an object of the fields' keys over the defaults. Numbers are checked against the fields' `min` /
 * `max` (integers where `integer` is set), selects against their `options`.
 */

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);

/**
 * Checks a value against a field list (see the module comment). `extra(value, fail)` adds the
 * checks the fields cannot express.
 * @param {readonly Readonly<SchemaField & {integer?: boolean, check?: (value: unknown) => string|null}>[]} fields
 * @param {unknown} value
 * @param {string} path
 * @param {string} shape - The object form in the "expected" message.
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateFields(fields, value, path, shape) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || typeof value === "boolean") return { errors, warnings };
    if (!isObject(value)) {
        errors.push({ path, message: `expected true, false or ${shape}` });
        return { errors, warnings };
    }
    const v = /** @type {Record<string, unknown>} */ (value);
    const keys = fields.map(field => field.key);
    for (const key of Object.keys(v)) if (!keys.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    for (const field of fields) {
        if (!(field.key in v)) continue;
        const item = v[field.key], at = `${path}.${field.key}`;
        if (field.check) {
            const message = field.check(item);
            if (message) errors.push({ path: at, message });
            continue;
        }
        if (field.type === "boolean") {
            if (typeof item !== "boolean") errors.push({ path: at, message: "expected true or false" });
        } else if (field.type === "number" || field.type === "range") {
            const low = field.min ?? -Infinity, high = field.max ?? Infinity;
            const ok = finite(item) && /** @type {number} */ (item) >= low && /** @type {number} */ (item) <= high && (!field.integer || Number.isInteger(item));
            if (!ok) errors.push({ path: at, message: `expected ${field.integer ? "an integer" : "a number"}${Number.isFinite(low) && Number.isFinite(high) ? ` from ${low} to ${high}` : Number.isFinite(low) ? ` ≥ ${low}` : ""}` });
        } else if (field.type === "select") {
            if (!/** @type {readonly unknown[]} */ (field.options ?? []).includes(item)) errors.push({ path: at, message: `expected one of ${(field.options ?? []).map(option => JSON.stringify(option)).join(", ")}` });
        } else if (field.type === "string" || field.type === "image") {
            if (typeof item !== "string") errors.push({ path: at, message: "expected a string" });
        }
    }
    return { errors, warnings };
}

/**
 * A value as a renderer keeps it: null when off (`undefined`, `null`, `false`), the defaults for
 * `true`, the defaults overlaid with an object's known keys otherwise (a fresh object).
 * @template T
 * @param {readonly Readonly<SchemaField>[]} fields
 * @param {Readonly<T>} defaults
 * @param {unknown} value
 * @param {string} name - For the error message.
 * @param {string} shape
 * @returns {T|null}
 * @throws {TypeError} When the value is invalid.
 */
export function ResolveFields(fields, defaults, value, name, shape) {
    if (value === undefined || value === null || value === false) return null;
    const { errors } = ValidateFields(fields, value, name, shape);
    if (errors.length) throw new TypeError(`Invalid ${name}: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
    const settings = /** @type {any} */ ({ ...defaults });
    if (isObject(value)) for (const field of fields) if (field.key in /** @type {object} */ (value)) settings[field.key] = /** @type {any} */ (value)[field.key];
    return settings;
}

/**
 * Merges a per-camera override (a partial object of the same fields; `null` / `undefined`: none)
 * over resolved settings. Unknown keys and invalid values are ignored (a sequence may animate the
 * override every frame: it never throws). `enabled` in the override turns the effect on or off for
 * that camera (with the renderer's other values, or the defaults when the renderer has none).
 * @template T
 * @param {readonly Readonly<SchemaField>[]} fields
 * @param {Readonly<T>} defaults
 * @param {T|null} settings
 * @param {unknown} override
 * @param {T} out - Scratch object written and returned.
 * @returns {T|null}
 */
export function OverrideFields(fields, defaults, settings, override, out) {
    if (!isObject(override)) return settings;
    const o = /** @type {Record<string, unknown>} */ (override);
    if (!settings && o.enabled !== true) return null;
    Object.assign(/** @type {object} */ (out), settings ?? defaults);
    for (const field of fields) {
        if (!(field.key in o)) continue;
        const item = o[field.key];
        if (field.type === "number" || field.type === "range") {
            if (finite(item)) /** @type {any} */ (out)[field.key] = Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, /** @type {number} */ (item)));
        } else if (field.type === "boolean") {
            if (typeof item === "boolean") /** @type {any} */ (out)[field.key] = item;
        } else if (field.type === "select") {
            if (/** @type {readonly unknown[]} */ (field.options ?? []).includes(item)) /** @type {any} */ (out)[field.key] = item;
        } else /** @type {any} */ (out)[field.key] = item;
    }
    return out;
}
