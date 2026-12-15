/**
 * Opt-in pass-level profiling for `WebGL3DRenderer` (see `WebGL3DRenderer.EnableProfiling`).
 *
 * Nothing here runs unless a renderer is given a profiler: a renderer without one draws exactly
 * as before, issues no queries and allocates nothing for profiling.
 *
 * - Pass counters: draw calls, triangles and vertices of each pass (`color`, `shadow`,
 *   `localShadows`, `probes`, `reflection`, `ao`, `decals`, `contact`, `ssr`, `sky`, `volumetric`, `taa`, `dof`, `motionBlur`, `bloom`, `lensFlare`, `post`, `grading`, `aa`). Mesh passes add up to the renderer's aggregate
 *   `stats.drawCalls`; `sky` matches `stats.sky`; `color.triangles` matches `stats.triangles`.
 * - CPU phases: milliseconds (`performance.now`) of the renderer's phases (`scene`: gathering and
 *   culling, then the submission of each pass, `render`: the whole call) and of any phase the
 *   caller times with `BeginCpu` / `EndCpu` (e.g. `pose` around animation and CPU skinning).
 * - GPU passes: `EXT_disjoint_timer_query_webgl2` TIME_ELAPSED queries scoped per pass, when the
 *   extension exists and `gpu: true` was asked for. Results arrive a few frames later (`Poll`).
 * - Resource ledger: counts and estimated bytes of the buffers, textures and renderbuffers
 *   created and deleted on the WebGL context while it is attached (see `ResourceLedger`).
 */
/** Passes with their own counters, in frame order. */
export const RENDER_PASSES: readonly ["shadow", "localShadows", "probes", "reflection", "ao", "decals", "contact", "ssr", "color", "sky", "volumetric", "taa", "dof", "motionBlur", "bloom", "lensFlare", "post", "grading", "aa"];
/** Renderer CPU phases reset at the start of every frame (caller phases such as `pose` are kept). */
export const RENDER_CPU_PHASES: readonly ["scene", "shadow", "localShadows", "probes", "reflection", "ao", "decals", "contact", "ssr", "color", "volumetric", "taa", "dof", "motionBlur", "bloom", "lensFlare", "post", "grading", "aa", "render"];
/**
 * Passes that get a GPU timer scope (sky draws inside the color and reflection scopes; the G15
 * `volumetric` scope interrupts the color scope between the opaque and the transparent meshes).
 */
