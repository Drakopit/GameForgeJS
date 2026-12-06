/**
 * A Screen may draw at a pixel ratio: its canvas then has `ratio` backing-store pixels per logical
 * unit (sharp text on high-density displays and in windows wider than the logical width), while
 * games, layouts and pointer input keep working in logical units. These helpers read that ratio
 * from the canvas itself, so input code that only holds the element converts correctly.
 */

/** Backing-store pixels per logical unit of `canvas` (1 for a canvas no Screen scaled). */
export function CanvasRatio(canvas) {
    const ratio = Number(canvas?.gameforgeRatio);
    return ratio > 0 ? ratio : 1;
}

/** The logical size of `canvas`: its backing store divided by its pixel ratio. */
export function LogicalSize(canvas) {
    const ratio = CanvasRatio(canvas);
    return { width: (canvas?.width ?? 0) / ratio, height: (canvas?.height ?? 0) / ratio };
}

/**
 * The pixel ratio for a canvas shown `cssWidth` CSS pixels wide with `logicalWidth` logical units:
 * enough backing-store pixels for every device pixel it covers, at most `max`.
 */
export function DisplayRatio(cssWidth, logicalWidth, devicePixelRatio = 1, max = 3) {
    if (!(cssWidth > 0) || !(logicalWidth > 0)) return 1;
    const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1;
    return Math.max(1, Math.min(max, Math.round(cssWidth * dpr / logicalWidth * 100) / 100));
}
