/**
 * @typedef {Object} ProgramReadiness
 * @property {{ requested: number, ready: number, pending: number, failed: number }} programs - Programs of the context: asked for, linked, still linking, failed.
 * @property {{ draws: number, objects: number, skippedDraws: number, skippedPasses: number, deferredPasses: number, complete: boolean }} frame -
 *   The last frame: its draw calls, the meshes drawn with their program (`objects`: above 0 is the first meaningful image),
 *   draws that waited for a program (object draws and full-screen passes), passes skipped because one of their programs
 *   was linking, and whether nothing waited (`complete`).
 * @property {number} skippedDraws - Draws skipped since the context's first program, all frames.
 * @property {number} compileMs - Wall time from the first submitted link to the last completed one (0: none yet).
 * @property {number} longestCompleteMs - Longest main-thread time one completion took (ms): a link the driver had not finished blocks.
 * @property {boolean} parallel - KHR_parallel_shader_compile is available (links complete without blocking).
 * @property {boolean} deferring - Programs asked for now are submitted without waiting (false inside `Synchronous`).
 */
/**
 * The one way GameForgeJS compiles a shader program: per WebGL context, without blocking the
 * main thread.
 *
 * A program asked for (`Request`) is submitted (`ShaderLink`: compile + link, no status query)
 * and returned at once as a pending `Shader`; programs with the same sources share one link.
 * Each frame (`BeginFrame`) the pipeline completes the links the driver finished, within a
 * time budget: with `KHR_parallel_shader_compile` it asks `COMPLETION_STATUS_KHR`, a query that
 * does not wait. A draw with a program that is still linking does not wait for it: `Shader.Use()`
 * binds the placeholder (a program that draws nothing) and the draw is counted
 * (`readiness.frame.skippedDraws`); a renderer skips a whole pass whose programs are not ready
 * (`Ready`, counted in `deferredPasses`). Nothing is replaced silently: the counts are in
 * `readiness`, and one console line reports the compilation when the queue drains.
 *
 * Devices without the extension (compatibility path, documented): the program queries all wait,
 * so each link is followed by a fence (`fenceSync`), whose status WebGL2 answers without waiting
 * (`getSyncParameter`, updated between tasks); a link is completed once its fence signalled, i.e.
 * once the GPU process executed the compile and link. A context without fences completes the
 * oldest link per frame, and more while half the budget lasts (each completion may wait).
 *
 * What needs a program ready now (a synchronous `WebGL3DRenderer.Render`, a capture,
 * `ShaderAssetError`, a test) runs inside `Synchronous()`: there a program is completed before
 * first use, through the same links.
 */