export const GPU_SCOPES: readonly ["shadow", "localShadows", "probes", "reflection", "ao", "decals", "contact", "ssr", "color", "volumetric", "taa", "dof", "motionBlur", "bloom", "lensFlare", "post", "grading", "aa"];
/** Opt-in pass-level profiling for `WebGL3DRenderer` (see the module comment above). */
export class RenderProfiler {
    /**
     * @param {WebGL2RenderingContext} gl
     * @param {RenderProfilerOptions} [options]
     */
    constructor(gl: WebGL2RenderingContext, { passes, cpu, gpu, ledger }?: RenderProfilerOptions);
    gl: WebGL2RenderingContext;
    /** Frames begun since the profiler was created. */
    frame: number;
    inFrame: boolean;
    /** Per-pass counters of the last frame, or null when not counted. */
    /** @type {RenderPassCounters|null} */
    passes: RenderPassCounters | null;
    /** CPU milliseconds by phase (renderer phases of the last frame, caller phases as last measured). */
    /** @type {Record<string, number>|null} */
    cpu: Record<string, number> | null;
    /** @private @type {Record<string, number|undefined>|null} */
    private cpuStarts;
    /** @type {ResourceLedger|null} */
    ledger: ResourceLedger | null;
    /** @type {RenderProfilerGpu} */
    gpu: RenderProfilerGpu;
    /** @private @type {any} */
    private timer;
    /** Starts a frame: zeroes the pass counters and renderer phases, collects finished GPU queries. */
    BeginFrame(): void;
    /** Ends the frame begun by BeginFrame (its GPU results can now be published). */
    EndFrame(): void;
    /**
     * The counters of a pass (null when passes are not counted).
     * @param {string} name
     * @returns {RenderPassStats|null}
     */
    Pass(name: string): RenderPassStats | null;
    /**
     * Starts timing a CPU phase.
     * @param {string} name
     */
    BeginCpu(name: string): void;
    /**
     * Ends a CPU phase started with BeginCpu and returns its milliseconds (added to the frame's total).
     * @param {string} name
     * @returns {number}
     */
    EndCpu(name: string): number;
    /**
     * Opens the GPU timer scope of a pass (one scope at a time: WebGL timer queries do not nest).
     * @param {string} pass
     */
    BeginGpu(pass: string): void;
    /** Closes the open GPU timer scope. */
    EndGpu(): void;
    /**
     * Reads the GPU queries that finished. When every scope of a frame has a result, it becomes
     * `gpu.passes` (milliseconds by pass) and `gpu.frame`. A disjoint event discards what was in flight.
     * @returns {boolean} True when no query is still pending.
     */
    Poll(): boolean;
    /**
     * A plain snapshot of the last frame for reports.
     * @returns {RenderProfilerSnapshot}
     */
    Snapshot(): RenderProfilerSnapshot;
    /** Deletes the timer queries and detaches the ledger. */
    Dispose(): void;
}
/**
 * Counts and estimated bytes of a WebGL context's buffers, textures and renderbuffers: created,
 * deleted, live, current bytes and peak bytes per kind, a total, and the bytes uploaded during
 * the last frame (bufferData / bufferSubData / texImage / texSubImage).
 *
 * One ledger per context, shared by the renderers that attach it (reference counted). It wraps
 * the context's resource calls on the context object itself while attached and removes the
 * wrappers on the last Detach; it sees only resources created while attached. Bytes are
 * estimates: level 0 per texture image, 4/3 of it after generateMipmap, samples times the
 * size of a multisampled renderbuffer. Immutable textures (texStorage2D) count their exact mip
 * chain (six faces for a cube map), and a generateMipmap on them adds nothing. `Describe(texture)` gives a texture's
 * internal format, colour space and mip levels.
 */
