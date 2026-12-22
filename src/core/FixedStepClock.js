/**
 * The fixed-step clock of a game loop (`Engine`, `Game`): it turns each frame's time into whole
 * fixed steps, with a budget so a slow frame cannot feed the next one (the "spiral of death": a
 * frame of T ms owes T / step fixed steps, which make the next frame longer still).
 *
 * Per frame (`Advance` then `Run`):
 * - the frame's time is clamped to `maxDeltaTime` (Unity's "Maximum Allowed Timestep");
 * - at most `maxSteps` fixed steps run (Godot's `max_physics_steps_per_frame`);
 * - once the steps of this frame have used `budgetMs` of wall time, the rest are dropped
 *   (at least one step always runs when one is due); 0 turns the time budget off.
 *
 * Dropped steps are simulated time that is not caught up: under load the game slows down
 * instead of stalling. `dropped` counts them (the stats overlay and profilers read it).
 * The time left over (less than one step) carries to the next frame; `alpha` is its share of a
 * step (render interpolation).
 *
 * Defaults (`config.time`, `CONFIG_DEFAULTS.time`): step 1/60 s, maxDeltaTime 0.25 s,
 * maxSteps 8, budgetMs 16 (one 60 Hz frame of fixed-step work: never reached by a game that
 * holds 60 FPS).
 *
 * @example
 * const clock = new FixedStepClock({ step: 1 / 60, maxSteps: 8, budgetMs: 16 });
 * const gameDt = clock.Advance(frameSeconds * timeScale);
 * clock.Run(step => level.OnFixedUpdate(step));
 */
export class FixedStepClock {
    /** Engine defaults (see `CONFIG_DEFAULTS.time`). */
    static DEFAULTS = Object.freeze({ fixedStep: 1 / 60, maxDeltaTime: 0.25, maxFixedSteps: 8, fixedStepBudgetMs: 16 });

    /**
     * @param {Object} [options]
     * @param {number} [options.step=1/60] - Seconds per fixed step.
     * @param {number} [options.maxDeltaTime=0.25] - Longest frame time counted, in seconds.
     * @param {number} [options.maxSteps=8] - Most fixed steps per frame.
     * @param {number} [options.budgetMs=16] - Wall time the fixed steps of a frame may use (0: no limit).
     * @param {() => number} [options.now] - Clock in ms (default `performance.now`).
     */
    constructor({ step = FixedStepClock.DEFAULTS.fixedStep, maxDeltaTime = FixedStepClock.DEFAULTS.maxDeltaTime,
        maxSteps = FixedStepClock.DEFAULTS.maxFixedSteps, budgetMs = FixedStepClock.DEFAULTS.fixedStepBudgetMs,
        now = () => globalThis.performance?.now?.() ?? Date.now() } = {}) {
        if (!(Number.isFinite(step) && step > 0)) throw new Error("FixedStepClock: step must be positive and finite.");
        this.step = step;
        this.maxDeltaTime = Number.isFinite(maxDeltaTime) && maxDeltaTime > 0 ? maxDeltaTime : FixedStepClock.DEFAULTS.maxDeltaTime;
        this.maxSteps = Math.max(1, Math.trunc(Number(maxSteps) || FixedStepClock.DEFAULTS.maxFixedSteps));
        this.budgetMs = Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : 0;
        this.now = now;
        /** Simulated time not stepped yet (less than one step after `Run`). */
        this.accumulator = 0;
        /** Fixed steps run by the last `Run`. */
        this.steps = 0;
        /** Fixed steps the last `Run` dropped (maxSteps or the time budget). */
        this.droppedLast = 0;
        /** Fixed steps dropped since the clock started. */
        this.dropped = 0;
    }

    /**
     * Clock settings from a game configuration's `time` section (missing keys: the defaults).
     * @param {{fixedStep?: number, maxDeltaTime?: number, maxFixedSteps?: number, fixedStepBudgetMs?: number}|null|undefined} time
     * @param {number} [step] - A step given by the caller (wins over `time.fixedStep`).
     * @returns {FixedStepClock}
     */
    static FromConfig(time, step) {
        const t = time ?? {}, d = FixedStepClock.DEFAULTS;
        return new FixedStepClock({
            step: step ?? (Number(t.fixedStep) > 0 ? Number(t.fixedStep) : d.fixedStep),
            maxDeltaTime: t.maxDeltaTime ?? d.maxDeltaTime,
            maxSteps: t.maxFixedSteps ?? d.maxFixedSteps,
            budgetMs: t.fixedStepBudgetMs ?? d.fixedStepBudgetMs,
        });
    }

    /** Clamps a frame's real time (seconds) to `maxDeltaTime`. @param {number} seconds */
    Clamp(seconds) {
        return Math.max(0, Math.min(Number(seconds) || 0, this.maxDeltaTime));
    }

    /** Adds a frame's game time (seconds, already clamped and scaled). @param {number} gameDt */
    Advance(gameDt) {
        if (gameDt > 0) this.accumulator += gameDt;
        return gameDt;
    }

    /**
     * Runs the fixed steps that are due, within `maxSteps` and `budgetMs`; drops the rest.
     * @param {(step: number) => void} stepFn - One fixed step.
     * @returns {number} Steps run.
     */
    Run(stepFn) {
        const h = this.step, start = this.budgetMs ? this.now() : 0;
        let steps = 0;
        while (this.accumulator >= h) {
            if (steps >= this.maxSteps || (steps > 0 && this.budgetMs && this.now() - start >= this.budgetMs)) {
                const dropped = Math.floor(this.accumulator / h);
                this.droppedLast = dropped;
                this.dropped += dropped;
                this.accumulator -= dropped * h;
                this.steps = steps;
                return steps;
            }
            stepFn(h);
            this.accumulator -= h;
            steps++;
        }
        this.steps = steps;
        this.droppedLast = 0;
        return steps;
    }

    /** Share of a step left over after `Run` (0..1): how far the render is past the last step. */
    get alpha() {
        return Math.min(1, this.accumulator / this.step);
    }

    /** Forgets the time owed (a resume after a pause). */
    Reset() {
        this.accumulator = 0;
        this.steps = this.droppedLast = 0;
    }
}
