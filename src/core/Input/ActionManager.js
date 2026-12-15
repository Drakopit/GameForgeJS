import { Input } from "./Input.js";
import { GamepadAlias } from "./GamepadAlias.js";

/**
 * Maps game actions to one or more low-level inputs: keyboard keys, mouse buttons,
 * touch contacts, gamepad buttons and gamepad axis directions.
 *
 * Use this layer in gameplay so controls can be configured per game while the
 * `Input` class remains responsible for raw per-frame state.
 *
 * An action's mapping (`config.input.actionMappings[name]`) is either a list of
 * rules, or `{ deadzone, bindings }` when the action has its own deadzone:
 *
 * ```json
 * "actionMappings": {
 *   "JUMP": [{ "device": "keyboard", "input": "Space" }, { "device": "gamepad", "input": "button_0" }],
 *   "MoveLeft": { "deadzone": 0.25, "bindings": [
 *     { "device": "keyboard", "input": "KeyA" },
 *     { "device": "gamepad", "input": { "axis": "LEFT_X", "direction": "negative" } }
 *   ] },
 *   "Fire": [{ "device": "mouse", "input": 0 }, { "device": "touch", "input": 0 }]
 * }
 * ```
 *
 * The deadzone (0 to 1, default {@link ActionManager.DEFAULT_DEADZONE}) is the strength at
 * which the action counts as pressed; with an explicit deadzone, `GetActionValue` also
 * reads zero below it.
 *
 * @example
 * ActionManager.MapAction("JUMP", [
 *     Input.Keyboard("Space"),
 *     Input.GamepadButton("A"),
 * ]);
 * if (ActionManager.IsActionDown("JUMP")) player.Jump();
 */
export class ActionManager {
    /** Pressed threshold of an action without its own deadzone. */
    static DEFAULT_DEADZONE = 0.5;
    static mappings = {};
    static input = Input;

    /**
     * Replaces all mappings using values loaded from a game config.
     * @param {Object} configMappings - Map of action names to rule lists or `{ deadzone, bindings }`.
     * @returns {void}
     */
    static LoadMappings(configMappings) {
        this.mappings = configMappings || {};
    }

    /**
     * Assigns rules for one action.
     * @param {string} actionName - Game-defined action name.
     * @param {Object[]} [rules=[]] - Rules produced by `this.input.Keyboard`, `MouseButton`, `TouchContact` or gamepad helpers.
     * @param {{deadzone?: number}} [options] - Optional per-action deadzone (0 to 1).
     * @returns {typeof ActionManager} This action manager class.
     */
    static MapAction(actionName, rules = [], { deadzone } = {}) {
        this.mappings[actionName] = Number.isFinite(deadzone) ? { deadzone, bindings: rules } : rules;
        return this;
    }

    /**
     * Tests whether any mapped input was pressed this frame.
     * @param {string} actionName - Game-defined action.
     * @returns {boolean} Whether the action went down.
     */
    static IsActionDown(actionName) {
        const deadzone = this.GetDeadzone(actionName);
        return this.GetRules(actionName).some(rule => {
            if (rule.device === "keyboard") return this.input.GetKeyDown(rule.input);
            if (rule.device === "mouse") return this.input.GetMouseButtonDown?.(rule.input) ?? false;
            if (rule.device === "touch") return this.input.GetTouchDown?.(rule.input) ?? false;
            if (rule.device === "gamepad") return this.IsGamepadInputDown(rule.input, rule.padIndex, deadzone);
            return false;
        });
    }

    /**
     * Tests whether any mapped input was released this frame.
     * @param {string} actionName - Game-defined action.
     * @returns {boolean} Whether the action went up.
     */
    static IsActionUp(actionName) {
        const deadzone = this.GetDeadzone(actionName);
        return this.GetRules(actionName).some(rule => {
            if (rule.device === "keyboard") return this.input.GetKeyUp(rule.input);
            if (rule.device === "mouse") return this.input.GetMouseButtonUp?.(rule.input) ?? false;
            if (rule.device === "touch") return this.input.GetTouchUp?.(rule.input) ?? false;
            if (rule.device === "gamepad") return this.IsGamepadInputUp(rule.input, rule.padIndex, deadzone);
            return false;
        });
    }

