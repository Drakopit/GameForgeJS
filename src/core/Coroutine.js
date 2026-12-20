// @ts-check
import { Logger } from "./Logger.js";

/**
 * Component coroutines (ENG-01): Unity-style `StartCoroutine` driven by JS generators.
 *
 * A coroutine is a generator that `yield`s instructions; the global scheduler (`Coroutines`)
 * resumes it when the instruction is satisfied. `Engine` and `Game` tick the scheduler once per
 * frame after the level's `OnUpdate` (`Coroutines.Update`) and once after each fixed step
 * (`Coroutines.FixedUpdate`), so it works for every component however its `OnUpdate` is driven
 * (2D `GameObject`, 3D game-owned entities, editor scripts).
 *
 * What a coroutine may yield:
 * - `null` / `undefined` (or any other plain value): resume next frame;
 * - `WaitForSeconds(s)`: `s` seconds of scaled game time (timeScale, hit stop and pause apply);
 * - `WaitForSecondsRealtime(s)`: `s` seconds of unscaled frame time;
 * - `WaitFrames(n)`: `n` frames;
 * - `WaitForFixedUpdate()`: resume right after the next fixed step;
 * - `WaitUntil(pred)` / `WaitWhile(pred)`: checked once per frame;
 * - a generator: runs nested (same frame), the outer resumes with its return value;
 * - a `Coroutine` handle: resumes when it finishes, with its result;
 * - a Promise (thenable): resumes with the value, or the rejection is thrown at the `yield`.
 *
 * Pause rules (documented in docs/coroutines.md): a coroutine does not advance (its scaled and
 * realtime timers and its frame count stand still) while its component is disabled
 * (`enabled === false`), while the owner is inactive (`active === false` or `enabled === false`),
 * or while the game is paused (the frame's game delta is 0: timeScale 0, hit stop), unless the
 * handle has `ignorePause` set. It is stopped when the component is detached or destroyed.
 * An exception is reported through `Logger` with the component's name and ends that coroutine
 * only; the frame loop and other coroutines keep running.
 */

/** Instruction kinds. */
const NEXT_FRAME = 0, SECONDS = 1, REALTIME = 2, FRAMES = 3, FIXED = 4, UNTIL = 5, WHILE = 6, ROUTINE = 7, PROMISE = 8;

/** A value a coroutine yields to wait. Build it with the `Wait*` helpers. */
export class YieldInstruction {
    /** @param {number} kind @param {number} [amount] @param {(() => unknown) | null} [predicate] */
    constructor(kind, amount = 0, predicate = null) {
        this.kind = kind;
        this.amount = amount;
        this.predicate = predicate;
    }
}

/** Waits `seconds` of scaled game time. @param {number} seconds */
export function WaitForSeconds(seconds) { return new YieldInstruction(SECONDS, Number(seconds) || 0); }
/** Waits `seconds` of unscaled frame time (ignores timeScale and hit stop). @param {number} seconds */
export function WaitForSecondsRealtime(seconds) { return new YieldInstruction(REALTIME, Number(seconds) || 0); }
/** Waits `frames` frames (at least one). @param {number} [frames] */
export function WaitFrames(frames = 1) { return new YieldInstruction(FRAMES, Math.max(1, Math.floor(Number(frames) || 1))); }
const FIXED_UPDATE = Object.freeze(new YieldInstruction(FIXED));
/** Resumes right after the next fixed step (shared instance, no allocation). */
export function WaitForFixedUpdate() { return FIXED_UPDATE; }
/** Resumes on the first frame `predicate()` is truthy (checked from the next frame). @param {() => unknown} predicate */
export function WaitUntil(predicate) { return new YieldInstruction(UNTIL, 0, CheckPredicate(predicate)); }
/** Resumes on the first frame `predicate()` is falsy (checked from the next frame). @param {() => unknown} predicate */
export function WaitWhile(predicate) { return new YieldInstruction(WHILE, 0, CheckPredicate(predicate)); }

