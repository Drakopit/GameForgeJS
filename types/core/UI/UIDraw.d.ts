/**
 * Pure Canvas2D drawing primitives of the in-game UI, shared by the declarative renderer
 * (`UIRenderer2D`), the immediate-mode widgets (`HUDFrame`, `NineSlice`) and skins (`UISkin`).
 * They only need a `CanvasRenderingContext2D` (or anything with the same methods): no DOM, no
 * engine state. Geometry is computed by separate pure functions (`NineSliceRects`,
 * `MeterGeometry`, `WrapText`) so it can be tested without a canvas.
 *
 * Image smoothing is never changed unless asked (`smoothing: true|false`), so pixel-art games
 * keep the context's setting (off on GameForgeJS screens).
 */
/** @typedef {{x: number, y: number, width: number, height: number}} UIRect */
/** @typedef {{left: number, top: number, right: number, bottom: number}} UIInsets */
/** @typedef {string|number[]|{r: number, g: number, b: number, a?: number}|null|undefined} UIColor */
/**
 * A drawable image: an HTMLImageElement, canvas, ImageBitmap… (anything `drawImage` takes).
 * @typedef {any} UIImage
 */
/**
 * A source region of an image (the `{x, y, width, height}` convention of `InputPromptAtlas`),
 * optionally with nine-slice `border` insets.
 * @typedef {{x: number, y: number, width: number, height: number, border?: UIInsets|null}} UIRegion
 */
/**
 * @typedef {object} NineSliceOptions
 * @property {number} [scale=1] - Scale of the border slices in the destination (corner scale factor).
 * @property {"stretch"|"tile"} [fill="stretch"] - How the centre is filled.
 * @property {"stretch"|"tile"} [edges="stretch"] - How the four edges are filled.
 * @property {boolean} [center=true] - Draw the centre (false: frame only).
 * @property {number|boolean} [snap=false] - Round slice edges to device pixels: a pixel ratio,
 *   or `true` for the context canvas's ratio (`gameforgeRatio`, 1 by default).
 * @property {boolean} [smoothing] - Image smoothing for this draw (unset: leave the context's).
 */
/**
 * One meter layer: an image region (`image` + optional `region`, nine-sliced when the region
 * has a `border` or `border` is given) or a plain `color`.
 * @typedef {{image?: UIImage, region?: UIRegion|null, border?: number|number[]|UIInsets|null, color?: UIColor, radius?: number, scale?: number, fill?: "stretch"|"tile"}|null} MeterLayer
 */
/**
 * @typedef {object} MeterStyle
 * @property {"right"|"left"|"up"|"down"} [direction="right"] - Where the fill grows towards
 *   (`right`: anchored left, grows right; `up`: anchored at the bottom, grows up).
 * @property {MeterLayer} [track] - Drawn first, full size.
 * @property {MeterLayer} [fill] - Revealed in proportion to the fraction.
 * @property {"rect"|"rounded"|"circle"|MeterLayer} [mask="rect"] - Shape the fill is cut to:
 *   a rectangle, a rounded rectangle (`radius`), an ellipse, or an image's alpha.
 * @property {number} [radius] - Corner radius of the `rounded` mask.
 * @property {MeterLayer} [frame] - Drawn over the fill, full size.
 * @property {number[]|UIInsets|UIRect|null} [fillBounds] - Where the fill image actually holds
 *   fill, in its source pixels (insets `[left, top, right, bottom]`, or a rect): 0..1 maps onto
 *   that region, so a fill painted on rows 9–114 of 128 is empty at 0 and full at 1.
 * @property {"linear"|"area"} [fillMode="linear"] - `area`: the shown fraction is the fraction of
 *   the fill's visible area (see `MeterCoverage`), using `coverage`; `linear` (or no curve): the
 *   edge moves linearly across `fillBounds`.
 * @property {ArrayLike<number>|null} [coverage] - The precomputed coverage curve of an `area`
 *   meter (displayed fraction → edge position from the anchored side, 0..1 of the fill image).
 * @property {number[]|UIInsets|null} [inset] - Destination insets of the fill area (meters
 *   whose fill sits inside a frame), in destination units.
 * @property {string} [text] - Drawn centred over the meter.
 * @property {TextStyle} [textStyle]
 * @property {((ctx: CanvasRenderingContext2D, info: MeterInfo) => void)[]} [effects] - Drawn last.
 * @property {boolean} [smoothing] - Image smoothing for the meter's images.
 */
