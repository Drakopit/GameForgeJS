/**
 * Checks an AO value: `undefined`, `null`, `false`, `true` or an object of AO_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.ao`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateAo(value: unknown, path: string): {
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
 * An AO value as the renderer keeps it: null for `undefined` / `null` / `false`, the defaults for
 * `true`, the defaults overlaid with an object's keys otherwise (a fresh object).
 * @param {unknown} value
 * @returns {AoSettings|null}
 * @throws {TypeError} When the value is invalid (see ValidateAo).
 */
export function ResolveAo(value: unknown): AoSettings | null;
/**
 * The half-resolution size of the AO targets for a frame (rounded up).
 * @param {number} width
 * @param {number} height
 * @returns {[number, number]}
 */
export function AoSize(width: number, height: number): [number, number];
/**
 * The GTAO fragment of a quality (half resolution, into an RGBA8 target: visibility × 127/255 in red).
 * Uniforms: `uProjection` (x: projection[5], y: projection[11], z: projection[15]: clip w = y·z_view + z),
 * `uAo` (x: radius, y / z: falloff weight = clamp(distance·y + z, 0, 1), w: largest radius in texels).
 * @param {"low"|"medium"|"high"} quality
 * @returns {string}
 */
export function GtaoFragment(quality: "low" | "medium" | "high"): string;
/**
 * The GF_GTAO form of a lit fragment source (includes expanded): GTAO_LIT_CHUNK before gf_lights'
 * gfLighting(), and `ao *= gfGtao();` at the top of gfLighting() and (when present) gfLightingPbr().
 * Their `ao` scales only the ambient, hemisphere and image-based terms. Null when the source does
 * not hold gfLighting() exactly once (no gf_lights, or a project's own override): it is then drawn
 * without the occlusion.
 * @param {string} fragment
 * @returns {string|null}
 */
export function GtaoLitFragment(fragment: string): string | null;
/**
 * G7 ambient occlusion (opt-in): GTAO (Jimenez et al., "Practical Real-Time Strategies for Accurate
 * Indirect Occlusion", SIGGRAPH 2016; the integration follows Intel's XeGTAO) at half resolution,
 * applied to the ambient light only.
 *
 * - **Normal pre-pass** (half resolution): the opaque meshes of the main view again, with the
 *   standard vertex stage (skinning, instancing and wind included) and a fragment that writes the
 *   view-space geometric normal (octahedral, 16 bits per coordinate in RGBA8) and depth (a DEPTH_COMPONENT32F texture). Alpha-tested
 *   materials cut the same holes as in the colour pass. A pre-pass rather than MRT in the colour
 *   pass: MRT would make every program of the frame (built-in variants, ShaderMaterials, water,
 *   sky) write a second output and draw the full-resolution scene with two targets bound, while
 *   the pre-pass costs one extra vertex pass of the opaque meshes and a quarter of the fragments;
 *   and the occlusion is then known *before* the colour pass, so the lit programs multiply only
 *   their ambient term by it, which a post pass over the shaded colour cannot separate (the LDR
 *   frame is clamped and fogged by then).
 * - **GTAO** (half resolution): `slices` screen directions per pixel (rotated by a 4×4 ordered
 *   pattern), `steps` depth samples each way along each, up to `radius` world units; per
 *   slice the two horizons, with a linear `falloff` over the last part of the radius, give the
 *   cosine-weighted visible arc (the GTAO inner integral against the projected normal).
 * - **Denoise** (half resolution): 5×5 kernel that averages the 4×4 pattern, each tap weighted by its distance
 *   to the centre's tangent plane (no blur across depth edges); `intensity` is applied here as a
 *   power (1 is the physical value). Output RGBA8: occlusion in red, the texel's view distance
 *   (over the far plane's) packed in 24 bits in green, blue and alpha.
 * - **Upsample in the lit programs** (GF_GTAO): each opaque lit fragment reads the four nearest
 *   half-resolution texels, bilinear weights times a Gaussian of their view-depth difference to its
 *   own (joint bilateral upsample), and multiplies the material `ao` by the result. In gf_lights /
 *   gf_pbr / gf_ibl `ao` scales only the ambient, hemisphere and image-based terms: direct light is
 *   not occluded. Transparent meshes, unlit and celestial materials do not read it.
 *
 * Without `ao` nothing here runs and no program changes: the frame is the one drawn before G7.
 * WebGL only (the WebGPU backend has no lit post or pre-pass yet).
 */