/** @param {unknown} predicate @returns {() => unknown} */
function CheckPredicate(predicate) {
    if (typeof predicate !== "function") throw new TypeError("WaitUntil / WaitWhile need a function.");
    return /** @type {() => unknown} */ (predicate);
}

/** @param {any} value @returns {value is Generator} */
function IsGenerator(value) {
    return value !== null && typeof value === "object" && typeof value.next === "function" && typeof value.throw === "function" && typeof value.return === "function";
}

/** @param {any} value @returns {value is PromiseLike<unknown>} */
function IsThenable(value) {
    return value !== null && (typeof value === "object" || typeof value === "function") && typeof value.then === "function";
}

/**
 * Handle of a running coroutine, returned by `Component.StartCoroutine`.
 * `done` turns true when it returns, throws or is stopped; `result` holds its return value,
 * `error` what it threw; `promise` settles then (resolves with the result, `undefined` when
 * stopped, rejects with the error).
 */
export class Coroutine {
    /**
     * @param {Generator} generator
     * @param {object | null} [component] The component that runs it (its pause/stop rules apply).
     */
    constructor(generator, component = null) {
        if (!IsGenerator(generator)) throw new TypeError("StartCoroutine needs a generator or a generator function.");
        /** @type {any} */
        this.component = component;
        /** Owner when started: the coroutine stops once the component leaves it. */
        this.owner = /** @type {any} */ (component)?.owner ?? null;
        /** Keep running while the game is paused (timeScale 0, hit stop); for pause menus. */
        this.ignorePause = false;
        this.done = false;
        this.stopped = false;
        /** @type {unknown} */
        this.result = undefined;
        /** @type {unknown} */
        this.error = undefined;
        /** @type {Generator[]} Nested generators; the last one runs. */
        this.stack = [generator];
        this.kind = NEXT_FRAME;
        this.amount = 0;
        /** @type {any} */
        this.target = null;
        this.settled = false;
        this.rejected = false;
        /** @type {unknown} */
        this.settledValue = undefined;
        this.stepping = false;
        /** @type {Promise<unknown> | null} */
        this._promise = null;
        /** @type {((value: unknown) => void) | null} */
        this._resolve = null;
        /** @type {((error: unknown) => void) | null} */
        this._reject = null;
    }

    get isRunning() { return !this.done; }

    /** Settles when the coroutine ends. @returns {Promise<unknown>} */
    get promise() {
        if (!this._promise) {
            if (this.done) this._promise = this.error !== undefined ? Promise.reject(this.error) : Promise.resolve(this.result);
            else this._promise = new Promise((resolve, reject) => { this._resolve = resolve; this._reject = reject; });
        }
        return this._promise;
    }

    /** Keeps (or stops) it running while the game is paused. Returns the handle. */
    IgnorePause(value = true) {
        this.ignorePause = value;
        return this;
    }

    /** Stops it; pending `finally` blocks of its generators run. Safe to call from inside it. */
    Stop() {
        if (this.done) return;
        this.stopped = true;
        this.Finish(undefined, undefined);
        if (!this.stepping) this.Unwind();
    }

    /** @internal Calls `return()` on the generators left on the stack (innermost first). */
    Unwind() {
        const stack = this.stack;
        while (stack.length) {
            const generator = /** @type {Generator} */ (stack.pop());
            try { generator.return(undefined); } catch (error) { Coroutines.Report(this, error); }
        }
    }

    /** @internal @param {unknown} result @param {unknown} error */
    Finish(result, error) {
        if (this.done) return;
        this.done = true;
        this.result = result;
        this.error = error;
        this.target = null;
        Coroutines.Detach(this);
        if (error !== undefined) {
            Coroutines.Report(this, error);
            this._reject?.(error);
        } else this._resolve?.(result);
        this._resolve = this._reject = null;
    }

