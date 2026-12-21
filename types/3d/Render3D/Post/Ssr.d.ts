/**
 * Checks an SSR value: `undefined`, `null`, `false`, `true` or an object of SSR_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.ssr`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateSsr(value: unknown, path: string): {
    errors: {
        path: string;
        message: string;
    }[];
    warnings: {
        path: string;
        message: string;
    }[];
};
/**
 * An SSR value as the renderer keeps it: null for `undefined` / `null` / `false`, the defaults for
 * `true`, the defaults overlaid with an object's keys otherwise (a fresh object).
 * @param {unknown} value
 * @returns {SsrSettings|null}
 * @throws {TypeError} When the value is invalid (see ValidateSsr).
 */
export function ResolveSsr(value: unknown): SsrSettings | null;
/**
 * The half-resolution size of the SSR targets for a frame (rounded up).
 * @param {number} width
 * @param {number} height
 * @returns {[number, number]}
 */
export function SsrSize(width: number, height: number): [number, number];
/**
 * The roughness fade of a ray (CPU twin of the trace's): 1 up to `fadeStart`, 0 from `maxRoughness`.
 * @param {number} roughness
 * @param {{fadeStart: number, maxRoughness: number}} settings
 * @returns {number}
 */
export function SsrRoughnessFade(roughness: number, { fadeStart, maxRoughness }: {
    fadeStart: number;
    maxRoughness: number;
}): number;
/**
 * Octahedral encoding of a unit vector to [-1, 1]² (CPU twin of gfSsrEncodeNormal).
 * @param {ArrayLike<number>} n
 * @returns {[number, number]}
 */
export function SsrEncodeNormal(n: ArrayLike<number>): [number, number];
/**
 * Octahedral decoding (CPU twin of gfSsrDecodeNormal).
 * @param {ArrayLike<number>} e
 * @returns {[number, number, number]}
 */
export function SsrDecodeNormal(e: ArrayLike<number>): [number, number, number];
/**
 * The trace fragment (POST_VERTEX, half resolution) for a number of march and refinement steps.
 * @param {number} [steps=32]
 * @param {number} [refine=5]
 * @returns {string}
 */
