// @ts-check
import { SampleCoverage } from "./MeterCoverage.js";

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
export function ToCss(color, fallback = "rgba(0, 0, 0, 0)") {
    if (typeof color === "string") return color || fallback;
    if (Array.isArray(color) && color.length >= 3) {
        return `rgba(${Math.round(color[0] * 255)}, ${Math.round(color[1] * 255)}, ${Math.round(color[2] * 255)}, ${color[3] ?? 1})`;
    }
    if (color && typeof color === "object" && "r" in color) {
        return `rgba(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)}, ${color.a ?? 1})`;
    }
    return fallback;
}

/**
 * A 0..1 colour array brightened or darkened (`factor` > 1 brighter), channels capped at 1.
 * @param {number[]} color @param {number} factor
 */
export function Shade(color, factor) {
    return [color[0] * factor, color[1] * factor, color[2] * factor, color[3] ?? 1].map((value, index) => (index < 3 ? Math.min(1, value) : value));
}

/**
 * Fills a rounded rectangle (a plain one without `roundRect`); nothing for a transparent colour
 * or an empty size.
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} width
 * @param {number} height @param {number} radius @param {UIColor} color
 */
export function FillRound(ctx, x, y, width, height, radius, color) {
    if (Array.isArray(color) && (color[3] ?? 1) <= 0) return;
    if (!color || width <= 0 || height <= 0) return;
    ctx.fillStyle = ToCss(color);
    ctx.beginPath();
    if (radius > 0 && typeof ctx.roundRect === "function") ctx.roundRect(x, y, width, height, radius);
    else ctx.rect(x, y, width, height);
    ctx.fill();
}

/** Natural size of a drawable image (0 × 0 when missing or not loaded). @param {UIImage} image */
export function ImageSize(image) {
    if (!image) return { width: 0, height: 0 };
    return { width: image.naturalWidth || image.width || 0, height: image.naturalHeight || image.height || 0 };
}

/** True when `image` can be drawn now (loaded, not broken). @param {UIImage} image */
export function IsDrawable(image) {
    if (!image) return false;
    if (image.complete === false) return false;
    const { width, height } = ImageSize(image);
    return width > 0 && height > 0;
}

/**
 * Insets from a number (all sides), `[left, top, right, bottom]`, `[horizontal, vertical]`, or
 * `{left, top, right, bottom}`; missing or invalid values are 0 and never negative.
 * @param {number|number[]|Partial<UIInsets>|null|undefined} value @returns {UIInsets}
 */