/** @typedef {{fraction: number, rect: UIRect, fillArea: UIRect, fillRect: UIRect}} MeterInfo */
/**
 * @typedef {object} TextStyle
 * @property {string} [font] - A full CSS font (wins over family/size/weight).
 * @property {string} [family="Arial"] @property {number} [size=12] @property {number|string} [weight=400]
 * @property {string} [fontStyle] - "italic"…
 * @property {UIColor} [color="#fff"]
 * @property {CanvasTextAlign} [align] - Default "left"; in a box, aligns inside it.
 * @property {"top"|"middle"|"bottom"} [valign="middle"] - Vertical alignment in a box.
 * @property {CanvasTextBaseline} [baseline] - Point text: unset keeps the context's baseline.
 * @property {boolean} [wrap=false] - Wrap to the box width (or `maxWidth`).
 * @property {number} [maxWidth] - Point text: squeezes like fillText's maxWidth (or wraps).
 * @property {number} [lineHeight] - In multiples of the size (default 1.2).
 * @property {boolean|string} [ellipsis] - Cut a too-long single line with "…" (or this string).
 * @property {{color?: UIColor, width?: number}|null} [outline]
 * @property {{color?: UIColor, blur?: number, x?: number, y?: number}|any[]|null} [shadow] - Or `[x, y, blur, color]`.
 * @property {boolean} [clip] - Box text: clip to the box.
 */
/**
 * One colour format for the whole UI: a CSS string is used as written; an `[r, g, b, a]` array
 * of 0..1 values (scene `UIElement` colours) or an `{r, g, b, a}` object becomes `rgba(…)`.
 * @param {UIColor} color @param {string} [fallback="rgba(0, 0, 0, 0)"]
 * @returns {string}
 */
export function ToCss(color: UIColor, fallback?: string): string;
/**
 * A 0..1 colour array brightened or darkened (`factor` > 1 brighter), channels capped at 1.
 * @param {number[]} color @param {number} factor
 */
export function Shade(color: number[], factor: number): number[];
/**
 * Fills a rounded rectangle (a plain one without `roundRect`); nothing for a transparent colour
 * or an empty size.
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} width
 * @param {number} height @param {number} radius @param {UIColor} color
 */
export function FillRound(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number, color: UIColor): void;
/** Natural size of a drawable image (0 × 0 when missing or not loaded). @param {UIImage} image */
export function ImageSize(image: UIImage): {
    width: any;
    height: any;
};
/** True when `image` can be drawn now (loaded, not broken). @param {UIImage} image */
export function IsDrawable(image: UIImage): boolean;
/**
 * Insets from a number (all sides), `[left, top, right, bottom]`, `[horizontal, vertical]`, or
 * `{left, top, right, bottom}`; missing or invalid values are 0 and never negative.
 * @param {number|number[]|Partial<UIInsets>|null|undefined} value @returns {UIInsets}
 */
export function Insets(value: number | number[] | Partial<UIInsets> | null | undefined): UIInsets;
/**
 * The source rectangle of `region` inside `image` (the whole image without a region).
 * @param {UIImage} image @param {UIRegion|null} [region] @returns {UIRect}
 */
export function SourceRect(image: UIImage, region?: UIRegion | null): UIRect;
/**
 * Rounds a coordinate to the device pixel grid of `ratio` backing-store pixels per unit.
 * @param {number} value @param {number} ratio
 */
export function Snap(value: number, ratio: number): number;
/**
 * Runs `draw` with image smoothing set to `smoothing`, restoring the previous value after; with
 * `smoothing` unset the context is left as it is.
 * @template T
 * @param {CanvasRenderingContext2D} ctx @param {boolean|undefined|null} smoothing @param {() => T} draw
 * @returns {T}
 */
