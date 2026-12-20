// @ts-check
/**
 * Draws a UICanvas with a CanvasRenderingContext2D — the game's UI screen (ScreenUI in 3D
 * levels, the 2D screen in 2D levels) or any 2D context (the editor's viewport overlay). It only
 * needs a context: no DOM elements are created, so the HUD is part of the game's frame and
 * pixel-identical everywhere.
 *
 * With `pointer`, it listens to pointer events on the context's canvas and feeds the canvas's
 * `Pointer` (hover, press, button actions).
 *
 * @example
 * const renderer = new UIRenderer2D(hud, { context: overlay.getContext("2d"), pointer: false });
 * renderer.Draw(); // every frame (UICanvas.OnGUI does it when the canvas is a level entity)
 */
import { CanvasRatio, LogicalSize } from "../Window/PixelRatio.js";
import { DrawRegion, DrawText, FillRound, MeterGeometry, Shade, ToCss } from "./UIDraw.js";
import { UISkins } from "./UISkin.js";

/** @typedef {import("./UICanvas.js").UIElement} UIElement */
/**
 * Draws one element kind. Painters call the renderer's steps, so a skin, a subclass or a custom
 * painter changes one kind without copying the others.
 * @typedef {(renderer: UIRenderer2D, ctx: CanvasRenderingContext2D, element: UIElement, scale: number) => void} Painter
 */

/** @type {Readonly<Record<string, Painter>>} */
const BUILT_IN_PAINTERS = Object.freeze({
    panel: (renderer, ctx, element, scale) => renderer.DrawBackground(ctx, element, scale),
    button: (renderer, ctx, element, scale) => { renderer.DrawBackground(ctx, element, scale); renderer.DrawLabel(ctx, element, scale); },
    progress: (renderer, ctx, element, scale) => renderer.DrawProgress(ctx, element, scale),
    image: (renderer, ctx, element, scale) => renderer.DrawImage(ctx, element, scale),
    text: (renderer, ctx, element, scale) => renderer.DrawLabel(ctx, element, scale),
    meter: (renderer, ctx, element, scale) => renderer.DrawMeter(ctx, element, scale),
});

export class UIRenderer2D {
    /** Painters by element kind, shared by every renderer (see `RegisterPainter`). @type {Record<string, Painter>} */
    static Painters = { ...BUILT_IN_PAINTERS };

    /**
     * @param {import("./UICanvas.js").UICanvas} canvas
     * @param {{screen?: {Context: CanvasRenderingContext2D, Canvas?: HTMLCanvasElement}|null, context?: CanvasRenderingContext2D|null, assets?: any, pointer?: boolean, placeholders?: boolean, clear?: boolean, skin?: import("./UISkin.js").UISkin|string|null, painters?: Record<string, Painter>|null}} [options]
     *   `placeholders`: unset `{key}` bindings drawn as written (editor); `clear`: clear the
     *   context before drawing (only for a canvas the UI owns); `skin`: a UISkin or the name of
     *   one in the game's `UISkins` (default: the canvas's `skin` setting; none: built-in look);
     *   `painters`: per-kind painters for this renderer only.
     */
    constructor(canvas, { screen = null, context = null, assets = null, pointer = true, placeholders = false, clear = false, skin = null, painters = null } = {}) {
        this.canvas = canvas;
        this.skinOption = skin;
        this.painters = painters;
        /** The game context (`OnStart`), whose services hold the `UISkins` registry. @type {any} */
        this.gameContext = null;
        this.screen = screen;
        this.contextOption = context;
        this.assets = assets;
        this.pointer = pointer;
        this.placeholders = placeholders;
        this.clear = clear;
        /** @type {((event: any) => void)|null} */ this.handler = null;
    }

    /** @returns {CanvasRenderingContext2D|null} */
    get context() {
        return this.contextOption ?? this.screen?.Context ?? null;
    }

    /** @param {any} [context] */
    OnStart(context) {
        this.assets ??= context?.assets ?? null;
        this.gameContext = context ?? null;
        const element = this.context?.canvas;
        if (!this.pointer || !element || typeof element.addEventListener !== "function") return;
        /** @type {Record<string, "up"|"down"|"move"|"cancel">} */
        const kinds = { pointermove: "move", pointerdown: "down", pointerup: "up", pointercancel: "cancel" };
        this.handler = event => {
            const bounds = element.getBoundingClientRect();
            const size = LogicalSize(element);
            const x = (event.clientX - bounds.left) * (size.width / (bounds.width || size.width));
            const y = (event.clientY - bounds.top) * (size.height / (bounds.height || size.height));
            if (this.canvas.Pointer(kinds[event.type], x, y) && event.type !== "pointermove") event.preventDefault?.();
        };
        for (const type of Object.keys(kinds)) element.addEventListener(type, this.handler);
    }

