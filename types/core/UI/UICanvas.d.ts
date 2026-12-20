/**
 * One element of a UICanvas: a panel, text, progress bar, button, image or meter laid out by
 * anchor inside its parent. `settings` are the scene's `UIElement` component values.
 *
 * Its visual `state` (for skins) comes from the settings `enabled` / `selected`, the pointer
 * (`hover`, `pressed`), keyboard focus (`focused`, see `UICanvas.Focus`) and a transient state
 * the game sets (`SetState("cooldown")`). A disabled element (or one inside a disabled parent)
 * takes no pointer input and never sends its action.
 */
export class UIElement extends UIContainer {
    /**
     * @param {UICanvas} canvas @param {Record<string, any>} settings
     * @param {{id?: string, name?: string, parent?: UIElement|null}} [options]
     */
    constructor(canvas: UICanvas, settings: Record<string, any>, { id, name, parent }?: {
        id?: string;
        name?: string;
        parent?: UIElement | null;
    });
    canvas: UICanvas;
    settings: any;
    id: string;
    name: string;
    parent: UIElement;
    /** Layout in output pixels (Layout fills it). */
    rect: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    hover: boolean;
    pressed: boolean;
    /** Keyboard / gamepad focus (`UICanvas.Focus`). */
    focused: boolean;
    /** A transient state set by the game (`SetState`): locked, cooldown, dragging, dropTarget, invalidTarget. @type {string|null} */
    extraState: string | null;
    /**
     * Its `enabled` setting is off, or a parent's is (a disabled panel disables its children).
     * (`enabled` itself is the Component flag that runs its updates.)
     */
    get disabled(): boolean;
    /** Shown and not disabled: may take pointer input and focus. */
    get interactive(): boolean;
    /**
     * The visual state skins draw: disabled, then the game's transient state, then pressed >
     * hover > focused > selected > normal.
     * @returns {string}
     */
    get state(): string;
    /**
     * Sets (or clears, with null) a transient visual state: "locked", "cooldown", "dragging",
     * "dropTarget" or "invalidTarget".
     * @param {string|null} state
     */
    SetState(state: string | null): this;
    /**
     * Changes settings (`Set("text", "Paused")` or `Set({ visible: false })`).
     * @param {string|Record<string, any>} key @param {any} [value]
     */
    Set(key: string | Record<string, any>, value?: any): this;
    /** Visible, and every parent too. */
    get shown(): any;
    /** The text as drawn (bindings filled). @param {{keep?: boolean}} [options] */
    Label(options?: {
        keep?: boolean;
    }): string;
    /** Fill of a progress bar (0..1). */
    get fraction(): number;
    ToJSON(): any;
}
/**
 * In-game UI: a tree of UIElements laid out by anchor at a reference size, scaled to the screen,
 * with `{key}` data bindings and button actions. It is a pure model (layout, hit testing, input
 * state); a renderer draws it — `UIRenderer2D` on the game's UI canvas by default, so the same
 * HUD draws in 2D and 3D games and in the editor.
 *
 * Code first and scene first build the same object: the scene's `UICanvas` node gives `settings`
 * and its `UIElement` children give the elements.
 *
 * @example
 * // Code first (the renderer is created on the level's UI screen)
 * const hud = level.AddEntity(new UICanvas({ referenceSize: [800, 450] }));
 * hud.Panel({ anchor: "top-left", offset: [16, 16], size: [280, 88] }, panel => {
 *     panel.Text("Score: {score}", { offset: [12, 8], size: [256, 34] });
 *     panel.Progress("{hp}", 10, { anchor: "bottom", offset: [0, 14], size: [256, 18] });
 * });
 * hud.Button("Pause", "pause", { anchor: "top-right", size: [120, 42] });
 * hud.Set({ score: 0, hp: 10 });
 * hud.On("pause", () => level.paused = !level.paused);
 */
