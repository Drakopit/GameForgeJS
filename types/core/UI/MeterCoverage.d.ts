/**
 * Per-line visible weight of a fill, ordered from the anchored side of `direction` (`up`:
 * bottom row first; `right`: left column first). A pixel's weight is its fill alpha times the
 * transparency of the frame over it (`fill × (1 − frame)`, both 0..1).
 * @param {AlphaImage} fill - RGBA pixels (ImageData-like) of the fill layer.
 * @param {AlphaImage|null} [frame] - RGBA pixels of the frame layer at the same size.
 * @param {MeterDirection} [direction="right"]
 * @returns {Float64Array}
 */
export function LineWeights(fill: AlphaImage, frame?: AlphaImage | null, direction?: MeterDirection): Float64Array;
/**
 * A coverage curve from per-line weights (anchored side first): entry `i` is the edge position
 * (0..1 of the lines) at which the weight before the edge is `i / (size − 1)` of the total.
 * Non-decreasing and linear inside a line; the first entry is where the visible fill starts and
 * the last where it ends (empty margins and fully occluded lines are skipped, so any value above
 * 0 shows some fill and any value below 1 leaves some out). `SampleCoverage` maps exactly 0 to
 * 0 and exactly 1 to 1 (the whole image). Null when the weights hold nothing (draw linearly).
 * @param {ArrayLike<number>} weights @param {number} [size=COVERAGE_SIZE] @returns {Float32Array|null}
 */
export function CoverageCurve(weights: ArrayLike<number>, size?: number): Float32Array | null;
/**
 * The fill edge position (0..1 from the anchored side) for a displayed fraction: the curve
 * sampled with linear interpolation; exactly 0 → 0 (nothing) and exactly 1 → 1 (the whole fill
 * image, margins included). Without a curve, the fraction.
 * @param {ArrayLike<number>|null|undefined} curve @param {number} fraction
 */
export function SampleCoverage(curve: ArrayLike<number> | null | undefined, fraction: number): number;
/**
 * The coverage curve of a fill (and the frame over it) from their RGBA pixels.
 * @param {AlphaImage} fill @param {AlphaImage|null} [frame] @param {MeterDirection} [direction="right"] @param {number} [size]
 * @returns {Float32Array|null}
 */
export function CoverageFromPixels(fill: AlphaImage, frame?: AlphaImage | null, direction?: MeterDirection, size?: number): Float32Array | null;
/**
 * True when this environment can read canvas pixels back (`getImageData` on an
 * `OffscreenCanvas` or DOM canvas). False in Node and other headless runtimes without one.
 */
export function CanReadPixels(): boolean;
/**
 * Why an image cannot give a coverage curve here, or null when it can be read back:
 * `missing` (no image), `loading` (not decoded yet), `no-readback` (no `OffscreenCanvas` / DOM
 * canvas with `getImageData`), `tainted` (a cross-origin image loaded without CORS: load it from the
 * page's origin, or set `crossOrigin` before `src` on a server that allows it), `unreadable`.
 * Reads one pixel; for diagnostics when a curve is missing, never while drawing every frame.
 * @param {any} image
 * @returns {"missing"|"loading"|"no-readback"|"tainted"|"unreadable"|null}
 */
export function ImageReadProblem(image: any): "missing" | "loading" | "no-readback" | "tainted" | "unreadable" | null;
/**
 * Computes the coverage curve of a layered meter from its images: the fill layer (`image` +
 * `region`) drawn at its source size, and the frame layer drawn over the same destination
 * (accounting for the meter's `inset`, in units of the frame's natural size). Reads pixels back
 * once per layer; call it when the images load, never while drawing. Null when readback is not
 * possible (headless, tainted image) or the fill is empty.
 * @param {{image?: any, region?: {x: number, y: number, width: number, height: number}|null}|null|undefined} fill
 * @param {{image?: any, region?: {x: number, y: number, width: number, height: number}|null}|null|undefined} frame
 * @param {{direction?: MeterDirection, inset?: {left: number, top: number, right: number, bottom: number}|null, size?: number, maxSide?: number}} [options]
 * @returns {Float32Array|null}
 */
export function MeterCoverage(fill: {
    image?: any;
    region?: {
        x: number;
        y: number;
        width: number;
        height: number;
    } | null;
} | null | undefined, frame: {
    image?: any;
    region?: {
        x: number;
        y: number;
        width: number;
        height: number;
    } | null;
} | null | undefined, { direction, inset, size, maxSide }?: {
    direction?: MeterDirection;
    inset?: {
        left: number;
        top: number;
        right: number;
        bottom: number;
    } | null;
    size?: number;
    maxSide?: number;
}): Float32Array | null;
/**
 * Area-proportional meter fill ("fillMode: area").
 *
 * A linear meter moves its cut edge in proportion to the value, so a heart or a round orb at 10%
 * shows far less than a tenth of its visible fill: the bottom rows of a heart are narrow. An
 * area meter instead moves the edge so that the *visible interior area* shown (the fill layer's
 * alpha, minus what the frame layer drawn over it occludes) is the value's fraction of the whole.
 *
 * The mapping is a coverage curve: a monotonic lookup table from the displayed fraction (0..1,
 * `size` evenly spaced entries) to the fill edge position along the fill direction (0..1 of the
 * fill image, from the anchored side). It is computed once from the layer images' alpha (one
 * `getImageData` per layer, when a skin's atlas loads) and only sampled while drawing: drawing
 * never reads pixels back.
 *
 * Environments without canvas pixel readback (Node, workers without OffscreenCanvas, tainted
 * images) get no curve; the meter then draws linearly.
 */
/** @typedef {"right"|"left"|"up"|"down"} MeterDirection */
/** @typedef {{data: ArrayLike<number>, width: number, height: number}} AlphaImage */
/** Entries of a coverage curve (displayed fraction → edge position). */
export const COVERAGE_SIZE: 256;
export type MeterDirection = "right" | "left" | "up" | "down";
export type AlphaImage = {
    data: ArrayLike<number>;
    width: number;
    height: number;
};
