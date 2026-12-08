/**
 * Parses a colour: [r, g, b(, a)] in 0..1 or "#rrggbb" / "#rgb". Null when invalid.
 * @param {unknown} value
 * @returns {number[]|null}
 */
export function ParseColor(value: unknown): number[] | null;
/**
 * Validates a curve of `kind`; returns error messages (empty when valid).
 * @param {unknown} curve
 * @param {CurveKind} kind
 * @param {{min?: number, max?: number}} [range]
 * @returns {string[]}
 */
export function ValidateCurve(curve: unknown, kind: CurveKind, { min, max }?: {
    min?: number;
    max?: number;
}): string[];
/**
 * A curve compiled for evaluation: times and values as numbers (colours as RGB triples).
 * @typedef {{kind: CurveKind, constant: number[]|null, times: number[], values: number[][], interpolation: string}} CompiledCurve
 */
/**
 * Compiles a validated curve (call ValidateCurve first). Missing curves compile to `fallback`.
 * @param {unknown} curve
 * @param {CurveKind} kind
 * @param {number|number[]} [fallback]
 * @returns {CompiledCurve}
 */
export function CompileCurve(curve: unknown, kind: CurveKind, fallback?: number | number[]): CompiledCurve;
/**
 * Evaluates a compiled curve at a day phase (wrapped into 0..1) into `out` (length 1 or 3).
 * @param {CompiledCurve} curve
 * @param {number} phase
 * @param {number[]} out
 * @returns {number[]} out
 */
export function EvaluateCurve(curve: CompiledCurve, phase: number, out: number[]): number[];
/**
 * A curve compiled for evaluation: times and values as numbers (colours as RGB triples).
 */
export type CompiledCurve = {
    kind: CurveKind;
    constant: number[] | null;
    times: number[];
    values: number[][];
    interpolation: string;
};
export type CurveKind = "number" | "color";
