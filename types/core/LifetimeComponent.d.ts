/**
 * Disables or removes short-lived owner objects after an elapsed duration.
 */
export class LifetimeComponent extends Component {
    /** @param {{duration?: number, mode?: 'disable'|'destroy', onExpire?: ((owner: object, component: LifetimeComponent) => void) | null}} [options] */
    constructor({ duration, mode, onExpire }?: {
        duration?: number;
        mode?: "disable" | "destroy";
        onExpire?: ((owner: object, component: LifetimeComponent) => void) | null;
    });
    duration: number;
    remaining: number;
    mode: "disable" | "destroy";
    onExpire: (owner: object, component: LifetimeComponent) => void;
    expired: boolean;
    Reset(duration?: number): void;
    Expire(): void;
}
import { Component } from "./Component.js";
