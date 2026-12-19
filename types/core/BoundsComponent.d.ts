/**
 * Supplies a reusable AABB for collision tests and pointer selection.
 */
export class BoundsComponent extends Component {
    constructor({ width, height, offsetX, offsetY, solid, syncOwnerSize, }?: {
        width?: any;
        height?: any;
        offsetX?: number;
        offsetY?: number;
        solid?: boolean;
        syncOwnerSize?: boolean;
    });
    width: any;
    height: any;
    offsetX: number;
    offsetY: number;
    solid: boolean;
    syncOwnerSize: boolean;
    hasInitialSize: boolean;
    OnAttach(owner: any): void;
    GetAABB(): {
        x: any;
        y: any;
        width: any;
        height: any;
    };
    ContainsPoint(x: any, y: any): boolean;
    Intersects(other: any): boolean;
}
import { Component } from "./Component.js";
