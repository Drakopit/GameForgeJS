// @ts-check
/**
 * Time-of-day curves of an environment profile.
 *
 * A value is either constant or keyed over the day phase (0 midnight, 0.25 sunrise, 0.5 noon,
 * 0.75 sunset), in the same `[[t, value], ...]` form the editor's `curve` and `gradient` fields
 * use, so an inspector edits them with its existing widgets:
 *
 *   0.8                                    constant number
 *   [0.9, 0.8, 0.6]  or  "#e6cc99"          constant colour (RGB 0..1, optional alpha ignored)
 *   [[0.25, 0.1], [0.5, 1], [0.75, 0.1]]    keyed number
 *   [[0, "#0b1026"], [0.5, [0.5, 0.7, 1]]] keyed colour
 *   { "keys": [...], "interpolation": "smooth" | "linear" | "step" }
 *
 * Keyed curves wrap around midnight: after the last key the value moves towards the first.
 */

/** @typedef {"number"|"color"} CurveKind */

const HEX = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i;

/**
 * Parses a colour: [r, g, b(, a)] in 0..1 or "#rrggbb" / "#rgb". Null when invalid.
 * @param {unknown} value
 * @returns {number[]|null}
 */
export function ParseColor(value) {
    if (typeof value === "string" && HEX.test(value)) {
        let hex = value.slice(1);
        if (hex.length === 3) hex = hex.split("").map(c => c + c).join("");
        return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    }
    if (Array.isArray(value) && (value.length === 3 || value.length === 4) && value.every(n => typeof n === "number" && Number.isFinite(n))) {
        return value.slice(0, 3);
    }
    return null;
}

function keysOf(curve) {
    if (Array.isArray(curve) && curve.length && curve.every(key => Array.isArray(key) && key.length === 2 && typeof key[0] === "number")) return curve;
    if (curve && typeof curve === "object" && !Array.isArray(curve) && Array.isArray(/** @type {any} */ (curve).keys)) return /** @type {any} */ (curve).keys;
    return null;
}

/**
 * Validates a curve of `kind`; returns error messages (empty when valid).
 * @param {unknown} curve
 * @param {CurveKind} kind
 * @param {{min?: number, max?: number}} [range]
 * @returns {string[]}
 */
export function ValidateCurve(curve, kind, { min = -Infinity, max = Infinity } = {}) {
    const checkValue = (value, where) => {
        if (kind === "color") return ParseColor(value) ? [] : [`${where}: expected a colour ([r, g, b] in 0..1 or "#rrggbb")`];
        if (typeof value !== "number" || !Number.isFinite(value)) return [`${where}: expected a number`];
        return value < min || value > max ? [`${where}: ${value} is outside ${min}..${max}`] : [];
    };
    const keys = keysOf(curve);
    if (!keys) {
        if (curve && typeof curve === "object" && !Array.isArray(curve)) return ["expected a value, [[t, value], ...] keys or { keys }"];
        return checkValue(curve, "value");
    }
    const errors = [];
    const interpolation = /** @type {any} */ (curve).interpolation;
    if (interpolation !== undefined && !["linear", "smooth", "step"].includes(interpolation)) errors.push(`interpolation: "${interpolation}" is not linear, smooth or step`);
    if (!keys.length) errors.push("keys: at least one key");
    let previous = -Infinity;
    keys.forEach((key, index) => {
        if (!Array.isArray(key) || key.length !== 2) { errors.push(`keys[${index}]: expected [t, value]`); return; }
        const [t, value] = key;
        if (typeof t !== "number" || t < 0 || t > 1) errors.push(`keys[${index}]: time ${t} is outside 0..1`);
        else if (t < previous) errors.push(`keys[${index}]: keys must be sorted by time`);
        previous = typeof t === "number" ? t : previous;
        errors.push(...checkValue(value, `keys[${index}]`));
    });
    return errors;
}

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
export function CompileCurve(curve, kind, fallback = kind === "color" ? [1, 1, 1] : 0) {
    const asValue = value => kind === "color" ? (ParseColor(value) ?? [1, 1, 1]) : [Number(value)];
    const keys = curve === undefined || curve === null ? null : keysOf(curve);
    if (!keys) {
        const value = curve === undefined || curve === null ? (Array.isArray(fallback) ? fallback.slice(0, 3) : [fallback]) : asValue(curve);
        return { kind, constant: value, times: [], values: [], interpolation: "linear" };
    }
    return {
        kind, constant: null,
        times: keys.map(key => key[0]),
        values: keys.map(key => asValue(key[1])),
        interpolation: /** @type {any} */ (curve).interpolation ?? "linear",
    };
}

/**
 * Evaluates a compiled curve at a day phase (wrapped into 0..1) into `out` (length 1 or 3).
 * @param {CompiledCurve} curve
 * @param {number} phase
 * @param {number[]} out
 * @returns {number[]} out
 */
export function EvaluateCurve(curve, phase, out) {
    const size = curve.kind === "color" ? 3 : 1;
    if (curve.constant) {
        for (let i = 0; i < size; i++) out[i] = curve.constant[i];
        return out;
    }
    const { times, values } = curve, count = times.length;
    const t = phase - Math.floor(phase);
    if (count === 1) { for (let i = 0; i < size; i++) out[i] = values[0][i]; return out; }
    // The key at or before t (wrapping to the last key before the first one).
    let index = count - 1;
    for (let k = 0; k < count; k++) { if (times[k] <= t) index = k; else break; }
    const next = (index + 1) % count;
    let span = times[next] - times[index];
    let local = t - times[index];
    if (span <= 0) span += 1;
    if (local < 0) local += 1;
    let f = span > 0 ? Math.min(Math.max(local / span, 0), 1) : 0;
    if (curve.interpolation === "step") f = 0;
    else if (curve.interpolation === "smooth") f = f * f * (3 - 2 * f);
    const a = values[index], b = values[next];
    for (let i = 0; i < size; i++) out[i] = a[i] + (b[i] - a[i]) * f;
    return out;
}
