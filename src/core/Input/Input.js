import { GamePad } from "./Gamepad.js";
import { GamepadAlias } from "./GamepadAlias.js";
import { Mouse } from "./Mouse.js";
import { Touch } from "./Touch.js";
import { Engine } from "../Engine.js";
import { Config } from "../Config.js";
import { InputPresentation } from './InputPresentation.js';

/**
 * @doc Class Input
 * @namespace Input
 * @class Input
 * @author Patrick Faustino Camello
 * @summary Manages per-frame keyboard, mouse, touch and polled gamepad input.
 * @description Gamepad state is polled during the engine update so controllers
 *              already available to the browser are detected without reconnecting.
 * @Date 26/07/2024
 * @example
 * import { Input } from "./Input.js";
 * if (Input.GetKey("ArrowUp")) {
 *     // Execute some action
 * }
 * @returns {Object}
 */
export class Input {
    /** @type {Input | null} */
    static instance = null;

    static Initialize() {
        if (!Input.instance) {
            Input.instance = new Input();
        }
        return Input.instance;
    }

    constructor({ shared = true, target = globalThis.window, events = Engine.events } = {}) {
        if (shared && Input.instance) return Input.instance;
        this.target = target;

        this.keys = {};
        this.keysDown = {};
        this.keysUp = {};
        this.pendingKeysDown = {};
        this.pendingKeysUp = {};

        this.keyDownHandler = this.keyDownHandler.bind(this);
        this.keyUpHandler = this.keyUpHandler.bind(this);
        this.blurHandler = () => Input.ClearKeyboard.call({ instance: this });

        target?.addEventListener("keydown", this.keyDownHandler);
        target?.addEventListener("keyup", this.keyUpHandler);
        target?.addEventListener("blur", this.blurHandler);

        this.mouse = new Mouse({ shared, target });
        this.touch = new Touch({ shared, target });
        this.gamepad = new GamePad({ shared, target });
        this.presentation = new InputPresentation(this);

        const scoped = { instance: this };
        this.unsubscribe = [
            events.on("PreUpdate", () => Input.Update.call(scoped)),
            events.on("PostUpdate", () => Input.LateUpdate.call(scoped)),
        ];

        if (shared) Input.instance = this;
    }

    Dispose() {
        this.target?.removeEventListener("keydown", this.keyDownHandler);
        this.target?.removeEventListener("keyup", this.keyUpHandler);
        this.target?.removeEventListener("blur", this.blurHandler);
        this.unsubscribe.forEach(unsubscribe => unsubscribe());
        this.unsubscribe = [];
        this.mouse.Dispose(); this.touch.Dispose(); this.gamepad.Dispose();
        this.keys = {}; this.keysDown = {}; this.keysUp = {};
        this.pendingKeysDown = {}; this.pendingKeysUp = {};
        if (Input.instance === this) Input.instance = null;
    }

    /** Isolated facade retaining the established input method names. */
    static CreateScoped({ config = {}, ...options } = {}) {
        const instance = new Input({ ...options, shared: false });
        return class ScopedInput extends Input {
            static instance = instance;
            static config = config;
        };
    }

    /**
     * @description Polls input at the beginning of an engine frame.
     */
    static Update() {
        if (!this.instance) return;
        this.instance.keysDown = this.instance.pendingKeysDown;
        this.instance.keysUp = this.instance.pendingKeysUp;
        this.instance.pendingKeysDown = {};
        this.instance.pendingKeysUp = {};
        this.instance.gamepad.Update();
        this.instance.touch.Update();
        this.instance.presentation.Update();
    }

    /**
     * @description Clears transient input state at the end of an engine frame.
     */
    static LateUpdate() {
        if (!this.instance) return;
        this.instance.gamepad.LateUpdate();
        this.instance.touch.ClearFrameData();
        // Se implementou o ClearFrameData no Mouse.js
        if (typeof this.instance.mouse.ClearFrameData === "function") {
            this.instance.mouse.ClearFrameData();
        }
    }

    /** Release keyboard intent when focus moves into an engine-owned text editor. */
    static ClearKeyboard() {
        if (!this.instance) return;
        this.instance.keys = {};
        this.instance.keysDown = {};
        this.instance.keysUp = {};
        this.instance.pendingKeysDown = {};
        this.instance.pendingKeysUp = {};
    }