/** Slices × steps (each step samples both directions) of each `quality`. */
export const AO_QUALITY: Readonly<{
    low: Readonly<{
        slices: 2;
        steps: 4;
    }>;
    medium: Readonly<{
        slices: 3;
        steps: 6;
    }>;
    high: Readonly<{
        slices: 4;
        steps: 8;
    }>;
}>;
/** The accepted `quality` names. */
export const AO_QUALITIES: readonly ("high" | "low" | "medium")[];
/** Defaults of `ao: true` (and of the keys an object leaves out). */
export const AO_DEFAULTS: Readonly<{
    enabled: true;
    intensity: 1;
    radius: 1;
    falloff: 0.6;
    quality: "low" | "medium" | "high";
}>;
/**
 * The AO settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.ao` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ ao })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const AO_FIELDS: readonly Readonly<SchemaField>[];
/**
 * The fragment stage of the normal pre-pass (paired with the standard vertex stage and its
 * variant defines): view-space geometric normal, alpha test of GF_ALPHA_TEST materials.
 */
export const AO_NORMAL_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec3 vNormal;\nin vec2 vUv;\nin vec4 vInstanceColor;\nuniform mat4 uView;\n#ifdef GF_ALPHA_TEST\nuniform sampler2D uAlbedoMap;\nuniform bool uHasAlbedoMap;\nuniform vec4 uAlbedoColor;\nuniform vec2 uUvScale;\nuniform float uAlphaTest;\n#endif\nout vec4 outColor;\nvoid main() {\n#ifdef GF_ALPHA_TEST\n    float alpha = uAlbedoColor.a * vInstanceColor.a * (uHasAlbedoMap ? texture(uAlbedoMap, vUv * uUvScale).a : 1.0);\n    if (alpha < uAlphaTest) discard;\n#endif\n    vec3 normal = normalize(mat3(uView) * normalize(vNormal));\n    if (!gl_FrontFacing) normal = -normal;\n    // Octahedral encoding, 16 bits per coordinate (two bytes each): an 8-bit normal would tilt the\n    // tangent plane enough to occlude flat surfaces seen at grazing angles.\n    vec2 o = normal.xy / (abs(normal.x) + abs(normal.y) + abs(normal.z));\n    if (normal.z < 0.0) o = (1.0 - abs(o.yx)) * vec2(o.x >= 0.0 ? 1.0 : -1.0, o.y >= 0.0 ? 1.0 : -1.0);\n    vec2 q = floor((o * 0.5 + 0.5) * 65535.0 + 0.5);\n    vec2 high = floor(q / 256.0);\n    outColor = vec4(high.x, q.x - high.x * 256.0, high.y, q.y - high.y * 256.0) / 255.0;\n}";
/**
 * The denoise fragment (half resolution): a 5×5 average of the raw visibility (stored × 127/255), each tap weighted
 * by its distance to the centre texel's tangent plane over `uDenoise.x` (world units, from the
 * radius), then `pow(visibility, uDenoise.y)` (intensity) in red and the view distance / far
 * (`uDenoise.z`) packed in 24 bits in green, blue and alpha (read back by the lit programs' upsample).
 */
export const GTAO_DENOISE_FRAGMENT: "#version 300 es\nprecision highp float;\n#define GF_PI 3.14159265359\n#define GF_HALF_PI 1.57079632679\nuniform highp sampler2D uDepth;     // half-resolution window depth (DEPTH_COMPONENT32F)\nuniform sampler2D uNormal;          // view-space normal, octahedral, 16 bits per coordinate\nuniform mat4 uInverseProjection;\nout vec4 outColor;\n\nvec3 gfViewPosition(ivec2 texel, float depth) {\n    vec2 uv = (vec2(texel) + 0.5) / vec2(textureSize(uDepth, 0));\n    vec4 p = uInverseProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);\n    return p.xyz / p.w;\n}\nvec3 gfViewNormal(ivec2 texel) {\n    vec4 b = floor(texelFetch(uNormal, texel, 0) * 255.0 + 0.5);\n    vec2 o = vec2(b.x * 256.0 + b.y, b.z * 256.0 + b.w) / 65535.0 * 2.0 - 1.0;\n    vec3 n = vec3(o, 1.0 - abs(o.x) - abs(o.y));\n    if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);\n    return normalize(n);\n}\nuniform sampler2D uRaw;\nuniform vec3 uDenoise;              // x: plane tolerance (world), y: intensity, z: far (the packed distance's unit)\n\nvec3 gfPackDepth(float value01) {\n    float value = floor(clamp(value01, 0.0, 1.0) * 16777215.0 + 0.5);\n    float high = floor(value / 65536.0);\n    value -= high * 65536.0;\n    float middle = floor(value / 256.0);\n    return vec3(high, middle, value - middle * 256.0) / 255.0;\n}\n\nvoid main() {\n    ivec2 texel = ivec2(gl_FragCoord.xy);\n    ivec2 size = textureSize(uDepth, 0);\n    float depth = texelFetch(uDepth, texel, 0).r;\n    if (depth >= 1.0) { outColor = vec4(1.0, gfPackDepth(1.0)); return; }\n    vec3 P = gfViewPosition(texel, depth);\n    vec3 N = gfViewNormal(texel);\n    float sum = 0.0, total = 0.0;\n    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {\n        ivec2 tap = clamp(texel + ivec2(x, y), ivec2(0), size - 1);\n        float tapDepth = texelFetch(uDepth, tap, 0).r;\n        if (tapDepth >= 1.0) continue;\n        float plane = dot(gfViewPosition(tap, tapDepth) - P, N) / uDenoise.x;\n        // [0.5, 1, 1, 1, 0.5] per axis: every residue mod 4 of the noise pattern weighs the same.\n        float weight = (abs(x) == 2 ? 0.5 : 1.0) * (abs(y) == 2 ? 0.5 : 1.0) * exp(-plane * plane);\n        sum += texelFetch(uRaw, tap, 0).r * weight;\n        total += weight;\n    }\n    float visibility = total > 0.0 ? min(sum / total * (255.0 / 127.0), 1.0) : 1.0;\n    outColor = vec4(pow(max(visibility, 0.03), uDenoise.y), gfPackDepth(abs(P.z) / uDenoise.z));\n}";
/**
 * The GF_GTAO chunk of the lit programs: the joint bilateral upsample of the half-resolution AO
 * (four texels: bilinear weights × a Gaussian of the view-distance difference over the tolerance;
 * when every texel is off the surface, the nearest in depth).
 */
