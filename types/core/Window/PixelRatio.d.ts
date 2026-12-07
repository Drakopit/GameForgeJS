/**
 * A Screen may draw at a pixel ratio: its canvas then has `ratio` backing-store pixels per logical
 * unit (sharp text on high-density displays and in windows wider than the logical width), while
 * games, layouts and pointer input keep working in logical units. These helpers read that ratio
 * from the canvas itself, so input code that only holds the element converts correctly.
 */
/** Backing-store pixels per logical unit of `canvas` (1 for a canvas no Screen scaled). */
export function CanvasRatio(canvas: any): number;
/** The logical size of `canvas`: its backing store divided by its pixel ratio. */
export function LogicalSize(canvas: any): {
    width: number;
    height: number;
};
/**
 * The pixel ratio for a canvas shown `cssWidth` CSS pixels wide with `logicalWidth` logical units:
 * enough backing-store pixels for every device pixel it covers, at most `max`.
 */
export function DisplayRatio(cssWidth: any, logicalWidth: any, devicePixelRatio?: number, max?: number): number;
