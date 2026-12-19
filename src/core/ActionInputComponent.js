import { Component } from "./Component.js";
import { ActionManager } from "./Input/ActionManager.js";

/**
 * Exposes configured `ActionManager` values to a composed game entity.
 */
export class ActionInputComponent extends Component {
    constructor({ actions = {} } = {}) {
        super();
        this.actions = actions;
    }

    Map(alias, actionName) {
        this.actions[alias] = actionName;
        return this;
    }

    IsDown(aliasOrActionName) {
        const actions = this.owner?.context?.services.get("actions") ?? ActionManager;
        return actions.IsActionDown(this.actions[aliasOrActionName] ?? aliasOrActionName);
    }

    IsHeld(aliasOrActionName) {
        const actions = this.owner?.context?.services.get("actions") ?? ActionManager;
        return actions.IsAction(this.actions[aliasOrActionName] ?? aliasOrActionName);
    }
}
