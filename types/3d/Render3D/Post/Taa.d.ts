/**
 * Checks a TAA value: `undefined`, `null`, a boolean (the defaults: `aa` decides whether TAA runs)
 * or an object of TAA_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.taa`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateTaa(value: unknown, path: string): {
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
 * A TAA value as the renderer keeps it (always an object: the settings only apply with
 * `aa: "taa"`): the defaults for `undefined` / `null` / a boolean, overlaid with an object's keys.
 * @param {unknown} value
 * @returns {TaaSettings}
 * @throws {TypeError} When the value is invalid (see ValidateTaa).
 */
export function ResolveTaa(value: unknown): TaaSettings;
/**
 * The radical inverse of `index` in `base` (the Halton sequence), in [0, 1).
 * @param {number} index - From 1.
 * @param {number} base
 * @returns {number}
 */
export function Halton(index: number, base: number): number;
/**
 * The sub-pixel jitter of frame `frame` (pixels, each axis in (−½, ½)): Halton(2, 3) from index 1,
 * cycling over `samples`.
 * @param {number} frame
 * @param {number} [samples=8]
 * @param {number[]} [out]
 * @returns {number[]} [x, y]
 */
export function TaaJitter(frame: number, samples?: number, out?: number[]): number[];
/**
 * Offsets a column-major projection matrix by `(x, y)` in NDC (clip.xy += offset × clip.w): a
 * perspective or an orthographic projection moves its image by that much without changing depth.
 * @param {Float32Array|number[]} out - 16 numbers (may be `projection`).
 * @param {ArrayLike<number>} projection
 * @param {number} x
 * @param {number} y
 */
export function JitterProjection(out: Float32Array | number[], projection: ArrayLike<number>, x: number, y: number): number[] | Float32Array<ArrayBufferLike>;
/** RGB to YCoCg (the resolve's clip space), on the CPU (the GLSL `gfTaaYCoCg` does the same). */
export function RgbToYCoCg([r, g, b]: [any, any, any]): number[];
/** YCoCg to RGB (the inverse of RgbToYCoCg). */
export function YCoCgToRgb([y, co, cg]: [any, any, any]): any[];
/**
 * Clips `history` towards the centre of the box [min, max] (Playdead's clip: the point where the
 * segment from the centre to `history` leaves the box), on the CPU; inside the box it is unchanged.
 * @param {number[]} min
 * @param {number[]} max
 * @param {number[]} history
 * @returns {number[]}
 */
export function ClipToBox(min: number[], max: number[], history: number[]): number[];
/**
 * The velocity form of a standard vertex stage (includes expanded, variant defines and the
 * GF_FOLIAGE edit in place): its world matrix, instance matrices, joint palette, CPU-deformed
 * position (`GF_VEL_PREV_POSITION`) and wind clock switch between the previous and the current
 * state, and main() emits both positions. Null when the source is not the built-in stage (a
 * project's own override): its moving meshes then keep the camera's motion only.
 * @param {string} vertex
 * @returns {string|null}
 */
export function VelocityVertex(vertex: string): string | null;
/**
 * An effect's fragment (G14 `"ssr"` trace, G15 `"volumetric"` march, G7 `"gtao"`, AAA-09 `"contact"` shadows) with its fixed
 * per-pixel noise rotated by `uTaaNoise` (a Cranley-Patterson rotation by the frame's golden-ratio
 * step, see `TaaNoise`), for TAA to average. Null when the line is not found.
 * @param {string} fragment
 * @param {"ssr"|"volumetric"|"gtao"|"contact"} effect
 * @returns {string|null}
 */
export function TaaNoiseFragment(fragment: string, effect: "ssr" | "volumetric" | "gtao" | "contact"): string | null;
/**
 * The noise rotation of TAA frame `frame` (the golden-ratio sequence: any run of frames covers
 * [0, 1) evenly).
 * @param {number} frame
 * @returns {number}
 */
