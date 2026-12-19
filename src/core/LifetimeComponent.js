import { Component } from "./Component.js";

/**
 * Disables or removes short-lived owner objects after an elapsed duration.
 */
export class LifetimeComponent extends Component {
    /** @param {{duration?: number, mode?: 'disable'|'destroy', onExpire?: ((owner: object, component: LifetimeComponent) => void) | null}} [options] */
    constructor({ duration = 1, mode = "disable", onExpire = null } = {}) {
        super();
        this.duration = duration;
        this.remaining = duration;
        this.mode = mode;
        this.onExpire = onExpire;
        this.expired = false;
    }

    OnUpdate(dt) {
        if (this.expired) return;

        this.remaining -= dt;
        if (this.remaining <= 0) this.Expire();
    }

    Reset(duration = this.duration) {
        this.duration = duration;
        this.remaining = duration;
        this.expired = false;
    }

    Expire() {
        if (this.expired) return;

        this.expired = true;
        this.onExpire?.(this.owner, this);

        if (this.mode === "destroy") {
            if (this.owner?.level) this.owner.level.RemoveEntity(this.owner);
            else this.owner?.OnDestroy?.();
            return;
        }

        if (this.mode === "disable" && this.owner) {
            this.owner.active = false;
            this.owner.enabled = false;
        }
    }
}