    /**
     * @internal Runs the generators until one yields something to wait for.
     * @param {unknown} value Sent into the generator.
     * @param {boolean} [throwing] Throw `value` at the `yield` instead.
     */
    Resume(value, throwing = false) {
        const stack = this.stack;
        this.stepping = true;
        try {
            for (let guard = 0; guard < 10000 && !this.done; guard++) {
                const generator = stack[stack.length - 1];
                /** @type {IteratorResult<unknown>} */
                let step;
                try {
                    step = throwing ? generator.throw(value) : generator.next(value);
                } catch (error) {
                    stack.pop();
                    if (!stack.length) { this.Finish(undefined, error === undefined ? new Error("Coroutine threw undefined.") : error); return; }
                    value = error; throwing = true;
                    continue;
                }
                if (this.done) return; // Stopped from inside.
                throwing = false;
                if (step.done) {
                    stack.pop();
                    if (!stack.length) { this.Finish(step.value, undefined); return; }
                    value = step.value;
                    continue;
                }
                const yielded = step.value;
                if (IsGenerator(yielded)) { stack.push(yielded); value = undefined; continue; }
                if (yielded instanceof Coroutine) {
                    if (yielded === this) { value = new Error("A coroutine cannot wait for itself."); throwing = true; continue; }
                    if (yielded.done) {
                        if (yielded.error !== undefined && !yielded.stopped) { value = yielded.error; throwing = true; }
                        else value = yielded.result;
                        continue;
                    }
                    this.Wait(ROUTINE, 0, yielded);
                    return;
                }
                if (yielded instanceof YieldInstruction) {
                    this.Wait(yielded.kind, yielded.amount, yielded.predicate);
                    return;
                }
                if (IsThenable(yielded)) {
                    this.Wait(PROMISE, 0, null);
                    this.settled = this.rejected = false;
                    const token = this.target = {};
                    yielded.then(
                        result => { if (this.target === token) { this.settled = true; this.settledValue = result; } },
                        error => { if (this.target === token) { this.settled = this.rejected = true; this.settledValue = error; } },
                    );
                    return;
                }
                this.Wait(NEXT_FRAME, 0, null);
                return;
            }
            if (!this.done) this.Finish(undefined, new Error("Coroutine yielded 10000 nested generators in one frame."));
        } finally {
            this.stepping = false;
            if (this.stopped) this.Unwind();
        }
    }

    /** @internal @param {number} kind @param {number} amount @param {any} target */
    Wait(kind, amount, target) {
        this.kind = kind;
        this.amount = amount;
        this.target = target;
    }

    /**
     * @internal One frame for this coroutine. Returns nothing; resumes it when its wait is over.
     * @param {number} dt Scaled delta. @param {number} realDt Unscaled delta. @param {boolean} fixed Fixed-step phase.
     */
    Tick(dt, realDt, fixed) {
        const kind = this.kind;
        if (fixed) {
            if (kind === FIXED) this.Resume(undefined);
            return;
        }
        switch (kind) {
            case NEXT_FRAME: this.Resume(undefined); return;
            case SECONDS:
                this.amount -= dt;
                if (this.amount <= 1e-9) this.Resume(undefined);
                return;
            case REALTIME:
                this.amount -= realDt;
                if (this.amount <= 1e-9) this.Resume(undefined);
                return;
            case FRAMES:
                if (--this.amount <= 0) this.Resume(undefined);
                return;
            case UNTIL:
            case WHILE: {
                let ready;
                try { ready = Boolean(this.target.call(this.component)) === (kind === UNTIL); } catch (error) { this.Resume(error, true); return; }
                if (ready) this.Resume(undefined);
                return;
            }
            case ROUTINE: {
                const other = this.target;
                if (!other.done) return;
                if (other.error !== undefined && !other.stopped) this.Resume(other.error, true);
                else this.Resume(other.result);
                return;
            }
            case PROMISE:
                if (this.settled) this.Resume(this.settledValue, this.rejected);
                return;
            default: return; // FIXED waits for the fixed phase.
        }
    }