    keyDownHandler(event) {
        const code = KeyEventCode(event);
        if (!code) return;
        if (!this.keys[code]) {
            this.pendingKeysDown[code] = true;
        }
        this.keys[code] = true;
    }

    keyUpHandler(event) {
        const code = KeyEventCode(event);
        if (!code) return;
        this.keys[code] = false;
        this.pendingKeysUp[code] = true;
    }

    /**
     * @doc Method
     * @description Check if a key is currently pressed
     * @param {string} key - The key code (e.g., "ArrowUp", "KeyA")
     * @returns {boolean} - True if the key is pressed, false otherwise
     * @example
     * if (Input.GetKey("ArrowUp")) { // Check if the "ArrowUp" key is pressed
     *     // Do something
     * }
     */
    static GetKey(key) {
        return this.instance?.keys[key] === true;
    }

    /**
     * @doc Method
     * @description Check if a key was pressed in the current frame
     * @param {string} key - The key code (e.g., "ArrowUp", "KeyA")
     * @returns {boolean} - True if the key was pressed in the current frame, false otherwise
     * @example
     * if (Input.GetKeyDown("ArrowUp")) { // Check if the "ArrowUp" key was pressed in the current frame
     *     // Do something
     * }
     */
    static GetKeyDown(key) {
        return this.instance?.keysDown[key] === true;
    }

    /**
     * @doc Method
     * @description Check if a key was released in the current frame
     * @param {string} key - The key code (e.g., "ArrowUp", "KeyA")
     * @returns {boolean} - True if the key was released in the current frame, false otherwise
     * @example
     * if (Input.GetKeyUp("ArrowUp")) { // Check if the "ArrowUp" key was released in the current frame
     *     // Do something
     * }
     */
    static GetKeyUp(key) {
        return this.instance?.keysUp[key] === true;
    }

    /**
     * Tests whether a browser gamepad is currently available.
     * @param {number} [padIndex=0] - Browser gamepad slot.
     * @returns {boolean} Whether that pad is connected.
     */
    static IsGamepadConnected(padIndex = 0) {
        return this.instance?.gamepad?.IsConnected(padIndex) ?? false;
    }

    /**
     * Returns all currently connected browser gamepad slots.
     * @returns {number[]} Connected gamepad indices.
     */
    static GetConnectedGamepadIndices() {
        return this.instance?.gamepad?.GetConnectedIndices() ?? [];
    }

    /**
     * Reads a held gamepad button using a configured alias or browser index token.
     * @param {number} [padIndex=0] - Browser gamepad slot.
     * @param {string|number} input - Alias such as `A` or `DPAD_LEFT`.
     * @returns {boolean} Whether the button is held.
     */
    static GetGamepadButton(padIndex = 0, input) {
        const buttonIndex = GamepadAlias.ResolveButtonIndex(input, this.GamepadAliasOptions());
        return buttonIndex !== null && (this.instance?.gamepad?.GetButton(buttonIndex, padIndex) ?? false);
    }

    /**
     * Reads a gamepad button press occurring in the current frame.
     * @param {number} [padIndex=0] - Browser gamepad slot.
     * @param {string|number} input - Configured alias or button index.
     * @returns {boolean} Whether the button went down.
     */
    static GetGamepadButtonDown(padIndex = 0, input) {
        const buttonIndex = GamepadAlias.ResolveButtonIndex(input, this.GamepadAliasOptions());
        return buttonIndex !== null && (this.instance?.gamepad?.GetButtonDown(buttonIndex, padIndex) ?? false);
    }

    /**
     * Reads a gamepad button release occurring in the current frame.
     * @param {number} [padIndex=0] - Browser gamepad slot.
     * @param {string|number} input - Configured alias or button index.
     * @returns {boolean} Whether the button went up.
     */
    static GetGamepadButtonUp(padIndex = 0, input) {
        const buttonIndex = GamepadAlias.ResolveButtonIndex(input, this.GamepadAliasOptions());
        return buttonIndex !== null && (this.instance?.gamepad?.GetButtonUp(buttonIndex, padIndex) ?? false);
    }

