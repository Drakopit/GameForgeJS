/**
 * WebGL2 renderer for `Scene3D`, including lit materials, skies and shadows.
 *
 * Meshes with a `GpuSkin` (`SkeletalAnimator` with `skinning: "gpu"`) are skinned in the vertex
 * shader and `InstancedMesh`es draw all their instances in one call; both use program variants
 * of the built-in shaders (and of ShaderMaterials built on `gfEmitVertex`). Shadow casters are
 * culled against the light's frustum.
 *
 * @param {HTMLCanvasElement|Screen3D} canvasOrScreen - Destination canvas or screen wrapper.
 * @param {Object} [options] - Renderer settings.
 * @param {number[]} [options.clearColor] - Default RGBA clear color.
 * @param {boolean} [options.antialias=true] - Without `aa`: false picks `aa: "none"` (no anti-aliasing,
 *   as before #113); true (the default) leaves FXAA. With `aa: null`: request browser multisampling
 *   (the pre-H6 behaviour). Ignored with an explicit `aa` mode.
 * @param {number} [options.pixelRatio=1] - Drawing-buffer pixels per CSS pixel (see `pixelRatio`).
 * @param {boolean} [options.hdr=false] - Opt-in HDR scene target (see `hdrActive`): the scene
 *   renders into an RGBA16F target when `EXT_color_buffer_float` (or `EXT_color_buffer_half_float`)
 *   exists, and is resolved to the output by the output transform below. Without the extension
 *   the renderer silently keeps the LDR path. Off: nothing is probed, allocated or drawn differently.
 * @param {number} [options.exposure=1] - Scene-linear multiplier applied in the HDR resolve, before
 *   the curve (see `exposure`). Needs `hdrActive`.
 * @param {OutputTransform} [options.outputTransform="none"] - Tone curve and
 *   display encode of the HDR resolve (see `outputTransform` and Grading/OutputTransform.js). "none"
 *   with exposure 1 is HDR-container mode (a clamp). Needs `hdrActive`: the LDR fallback ignores it.
 * @param {"msaa"|"fxaa"|"none"|"taa"|null} [options.aa="fxaa"] - H6 anti-aliasing (see `aa`). Left out it
 *   is "fxaa" (#113, the owner's default in AAA-GAP H6), or "none" when `antialias: false` is given;
 *   "msaa" also multisamples the HDR and post targets; "taa" (AAA-07) is temporal anti-aliasing
 *   (see `taa`); an explicit null keeps the pre-H6 behaviour of `antialias` (the canvas's
 *   multisampling; HDR and post frames single-sampled).
 * @param {boolean|Object|null} [options.taa=null] - AAA-07 TAA settings, used while `aa` is "taa"
 *   (see `taa` and Post/Taa.js).
 * @param {boolean|Object|null} [options.bloom=null] - H5 bloom (see `bloom` and Post/Bloom.js).
 * @param {boolean|Object|null} [options.ao=null] - G7 ambient occlusion (see `ao` and Post/Gtao.js).
 * @param {"auto"|"scene"} [options.lightSelection="auto"] - SC2-09 (see `lightSelection` and
 *   Light/LightAssignment.js): with more than 4 point or 2 spot lights, "auto" lights each mesh with
 *   its own most relevant 4 + 2; "scene" keeps the first 4 + 2 of the scene for every mesh. A scene
 *   within the limits draws the same either way.
 * @param {boolean|Object|null} [options.localShadows=true] - AAA-09 atlas and budget of the point /
 *   spot light shadows (see `localShadows` and Light/LocalShadows.js); only lights with `castShadow`
 *   get one. false / null: none.
 * @param {boolean|Object|null} [options.contactShadows=null] - AAA-09 screen-space contact shadows
 *   (see `contactShadows` and Post/ContactShadows.js).
 * @param {boolean|Object|null} [options.motionBlur=null] - AAA-08 per-pixel motion blur over the
 *   velocity buffer (see `motionBlur` and Post/MotionBlur.js).
 * @param {boolean|Object|null} [options.dof=null] - AAA-08 depth of field (see `dof` and Post/DepthOfField.js).
 * @param {boolean|Object|null} [options.lensFlare=null] - AAA-08 lens flare and lens dirt (see
 *   `lensFlare` and Post/LensFlare.js).
 * @param {boolean|Object|null} [options.clusteredLighting=null] - #181 clustered forward lighting:
 *   every point and spot light of a fragment's cluster, no 4 + 2 limit per mesh (see
 *   `clusteredLighting` and Light/ClusteredLights.js). Null / false: off.
 */