    /** Lays the canvas out to the context's size and draws it. */
    Draw() {
        const ctx = this.context;
        if (!ctx) return;
        const ratio = CanvasRatio(ctx.canvas), { width, height } = LogicalSize(ctx.canvas);
        if (this.clear) {
            ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.restore();
        }
        if (!this.canvas.settings.visible) return;
        const { scale } = this.canvas.Layout(width, height);
        ctx.save();
        // Screen space (logical units at the canvas's pixel ratio), whatever camera transform the game left.
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.textBaseline = "middle";
        for (const element of this.canvas.Elements()) {
            if (element.shown) this.DrawElement(ctx, element, scale);
        }
        ctx.restore();
    }

    /**
     * Draws one element: the painter of its kind (`painters` option, else
     * `UIRenderer2D.Painters`). Subclasses may override this or the steps it uses
     * (`DrawBackground`, `DrawProgress`, `DrawMeter`, `DrawImage`, `DrawLabel`).
     * @param {CanvasRenderingContext2D} ctx @param {UIElement} element @param {number} scale
     */
    DrawElement(ctx, element, scale) {
        const kind = element.settings.kind;
        const painter = this.painters?.[kind] ?? UIRenderer2D.Painters[kind] ?? UIRenderer2D.Painters.text;
        painter(this, ctx, element, scale);
    }

    /**
     * The skin this canvas draws with: the `skin` option (a UISkin or a registered name), else
     * the canvas's `skin` setting looked up in the game's `UISkins`; null draws the built-in look.
     * @returns {import("./UISkin.js").UISkin|null}
     */
    get skin() {
        const option = this.skinOption;
        if (option && typeof option === "object") return option;
        const name = typeof option === "string" && option ? option : this.canvas.settings.skin;
        if (!name) return null;
        return UISkins.For(this.gameContext, false)?.Get(name) ?? null;
    }

    /**
     * The skin style of an element in its current state (its `style`, else `<kind>.default`),
     * or null without a skin or when the skin cannot draw it.
     * @param {UIElement} element @returns {import("./UISkin.js").ResolvedStyle|null}
     */
    StyleOf(element) {
        const skin = this.skin;
        if (!skin) return null;
        return skin.Style(element.settings.style || `${element.settings.kind}.default`, element.state);
    }

    /** Corner radius of an element in output pixels. @param {UIElement} element @param {number} scale */
    Radius(element, scale) {
        const r = element.rect;
        return Math.min(element.settings.radius * scale, r.width / 2, r.height / 2);
    }

    /**
     * Background of panels, buttons, progress bars and images without an image: the skin's
     * box, else a rounded rect in `background` (buttons shaded when hovered or pressed).
     * @param {CanvasRenderingContext2D} ctx @param {UIElement} element @param {number} scale
     */
    DrawBackground(ctx, element, scale) {
        const s = element.settings, r = element.rect;
        const style = this.StyleOf(element);
        if (style && this.skin?.DrawBox(ctx, { ...style, scale: style.scale * scale }, r)) return;
        let background = s.background;
        if (s.kind === "button") background = Shade(background, element.pressed ? 0.75 : element.hover ? 1.15 : 1);
        FillRound(ctx, r.x, r.y, r.width, r.height, this.Radius(element, scale), background);
    }

    /** A progress bar: background and a left-to-right fill (a skin meter style when there is one). */
    /** @param {any} ctx @param {any} element @param {number} scale */
    DrawProgress(ctx, element, scale) {
        const s = element.settings, r = element.rect;
        const style = this.StyleOf(element);
        if (style?.layers && this.skin?.DrawMeter(ctx, s.style || "progress.default", r, element.fraction, { direction: "right", state: element.state })) return;
        this.DrawBackground(ctx, element, scale);
        const radius = this.Radius(element, scale);
        const fill = element.fraction * r.width;
        if (fill > 0) FillRound(ctx, r.x, r.y, fill, r.height, Math.min(radius, fill / 2), s.fill);
    }

    /**
     * A meter: the skin's meter style (track, fill revealed inside its `fillBounds`, mask, frame)
     * filling towards `direction`, else a background and a `fill` colour in that direction;
     * its text (if any) centred over it.
     */
    /** @param {any} ctx @param {any} element @param {number} scale */
    DrawMeter(ctx, element, scale) {
        const s = element.settings, r = element.rect;
        const text = element.Label({ keep: this.placeholders });
        const direction = s.direction === "auto" ? undefined : s.direction;
        const style = this.StyleOf(element);
        if (style?.layers && this.skin?.DrawMeter(ctx, s.style || "meter.default", r, element.fraction, { direction, state: element.state, text: text || undefined })) return;
        FillRound(ctx, r.x, r.y, r.width, r.height, this.Radius(element, scale), s.background);
        const { fillRect } = MeterGeometry(r, element.fraction, { direction: direction ?? "right" });
        if (fillRect.width > 0 && fillRect.height > 0) {
            FillRound(ctx, fillRect.x, fillRect.y, fillRect.width, fillRect.height, Math.min(this.Radius(element, scale), fillRect.width / 2, fillRect.height / 2), s.fill);
        }
        if (text) this.DrawLabel(ctx, element, scale);
    }