    /**
     * Reads an analog axis using an alias such as `LeftX`.
     * @param {number} [padIndex=0] - Browser gamepad slot.
     * @param {string|number} input - Configured axis alias or index.
     * @returns {number} Axis value from -1 to 1, or zero if unavailable.
     */
    static GetGamepadAxis(padIndex = 0, input) {
        const axisIndex = GamepadAlias.ResolveAxisIndex(input, this.GamepadAliasOptions());
        return axisIndex === null ? 0 : (this.instance?.gamepad?.GetAxis(axisIndex, padIndex) ?? 0);
    }

    static GetGamepadAxisDown(padIndex = 0, input, threshold = 0.5) {
        const axis = GamepadAlias.ResolveAxis(input, this.GamepadAliasOptions());
        return Boolean(axis) && (this.instance?.gamepad?.GetAxisDown(
            axis.index,
            axis.direction,
            padIndex,
            threshold,
        ) ?? false);
    }

    static GetGamepadAxisUp(padIndex = 0, input, threshold = 0.5) {
        const axis = GamepadAlias.ResolveAxis(input, this.GamepadAliasOptions());
        return Boolean(axis) && (this.instance?.gamepad?.GetAxisUp(
            axis.index,
            axis.direction,
            padIndex,
            threshold,
        ) ?? false);
    }

    /**
     * Reads a held mouse button (`0`/`"left"`, `1`/`"middle"`, `2`/`"right"`, `3`/`"back"`, `4`/`"forward"`).
     * @param {number|string} button - `MouseEvent.button` index or name.
     * @returns {boolean} Whether the button is held.
     */
    static GetMouseButton(button) {
        const index = MouseButtonIndex(button);
        return index !== null && this.instance?.mouse?.buttons?.[index] === true;
    }

    /**
     * Reads a mouse button press occurring in the current frame.
     * @param {number|string} button - `MouseEvent.button` index or name.
     * @returns {boolean} Whether the button went down.
     */
    static GetMouseButtonDown(button) {
        const index = MouseButtonIndex(button);
        return index !== null && this.instance?.mouse?.buttonsDown?.[index] === true;
    }

    /**
     * Reads a mouse button release occurring in the current frame.
     * @param {number|string} button - `MouseEvent.button` index or name.
     * @returns {boolean} Whether the button went up.
     */
    static GetMouseButtonUp(button) {
        const index = MouseButtonIndex(button);
        return index !== null && this.instance?.mouse?.buttonsUp?.[index] === true;
    }

    /**
     * Whether at least `index + 1` fingers touch the target (index 0: any touch).
     * @param {number} [index=0] - Finger slot: 0 the first finger, 1 the second...
     * @returns {boolean} Whether that finger is down.
     */
    static GetTouch(index = 0) {
        return (this.instance?.touch?.contacts?.size ?? 0) > TouchIndex(index);
    }

    /**
     * Whether the `index`-th finger touched down this frame.
     * @param {number} [index=0] - Finger slot.
     * @returns {boolean} Whether that finger went down.
     */
    static GetTouchDown(index = 0) {
        const { before, peak } = TouchCounts(this.instance?.touch);
        const slot = TouchIndex(index);
        return before <= slot && peak > slot;
    }

    /**
     * Whether the `index`-th finger lifted this frame.
     * @param {number} [index=0] - Finger slot.
     * @returns {boolean} Whether that finger went up.
     */
    static GetTouchUp(index = 0) {
        const { active, peak } = TouchCounts(this.instance?.touch);
        const slot = TouchIndex(index);
        return active <= slot && peak > slot;
    }

    /**
     * Builds an action mapping rule for a mouse button.
     * @param {number|string} [input=0] - `MouseEvent.button` index or `"left"`/`"middle"`/`"right"`.
     * @returns {Object} Action mapping rule.
     */
    static MouseButton(input = 0) {
        return { device: "mouse", input };
    }

    /**
     * Builds an action mapping rule for a touch contact.
     * @param {number} [input=0] - Finger slot: 0 any touch, 1 a second finger...
     * @returns {Object} Action mapping rule.
     */
    static TouchContact(input = 0) {
        return { device: "touch", input };
    }

    /**
     * Builds an action mapping rule for keyboard input.
     * @param {string} input - Keyboard event code.
     * @returns {Object} Action mapping rule.
     */
    static Keyboard(input) {
        return { device: "keyboard", input };
    }

