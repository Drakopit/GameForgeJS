/**
 * WebGL2 renderer for `Scene3D`, including lit materials, skyboxes and shadows.
 *
 * Meshes with a `GpuSkin` (`SkeletalAnimator` with `skinning: "gpu"`) are skinned in the vertex
 * shader and `InstancedMesh`es draw all their instances in one call; both use program variants
 * of the built-in shaders (and of ShaderMaterials built on `gfEmitVertex`). Shadow casters are
 * culled against the light's frustum.
 *
 * @param {HTMLCanvasElement|Screen3D} canvasOrScreen - Destination canvas or screen wrapper.
 * @param {Object} [options] - Renderer settings.
 * @param {number[]} [options.clearColor] - Default RGBA clear color.
 * @param {boolean} [options.antialias=true] - Request browser multisampling.
 * @param {number} [options.pixelRatio=1] - Drawing-buffer pixels per CSS pixel (see `pixelRatio`).
 * @param {boolean} [options.hdr=false] - Opt-in HDR scene target (see `hdrActive`): the scene
 *   renders into an RGBA16F target when `EXT_color_buffer_float` (or `EXT_color_buffer_half_float`)
 *   exists, and is resolved to the output by the output transform below. Without the extension
 *   the renderer silently keeps the LDR path. Off: nothing is probed, allocated or drawn differently.
 * @param {number} [options.exposure=1] - Scene-linear multiplier applied in the HDR resolve, before
 *   the curve (see `exposure`). Needs `hdrActive`.
 * @param {"none"|"aces-fit-gamma22"|"aces-fit-srgb"} [options.outputTransform="none"] - Tone curve and
 *   display encode of the HDR resolve (see `outputTransform`). "none" with exposure 1 is
 *   HDR-container mode (a clamp). Needs `hdrActive`: the LDR fallback ignores it.
 * @param {"msaa"|"fxaa"|"none"|null} [options.aa=null] - H6 anti-aliasing mode (see `aa`); null keeps
 *   the pre-H6 behaviour of `antialias`.
 * @param {boolean|Partial<BloomSettings>|null} [options.bloom=null] - H5 bloom (see `bloom`).
 */
