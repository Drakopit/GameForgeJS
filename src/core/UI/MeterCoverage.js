// @ts-check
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
export const COVERAGE_SIZE = 256;

/**
 * Per-line visible weight of a fill, ordered from the anchored side of `direction` (`up`:
 * bottom row first; `right`: left column first). A pixel's weight is its fill alpha times the
 * transparency of the frame over it (`fill × (1 − frame)`, both 0..1).
 * @param {AlphaImage} fill - RGBA pixels (ImageData-like) of the fill layer.
 * @param {AlphaImage|null} [frame] - RGBA pixels of the frame layer at the same size.
 * @param {MeterDirection} [direction="right"]
 * @returns {Float64Array}
 */
export function LineWeights(fill, frame = null, direction = "right") {
    const { width, height, data } = fill;
    const over = frame && frame.width === width && frame.height === height ? frame.data : null;
    const vertical = direction === "up" || direction === "down";
    const lines = new Float64Array(vertical ? height : width);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = (y * width + x) * 4 + 3;
            const alpha = data[index] / 255;
            if (alpha <= 0) continue;
            const visible = over ? alpha * (1 - over[index] / 255) : alpha;
            if (visible <= 0) continue;
            const line = direction === "up" ? height - 1 - y : direction === "down" ? y : direction === "left" ? width - 1 - x : x;
            lines[line] += visible;
        }
    }
    return lines;
}

/**
 * A coverage curve from per-line weights (anchored side first): entry `i` is the edge position
 * (0..1 of the lines) at which the weight before the edge is `i / (size − 1)` of the total.
 * Non-decreasing and linear inside a line; the first entry is where the visible fill starts and
 * the last where it ends (empty margins and fully occluded lines are skipped, so any value above
 * 0 shows some fill and any value below 1 leaves some out). `SampleCoverage` maps exactly 0 to
 * 0 and exactly 1 to 1 (the whole image). Null when the weights hold nothing (draw linearly).
 * @param {ArrayLike<number>} weights @param {number} [size=COVERAGE_SIZE] @returns {Float32Array|null}
 */
export function CoverageCurve(weights, size = COVERAGE_SIZE) {
    const count = weights.length;
    const steps = Math.max(2, Math.floor(size));
    let total = 0;
    for (let i = 0; i < count; i++) total += Math.max(0, Number(weights[i]) || 0);
    if (!(total > 0) || count === 0) return null;
    const curve = new Float32Array(steps);
    let first = 0, last = count - 1;
    while (first < count && !(Number(weights[first]) > 0)) first++;
    while (last > first && !(Number(weights[last]) > 0)) last--;
    let line = 0, before = 0;
    for (let i = 1; i < steps - 1; i++) {
        const target = (i / (steps - 1)) * total;
        // Advance to the line whose span holds the target (skipping empty lines).
        while (line < count && before + Math.max(0, Number(weights[line]) || 0) < target) {
            before += Math.max(0, Number(weights[line]) || 0);
            line++;
        }
        if (line >= count) { curve[i] = 1; continue; }
        const weight = Math.max(0, Number(weights[line]) || 0);
        const inside = weight > 0 ? (target - before) / weight : 0;
        curve[i] = Math.min(1, (line + Math.min(1, Math.max(0, inside))) / count);
    }
    curve[0] = first / count;
    curve[steps - 1] = (last + 1) / count;
    // Float rounding never makes it decrease.
    for (let i = 1; i < steps; i++) if (curve[i] < curve[i - 1]) curve[i] = curve[i - 1];
    return curve;
}

/**
 * The fill edge position (0..1 from the anchored side) for a displayed fraction: the curve
 * sampled with linear interpolation; exactly 0 → 0 (nothing) and exactly 1 → 1 (the whole fill
 * image, margins included). Without a curve, the fraction.
 * @param {ArrayLike<number>|null|undefined} curve @param {number} fraction
 */
export function SampleCoverage(curve, fraction) {
    const f = Number.isFinite(Number(fraction)) ? Math.min(1, Math.max(0, Number(fraction))) : 0;
    if (!curve || curve.length < 2) return f;
    if (f <= 0) return 0;
    if (f >= 1) return 1;
    const position = f * (curve.length - 1);
    const index = Math.floor(position);
    const t = position - index;
    const a = curve[index], b = curve[Math.min(curve.length - 1, index + 1)];
    return a + (b - a) * t;
}

/**
 * The coverage curve of a fill (and the frame over it) from their RGBA pixels.
 * @param {AlphaImage} fill @param {AlphaImage|null} [frame] @param {MeterDirection} [direction="right"] @param {number} [size]
 * @returns {Float32Array|null}
 */