export function TaaNoise(frame: number): number;
/**
 * AAA-07 temporal anti-aliasing (`aa: "taa"`, opt-in, WebGL only): the main view is drawn with a
 * sub-pixel Halton(2, 3) jitter on its projection, and each frame is blended into an HDR history
 * that follows the scene's motion. Resolved in the scene's own colour space (scene-linear with
 * `hdr`), after the transparent meshes and before bloom and the output transform; the colour
 * grading, `post` shader and tone map then run on the resolved frame.
 *
 * - **Jitter**: the projection is offset by `(halton2(i) − ½, halton3(i) − ½)` pixels, `i` cycling
 *   over `samples` (8 by default), for the main view and its pre-passes (G7 AO, G14 SSR) only. The
 *   shadow, probe and planar-reflection passes, culling and the grass LOD keep the plain matrix.
 * - **Velocity** (a separate pass, not MRT; see `docs/rendering/hdr-output.md`): an RGBA16F
 *   target with the motion of each pixel in UV units (rg: current − previous) and the view depth
 *   the pixel's surface had in the previous frame (b, for disocclusion). Static surfaces come from
 *   one full-screen pass that reprojects the frame's depth with the previous camera
 *   (`VELOCITY_CAMERA_FRAGMENT`); only meshes that moved are drawn again (`VelocityVertex` +
 *   `VELOCITY_FRAGMENT`): a changed world matrix, a GPU skin whose pose changed, CPU-deformed
 *   geometry (CPU skinning, morph targets) whose positions were uploaded again, an InstancedMesh
 *   whose instance matrices were, and wind (`wind` / FoliageMaterial / Grass3D) with the previous
 *   frame's wind clock. They run the standard vertex stage twice, with the previous and the
 *   current state, and keep only the fragments on the visible surface (their depth against the
 *   frame's, so there is no depth buffer to fill again).
 * - **Resolve** (`TAA_RESOLVE_FRAGMENT`): the current frame at the pixel's centre is its 3×3
 *   jittered samples weighted by a Blackman-Harris-like kernel of their distance to it (so the
 *   jitter itself does not shimmer); the history is read at the reprojected position with a 5-tap
 *   Catmull-Rom filter and clipped (Salvi's variance clip inside the min / max box, in YCoCg,
 *   about the 3×3 neighbourhood's mean, from 1.25 σ when still to 0.75 σ at 2 px of motion); the
 *   velocity is taken from the nearest surface of the 3×3 neighbourhood (edges move with the
 *   foreground); in HDR colours are weighted by `1 / (1 + luma)` (Karis) so a bright pixel cannot
 *   dominate. The current frame's weight is `blend` when still, rising with the motion
 *   (velocity-weighted: a history resampled and clipped every frame blurs) up to `motionBlend` at
 *   4 px; a disocclusion (all 4 history texels around the reprojected point 3–8% nearer than the
 *   surface was: one-sided, so a thin surface between texel centres is not one) or a history
 *   off-screen restarts from the current frame.
 * - **Output** (`TAA_OUTPUT_FRAGMENT`): the history goes back into the scene target, with an
 *   optional contrast-adaptive sharpen (a CAS-like 5-tap filter, `sharpness`, kept inside the taps'
 *   range); the history itself stays unsharpened.
 *
 * With `effects` (default true) the effects that hide their sampling under a fixed per-pixel noise
 * (G7 GTAO's slice and step rotations, G14 SSR's march jitter, G15 volumetric fog's segment
 * jitter) rotate it every frame (`TaaNoiseFragment`), so the history averages the noise away.
 *
 * Interaction with the other modes: `aa` is one mode, so TAA replaces FXAA and MSAA (the frame is
 * single-sampled; FoliageMaterial cut-outs use hashed alpha, which the jitter averages into
 * coverage). Without `EXT_color_buffer_float` (RGBA16F history and velocity) it falls back to FXAA.
 */
/** Defaults of the `taa` settings (and of the keys an object leaves out). */
export const TAA_DEFAULTS: Readonly<{
    blend: 0.1;
    motionBlend: 0.5;
    sharpness: 0.25;
    samples: 8;
    effects: true;
}>;
/** Bounds of `samples`. */
export const TAA_MIN_SAMPLES: 2;
export const TAA_MAX_SAMPLES: 32;
/**
 * The TAA settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.taa` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ taa })`. They apply
 * while `aa` is `"taa"`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const TAA_FIELDS: readonly Readonly<SchemaField>[];
/**
 * Camera motion of every pixel: its depth reprojected with the previous camera. rg: (current −
 * previous) position in UV units (the current one without this frame's jitter), b: the surface's
 * view depth in the previous frame.
 */
