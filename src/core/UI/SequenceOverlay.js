// @ts-check
import { DrawText, FillRound, ToCss } from "./UIDraw.js";

/**
 * CIN-02 cinematic screen overlays: what a sequence's `letterbox`, `fade` and `subtitle` tracks
 * show at a time (`SequencePlayer.overlay`), and how the engine UI draws it on a 2D context (the
 * level's UI screen, or an editor's preview). The 3D frame is not touched: the overlay is part of
 * the UI layer, above the game's HUD drawn before it.
 *
 * Draw order: the letterbox bars, the fade over the whole screen, then the subtitle (a caption
 * stays readable during a fade from black).
 *
 * - **Letterbox**: the frame is cropped to `aspect` (2.39 by default) with bars of `letterboxColor`;
 *   `letterbox` (0..1) is how far the bars are in. A screen already wider than `aspect` gets none.
 * - **Fade**: `fadeColor` over the screen at opacity `fade`.
 * - **Subtitle**: `text` (with `speaker` in front in `speakerColor`) centred near the bottom (or
 *   the top), above the letterbox bar, wrapped to 80% of the width, on a translucent panel, at
 *   opacity `alpha`. Sizes are in units of a 1080-pixel-high screen (`size` 40 by default).
 */

/** The default subtitle style. */
export const SUBTITLE_STYLE = Object.freeze({
    size: 40, color: [1, 1, 1, 1], speakerColor: [1, 0.85, 0.45, 1], background: [0, 0, 0, 0.45], position: "bottom", margin: 48, family: "system-ui, sans-serif", weight: 500,
});

/**
 * An empty overlay state (nothing shown).
 * @returns {SequenceOverlayState}
 */
export function SequenceOverlayState() {
    return { letterbox: 0, aspect: 2.39, letterboxColor: [0, 0, 0], fade: 0, fadeColor: [0, 0, 0], subtitle: null };
}

/** Whether an overlay state shows anything. @param {SequenceOverlayState|null|undefined} state */
export function SequenceOverlayVisible(state) {
    return Boolean(state && (state.letterbox > 0 || state.fade > 0 || (state.subtitle && state.subtitle.alpha > 0 && state.subtitle.text)));
}

/**
 * The height of each letterbox bar (pixels) on a `width` × `height` screen.
 * @param {SequenceOverlayState} state @param {number} width @param {number} height
 */
export function LetterboxBar(state, width, height) {
    if (!(state.letterbox > 0) || !(state.aspect > 0)) return 0;
    return Math.max(0, (height - width / state.aspect) / 2) * Math.min(1, state.letterbox);
}

/**
 * Draws an overlay state on a 2D context, over its whole canvas (device pixels; the context's
 * transform is reset for the drawing and restored), or over `width` × `height` from the origin.
 * @param {CanvasRenderingContext2D} ctx
 * @param {SequenceOverlayState} state
 * @param {{width?: number, height?: number}} [area]
 */
export function DrawSequenceOverlay(ctx, state, { width, height } = {}) {
    if (!ctx || !SequenceOverlayVisible(state)) return;
    const w = width ?? ctx.canvas?.width ?? 0, h = height ?? ctx.canvas?.height ?? 0;
    if (!(w > 0) || !(h > 0)) return;
    ctx.save();
    try {
        if (width === undefined) ctx.setTransform(1, 0, 0, 1, 0, 0);
        const bar = LetterboxBar(state, w, h);
        if (bar > 0) {
            ctx.fillStyle = ToCss([...state.letterboxColor.slice(0, 3), 1]);
            ctx.fillRect(0, 0, w, bar);
            ctx.fillRect(0, h - bar, w, bar);
        }
        if (state.fade > 0) {
            ctx.fillStyle = ToCss([...state.fadeColor.slice(0, 3), Math.min(1, state.fade)]);
            ctx.fillRect(0, 0, w, h);
        }
        const subtitle = state.subtitle;
        if (subtitle && subtitle.alpha > 0 && subtitle.text) DrawSubtitle(ctx, subtitle, w, h, bar);
    } finally {
        ctx.restore();
    }
}

/**
 * Draws a subtitle cue (see the module comment) above a letterbox bar of `bar` pixels.
 * @param {CanvasRenderingContext2D} ctx @param {NonNullable<SequenceOverlayState["subtitle"]>} subtitle
 * @param {number} width @param {number} height @param {number} [bar=0]
 */
export function DrawSubtitle(ctx, subtitle, width, height, bar = 0) {
    /** @type {Record<string, any>} */
    const style = { ...SUBTITLE_STYLE, ...(subtitle.style ?? {}) };
    const scale = height / 1080;
    const size = Math.max(6, style.size * scale), margin = style.margin * scale;
    const text = subtitle.speaker ? `${subtitle.speaker}: ${subtitle.text}` : subtitle.text;
    /** @type {import("./UIDraw.js").TextStyle} */
    const font = { size, family: style.family, weight: style.weight, align: "center", wrap: false, lineHeight: 1.25 };
    ctx.save();
    try {
        ctx.globalAlpha *= Math.max(0, Math.min(1, subtitle.alpha));
        ctx.font = `${font.weight} ${size}px ${font.family}`;
        const maxWidth = width * 0.8;
        // Lines measured once, for the panel; the text itself is drawn line by line.
        const lines = [];
        for (const paragraph of text.split("\n")) {
            let line = "";
            for (const word of paragraph.split(/ +/)) {
                const candidate = line ? `${line} ${word}` : word;
                if (!line || ctx.measureText(candidate).width <= maxWidth) line = candidate;
                else { lines.push(line); line = word; }
            }
            lines.push(line);
        }
        const lineHeight = size * 1.25;
        const blockWidth = Math.min(maxWidth, Math.max(...lines.map(line => ctx.measureText(line).width)));
        const padX = size * 0.5, padY = size * 0.25;
        const blockHeight = lines.length * lineHeight;
        const top = style.position === "top" ? bar + margin : height - bar - margin - blockHeight;
        FillRound(ctx, width / 2 - blockWidth / 2 - padX, top - padY, blockWidth + 2 * padX, blockHeight + 2 * padY, size * 0.3, style.background);
        lines.forEach((line, index) => {
            const y = top + index * lineHeight;
            if (index === 0 && subtitle.speaker && line.startsWith(`${subtitle.speaker}:`)) {
                // The speaker's name in its own colour, then the rest of the first line.
                const name = `${subtitle.speaker}:`, rest = line.slice(name.length);
                const total = ctx.measureText(line).width, left = width / 2 - total / 2;
                DrawText(ctx, name, { x: left, y }, { ...font, align: "left", baseline: "top", color: style.speakerColor });
                DrawText(ctx, rest, { x: left + ctx.measureText(name).width, y }, { ...font, align: "left", baseline: "top", color: style.color });
            } else DrawText(ctx, line, { x: width / 2, y }, { ...font, baseline: "top", color: style.color });
        });
    } finally {
        ctx.restore();
    }
}

/**
 * What a sequence's overlay tracks show at a time (`SequencePlayer.overlay`).
 * @typedef {Object} SequenceOverlayState
 * @property {number} letterbox - How far the letterbox bars are in (0..1).
 * @property {number} aspect - The aspect ratio the bars crop the frame to.
 * @property {number[]} letterboxColor - Bar colour (RGB 0..1).
 * @property {number} fade - Opacity of the full-screen fade (0..1).
 * @property {number[]} fadeColor - Fade colour (RGB 0..1).
 * @property {{text: string, speaker: string, alpha: number, style: Record<string, any>}|null} subtitle - The caption shown (null: none).
 */