    /** An image (contained in the rect, centred): a named image, or an atlas sprite of the skin ("ui:icons/potion"). */
    /** @param {any} ctx @param {any} element @param {number} scale */
    DrawImage(ctx, element, scale) {
        const s = element.settings, r = element.rect;
        const image = this.Image(s.image);
        const sprite = image ? null : this.skin?.Sprite(s.image) ?? null;
        if (!image && !sprite) { this.DrawBackground(ctx, element, scale); return; }
        // An optional source rectangle selects a single frame of a plain sprite sheet.
        // Named atlas sprites retain the skin's region and trimming rules.
        const region = s.imageRegion;
        let source = sprite?.region ?? null;
        if (image && region && Number.isFinite(region.x) && Number.isFinite(region.y)
            && Number.isFinite(region.width) && Number.isFinite(region.height)
            && region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0
            && region.x + region.width <= (image.naturalWidth || image.width)
            && region.y + region.height <= (image.naturalHeight || image.height)) source = region;
        const iw = source ? source.width : image.naturalWidth || image.width, ih = source ? source.height : image.naturalHeight || image.height;
        // Contain: the whole image inside the rect, centred.
        const k = Math.min(r.width / iw, r.height / ih);
        const dest = { x: r.x + (r.width - iw * k) / 2, y: r.y + (r.height - ih * k) / 2, width: iw * k, height: ih * k };
        if (sprite) DrawRegion(ctx, sprite.image, sprite.region, dest, { smoothing: this.skin?.smoothing });
        else if (source) ctx.drawImage(image, source.x, source.y, source.width, source.height, dest.x, dest.y, dest.width, dest.height);
        else ctx.drawImage(image, dest.x, dest.y, dest.width, dest.height);
    }

    /** The text of text, button and meter elements (with the skin's text style when it has one). */
    /** @param {any} ctx @param {any} element @param {number} scale */
    DrawLabel(ctx, element, scale) {
        const s = element.settings, r = element.rect, kind = s.kind;
        const text = element.Label({ keep: this.placeholders });
        if (!text) return;
        // Zero keeps the native default for the element kind. Skin overrides still take precedence.
        const weight = s.fontWeight > 0 && s.fontWeight <= 1000 ? s.fontWeight : kind === "button" ? 600 : 0;
        const style = this.StyleOf(element);
        if (style?.text) {
            const box = this.skin?.ContentRect({ ...style, scale: style.scale * scale }, r) ?? r;
            const size = (style.text.size ?? s.fontSize) * scale;
            DrawText(ctx, text, box, { family: this.canvas.settings.fontFamily, weight: weight || 400, align: s.align, clip: true, ...(style.text ?? {}), size });
            return;
        }
        const padding = s.padding * scale;
        ctx.font = `${weight ? weight + " " : ""}${s.fontSize * scale}px ${this.canvas.settings.fontFamily}`;
        ctx.fillStyle = ToCss(s.color);
        const align = s.align === "center" ? "center" : s.align === "right" ? "right" : "left";
        ctx.textAlign = align;
        const x = align === "center" ? r.x + r.width / 2 : align === "right" ? r.x + r.width - padding : r.x + padding;
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.width, r.height);
        ctx.clip();
        ctx.fillText(text, x, r.y + r.height / 2);
        ctx.restore();
    }

    /**
     * A named image of the game's assets (lazy images start loading on first use), or null.
     * @param {string} name
     */
    Image(name) {
        if (!name) return null;
        return this.assets?.RequestImage?.(name) ?? this.assets?.images?.[name] ?? null;
    }

    /**
     * Sets the painter of an element kind for every renderer (`null` restores the built-in one);
     * returns a function that restores the previous painter.
     * @param {string} kind @param {Painter|null} painter
     */
    static RegisterPainter(kind, painter) {
        const previous = UIRenderer2D.Painters[kind];
        if (painter) UIRenderer2D.Painters[kind] = painter;
        else if (BUILT_IN_PAINTERS[kind]) UIRenderer2D.Painters[kind] = BUILT_IN_PAINTERS[kind];
        else delete UIRenderer2D.Painters[kind];
        return () => { UIRenderer2D.Painters[kind] = previous; };
    }

    OnDestroy() {
        const element = this.context?.canvas;
        if (this.handler && element) for (const type of ["pointermove", "pointerdown", "pointerup", "pointercancel"]) element.removeEventListener(type, this.handler);
        this.handler = null;
    }
}