export class WebGL3DRenderer {
    /**
     * MF-13: forgets everything kept per WebGL context for a context that was lost: the shared
     * programs (`ContextPrograms`), the program pipeline and every Texture's upload (they upload
     * again on their next use). Nothing is deleted: the objects of a lost context are already
     * invalid. Call it before drawing on the restored context with new renderers.
     * @param {WebGL2RenderingContext} gl
     * @returns {void}
     */
    static ForgetContext(gl: WebGL2RenderingContext): void;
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
    /**
     * @param {any} canvasOrScreen - Destination canvas (HTMLCanvasElement) or Screen3D.
     * @param {WebGL3DRendererOptions} [options] - Renderer settings (see the class).
     */
    constructor(canvasOrScreen: any, { clearColor, antialias, pixelRatio, autoResize, assets, hdr, exposure, outputTransform, aa, bloom, ao, volumetric, ssr, taa, probeBudget, lightSelection, localShadows, contactShadows, motionBlur, dof, lensFlare, clusteredLighting, }?: WebGL3DRendererOptions);
    /**
     * MF-13: the WebGL context was lost (`webglcontextlost`): frames draw nothing and `readiness`
     * is not ready. A renderer does not come back by itself: its owner makes a new one on the
     * restored context (see `Level3D`, `ForgetContext`, `Options`).
     * @type {boolean}
     */
    contextLost: boolean;
    canvas: any;
    gl: any;
    /**
     * The frame is multisampled: with `aa: null`, the canvas (offscreen targets that replace it
     * are too, except the HDR and post targets); otherwise true for "msaa" only.
     */
    antialias: boolean;
    /**
     * G12: update steps a frame may spend on `"realtime"` reflection probes, all of them together.
     * A probe update is 12 steps: its 6 cube faces drawn (the scene at the probe's resolution each),
     * then its 6 faces GGX-prefiltered; the new cube replaces the drawn one when complete (6: a
     * probe every 2 frames; 1: every 12). "once" / "onChange" captures are not budgeted.
     */
    probeBudget: number;
    /**
     * SC2-09: the per-object light selection (see Light/LightAssignment.js), used in frames whose
     * scene has more than 4 point or 2 spot lights while `lightSelection` is "auto".
     * `lightAssigner.Get(mesh)` is a mesh's assignment of the last frame; `lightAssigner.stats` the frame's counters.
     */
    lightAssigner: LightAssigner;
    clearColor: number[];
    autoResize: boolean;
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
    /** @type {RendererStats} */
    stats: RendererStats;
    drawCalls: number;
    /** @type {RenderProfiler|null} The opt-in RenderProfiler (null: no profiling work at all; see EnableProfiling). */
    profiler: RenderProfiler | null;
    /** @type {RenderPassStats|null} Counters of the pass being drawn while pass counting is on (null otherwise). */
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
    instancePack: {
        matrices: Float32Array<ArrayBuffer>;
        colors: Float32Array<ArrayBuffer>;
    };
    instancePlanes: {
        serial: number;
        planes: Float64Array<ArrayBuffer>;
        shadow: Float64Array<ArrayBuffer>;
    };
    instanceStats: {
        meshes: number;
        instances: number;
        triangles: number;
        cullMs: number;
        counting: boolean;
    };
    /**
     * Meshes with levels of detail (`Mesh.meshLod`) in the last frame, and how many of them
     * drew nothing at their size (left out of every pass). Their selection time is in `instanceStats.cullMs`.
     */
    meshLodStats: {
        meshes: number;
        culled: number;
    };
    /**
     * AAA-04: the frame's Grass3D selection (chunks drawn, blades in their draws, CPU ms of the
     * per-chunk LOD); `stats.grass` while the scene has grass.
     */
    grassStats: {
        fields: number;
        chunks: number;
        blades: number;
        ms: number;
    };
    geometryCache: WeakMap<object, any>;
    textureCache: Map<any, any>;
    shadowCache: WeakMap<object, any>;
    /** G4: the cascade texture arrays by light (see #getCascadeState). */
    cascadeCache: WeakMap<object, any>;
    /** Sky textures by image (panoramas, cubemap crosses) and cubemaps by their first face. */
    skyTextures: WeakMap<object, any>;
    skyCubes: WeakMap<object, any>;
    /** Sky programs by GLSL source. */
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
     * Named offscreen targets this renderer owns, by name ({ format, samples, scale, colorSpace,
     * width, height, bytes, ... }), mirrored into the context's ResourceLedger while one is
     * attached. Empty unless an opt-in path (e.g. `hdr: true`) allocates one.
     * @type {Map<string, RenderTargetDescriptor>}
     */
    renderTargets: Map<string, RenderTargetDescriptor>;
    /**
     * The HDR scene target (`hdr: true`) and its LDR intermediate for post shaders (see #getSceneHdrTarget).
     * @type {{framebuffer: any, color: any, depth: any, ownDepth: any, width: number, height: number}|null}
     */
    sceneHdrTarget: {
        framebuffer: any;
        color: any;
        depth: any;
        ownDepth: any;
        width: number;
        height: number;
    } | null;
    /** @type {{framebuffer: any, color: any, depth: any, width: number, height: number}|null} */
    ldrTarget: {
        framebuffer: any;
        color: any;
        depth: any;
        width: number;
        height: number;
    } | null;
    /**
     * HDR exposure: a scene-linear multiplier applied in the HDR resolve, before the output
     * transform's curve (only while `hdrActive`). `ColorGrading.exposure` stays display-referred.
     */
    exposure: number;
    skyDraws: number;
    ownedBuffers: Set<any>;
    ownedVertexArrays: Set<any>;
    ownedTextures: Set<any>;
    ownedFramebuffers: Set<any>;
    /** Phase 4: the samples of the multisampled framebuffers this renderer made (see #passMultisampled). @type {WeakMap<WebGLFramebuffer, number>} */
    framebufferSamples: WeakMap<WebGLFramebuffer, number>;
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
        /** SC2-09: every enabled point / spot light of the scene, and whether this frame assigns them per object. */
        allPoints: any[];
        allSpots: any[];
        perObject: boolean;
        /** #181: the point and spot lights in scene order, and the clustered-lighting settings of this frame (null: off). */
        localLights: any[];
        clustered: any;
        environment: any;
        ibl: any;
        /** SC2-10: the scene Environment's `weather.wetness` (0 without one), for materials with `wetResponse`. */
        wetness: number;
        /** G16: the copy of the opaque pass while the main pass draws its transparent meshes (null otherwise). */
        sceneCopy: any;
        /** G4 / G5: the shadow variants of this frame's lit programs (SHADOW_VARIANTS bits). */
        shadowFlags: number;
        /** G7: the frame's AO while the main pass draws its opaque meshes (null otherwise). */
        gtao: any;
        /** AAA-04: the main camera (Grass3D LOD in every pass) and whether the pass draws into multisampled samples. */
        camera: any;
        coverage: {
            serial: number;
            value: boolean;
        };
        /** G12: the scene's captured reflection probes this frame draws with (null: none), and a draw's selection. */
        probes: any;
        probeSelection: any[];
        /** G14: the frame's SSR while the main pass draws its opaque meshes (null otherwise); true while the SSR pre-pass draws. */
        ssr: any;
        ssrGbuffer: boolean;
        /** Water SSR: the frame's SSR settings while the main pass draws (opaque and transparent meshes), when water traces its own rays (null otherwise). */
        waterSsr: any;
        /** AAA-06: the frame's decal buffer while the main pass (and its SSR pre-pass) draws opaque meshes (null otherwise), and the sorted decals. */
        decals: any;
        decalList: any[];
        decalReceivers: any[];
        /**
         * AAA-09: the frame's local shadow records (null: none; `data` the uLocalShadowData rows,
         * `records` light -> record index), and its contact-shadow mask while the main pass draws
         * its opaque meshes (null otherwise); the shadowed light candidates and their order.
         */
        localShadows: any;
        contact: any;
        localShadowCandidates: any[];
        localShadowEntries: any[];
        /** G12: what a probe capture's face draws (RenderQueue output). */
        probeDrawn: any[];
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
        depthRange: {
            count: number;
            near: number;
            far: number;
        };
        skyRay: Float32Array<ArrayBuffer>;
        sunColor: number[];
        fogHeight: number[];
        windSway: Float32Array<ArrayBuffer>;
        windForce: Float32Array<ArrayBuffer>;
        /** AAA-04: FoliageMaterial and Grass3D uniforms (see #bindFoliage). */
        foliageMotion: Float32Array<ArrayBuffer>;
        foliageShape: Float32Array<ArrayBuffer>;
        foliageLight: Float32Array<ArrayBuffer>;
        grassCamera: Float32Array<ArrayBuffer>;
        grassInteract: Float32Array<ArrayBuffer>;
        waterFlow: Float32Array<ArrayBuffer>;
        waterDeep: Float32Array<ArrayBuffer>;
        waterShore: Float32Array<ArrayBuffer>;
        waterFoam: Float32Array<ArrayBuffer>;
        waterState: Float32Array<ArrayBuffer>;
        waterBanks: Float32Array<ArrayBuffer>;
        waterOptics: Float32Array<ArrayBuffer>;
        inverseProjection: Float32Array<ArrayBuffer>;
        flowParams: Float32Array<ArrayBuffer>;
        flowFoam: Float32Array<ArrayBuffer>;
        wetBand: Float32Array<ArrayBuffer>;
        grade: Float32Array<ArrayBuffer>;
        instanceClip: Float32Array<ArrayBuffer>;
        faceRay: Float32Array<ArrayBuffer>;
        iblParams: Float32Array<ArrayBuffer>;
        /** G7: the AO uniforms (see #drawGtao). */
        gtaoDepth: Float32Array<ArrayBuffer>;
        gtaoUpsample: Float32Array<ArrayBuffer>;
        /** G15: the volumetric pass's matrices and uniforms (see #drawVolumetric). */
        volumetric: {
            settings: {
                /**
                 * - Draw it (false keeps the values for later).
                 */
                enabled: boolean;
                /**
                 * - Constant extinction per unit.
                 */
                density: number;
                /**
                 * - Extra extinction at `height`, thinning out above it.
                 */
                heightDensity: number;
                /**
                 * - World height of `heightDensity`.
                 */
                height: number;
                /**
                 * - Exponential falloff of the height part per unit.
                 */
                heightFalloff: number;
                /**
                 * - Henyey-Greenstein g, [-0.95, 0.95].
                 */
                anisotropy: number;
                /**
                 * - Multiplier of the scattered direct light.
                 */
                lightScattering: number;
                /**
                 * - Ambient in-scattered radiance (null: the scene fog's colour).
                 */
                color: number[] | null;
                /**
                 * - Density variation by 3D noise, [0, 1].
                 */
                noise: number;
                /**
                 * - Noise frequency per unit.
                 */
                noiseScale: number;
                /**
                 * - Multiplier of the wind scrolling the noise.
                 */
                noiseSpeed: number;
                /**
                 * - March segments per half-resolution pixel.
                 */
                steps: number;
                /**
                 * - Marched distance.
                 */
                maxDistance: number;
                /**
                 * - Point and spot lights scatter too.
                 */
                localLights: boolean;
            };
            viewProjection: Float32Array<ArrayBuffer>;
            inverse: Float32Array<ArrayBuffer>;
            shadow: Float32Array<ArrayBuffer>;
            inverseProjection: Float32Array<ArrayBuffer>;
            cascades: Float32Array<ArrayBuffer>;
            cascade: Float32Array<ArrayBuffer>;
            bias: Float32Array<ArrayBuffer>;
            linear: Float32Array<ArrayBuffer>;
            wind: Float32Array<ArrayBuffer>;
            points: any[];
            spots: any[];
            scores: any[];
            pointPosition: Float32Array<ArrayBuffer>;
            pointColor: Float32Array<ArrayBuffer>;
            pointRange: Float32Array<ArrayBuffer>;
            spotPosition: Float32Array<ArrayBuffer>;
            spotDirection: Float32Array<ArrayBuffer>;
            spotColor: Float32Array<ArrayBuffer>;
            spotRange: Float32Array<ArrayBuffer>;
            spotCone: Float32Array<ArrayBuffer>;
        };
        /** SC2-09: a mesh's world bounding sphere (x, y, z, radius). */
        sphere: Float64Array<ArrayBuffer>;
        /** AAA-02: SSR matrices and uniforms, probe uniforms. */
        ssr: {
            inverseProjection: Float32Array<ArrayBuffer>;
            inverseView: Float32Array<ArrayBuffer>;
            reproject: Float32Array<ArrayBuffer>;
            ray: Float32Array<ArrayBuffer>;
            fade: Float32Array<ArrayBuffer>;
            texel: Float32Array<ArrayBuffer>;
            waterDepth: Float32Array<ArrayBuffer>;
            waterRay: Float32Array<ArrayBuffer>;
            waterMarch: Float32Array<ArrayBuffer>;
        };
        /** AAA-06: the decal pass's matrices and uniforms (see #drawDecals). */
        decal: {
            viewProjection: Float32Array<ArrayBuffer>;
            inverse: Float32Array<ArrayBuffer>;
            box: Float32Array<ArrayBuffer>;
            toBox: Float32Array<ArrayBuffer>;
            sphere: number[];
            axes: Float32Array<ArrayBuffer>;
            color: Float32Array<ArrayBuffer>;
            blend: Float32Array<ArrayBuffer>;
            material: Float32Array<ArrayBuffer>;
            fade: Float32Array<ArrayBuffer>;
            uv: Float32Array<ArrayBuffer>;
            scale: Float32Array<ArrayBuffer>;
        };
        probe: {
            min: Float32Array<ArrayBuffer>;
            max: Float32Array<ArrayBuffer>;
            position: Float32Array<ArrayBuffer>;
            params: Float32Array<ArrayBuffer>;
            has: Float32Array<ArrayBuffer>;
            box: {
                min: number[];
                max: number[];
            };
        };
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
    /** G16: the scene-copy target (see #copyScene), its memo of ShaderMaterial sources, and how many copies were taken. */
    /** @type {{framebuffer: any, color: any, depth: any, width: number, height: number, format: "RGBA8"|"RGBA16F"|null}|null} */
    sceneCopyTarget: {
        framebuffer: any;
        color: any;
        depth: any;
        width: number;
        height: number;
        format: "RGBA8" | "RGBA16F" | null;
    } | null;
    /** @type {WeakMap<object, {fragment: string, value: boolean}>} */
    sceneSamplers: WeakMap<object, {
        fragment: string;
        value: boolean;
    }>;
    sceneCopies: number;
    /**
     * H5 / H6 (opt-in): the bloom mip chain, the RGBA8 target FXAA reads, the linear sampler
     * both read through, renderbuffers of the `aa: "msaa"` twins, and the bloom levels drawn
     * by the last frame. Nothing is allocated without `bloom` or `aa`.
     */
    /** @type {{width: number, height: number, count: number, format: "RGBA8"|"RGBA16F", levels: {framebuffer: any, texture: any, width: number, height: number}[]}|null} */
    bloomTarget: {
        width: number;
        height: number;
        count: number;
        format: "RGBA8" | "RGBA16F";
        levels: {
            framebuffer: any;
            texture: any;
            width: number;
            height: number;
        }[];
    } | null;
    /** @type {{framebuffer: any, color: any, width: number, height: number}|null} */
    fxaaTarget: {
        framebuffer: any;
        color: any;
        width: number;
        height: number;
    } | null;
    linearSampler: any;
    ownedRenderbuffers: Set<any>;
    bloomLevels: number;
    /**
     * G7 (opt-in): the half-resolution AO targets (normal pre-pass with its depth texture, raw
     * GTAO, denoised result). Nothing is allocated without `ao`.
     * @type {{width: number, height: number, prepass: any, normal: any, depth: any, raw: any, rawColor: any, result: any, resultColor: any, far?: number}|null}
     */
    aoTarget: {
        width: number;
        height: number;
        prepass: any;
        normal: any;
        depth: any;
        raw: any;
        rawColor: any;
        result: any;
        resultColor: any;
        far?: number;
    } | null;
    /**
     * AAA-06 (opt-in): the decal targets (the receivers' pre-pass: normal + layers with a depth
     * texture; the decal buffer: an RGBA8 2D array of 3 layers). Nothing is allocated without decals.
     * @type {{width: number, height: number, prepass: any, surface: any, depth: any, framebuffer: any, buffer: any, mask?: number}|null}
     */
    decalTarget: {
        width: number;
        height: number;
        prepass: any;
        surface: any;
        depth: any;
        framebuffer: any;
        buffer: any;
        mask?: number;
    } | null;
    /** AAA-06: the last frame's decal counts (`stats.decals`, present while the scene has decals). */
    decalStats: {
        decals: number;
        visible: number;
        receivers: number;
        ms: number;
    };
    /**
     * G15 (opt-in): the two half-resolution volumetric targets (march / vertical blur, and
     * horizontal blur). Nothing is allocated without volumetric fog.
     * @type {{width: number, height: number, format: "RGBA8"|"RGBA16F", framebuffers: any[], textures: any[]}|null}
     */
    volumetricTarget: {
        width: number;
        height: number;
        format: "RGBA8" | "RGBA16F";
        framebuffers: any[];
        textures: any[];
    } | null;
    /** G15: 1 when the last frame drew volumetric fog, 0 otherwise (`stats.volumetric`). */
    volumetricDrawn: number;
    /**
     * G14 (opt-in): the half-resolution SSR targets (pre-pass normal + roughness with its depth
     * texture, the trace) and the previous frame's colour (half resolution, mip chain) with
     * its view-projection. Nothing is allocated without `ssr`.
     */
    ssrTarget: {
        width: number;
        height: number;
        prepass: any;
        gbuffer: any;
        depth: any;
        trace: any;
        traceColor: any;
        resolve: any;
        color: any;
        texel: any;
    };
    ssrHistory: {
        framebuffer: any;
        texture: any;
        width: number;
        height: number;
        fullWidth: number;
        fullHeight: number;
        format: any;
        levels: number;
        viewProjection: Float32Array<ArrayBuffer>;
        valid: boolean;
    };
    /** G14: 1 when the last frame traced SSR, 0 otherwise (`stats.ssr`). */
    ssrDrawn: number;
    /**
     * AAA-09 (opt-in, by `castShadow` on a point / spot light): the shared depth atlas of the
     * local lights' shadow maps, and the last frame's counters (`stats.localShadows`).
     * @type {{framebuffer: any, texture: any, size: number, layout: string}|null}
     */
    localShadowAtlas: {
        framebuffer: any;
        texture: any;
        size: number;
        layout: string;
    } | null;
    localShadowStats: {
        lights: number;
        candidates: number;
        views: number;
        rendered: number;
        cached: number;
        casters: number;
        texels: number;
        atlasSize: number;
        ms: number;
    };
    /**
     * AAA-09: the last frame's shadow records, for tools and tests (most important first): each
     * light's `type` ("spot", "point" or "contact" for a contact-shadow-only record), `position`,
     * `priority`, tile `size` (0 without a map), `tiles` ({x, y, size} in atlas texels) and
     * contact-mask `channel` (0: none).
     * @type {{type: string, position: number[], priority: number, size: number, tiles: {x: number, y: number, size: number}[], channel: number}[]}
     */
    localShadowLayout: {
        type: string;
        position: number[];
        priority: number;
        size: number;
        tiles: {
            x: number;
            y: number;
            size: number;
        }[];
        channel: number;
    }[];
    /**
     * AAA-09 (opt-in, `contactShadows`): the full-resolution depth pre-pass and the mask, and the
     * last frame's counters (`stats.contactShadows`).
     * @type {{width: number, height: number, prepass: any, depth: any, framebuffer: any, mask: any}|null}
     */
    contactTarget: {
        width: number;
        height: number;
        prepass: any;
        depth: any;
        framebuffer: any;
        mask: any;
    } | null;
    contactStats: {
        drawn: number;
        casters: number;
        lights: number;
    };
    /** G12: the last frame's probe counters (`stats.probes`). */
    probeStats: {
        probes: number;
        ready: number;
        faces: number;
        captures: number;
        ms: number;
    };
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
    /**
     * G4: the cascades of the last frame, for tools and tests (count 0 without cascades): the
     * view-depth `splits` (count + 1, from the near plane), each cascade's bounding-sphere
     * `radius` and world size of one texel, the layer `size` and the texture array's `bytes`;
     * the `fit` and, with `"visible"`, the view-depth range the visible meshes cover.
     * @type {ShadowCascadeInfo}
     */
    shadowCascades: ShadowCascadeInfo;
    /** G4 / G5 uniforms of the frame (see gf_lights): cascade maps, scales, ends, view depth. */
    shadowExtState: {
        count: number;
        size: number;
        blend: number;
        radius: number;
        lightTan: number;
        matrices: Float32Array<ArrayBuffer>;
        scales: Float32Array<ArrayBuffer>;
        ends: Float32Array<ArrayBuffer>;
        viewDepth: Float32Array<ArrayBuffer>;
        /** MF-25: Poisson taps per cascade (SHADOW_CASCADE_TAPS). */
        taps: Float32Array<ArrayBuffer>;
    };
    /** Cascade fitting scratch: double-precision matrices. */
    cascadeMatrices: {
        projection: Float64Array<ArrayBuffer>[];
        viewProjection: Float64Array<ArrayBuffer>[];
        inverse: Float64Array<ArrayBuffer>;
        relative: Float64Array<ArrayBuffer>;
    };
    /** Per program: the frame and pass whose shared uniforms it already holds. */
    programStamps: WeakMap<object, any>;
    /** Built-in variant programs by name and flags, and ShaderMaterial programs by asset (memoized lookups). */
    variantShaders: any;
    assetPrograms: WeakMap<object, any>;
    builtinSources: {
        [k: string]: string[];
    };
    /**
     * Phase 1 (MF-01): the context's program pipeline. With KHR_parallel_shader_compile every
     * program is submitted without waiting and drawn with once linked (see ProgramPipeline).
     * @type {ProgramPipeline}
     */
    programPipeline: ProgramPipeline;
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
    /**
     * Game loop entry point. Never waits for a shader compile: with KHR_parallel_shader_compile the
     * programs the frame needs are submitted and the frame draws what is linked; a draw or pass
     * whose program is still linking is skipped and counted (`readiness`). Without the extension it
     * is `Render`. Returns nothing today; the loop still awaits a returned promise (the asynchronous
     * frame contract), so callers keep returning it.
     * @returns {void | Promise<void>}
     */
    RenderFrame(scene: any, camera?: any): void | Promise<void>;
    /**
     * Phase 1 (MF-24): what is ready to draw on this renderer's context. Programs (asked for, linked,
     * linking, failed), the last frame's skipped draws and passes, and the textures and geometry
     * buffers sent to the GPU. A load screen or an editor shows progress from it; `ready` is true
     * once a frame drew with nothing waiting and nothing is loading.
     * @returns {RendererReadiness}
     */
    get readiness(): RendererReadiness;
    /**
     * MF-17: sends to the GPU every texture the scene's renderable objects (all of them, not only
     * the visible ones) and its decals sample, so a level uploads them while its loading screen
     * covers (`Level3D`) instead of on the first draw of an object entering the view after the
     * reveal. The slots are the ones the draws bind: the material maps (`albedoMap` … `heightMap`,
     * water's `flowMap`), an interior's map, a wet material's puddle mask (while it is wet), a
     * terrain's layer maps, a ShaderMaterial's texture properties and the decals' maps. A texture
     * whose URL is still loading starts loading here (`readiness.textures.loading`). Does nothing
     * again until the scene, its object count or its decal count change. Frames never call it, so
     * `Render` and `RenderFrame` draw as before.
     * @param {import("../Scene/Scene3D.js").Scene3D} scene
     * @returns {number} Textures (and ShaderMaterial texture properties) this call asked for: sent,
     *   loading or already on the GPU (0 when nothing changed since the last call).
     */
    PrepareTextures(scene: import("../Scene/Scene3D.js").Scene3D): number;
    activeReflection: {
        texture: any;
        matrix: Float32Array<ArrayBuffer>;
    };
    passSerial: number;
    /**
     * Read-only: true when the scene renders into the RGBA16F HDR target. False by default, and
     * when `hdr: true` was asked for but the GPU cannot render to half floats (the LDR path then
     * draws, silently; `stats.hdr` is "unavailable").
     * @returns {boolean}
     */
    get hdrActive(): boolean;
    /**
     * Read-only: the HDR state when `hdr: true` was asked for, null otherwise (a copy):
     * `{ active, extension, reason }`. `reason` says why the renderer fell back to LDR
     * ("no-extension", or on the first frame "resolve-program" / "incomplete-framebuffer"); null while active.
     * @returns {{active: boolean, extension: string|null, reason: string|null}|null}
     */
    get hdrStatus(): {
        active: boolean;
        extension: string | null;
        reason: string | null;
    } | null;
    set outputTransform(value: OutputTransform);
    /**
     * The HDR resolve's tone curve and display encode: "none" (a clamp; with `exposure` 1 this is
     * HDR-container mode, byte-identical to `hdr: true` without the option), "aces-fit-gamma22"
     * (the #49 pilot's ACES fit and pow 1/2.2), "aces-fit-srgb" (the same curve, exact sRGB
     * OETF), or (#181) curves that keep saturated colour: "agx-srgb" / "agx-punchy-srgb" (AgX, the
     * punchy look) and "pbr-neutral-srgb" (Khronos PBR Neutral), all three with the sRGB OETF. See
     * Grading/OutputTransform.js. Applied only while `hdrActive`; the LDR fallback draws without it.
     * @returns {OutputTransform}
     */
    get outputTransform(): OutputTransform;
    /** @param {AntiAliasMode|null} value */
    set aa(value: AntiAliasMode | null);
    /**
     * H6: the anti-aliasing mode: "fxaa" by default (#113; "none" for `antialias: false` without
     * `aa`), or null, only when set, for the pre-H6 behaviour of `antialias` (the canvas's
     * multisampling; HDR and post frames single-sampled). Writable; read every frame.
     * - "msaa": every main-pass target is multisampled (4×): the canvas, or the HDR / post / grade
     *   targets (resolved after the main pass), so `post` and `hdr` frames keep their AA. On a
     *   context created without antialias the frame is drawn into a multisampled offscreen target.
     * - "fxaa": single-sampled scene, FXAA 3.11 over the finished LDR frame as the last pass.
     * - "none": single-sampled everywhere (an antialiased canvas is bypassed with an offscreen frame).
     * - "taa" (AAA-07): temporal anti-aliasing, single-sampled with a sub-pixel jitter, resolved
     *   into a history before bloom and the tone map (see `taa`); it replaces FXAA and MSAA. Without
     *   `EXT_color_buffer_float` (RGBA16F history) the frame falls back to FXAA (`stats.aa`).
     * @returns {AntiAliasMode|null}
     */
    get aa(): AntiAliasMode | null;
    /** @param {boolean|Partial<TaaSettings>|null} value */
    set taa(value: boolean | Partial<TaaSettings> | null);
    /**
     * AAA-07: the TAA settings (`{ blend, motionBlend, sharpness, samples, effects }`, read every
     * frame, so they can be changed in place), applied while `aa` is "taa". Set `true` / null for
     * the defaults or an object to override them. See Post/Taa.js.
     * @returns {TaaSettings}
     */
    get taa(): TaaSettings;
    /**
     * AAA-07: drops the TAA history (a camera cut): the next frame starts again from itself. The
     * history also restarts by itself when the camera object, the size or the HDR state changes.
     * @returns {void}
     */
    ResetTaaHistory(): void;
    /** @param {"auto"|"scene"} value */
    set lightSelection(value: "auto" | "scene");
    /**
     * SC2-09: how meshes get their point and spot lights when the scene has more than gf_lights'
     * 4 point / 2 spot slots. "auto" (default): each drawn mesh its own most relevant 4 + 2 (see
     * `lightAssigner` and Light/LightAssignment.js); "scene": the first 4 + 2 of the scene, for
     * every mesh (the behaviour before SC2-09). Scenes within the limits draw the same either way.
     * @returns {"auto"|"scene"}
     */
    get lightSelection(): "auto" | "scene";
    /** @param {boolean|Partial<BloomSettings>|null} value */
    set bloom(value: boolean | Partial<BloomSettings> | null);
    /**
     * H5: the bloom settings (`{ enabled, threshold, knee, intensity, radius, levels }`, read every
     * frame, so they can be changed in place), or null when off. Set `true` for the defaults, an
     * object to override them, or `false` / null to turn bloom off. See Post/Bloom.js.
     * @returns {BloomSettings|null}
     */
    get bloom(): BloomSettings | null;
    /** @param {boolean|Partial<AoSettings>|null} value */
    set ao(value: boolean | Partial<AoSettings> | null);
    /**
     * G7: the ambient-occlusion settings (`{ enabled, intensity, radius, falloff, quality }`, read
     * every frame, so they can be changed in place), or null when off. Set `true` for the defaults,
     * an object to override them, or `false` / null to turn it off. GTAO at half resolution over a
     * normal pre-pass of the opaque meshes; it darkens only the ambient, hemisphere and image-based
     * light of opaque lit materials (direct light is not occluded). See Post/Gtao.js.
     * @returns {AoSettings|null}
     */
    get ao(): AoSettings | null;
    /** @param {boolean|Partial<VolumetricSettings>|null} value */
    set volumetric(value: boolean | Partial<VolumetricSettings> | null);
    /**
     * G15: the renderer's volumetric-fog settings (`{ enabled, density, heightDensity, height,
     * heightFalloff, anisotropy, lightScattering, color, noise, noiseScale, noiseSpeed, steps,
     * maxDistance, localLights }`, read every frame, so they can be changed in place), or null.
     * Set `true` for the defaults, an object to override them, or `false` / null to clear it.
     * While null, a scene's own `scene.volumetric` (an Environment's `atmosphere.volumetric`, or one
     * set by the game) is drawn; a renderer value wins over it (`{ enabled: false }` turns the
     * scene's off). Raymarched at half resolution through the directional light's shadow map and
     * composited over the opaque meshes, before the transparent ones. See Post/Volumetric.js.
     * @returns {VolumetricSettings|null}
     */
    get volumetric(): VolumetricSettings | null;
    /** @param {boolean|Partial<SsrSettings>|null} value */
    set ssr(value: boolean | Partial<SsrSettings> | null);
    /**
     * G14: the screen-space reflection settings (`{ enabled, intensity, maxRoughness, fadeStart,
     * maxDistance, thickness, steps, refine, edgeFade }`, read every frame, so they can be changed in
     * place), or null when off. Set `true` for the defaults, an object to override them, or `false` /
     * null to turn it off. Rays marched at half resolution over the previous frame's colour, read
     * by the opaque `brdf: "ggx"` materials of an EnvironmentLight scene in place of the probe / IBL
     * specular where they hit. See Post/Ssr.js.
     * @returns {SsrSettings|null}
     */
    get ssr(): SsrSettings | null;
    /** @param {boolean|Partial<LocalShadowSettings>|null} value */
    set localShadows(value: boolean | Partial<LocalShadowSettings> | null);
    /**
     * AAA-09: the local-shadow settings (`{ enabled, atlasSize, maxLights, minResolution }`, read
     * every frame), or null when local shadows are off. On by default: only point and spot lights
     * with `castShadow: true` get a shadow map, so a scene without one draws as before. Set `true`
     * for the defaults, an object to override them, or `false` / null to turn every local shadow
     * off. See Light/LocalShadows.js.
     * @returns {LocalShadowSettings|null}
     */
    get localShadows(): LocalShadowSettings | null;
    /** @param {boolean|Partial<ClusteredLightingSettings>|null} value */
    set clusteredLighting(value: boolean | Partial<ClusteredLightingSettings> | null);
    /**
     * #181: the clustered-lighting settings (`{ enabled, gridX, gridY, gridZ, near, maxLights }`,
     * read every frame), or null when off (the default: the 4 point + 2 spot lights per mesh of
     * gf_lights, see `lightSelection`). Set `true` for the defaults, an object to override them, or
     * `false` / null to turn it off. While on, lit programs loop over the point and spot lights of
     * their fragment's cluster, and lights with `falloff: "physical"` use the inverse-square law.
     * See Light/ClusteredLights.js.
     * @returns {ClusteredLightingSettings|null}
     */
    get clusteredLighting(): ClusteredLightingSettings | null;
    /** @param {boolean|Partial<ContactShadowSettings>|null} value */
    set contactShadows(value: boolean | Partial<ContactShadowSettings> | null);
    /**
     * AAA-09: the screen-space contact-shadow settings (`{ enabled, length, thickness, steps,
     * intensity, maxDistance, localLights }`, read every frame), or null when off (the default). Set
     * `true` for the defaults, an object to override them, or `false` / null to turn them off. A full-
     * resolution depth pre-pass and a mask the opaque lit meshes of the main pass read for the
     * directional light (and up to three local lights with `contactShadows`). See Post/ContactShadows.js.
     * @returns {ContactShadowSettings|null}
     */
    get contactShadows(): ContactShadowSettings | null;
    /** @param {boolean|Partial<MotionBlurSettings>|null} value */
    set motionBlur(value: boolean | Partial<MotionBlurSettings> | null);
    /**
     * AAA-08: the motion-blur settings (`{ enabled, shutterAngle, samples, maxBlur }`, read every
     * frame), or null when off (the default). A camera's `motionBlur` object overrides them for its
     * frames (see `PerspectiveCamera.motionBlur`). Needs RGBA16F (`EXT_color_buffer_float`); uses the
     * TAA velocity, drawn for motion blur alone when `aa` is not "taa". See Post/MotionBlur.js.
     * @returns {MotionBlurSettings|null}
     */
    get motionBlur(): MotionBlurSettings | null;
    /** @param {boolean|Partial<DofSettings>|null} value */
    set dof(value: boolean | Partial<DofSettings> | null);
    /**
     * AAA-08: the depth-of-field settings (`{ enabled, focusDistance, fStop, focalLength, autoFocus,
     * shape, maxRadius, quality, tiltShift, … }`, read every frame), or null when off (the default).
     * A camera's `dof` object overrides them for its frames (see `PerspectiveCamera.dof`). Needs
     * RGBA16F. See Post/DepthOfField.js.
     * @returns {DofSettings|null}
     */
    get dof(): DofSettings | null;
    /** @param {boolean|Partial<LensFlareSettings>|null} value */
    set lensFlare(value: boolean | Partial<LensFlareSettings> | null);
    /**
     * AAA-08: the lens-flare settings (`{ enabled, intensity, threshold, ghosts, ghostSpacing, halo,
     * haloRadius, chromatic, starburst, dirt, dirtTexture, sprites }`, read every frame), or null when
     * off (the default). `dirt` also dirties the bloom. See Post/LensFlare.js.
     * @returns {LensFlareSettings|null}
     */
    get lensFlare(): LensFlareSettings | null;
    /**
     * G12: captures every reflection probe of `scene` again (an editor's "Bake"): each one is
     * invalidated and, with a camera (the scene's by default), one frame is drawn, which captures them
     * with the frame's lights and shadow map. Returns each probe's `bake` (null where the scene has
     * no EnvironmentLight yet: probes are captured only in scenes that can draw them).
     * @param {Scene3D} scene
     * @param {PerspectiveCamera} [camera]
     * @returns {(import("../Light/ReflectionProbe.js").ReflectionProbeBake|null)[]}
     */
    BakeReflectionProbes(scene: Scene3D, camera?: PerspectiveCamera): (import("../Light/ReflectionProbe.js").ReflectionProbeBake | null)[];
    /**
     * Turns on opt-in profiling (see RenderProfiler): per-pass draw / triangle / vertex counters in
     * `stats.passes`, CPU phase timings, GPU timer queries per pass where
     * `EXT_disjoint_timer_query_webgl2` exists, and the context's resource ledger. Calling it again
     * replaces the profiler. Off by default; a renderer without a profiler does none of this work.
     * @param {RenderProfilerOptions} [options]
     * @returns {RenderProfiler}
     */
    EnableProfiling(options?: RenderProfilerOptions): RenderProfiler;
    /** Turns profiling off: deletes its queries, detaches the ledger and removes `stats.passes`. */
    DisableProfiling(): void;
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
     * Drop per-item GPU data after removal from a scene. Other meshes may still use the geometry.
     * Renderer-wide programs, textures and asset data retain their normal ownership.
     * @param {any} item
     * @param {any} scene
     */
    ReleaseSceneItem(item: any, scene: any): void;
    /**
     * MF-13: the options a new renderer on this canvas needs to draw as this one does (what
     * `new WebGL3DRenderer(canvas, options)` takes): clear colour, pixel ratio, resize mode, assets,
     * HDR, anti-aliasing and every render feature's current settings. The post process is not an
     * option: pass `postProcess` to `SetPostProcess`.
     * @returns {Record<string, any>}
     */
    Options(): Record<string, any>;
    /**
     * Releases shader programs, caches and GPU-owned resources. On a lost context nothing is
     * deleted (its objects are already gone, and deleting them on the restored context would
     * be an error); the caches are dropped all the same.
     * @returns {void}
     */
    Dispose(): void;
    disposed: boolean;
    postTarget: {
        framebuffer: any;
        color: any;
        depth: any;
    };
    /**
     * MF-04/MF-09: WEBGL_clip_cull_distance with 8 planes, looked up once (null without it: cut-out
     * shadow casters draw unclipped, logged once). Setting it to null draws them unclipped.
     * @type {any}
     */
    clipDistance: any;
    whiteTexture: any;
    normalTexture: any;
    blackTexture: any;
    grayTexture: any;
    clearTexture: any;
    emptyVertexArray: any;
    reflectionTarget: {
        framebuffer: any;
        color: any;
        depth: any;
    };
    reflectionClip: any;
    /**
     * Read-only: the image-based lighting baked for the last EnvironmentLight drawn (null without
     * one): `{ state, light, size, levels, sourceSize, specular, brdfLut, lutSize, irradiance,
     * bytes, ms }`. `specular` (cube) and `brdfLut` (2D) are this renderer's textures, for tools.
     * @returns {EnvironmentLighting|null}
     */
    get environmentLighting(): EnvironmentLighting | null;
    /**
     * Precomputes an EnvironmentLight now (at load time) instead of on the first frame that draws
     * it: source capture, GGX prefilter, SH9 irradiance and, once per renderer, the BRDF LUT.
     * @param {EnvironmentLight} light
     * @param {Scene3D|null} [scene] - Needed for `source: "sky"` (its `sky` is captured).
     * @returns {EnvironmentBake|null} `light.bake`, or null while the source is not ready (images loading, no sky).
     */
    BakeEnvironment(light: EnvironmentLight, scene?: Scene3D | null): EnvironmentBake | null;
    /** MF-04/MF-09: clip fits made by this renderer (`fits`, ms spent) and taken from the shared cache (`cached`). */
    cutoutClipStats: {
        fits: number;
        cached: number;
        ms: number;
        fitted: number;
    };
    #private;
}
/**
 * Phase 1 (MF-24): `WebGL3DRenderer.readiness`, what is ready to draw (see ProgramPipeline).
 */
