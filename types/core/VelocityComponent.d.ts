/**
 * Applies velocity, gravity and friction to an owner's 2D position.
 */
export class VelocityComponent extends Component {
    constructor({ vx, vy, gravity, friction, maxSpeedX, maxSpeedY, useFixedUpdate, }?: {
        vx?: number;
        vy?: number;
        gravity?: number;
        friction?: number;
        maxSpeedX?: number;
        maxSpeedY?: number;
        useFixedUpdate?: boolean;
    });
    vx: number;
    vy: number;
    gravity: number;
    friction: number;
    maxSpeedX: number;
    maxSpeedY: number;
    useFixedUpdate: boolean;
    SetVelocity(vx: any, vy: any): this;
    AddImpulse(ix: any, iy: any): this;
    _integrate(dt: any): void;
}
import { Component } from "./Component.js";
