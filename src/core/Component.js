import { Coroutine, Coroutines, WaitForFixedUpdate, WaitForSeconds, WaitForSecondsRealtime, WaitFrames, WaitUntil, WaitWhile } from "./Coroutine.js";

/**
 * Base class for all Components in GameForgeJS.
 * Follows the standardized lifecycle defined in Base.js.
 */
export class Component {
    constructor({ enabled = true } = {}) {
        this.owner = null;
        this.enabled = enabled;
    }

    // === STANDARDIZED COMPONENT LIFECYCLE ===

    /**
     * Called when this component is attached to a GameObject.
     * Override this instead of putting attach logic in the constructor.
     * @param {object} owner
     */
    OnAttach(owner) {
        this.owner = owner;
    }

    /**
     * Called when this component is removed from its owner.
     */
    OnDetach() {
        this.owner = null;
    }

    // === STANDARD LIFECYCLE (inherited from Base contract) ===

    OnStart() {}
    OnUpdate(deltaTime) {}
    OnFixedUpdate(fixedDeltaTime) {}
    OnDrawn() {}
    OnDestroy() {
        this.StopAllCoroutines();
    }

    // === COROUTINES (docs/coroutines.md) ===

    /**
     * Starts a coroutine and runs it to its first `yield`. `routine` is a generator object
     * (`this.Loop()` from a `*Loop()` method), a generator function (called with `this` bound to
     * the component and `args`), or the name of a generator method.
     * It pauses while the component is disabled, its owner inactive or the game paused, and
     * stops when the component is detached or destroyed.
     * @example
     * OnStart() { this.StartCoroutine(this.Blink(3)); }
     * *Blink(times) { for (let i = 0; i < times; i++) { this.visible = !this.visible; yield this.Wait(0.2); } }
     * @param {Generator | ((...args: any[]) => Generator) | string} routine
     * @param {...any} args Arguments for a generator function or method name.
     * @returns {Coroutine}
     */
    StartCoroutine(routine, ...args) {
        let generator = routine;
        if (typeof routine === "string") {
            const method = this[routine];
            if (typeof method !== "function") throw new TypeError(`StartCoroutine: ${this.constructor.name} has no method "${routine}".`);
            generator = method.apply(this, args);
        } else if (typeof routine === "function") {
            generator = routine.apply(this, args);
        }
        const handle = new Coroutine(/** @type {Generator} */ (generator), this);
        (this._coroutines ??= []).push(handle);
        return Coroutines.Run(handle);
    }

    /** Stops a coroutine this component started. @param {Coroutine | null | undefined} handle */
    StopCoroutine(handle) {
        if (handle instanceof Coroutine && handle.component === this) handle.Stop();
    }

    /** Stops every coroutine this component started. */
    StopAllCoroutines() {
        const list = this._coroutines;
        if (!list) return;
        while (list.length) list[list.length - 1].Stop();
    }

    /** Yield: waits `seconds` of scaled game time. @param {number} seconds */
    Wait(seconds) { return WaitForSeconds(seconds); }
    /** Yield: waits `seconds` of unscaled time (timeScale and hit stop ignored). @param {number} seconds */
    WaitRealtime(seconds) { return WaitForSecondsRealtime(seconds); }
    /** Yield: waits `frames` frames. @param {number} [frames] */
    WaitFrames(frames = 1) { return WaitFrames(frames); }
    /** Yield: resumes right after the next fixed step. */
    WaitForFixedUpdate() { return WaitForFixedUpdate(); }
    /** Yield: resumes once `predicate()` (called with `this` = the component) is truthy. @param {() => unknown} predicate */
    WaitUntil(predicate) { return WaitUntil(predicate); }
    /** Yield: resumes once `predicate()` (called with `this` = the component) is falsy. @param {() => unknown} predicate */
    WaitWhile(predicate) { return WaitWhile(predicate); }

    // === ATTACH / DETACH WRAPPERS (kept for backward compatibility) ===

    Attach(owner) {
        this.OnAttach(owner);
        return this;
    }

    Detach() {
        this.StopAllCoroutines();
        this.OnDetach();
    }
}