export type RendererReadiness = import("../Shader/ProgramPipeline.js").ProgramReadiness & {
    textures: {
        loading: number;
        uploaded: number;
        failed: number;
    };
    buffers: {
        geometries: number;
    };
    frames: number;
    ready: boolean;
};
/**
 * An explicit `aa` mode (H6, AAA-07 "taa"; see `WebGL3DRenderer.aa`).
 */
export type AntiAliasMode = "msaa" | "fxaa" | "none" | "taa";
/**
 * `WebGL3DRenderer.stats`: visible / culled / triangles / instances: main camera pass only.
 * drawCalls: every mesh draw of the frame (shadow, reflection and main passes). shadowCasters /
 * shadowCulled: the shadow pass. sky / grading: full-screen sky and colour-grading passes (0 or 1).
 */
export type RendererStats = {
    visible: number;
    culled: number;
    triangles: number;
    instances: number;
    drawCalls: number;
    sky: number;
    shadowCasters: number;
    shadowCulled: number;
    grading: number;
    /**
     * - Present only with `hdr: true`: "rgba16f" when active, "unavailable" after the silent LDR fallback.
     */
    hdr?: "rgba16f" | "unavailable";
    /**
     * - Present only with `bloom` set: the mip levels the bloom drew this frame (0 while disabled).
     */
    bloom?: number;
    /**
     * - Present only with `ao` set: 1 when the frame drew its ambient occlusion, 0 while disabled.
     */
    ao?: number;
    /**
     * - Present only while the renderer or the scene has volumetric settings: 1 when the frame drew the fog, 0 otherwise.
     */
    volumetric?: number;
    /**
     * - Present only with `ssr` set: 1 when the frame traced screen-space reflections, 0 otherwise (off, no EnvironmentLight, or the first frame: no previous colour yet).
     */
    ssr?: number;
    /**
     * - Present only while the scene has reflection probes.
     */
    probes?: ReflectionProbeStats;
    /**
     * - The mode the frame was drawn with (absent only with `aa: null`; "fxaa" for "taa" without RGBA16F).
     */
    aa?: AntiAliasMode;
    /**
     * - AAA-07: present only while `aa` is "taa".
     */
    taa?: TaaStats;
    /**
     * - Per-pass counters, present only while profiling with pass counters (see EnableProfiling).
     */
    passes?: RenderPassCounters;
    /**
     * - Present only once an EnvironmentLight was baked: "ready", or "unavailable" (no EXT_color_buffer_float).
     */
    ibl?: "ready" | "unavailable";
    /**
     * - SC2-09: present only in frames that assigned lights per mesh (more than 4 point or 2 spot lights, `lightSelection: "auto"`).
     */
    lights?: ObjectLightStats;
    /**
     * - AAA-09: present only in frames whose scene has a point / spot light with `castShadow` (or contact shadows for one).
     */
    localShadows?: LocalShadowStats;
    /**
     * - #181: present only in frames drawn with clustered lighting: the main camera's grid, and how many grids the frame built (one per pass camera).
     */
    clusteredLighting?: ClusterBuildStats & {
        builds: number;
    };
    /**
     * - AAA-09: present only while `contactShadows` is set.
     */
    contactShadows?: ContactShadowStats;
    /**
     * - AAA-08: present only while `motionBlur` is set: 1 when the frame drew it, 0 otherwise.
     */
    motionBlur?: number;
    /**
     * - AAA-08: present only while `dof` is set.
     */
    dof?: DofStats;
    /**
     * - AAA-08: present only while `lensFlare` is set.
     */
    lensFlare?: LensFlareStats;
    /**
     * - Present only in frames with meshes that have levels of detail (`Mesh.meshLod`): how many, and how many drew nothing at their size.
     */
    lod?: {
        meshes: number;
        culled: number;
    };
};
/**
 * `WebGL3DRenderer.stats.dof` (AAA-08): the frame's depth of field.
 */