export function SsrTraceFragment(steps?: number, refine?: number): string;
/**
 * G14 screen-space reflections (AAA-02, opt-in): rays marched at half resolution over the
 * previous frame's colour, read by the `brdf: "ggx"` lit programs in place of the environment's
 * (or a reflection probe's) specular radiance where they hit.
 *
 * - **Pre-pass** (half resolution): the opaque meshes of the main view with their own lit
 *   program's surface code (normal maps, wet film and puddles, SurfaceMaterial, terrain layers)
 *   cut before the lighting (GF_SSR_GBUFFER: see ReflectionVariant.js), writing the world normal
 *   (octahedral) and the roughness into an RGBA16F target with a DEPTH_COMPONENT32F depth texture.
 *   Materials that do not reflect (legacy, unlit, ShaderMaterials) write roughness 1 there, so they
 *   still occlude rays.
 * - **Trace** (half resolution, `steps` + `refine`): from each pixel whose roughness is below
 *   `maxRoughness` the view ray is reflected about the normal and marched as a 2D segment on the
 *   screen (clipped to it and to the near plane), depth interpolated perspective-correctly
 *   (McGuire & Mara 2014), `steps` equal steps with a per-pixel jitter (interleaved gradient noise,
 *   fixed per pixel: a still camera gives a still image). A step is a hit when the ray is behind the
 *   depth buffer by less than `thickness` (or the step's own depth span); `refine` bisection steps
 *   then find the crossing. **Linear + binary refinement rather than Hi-Z:** WebGL2 has no compute
 *   and no min-depth mips, so a Hi-Z pyramid costs log2(size) extra full-screen passes every frame
 *   (9 at 1280×720) and its stackless traversal is divergent; for the rays SSR is for here (wet
 *   streets, puddles, polished floors: grazing rays over a few tens of metres) a 32-step march
 *   over a half-resolution buffer with 5 bisections lands within a texel of the crossing, and the
 *   thickness test plus the jitter hide the stepping.
 * - **Colour**: the hit point is reprojected into the previous frame (its view-projection) and the
 *   previous frame's HDR colour (before bloom and the tone map) is read there from a half-resolution
 *   copy with a full mip chain, at the level of the reflection cone's footprint (GGX α × hit
 *   distance, in pixels): **cone / blur by roughness**. Reading the previous frame (as HDRP's SSR
 *   does with its colour pyramid) is what lets the lit programs use the result *inside* the
 *   split-sum, weighted by their own Fresnel and BRDF, instead of compositing over a shaded colour
 *   a forward renderer cannot take apart; moving objects reflect one frame late.
 * - **Resolve** (half resolution): a 3×3 depth-aware tent over the trace (SSR_RESOLVE_FRAGMENT).
 * - **Confidence** (alpha): fades with roughness (`fadeStart` → `maxRoughness`), towards the screen
 *   edges (`edgeFade`) of both the hit and its reprojection, with the ray's length (last quarter of
 *   `maxDistance`), for rays turned towards the camera, with the depth gap at the hit (thickness),
 *   and is 0 on back faces, on the ray's own plane and on the sky. Stored premultiplied (RGBA16F), so bilinear upsampling
 *   in the lit programs does not darken edges.
 * - **Lit programs** (GF_SSR, a variant of GF_IBL, opaque meshes of the main pass): the
 *   environment / probe radiance becomes `radiance × (1 − a) + ssr.rgb` before the split-sum,
 *   so where a ray misses the probe or the IBL remains (**fallback**).
 *
 * - **Water** (GF_WATER + GF_SSR, see WaterSsrVariant.js): water is not in the pre-pass G-buffer
 *   (its normal is animated per fragment, and readsScene water is drawn after the opaque meshes),
 *   so a WaterMaterial with `ssr` (default true) traces its own ray per fragment from its rippled
 *   normal (`waterSteps` + min(`refine`, 4), full resolution, same fades), over the scene copy of
 *   this frame when it reads the scene (absorption / refraction) and over this pre-pass's depth and
 *   the previous frame's colour otherwise; its planar / sky reflection remains where rays miss.
 *
 * The first frame (no previous colour yet) draws without SSR. Needs `EXT_color_buffer_float` and an
 * EnvironmentLight (the GF_IBL path it lives in). Without `ssr` nothing here runs and no program
 * changes. WebGL only.
 */
/** Defaults of `ssr: true` (and of the keys an object leaves out). */
export const SSR_DEFAULTS: Readonly<{
    enabled: true;
    intensity: 1;
    maxRoughness: 0.6;
    fadeStart: 0.35;
    maxDistance: 40;
    thickness: 0.4;
    steps: 32;
    refine: 5;
    edgeFade: 0.08;
    waterSteps: 16;
}>;
/** Bounds of `steps` and `refine`. */
export const SSR_MIN_STEPS: 8;
export const SSR_MAX_STEPS: 128;
export const SSR_MAX_REFINE: 8;
/** Bound of `waterSteps` (0: water keeps its planar / sky reflection) and the bisections water rays take at most. */
export const SSR_MAX_WATER_STEPS: 64;
export const SSR_MAX_WATER_REFINE: 4;
/**
 * The SSR settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.ssr` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ ssr })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const SSR_FIELDS: readonly Readonly<SchemaField>[];
/** GLSL of the octahedral normal encoding shared by the pre-pass and the trace. */
export const SSR_NORMAL_GLSL: "\nvec2 gfSsrEncodeNormal(vec3 n) {\n    n /= abs(n.x) + abs(n.y) + abs(n.z);\n    return n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);\n}\nvec3 gfSsrDecodeNormal(vec2 e) {\n    vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));\n    float t = max(-n.z, 0.0);\n    n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t);\n    return normalize(n);\n}\n";
/**
 * The pre-pass fragment of meshes whose programs have no GF_SSR_GBUFFER form (unlit,
 * ShaderMaterials; paired with the standard vertex stage): the geometric world normal and
 * roughness 1 (occluders that do not reflect), with the alpha test of GF_ALPHA_TEST materials.
 */
