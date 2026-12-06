/** Backing-store pixels per logical unit of `canvas` (1 for a canvas no Screen scaled). */
export function CanvasRatio(canvas: HTMLCanvasElement | { gameforgeRatio?: number } | null | undefined): number;
/** The logical size of `canvas`: its backing store divided by its pixel ratio. */
export function LogicalSize(canvas: HTMLCanvasElement | { width?: number; height?: number; gameforgeRatio?: number } | null | undefined): { width: number; height: number };
/** The pixel ratio for a canvas shown `cssWidth` CSS pixels wide with `logicalWidth` logical units, at most `max`. */
export function DisplayRatio(cssWidth: number, logicalWidth: number, devicePixelRatio?: number, max?: number): number;