export type DofStats = {
    /**
     * - 1 when the frame drew it, 0 otherwise.
     */
    drawn: number;
    /**
     * - The focus distance used (m; -1: auto-focus on the GPU, "center").
     */
    focus: number;
    /**
     * - The focal length used (mm).
     */
    focalLength: number;
};
/**
 * `WebGL3DRenderer.stats.lensFlare` (AAA-08): the frame's lens flare.
 */
export type LensFlareStats = {
    /**
     * - 1 when the screen-space flare was drawn, 0 otherwise.
     */
    drawn: number;
    /**
     * - Lights that drew sprite flares.
     */
    sprites: number;
};
/**
 * `WebGL3DRenderer.stats.localShadows` (AAA-09): the frame's point and spot light shadows.
 */
export type LocalShadowStats = {
    /**
     * - Lights with a shadow record this frame (within `maxLights`).
     */
    lights: number;
    /**
     * - Lights with `castShadow` whose range touches the view.
     */
    candidates: number;
    /**
     * - Tiles in use (1 per spot, 6 per point light).
     */
    views: number;
    /**
     * - Tiles drawn this frame (the others were still valid: cached).
     */
    rendered: number;
    /**
     * - Tiles reused without drawing.
     */
    cached: number;
    /**
     * - Caster draws of the drawn tiles.
     */
    casters: number;
    /**
     * - Atlas texels in use.
     */
    texels: number;
    /**
     * - Side of the atlas (0: none allocated).
     */
    atlasSize: number;
    /**
     * - CPU time of the selection, cache checks and submission (ms).
     */
    ms: number;
};
/**
 * `WebGL3DRenderer.stats.contactShadows` (AAA-09): the frame's contact shadows.
 */