    /**
     * Tests whether an action's strength reaches its deadzone.
     * @param {string} actionName - Game-defined action.
     * @returns {boolean} Whether the action is held.
     */
    static IsAction(actionName) {
        const value = this.GetRawActionValue(actionName);
        return value > 0 && value >= this.GetDeadzone(actionName);
    }

    /**
     * Reads the greatest mapped input strength, retaining analog axis intensity.
     * With an explicit per-action deadzone, strengths below it read zero.
     * @param {string} actionName - Game-defined action.
     * @returns {number} Action value from zero to one.
     */
    static GetActionValue(actionName) {
        const value = this.GetRawActionValue(actionName);
        const deadzone = this.GetExplicitDeadzone(actionName);
        return deadzone !== null && value < deadzone ? 0 : value;
    }

    /**
     * The greatest mapped input strength, without the action's deadzone.
     * @param {string} actionName - Game-defined action.
     * @returns {number} Value from zero to one.
     */
    static GetRawActionValue(actionName) {
        let value = 0;

        this.GetRules(actionName).forEach(rule => {
            if (rule.device === "keyboard" && this.input.GetKey(rule.input)) value = 1;
            if (rule.device === "mouse" && this.input.GetMouseButton?.(rule.input)) value = 1;
            if (rule.device === "touch" && this.input.GetTouch?.(rule.input)) value = 1;
            if (rule.device === "gamepad") {
                value = Math.max(value, this.GetGamepadInputValue(rule.input, rule.padIndex));
            }
        });

        return value;
    }

    /**
     * The action's pressed threshold: its own deadzone, else {@link ActionManager.DEFAULT_DEADZONE}.
     * @param {string} actionName - Game-defined action.
     * @returns {number} Deadzone from zero to one.
     */
    static GetDeadzone(actionName) {
        return this.GetExplicitDeadzone(actionName) ?? this.DEFAULT_DEADZONE;
    }

    /** The deadzone the action's mapping sets, clamped to 0..1, or null. */
    static GetExplicitDeadzone(actionName) {
        const deadzone = this.mappings[actionName]?.deadzone;
        return typeof deadzone === "number" && Number.isFinite(deadzone) ? Math.min(1, Math.max(0, deadzone)) : null;
    }

    static IsGamepadInputDown(input, padIndex = null, threshold = this.DEFAULT_DEADZONE) {
        const resolved = this.ResolveGamepadInput(input);
        return this.GetPadIndices(padIndex).some(index => {
            if (this.input.GetGamepadButtonDown(index, resolved)) return true;
            return this.input.GetGamepadAxisDown(index, resolved, threshold);
        });
    }

    static IsGamepadInputUp(input, padIndex = null, threshold = this.DEFAULT_DEADZONE) {
        const resolved = this.ResolveGamepadInput(input);
        return this.GetPadIndices(padIndex).some(index => {
            if (this.input.GetGamepadButtonUp(index, resolved)) return true;
            return this.input.GetGamepadAxisUp(index, resolved, threshold);
        });
    }

    static GetGamepadInputValue(input, padIndex = null) {
        const resolved = this.ResolveGamepadInput(input);
        const buttonIndex = GamepadAlias.ResolveButtonIndex(resolved, this.input.GamepadAliasOptions());
        const axis = GamepadAlias.ResolveAxis(resolved, this.input.GamepadAliasOptions());
        let value = 0;

        this.GetPadIndices(padIndex).forEach(index => {
            if (buttonIndex !== null && this.input.GetGamepadButton(index, buttonIndex)) {
                value = 1;
            }

            if (axis) {
                const axisValue = this.input.GetGamepadAxis(index, axis.index);
                const directionalValue = axis.direction === "positive" ? axisValue : -axisValue;
                value = Math.max(value, Math.max(0, directionalValue));
            }
        });

        return value;
    }

    /**
     * The action's rules, from a rule list or a `{ deadzone, bindings }` mapping.
     * @param {string} actionName - Game-defined action.
     * @returns {Object[]} Input rules.
     */
    static GetRules(actionName) {
        const mapping = this.mappings[actionName];
        if (Array.isArray(mapping)) return mapping;
        return Array.isArray(mapping?.bindings) ? mapping.bindings : [];
    }

    static GetPadIndices(padIndex = null) {
        return Number.isInteger(padIndex) ? [padIndex] : this.input.GetConnectedGamepadIndices();
    }

    static ResolveGamepadInput(input) {
        return GamepadAlias.Resolve(input, this.input.GamepadAliasOptions());
    }
}