    /**
     * Builds an action mapping rule for a gamepad button.
     * @param {string|number} input - Gamepad button alias or index.
     * @param {number|null} [padIndex=null] - Optional fixed gamepad slot.
     * @returns {Object} Action mapping rule.
     */
    static GamepadButton(input, padIndex = null) {
        return {
            device: "gamepad",
            input,
            ...(Number.isInteger(padIndex) ? { padIndex } : {}),
        };
    }

    /**
     * Builds an action mapping rule for one direction of an analog axis.
     * @param {string|number} input - Gamepad axis alias or index.
     * @param {string|number} [direction="positive"] - Positive/negative direction or sign.
     * @param {number|null} [padIndex=null] - Optional fixed gamepad slot.
     * @returns {Object} Action mapping rule.
     */
    static GamepadAxis(input, direction = "positive", padIndex = null) {
        return {
            device: "gamepad",
            input: { axis: input, direction: GamepadAlias.NormalizeDirection(direction) },
            ...(Number.isInteger(padIndex) ? { padIndex } : {}),
        };
    }

    static GamepadAliasOptions() {
        return {
            profile: (this.config ?? Config.data)?.input?.gamepadProfile,
            aliases: (this.config ?? Config.data)?.input?.gamepadAliases,
        };
    }
}

const MouseButtonNames = Object.freeze({ left: 0, middle: 1, right: 2, back: 3, forward: 4 });

/** `MouseEvent.button` index of a mouse rule input (index or name), or null. */
function MouseButtonIndex(button) {
    if (Number.isInteger(button) && button >= 0) return button;
    if (typeof button !== "string") return null;
    const name = button.trim().toLowerCase();
    if (/^\d+$/.test(name)) return Number(name);
    return MouseButtonNames[name] ?? null;
}

/** Fingers down now, before this frame, and at most during it (a tap within one frame counts). */
function TouchCounts(touch) {
    const active = touch?.contacts?.size ?? 0;
    const started = touch?.started?.length ?? 0, ended = touch?.ended?.length ?? 0;
    const before = Math.max(0, active + ended - started);
    return { active, before, peak: Math.max(active, before + started) };
}

/** A touch rule's finger slot (non-negative integer, default 0). */
function TouchIndex(index) {
    const value = Number(index ?? 0);
    return Number.isInteger(value) && value >= 0 ? value : 0;
}

/** `event.key` values whose physical code is fixed on US-style layouts (used when `event.code` is empty). */
const KeyCodesByKey = Object.freeze({
    ' ': 'Space', Enter: 'Enter', Escape: 'Escape', Esc: 'Escape', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
    ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight',
    Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight',
    Shift: 'ShiftLeft', Control: 'ControlLeft', Alt: 'AltLeft', Meta: 'MetaLeft', Home: 'Home', End: 'End',
    PageUp: 'PageUp', PageDown: 'PageDown',
    '[': 'BracketLeft', '{': 'BracketLeft', ']': 'BracketRight', '}': 'BracketRight',
    '-': 'Minus', _: 'Minus', '=': 'Equal', '+': 'Equal', ';': 'Semicolon', ':': 'Semicolon',
    "'": 'Quote', '"': 'Quote', ',': 'Comma', '<': 'Comma', '.': 'Period', '>': 'Period',
    '/': 'Slash', '?': 'Slash', '\\': 'Backslash', '|': 'Backslash', '`': 'Backquote', '~': 'Backquote',
});

/**
 * The code an action binding matches for a keyboard event: `event.code` (the physical key) when
 * the browser sends one, otherwise one derived from `event.key` (synthetic events, some virtual
 * keyboards and remote-desktop clients leave `code` empty). Returns '' when neither names a key.
 * @param {{code?: string, key?: string}} event
 * @returns {string}
 */
export function KeyEventCode(event) {
    if (event?.code) return event.code;
    const key = event?.key;
    if (typeof key !== 'string' || !key || key === 'Unidentified') return '';
    if (KeyCodesByKey[key]) return KeyCodesByKey[key];
    if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
    if (/^[0-9]$/.test(key)) return `Digit${key}`;
    if (/^F([1-9]|1[0-2])$/.test(key)) return key;
    return '';
}