export function WithSmoothing<T>(ctx: CanvasRenderingContext2D, smoothing: boolean | undefined | null, draw: () => T): T;
/**
 * Draws a region of an image (the whole image without `region`) into `dest`. Nothing is drawn
 * for a missing or unloaded image, or an empty source or destination. Returns true when drawn.
 * @param {CanvasRenderingContext2D} ctx @param {UIImage} image @param {UIRegion|null|undefined} region
 * @param {UIRect} dest @param {{smoothing?: boolean, snap?: number|boolean}} [options]
 */
export function DrawRegion(ctx: CanvasRenderingContext2D, image: UIImage, region: UIRegion | null | undefined, dest: UIRect, { smoothing, snap }?: {
    smoothing?: boolean;
    snap?: number | boolean;
}): boolean;
/**
 * Geometry of a nine-slice: the `drawImage` source and destination rectangles of every slice.
 * Borders are per side (`border`), scaled by `scale` in the destination, and shrunk in
 * proportion when the destination is smaller than two borders (never negative). Edges and
 * centre stretch or tile. Empty slices are left out.
 * @param {UIRect} source - The image region (source pixels).
 * @param {number|number[]|Partial<UIInsets>} border - Source border insets.
 * @param {UIRect} dest @param {NineSliceOptions & {ratio?: number}} [options] - `ratio`: snap to this pixel ratio.
 * @returns {{part: string, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number}[]}
 */
export function NineSliceRects(source: UIRect, border: number | number[] | Partial<UIInsets>, dest: UIRect, { scale, fill, edges, center, ratio }?: NineSliceOptions & {
    ratio?: number;
}): {
    part: string;
    sx: number;
    sy: number;
    sw: number;
    sh: number;
    dx: number;
    dy: number;
    dw: number;
    dh: number;
}[];
/**
 * Draws a nine-slice panel from an image region. `border` defaults to the region's own
 * `border`; without any border the region is simply stretched. Returns true when drawn
 * (false: missing image — the caller draws its fallback).
 * @param {CanvasRenderingContext2D} ctx @param {UIImage} image @param {UIRegion|null|undefined} region
 * @param {number|number[]|Partial<UIInsets>|null|undefined} border @param {UIRect} dest
 * @param {NineSliceOptions} [options]
 */
export function DrawNineSlice(ctx: CanvasRenderingContext2D, image: UIImage, region: UIRegion | null | undefined, border: number | number[] | Partial<UIInsets> | null | undefined, dest: UIRect, options?: NineSliceOptions): boolean;
/** Clamps a meter value to 0..1 (NaN → 0). @param {number} fraction */
export function ClampFraction(fraction: number): number;
/**
 * Pure meter geometry: the destination area the fill occupies (`fillArea`: `dest` minus
 * `inset`, narrowed to `fillBounds` of the fill image) and the part of it shown at `fraction`
 * (`fillRect`), growing in `direction`. With a fill image, `source` is the matching part of
 * the image (so the fill is revealed, never squeezed). With a `coverage` curve (area fill mode)
 * the edge position comes from the curve, measured across the whole fill image from its
 * anchored side, instead of moving linearly across `fillBounds`.
 * @param {UIRect} dest @param {number} fraction
 * @param {{direction?: string, inset?: number[]|UIInsets|null, fillBounds?: number[]|UIInsets|UIRect|null, sourceRect?: UIRect|null, coverage?: ArrayLike<number>|null}} [options]
 * @returns {{fraction: number, fillArea: UIRect, fillRect: UIRect, source: UIRect|null, imageDest: UIRect}}
 */
export function MeterGeometry(dest: UIRect, fraction: number, { direction, inset, fillBounds, sourceRect, coverage }?: {
    direction?: string;
    inset?: number[] | UIInsets | null;
    fillBounds?: number[] | UIInsets | UIRect | null;
    sourceRect?: UIRect | null;
    coverage?: ArrayLike<number> | null;
}): {
    fraction: number;
    fillArea: UIRect;
    fillRect: UIRect;
    source: UIRect | null;
    imageDest: UIRect;
};
/**
 * Draws one meter layer (image region, nine-sliced when it has a border, or a colour) over
 * `dest`. Returns true when something was drawn.
 * @param {CanvasRenderingContext2D} ctx @param {MeterLayer|undefined} layer @param {UIRect} dest @param {boolean} [smoothing]
 */