export type ContactShadowStats = {
    /**
     * - 1 when the mask was drawn, 0 otherwise.
     */
    drawn: number;
    /**
     * - Meshes of the depth pre-pass.
     */
    casters: number;
    /**
     * - Local lights in the mask (0..3).
     */
    lights: number;
};
/**
 * `WebGL3DRenderer.stats.lights` (SC2-09): the frame's per-mesh light assignment.
 */
export type ObjectLightStats = {
    /**
     * - Enabled point lights in the scene.
     */
    points: number;
    /**
     * - Enabled spot lights in the scene.
     */
    spots: number;
    /**
     * - Meshes assigned (lit meshes drawn, once per frame each).
     */
    objects: number;
    /**
     * - Meshes whose light set changed since the previous frame.
     */
    changes: number;
    /**
     * - The most point lights a mesh received (≤ 4).
     */
    maxPoints: number;
    /**
     * - The most spot lights a mesh received (≤ 2).
     */
    maxSpots: number;
    /**
     * - CPU time of the assignment (ms).
     */
    ms: number;
};
/**
 * `WebGL3DRenderer.shadowCascades`: the G4 cascades of the last frame (`count` 0 without cascades).
 */
export type ShadowCascadeInfo = {
    /**
     * - Cascades drawn (2..4), 0 with a single shadow map.
     */
    count: number;
    /**
     * - Texels per side of each cascade (`shadowMapSize`).
     */
    size: number;
    /**
     * - Bytes of the depth texture array (4 per texel per layer).
     */
    bytes: number;
    /**
     * - View depths of the splits, `count + 1` values from the near plane.
     */
    splits: number[];
    /**
     * - World radius of each cascade's bounding sphere (half its box).
     */
    radius: number[];
    /**
     * - World size of one texel of each cascade.
     */
    texelWorld: number[];
    /**
     * - The light's `shadowCascadeFit`.
     */
    fit: "sphere" | "visible";
    /**
     * - `"visible"`: the [near, far] view depth the visible meshes
     * cover, before rounding to the split range (`splits[0]`, `splits[count]`); [0, 0] otherwise.
     */
    visibleDepth: number[];
};
/**
 * `WebGL3DRenderer.environmentLighting`: the image-based lighting baked for the last EnvironmentLight drawn.
 */
