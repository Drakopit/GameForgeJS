/**
 * @doc Class Screen
 * @namespace Window
 * @class Screen
 * @author Patrick Faustino Camello
 * @summary That class was made, to compose the GameForgeJS framework.
 * @Date 15/05/2019
 * @example
 *  var screen = new Screen(0, 320, 240);
 * @returns {Object}
 */

import { Vector2D } from "../../core/Math/Vector2D.js";
import { GameViewport } from "../../core/Window/GameViewport.js";
import { CanvasRatio } from "../../core/Window/PixelRatio.js";

export const PIXELATED_RENDERING = true; // Ativa o modo pixelado para gráficos 2D

/**
 * Creates and owns a two-dimensional gameplay canvas and draw context.
 *
 * @param {string} id - Canvas element identifier.
 * @param {number} [width] - Logical canvas width.
 * @param {number} [height] - Logical canvas height.
 */
export class Screen {
    /** @param {string} id @param {number} [width] @param {number} [height] @param {{config?: object, parent?: HTMLElement | null}} [options] */
    constructor(id, width, height, { config, parent = null } = {}) {
        this.id = id;
        this.config = config;
        this.parent = parent;
        this.width = width ?? window.innerWidth;
        this.height = height ?? window.innerHeight;
        this.ratio = this.width / this.height;
        this.clientWidth = window.innerWidth;
        this.clientHeight = window.innerHeight;
        this.x = 0; this.y = 0;
        /** Backing-store pixels per logical unit (see `Resize`); 1 draws one pixel per unit. */
        this.pixelRatio = 1;

        // Inicializa a tela
        this.Init(this.id);
    }

    /**
     * @doc Method
     * @description Get canvas of the screen
     * @example
     *  var newCanvas = screen.Canvas();
     * @returns canvas
     */
    get Canvas() { return this.canvas; }

    /**
     * @doc Method
     * @description Set new canvas
     * @example
     * var canvas = document.getElementById("canvasName")
     *  screen.Canvas(canvas)
     */
    set Canvas(canvas) { this.canvas = canvas; }

    /**
     * @doc Method
     * @description Get context of the screen
     * @example
     *  var newContext = screen.Context();
     * @returns context
     */
    get Context() { return this.context; }

    /**
     * @doc Method
     * @description Set new context
     * @example
     *  var context = document.getElementById("canvasName").getContext("typeContext");
     *  screen.Context(context);
     */
    set Context(context) { this.context = context; }

    /**
     * @doc Method
     * @description Get screen id
     * @example
     *  var id = screen.ScreenId();
     * @returns number
     */
    get ScreenId() { return this.id; }

    /**
     * @doc Method
     * @description Initialize scene
     * @param {canvas} canvas
     * @param {context} context
     * @example
     *  var canvas = document.getElementById("canvasName");
     *  var context= canvas.getContext('2d');
     *  screen.Init(canvas, context);
     */
    Init(screenName) {
        this.canvas = document.createElement("canvas");
        (this.parent ?? document.body).appendChild(this.canvas);
        this.canvas.setAttribute("id", screenName);
        this.canvas.tabIndex = 0;
        this.canvas.setAttribute("width", this.width);
        this.canvas.setAttribute("height", this.height);
        this.context = this.canvas.getContext("2d");
        if (this.config?.screen?.pixelArt ?? PIXELATED_RENDERING) {
            // Desliga a suavização no contexto 2D
            this.context.imageSmoothingEnabled = false;
            // Garante que o CSS não vai embaçar a imagem se o canvas for redimensionado
            this.canvas.style.imageRendering = "pixelated";
        }
        GameViewport.Apply(this.canvas, GameViewport.IsFullScreen(this.config), this.config);
    }

    /**
     * @doc Method
     * @description return canvas width
     * @example
     *  var width = screen.Width();
     * @returns number
     */
    get Width() { return Math.round(this.canvas.width / CanvasRatio(this.canvas)); }

    /** Logical units per displayed CSS pixel, for readable HUD sizing. */
    get DisplayScale() {
        const width = this.canvas.getBoundingClientRect().width;
        return width > 0 ? this.Width / width : 1;
    }

    /** Enable keyboard focus on this game surface. */
    Focus() {
        this.canvas.tabIndex = 0;
        this.canvas.focus();
    }

    /**
     * @doc Method
     * @description returns canvas height
     * @example
     *  var width = screen.Height();
     * @returns number
     */
    get Height() { return Math.round(this.canvas.height / CanvasRatio(this.canvas)); }

    /**
     * @doc Method
     * @description Return size screen
     * @example
     * var size = screen.GetSize();
     * @returns Vector2D
     */
    GetSize() {
        return new Vector2D(this.Width, this.Height);
    }

    /**
     * @doc Method
     * @description Return size window browser
     * @example
     * var windowSize = GetwindowSize();
     * @returns Vector2D
     */
    GetwindowSize() {
        return new Vector2D(this.clientWidth, this.clientHeight);
    }

    Refresh() {
        this.Context.clearRect(0, 0, this.Width, this.Height);
    }

    /**
     * @doc Method
     * @param {width} width
     * @param {height} height
     * @param {number} [pixelRatio] - Backing-store pixels per logical unit (default: the current one).
     * @description Resize screen. `Width`, `Height`, drawing and pointer input stay in logical units;
     * at a pixel ratio above 1 the canvas holds that many pixels per unit, so text and lines stay sharp
     * when the canvas is shown larger than its logical size (high-density displays, wide windows).
     * @example
     *  screen.Resize(new Vector2D(640, 480));
     *  screen.Resize(new Vector2D(1440, 810), 2);
     */
    Resize(vector2D, pixelRatio = this.pixelRatio) {
        const { x, y } = vector2D.GetValue();
        const ratio = pixelRatio > 0 ? pixelRatio : 1;
        this.pixelRatio = ratio;
        this.canvas.gameforgeRatio = ratio;
        this.canvas.width = Math.max(1, Math.round(x * ratio));
        this.canvas.height = Math.max(1, Math.round(y * ratio));
        // A resize resets the context: draw in logical units again, with the smoothing the config wants.
        this.context?.setTransform?.(ratio, 0, 0, ratio, 0, 0);
        if (this.context && (this.config?.screen?.pixelArt ?? PIXELATED_RENDERING)) this.context.imageSmoothingEnabled = false;
    }

    FullScreen() {
        GameViewport.Apply(this.canvas, true);
    }

    /**
     * @doc Method
     * @description Get position screen
     * @example
     *  var position = screen.Position();
     * @returns Vector2D
     */
    get Position() { return new Vector2D(this.x, this.y); }
}

Screen.prototype.MDC = function (width, height) {
    return (height == 0) ? width : this.MDC(height, width % height);
};
