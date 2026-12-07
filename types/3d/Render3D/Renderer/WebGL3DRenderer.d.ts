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
    constructor(canvasOrScreen: any, { clearColor, antialias, pixelRatio, assets, }?: {
        clearColor?: number[];
        antialias?: boolean;
        pixelRatio?: number;
        assets?: any;
    });
    canvas: any;
    gl: any;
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
     * the shadow pass.
     */
    stats: {
        visible: number;
        culled: number;
        triangles: number;
        instances: number;
        drawCalls: number;
        shadowCasters: number;
        shadowCulled: number;
    };
    drawCalls: number;
    skinTextures: WeakMap<object, any>;
    instanceStates: WeakMap<object, any>;
    geometryCache: WeakMap<object, any>;
    textureCache: Map<any, any>;
    shadowCache: WeakMap<object, any>;
    skyboxCache: WeakMap<object, any>;
    skyboxTextures: Set<any>;
    ownedBuffers: Set<any>;
    ownedVertexArrays: Set<any>;
    ownedTextures: Set<any>;
    ownedFramebuffers: Set<any>;
    usedTextures: Set<any>;
    lightViewProjection: Float32Array<ArrayBuffer>;
    skyboxGeometry: import("../index.js").Geometry3D;
    builtinSources: {
        [k: string]: string[];
    };
    standardShader: any;
    unlitShader: any;
    shadowShader: any;
    celestialShader: any;
    skyboxShader: any;
    /**
     * Draws one scene from a supplied or scene-owned camera.
     * @param {Scene3D} scene - Scene to render.
     * @param {PerspectiveCamera} [camera] - Camera override.
     * @returns {void}
     */
    Render(scene: Scene3D, camera?: PerspectiveCamera): void;
    /**
     * Applies a full-screen `post` ShaderMaterial to every rendered frame, or removes it (null).
     * Its fragment stage reads `uSceneColor` / `uSceneDepth` (sampler2D), `vUv`, `uResolution`,
     * `uTime`, `uCameraNear` / `uCameraFar` and its own properties, and writes `outColor`.
     * @param {ShaderMaterial|null} material
     * @returns {void}
     */
    SetPostProcess(material: ShaderMaterial | null): void;
    /**
     * Releases shader programs, caches and GPU-owned resources.
     * @returns {void}
     */
    Dispose(): void;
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
    emptyVertexArray: any;
    activeReflection: {
        texture: any;
        matrix: any;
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
