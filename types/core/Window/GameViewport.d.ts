/**
 * Applies the responsive full-window canvas mode selected by a game config.
 *
 * Logical canvas coordinates remain unchanged; only presentation fills the
 * available browser viewport.
 */
export class GameViewport {
    /**
     * Fit a world inside the screen after reserving room for a HUD.
     * A compact view can follow a horizontal target while keeping both ends in bounds.
     * @param {{width:number,height:number}} screen
     * @param {{width:number,height:number}} world
     * @param {{side?:number,top?:number,bottom?:number,minHeight?:number,compactBelow?:number,compactFraction?:number}} [insets]
     * @param {number} [targetX]
     */
    static FitWorld(screen: {
        width: number;
        height: number;
    }, world: {
        width: number;
        height: number;
    }, insets?: {
        side?: number;
        top?: number;
        bottom?: number;
        minHeight?: number;
        compactBelow?: number;
        compactFraction?: number;
    }, targetX?: number): {
        left: any;
        top: any;
        width: number;
        height: number;
        scale: number;
        x: number;
        y: any;
    };
    /** Whether the host currently accepts gameplay input. */
    static HasFocus(): boolean;
    /** Listen in logical screen coordinates. Return true to consume a press over a HUD control.
     * @param {{ Canvas: HTMLCanvasElement, Width: number, Height: number }} screen
     * @param {(x: number, y: number) => boolean | void} callback
     * @returns {() => void} Release when the view exits.
     */
    static BindPress(screen: {
        Canvas: HTMLCanvasElement;
        Width: number;
        Height: number;
    }, callback: (x: number, y: number) => boolean | void): () => void;
    /**
     * Logical coordinates. A consumed press captures the pointer until release.
     * @param {{Canvas:HTMLCanvasElement,Width:number,Height:number}} screen
     * @param {(type:string, point:{x:number,y:number,id:number,button:number,shift:boolean,alt:boolean,wheel:number})=>boolean|void} handle
     */
    static BindPointer(screen: {
        Canvas: HTMLCanvasElement;
        Width: number;
        Height: number;
    }, handle: (type: string, point: {
        x: number;
        y: number;
        id: number;
        button: number;
        shift: boolean;
        alt: boolean;
        wheel: number;
    }) => boolean | void): () => void;
    /** Host accessibility preference, sampled when constructing UI or effects. */
    static PrefersReducedMotion(): boolean;
    /**
     * Fit a Screen to the visible browser area, excluding device safe-area insets.
     * Tracks browser bars, keyboard, rotation and visual viewport panning. The
     * returned cleanup stops observing; the level still owns the Screen.
     * @param {Screen} screen - Screen whose logical size follows the visible area.
     * @param {Object} [options] - Logical width limits, resize notification and `pixelRatio`: a number
     * of backing-store pixels per logical unit, or `'device'` for one per device pixel the canvas
     * covers (sharp text when the window is wider than `maxWidth` or the display is high-density).
     * The default, 1, keeps one pixel per logical unit.
     * @returns {() => void} Remove the viewport event listeners.
     */
    static Bind(screen: Screen, { minWidth, maxWidth, onResize, pixelRatio, suppressContextMenu }?: any): () => void;
    /**
     * Reads the active game's `screen.fullScreen` setting.
     * @returns {boolean} Whether full-window canvas presentation is enabled.
     */
    static IsFullScreen(gameConfig?: any): boolean;
    /**
     * Styles a game canvas to occupy the browser window responsively.
     * @param {HTMLCanvasElement} canvas - Game canvas element.
     * @param {boolean} [enabled] - Optional setting override.
     * @returns {HTMLCanvasElement} The supplied canvas.
     */
    static Apply(canvas: HTMLCanvasElement, enabled?: boolean, config?: any): HTMLCanvasElement;
    /** CSS follows browser bars/rotation without resizing a fixed-coordinate game world. */
    static Contain(canvas: any): any;
    /** Keep native WebGL and transparent UI surfaces on the exact same viewport. */
    static Align(source: any, target: any): void;
}