export const SSR_OPAQUE_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec3 vNormal;\nin vec2 vUv;\nin vec4 vInstanceColor;\n#ifdef GF_ALPHA_TEST\nuniform sampler2D uAlbedoMap;\nuniform bool uHasAlbedoMap;\nuniform vec4 uAlbedoColor;\nuniform vec2 uUvScale;\nuniform float uAlphaTest;\n#endif\nout vec4 outColor;\n\nvec2 gfSsrEncodeNormal(vec3 n) {\n    n /= abs(n.x) + abs(n.y) + abs(n.z);\n    return n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);\n}\nvec3 gfSsrDecodeNormal(vec2 e) {\n    vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));\n    float t = max(-n.z, 0.0);\n    n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t);\n    return normalize(n);\n}\n\nvoid main() {\n#ifdef GF_ALPHA_TEST\n    float alpha = uAlbedoColor.a * vInstanceColor.a * (uHasAlbedoMap ? texture(uAlbedoMap, vUv * uUvScale).a : 1.0);\n    if (alpha < uAlphaTest) discard;\n#endif\n    vec3 normal = normalize(vNormal);\n    if (!gl_FrontFacing) normal = -normal;\n    outColor = vec4(gfSsrEncodeNormal(normal), 1.0, 1.0);\n}";
/**
 * The resolve (POST_VERTEX, half resolution): a 3×3 tent over the trace's premultiplied result,
 * each tap weighted by its view-depth closeness to the centre's (no bleeding across silhouettes).
 * Softens the per-pixel hit / miss of the jittered march and the half-resolution stair-steps.
 */
export const SSR_RESOLVE_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nout vec4 outColor;\nuniform sampler2D uSsrTrace;\nuniform sampler2D uSsrDepth;\nuniform vec4 uSsrDepthParams;    // inverse projection's z and w rows (window depth -> view depth)\nuniform vec2 uSsrSize;\nfloat gfSsrLinear(vec2 uv) {\n    float z = textureLod(uSsrDepth, uv, 0.0).r * 2.0 - 1.0;\n    return (uSsrDepthParams.x * z + uSsrDepthParams.y) / (uSsrDepthParams.z * z + uSsrDepthParams.w);\n}\nvoid main() {\n    float centre = gfSsrLinear(vUv);\n    vec4 sum = vec4(0.0);\n    float weights = 0.0;\n    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {\n        vec2 uv = vUv + vec2(float(x), float(y)) / uSsrSize;\n        float w = (2.0 - abs(float(x))) * (2.0 - abs(float(y)));\n        w *= exp(-abs(gfSsrLinear(uv) - centre) / (0.01 * abs(centre) + 0.01));\n        sum += textureLod(uSsrTrace, uv, 0.0) * w;\n        weights += w;\n    }\n    outColor = sum / max(weights, 1e-5);\n}";
export type SsrSettings = {
    enabled: boolean;
    /**
     * - 0..1: share of the reflection SSR may take where a ray hits.
     */
    intensity: number;
    /**
     * - No rays above it.
     */
    maxRoughness: number;
    /**
     * - Roughness from which SSR fades out towards maxRoughness.
     */
    fadeStart: number;
    /**
     * - Longest ray (view units).
     */
    maxDistance: number;
    /**
     * - Hit tolerance behind the depth buffer (view units).
     */
    thickness: number;
    /**
     * - Linear march steps (8..128).
     */
    steps: number;
    /**
     * - Bisection steps (0..8).
     */
    refine: number;
    /**
     * - Screen-edge fade (share of the screen).
     */
    edgeFade: number;
    /**
     * - March steps of the water surfaces' own rays (0..64; 0: off).
     */
    waterSteps: number;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