export function Insets(value) {
    const n = (/** @type {any} */ v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
    if (typeof value === "number") return { left: n(value), top: n(value), right: n(value), bottom: n(value) };
    if (Array.isArray(value)) {
        if (value.length === 2) return { left: n(value[0]), top: n(value[1]), right: n(value[0]), bottom: n(value[1]) };
        return { left: n(value[0]), top: n(value[1]), right: n(value[2]), bottom: n(value[3]) };
    }
    if (value && typeof value === "object") return { left: n(value.left), top: n(value.top), right: n(value.right), bottom: n(value.bottom) };
    return { left: 0, top: 0, right: 0, bottom: 0 };
}

/**
 * The source rectangle of `region` inside `image` (the whole image without a region).
 * @param {UIImage} image @param {UIRegion|null} [region] @returns {UIRect}
 */
export function SourceRect(image, region) {
    if (region) return { x: region.x, y: region.y, width: region.width, height: region.height };
    const { width, height } = ImageSize(image);
    return { x: 0, y: 0, width, height };
}

/**
 * Rounds a coordinate to the device pixel grid of `ratio` backing-store pixels per unit.
 * @param {number} value @param {number} ratio
 */
export function Snap(value, ratio) {
    return ratio > 0 ? Math.round(value * ratio) / ratio : value;
}

/** @param {CanvasRenderingContext2D} ctx @param {number|boolean|undefined} snap */
function SnapRatio(ctx, snap) {
    if (snap === true) {
        const ratio = Number(/** @type {any} */ (ctx?.canvas)?.gameforgeRatio);
        return ratio > 0 ? ratio : 1;
    }
    return typeof snap === "number" && snap > 0 ? snap : 0;
}

/**
 * Runs `draw` with image smoothing set to `smoothing`, restoring the previous value after; with
 * `smoothing` unset the context is left as it is.
 * @template T
 * @param {CanvasRenderingContext2D} ctx @param {boolean|undefined|null} smoothing @param {() => T} draw
 * @returns {T}
 */
export function WithSmoothing(ctx, smoothing, draw) {
    if (typeof smoothing !== "boolean" || !ctx || ctx.imageSmoothingEnabled === smoothing) return draw();
    const previous = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = smoothing;
    try { return draw(); }
    finally { ctx.imageSmoothingEnabled = previous; }
}

/**
 * Draws a region of an image (the whole image without `region`) into `dest`. Nothing is drawn
 * for a missing or unloaded image, or an empty source or destination. Returns true when drawn.
 * @param {CanvasRenderingContext2D} ctx @param {UIImage} image @param {UIRegion|null|undefined} region
 * @param {UIRect} dest @param {{smoothing?: boolean, snap?: number|boolean}} [options]
 */
export function DrawRegion(ctx, image, region, dest, { smoothing, snap = false } = {}) {
    if (!IsDrawable(image)) return false;
    const source = SourceRect(image, region);
    let { x, y, width, height } = dest;
    const ratio = SnapRatio(ctx, snap);
    if (ratio) {
        const x1 = Snap(x + width, ratio), y1 = Snap(y + height, ratio);
        x = Snap(x, ratio); y = Snap(y, ratio); width = x1 - x; height = y1 - y;
    }
    if (!(source.width > 0 && source.height > 0 && width > 0 && height > 0)) return false;
    WithSmoothing(ctx, smoothing, () => ctx.drawImage(image, source.x, source.y, source.width, source.height, x, y, width, height));
    return true;
}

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
export function NineSliceRects(source, border, dest, { scale = 1, fill = "stretch", edges = "stretch", center = true, ratio = 0 } = {}) {
    const b = Insets(border);
    // Source borders never overlap (a border wider than the region is cut to fit).
    const sl = Math.min(b.left, source.width), sr = Math.min(b.right, Math.max(0, source.width - sl));
    const st = Math.min(b.top, source.height), sb = Math.min(b.bottom, Math.max(0, source.height - st));
    const smw = source.width - (sl + sr), smh = source.height - (st + sb);
    const k = scale > 0 ? scale : 1;
    const width = Math.max(0, dest.width), height = Math.max(0, dest.height);
    let dl = sl * k, dr = sr * k, dt = st * k, db = sb * k;
    // Proportional shrink when the destination is smaller than its borders.
    if (dl + dr > width) { const f = (dl + dr) > 0 ? width / (dl + dr) : 0; dl *= f; dr *= f; }
    if (dt + db > height) { const f = (dt + db) > 0 ? height / (dt + db) : 0; dt *= f; db *= f; }
    const mw = width - (dl + dr), mh = height - (dt + db);
    // Slice positions and sizes, computed like the original NineSlice (bit-identical output);
    // snapped, sizes are differences of snapped edges, so slices meet without seams.
    const axis = (/** @type {number} */ start, /** @type {number} */ a, /** @type {number} */ middle, /** @type {number} */ b) => {
        if (!(ratio > 0)) return { at: [start, start + a, start + a + middle], size: [a, middle, b] };
        const edges = [start, start + a, start + a + middle, start + a + middle + b].map(value => Snap(value, ratio));
        return { at: edges.slice(0, 3), size: [edges[1] - edges[0], edges[2] - edges[1], edges[3] - edges[2]] };
    };
    const ax = axis(dest.x, dl, mw, dr), ay = axis(dest.y, dt, mh, db);
    const sxs = [source.x, source.x + sl, source.x + source.width - sr], sws = [sl, smw, sr];
    const sys = [source.y, source.y + st, source.y + source.height - sb], shs = [st, smh, sb];
    const names = [["top-left", "top", "top-right"], ["left", "center", "right"], ["bottom-left", "bottom", "bottom-right"]];
    const result = [];
    for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 3; col++) {
            const part = names[row][col];
            if (part === "center" && !center) continue;
            const sx = sxs[col], sy = sys[row], sw = sws[col], sh = shs[row];
            const dx = ax.at[col], dy = ay.at[row], dw = ax.size[col], dh = ay.size[row];
            if (!(sw > 0 && sh > 0 && dw > 0 && dh > 0)) continue;
            const mode = part === "center" ? fill : (row === 1 || col === 1) ? edges : "stretch";
            if (mode !== "tile") { result.push({ part, sx, sy, sw, sh, dx, dy, dw, dh }); continue; }
            // Tiles keep the slice's scaled size along the tiled axes: the border's size across
            // an edge, and `scale` × source size along it; the last tile is cut, not squeezed.
            const tileW = col === 1 ? sw * k : dw, tileH = row === 1 ? sh * k : dh;
            for (let ty = 0; ty < dh - 1e-9; ty += tileH) {
                const th = Math.min(tileH, dh - ty), ush = sh * (th / tileH);
                for (let tx = 0; tx < dw - 1e-9; tx += tileW) {
                    const tw = Math.min(tileW, dw - tx), usw = sw * (tw / tileW);
                    result.push({ part, sx, sy, sw: usw, sh: ush, dx: dx + tx, dy: dy + ty, dw: tw, dh: th });
                }
            }
        }
    }
    return result;
}

