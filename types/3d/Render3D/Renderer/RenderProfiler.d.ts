/** Passes with their own counters, in frame order. */
export const RENDER_PASSES: readonly ["shadow", "reflection", "color", "sky", "post", "grading"];
/** Renderer CPU phases reset at the start of every frame (caller phases such as `pose` are kept). */
export const RENDER_CPU_PHASES: readonly ["scene", "shadow", "reflection", "color", "post", "grading", "render"];
/** Passes that get a GPU timer scope (sky draws inside the color and reflection scopes). */
export const GPU_SCOPES: readonly ["shadow", "reflection", "color", "post", "grading"];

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
export interface ResourceLedgerSnapshot {
    buffers: ResourceKindCounters;
    textures: ResourceKindCounters;
    renderbuffers: ResourceKindCounters;
    total: { bytes: number; peakBytes: number };
    uploadBytes: number;
    lastFrameUploadBytes: number;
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
    BeginFrame(): void;
    Snapshot(): ResourceLedgerSnapshot;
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
