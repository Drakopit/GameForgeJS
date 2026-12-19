import { Component } from "./Component.js";
import { MoveOwner } from "./ComponentOwner.js";

/**
 * Applies velocity, gravity and friction to an owner's 2D position.
 */
export class VelocityComponent extends Component {
    constructor({
        vx = 0,
        vy = 0,
        gravity = 0,
        friction = 0,
        maxSpeedX = Infinity,
        maxSpeedY = Infinity,
        useFixedUpdate = false,
    } = {}) {
        super();
        this.vx = vx;
        this.vy = vy;
        this.gravity = gravity;
        this.friction = friction;
        this.maxSpeedX = maxSpeedX;
        this.maxSpeedY = maxSpeedY;
        this.useFixedUpdate = useFixedUpdate;
    }

    SetVelocity(vx, vy) {
        this.vx = vx;
        this.vy = vy;
        return this;
    }

    AddImpulse(ix, iy) {
        this.vx += ix;
        this.vy += iy;
        return this;
    }

    OnUpdate(dt) {
        if (!this.useFixedUpdate) this._integrate(dt);
    }

    OnFixedUpdate(dt) {
        if (this.useFixedUpdate) this._integrate(dt);
    }

    _integrate(dt) {
        if (!this.owner || !dt) return;

        this.vy += this.gravity * dt;
        this.vx = ApplyFriction(this.vx, this.friction, dt);
        this.vy = ApplyFriction(this.vy, this.friction, dt);
        this.vx = Clamp(this.vx, -this.maxSpeedX, this.maxSpeedX);
        this.vy = Clamp(this.vy, -this.maxSpeedY, this.maxSpeedY);

        MoveOwner(this.owner, this.vx * dt, this.vy * dt);
    }
}

function ApplyFriction(value, friction, dt) {
    if (!friction) return value;
    return value * Math.max(0, 1 - friction * dt);
}

function Clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}