    /** @internal Whether it may advance this frame. @param {boolean} paused Game paused. */
    Active(paused) {
        if (paused && !this.ignorePause) return false;
        const component = this.component;
        if (!component) return true;
        if (component.enabled === false) return false;
        const owner = component.owner;
        return !(owner && (owner.active === false || owner.enabled === false));
    }

    /** @internal Whether its component was destroyed or left its owner. */
    Orphaned() {
        const component = this.component;
        if (!component) return false;
        if (component._destroyed === true) return true;
        const owner = component.owner;
        if (owner !== this.owner) return true;
        return owner !== null && owner._destroyed === true;
    }

    /** A name for logs: the component's class and its owner's name. */
    get label() {
        const component = this.component;
        if (!component) return "coroutine";
        const owner = component.owner;
        const ownerName = owner ? (owner.name ?? owner.id ?? owner.constructor?.name) : null;
        return `${component.constructor?.name ?? "Component"}${ownerName ? ` on "${ownerName}"` : ""}`;
    }
}

/** @type {Coroutine[]} */
const running = [];
let stepping = false;

/**
 * The scheduler of every coroutine. `Engine` and `Game` call `Update` once per frame (after the
 * level's update) and `FixedUpdate` after each fixed step; call them yourself from a custom loop.
 * Steady state allocates nothing per frame.
 */
export class Coroutines {
    /** Number of coroutines that have not finished. */
    static get count() {
        let n = 0;
        for (let i = 0; i < running.length; i++) if (!running[i].done) n++;
        return n;
    }

    /**
     * Starts a coroutine outside a component (no enabled/destroy rules). Runs it to its first `yield`.
     * @param {Generator} generator
     */
    static Start(generator) {
        return this.Run(new Coroutine(generator, null));
    }

    /** @internal @param {Coroutine} routine */
    static Run(routine) {
        running.push(routine);
        routine.Resume(undefined);
        return routine;
    }

    /**
     * Advances coroutines one frame.
     * @param {number} dt Scaled game delta in seconds (0 means the game is paused).
     * @param {number} [realDt] Unscaled delta in seconds (defaults to `dt`).
     */
    static Update(dt, realDt = dt) {
        this.Step(dt, realDt, false);
    }

    /** Resumes the coroutines waiting for `WaitForFixedUpdate`. */
    static FixedUpdate() {
        this.Step(0, 0, true);
    }

    /** @internal @param {number} dt @param {number} realDt @param {boolean} fixed */
    static Step(dt, realDt, fixed) {
        const paused = !fixed && !(dt > 0);
        // Coroutines started during this pass ran their first step already: only the first `count`.
        // Finished ones are compacted out in place (no allocation).
        if (stepping) return; // Update called from inside a coroutine: ignored.
        stepping = true;
        const count = running.length;
        let write = 0, i = 0;
        try {
            for (; i < count; i++) {
                const routine = running[i];
                if (!routine.done) {
                    if (routine.Orphaned()) routine.Stop();
                    else if (routine.Active(paused)) routine.Tick(dt, realDt, fixed);
                }
                if (!routine.done) running[write++] = routine;
            }
        } finally {
            // Unvisited ones (after an unexpected throw) and those started during the pass.
            for (; i < running.length; i++) {
                const routine = running[i];
                if (!routine.done) running[write++] = routine;
            }
            running.length = write;
            stepping = false;
        }
    }

    /** Stops every coroutine (a game's cleanup). */
    static StopAll() {
        for (let i = running.length - 1; i >= 0; i--) running[i].Stop();
        if (!stepping) running.length = 0;
    }

    /** @internal Removes a finished coroutine from its component's list. @param {Coroutine} routine */
    static Detach(routine) {
        const list = routine.component?._coroutines;
        if (list) {
            const at = list.indexOf(routine);
            if (at >= 0) list.splice(at, 1);
        }
    }

    /** @internal Reports an exception through `Logger`. @param {Coroutine} routine @param {unknown} error */
    static Report(routine, error) {
        Logger.log("error", `Coroutine in ${routine.label} failed: ${error instanceof Error ? error.message : String(error)}`, error);
    }
}
