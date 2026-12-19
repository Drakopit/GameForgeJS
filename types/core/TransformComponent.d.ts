/**
 * Stores 2D position, rotation and scale and can mirror them onto its owner.
 */
export class TransformComponent extends Component {
    constructor({ x, y, rotation, scaleX, scaleY, syncOwner, parent, renderTransform, inheritScale, }?: {
        x?: any;
        y?: any;
        rotation?: number;
        scaleX?: number;
        scaleY?: number;
        syncOwner?: boolean;
        parent?: any;
        renderTransform?: boolean;
        inheritScale?: boolean;
    });
    set x(value: any);
    get x(): any;
    _x: any;
    set y(value: any);
    get y(): any;
    _y: any;
    rotation: number;
    scaleX: number;
    scaleY: number;
    syncOwner: boolean;
    renderTransform: boolean;
    /** True (default): the parent's full transform applies. False: its scale only spaces this node (Mat4.attachRigid). */
    inheritScale: boolean;
    hasInitialPosition: boolean;
    OnAttach(owner: any): void;
    SetPosition(x: any, y: any): this;
    Translate(dx: any, dy: any): this;
    /** Links the local transform to another 2D transform. */
    SetParent(parent?: any): this;
    parent: any;
    GetMatrix(): any;
    /** Adapts legacy drawing at owner.x/y to this node's local transform. */
    DrawWithTransform(context: any, draw: any): void;
    CopyFromOwner(): this;
    ApplyToOwner(): this;
}
import { Component } from "./Component.js";
