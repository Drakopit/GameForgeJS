/**
 * An empty overlay state (nothing shown).
 * @returns {SequenceOverlayState}
 */
export function SequenceOverlayState(): SequenceOverlayState;
/**
 * What a sequence's overlay tracks show at a time (`SequencePlayer.overlay`).
 */
export type SequenceOverlayState = {
    /**
     * - How far the letterbox bars are in (0..1).
     */
    letterbox: number;
    /**
     * - The aspect ratio the bars crop the frame to.
     */
    aspect: number;
    /**
     * - Bar colour (RGB 0..1).
     */
    letterboxColor: number[];
    /**
     * - Opacity of the full-screen fade (0..1).
     */
    fade: number;
    /**
     * - Fade colour (RGB 0..1).
     */
    fadeColor: number[];
    /**
     * - The caption shown (null: none).
     */
    subtitle: {
        text: string;
        speaker: string;
        alpha: number;
        style: Record<string, any>;
    } | null;
};
/** Whether an overlay state shows anything. @param {SequenceOverlayState|null|undefined} state */
export function SequenceOverlayVisible(state: SequenceOverlayState | null | undefined): boolean;
/**
 * The height of each letterbox bar (pixels) on a `width` × `height` screen.
 * @param {SequenceOverlayState} state @param {number} width @param {number} height
 */
export function LetterboxBar(state: SequenceOverlayState, width: number, height: number): number;
/**
 * Draws an overlay state on a 2D context, over its whole canvas (device pixels; the context's
 * transform is reset for the drawing and restored), or over `width` × `height` from the origin.
 * @param {CanvasRenderingContext2D} ctx
 * @param {SequenceOverlayState} state
 * @param {{width?: number, height?: number}} [area]
 */
export function DrawSequenceOverlay(ctx: CanvasRenderingContext2D, state: SequenceOverlayState, { width, height }?: {
    width?: number;
    height?: number;
}): void;
/**
 * Draws a subtitle cue (see the module comment) above a letterbox bar of `bar` pixels.
 * @param {CanvasRenderingContext2D} ctx @param {NonNullable<SequenceOverlayState["subtitle"]>} subtitle
 * @param {number} width @param {number} height @param {number} [bar=0]
 */
export function DrawSubtitle(ctx: CanvasRenderingContext2D, subtitle: NonNullable<SequenceOverlayState["subtitle"]>, width: number, height: number, bar?: number): void;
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
export const SUBTITLE_STYLE: Readonly<{
    size: 40;
    color: number[];
    speakerColor: number[];
    background: number[];
    position: "bottom";
    margin: 48;
    family: "system-ui, sans-serif";
    weight: 500;
}>;
