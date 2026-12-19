/**
 * Exposes configured `ActionManager` values to a composed game entity.
 */
export class ActionInputComponent extends Component {
    constructor({ actions }?: {
        actions?: {};
    });
    actions: {};
    Map(alias: any, actionName: any): this;
    IsDown(aliasOrActionName: any): any;
    IsHeld(aliasOrActionName: any): any;
}
import { Component } from "./Component.js";
