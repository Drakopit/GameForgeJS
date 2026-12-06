import { Vector2D } from "../Math/Vector2D.js";
import { LogicalSize } from '../Window/PixelRatio.js';

/**
 * @doc Class Mouse
 * @namespace Input
 * @class Mouse
 * @author Patrick Faustino Camello
 * @summary Manages mouse input for the game framework.
 * @Date 15/05/2019
 * @example
 * const mouse = new Mouse();
 * if (mouse.isClickDown(rect)) {
 *     // Execute some action when mouse is clicked inside the rectangle
 * }
 * @returns {Object}
 */
export class Mouse {
    constructor({ shared = true, target = globalThis.window } = {}) {
        if (shared && Mouse.instance) return Mouse.instance;
        this.target = target;
        this.position = new Vector2D(0, 0);
        this.clickPosition = new Vector2D(0, 0);
        this.releasePosition = new Vector2D(0, 0);

        /** @type {Record<number, boolean>} */ this.buttons = {};
        /** @type {Record<number, boolean>} */ this.buttonsDown = {};
        /** @type {Record<number, boolean>} */ this.buttonsUp = {};

        this.mouseMoveHandler = this.mouseMoveHandler.bind(this);
        this.mouseDownHandler = this.mouseDownHandler.bind(this);
        this.mouseUpHandler = this.mouseUpHandler.bind(this);
        this.releaseAll = this.releaseAll.bind(this);

        target?.addEventListener('mousemove', this.mouseMoveHandler);
        target?.addEventListener('mousedown', this.mouseDownHandler);
        target?.addEventListener('mouseup', this.mouseUpHandler);
        // A release outside the window (or a focus change mid-press) never sends mouseup here.
        target?.addEventListener('blur', this.releaseAll);

        if (shared) Mouse.instance = this;
    }

    Dispose() {
        this.target?.removeEventListener('mousemove', this.mouseMoveHandler);
        this.target?.removeEventListener('mousedown', this.mouseDownHandler);
        this.target?.removeEventListener('mouseup', this.mouseUpHandler);
        this.target?.removeEventListener('blur', this.releaseAll);
        if (Mouse.instance === this) Mouse.instance = null;
    }

    /**
     * @doc Method
     * @description Handles the mouse move event and updates the current position.
     * @param {MouseEvent} event - The mouse move event
     * @example
     * // Automatically handled by the class
     */
    mouseMoveHandler(event) {
        if (event.sourceCapabilities?.firesTouchEvents) return;
        this.position.x = event.clientX;
        this.position.y = event.clientY;
    }

    /**
     * @doc Method
     * @description Handles the mouse down event and updates the click position.
     * @param {MouseEvent} event - The mouse down event
     * @example
     * // Automatically handled by the class
     */
    mouseDownHandler(event) {
        // Touch owns this gesture; compatibility mouse events must not select a
        // second menu/scene after the original touch has already navigated.
        if (event.sourceCapabilities?.firesTouchEvents) return;
        this.clickPosition.x = event.clientX;
        this.clickPosition.y = event.clientY;
        // The press is where the pointer is now, even without a mousemove first (a tap on a
        // pen or trackpad, the first click after load, automation).
        this.position.x = event.clientX;
        this.position.y = event.clientY;

        // Every mousedown is a new press (0 = left, 1 = middle, 2 = right). Gating it on the held
        // state dropped clicks whenever a mouseup was lost (released outside the window).
        this.buttonsDown[event.button] = true;
        this.buttons[event.button] = true;
    }

    /**
     * @doc Method
     * @description Handles the mouse up event and updates the release position.
     * @param {MouseEvent} event - The mouse up event
     * @example
     * // Automatically handled by the class
     */
    mouseUpHandler(event) {
        if (event.sourceCapabilities?.firesTouchEvents) return;
        this.releasePosition.x = event.clientX;
        this.releasePosition.y = event.clientY;
        this.position.x = event.clientX;
        this.position.y = event.clientY;

        this.buttons[event.button] = false;
        this.buttonsUp[event.button] = true;
    }

    /**
     * @doc Method
     * @description Gets the current absolute mouse position.
     * @returns {Vector2D} - The current mouse position
     * @example
     * const position = mouse.getPositionAbsolute();
     * console.log(position.x, position.y);
     */
    getPositionAbsolute() {
        return this.position;
    }

    /**
     * @doc Method
     * @description Gets the relative mouse position within a specified element.
     * @param {HTMLElement} element - The HTML element to calculate the relative position against
     * @returns {Vector2D} - The relative mouse position
     * @example
     * const relativePosition = mouse.getPositionRelative(element);
     * console.log(relativePosition.x, relativePosition.y);
     */
    getPositionRelative(element) {
        const rect = element.getBoundingClientRect();
        const size = LogicalSize(element);
        const scaleX = size.width && rect.width ? size.width / rect.width : 1;
        const scaleY = size.height && rect.height ? size.height / rect.height : 1;

        return new Vector2D(
            (this.position.x - rect.left) * scaleX,
            (this.position.y - rect.top) * scaleY
        );
    }

    /**
     * @doc Method
     * @description Gets the mouse position at the time of the last click down.
     * @returns {Vector2D} - The position of the last mouse click down
     * @example
     * const clickPosition = mouse.getPositionClickDown();
     * console.log(clickPosition.x, clickPosition.y);
     */
    getPositionClickDown() {
        return this.clickPosition;
    }

    /**
     * @doc Method
     * @description Gets the mouse position at the time of the last click release.
     * @returns {Vector2D} - The position of the last mouse click release
     * @example
     * const releasePosition = mouse.getPositionClickRelease();
     * console.log(releasePosition.x, releasePosition.y);
     */
    getPositionClickRelease() {
        return this.releasePosition;
    }

    /**
     * @doc Method
     * @description Checks if the mouse was clicked down within a specified rectangle.
     * @param {Rectangle} rect - The rectangle to check against
     * @returns {boolean} - True if the mouse click was inside the rectangle, false otherwise
     * @example
     * if (mouse.isClickDown(rect)) {
     *     // Execute some action when mouse is clicked inside the rectangle
     * }
     */
    isClickDown(rect) {
        return this.isColliding(this.clickPosition, rect);
    }

    /**
     * @doc Method
     * @description Checks if the mouse was released within a specified rectangle.
     * @param {Rectangle} rect - The rectangle to check against
     * @returns {boolean} - True if the mouse release was inside the rectangle, false otherwise
     * @example
     * if (mouse.isClickRelease(rect)) {
     *     // Execute some action when mouse is released inside the rectangle
     * }
     */
    isClickRelease(rect) {
        return this.isColliding(this.releasePosition, rect);
    }

    /**
     * @doc Method
     * @description Checks if a point is colliding with a rectangle.
     * @param {Vector2D} point - The point to check
     * @param {Rectangle} rect - The rectangle to check against
     * @returns {boolean} - True if the point is inside the rectangle, false otherwise
     * @example
     * const isColliding = mouse.isColliding(new Vector2D(10, 10), rect);
     * console.log(isColliding);
     */
    isColliding(point, rect) {
        return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
    }

    /** Releases every held button (window blur: their mouseup will not arrive). */
    releaseAll() {
        for (const button of Object.keys(this.buttons)) {
            if (this.buttons[button]) this.buttonsUp[button] = true;
            this.buttons[button] = false;
        }
    }

    // Limpa os estados de 'Down' e 'Up' a cada frame (chamado pelo Input Manager)
    ClearFrameData() {
        this.buttonsDown = {};
        this.buttonsUp = {};
    }
}
