/**
 * Checks a value against a field list (see the module comment). `extra(value, fail)` adds the
 * checks the fields cannot express.
 * @param {readonly Readonly<SchemaField & {integer?: boolean, check?: (value: unknown) => string|null}>[]} fields
 * @param {unknown} value
 * @param {string} path
 * @param {string} shape - The object form in the "expected" message.
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateFields(fields: readonly Readonly<SchemaField & {
    integer?: boolean;
    check?: (value: unknown) => string | null;
}>[], value: unknown, path: string, shape: string): {
    errors: {
        path: string;
        message: string;
    }[];
    warnings: {
        path: string;
        message: string;
    }[];
};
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
export function ResolveFields<T>(fields: readonly Readonly<SchemaField>[], defaults: Readonly<T>, value: unknown, name: string, shape: string): T | null;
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
export function OverrideFields<T>(fields: readonly Readonly<SchemaField>[], defaults: Readonly<T>, settings: T | null, override: unknown, out: T): T | null;
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
