export class UIRenderer2D {
    /** Painters by element kind, shared by every renderer (see `RegisterPainter`). @type {Record<string, Painter>} */
    static Painters: Record<string, Painter>;
    /**
     * Sets the painter of an element kind for every renderer (`null` restores the built-in one);
     * returns a function that restores the previous painter.
     * @param {string} kind @param {Painter|null} painter
     */
    static RegisterPainter(kind: string, painter: Painter | null): () => void;
    /**
     * @param {import("./UICanvas.js").UICanvas} canvas
     * @param {{screen?: {Context: CanvasRenderingContext2D, Canvas?: HTMLCanvasElement}|null, context?: CanvasRenderingContext2D|null, assets?: any, pointer?: boolean, placeholders?: boolean, clear?: boolean, skin?: import("./UISkin.js").UISkin|string|null, painters?: Record<string, Painter>|null}} [options]
     *   `placeholders`: unset `{key}` bindings drawn as written (editor); `clear`: clear the
     *   context before drawing (only for a canvas the UI owns); `skin`: a UISkin or the name of
     *   one in the game's `UISkins` (default: the canvas's `skin` setting; none: built-in look);
     *   `painters`: per-kind painters for this renderer only.
     */
    constructor(canvas: import("./UICanvas.js").UICanvas, { screen, context, assets, pointer, placeholders, clear, skin, painters }?: {
        screen?: {
            Context: CanvasRenderingContext2D;
            Canvas?: HTMLCanvasElement;
        } | null;
        context?: CanvasRenderingContext2D | null;
        assets?: any;
        pointer?: boolean;
        placeholders?: boolean;
        clear?: boolean;
        skin?: import("./UISkin.js").UISkin | string | null;
        painters?: Record<string, Painter> | null;
    });
    canvas: import("./UICanvas.js").UICanvas;
    skinOption: string | import("./UISkin.js").UISkin;
    painters: Record<string, Painter>;
    /** The game context (`OnStart`), whose services hold the `UISkins` registry. @type {any} */
    gameContext: any;
    screen: {
        Context: CanvasRenderingContext2D;
        Canvas?: HTMLCanvasElement;
    };
    contextOption: CanvasRenderingContext2D;
    assets: any;
    pointer: boolean;
    placeholders: boolean;
    clear: boolean;
    /** @type {((event: any) => void)|null} */ handler: ((event: any) => void) | null;
    /** @returns {CanvasRenderingContext2D|null} */
    get context(): CanvasRenderingContext2D | null;
    /** @param {any} [context] */
    OnStart(context?: any): void;
    /** Lays the canvas out to the context's size and draws it. */
    Draw(): void;
    /**
     * Draws one element: the painter of its kind (`painters` option, else
     * `UIRenderer2D.Painters`). Subclasses may override this or the steps it uses
     * (`DrawBackground`, `DrawProgress`, `DrawMeter`, `DrawImage`, `DrawLabel`).
     * @param {CanvasRenderingContext2D} ctx @param {UIElement} element @param {number} scale
     */
    DrawElement(ctx: CanvasRenderingContext2D, element: UIElement, scale: number): void;
    /**
     * The skin this canvas draws with: the `skin` option (a UISkin or a registered name), else
     * the canvas's `skin` setting looked up in the game's `UISkins`; null draws the built-in look.
     * @returns {import("./UISkin.js").UISkin|null}
     */
    get skin(): import("./UISkin.js").UISkin | null;
    /**
     * The skin style of an element in its current state (its `style`, else `<kind>.default`),
     * or null without a skin or when the skin cannot draw it.
     * @param {UIElement} element @returns {import("./UISkin.js").ResolvedStyle|null}
     */
    StyleOf(element: UIElement): import("./UISkin.js").ResolvedStyle | null;
    /** Corner radius of an element in output pixels. @param {UIElement} element @param {number} scale */
    Radius(element: UIElement, scale: number): number;
    /**
     * Background of panels, buttons, progress bars and images without an image: the skin's
     * box, else a rounded rect in `background` (buttons shaded when hovered or pressed).
     * @param {CanvasRenderingContext2D} ctx @param {UIElement} element @param {number} scale
     */
    DrawBackground(ctx: CanvasRenderingContext2D, element: UIElement, scale: number): void;
    /** A progress bar: background and a left-to-right fill (a skin meter style when there is one). */
    /** @param {any} ctx @param {any} element @param {number} scale */
    DrawProgress(ctx: any, element: any, scale: number): void;
    /**
     * A meter: the skin's meter style (track, fill revealed inside its `fillBounds`, mask, frame)
     * filling towards `direction`, else a background and a `fill` colour in that direction;
     * its text (if any) centred over it.
     */
    /** @param {any} ctx @param {any} element @param {number} scale */
    DrawMeter(ctx: any, element: any, scale: number): void;
    /** An image (contained in the rect, centred): a named image, or an atlas sprite of the skin ("ui:icons/potion"). */
    /** @param {any} ctx @param {any} element @param {number} scale */
    DrawImage(ctx: any, element: any, scale: number): void;
    /** The text of text, button and meter elements (with the skin's text style when it has one). */
    /** @param {any} ctx @param {any} element @param {number} scale */
    DrawLabel(ctx: any, element: any, scale: number): void;
    /**
     * A named image of the game's assets (lazy images start loading on first use), or null.
     * @param {string} name
     */
    Image(name: string): any;
    OnDestroy(): void;
}
export type UIElement = import("./UICanvas.js").UIElement;
/**
 * Draws one element kind. Painters call the renderer's steps, so a skin, a subclass or a custom
 * painter changes one kind without copying the others.
 */
export type Painter = (renderer: UIRenderer2D, ctx: CanvasRenderingContext2D, element: UIElement, scale: number) => void;
