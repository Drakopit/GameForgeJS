/**
 * Draws resizable UI panels from a nine-slice source image (or an atlas region).
 *
 * `new NineSlice(screen, image, cornerSize)` draws exactly as before: the whole image, one
 * corner size for every side, edges and centre stretched. Options add per-side borders, atlas
 * regions, a corner scale, tiling, frame-only panels, device-pixel snapping and smoothing (see
 * `UIDraw.DrawNineSlice`). A destination smaller than its borders shrinks them in proportion
 * (it used to draw slices with negative sizes).
 *
 * @param {Screen} screen - Canvas screen.
 * @param {HTMLImageElement} image - Panel texture.
 * @param {number} [cornerSize=16] - Corner sample size in pixels.
 */
export class NineSlice {
    /**
     * @param {Object} screen - The screen object to get the Context
     * @param {HTMLImageElement} image - The source image (loaded via AssetManager), or an atlas image
     * @param {number} cornerSize - The size (in pixels) of the non-scalable corners
     * @param {{border?: number|number[]|{left: number, top: number, right: number, bottom: number}, region?: string|{x: number, y: number, width: number, height: number, border?: any}|null, atlas?: {Region: (name: string) => any, image: any}|null, scale?: number, fill?: "stretch"|"tile", edges?: "stretch"|"tile", center?: boolean, snap?: number|boolean, smoothing?: boolean}} [options]
     *   `region`: a source rect, or a region name of `atlas`; `border`: per-side insets
     *   (default: the region's border, else `cornerSize`); `scale`: corner scale factor.
     */
    constructor(screen: any, image: HTMLImageElement, cornerSize?: number, options?: {
        border?: number | number[] | {
            left: number;
            top: number;
            right: number;
            bottom: number;
        };
        region?: string | {
            x: number;
            y: number;
            width: number;
            height: number;
            border?: any;
        } | null;
        atlas?: {
            Region: (name: string) => any;
            image: any;
        } | null;
        scale?: number;
        fill?: "stretch" | "tile";
        edges?: "stretch" | "tile";
        center?: boolean;
        snap?: number | boolean;
        smoothing?: boolean;
    });
    screen: any;
    image: HTMLImageElement;
    corner: number;
    options: {
        border?: number | number[] | {
            left: number;
            top: number;
            right: number;
            bottom: number;
        };
        region?: string | {
            x: number;
            y: number;
            width: number;
            height: number;
            border?: any;
        } | null;
        atlas?: {
            Region: (name: string) => any;
            image: any;
        } | null;
        scale?: number;
        fill?: "stretch" | "tile";
        edges?: "stretch" | "tile";
        center?: boolean;
        snap?: number | boolean;
        smoothing?: boolean;
    };
    /**
     * Draws the scalable panel on the screen.
     * @param {number} x - Target X position
     * @param {number} y - Target Y position
     * @param {number} finalWidth - The total width you want the window to be
     * @param {number} finalHeight - The total height you want the window to be
     */
    DrawPanel(x: number, y: number, finalWidth: number, finalHeight: number): void;
}
