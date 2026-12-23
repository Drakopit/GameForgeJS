import { Shader } from "./Shader.js";
import { ShaderLink } from "./ShaderLink.js";
import { ShaderOwnerOf } from "./ShaderOwners.js";

/** One pipeline per WebGL context: programs are shared by every renderer drawing on it. */
const PIPELINES = new WeakMap();
/** Main-thread time a frame may spend completing links that the driver already finished (ms). */
const DEFAULT_POLL_BUDGET_MS = 4;
/** Completion queries a frame may make (each one is a call into the GPU process). */
const MAX_POLLS_PER_FRAME = 96;
/** The placeholder a draw binds while its program links: its triangle is outside the clip volume, so it draws nothing. */
const PLACEHOLDER_VERTEX = "#version 300 es\nvoid main() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }\n";
// It declares the first four colour outputs (WebGL2 guarantees 4 draw buffers): a draw into a
// multi-target framebuffer with a missing fragment output is an error even when nothing rasterises.
const PLACEHOLDER_FRAGMENT = "#version 300 es\nprecision mediump float;\n"
    + "layout(location = 0) out vec4 o0;\nlayout(location = 1) out vec4 o1;\nlayout(location = 2) out vec4 o2;\nlayout(location = 3) out vec4 o3;\n"
    + "void main() { o0 = o1 = o2 = o3 = vec4(0.0); }\n";

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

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
    static For(gl) {
        let pipeline = PIPELINES.get(gl);
        if (!pipeline) PIPELINES.set(gl, pipeline = new ProgramPipeline(gl));
        return pipeline;
    }

    /**
     * MF-13: forgets the pipeline of a lost context without deleting anything (its programs are
     * already gone): the next `For(gl)` makes a new one, with a new placeholder.
     * @param {WebGL2RenderingContext} gl
     * @returns {void}
     */
    static Forget(gl) {
        const pipeline = PIPELINES.get(gl);
        if (!pipeline) return;
        pipeline.#forget();
        PIPELINES.delete(gl);
    }

    /** @param {WebGL2RenderingContext} gl */
    constructor(gl) {
        this.gl = gl;
        const parallel = typeof gl.getExtension === "function" && typeof gl.MAX_TEXTURE_IMAGE_UNITS === "number"
            ? gl.getExtension("KHR_parallel_shader_compile") : null;
        /** `COMPLETION_STATUS_KHR`, or 0 without the extension. */
        this.completionStatus = parallel?.COMPLETION_STATUS_KHR ?? 0;
        /** Programs by `vertex \0 fragment` (pending, linked or failed). @type {Map<string, Shader>} */
        this.records = new Map();
        /** Links submitted and not completed, oldest first. @type {Shader[]} */
        this.pending = [];
        this.stats = { requested: 0, ready: 0, failed: 0, skippedDraws: 0, firstSubmit: 0, lastReady: 0, longestCompleteMs: 0 };
        this.frame = { draws: 0, objects: 0, skippedDraws: 0, skippedPasses: 0, deferredPasses: 0, complete: true };
        this.lastFrame = { ...this.frame };
        this.#syncDepth = 0;
        this.reported = true;
        /**
         * The program a draw binds while its own is linking. On a real context it is submitted now
         * (a tiny program, linked long before a frame needs it); completed on first use.
         * @type {Shader|null}
         */
        this.placeholder = this.parallel || this.#fences ? this.Request(PLACEHOLDER_VERTEX, PLACEHOLDER_FRAGMENT, "ProgramPipeline placeholder") : null;
        // A lost context loses every program: drop the records (the context's caches compile again).
        gl.canvas?.addEventListener?.("webglcontextlost", () => this.#forget());
    }

    #syncDepth;
    /** Fences mark when the GPU process ran a link (compatibility path; real WebGL2 contexts only). */
    get #fences() {
        return typeof this.gl.fenceSync === "function" && typeof this.gl.SYNC_GPU_COMMANDS_COMPLETE === "number";
    }

    /** Programs still linking (the placeholder aside). @returns {number} */
    get pendingCount() {
        let count = 0;
        for (const shader of this.pending) if (shader.link && shader !== this.placeholder) count++;
        return count;
    }

    /** @returns {boolean} KHR_parallel_shader_compile is available. */
    get parallel() {
        return this.completionStatus !== 0;
    }

    /**
     * True when programs asked for now are submitted without waiting (see the class notes).
     * @returns {boolean}
     */
    get deferring() {
        return this.#syncDepth === 0;
    }

    /**
     * Runs `work` with every program completed before use (blocking), e.g. a synchronous render.
     * @template T
     * @param {() => T} work
     * @returns {T}
     */
    Synchronous(work) {
        this.#syncDepth++;
        try {
            return work();
        } finally {
            this.#syncDepth--;
        }
    }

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
    Request(vertex, fragment, label = "Shader", kind = "pass") {
        const key = `${vertex}\u0000${fragment}`;
        let shader = this.records.get(key);
        if (shader) {
            if (shader.link && !this.deferring) this.#complete(shader);
            if (shader.error) throw shader.error;
            if (shader.program) return shader;
            this.records.delete(key); // deleted by a tool or a release: compile again
        }
        this.stats.requested++;
        shader = new Shader(this.gl, new ShaderLink(this.gl, vertex, fragment, label), this, label);
        shader.kind = kind;
        shader.submitted = now();
        if (!this.stats.firstSubmit) this.stats.firstSubmit = shader.submitted;
        this.records.set(key, shader);
        if (!this.deferring) {
            this.#complete(shader);
            if (shader.error) throw shader.error;
            return shader;
        }
        if (!this.parallel && this.#fences) shader.fence = this.gl.fenceSync(this.gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        this.pending.push(shader);
        this.reported = false;
        return shader;
    }

    /**
     * Completes the links the driver finished, oldest first, within `budgetMs` of main-thread
     * time. Without the extension it completes the oldest one, and more while half the budget lasts.
     * @param {number} [budgetMs]
     * @returns {number} Programs completed (linked or failed).
     */
    Poll(budgetMs = DEFAULT_POLL_BUDGET_MS) {
        const pending = this.pending;
        if (!pending.length || this.gl.isContextLost?.()) return 0;
        const start = now(), gl = this.gl, status = this.completionStatus;
        let done = 0, polls = 0, kept = 0;
        for (let index = 0; index < pending.length; index++) {
            const shader = pending[index];
            if (!shader.link) continue; // completed by a synchronous use, or disposed
            const spent = now() - start;
            let finished = false;
            if (spent < budgetMs) {
                if (status) finished = polls++ < MAX_POLLS_PER_FRAME && Boolean(gl.getProgramParameter(shader.link.program, status));
                else if (shader.fence) finished = gl.getSyncParameter(shader.fence, gl.SYNC_STATUS) === gl.SIGNALED;
                else finished = done === 0 || spent < budgetMs / 2;
            }
            if (finished) { this.#complete(shader); done++; }
            else pending[kept++] = shader;
        }
        pending.length = kept;
        return done;
    }

    /**
     * Whether a pending (or failed) program can be used now. Not deferring: completes it (blocking).
     * Deferring: counts the draw as skipped and answers false.
     * @param {Shader} shader
     * @returns {boolean}
     */
    Settle(shader) {
        if (shader.link && !this.deferring) this.#complete(shader);
        if (shader.ready) return true;
        this.frame.skippedDraws++;
        this.stats.skippedDraws++;
        if (shader.kind === "pass") this.frame.skippedPasses++;
        return false;
    }

    /**
     * True when every program is ready to draw. A pass checks its programs before it starts, so it
     * is skipped whole (counted in `deferredPasses`) instead of drawn half. Not deferring: completes
     * pending programs (blocking). Null entries are ignored.
     * @param {...(Shader|null|undefined)} shaders
     * @returns {boolean}
     */
    Ready(...shaders) {
        let ready = true;
        for (const shader of shaders) {
            if (!shader) continue;
            if (shader.link && !this.deferring) this.#complete(shader);
            if (!shader.ready) ready = false;
        }
        if (!ready) this.frame.deferredPasses++;
        return ready;
    }

    /**
     * Completes every pending link now (blocking): after a synchronous render nothing is left
     * linking, as with a compile on first use.
     * @returns {number} Programs completed.
     */
    CompleteAll() {
        let done = 0;
        for (const shader of this.pending) if (shader.link) { this.#complete(shader); done++; }
        this.pending.length = 0;
        return done;
    }

    /**
     * Completes a program now (blocking until the driver finished its link) without counting a
     * skipped draw: for callers that need the answer at once (an editor's error check, a test).
     * @param {Shader} shader
     * @returns {boolean} True when it linked.
     */
    Await(shader) {
        if (shader.link) this.#complete(shader);
        return shader.ready;
    }

    /** Binds the placeholder program (it draws nothing). */
    UsePlaceholder() {
        let placeholder = this.placeholder;
        if (!placeholder?.ready) placeholder = this.placeholder = this.Synchronous(() => this.Request(PLACEHOLDER_VERTEX, PLACEHOLDER_FRAGMENT, "ProgramPipeline placeholder"));
        this.gl.useProgram(placeholder.program);
    }

    /**
     * Starts a frame: completes the finished links (within the budget) and resets the frame counts.
     * @param {number} [budgetMs]
     * @returns {void}
     */
    BeginFrame(budgetMs = DEFAULT_POLL_BUDGET_MS) {
        this.Poll(budgetMs);
        const frame = this.frame;
        frame.draws = frame.objects = frame.skippedDraws = frame.skippedPasses = frame.deferredPasses = 0;
        frame.complete = true;
    }

    /**
     * Ends a frame: records its counts (`readiness.frame`), and reports once when the queue drained
     * after draws had to wait.
     * @param {number} [draws] - Draw calls the frame made.
     * @returns {void}
     */
    EndFrame(draws = 0) {
        const frame = this.frame;
        frame.draws = draws;
        const pending = this.pendingCount;
        frame.complete = !frame.skippedDraws && !frame.deferredPasses && !pending;
        Object.assign(this.lastFrame, frame);
        if (pending) this.gl.flush?.();
        else if (!this.reported) {
            this.reported = true;
            const { ready, failed, skippedDraws } = this.stats;
            if (skippedDraws) {
                console.info(`Render3D: ${ready} programs linked without blocking in ${Math.round(this.stats.lastReady - this.stats.firstSubmit)} ms`
                    + `${failed ? ` (${failed} failed)` : ""}; ${skippedDraws} draws waited for them (longest completion ${this.stats.longestCompleteMs.toFixed(1)} ms).`);
            }
        }
    }

    /** @returns {ProgramReadiness} */
    get readiness() {
        const { requested, ready, failed, skippedDraws, firstSubmit, lastReady, longestCompleteMs } = this.stats;
        return {
            programs: { requested, ready, pending: this.pendingCount, failed },
            frame: { ...this.lastFrame },
            skippedDraws,
            compileMs: lastReady && firstSubmit ? lastReady - firstSubmit : 0,
            longestCompleteMs,
            parallel: this.parallel,
            deferring: this.deferring,
        };
    }

    /**
     * MF-14: the programs of this context, for tools (the Editor's shader list): each one's label,
     * kind, state, owner (the engine files holding its GLSL, or its ShaderMaterial asset; see
     * ShaderOwners.js) and its final stage sources (variant defines and edits applied, includes
     * expanded), in request order. The sources are the ones the pipeline already keeps to share
     * links; nothing is retained for this.
     * @returns {{ label: string, kind: string, state: "linked"|"pending"|"failed", error: string|null,
     *   owner: import("./ShaderOwners.js").ShaderOwner|null, vertex: string, fragment: string }[]}
     */
    Programs() {
        const out = [];
        for (const [key, shader] of this.records) {
            const split = key.indexOf("\u0000");
            const state = shader.error ? "failed" : shader.link ? "pending" : "linked";
            out.push({
                label: shader.label, kind: shader.kind, state, error: shader.error ? String(shader.error.message ?? shader.error) : null,
                owner: ShaderOwnerOf(shader.label), vertex: key.slice(0, split), fragment: key.slice(split + 1),
            });
        }
        return out;
    }

    /**
     * Deletes every program of the context (pending links are cancelled) and forgets them: the next
     * request compiles again. For a context that will not be drawn with again.
     * @returns {void}
     */
    Release() {
        for (const shader of this.records.values()) shader.Dispose();
        this.#forget();
        if (PIPELINES.get(this.gl) === this) PIPELINES.delete(this.gl);
    }

    #forget() {
        this.records.clear();
        this.pending.length = 0;
        this.placeholder = null;
    }

    #complete(shader) {
        if (shader.fence) { this.gl.deleteSync(shader.fence); shader.fence = null; }
        const start = now();
        if (shader.Complete()) this.stats.ready++;
        else this.stats.failed++;
        const end = now();
        this.stats.lastReady = end;
        this.stats.longestCompleteMs = Math.max(this.stats.longestCompleteMs, end - start);
    }
}