export function CoverageFromPixels(fill, frame = null, direction = "right", size = COVERAGE_SIZE) {
    return CoverageCurve(LineWeights(fill, frame, direction), size);
}

/** A 2D canvas of a size for pixel readback (OffscreenCanvas, else a DOM canvas), or null. @param {number} width @param {number} height */
function ReadbackCanvas(width, height) {
    if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
    const doc = /** @type {any} */ (globalThis).document;
    if (doc && typeof doc.createElement === "function") {
        const canvas = doc.createElement("canvas");
        canvas.width = width; canvas.height = height;
        return canvas;
    }
    return null;
}

/**
 * True when this environment can read canvas pixels back (`getImageData` on an
 * `OffscreenCanvas` or DOM canvas). False in Node and other headless runtimes without one.
 */
export function CanReadPixels() {
    try {
        const canvas = ReadbackCanvas(1, 1);
        const ctx = /** @type {any} */ (canvas)?.getContext?.("2d");
        return Boolean(ctx && typeof ctx.getImageData === "function" && ctx.getImageData(0, 0, 1, 1)?.data);
    } catch {
        return false;
    }
}

/**
 * Why an image cannot give a coverage curve here, or null when it can be read back:
 * `missing` (no image), `loading` (not decoded yet), `no-readback` (no `OffscreenCanvas` / DOM
 * canvas with `getImageData`), `tainted` (a cross-origin image loaded without CORS: load it from the
 * page's origin, or set `crossOrigin` before `src` on a server that allows it), `unreadable`.
 * Reads one pixel; for diagnostics when a curve is missing, never while drawing every frame.
 * @param {any} image
 * @returns {"missing"|"loading"|"no-readback"|"tainted"|"unreadable"|null}
 */
export function ImageReadProblem(image) {
    if (!image) return "missing";
    if (image.complete === false || !((image.naturalWidth || image.width || 0) > 0 && (image.naturalHeight || image.height || 0) > 0)) return "loading";
    if (!CanReadPixels()) return "no-readback";
    try {
        const ctx = /** @type {any} */ (ReadbackCanvas(1, 1))?.getContext?.("2d");
        if (!ctx) return "no-readback";
        ctx.drawImage(image, 0, 0, 1, 1, 0, 0, 1, 1);
        ctx.getImageData(0, 0, 1, 1);
        return null;
    } catch (error) {
        return /** @type {any} */ (error)?.name === "SecurityError" ? "tainted" : "unreadable";
    }
}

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
export function MeterCoverage(fill, frame, { direction = "right", inset = null, size = COVERAGE_SIZE, maxSide = 512 } = {}) {
    const image = fill?.image;
    if (!image) return null;
    const source = fill.region ?? { x: 0, y: 0, width: image.naturalWidth || image.width || 0, height: image.naturalHeight || image.height || 0 };
    if (!(source.width > 0 && source.height > 0)) return null;
    // Big fills are read at a reduced size (the curve only needs relative areas).
    const k = Math.min(1, maxSide / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * k)), height = Math.max(1, Math.round(source.height * k));
    try {
        const canvas = ReadbackCanvas(width, height);
        const ctx = /** @type {any} */ (canvas)?.getContext?.("2d", { willReadFrequently: true });
        if (!ctx || typeof ctx.getImageData !== "function") return null;
        ctx.imageSmoothingEnabled = true;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(image, source.x, source.y, source.width, source.height, 0, 0, width, height);
        const fillPixels = ctx.getImageData(0, 0, width, height);
        let framePixels = null;
        const frameImage = frame?.image;
        if (frameImage) {
            const fs = frame.region ?? { x: 0, y: 0, width: frameImage.naturalWidth || frameImage.width || 0, height: frameImage.naturalHeight || frameImage.height || 0 };
            if (fs.width > 0 && fs.height > 0) {
                // The frame covers the whole meter; the fill sits inside its insets.
                const l = inset?.left ?? 0, t = inset?.top ?? 0, r = inset?.right ?? 0, b = inset?.bottom ?? 0;
                const innerW = fs.width - l - r, innerH = fs.height - t - b;
                const kx = innerW > 0 ? width / innerW : width / fs.width, ky = innerH > 0 ? height / innerH : height / fs.height;
                ctx.clearRect(0, 0, width, height);
                ctx.drawImage(frameImage, fs.x, fs.y, fs.width, fs.height, -l * kx, -t * ky, fs.width * kx, fs.height * ky);
                framePixels = ctx.getImageData(0, 0, width, height);
            }
        }
        return CoverageFromPixels(fillPixels, framePixels, direction, size);
    } catch {
        // A tainted (cross-origin) image or a context without readback: no curve.
        return null;
    }
}