export class WebGL3DRenderer {
    /**
     * Deletes the shader programs compiled for a WebGL context. Programs outlive renderers on
     * purpose (a level change keeps its canvas and context and does not recompile, see
     * `Screen3D.Release`); call this when the context will not be drawn with again, e.g. when
     * the game that owns the canvas is disposed (`module3D` does). Nothing is deleted while a
     * renderer that is not disposed still draws on the context.
     * @param {WebGL2RenderingContext} gl
     * @returns {boolean} True when the context's programs were deleted (or there were none).
     */
    static ReleaseContext(gl: WebGL2RenderingContext): boolean;
    constructor(canvasOrScreen: any, { clearColor, antialias, pixelRatio, autoResize, assets, hdr, exposure, outputTransform, aa, bloom, }?: {
        clearColor?: number[];
        antialias?: boolean;
        pixelRatio?: number;
        autoResize?: boolean;
        assets?: any;
        hdr?: boolean;
        exposure?: number;
        outputTransform?: OutputTransform;
        aa?: AntiAliasMode | null;
        bloom?: boolean | Partial<BloomSettings> | null;
    });
    /**
     * Read-only: true when the scene renders into the RGBA16F HDR target. False by default, and
     * when `hdr: true` was asked for but the GPU cannot render to half floats (the LDR path then
     * draws, silently; `stats.hdr` is "unavailable").
     */
    get hdrActive(): boolean;
    /**
     * Read-only: the HDR state when `hdr: true` was asked for, null otherwise (a copy). `reason`
     * says why the renderer fell back to LDR ("no-extension", or on the first frame
     * "resolve-program" / "incomplete-framebuffer"); null while active.
     */
    get hdrStatus(): { active: boolean; extension: string | null; reason: string | null } | null;
    /**
     * The HDR resolve's tone curve and display encode: "none" (a clamp; with `exposure` 1 this is
     * HDR-container mode), "aces-fit-gamma22" (the #49 pilot's ACES fit and pow 1/2.2) or
     * "aces-fit-srgb" (the same curve, exact sRGB OETF). Applied only while `hdrActive`.
     * Setting an unknown name throws a TypeError.
     */
    get outputTransform(): OutputTransform;
    set outputTransform(value: OutputTransform);
    /**
     * H6: the anti-aliasing mode, or null (the default) for the pre-H6 behaviour of `antialias`
     * (the canvas's multisampling; HDR and post frames single-sampled). Writable; read every frame.
     * "msaa": every main-pass target is multisampled (4×), `post` and `hdr` frames included;
     * "fxaa": FXAA 3.11 over the finished LDR frame as the last pass; "none": single-sampled.
     * Setting an unknown mode throws a TypeError.
     */
    get aa(): AntiAliasMode | null;
    set aa(value: AntiAliasMode | null);
    /**
     * H5: the bloom settings (read every frame, so they can be changed in place), or null when off.
     * Set `true` for the defaults, an object to override them, `false` / null to turn it off.
     */
    get bloom(): BloomSettings | null;
    set bloom(value: boolean | Partial<BloomSettings> | null);
    /**
     * HDR exposure: a scene-linear multiplier applied in the HDR resolve, before the output
     * transform's curve (only while `hdrActive`). `ColorGrading.exposure` stays display-referred.
     */
    exposure: number;
    autoResize: boolean;
    canvas: any;
    gl: any;
    /**
     * The frame is multisampled: without `aa`, the canvas (offscreen targets that replace it are
     * too, except the HDR and post targets); with `aa`, true for "msaa" only.
     */
    antialias: boolean;
    clearColor: number[];
    assets: any;
    /** ShaderMaterial programs by stage sources: { shader } or { error } (shared per WebGL context). */
    materialPrograms: any;
    /** Built-in program variants by flags and sources (see VARIANT; shared per WebGL context). */
    variantPrograms: any;
    builtinPrograms: any;
    subdivisionCache: WeakMap<object, any>;
    warnings: Set<any>;
    /** A ShaderMaterial of domain "post" applied to the finished frame (see SetPostProcess). */
    postProcess: any;
    /**
     * Drawing-buffer pixels per CSS pixel of the canvas: below 1 renders faster and softer,
     * above 1 sharper (e.g. `devicePixelRatio`). The canvas is resized to match every frame.
     */
    pixelRatio: number;
    renderQueue: RenderQueue3D;
    shadowQueue: RenderQueue3D;
    /**
     * visible / culled / triangles / instances: main camera pass only. drawCalls: every mesh
     * draw of the frame (shadow, reflection and main passes). shadowCasters / shadowCulled:
     * the shadow pass. sky / grading: full-screen sky and colour-grading passes (0 or 1).
     */
    stats: {
        visible: number;
        culled: number;
        triangles: number;
        instances: number;
        drawCalls: number;
        sky: number;
        shadowCasters: number;
        shadowCulled: number;
        grading: number;
        /** Present only with `hdr: true`: "rgba16f" when active, "unavailable" after the silent LDR fallback. */
        hdr?: "rgba16f" | "unavailable";
        /** Present only with `bloom` set: the mip levels the bloom drew this frame (0 while disabled). */
        bloom?: number;
        /** Present only with an explicit `aa`: the mode the frame was drawn with. */
        aa?: AntiAliasMode;
        /** Per-pass counters, present only while profiling with pass counters (see EnableProfiling). */
        passes?: RenderPassCounters;
        /** Present only once an EnvironmentLight was baked: "ready", or "unavailable" (no EXT_color_buffer_float). */
        ibl?: "ready" | "unavailable";
    };
    drawCalls: number;
    /** The opt-in RenderProfiler (null: no profiling work at all; see EnableProfiling). */
    profiler: RenderProfiler | null;
    /** Counters of the pass being drawn while pass counting is on (null otherwise). */
    passCounter: RenderPassStats | null;
    skinTextures: WeakMap<object, any>;
    instanceStates: WeakMap<object, any>;
    /**
     * Per-instance culling and LOD (opt-in on an InstancedMesh: `cullInstances`, `lod`): the
     * culler, the scratch stream each pass packs, the planes of the pass and what the main
     * pass drew (`instanceStats`: packed meshes' instances and triangles; `cullMs`: CPU time
     * of the frame's LOD selection and culling / packing, uploads excluded).
     */
    instanceCuller: InstanceCuller;
    instancePack: { matrices: Float32Array; colors: Float32Array };
    instancePlanes: { serial: number; planes: Float64Array; shadow: Float64Array };
    instanceStats: { meshes: number; instances: number; triangles: number; cullMs: number; counting: boolean };
    geometryCache: WeakMap<object, any>;
    textureCache: Map<any, any>;
    shadowCache: WeakMap<object, any>;
    /** Sky textures by image (panoramas, cubemap crosses) and cubemaps by their first face. */
    skyTextures: WeakMap<object, any>;
    skyCubes: WeakMap<object, any>;
    /** Sky programs by GLSL source; Sky descriptors of legacy Skyboxes. */
    skyPrograms: Map<any, any>;
    /** Sky-with-layers programs by sky GLSL, then by layer key; layer keys by Sky (see #skyLayerProgram). */
    skyLayerPrograms: Map<any, any>;
    skyLayerKeys: WeakMap<object, any>;
    /** Colour-grading LUT textures by image; the grading target (see #getGradeTarget). */
    lutTextures: WeakMap<object, any>;
    gradeTarget: {
        framebuffer: any;
        resolveFramebuffer: any;
        color: any;
        depth: any;
        msaa: any;
        width: number;
        height: number;
        samples: number;
        direct: any;
    };
    /**
     * Named offscreen targets this renderer owns, by name, mirrored into the context's
     * ResourceLedger while one is attached. Empty unless an opt-in path (e.g. `hdr: true`) allocates one.
     */
    renderTargets: Map<string, RenderTargetDescriptor>;
    /** The HDR scene target (`hdr: true`) and its LDR intermediate for post shaders. */
    sceneHdrTarget: { framebuffer: any; color: any; depth: any; ownDepth: any; width: number; height: number } | null;
    ldrTarget: { framebuffer: any; color: any; depth: any; width: number; height: number } | null;
    legacySkies: WeakMap<object, any>;
    skyDraws: number;
    ownedBuffers: Set<any>;
    ownedVertexArrays: Set<any>;
    ownedTextures: Set<any>;
    ownedFramebuffers: Set<any>;
    usedTextures: Set<any>;
    lightViewProjection: Float32Array<ArrayBuffer>;
    /**
     * Per-frame state reused every frame: the scene's renderables and lights are gathered once
     * per Render (not once per pass or per draw), and the passes fill reused arrays.
     */
    frame: {
        serial: number;
        objects: any[];
        drawn: any[];
        casters: any[];
        shadowCasters: any[];
        reflectable: any[];
        reflected: any[];
        ambient: any;
        hemisphere: any;
        directional: any;
        shadowLight: any;
        firstPoint: any;
        points: any[];
        spots: any[];
        /** G16: the copy of the opaque pass while the main pass draws its transparent meshes (null otherwise). */
        sceneCopy: any;
    };
    /** Scratch matrices (no Mat4 is created while rendering). */
    scratch: {
        model: Float32Array<ArrayBuffer>;
        normal: Float32Array<ArrayBuffer>;
        identity: Float32Array<ArrayBuffer>;
        lightView: Float32Array<ArrayBuffer>;
        lightProjection: Float32Array<ArrayBuffer>;
        viewProjection: Float32Array<ArrayBuffer>;
        inverse: Float32Array<ArrayBuffer>;
        mirror: Float32Array<ArrayBuffer>;
        reflectedView: Float32Array<ArrayBuffer>;
        reflectionMatrix: Float32Array<ArrayBuffer>;
        corners: Float64Array<ArrayBuffer>;
        rect: Float64Array<ArrayBuffer>;
        resolution: number[];
        skyRay: Float32Array<ArrayBuffer>;
        sunColor: number[];
        fogHeight: number[];
        windSway: Float32Array<ArrayBuffer>;
        windForce: Float32Array<ArrayBuffer>;
        waterFlow: Float32Array<ArrayBuffer>;
        waterDeep: Float32Array<ArrayBuffer>;
        waterShore: Float32Array<ArrayBuffer>;
        waterFoam: Float32Array<ArrayBuffer>;
        waterState: Float32Array<ArrayBuffer>;
        waterBanks: Float32Array<ArrayBuffer>;
        waterOptics: Float32Array<ArrayBuffer>;
        inverseProjection: Float32Array<ArrayBuffer>;
        grade: Float32Array<ArrayBuffer>;
        instanceClip: Float32Array<ArrayBuffer>;
    };
    reflectedCamera: {
        position: number[];
        projectionMatrix: any;
        viewMatrix: Float32Array<ArrayBuffer>;
    };
    reflectionState: {
        texture: any;
        matrix: Float32Array<ArrayBuffer>;
    };
    /** G16: the scene-copy target (colour and depth of the opaque pass; null until a frame needs it). */
    /** H5 / H6 (opt-in): the bloom mip chain, the RGBA8 target FXAA reads, their linear sampler, `aa: "msaa"` renderbuffers, the bloom levels of the last frame. */
    bloomTarget: { width: number; height: number; count: number; format: "RGBA8" | "RGBA16F"; levels: { framebuffer: any; texture: any; width: number; height: number }[] } | null;
    fxaaTarget: { framebuffer: any; color: any; width: number; height: number } | null;
    linearSampler: any;
    ownedRenderbuffers: Set<any>;
    bloomLevels: number;
    sceneCopyTarget: { framebuffer: any; color: any; depth: any; width: number; height: number; format: "RGBA8" | "RGBA16F" | null } | null;
    /** G16: per ShaderMaterial asset, whether its fragment stage reads uSceneColor / uSceneDepth. */
    sceneSamplers: WeakMap<object, { fragment: string; value: boolean }>;
    /** G16: how many scene copies this renderer has taken (one per frame that draws scene-reading water). */
    sceneCopies: number;
    shadowResult: {
        light: any;
        texture: any;
        matrix: Float32Array<ArrayBuffer>;
        casters: number;
        culled: number;
    };
    /** The fitted shadow box of the last frame (light-space width and height), for tools and tests. */
    shadowFit: {
        width: number;
        height: number;
        texels: number;
        fitted: boolean;
    };
    /** Shadow-map texels rasterized this frame: [x, y, width, height]. */
    shadowScissor: number[];
    /** Per program: the frame and pass whose shared uniforms it already holds. */
    programStamps: WeakMap<object, any>;
    /** Built-in variant programs by name and flags, and ShaderMaterial programs by asset (memoized lookups). */
    variantShaders: any;
    assetPrograms: WeakMap<object, any>;
    builtinSources: {
        [k: string]: string[];
    };
    standardShader: any;
    unlitShader: any;
    shadowShader: any;
    celestialShader: any;
    /**
     * Draws one scene from a supplied or scene-owned camera.
     * @param {Scene3D} scene - Scene to render.
     * @param {PerspectiveCamera} [camera] - Camera override.
     * @returns {void}
     */
    Render(scene: Scene3D, camera?: PerspectiveCamera): void;
    passSerial: number;
    /**
     * Applies a full-screen `post` ShaderMaterial to every rendered frame, or removes it (null).
     * Its fragment stage reads `uSceneColor` / `uSceneDepth` (sampler2D), `vUv`, `uResolution`,
     * `uTime`, `uCameraNear` / `uCameraFar` and its own properties, and writes `outColor`.
     * @param {ShaderMaterial|null} material
     * @returns {void}
     */
    SetPostProcess(material: ShaderMaterial | null): void;
    /**
     * The compile or link error of a ShaderMaterial asset's program, compiling it now if needed
     * (the renderer otherwise compiles lazily on the first draw and logs the error once). Null when
     * it compiles. For editors that report errors as the user types.
     * @param {import("../Shader/ShaderAsset.js").ShaderAsset} asset
     * @returns {string|null}
     */
    ShaderAssetError(asset: import("../Shader/ShaderAsset.js").ShaderAsset): string | null;
    /**
     * Deletes the ShaderMaterial programs of this WebGL context (every variant, main and shadow)
     * except those the assets in `keep` draw with, e.g. a live shader preview dropping the programs
     * of earlier revisions of a graph. Sky, grading and built-in programs are not touched. A renderer
     * that draws a deleted program again compiles it again (nothing breaks, it only costs a compile).
     * @param {{keep?: Iterable<import("../Shader/ShaderAsset.js").ShaderAsset>}} [options]
     * @returns {number} The number of programs deleted.
     */
    ReleaseMaterialPrograms({ keep }?: {
        keep?: Iterable<import("../Shader/ShaderAsset.js").ShaderAsset>;
    }): number;
    /**
     * Releases shader programs, caches and GPU-owned resources.
     * @returns {void}
     */
    Dispose(): void;
    /**
     * Turns on opt-in profiling (see RenderProfiler): per-pass draw / triangle / vertex counters in
     * `stats.passes`, CPU phase timings, GPU timer queries per pass where
     * `EXT_disjoint_timer_query_webgl2` exists, and the context's resource ledger. Calling it again
     * replaces the profiler. Off by default; a renderer without a profiler does none of this work.
     */
    EnableProfiling(options?: RenderProfilerOptions): RenderProfiler;
    /** Turns profiling off: deletes its queries, detaches the ledger and removes `stats.passes`. */
    DisableProfiling(): void;
    /**
     * Read-only: the image-based lighting baked for the last EnvironmentLight drawn (null without
     * one). `specular` (cube) and `brdfLut` (2D) are this renderer's textures, for tools.
     */
    get environmentLighting(): {
        state: "ready" | "unavailable";
        reason?: string;
        light: EnvironmentLight;
        version: number;
        specular?: WebGLTexture;
        brdfLut: WebGLTexture | null;
        lutSize: number;
        size?: number;
        levels?: number;
        sourceSize?: number;
        irradiance?: Float32Array;
        bytes?: number;
        ms?: number;
    } | null;
    /**
     * Precomputes an EnvironmentLight now (load time) instead of on the first frame that draws it.
     * Returns `light.bake`, or null while the source is not ready (images loading, no scene sky).
     */
    BakeEnvironment(light: EnvironmentLight, scene?: Scene3D | null): EnvironmentBake | null;
    disposed: boolean;
    postTarget: {
        framebuffer: any;
        color: any;
        depth: any;
    };
    whiteTexture: any;
    normalTexture: any;
    blackTexture: any;
    grayTexture: any;
    clearTexture: any;
    emptyVertexArray: any;
    activeReflection: {
        texture: any;
        matrix: Float32Array<ArrayBuffer>;
    };
    reflectionTarget: {
        framebuffer: any;
        color: any;
        depth: any;
    };
    reflectionClip: any;
    #private;
}
import { RenderQueue3D } from './RenderQueue3D.js';
import { RenderProfiler, RenderProfilerOptions, RenderPassCounters, RenderPassStats, RenderTargetDescriptor } from './RenderProfiler.js';
import { OutputTransform } from '../Grading/OutputTransform.js';
import { BloomSettings } from '../Post/Bloom.js';
/** H6 anti-aliasing modes of `WebGL3DRenderer.aa`. */
export type AntiAliasMode = "msaa" | "fxaa" | "none";
import { EnvironmentLight, EnvironmentBake } from '../Light/EnvironmentLight.js';
import { Scene3D } from '../Scene/Scene3D.js';
import { InstanceCuller } from '../Mesh/InstanceCulling.js';