export function DrawLayer(ctx: CanvasRenderingContext2D, layer: MeterLayer | undefined, dest: UIRect, smoothing?: boolean): boolean;
/**
 * Draws a layered meter (bar, gauge or orb): track → fill (cut to the fraction and the mask) →
 * frame → text → effects. The fill is an image region revealed in proportion to `fraction`
 * inside its `fillBounds`, or a colour. Returns the geometry used.
 * @param {CanvasRenderingContext2D} ctx @param {UIRect} dest @param {number} fraction @param {MeterStyle} [style]
 * @returns {MeterInfo}
 */
export function DrawMeter(ctx: CanvasRenderingContext2D, dest: UIRect, fraction: number, style?: MeterStyle): MeterInfo;
/** CSS font of a text style. @param {TextStyle} style */
export function FontOf(style?: TextStyle): string;
/**
 * Splits `text` into lines no wider than `maxWidth` (measured with the context's current font):
 * explicit line breaks are kept, words wrap, and a word longer than a line is broken.
 * @param {{measureText: (text: string) => {width: number}}} ctx @param {string} text @param {number} maxWidth
 * @returns {string[]}
 */
export function WrapText(ctx: {
    measureText: (text: string) => {
        width: number;
    };
}, text: string, maxWidth: number): string[];
/**
 * `text` cut to `maxWidth` with an ellipsis (measured with the context's current font).
 * @param {{measureText: (text: string) => {width: number}}} ctx @param {string} text @param {number} maxWidth @param {string} [ellipsis="…"]
 */
export function FitText(ctx: {
    measureText: (text: string) => {
        width: number;
    };
}, text: string, maxWidth: number, ellipsis?: string): string;
/**
 * Draws text at a point (`{x, y}`, like `fillText`) or inside a box (`{x, y, width, height}`:
 * aligned, optionally wrapped, clipped and ellipsised), with optional outline and shadow. The
 * context state is restored. Returns the lines drawn.
 * @param {CanvasRenderingContext2D} ctx @param {string} text
 * @param {{x: number, y: number, width?: number, height?: number}} target @param {TextStyle} [style]
 * @returns {string[]}
 */
export function DrawText(ctx: CanvasRenderingContext2D, text: string, target: {
    x: number;
    y: number;
    width?: number;
    height?: number;
}, style?: TextStyle): string[];
export type UIRect = {
    x: number;
    y: number;
    width: number;
    height: number;
};
export type UIInsets = {
    left: number;
    top: number;
    right: number;
    bottom: number;
};
export type UIColor = string | number[] | {
    r: number;
    g: number;
    b: number;
    a?: number;
} | null | undefined;
/**
 * A drawable image: an HTMLImageElement, canvas, ImageBitmap… (anything `drawImage` takes).
 */
export type UIImage = any;
/**
 * A source region of an image (the `{x, y, width, height}` convention of `InputPromptAtlas`),
 * optionally with nine-slice `border` insets.
 */
export type UIRegion = {
    x: number;
    y: number;
    width: number;
    height: number;
    border?: UIInsets | null;
};
export type NineSliceOptions = {
    /**
     * - Scale of the border slices in the destination (corner scale factor).
     */
    scale?: number;
    /**
     * - How the centre is filled.
     */
    fill?: "stretch" | "tile";
    /**
     * - How the four edges are filled.
     */
    edges?: "stretch" | "tile";
    /**
     * - Draw the centre (false: frame only).
     */
    center?: boolean;
    /**
     * - Round slice edges to device pixels: a pixel ratio,
     * or `true` for the context canvas's ratio (`gameforgeRatio`, 1 by default).
     */
    snap?: number | boolean;
    /**
     * - Image smoothing for this draw (unset: leave the context's).
     */
    smoothing?: boolean;
};
/**
 * One meter layer: an image region (`image` + optional `region`, nine-sliced when the region
 * has a `border` or `border` is given) or a plain `color`.
 */
