/**
 * Compact Canvas HUD drawing primitives sharing the framework Draw/ScreenUI.
 * Methods restore Canvas state and never create a screen or own a game loop.
 *
 * Skins are opt-in (`options.skin` or `SetSkin`, a `UISkin`): `Panel`, `Button`, `Meter` and
 * `Text` then draw with the skin's styles (`styles`: `panel.default`, `button.default`,
 * `meter.default` and the `body` text style unless overridden, or a style id per call), and
 * fall back to the built-in look for anything the skin cannot draw. Without a skin every
 * method draws exactly as before. Palette colours named like theme keys (`gold`, `text`,
 * `muted`…) also fill `theme` (explicit `theme` values win).
 *
 * Subclasses that track drawn panels (`Panel(rect)` overrides) should also track `Button`,
 * which draws a skinned button without calling `Panel`.
 *
 * @param {Draw} draw - The screen's existing drawing helper.
 * @param {Object} [theme={}] - Overrides for panel, border, gold, text and track colors.
 * @param {{skin?: import("../../core/UI/UISkin.js").UISkin|null, styles?: Partial<typeof Styles>}} [options]
 */
export class HUDFrame {
    constructor(draw: any, theme?: {}, { skin, styles }?: {
        skin?: any;
        styles?: {};
    });
    context: any;
    themeOverrides: {};
    /** @type {import("../../core/UI/UISkin.js").UISkin|null} */
    skin: import("../../core/UI/UISkin.js").UISkin | null;
    styles: {
        panel: "panel.default";
        button: "button.default";
        meter: "meter.default";
        text: "body";
    };
    theme: {
        panel: "rgba(13, 18, 28, 0.9)";
        border: "rgba(233, 221, 165, 0.55)";
        gold: "#dfc57a";
        text: "#f8f3da";
        muted: "#aebbd0";
        track: "#202a3c";
        green: "#3dd58a";
        red: "#ed786d";
        radius: 7;
        padding: 12;
    };
    /**
     * Draws with a skin from now on (null: the built-in look again).
     * @param {import("../../core/UI/UISkin.js").UISkin|null} skin @param {{styles?: Partial<typeof Styles>}} [options]
     */
    SetSkin(skin: import("../../core/UI/UISkin.js").UISkin | null, { styles }?: {
        styles?: Partial<typeof Styles>;
    }): this;
    /** @param {{x: number, y: number, width: number, height: number}} rect @param {string} [style] - Skin panel style id. */
    Panel({ x, y, width, height }: {
        x: number;
        y: number;
        width: number;
        height: number;
    }, style?: string): void;
    /**
     * A button background in a visual state (a state name or flags such as
     * `{ enabled, hover, pressed, focused, selected }`): the skin's button style, else the
     * built-in panel (`Panel(rect)`, as buttons have always looked). With `label`, a skinned
     * button also draws its text (the style's text style). Returns true when the skin drew it.
     * @param {{x: number, y: number, width: number, height: number}} rect
     * @param {string|Record<string, any>} [state='normal']
     * @param {{style?: string, label?: string, text?: Object}} [options]
     */
    Button(rect: {
        x: number;
        y: number;
        width: number;
        height: number;
    }, state?: string | Record<string, any>, { style, label, text }?: {
        style?: string;
        label?: string;
        text?: any;
    }): boolean;
    /**
     * @param {string} text @param {number} x @param {number} y
     * @param {{size?: number, color?: string, align?: CanvasTextAlign, weight?: number, maxWidth?: number, style?: string}} [options]
     *   `style`: a skin text style id (default `styles.text`); explicit options win over it.
     */
    Text(text: string, x: number, y: number, options?: {
        size?: number;
        color?: string;
        align?: CanvasTextAlign;
        weight?: number;
        maxWidth?: number;
        style?: string;
    }): void;
    Badge(label: any, x: any, y: any, size?: number): void;
    /**
     * @param {number} fraction @param {{x: number, y: number, width: number, height: number}} rect @param {string} [color]
     * @param {string|{style?: string, direction?: "right"|"left"|"up"|"down", text?: string}} [options] - A skin meter style id
     *   (default `styles.meter`), or options. Without a skin (or a style it can draw) the built-in bar is drawn.
     */
    Meter(fraction: number, { x, y, width, height }: {
        x: number;
        y: number;
        width: number;
        height: number;
    }, color?: string, options?: string | {
        style?: string;
        direction?: "right" | "left" | "up" | "down";
        text?: string;
    }): void;
}
/** Skin style ids HUDFrame draws with when a skin is set (override per frame with `styles`). */
declare const Styles: Readonly<{
    panel: "panel.default";
    button: "button.default";
    meter: "meter.default";
    text: "body";
}>;
export {};
