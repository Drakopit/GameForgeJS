import { Component } from "./Component.js";

/**
 * Tracks hit points, invulnerability time and owner damage/death callbacks.
 */
export class HealthComponent extends Component {
    constructor({ hp = 1, maxHp = hp, invulnerability = 0 } = {}) {
        super();
        this.maxHp = maxHp;
        this.hp = Math.min(hp, maxHp);
        this.invulnerability = invulnerability;
        this.invulnerabilityTimer = 0;
        this.alive = this.hp > 0;
    }

    OnUpdate(dt) {
        if (this.invulnerabilityTimer > 0) {
            this.invulnerabilityTimer = Math.max(0, this.invulnerabilityTimer - dt);
        }
    }

    Damage(amount, source = null) {
        if (!this.alive || this.invulnerabilityTimer > 0) return 0;

        const applied = Math.max(0, amount);
        this.hp = Math.max(0, this.hp - applied);
        if (this.invulnerability > 0) this.invulnerabilityTimer = this.invulnerability;

        this.owner?.OnDamage?.(applied, source);

        if (this.hp <= 0) {
            this.alive = false;
            this.owner?.OnDeath?.(source);
        }

        return applied;
    }

    Heal(amount) {
        if (!this.alive) return 0;

        const previous = this.hp;
        this.hp = Math.min(this.maxHp, this.hp + Math.max(0, amount));
        return this.hp - previous;
    }

    Reset(hp = this.maxHp) {
        this.maxHp = Math.max(this.maxHp, hp);
        this.hp = Math.min(hp, this.maxHp);
        this.alive = this.hp > 0;
        this.invulnerabilityTimer = 0;
    }

    IsAlive() {
        return this.alive && this.hp > 0;
    }
}