export class ProgramPipeline {
    /**
     * The pipeline of a WebGL context (created on first use; one per context).
     * @param {WebGL2RenderingContext} gl
     * @returns {ProgramPipeline}
     */
    static For(gl: WebGL2RenderingContext): ProgramPipeline;
    /**
     * MF-13: forgets the pipeline of a lost context without deleting anything (its programs are
     * already gone): the next `For(gl)` makes a new one, with a new placeholder.
     * @param {WebGL2RenderingContext} gl
     * @returns {void}
     */
    static Forget(gl: WebGL2RenderingContext): void;
    /** @param {WebGL2RenderingContext} gl */
    constructor(gl: WebGL2RenderingContext);
    gl: WebGL2RenderingContext;
    /** `COMPLETION_STATUS_KHR`, or 0 without the extension. */
    completionStatus: number;
    /** Programs by `vertex \0 fragment` (pending, linked or failed). @type {Map<string, Shader>} */
    records: Map<string, Shader>;
    /** Links submitted and not completed, oldest first. @type {Shader[]} */
    pending: Shader[];
    stats: {
        requested: number;
        ready: number;
        failed: number;
        skippedDraws: number;
        firstSubmit: number;
        lastReady: number;
        longestCompleteMs: number;
    };
    frame: {
        draws: number;
        objects: number;
        skippedDraws: number;
        skippedPasses: number;
        deferredPasses: number;
        complete: boolean;
    };
    lastFrame: {
        draws: number;
        objects: number;
        skippedDraws: number;
        skippedPasses: number;
        deferredPasses: number;
        complete: boolean;
    };
    reported: boolean;
    /**
     * The program a draw binds while its own is linking. On a real context it is submitted now
     * (a tiny program, linked long before a frame needs it); completed on first use.
     * @type {Shader|null}
     */
    placeholder: Shader | null;
    /** Programs still linking (the placeholder aside). @returns {number} */
    get pendingCount(): number;
    /** @returns {boolean} KHR_parallel_shader_compile is available. */
    get parallel(): boolean;
    /**
     * True when programs asked for now are submitted without waiting (see the class notes).
     * @returns {boolean}
     */
    get deferring(): boolean;
    /**
     * Runs `work` with every program completed before use (blocking), e.g. a synchronous render.
     * @template T
     * @param {() => T} work
     * @returns {T}
     */
    Synchronous<T>(work: () => T): T;
    /**
     * The program for these sources, submitted now or shared with an earlier request: pending while
     * deferring, linked inside `Synchronous`.
     * A program whose link already failed throws its error again, so the caller's fallback runs.
     * @param {string} vertex - Vertex stage source.
     * @param {string} fragment - Fragment stage source.
     * @param {string} [label] - Error-reporting label.
     * @param {"pass"|"object"} [kind] - Object programs draw one mesh; pass programs a whole pass.
     * @returns {Shader}
     */
    Request(vertex: string, fragment: string, label?: string, kind?: "pass" | "object"): Shader;
    /**
     * Completes the links the driver finished, oldest first, within `budgetMs` of main-thread
     * time. Without the extension it completes the oldest one, and more while half the budget lasts.
     * @param {number} [budgetMs]
     * @returns {number} Programs completed (linked or failed).
     */
    Poll(budgetMs?: number): number;
    /**
     * Whether a pending (or failed) program can be used now. Not deferring: completes it (blocking).
     * Deferring: counts the draw as skipped and answers false.
     * @param {Shader} shader
     * @returns {boolean}
     */
    Settle(shader: Shader): boolean;
    /**
     * True when every program is ready to draw. A pass checks its programs before it starts, so it
     * is skipped whole (counted in `deferredPasses`) instead of drawn half. Not deferring: completes
     * pending programs (blocking). Null entries are ignored.
     * @param {...(Shader|null|undefined)} shaders
     * @returns {boolean}
     */
    Ready(...shaders: (Shader | null | undefined)[]): boolean;
    /**
     * Completes every pending link now (blocking): after a synchronous render nothing is left
     * linking, as with a compile on first use.
     * @returns {number} Programs completed.
     */
    CompleteAll(): number;
    /**
     * Completes a program now (blocking until the driver finished its link) without counting a
     * skipped draw: for callers that need the answer at once (an editor's error check, a test).
     * @param {Shader} shader
     * @returns {boolean} True when it linked.
     */
    Await(shader: Shader): boolean;
    /** Binds the placeholder program (it draws nothing). */
    UsePlaceholder(): void;
    /**
     * Starts a frame: completes the finished links (within the budget) and resets the frame counts.
     * @param {number} [budgetMs]
     * @returns {void}
     */
    BeginFrame(budgetMs?: number): void;
    /**
     * Ends a frame: records its counts (`readiness.frame`), and reports once when the queue drained
     * after draws had to wait.
     * @param {number} [draws] - Draw calls the frame made.
     * @returns {void}
     */
    EndFrame(draws?: number): void;
    /** @returns {ProgramReadiness} */
    get readiness(): ProgramReadiness;
    /**
     * MF-14: the programs of this context, for tools (the Editor's shader list): each one's label,
     * kind, state, owner (the engine files holding its GLSL, or its ShaderMaterial asset; see
     * ShaderOwners.js) and its final stage sources (variant defines and edits applied, includes
     * expanded), in request order. The sources are the ones the pipeline already keeps to share
     * links; nothing is retained for this.
     * @returns {{ label: string, kind: string, state: "linked"|"pending"|"failed", error: string|null,
     *   owner: import("./ShaderOwners.js").ShaderOwner|null, vertex: string, fragment: string }[]}
     */
    Programs(): {
        label: string;
        kind: string;
        state: "linked" | "pending" | "failed";
        error: string | null;
        owner: import("./ShaderOwners.js").ShaderOwner | null;
        vertex: string;
        fragment: string;
    }[];
    /**
     * Deletes every program of the context (pending links are cancelled) and forgets them: the next
     * request compiles again. For a context that will not be drawn with again.
     * @returns {void}
     */
    Release(): void;
    #private;
}
export type ProgramReadiness = {
    /**
     * - Programs of the context: asked for, linked, still linking, failed.
     */
    programs: {
        requested: number;
        ready: number;
        pending: number;
        failed: number;
    };
    /**
     * -
     * The last frame: its draw calls, the meshes drawn with their program (`objects`: above 0 is the first meaningful image),
     * draws that waited for a program (object draws and full-screen passes), passes skipped because one of their programs
     * was linking, and whether nothing waited (`complete`).
     */
    frame: {
        draws: number;
        objects: number;
        skippedDraws: number;
        skippedPasses: number;
        deferredPasses: number;
        complete: boolean;
    };
    /**
     * - Draws skipped since the context's first program, all frames.
     */
    skippedDraws: number;
    /**
     * - Wall time from the first submitted link to the last completed one (0: none yet).
     */
    compileMs: number;
    /**
     * - Longest main-thread time one completion took (ms): a link the driver had not finished blocks.
     */
    longestCompleteMs: number;
    /**
     * - KHR_parallel_shader_compile is available (links complete without blocking).
     */
    parallel: boolean;
    /**
     * - Programs asked for now are submitted without waiting (false inside `Synchronous`).
     */
    deferring: boolean;
};
import { Shader } from "./Shader.js";