/**
 * Draws a nine-slice panel from an image region. `border` defaults to the region's own
 * `border`; without any border the region is simply stretched. Returns true when drawn
 * (false: missing image — the caller draws its fallback).
 * @param {CanvasRenderingContext2D} ctx @param {UIImage} image @param {UIRegion|null|undefined} region
 * @param {number|number[]|Partial<UIInsets>|null|undefined} border @param {UIRect} dest
 * @param {NineSliceOptions} [options]
 */
export function DrawNineSlice(ctx, image, region, border, dest, options = {}) {
    if (!IsDrawable(image)) return false;
    const source = SourceRect(image, region);
    const rects = NineSliceRects(source, border ?? region?.border ?? 0, dest, { ...options, ratio: SnapRatio(ctx, options.snap) });
    WithSmoothing(ctx, options.smoothing, () => {
        for (const r of rects) ctx.drawImage(image, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);
    });
    return true;
}

/** Clamps a meter value to 0..1 (NaN → 0). @param {number} fraction */
export function ClampFraction(fraction) {
    const value = Number(fraction);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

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
export function MeterGeometry(dest, fraction, { direction = "right", inset = null, fillBounds = null, sourceRect = null, coverage = null } = {}) {
    const f = ClampFraction(fraction);
    const i = Insets(inset);
    // Where the fill image is drawn (the inset destination).
    const imageDest = { x: dest.x + i.left, y: dest.y + i.top, width: Math.max(0, dest.width - i.left - i.right), height: Math.max(0, dest.height - i.top - i.bottom) };
    let area = imageDest;
    let bounds = null;
    if (fillBounds && sourceRect && sourceRect.width > 0 && sourceRect.height > 0) {
        bounds = BoundsInsets(fillBounds, sourceRect);
        const kx = imageDest.width / sourceRect.width, ky = imageDest.height / sourceRect.height;
        area = {
            x: imageDest.x + bounds.left * kx, y: imageDest.y + bounds.top * ky,
            width: Math.max(0, imageDest.width - (bounds.left + bounds.right) * kx),
            height: Math.max(0, imageDest.height - (bounds.top + bounds.bottom) * ky),
        };
    }
    // The anchored side reaches the image edge (edge pixels of the art stay); the cut edge
    // moves linearly across the fill bounds: at 0 nothing shows, at 1 the whole fill does.
    const horizontal = direction !== "up" && direction !== "down";
    const d = imageDest;
    let shown;
    if (coverage && coverage.length >= 2) {
        // Area mode: the curve gives the edge across the whole image from the anchored side.
        const t = SampleCoverage(coverage, f);
        if (direction === "left") shown = { x: d.x + d.width * (1 - t), y: d.y, width: d.width * t, height: d.height };
        else if (direction === "up") shown = { x: d.x, y: d.y + d.height * (1 - t), width: d.width, height: d.height * t };
        else if (direction === "down") shown = { x: d.x, y: d.y, width: d.width, height: d.height * t };
        else shown = { x: d.x, y: d.y, width: d.width * t, height: d.height };
    } else if (f <= 0) shown = horizontal ? { x: direction === "left" ? d.x + d.width : d.x, y: d.y, width: 0, height: d.height } : { x: d.x, y: direction === "up" ? d.y + d.height : d.y, width: d.width, height: 0 };
    else if (direction === "left") { const start = area.x + area.width * (1 - f); shown = { x: start, y: d.y, width: d.x + d.width - start, height: d.height }; }
    else if (direction === "up") { const start = area.y + area.height * (1 - f); shown = { x: d.x, y: start, width: d.width, height: d.y + d.height - start }; }
    else if (direction === "down") shown = { x: d.x, y: d.y, width: d.width, height: area.y + area.height * f - d.y };
    else shown = { x: d.x, y: d.y, width: area.x + area.width * f - d.x, height: d.height };
    let source = null;
    if (sourceRect && imageDest.width > 0 && imageDest.height > 0) {
        const kx = sourceRect.width / imageDest.width, ky = sourceRect.height / imageDest.height;
        source = { x: sourceRect.x + (shown.x - imageDest.x) * kx, y: sourceRect.y + (shown.y - imageDest.y) * ky, width: shown.width * kx, height: shown.height * ky };
    }
    return { fraction: f, fillArea: area, fillRect: shown, source, imageDest };
}

/** fillBounds as insets of the source rect. @param {number[]|UIInsets|UIRect} bounds @param {UIRect} source */
function BoundsInsets(bounds, source) {
    if (bounds && !Array.isArray(bounds) && typeof bounds === "object" && "width" in bounds) {
        const b = /** @type {UIRect} */ (bounds);
        return Insets({ left: b.x, top: b.y, right: source.width - b.x - b.width, bottom: source.height - b.y - b.height });
    }
    return Insets(/** @type {any} */ (bounds));
}

/**
 * Draws one meter layer (image region, nine-sliced when it has a border, or a colour) over
 * `dest`. Returns true when something was drawn.
 * @param {CanvasRenderingContext2D} ctx @param {MeterLayer|undefined} layer @param {UIRect} dest @param {boolean} [smoothing]
 */
export function DrawLayer(ctx, layer, dest, smoothing) {
    if (!layer) return false;
    if (layer.image) {
        const border = layer.border ?? layer.region?.border;
        if (border) return DrawNineSlice(ctx, layer.image, layer.region, border, dest, { scale: layer.scale ?? 1, fill: layer.fill, edges: layer.fill, smoothing });
        return DrawRegion(ctx, layer.image, layer.region, dest, { smoothing });
    }
    if (layer.color) { FillRound(ctx, dest.x, dest.y, dest.width, dest.height, layer.radius ?? 0, layer.color); return true; }
    return false;
}

/**
 * Draws a layered meter (bar, gauge or orb): track → fill (cut to the fraction and the mask) →
 * frame → text → effects. The fill is an image region revealed in proportion to `fraction`
 * inside its `fillBounds`, or a colour. Returns the geometry used.
 * @param {CanvasRenderingContext2D} ctx @param {UIRect} dest @param {number} fraction @param {MeterStyle} [style]
 * @returns {MeterInfo}
 */
export function DrawMeter(ctx, dest, fraction, style = {}) {
    const { direction = "right", smoothing } = style;
    const fill = style.fill ?? null;
    const sourceRect = fill?.image && IsDrawable(fill.image) ? SourceRect(fill.image, fill.region) : null;
    const coverage = style.fillMode === "area" ? style.coverage ?? null : null;
    const geometry = MeterGeometry(dest, fraction, { direction, inset: style.inset, fillBounds: style.fillBounds, sourceRect, coverage });
    const info = { fraction: geometry.fraction, rect: dest, fillArea: geometry.fillArea, fillRect: geometry.fillRect };
    ctx.save();
    try {
        DrawLayer(ctx, style.track, dest, smoothing);
        const r = geometry.fillRect;
        if (fill && r.width > 0 && r.height > 0) {
            const imageMask = style.mask && typeof style.mask === "object" ? style.mask : null;
            if (!(imageMask && DrawMaskedFill(ctx, fill, geometry, imageMask, smoothing))) {
                ctx.save();
                const masked = ApplyMask(ctx, style.mask, geometry.imageDest, style.radius ?? 0);
                DrawFill(ctx, fill, geometry, 0, 0, smoothing, masked);
                ctx.restore();
            }
        }
        DrawLayer(ctx, style.frame, dest, smoothing);
        if (style.text) DrawText(ctx, style.text, dest, { align: "center", valign: "middle", ...(style.textStyle ?? {}) });
        for (const effect of style.effects ?? []) if (typeof effect === "function") effect(ctx, info);
    } finally {
        ctx.restore();
    }
    return info;
}

/** Clips to a rect / rounded / circle mask. Returns true when a clip path was set. */
/** @param {any} ctx @param {any} mask @param {any} area @param {any} radius */
function ApplyMask(ctx, mask, area, radius) {
    if (mask !== "rounded" && mask !== "circle") return false;
    ctx.beginPath();
    if (mask === "circle" && typeof ctx.ellipse === "function") {
        ctx.ellipse(area.x + area.width / 2, area.y + area.height / 2, area.width / 2, area.height / 2, 0, 0, Math.PI * 2);
    } else if (typeof ctx.roundRect === "function") {
        ctx.roundRect(area.x, area.y, area.width, area.height, mask === "circle" ? Math.min(area.width, area.height) / 2 : radius);
    } else {
        ctx.rect(area.x, area.y, area.width, area.height);
    }
    ctx.clip();
    return true;
}

/** Draws the shown part of the fill (image or colour), offset by `-ox, -oy`. */
/**
 * @param {any} ctx @param {any} fill @param {any} geometry @param {number} ox @param {number} oy
 * @param {boolean|undefined} smoothing @param {any} masked
 */
function DrawFill(ctx, fill, geometry, ox, oy, smoothing, masked) {
    const r = geometry.fillRect, s = geometry.source;
    if (fill.image && IsDrawable(fill.image)) {
        if (s && s.width > 0 && s.height > 0) WithSmoothing(ctx, smoothing, () => ctx.drawImage(fill.image, s.x, s.y, s.width, s.height, r.x - ox, r.y - oy, r.width, r.height));
    } else if (fill.color) {
        FillRound(ctx, r.x - ox, r.y - oy, r.width, r.height, masked ? 0 : Math.min(fill.radius ?? 0, r.width / 2, r.height / 2), fill.color);
    }
}

/**
 * Image mask: the fill is drawn on a scratch canvas, cut by the mask image's alpha
 * (`destination-in`) and copied over the track. Returns false without a scratch canvas
 * (no `OffscreenCanvas`: the caller then draws the fill unmasked).
 */
/** @param {any} ctx @param {any} fill @param {any} geometry @param {any} mask @param {boolean|undefined} smoothing */
function DrawMaskedFill(ctx, fill, geometry, mask, smoothing) {
    if (!mask?.image || !IsDrawable(mask.image)) return false;
    const area = geometry.imageDest;
    // At the canvas's pixel ratio, so a masked orb is as sharp as the rest of the HUD.
    const k = SnapRatio(ctx, true);
    const width = Math.ceil(area.width * k), height = Math.ceil(area.height * k);
    const scratch = ScratchCanvas(ctx, width, height);
    const sctx = scratch?.getContext("2d");
    if (!sctx) return false;
    sctx.save();
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalCompositeOperation = "source-over";
    sctx.clearRect(0, 0, scratch.width, scratch.height);
    sctx.setTransform(k, 0, 0, k, 0, 0);
    DrawFill(sctx, fill, geometry, area.x, area.y, smoothing, true);
    sctx.globalCompositeOperation = "destination-in";
    DrawLayer(sctx, { ...mask, color: undefined }, { x: 0, y: 0, width: area.width, height: area.height }, smoothing);
    sctx.restore();
    ctx.drawImage(scratch, 0, 0, width, height, area.x, area.y, width / k, height / k);
    return true;
}

/** @type {WeakMap<object, any>} */
const scratchCanvases = new WeakMap();
/** @param {any} ctx @param {number} width @param {number} height */
function ScratchCanvas(ctx, width, height) {
    if (!(width > 0 && height > 0)) return null;
    const key = /** @type {any} */ (ctx?.canvas) ?? ctx;
    let canvas = scratchCanvases.get(key);
    if (!canvas) {
        // OffscreenCanvas keeps this DOM-free; without it image masks draw the fill unmasked.
        if (typeof OffscreenCanvas !== "function") return null;
        canvas = new OffscreenCanvas(width, height);
        scratchCanvases.set(key, canvas);
    }
    if (canvas.width < width) canvas.width = width;
    if (canvas.height < height) canvas.height = height;
    return canvas;
}

/** CSS font of a text style. @param {TextStyle} style */
export function FontOf(style = {}) {
    if (style.font) return style.font;
    return `${style.fontStyle ? `${style.fontStyle} ` : ""}${style.weight ?? 400} ${style.size ?? 12}px ${style.family ?? "Arial"}`;
}

/**
 * Splits `text` into lines no wider than `maxWidth` (measured with the context's current font):
 * explicit line breaks are kept, words wrap, and a word longer than a line is broken.
 * @param {{measureText: (text: string) => {width: number}}} ctx @param {string} text @param {number} maxWidth
 * @returns {string[]}
 */
export function WrapText(ctx, text, maxWidth) {
    const lines = [];
    const width = (/** @type {string} */ value) => ctx.measureText(value).width;
    for (const paragraph of String(text ?? "").split("\n")) {
        if (!(maxWidth > 0)) { lines.push(paragraph); continue; }
        let line = "";
        for (const word of paragraph.split(/ +/)) {
            const candidate = line ? `${line} ${word}` : word;
            if (width(candidate) <= maxWidth) { line = candidate; continue; }
            if (line) lines.push(line);
            // A word wider than the line: break it by characters.
            let rest = word;
            while (rest && width(rest) > maxWidth) {
                let cut = rest.length - 1;
                while (cut > 1 && width(rest.slice(0, cut)) > maxWidth) cut--;
                lines.push(rest.slice(0, cut));
                rest = rest.slice(cut);
            }
            line = rest;
        }
        lines.push(line);
    }
    return lines;
}

/**
 * `text` cut to `maxWidth` with an ellipsis (measured with the context's current font).
 * @param {{measureText: (text: string) => {width: number}}} ctx @param {string} text @param {number} maxWidth @param {string} [ellipsis="…"]
 */
export function FitText(ctx, text, maxWidth, ellipsis = "…") {
    const value = String(text ?? "");
    if (!(maxWidth > 0) || ctx.measureText(value).width <= maxWidth) return value;
    let end = value.length;
    while (end > 0 && ctx.measureText(value.slice(0, end) + ellipsis).width > maxWidth) end--;
    return end > 0 ? value.slice(0, end) + ellipsis : "";
}

/** @param {TextStyle["shadow"]} shadow */
function ShadowOf(shadow) {
    if (!shadow) return null;
    if (Array.isArray(shadow)) return { x: shadow[0] ?? 0, y: shadow[1] ?? 0, blur: shadow[2] ?? 0, color: shadow[3] ?? "rgba(0,0,0,0.6)" };
    return { x: shadow.x ?? 0, y: shadow.y ?? 0, blur: shadow.blur ?? 0, color: shadow.color ?? "rgba(0,0,0,0.6)" };
}

/**
 * Draws text at a point (`{x, y}`, like `fillText`) or inside a box (`{x, y, width, height}`:
 * aligned, optionally wrapped, clipped and ellipsised), with optional outline and shadow. The
 * context state is restored. Returns the lines drawn.
 * @param {CanvasRenderingContext2D} ctx @param {string} text
 * @param {{x: number, y: number, width?: number, height?: number}} target @param {TextStyle} [style]
 * @returns {string[]}
 */
export function DrawText(ctx, text, target, style = {}) {
    const value = String(text ?? "");
    if (!value) return [];
    ctx.save();
    try {
        ctx.font = FontOf(style);
        const align = style.align ?? "left";
        ctx.textAlign = align;
        ctx.fillStyle = ToCss(style.color ?? "#fff");
        const box = typeof target.width === "number";
        const size = style.size ?? 12;
        const lineHeight = (style.lineHeight ?? 1.2) * size;
        let lines, x = target.x, y = target.y, maxWidth = style.maxWidth;
        if (box) {
            const width = /** @type {number} */ (target.width), height = target.height ?? 0;
            maxWidth ??= width;
            ctx.textBaseline = "middle";
            x = align === "center" ? target.x + width / 2 : align === "right" ? target.x + width : target.x;
            lines = style.wrap ? WrapText(ctx, value, maxWidth) : [style.ellipsis ? FitText(ctx, value, maxWidth, typeof style.ellipsis === "string" ? style.ellipsis : "…") : value];
            const block = lines.length * lineHeight;
            const valign = style.valign ?? "middle";
            y = valign === "top" ? target.y + lineHeight / 2 : valign === "bottom" ? target.y + height - block + lineHeight / 2 : target.y + height / 2 - block / 2 + lineHeight / 2;
            if (style.clip) { ctx.beginPath(); ctx.rect(target.x, target.y, width, height); ctx.clip(); }
        } else {
            if (style.baseline) ctx.textBaseline = style.baseline;
            lines = style.wrap && maxWidth ? WrapText(ctx, value, maxWidth) : [style.ellipsis && maxWidth ? FitText(ctx, value, maxWidth, typeof style.ellipsis === "string" ? style.ellipsis : "…") : value];
        }
        // Single lines squeeze like fillText's maxWidth (wrapped lines already fit).
        const squeeze = !style.wrap && !style.ellipsis ? maxWidth : undefined;
        const shadow = ShadowOf(style.shadow);
        const outline = style.outline && (style.outline.width ?? 0) > 0 ? style.outline : null;
        lines.forEach((line, index) => {
            const ly = y + index * lineHeight;
            if (shadow) {
                ctx.shadowColor = ToCss(shadow.color); ctx.shadowBlur = shadow.blur; ctx.shadowOffsetX = shadow.x; ctx.shadowOffsetY = shadow.y;
            }
            if (outline) {
                ctx.lineJoin = "round";
                ctx.lineWidth = /** @type {number} */ (outline.width) * 2;
                ctx.strokeStyle = ToCss(outline.color ?? "#000");
                ctx.strokeText(line, x, ly, squeeze);
                // The shadow belongs under the outline only.
                if (shadow) { ctx.shadowColor = "rgba(0, 0, 0, 0)"; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; }
            }
            ctx.fillText(line, x, ly, squeeze);
        });
        return lines;
    } finally {
        ctx.restore();
    }
}