export type EnvironmentLighting = {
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
};
/**
 * The options of `new WebGL3DRenderer(canvas, options)` (see the class).
 */
export type WebGL3DRendererOptions = {
    /**
     * - Default RGBA clear color.
     */
    clearColor?: number[];
    /**
     * - Without `aa`: false picks `aa: "none"`; with `aa: null`:
     * request browser multisampling (pre-H6). Ignored with an explicit `aa` mode.
     */
    antialias?: boolean;
    /**
     * - Drawing-buffer pixels per CSS pixel.
     */
    pixelRatio?: number;
    autoResize?: boolean;
    /**
     * - Asset manager (default: `AssetManager.instance`).
     */
    assets?: any;
    /**
     * - Opt-in HDR scene target (see `hdrActive`).
     */
    hdr?: boolean;
    /**
     * - Scene-linear multiplier applied in the HDR resolve.
     */
    exposure?: number;
    /**
     * - Tone curve and display encode of the HDR resolve.
     */
    outputTransform?: OutputTransform;
    /**
     * - H6 anti-aliasing; left out: "fxaa", or "none" with
     * `antialias: false` (#113); null: the pre-H6 behaviour of `antialias`.
     */
    aa?: AntiAliasMode | null;
    /**
     * - H5 bloom (see Post/Bloom.js).
     */
    bloom?: boolean | Partial<BloomSettings> | null;
    /**
     * - G7 ambient occlusion (see Post/Gtao.js).
     */
    ao?: boolean | Partial<AoSettings> | null;
    /**
     * - G15 volumetric fog (see Post/Volumetric.js and `volumetric`).
     */
    volumetric?: boolean | Partial<VolumetricSettings> | null;
    /**
     * - G14 screen-space reflections (see Post/Ssr.js and `ssr`).
     */
    ssr?: boolean | Partial<SsrSettings> | null;
    /**
     * - AAA-07 TAA settings, used while `aa` is "taa" (see Post/Taa.js and `taa`).
     */
    taa?: boolean | Partial<TaaSettings> | null;
    /**
     * - G12 update steps per frame for `"realtime"` reflection probes (a face drawn or prefiltered; see `probeBudget`).
     */
    probeBudget?: number;
    /**
     * - AAA-09 point / spot light shadow atlas and budget (see Light/LocalShadows.js and `localShadows`).
     */
    localShadows?: boolean | Partial<LocalShadowSettings> | null;
    /**
     * - #181 clustered forward lighting (see Light/ClusteredLights.js and `clusteredLighting`).
     */
    clusteredLighting?: boolean | Partial<ClusteredLightingSettings> | null;
    /**
     * - AAA-09 screen-space contact shadows (see Post/ContactShadows.js and `contactShadows`).
     */
    contactShadows?: boolean | Partial<ContactShadowSettings> | null;
    /**
     * - AAA-08 per-pixel motion blur (see Post/MotionBlur.js and `motionBlur`).
     */
    motionBlur?: boolean | Partial<MotionBlurSettings> | null;
    /**
     * - AAA-08 depth of field (see Post/DepthOfField.js and `dof`).
     */
    dof?: boolean | Partial<DofSettings> | null;
    /**
     * - AAA-08 lens flare and lens dirt (see Post/LensFlare.js and `lensFlare`).
     */
    lensFlare?: boolean | Partial<LensFlareSettings> | null;
};
/**
 * `WebGL3DRenderer.stats.taa` (AAA-07): the frame's temporal anti-aliasing.
 */