export class UICanvas extends UIContainer {
    /**
     * Values a new element of a kind starts with, over the `UIElement` schema defaults: the code
     * builders (`Button`, …) and the editor's Create menu both use them, so a button made either
     * way is the same button.
     */
    static KIND_DEFAULTS: Readonly<{
        button: Readonly<{
            align: "center";
            background: readonly number[];
        }>;
        meter: Readonly<{
            align: "center";
        }>;
    }>;
    /**
     * @param {Record<string, any>} [settings] - `UICanvas` component values.
     * @param {{elements?: {id: string, name?: string, parent?: string|null, settings: Record<string, any>}[], data?: Record<string, any>, name?: string, renderer?: ((canvas: UICanvas) => any)|any}} [options]
     *   `elements`: the scene's UIElement nodes, parents first; `renderer`: draws the canvas
     *   (default: UIRenderer2D on the level's UI screen when there is one).
     */
    constructor(settings?: Record<string, any>, { elements, data, name, renderer }?: {
        elements?: {
            id: string;
            name?: string;
            parent?: string | null;
            settings: Record<string, any>;
        }[];
        data?: Record<string, any>;
        name?: string;
        renderer?: ((canvas: UICanvas) => any) | any;
    });
    name: string;
    settings: any;
    /** @type {Record<string, any>} */
    data: Record<string, any>;
    /** Bumped on every change, so renderers can skip unchanged frames. */
    version: number;
    /** @type {Map<string, UIElement>} */ byId: Map<string, UIElement>;
    /** @type {Map<string, Set<Function>>} */ listeners: Map<string, Set<Function>>;
    counter: number;
    rendererOption: any;
    /** @type {any} */ renderer: any;
    /** Scale and offset of the last layout. */
    view: {
        scale: number;
        x: number;
        y: number;
        width: number;
        height: number;
    };
    /** The element with keyboard / gamepad focus (`Focus`). @type {UIElement|null} */
    focus: UIElement | null;
    get ui(): this;
    /** @param {UIElement} element */
    Register(element: UIElement): void;
    /** @param {string} kind */
    NextId(kind: string): string;
    /** Every element, parents before children (drawing order). @returns {UIElement[]} */
    Elements(): UIElement[];
    /** An element by id or name. @param {string} id */
    Element(id: string): UIElement;
    /** Removes an element and its children. @param {UIElement|string} element */
    Remove(element: UIElement | string): void;
    /**
     * Sets bound values: `Set("score", 3)` or `Set({ hp: 5, maxHp: 10 })`.
     * @param {string|Record<string, any>} key @param {any} [value]
     */
    Set(key: string | Record<string, any>, value?: any): this;
    /** @param {string} key */
    Get(key: string): any;
    /** Shows or hides the canvas, or one element. @param {string|boolean} id @param {boolean} [visible] */
    SetVisible(id: string | boolean, visible?: boolean): void;
    /** Listens to a button action; returns a function that stops listening. @param {string} action @param {Function} listener */
    On(action: string, listener: Function): () => boolean;
    /** @param {string} action @param {UIElement|null} [element] */
    Emit(action: string, element?: UIElement | null): void;
    /**
     * Lays every element out for an output of `width` × `height` pixels: `element.rect` is in
     * output pixels (scale and centring applied).
     * @param {number} width @param {number} height
     */
    Layout(width: number, height: number): {
        scale: number;
        x: number;
        y: number;
        width: number;
        height: number;
    };
    /**
     * The top-most shown button at an output pixel (after Layout), enabled or not, or null: what
     * a pointer there lands on.
     * @param {number} x @param {number} y
     */
    TopButton(x: number, y: number): UIElement;
    /**
     * The top-most shown, enabled button at an output pixel (after Layout), or null. A disabled
     * button is not hit, and still covers the buttons under it.
     * @param {number} x @param {number} y
     */
    Hit(x: number, y: number): UIElement;
    /**
     * Gives keyboard / gamepad focus to an element (null clears it); disabled or hidden
     * elements are not focused.
     * @param {UIElement|string|null} element @returns {UIElement|null}
     */
    Focus(element: UIElement | string | null): UIElement | null;
    /** Sends the focused button's action (Enter / gamepad A). Returns true when it did. */
    Activate(): boolean;
    /**
     * Pointer input in output pixels: hover on move, press on down, and the button's action on
     * up over the pressed button. With activateOnPress the action fires on down instead.
     * "cancel" drops every press. Returns true when the UI used the
     * event (a disabled button uses it too: it covers what is under it, but does nothing).
     * @param {"move"|"down"|"up"|"cancel"} type @param {number} x @param {number} y
     */
    Pointer(type: "move" | "down" | "up" | "cancel", x: number, y: number): boolean;
    /** Layout and text of every element, for tests and tools. @param {number} [width] @param {number} [height] */
    Snapshot(width?: number, height?: number): {
        id: string;
        kind: any;
        parent: string;
        shown: any;
        rect: {
            [k: string]: number;
        };
        text: string;
        fraction: number;
    }[];
    /**
     * The canvas as scene nodes (a `UICanvas` node and its `UIElement` nodes), the inverse of
     * building it from a scene. @param {{id?: string, name?: string}} [node]
     */
    ToSceneNodes({ id, name }?: {
        id?: string;
        name?: string;
    }): {
        id: string;
        name: string;
        type: string;
        parent?: string;
        components: Record<string, any>;
    }[];
    ToJSON(): any;
    /** @param {any} [context] */
    OnStart(context?: any): void;
    OnGUI(): void;
}
import { CanvasScale } from "./UILayout.js";
import { FormatBinding } from "./UILayout.js";
import { LayoutRect } from "./UILayout.js";
import { ProgressFraction } from "./UILayout.js";
/** Builders shared by the canvas and its elements: each adds a child and returns it. */
declare class UIContainer extends Component {
    constructor();
    /** @type {UIElement[]} */ children: UIElement[];
    /** @returns {UICanvas} */
    get ui(): UICanvas;
    /**
     * Adds a child element. `settings` are `UIElement` component values over the kind's
     * `UICanvas.KIND_DEFAULTS` (the editor's Create menu uses the same); `id` and `name` there
     * name the element. `build(element)` adds its own children.
     * @param {string} kind @param {Record<string, any>} [settings] @param {(element: UIElement) => void} [build]
     */
    Add(kind: string, settings?: Record<string, any>, build?: (element: UIElement) => void): UIElement;
    /** @param {Record<string, any>} [settings] @param {(panel: UIElement) => void} [build] */
    Panel(settings?: Record<string, any>, build?: (panel: UIElement) => void): UIElement;
    /** @param {string} text @param {Record<string, any>} [settings] */
    Text(text: string, settings?: Record<string, any>): UIElement;
    /** @param {number|string} value - A number or a "{binding}". @param {number} max @param {Record<string, any>} [settings] */
    Progress(value: number | string, max: number, settings?: Record<string, any>): UIElement;
    /** @param {string} text @param {string} action - Sent to `On(action, …)` when clicked. @param {Record<string, any>} [settings] */
    Button(text: string, action: string, settings?: Record<string, any>): UIElement;
    /** @param {string} image - Name in resources.json images. @param {Record<string, any>} [settings] */
    Image(image: string, settings?: Record<string, any>): UIElement;
    /**
     * A meter (bar, gauge or orb): like `Progress`, filling towards `direction` and drawn with
     * the skin's meter style (layers, mask, `fillBounds`) when the canvas has a skin.
     * @param {number|string} value - A number or a "{binding}". @param {number} max @param {Record<string, any>} [settings]
     */
    Meter(value: number | string, max: number, settings?: Record<string, any>): UIElement;
}
import { Component } from "../Component.js";
export { CanvasScale, FormatBinding, LayoutRect, ProgressFraction };
