import { DrawText } from "../../core/UI/UIDraw.js";

const Theme = Object.freeze({
    panel: 'rgba(13, 18, 28, 0.9)', border: 'rgba(233, 221, 165, 0.55)',
    gold: '#dfc57a', text: '#f8f3da', muted: '#aebbd0', track: '#202a3c',
    green: '#3dd58a', red: '#ed786d', radius: 7, padding: 12,
});

/** Skin style ids HUDFrame draws with when a skin is set (override per frame with `styles`). */
const Styles = Object.freeze({ panel: 'panel.default', button: 'button.default', meter: 'meter.default', text: 'body' });

/** Theme colour keys a skin's palette may provide. */
const ColorKeys = Object.freeze(['panel', 'border', 'gold', 'text', 'muted', 'track', 'green', 'red']);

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
    constructor(draw, theme = {}, { skin = null, styles = {} } = {}) {
        this.context = draw.screen.Context;
        this.themeOverrides = theme ?? {};
        /** @type {import("../../core/UI/UISkin.js").UISkin|null} */
        this.skin = null;
        this.styles = { ...Styles, ...styles };
        this.theme = { ...Theme, ...this.themeOverrides };
        if (skin) this.SetSkin(skin);
    }

    /**
     * Draws with a skin from now on (null: the built-in look again).
     * @param {import("../../core/UI/UISkin.js").UISkin|null} skin @param {{styles?: Partial<typeof Styles>}} [options]
     */
    SetSkin(skin, { styles } = {}) {
        this.skin = skin ?? null;
        if (styles) this.styles = { ...this.styles, ...styles };
        const palette = {};
        for (const key of ColorKeys) {
            const color = this.skin?.palette?.[key];
            if (color != null) palette[key] = this.skin.Color(color);
        }
        this.theme = { ...Theme, ...palette, ...this.themeOverrides };
        return this;
    }

    /** @param {{x: number, y: number, width: number, height: number}} rect @param {string} [style] - Skin panel style id. */
    Panel({ x, y, width, height }, style = this.styles.panel) {
        if (this.skin?.DrawPanel(this.context, style, { x, y, width, height })) return;
        const ctx = this.context;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, this.theme.radius);
        ctx.fillStyle = this.theme.panel;
        ctx.fill();
        ctx.strokeStyle = this.theme.border;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,0.045)';
        ctx.fillRect(x, y, width, 17);
        ctx.restore();
    }

    /**
     * A button background in a visual state (a state name or flags such as
     * `{ enabled, hover, pressed, focused, selected }`): the skin's button style, else the
     * built-in panel (`Panel(rect)`, as buttons have always looked). With `label`, a skinned
     * button also draws its text (the style's text style). Returns true when the skin drew it.
     * @param {{x: number, y: number, width: number, height: number}} rect
     * @param {string|Record<string, any>} [state='normal']
     * @param {{style?: string, label?: string, text?: Object}} [options]
     */
    Button(rect, state = 'normal', { style = this.styles.button, label = '', text } = {}) {
        const { x, y, width, height } = rect;
        if (this.skin?.DrawButton(this.context, style, { x, y, width, height }, state, label, { text })) return true;
        this.Panel(rect);
        return false;
    }

    /**
     * @param {string} text @param {number} x @param {number} y
     * @param {{size?: number, color?: string, align?: CanvasTextAlign, weight?: number, maxWidth?: number, style?: string}} [options]
     *   `style`: a skin text style id (default `styles.text`); explicit options win over it.
     */
    Text(text, x, y, options = {}) {
        if (this.skin) {
            const { style = this.styles.text, ...explicit } = options;
            const resolved = this.skin.TextStyle(style, explicit);
            if (resolved) {
                DrawText(this.context, text, { x, y }, { color: this.theme.text, size: 12, weight: 400, ...resolved });
                return;
            }
        }
        const { size = 12, color = this.theme.text, align = 'left', weight = 400, maxWidth } = options;
        const ctx = this.context;
        ctx.save();
        ctx.font = `${weight} ${size}px Arial`;
        ctx.textAlign = align;
        ctx.fillStyle = color;
        ctx.fillText(text, x, y, maxWidth);
        ctx.restore();
    }

    Badge(label, x, y, size = 44) {
        const ctx = this.context;
        ctx.save();
        ctx.fillStyle = '#1a2537';
        ctx.strokeStyle = this.theme.gold;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x, y, size, size, 5);
        ctx.fill(); ctx.stroke();
        ctx.restore();
        this.Text(label, x + size / 2, y + size * 0.64, { size: 18, color: this.theme.gold, align: 'center', weight: 700 });
    }

    /**
     * @param {number} fraction @param {{x: number, y: number, width: number, height: number}} rect @param {string} [color]
     * @param {string|{style?: string, direction?: "right"|"left"|"up"|"down", text?: string}} [options] - A skin meter style id
     *   (default `styles.meter`), or options. Without a skin (or a style it can draw) the built-in bar is drawn.
     */
    Meter(fraction, { x, y, width, height }, color = this.theme.green, options = {}) {
        if (this.skin) {
            const { style = this.styles.meter, direction, text } = typeof options === 'string' ? { style: options } : options ?? {};
            if (this.skin.DrawMeter(this.context, style, { x, y, width, height }, fraction, { direction, text })) return;
        }
        const ctx = this.context;
        const fill = Math.max(0, Math.min(1, fraction));
        ctx.save();
        ctx.fillStyle = this.theme.track;
        ctx.fillRect(x, y, width, height);
        ctx.fillStyle = color;
        ctx.fillRect(x, y, width * fill, height);
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(x, y, width * fill, height / 3);
        ctx.strokeStyle = 'rgba(0,0,0,0.7)';
        ctx.strokeRect(x, y, width, height);
        ctx.restore();
    }
}