export const VELOCITY_CAMERA_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uVelDepth;\nuniform mat4 uVelReproject;     // previous view-projection × inverse(this frame's jittered view-projection)\nuniform mat4 uVelReprojectView; // previous view × inverse(this frame's jittered view-projection)\nuniform vec2 uVelJitter;        // this frame's jitter (NDC)\nout vec4 outColor;\nvoid main() {\n    ivec2 pixel = ivec2(gl_FragCoord.xy);\n    vec2 size = vec2(textureSize(uVelDepth, 0));\n    float depth = texelFetch(uVelDepth, pixel, 0).r;\n    vec4 ndc = vec4((vec2(pixel) + 0.5) / size * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);\n    vec4 previous = uVelReproject * ndc;\n    vec4 view = uVelReprojectView * ndc;\n    vec2 now = ndc.xy - uVelJitter;\n    outColor = vec4((now - previous.xy / previous.w) * 0.5, -view.z / view.w, 0.0);\n}";
/**
 * Velocity of a moving mesh (the VelocityVertex stage): rg the motion in UV units, b the previous
 * view depth. Fragments off the frame's visible surface (their view depth more than 1% from the
 * depth buffer's) are dropped, and so are the cut-out's (a hard test at `alphaTest`).
 */
export const VELOCITY_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nin vec4 vInstanceColor;\nin vec4 vVelNow;\nin vec4 vVelPrev;\nin float vVelPrevDepth;\n#ifdef GF_ALPHA_TEST\nuniform sampler2D uAlbedoMap;\nuniform bool uHasAlbedoMap;\nuniform vec4 uAlbedoColor;\nuniform vec2 uUvScale;\nuniform float uAlphaTest;\n#endif\nuniform sampler2D uVelDepth;\nuniform vec4 uVelDepthParams;   // the inverse projection's z and w rows (see gfTaaViewDepth)\nout vec4 outColor;\n\nfloat gfTaaViewDepth(float d, vec4 rows) {\n    float z = d * 2.0 - 1.0;\n    return abs((rows.x * z + rows.y) / (rows.z * z + rows.w));\n}\n\nvoid main() {\n#ifdef GF_ALPHA_TEST\n    float alpha = uAlbedoColor.a * vInstanceColor.a * (uHasAlbedoMap ? texture(uAlbedoMap, vUv * uUvScale).a : 1.0);\n    if (alpha < uAlphaTest) discard;\n#endif\n    float scene = gfTaaViewDepth(texelFetch(uVelDepth, ivec2(gl_FragCoord.xy), 0).r, uVelDepthParams);\n    float own = gfTaaViewDepth(gl_FragCoord.z, uVelDepthParams);\n    if (abs(own - scene) > 0.01 * scene + 1e-4) discard;\n    outColor = vec4((vVelNow.xy / vVelNow.w - vVelPrev.xy / vVelPrev.w) * 0.5, vVelPrevDepth, 1.0);\n}";
/**
 * The resolve: the history reprojected by the velocity, clipped to the neighbourhood and blended
 * with the current frame; written with the frame's view depth in alpha (the next frame's
 * disocclusion test).
 */
