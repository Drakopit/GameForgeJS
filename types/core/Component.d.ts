/**
 * Base class for all Components in GameForgeJS.
 * Follows the standardized lifecycle defined in Base.js.
 */
export class Component {
    constructor({ enabled }?: {
        enabled?: boolean;
    });
    owner: any;
    enabled: boolean;
    /**
     * Called when this component is attached to a GameObject.
     * Override this instead of putting attach logic in the constructor.
     * @param {object} owner
     */
    OnAttach(owner: object): void;
    /**
     * Called when this component is removed from its owner.
     */
    OnDetach(): void;
    OnStart(): void;
    OnUpdate(deltaTime: any): void;
    OnFixedUpdate(fixedDeltaTime: any): void;
    OnDrawn(): void;
    OnDestroy(): void;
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
    StartCoroutine(routine: Generator | ((...args: any[]) => Generator) | string, ...args: any[]): Coroutine;
    /** Stops a coroutine this component started. @param {Coroutine | null | undefined} handle */
    StopCoroutine(handle: Coroutine | null | undefined): void;
    /** Stops every coroutine this component started. */
    StopAllCoroutines(): void;
    /** Yield: waits `seconds` of scaled game time. @param {number} seconds */
    Wait(seconds: number): import("./Coroutine.js").YieldInstruction;
    /** Yield: waits `seconds` of unscaled time (timeScale and hit stop ignored). @param {number} seconds */
    WaitRealtime(seconds: number): import("./Coroutine.js").YieldInstruction;
    /** Yield: waits `frames` frames. @param {number} [frames] */
    WaitFrames(frames?: number): import("./Coroutine.js").YieldInstruction;
    /** Yield: resumes right after the next fixed step. */
    WaitForFixedUpdate(): Readonly<import("./Coroutine.js").YieldInstruction>;
    /** Yield: resumes once `predicate()` (called with `this` = the component) is truthy. @param {() => unknown} predicate */
    WaitUntil(predicate: () => unknown): import("./Coroutine.js").YieldInstruction;
    /** Yield: resumes once `predicate()` (called with `this` = the component) is falsy. @param {() => unknown} predicate */
    WaitWhile(predicate: () => unknown): import("./Coroutine.js").YieldInstruction;
    Attach(owner: any): this;
    Detach(): void;
}
import { Coroutine } from "./Coroutine.js";
