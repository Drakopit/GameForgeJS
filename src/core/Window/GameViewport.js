import { Config } from "../Config.js";
import { Vector2D } from '../Math/Vector2D.js';
import { DisplayRatio } from './PixelRatio.js';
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
    static FitWorld(screen, world, insets = {}, targetX = world.width / 2) {
        const positive = (value, fallback) => Number.isFinite(value) && value > 0 ? value : fallback;
        const left = positive(insets.side, 0), top = positive(insets.top, 0);
        const width = Math.max(1, screen.width - 2 * left);
        const height = Math.max(positive(insets.minHeight, 1), screen.height - top - positive(insets.bottom, 0));
        const fraction = screen.width < insets.compactBelow ? Math.min(1, positive(insets.compactFraction, 1)) : 1;
        const scale = Math.min(width / (world.width * fraction), height / world.height);
        const halfView = Math.min(world.width, width / scale) / 2;
        const center = Math.max(halfView, Math.min(world.width - halfView, targetX));
        return {
            left, top, width, height, scale,
            x: screen.width / 2 - center * scale,
            y: top + (height - world.height * scale) / 2,
        };
    }

    /** Whether the host currently accepts gameplay input. */
    static HasFocus() { return !globalThis.document?.hidden && (globalThis.document?.hasFocus?.() ?? true); }

    /** Listen in logical screen coordinates. Return true to consume a press over a HUD control.
     * @param {{ Canvas: HTMLCanvasElement, Width: number, Height: number }} screen
     * @param {(x: number, y: number) => boolean | void} callback
     * @returns {() => void} Release when the view exits.
     */
    static BindPress(screen, callback) {
        const canvas = screen.Canvas;
        const press = event => {
            const rect = canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const x = (event.clientX - rect.left) * screen.Width / rect.width;
            const y = (event.clientY - rect.top) * screen.Height / rect.height;
            if (callback(x, y) === true) event.stopPropagation();
        };
        canvas.addEventListener("pointerdown", press);
        return () => canvas.removeEventListener("pointerdown", press);
    }

    /**
     * Logical coordinates. A consumed press captures the pointer until release.
     * @param {{Canvas:HTMLCanvasElement,Width:number,Height:number}} screen
     * @param {(type:string, point:{x:number,y:number,id:number,button:number,shift:boolean,alt:boolean,wheel:number})=>boolean|void} handle
     */
    static BindPointer(screen, handle) {
        const canvas = screen.Canvas;
        const events = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel',
            'lostpointercapture', 'pointerleave', 'wheel', 'contextmenu'];
        const captured = new Set();
        const dispatch = event => {
            const rect = canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const id = event.pointerId;
            if (event.type === 'lostpointercapture') captured.delete(id);
            const consumed = handle(event.type, {
                x: (event.clientX - rect.left) * screen.Width / rect.width,
                y: (event.clientY - rect.top) * screen.Height / rect.height,
                id, button: event.button, shift: event.shiftKey, alt: event.altKey,
                wheel: event.deltaY ?? 0,
            });
            if (!consumed) return;
            if (event.type === 'pointerdown' && canvas.setPointerCapture) {
                canvas.setPointerCapture(id);
                captured.add(id);
            }
            event.preventDefault();
            event.stopImmediatePropagation();
        };
        for (const type of events) canvas.addEventListener(type, dispatch, {capture:true, passive:false});
        return () => {
            for (const type of events) canvas.removeEventListener(type, dispatch, true);
            for (const id of captured) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
            captured.clear();
        };
    }

    /** Host accessibility preference, sampled when constructing UI or effects. */
    static PrefersReducedMotion() {
        return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    }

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
    static Bind(screen, { minWidth = 360, maxWidth = 1200, onResize = null, pixelRatio = 1, suppressContextMenu = false } = {}) {
        if (!Number.isFinite(minWidth) || !Number.isFinite(maxWidth) || !(minWidth > 0 && maxWidth >= minWidth)) {
            throw new RangeError('Invalid viewport width limits.');
        }
        const canvas = screen.Canvas;
        this.Apply(canvas, true);
        canvas.style.transform = 'none';
        canvas.style.aspectRatio = 'auto';
        const viewport = window.visualViewport;
        const sides = ['top', 'right', 'bottom', 'left'];
        for (const side of sides)
            canvas.style.setProperty(`--gameforge-safe-${side}`, `env(safe-area-inset-${side}, 0px)`);
        const resize = () => {
            const style = getComputedStyle(canvas);
            const safe = Object.fromEntries(sides.map(side => [side,
                Math.max(0, parseFloat(style.getPropertyValue(`--gameforge-safe-${side}`)) || 0)]));
            const width = Math.max(1, (viewport?.width || window.innerWidth) - safe.left - safe.right);
            const height = Math.max(1, (viewport?.height || window.innerHeight) - safe.top - safe.bottom);
            const logicalWidth = Math.round(Math.max(minWidth, Math.min(maxWidth, width)));
            const logicalHeight = Math.max(1, Math.round(logicalWidth * height / width));
            Object.assign(canvas.style, { inset: 'auto', left: `${(viewport?.offsetLeft || 0) + safe.left}px`,
                top: `${(viewport?.offsetTop || 0) + safe.top}px`, width: `${width}px`, height: `${height}px` });
            const ratio = pixelRatio === 'device' ? DisplayRatio(width, logicalWidth, window.devicePixelRatio || 1)
                : pixelRatio > 0 ? pixelRatio : 1;
            if (canvas.width !== Math.round(logicalWidth * ratio) || canvas.height !== Math.round(logicalHeight * ratio)) {
                screen.Resize(new Vector2D(logicalWidth, logicalHeight), ratio);
                screen.Context.imageSmoothingEnabled = !(screen.config?.screen?.pixelArt ?? true);
            }
            onResize?.();
        };
        const preventMenu = event => event.preventDefault();
        if (suppressContextMenu) canvas.addEventListener("contextmenu", preventMenu);
        window.addEventListener('resize', resize);
        viewport?.addEventListener('resize', resize);
        viewport?.addEventListener('scroll', resize);
        resize();
        return () => {
            if (suppressContextMenu) canvas.removeEventListener("contextmenu", preventMenu);
            window.removeEventListener('resize', resize);
            viewport?.removeEventListener('resize', resize);
            viewport?.removeEventListener('scroll', resize);
        };
    }
    /**
     * Reads the active game's `screen.fullScreen` setting.
     * @returns {boolean} Whether full-window canvas presentation is enabled.
     */
    static IsFullScreen(gameConfig = Config.data) {
        const config = gameConfig?.screen?.fullScreen
            ?? gameConfig?.window?.fullScreen
            ?? false;
        return typeof config === "object"
            ? config.enabled === true
            : config === true;
    }
    /**
     * Styles a game canvas to occupy the browser window responsively.
     * @param {HTMLCanvasElement} canvas - Game canvas element.
     * @param {boolean} [enabled] - Optional setting override.
     * @returns {HTMLCanvasElement} The supplied canvas.
     */
    static Apply(canvas, enabled = this.IsFullScreen(), config = Config.data) {
        const mode = config?.screen?.responsive?.mode;
        if (canvas && mode === 'contain')
            return this.Contain(canvas);
        if (mode === 'adaptive')
            enabled = true;
        if (!canvas || !enabled) {
            return canvas;
        }
        document.body.style.overflow = "hidden";
        document.body.style.width = "100vw";
        document.body.style.height = "100vh";
        canvas.style.position = "fixed";
        canvas.style.inset = "0";
        canvas.style.width = "100vw";
        canvas.style.height = "100vh";
        canvas.style.boxSizing = "border-box";
        canvas.style.border = "0";
        canvas.style.margin = "0";
        return canvas;
    }
    /** CSS follows browser bars/rotation without resizing a fixed-coordinate game world. */
    static Contain(canvas) {
        const ratio = canvas.width / Math.max(1, canvas.height);
        const width = '(100vw - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px))';
        const height = '(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))';
        Object.assign(canvas.style, { position: 'fixed', inset: 'auto',
            left: 'calc(env(safe-area-inset-left, 0px) + ' + width + ' / 2)',
            top: 'calc(env(safe-area-inset-top, 0px) + ' + height + ' / 2)',
            transform: 'translate(-50%, -50%)', width: `min(calc(${width}), calc(${height} * ${ratio}))`,
            height: `min(calc(${height}), calc(${width} * ${1 / ratio}))`, aspectRatio: String(ratio), boxSizing: 'border-box', margin: '0', touchAction: 'none' });
        document.body.style.overflow = 'hidden';
        return canvas;
    }
    /** Keep native WebGL and transparent UI surfaces on the exact same viewport. */
    static Align(source, target) {
        for (const property of ['position', 'left', 'top', 'width', 'height', 'inset', 'transform', 'aspectRatio'])
            target.Canvas.style[property] = source.Canvas.style[property];
    }
}