export type MeterLayer = {
    image?: UIImage;
    region?: UIRegion | null;
    border?: number | number[] | UIInsets | null;
    color?: UIColor;
    radius?: number;
    scale?: number;
    fill?: "stretch" | "tile";
} | null;
export type MeterStyle = {
    /**
     * - Where the fill grows towards
     * (`right`: anchored left, grows right; `up`: anchored at the bottom, grows up).
     */
    direction?: "right" | "left" | "up" | "down";
    /**
     * - Drawn first, full size.
     */
    track?: MeterLayer;
    /**
     * - Revealed in proportion to the fraction.
     */
    fill?: MeterLayer;
    /**
     * - Shape the fill is cut to:
     * a rectangle, a rounded rectangle (`radius`), an ellipse, or an image's alpha.
     */
    mask?: "rect" | "rounded" | "circle" | MeterLayer;
    /**
     * - Corner radius of the `rounded` mask.
     */
    radius?: number;
    /**
     * - Drawn over the fill, full size.
     */
    frame?: MeterLayer;
    /**
     * - Where the fill image actually holds
     * fill, in its source pixels (insets `[left, top, right, bottom]`, or a rect): 0..1 maps onto
     * that region, so a fill painted on rows 9–114 of 128 is empty at 0 and full at 1.
     */
    fillBounds?: number[] | UIInsets | UIRect | null;
    /**
     * - `area`: the shown fraction is the fraction of
     * the fill's visible area (see `MeterCoverage`), using `coverage`; `linear` (or no curve): the
     * edge moves linearly across `fillBounds`.
     */
    fillMode?: "linear" | "area";
    /**
     * - The precomputed coverage curve of an `area`
     * meter (displayed fraction → edge position from the anchored side, 0..1 of the fill image).
     */
    coverage?: ArrayLike<number> | null;
    /**
     * - Destination insets of the fill area (meters
     * whose fill sits inside a frame), in destination units.
     */
    inset?: number[] | UIInsets | null;
    /**
     * - Drawn centred over the meter.
     */
    text?: string;
    textStyle?: TextStyle;
    /**
     * - Drawn last.
     */
    effects?: ((ctx: CanvasRenderingContext2D, info: MeterInfo) => void)[];
    /**
     * - Image smoothing for the meter's images.
     */
    smoothing?: boolean;
};
export type MeterInfo = {
    fraction: number;
    rect: UIRect;
    fillArea: UIRect;
    fillRect: UIRect;
};
export type TextStyle = {
    /**
     * - A full CSS font (wins over family/size/weight).
     */
    font?: string;
    family?: string;
    size?: number;
    weight?: number | string;
    /**
     * - "italic"…
     */
    fontStyle?: string;
    color?: UIColor;
    /**
     * - Default "left"; in a box, aligns inside it.
     */
    align?: CanvasTextAlign;
    /**
     * - Vertical alignment in a box.
     */
    valign?: "top" | "middle" | "bottom";
    /**
     * - Point text: unset keeps the context's baseline.
     */
    baseline?: CanvasTextBaseline;
    /**
     * - Wrap to the box width (or `maxWidth`).
     */
    wrap?: boolean;
    /**
     * - Point text: squeezes like fillText's maxWidth (or wraps).
     */
    maxWidth?: number;
    /**
     * - In multiples of the size (default 1.2).
     */
    lineHeight?: number;
    /**
     * - Cut a too-long single line with "…" (or this string).
     */
    ellipsis?: boolean | string;
    outline?: {
        color?: UIColor;
        width?: number;
    } | null;
    /**
     * - Or `[x, y, blur, color]`.
     */
    shadow?: {
        color?: UIColor;
        blur?: number;
        x?: number;
        y?: number;
    } | any[] | null;
    /**
     * - Box text: clip to the box.
     */
    clip?: boolean;
};