export type TaaStats = {
    /**
     * - The frame was resolved with TAA (false: the FXAA fallback, no RGBA16F).
     */
    active: boolean;
    /**
     * - The history restarted this frame (first frame, a camera / size / HDR change, ResetTaaHistory).
     */
    reset: boolean;
    /**
     * - Meshes drawn in the velocity pass (moved since the last frame).
     */
    moving: number;
    /**
     * - The frame's sub-pixel jitter (pixels, x and y).
     */
    jitter: number[];
};
/**
 * `WebGL3DRenderer.stats.probes` (G12): the frame's reflection probes.
 */
export type ReflectionProbeStats = {
    /**
     * - Enabled probes in the scene.
     */
    probes: number;
    /**
     * - Probes the frame drew with (captured and prefiltered).
     */
    ready: number;
    /**
     * - Cube faces captured this frame.
     */
    faces: number;
    /**
     * - Captures completed this frame (prefiltered).
     */
    captures: number;
    /**
     * - CPU time of the completed captures (ms).
     */
    ms: number;
};
import { LightAssigner } from "../Light/LightAssignment.js";
import { RenderQueue3D } from './RenderQueue3D.js';
import { RenderProfiler } from "./RenderProfiler.js";
import type { RenderPassStats } from "./RenderProfiler.js";
import { InstanceCuller } from "../Mesh/InstanceCulling.js";
import type { RenderTargetDescriptor } from "./RenderProfiler.js";
import { ProgramPipeline } from "../Shader/ProgramPipeline.js";
import type { Scene3D } from "../Scene/Scene3D.js";
import type { OutputTransform } from "../Grading/OutputTransform.js";
import type { TaaSettings } from "../Post/Taa.js";
import type { BloomSettings } from "../Post/Bloom.js";
import type { AoSettings } from "../Post/Gtao.js";
import type { VolumetricSettings } from "../Post/Volumetric.js";
import type { SsrSettings } from "../Post/Ssr.js";
import type { LocalShadowSettings } from "../Light/LocalShadows.js";
import type { ClusteredLightingSettings } from "../Light/ClusteredLights.js";
import type { ContactShadowSettings } from "../Post/ContactShadows.js";
import type { MotionBlurSettings } from "../Post/MotionBlur.js";
import type { DofSettings } from "../Post/DepthOfField.js";
import type { LensFlareSettings } from "../Post/LensFlare.js";
import type { RenderProfilerOptions } from "./RenderProfiler.js";
import type { EnvironmentLight } from "../Light/EnvironmentLight.js";
import type { EnvironmentBake } from "../Light/EnvironmentLight.js";
import type { RenderPassCounters } from "./RenderProfiler.js";
import type { ClusterBuildStats } from "../Light/ClusteredLights.js";