export class ResourceLedger {
    /**
     * The context's ledger, attached (created on first use).
     * @param {WebGL2RenderingContext} gl
     * @returns {ResourceLedger}
     */
    static Attach(gl: WebGL2RenderingContext): ResourceLedger;
    /**
     * The context's ledger if one is attached.
     * @param {WebGL2RenderingContext} gl
     * @returns {ResourceLedger|null}
     */
    static Of(gl: WebGL2RenderingContext): ResourceLedger | null;
    /** @param {WebGL2RenderingContext} gl */
    constructor(gl: WebGL2RenderingContext);
    gl: WebGL2RenderingContext;
    attached: number;
    /** @type {ResourceKindCounters} */
    buffers: ResourceKindCounters;
    /** @type {ResourceKindCounters} */
    textures: ResourceKindCounters;
    /** @type {ResourceKindCounters} */
    renderbuffers: ResourceKindCounters;
    /** @type {{bytes: number, peakBytes: number}} */
    total: {
        bytes: number;
        peakBytes: number;
    };
    /** Bytes sent to the GPU since the last BeginFrame, and in the frame before it. */
    uploadBytes: number;
    lastFrameUploadBytes: number;
    /**
     * Named render targets registered by renderers (e.g. `sceneHdr` with `hdr: true`): their
     * descriptor and bytes. Listed in Snapshot as `targets` only when there is at least one.
     * @type {Map<string, RenderTargetDescriptor>}
     */
    targets: Map<string, RenderTargetDescriptor>;
    /** @private */
    private entries;
    /** @private @type {Record<string, Function>|null} */
    private originals;
    /** @private @type {Map<number, number>|null} */
    private formatBytes;
    /** @private */
    private binding;
    /** Starts a frame's upload count. */
    BeginFrame(): void;
    /**
     * A plain copy of the counters (and of the named targets, when any is registered).
     * @returns {ResourceLedgerSnapshot}
     */
    Snapshot(): ResourceLedgerSnapshot;
    /**
     * Registers (or updates) a named render target: `{ format, samples, scale, colorSpace, width,
     * height, bytes, ... }`. Its GPU memory is already counted under textures / renderbuffers;
     * this names it for reports.
     * @param {string} name
     * @param {RenderTargetDescriptor} descriptor
     */
    SetTarget(name: string, descriptor: RenderTargetDescriptor): void;
    /**
     * Removes a named render target.
     * @param {string} name
     */
    DeleteTarget(name: string): void;
    /** Releases one attachment; the last one removes the wrappers. */
    Detach(): void;
    /**
     * A tracked texture's internal format (constant name), colour space ("srgb" for SRGB8 /
     * SRGB8_ALPHA8, else "linear"), mip levels and estimated bytes; null when not tracked.
     * @param {WebGLTexture} texture
     * @returns {ResourceLedgerTexture|null}
     */
    Describe(texture: WebGLTexture): ResourceLedgerTexture | null;
    #private;
}
export type RenderPassName = (typeof RENDER_PASSES)[number];
export type RenderPassStats = {
    drawCalls: number;
    triangles: number;
    vertices: number;
};
export type RenderPassCounters = Record<RenderPassName, RenderPassStats>;
export type RenderProfilerOptions = {
    /**
     * - Count draws, triangles and vertices per pass.
     */
    passes?: boolean;
    /**
     * - Time CPU phases with performance.now.
     */
    cpu?: boolean;
    /**
     * - Time passes with EXT_disjoint_timer_query_webgl2 when available.
     */
    gpu?: boolean;
    /**
     * - Attach the context's resource ledger.
     */
    ledger?: boolean;
};
export type ResourceKindCounters = {
    created: number;
    deleted: number;
    live: number;
    bytes: number;
    peakBytes: number;
};
/**
 * A named render target registered in the ledger (e.g. `sceneHdr` with `hdr: true`). Its GPU
 * memory is also counted under `textures` / `renderbuffers`; the entry names it for reports.
 */
export type RenderTargetDescriptor = {
    /**
     * - Colour format, e.g. "RGBA16F" or "RGBA8".
     */
    format: string;
    /**
     * - Depth format when the target has its own depth, e.g. "DEPTH_COMPONENT24".
     */
    depthFormat?: string;
    /**
     * - MSAA samples (0: single-sampled).
     */
    samples: number;
    /**
     * - Size relative to the canvas.
     */
    scale: number;
    /**
     * - "scene" (scene-referred values) or "display" (display-referred, 0–1).
     */
    colorSpace: string;
    width: number;
    height: number;
    colorBytes?: number;
    depthBytes?: number;
    /**
     * - Total bytes of the target's images.
     */
    bytes: number;
};
export type ResourceLedgerSnapshot = {
    buffers: ResourceKindCounters;
    textures: ResourceKindCounters;
    renderbuffers: ResourceKindCounters;
    total: {
        bytes: number;
        peakBytes: number;
    };
    uploadBytes: number;
    lastFrameUploadBytes: number;
    /**
     * - Named render targets, present only when at least one is registered.
     */
    targets?: Record<string, RenderTargetDescriptor>;
};
export type ResourceLedgerTexture = {
    internalFormat: string | number | null;
    colorSpace: "srgb" | "linear";
    width: number;
    height: number;
    levels: number;
    bytes: number;
};
export type RenderProfilerGpu = {
    requested: boolean;
    supported: boolean;
    scopes: string[];
    /**
     * - Frame serial of `passes`, -1 until a frame resolves.
     */
    frame: number;
    /**
     * - GPU milliseconds by pass of the last resolved frame.
     */
    passes: Record<string, number> | null;
    disjoint: number;
    dropped: number;
};
export type RenderProfilerSnapshot = {
    frame: number;
    passes: RenderPassCounters | null;
    cpu: Record<string, number> | null;
    gpu: RenderProfilerGpu;
    ledger: ResourceLedgerSnapshot | null;
};
