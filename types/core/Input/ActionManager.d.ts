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
    static DEFAULT_DEADZONE: number;
    static mappings: {};
    static input: typeof Input;
    /**
     * Replaces all mappings using values loaded from a game config.
     * @param {Object} configMappings - Map of action names to rule lists or `{ deadzone, bindings }`.
     * @returns {void}
     */
    static LoadMappings(configMappings: any): void;
    /**
     * Assigns rules for one action.
     * @param {string} actionName - Game-defined action name.
     * @param {Object[]} [rules=[]] - Rules produced by `this.input.Keyboard`, `MouseButton`, `TouchContact` or gamepad helpers.
     * @param {{deadzone?: number}} [options] - Optional per-action deadzone (0 to 1).
     * @returns {typeof ActionManager} This action manager class.
     */
    static MapAction(actionName: string, rules?: any[], { deadzone }?: {
        deadzone?: number;
    }): typeof ActionManager;
    /**
     * Tests whether any mapped input was pressed this frame.
     * @param {string} actionName - Game-defined action.
     * @returns {boolean} Whether the action went down.
     */
    static IsActionDown(actionName: string): boolean;
    /**
     * Tests whether any mapped input was released this frame.
     * @param {string} actionName - Game-defined action.
     * @returns {boolean} Whether the action went up.
     */
    static IsActionUp(actionName: string): boolean;
    /**
     * Tests whether an action's strength reaches its deadzone.
     * @param {string} actionName - Game-defined action.
     * @returns {boolean} Whether the action is held.
     */
    static IsAction(actionName: string): boolean;
    /**
     * Reads the greatest mapped input strength, retaining analog axis intensity.
     * With an explicit per-action deadzone, strengths below it read zero.
     * @param {string} actionName - Game-defined action.
     * @returns {number} Action value from zero to one.
     */
    static GetActionValue(actionName: string): number;
    /**
     * The greatest mapped input strength, without the action's deadzone.
     * @param {string} actionName - Game-defined action.
     * @returns {number} Value from zero to one.
     */
    static GetRawActionValue(actionName: string): number;
    /**
     * The action's pressed threshold: its own deadzone, else {@link ActionManager.DEFAULT_DEADZONE}.
     * @param {string} actionName - Game-defined action.
     * @returns {number} Deadzone from zero to one.
     */
    static GetDeadzone(actionName: string): number;
    /** The deadzone the action's mapping sets, clamped to 0..1, or null. */
    static GetExplicitDeadzone(actionName: any): number;
    static IsGamepadInputDown(input: any, padIndex?: any, threshold?: number): boolean;
    static IsGamepadInputUp(input: any, padIndex?: any, threshold?: number): boolean;
    static GetGamepadInputValue(input: any, padIndex?: any): number;
    /**
     * The action's rules, from a rule list or a `{ deadzone, bindings }` mapping.
     * @param {string} actionName - Game-defined action.
     * @returns {Object[]} Input rules.
     */
    static GetRules(actionName: string): any[];
    static GetPadIndices(padIndex?: any): any[];
    static ResolveGamepadInput(input: any): any;
}
import { Input } from "./Input.js";