export const GTAO_LIT_CHUNK: "// GF_GTAO (G7): ambient occlusion of the frame (half resolution), joint bilateral upsample.\nuniform highp sampler2D uGtaoMap;   // r: occlusion, gba: view distance / far (24 bits)\nuniform vec4 uGtaoDepth;            // window depth -> view z: (x\u00B7z + y) / (z\u00B7z + w), z the NDC depth\nuniform vec4 uGtaoUpsample;         // xy: half-resolution texels per pixel, z: absolute, w: relative depth tolerance\nuniform float uGtaoFar;             // the distance the packed depths are divided by\nfloat gfGtao() {\n    vec2 p = gl_FragCoord.xy * uGtaoUpsample.xy - 0.5;\n    ivec2 cell = ivec2(floor(p)), last = textureSize(uGtaoMap, 0) - 1;\n    vec2 f = p - floor(p);\n    ivec2 c0 = clamp(cell, ivec2(0), last), c1 = clamp(cell + 1, ivec2(0), last);\n    vec4 s00 = texelFetch(uGtaoMap, c0, 0), s10 = texelFetch(uGtaoMap, ivec2(c1.x, c0.y), 0);\n    vec4 s01 = texelFetch(uGtaoMap, ivec2(c0.x, c1.y), 0), s11 = texelFetch(uGtaoMap, c1, 0);\n    const vec3 unpack = vec3(65536.0, 256.0, 1.0) * (255.0 / 16777215.0);\n    vec4 depths = vec4(dot(s00.gba, unpack), dot(s10.gba, unpack), dot(s01.gba, unpack), dot(s11.gba, unpack)) * uGtaoFar;\n    float zn = gl_FragCoord.z * 2.0 - 1.0;\n    float z = abs((uGtaoDepth.x * zn + uGtaoDepth.y) / (uGtaoDepth.z * zn + uGtaoDepth.w));\n    vec4 delta = abs(depths - z) / max(uGtaoUpsample.z, z * uGtaoUpsample.w);\n    vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) * exp(-delta * delta);\n    vec4 occlusion = vec4(s00.r, s10.r, s01.r, s11.r);\n    float total = w.x + w.y + w.z + w.w;\n    if (total > 0.02) return dot(occlusion, w) / total;\n    // Every texel is off this surface (a thin or new edge): the one nearest in depth.\n    float m = min(min(delta.x, delta.y), min(delta.z, delta.w));\n    return m == delta.x ? occlusion.x : m == delta.y ? occlusion.y : m == delta.z ? occlusion.z : occlusion.w;\n}\n";
/**
 * AO as the renderer keeps it (`ResolveAo`, `renderer.ao`).
 */
export type AoSettings = {
    /**
     * - Draw the occlusion (false keeps the values for later).
     */
    enabled: boolean;
    /**
     * - Exponent of the visibility (1: physical, 0: none).
     */
    intensity: number;
    /**
     * - World distance within which geometry occludes.
     */
    radius: number;
    /**
     * - Share of the radius over which an occluder's weight fades out, (0, 1].
     */
    falloff: number;
    /**
     * - Slices × steps per pixel (see AO_QUALITY).
     */
    quality: "low" | "medium" | "high";
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
