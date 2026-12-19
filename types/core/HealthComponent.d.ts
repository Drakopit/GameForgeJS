/**
 * Tracks hit points, invulnerability time and owner damage/death callbacks.
 */
export class HealthComponent extends Component {
    constructor({ hp, maxHp, invulnerability }?: {
        hp?: number;
        maxHp?: any;
        invulnerability?: number;
    });
    maxHp: any;
    hp: number;
    invulnerability: number;
    invulnerabilityTimer: number;
    alive: boolean;
    Damage(amount: any, source?: any): number;
    Heal(amount: any): number;
    Reset(hp?: any): void;
    IsAlive(): boolean;
}
import { Component } from "./Component.js";