export const TAA_RESOLVE_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uTaaColor;     // this frame (texel by texel)\nuniform sampler2D uTaaHistory;   // the previous resolve (linear filtering; alpha: its view depth)\nuniform sampler2D uTaaVelocity;\nuniform sampler2D uTaaDepth;\nuniform vec4 uTaaDepthParams;    // the inverse projection's z and w rows\nuniform vec4 uTaaBlend;          // x: still weight, y: moving weight, z: 1 = restart from this frame, w: 1 = HDR (luma weighting)\nuniform vec2 uTaaJitter;         // this frame's jitter (pixels): where each texel's sample lies off its centre\nout vec4 outColor;\n\nfloat gfTaaViewDepth(float d, vec4 rows) {\n    float z = d * 2.0 - 1.0;\n    return abs((rows.x * z + rows.y) / (rows.z * z + rows.w));\n}\n\nvec3 gfTaaYCoCg(vec3 c) { return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b); }\nvec3 gfTaaRgb(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }\n// HDR: 1 / (1 + luma) weighting (Karis 2014), undone after the blend.\nvec3 gfTaaWeigh(vec3 c) { return uTaaBlend.w > 0.5 ? c / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))) : c; }\nvec3 gfTaaUnweigh(vec3 c) { return uTaaBlend.w > 0.5 ? c / max(1.0 - dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-3) : c; }\n// 5-tap Catmull-Rom (bilinear taps; Jimenez 2016), clamped at 0.\nvec3 gfTaaHistory(vec2 uv) {\n    vec2 size = vec2(textureSize(uTaaHistory, 0));\n    vec2 position = uv * size;\n    vec2 center = floor(position - 0.5) + 0.5;\n    vec2 f = position - center;\n    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));\n    vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);\n    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));\n    vec2 w3 = f * f * (-0.5 + 0.5 * f);\n    vec2 w12 = w1 + w2;\n    vec2 tc0 = (center - 1.0) / size, tc3 = (center + 2.0) / size, tc12 = (center + w2 / w12) / size;\n    vec3 sum = textureLod(uTaaHistory, vec2(tc12.x, tc0.y), 0.0).rgb * (w12.x * w0.y)\n        + textureLod(uTaaHistory, vec2(tc0.x, tc12.y), 0.0).rgb * (w0.x * w12.y)\n        + textureLod(uTaaHistory, tc12, 0.0).rgb * (w12.x * w12.y)\n        + textureLod(uTaaHistory, vec2(tc3.x, tc12.y), 0.0).rgb * (w3.x * w12.y)\n        + textureLod(uTaaHistory, vec2(tc12.x, tc3.y), 0.0).rgb * (w12.x * w3.y);\n    float total = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;\n    return max(sum / total, vec3(0.0));\n}\n// The point where the segment from the box's centre to the colour leaves the box (Playdead 2016).\nvec3 gfTaaClip(vec3 low, vec3 high, vec3 color) {\n    vec3 center = 0.5 * (low + high), extent = 0.5 * (high - low) + 1e-5;\n    vec3 offset = color - center;\n    vec3 units = abs(offset / extent);\n    float scale = max(units.x, max(units.y, units.z));\n    return scale > 1.0 ? center + offset / scale : color;\n}\nvoid main() {\n    ivec2 pixel = ivec2(gl_FragCoord.xy);\n    ivec2 size = textureSize(uTaaColor, 0);\n    // The current frame at the pixel's centre: its 3×3 samples (each off its texel centre by the\n    // jitter) weighted by a Blackman-Harris-like kernel (Karis 2014), so the jitter does not shimmer.\n    vec3 center = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), low = vec3(1e9), high = vec3(-1e9);\n    float total = 0.0;\n    float nearest = 2.0;\n    ivec2 front = pixel;\n    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {\n        ivec2 tap = clamp(pixel + ivec2(x, y), ivec2(0), size - 1);\n        vec3 c = gfTaaYCoCg(gfTaaWeigh(max(texelFetch(uTaaColor, tap, 0).rgb, vec3(0.0))));\n        vec2 offset = vec2(x, y) - uTaaJitter;\n        float w = exp(-3.0 * dot(offset, offset));\n        center += c * w; total += w;\n        m1 += c; m2 += c * c;\n        low = min(low, c); high = max(high, c);\n        float d = texelFetch(uTaaDepth, tap, 0).r;\n        if (d < nearest) { nearest = d; front = tap; }\n    }\n    center /= total;\n    float depth = gfTaaViewDepth(texelFetch(uTaaDepth, pixel, 0).r, uTaaDepthParams);\n    vec4 velocity = texelFetch(uTaaVelocity, front, 0);\n    vec2 uv = (vec2(pixel) + 0.5) / vec2(size);\n    vec2 previousUv = uv - velocity.xy;\n    bool outside = any(lessThan(previousUv, vec2(0.0))) || any(greaterThan(previousUv, vec2(1.0)));\n    if (uTaaBlend.z > 0.5 || outside) {\n        outColor = vec4(gfTaaUnweigh(gfTaaRgb(center)), depth);\n        return;\n    }\n    // Disocclusion: the surface was hidden in the previous frame when every one of the history's 4\n    // texels around it was nearer than the surface was then (a history that is farther is a thin\n    // surface between texel centres, not an occluder).\n    vec2 historySize = vec2(textureSize(uTaaHistory, 0));\n    ivec2 base = ivec2(floor(previousUv * historySize - 0.5));\n    float farthest = 0.0;\n    for (int k = 0; k < 4; k++) {\n        ivec2 tap = clamp(base + ivec2(k & 1, k >> 1), ivec2(0), ivec2(historySize) - 1);\n        farthest = max(farthest, texelFetch(uTaaHistory, tap, 0).a);\n    }\n    float disoccluded = smoothstep(0.03, 0.08, (velocity.z - farthest) / max(velocity.z, 1e-4));\n    // Variance clip (Salvi 2016) inside the neighbourhood's min / max box.\n    vec3 mean = m1 / 9.0, sigma = sqrt(max(m2 / 9.0 - mean * mean, 0.0));\n    // The clip tightens with the motion (the history is resampled, parallax brings in other surfaces).\n    float motion = length(velocity.xy * vec2(size));\n    float gamma = mix(1.25, 0.75, clamp(motion * 0.5, 0.0, 1.0));\n    vec3 history = gfTaaYCoCg(gfTaaWeigh(gfTaaHistory(previousUv)));\n    history = gfTaaClip(max(low, mean - gamma * sigma), min(high, mean + gamma * sigma), history);\n    float weight = mix(uTaaBlend.x, uTaaBlend.y, clamp(motion * 0.25, 0.0, 1.0));\n    weight = max(weight, disoccluded);\n    outColor = vec4(gfTaaUnweigh(gfTaaRgb(mix(history, center, weight))), depth);\n}";
/**
 * The output: the resolved history back into the scene target, with a contrast-adaptive sharpen
 * (AMD CAS's 5-tap form, in the 1 / (1 + max) tone-mapped space so it works on HDR values),
 * clamped to the 5 taps' range (no halo).
 */
