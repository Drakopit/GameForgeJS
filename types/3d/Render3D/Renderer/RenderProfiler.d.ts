/** Passes with their own counters, in frame order. */
export const RENDER_PASSES: readonly ["shadow", "reflection", "color", "sky", "bloom", "post", "grading", "aa"];
/** Renderer CPU phases reset at the start of every frame (caller phases such as `pose` are kept). */
export const RENDER_CPU_PHASES: readonly ["scene", "shadow", "reflection", "color", "bloom", "post", "grading", "aa", "render"];
/** Passes that get a GPU timer scope (sky draws inside the color and reflection scopes). */
export const GPU_SCOPES: readonly ["shadow", "reflection", "color", "bloom", "post", "grading", "aa"];

export type RenderPassName = typeof RENDER_PASSES[number];
export interface RenderPassStats {
    drawCalls: number;
    triangles: number;
    vertices: number;
}
export type RenderPassCounters = Record<RenderPassName, RenderPassStats>;
export interface RenderProfilerOptions {
    /** Count draws, triangles and vertices per pass (default true). */
    passes?: boolean;
    /** Time CPU phases with performance.now (default true). */
    cpu?: boolean;
    /** Time passes with EXT_disjoint_timer_query_webgl2 when available (default false). */
    gpu?: boolean;
    /** Attach the context's resource ledger (default false). */
    ledger?: boolean;
}
export interface ResourceKindCounters {
    created: number;
    deleted: number;
    live: number;
    bytes: number;
    peakBytes: number;
}
/**
 * A named render target registered in the ledger (e.g. `sceneHdr` with `hdr: true`). Its GPU
 * memory is also counted under `textures` / `renderbuffers`; the entry names it for reports.
 */
export interface RenderTargetDescriptor {
    /** Colour format, e.g. "RGBA16F" or "RGBA8". */
    format: string;
    /** Depth format when the target has its own depth, e.g. "DEPTH_COMPONENT24". */
    depthFormat?: string;
    /** MSAA samples (0: single-sampled). */
    samples: number;
    /** Size relative to the canvas. */
    scale: number;
    /** "scene" (scene-referred values) or "display" (display-referred, 0–1). */
    colorSpace: string;
    width: number;
    height: number;
    colorBytes?: number;
    depthBytes?: number;
    /** Total bytes of the target's images. */
    bytes: number;
}
export interface ResourceLedgerSnapshot {
    buffers: ResourceKindCounters;
    textures: ResourceKindCounters;
    renderbuffers: ResourceKindCounters;
    total: { bytes: number; peakBytes: number };
    uploadBytes: number;
    lastFrameUploadBytes: number;
    /** Named render targets, present only when at least one is registered. */
    targets?: Record<string, RenderTargetDescriptor>;
}
export interface RenderProfilerGpu {
    requested: boolean;
    supported: boolean;
    scopes: string[];
    /** Frame serial of `passes`, -1 until a frame resolves. */
    frame: number;
    /** GPU milliseconds by pass of the last resolved frame. */
    passes: Record<string, number> | null;
    disjoint: number;
    dropped: number;
}
export interface RenderProfilerSnapshot {
    frame: number;
    passes: RenderPassCounters | null;
    cpu: Record<string, number> | null;
    gpu: RenderProfilerGpu;
    ledger: ResourceLedgerSnapshot | null;
}

/** Opt-in pass-level profiling for `WebGL3DRenderer` (see `WebGL3DRenderer.EnableProfiling`). */
export class RenderProfiler {
    constructor(gl: WebGL2RenderingContext, options?: RenderProfilerOptions);
    gl: WebGL2RenderingContext;
    frame: number;
    inFrame: boolean;
    passes: RenderPassCounters | null;
    cpu: Record<string, number> | null;
    ledger: ResourceLedger | null;
    gpu: RenderProfilerGpu;
    BeginFrame(): void;
    EndFrame(): void;
    Pass(name: string): RenderPassStats | null;
    BeginCpu(name: string): void;
    EndCpu(name: string): number;
    BeginGpu(pass: string): void;
    EndGpu(): void;
    /** Reads finished GPU queries; true when none is pending. */
    Poll(): boolean;
    Snapshot(): RenderProfilerSnapshot;
    Dispose(): void;
}

/** Counts and estimated bytes of a WebGL context's buffers, textures and renderbuffers. */
export class ResourceLedger {
    static Attach(gl: WebGL2RenderingContext): ResourceLedger;
    static Of(gl: WebGL2RenderingContext): ResourceLedger | null;
    constructor(gl: WebGL2RenderingContext);
    gl: WebGL2RenderingContext;
    attached: number;
    buffers: ResourceKindCounters;
    textures: ResourceKindCounters;
    renderbuffers: ResourceKindCounters;
    total: { bytes: number; peakBytes: number };
    uploadBytes: number;
    lastFrameUploadBytes: number;
    /** Named render targets registered by renderers. */
    targets: Map<string, RenderTargetDescriptor>;
    BeginFrame(): void;
    Snapshot(): ResourceLedgerSnapshot;
    /** Registers (or updates) a named render target. */
    SetTarget(name: string, descriptor: RenderTargetDescriptor): void;
    /** Removes a named render target. */
    DeleteTarget(name: string): void;
    Detach(): void;
    /** A tracked texture's internal format, colour space, level-0 size, mip levels and bytes; null when not tracked. */
    Describe(texture: WebGLTexture): ResourceLedgerTexture | null;
}
export interface ResourceLedgerTexture {
    internalFormat: string | number | null;
    colorSpace: "srgb" | "linear";
    width: number;
    height: number;
    levels: number;
    bytes: number;
}