export const TAA_OUTPUT_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uTaaResolved;\nuniform float uTaaSharpness;     // 0: a copy\nout vec4 outColor;\nvec3 gfTaaFetch(ivec2 tap, ivec2 size) {\n    vec3 c = texelFetch(uTaaResolved, clamp(tap, ivec2(0), size - 1), 0).rgb;\n    return c / (1.0 + max(c.r, max(c.g, c.b)));\n}\nvoid main() {\n    ivec2 pixel = ivec2(gl_FragCoord.xy);\n    vec3 resolved = texelFetch(uTaaResolved, pixel, 0).rgb;\n    if (uTaaSharpness <= 0.0) { outColor = vec4(resolved, 1.0); return; }\n    ivec2 size = textureSize(uTaaResolved, 0);\n    vec3 c = gfTaaFetch(pixel, size);\n    vec3 n = gfTaaFetch(pixel + ivec2(0, 1), size), s = gfTaaFetch(pixel - ivec2(0, 1), size);\n    vec3 e = gfTaaFetch(pixel + ivec2(1, 0), size), w = gfTaaFetch(pixel - ivec2(1, 0), size);\n    vec3 low = min(c, min(min(n, s), min(e, w))), high = max(c, max(max(n, s), max(e, w)));\n    vec3 amplitude = sqrt(clamp(min(low, 1.0 - high) / max(high, 1e-5), 0.0, 1.0));\n    vec3 lobe = amplitude * (-1.0 / mix(8.0, 5.0, uTaaSharpness));\n    // Kept inside the 5 taps' range: no ring brighter or darker than the neighbourhood.\n    vec3 t = clamp((c + (n + s + e + w) * lobe) / (1.0 + 4.0 * lobe), low, min(high, vec3(0.999)));\n    outColor = vec4(t / (1.0 - max(t.r, max(t.g, t.b))), 1.0);\n}";
export type TaaSettings = {
    /**
     * - Weight of the new frame where the image is still (0.02..1).
     */
    blend: number;
    /**
     * - Weight of the new frame where it moves ≥ 4 px a frame (0.02..1).
     */
    motionBlend: number;
    /**
     * - Contrast-adaptive sharpening of the resolved frame (0..1).
     */
    sharpness: number;
    /**
     * - Length of the Halton(2, 3) jitter sequence (2..32).
     */
    samples: number;
    /**
     * - GTAO, SSR and volumetric fog rotate their noise every frame.
     */
    effects: boolean;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
