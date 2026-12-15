// @ts-check
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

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
export const TAA_DEFAULTS = Object.freeze({ blend: 0.1, motionBlend: 0.5, sharpness: 0.25, samples: 8, effects: true });
/** Bounds of `samples`. */
export const TAA_MIN_SAMPLES = 2;
export const TAA_MAX_SAMPLES = 32;

/**
 * The TAA settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.taa` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ taa })`. They apply
 * while `aa` is `"taa"`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const TAA_FIELDS = Object.freeze([
    { key: "blend", type: "number", min: 0.02, max: 1, step: 0.01, default: TAA_DEFAULTS.blend, description: "Weight of the new frame where the image is still (lower: smoother, slower to settle)." },
    { key: "motionBlend", type: "number", min: 0.02, max: 1, step: 0.01, default: TAA_DEFAULTS.motionBlend, description: "Weight of the new frame where the image moves 4 pixels a frame or more (higher: sharper in motion, less smoothing)." },
    { key: "sharpness", type: "number", min: 0, max: 1, step: 0.05, default: TAA_DEFAULTS.sharpness, description: "Contrast-adaptive sharpening of the resolved frame (0: none)." },
    { key: "samples", type: "number", min: TAA_MIN_SAMPLES, max: TAA_MAX_SAMPLES, step: 1, default: TAA_DEFAULTS.samples, description: "Length of the Halton(2, 3) jitter sequence." },
    { key: "effects", type: "boolean", default: TAA_DEFAULTS.effects, description: "Let GTAO, SSR and volumetric fog change their noise every frame (the history averages it)." },
].map(field => Object.freeze(field)));

const KEYS = TAA_FIELDS.map(field => field.key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);

/**
 * Checks a TAA value: `undefined`, `null`, a boolean (the defaults: `aa` decides whether TAA runs)
 * or an object of TAA_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.taa`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateTaa(value, path) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || typeof value === "boolean") return { errors, warnings };
    if (!isObject(value)) {
        errors.push({ path, message: "expected true or { blend, motionBlend, sharpness, samples, effects }" });
        return { errors, warnings };
    }
    const v = /** @type {Record<string, unknown>} */ (value);
    const fail = (key, message) => errors.push({ path: `${path}.${key}`, message });
    for (const key of Object.keys(v)) if (!KEYS.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    for (const key of ["blend", "motionBlend"])
        if (key in v && !(finite(v[key]) && /** @type {number} */ (v[key]) >= 0.02 && /** @type {number} */ (v[key]) <= 1)) fail(key, "expected a number from 0.02 to 1");
    if ("sharpness" in v && !(finite(v.sharpness) && /** @type {number} */ (v.sharpness) >= 0 && /** @type {number} */ (v.sharpness) <= 1)) fail("sharpness", "expected a number from 0 to 1");
    if ("samples" in v && !(Number.isInteger(v.samples) && /** @type {number} */ (v.samples) >= TAA_MIN_SAMPLES && /** @type {number} */ (v.samples) <= TAA_MAX_SAMPLES))
        fail("samples", `expected an integer from ${TAA_MIN_SAMPLES} to ${TAA_MAX_SAMPLES}`);
    if ("effects" in v && typeof v.effects !== "boolean") fail("effects", "expected true or false");
    return { errors, warnings };
}

/**
 * A TAA value as the renderer keeps it (always an object: the settings only apply with
 * `aa: "taa"`): the defaults for `undefined` / `null` / a boolean, overlaid with an object's keys.
 * @param {unknown} value
 * @returns {TaaSettings}
 * @throws {TypeError} When the value is invalid (see ValidateTaa).
 */
export function ResolveTaa(value) {
    const { errors } = ValidateTaa(value, "taa");
    if (errors.length) throw new TypeError(`Invalid taa: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
    const settings = /** @type {TaaSettings} */ ({ ...TAA_DEFAULTS });
    if (isObject(value)) for (const key of KEYS) if (key in /** @type {object} */ (value)) settings[key] = value[key];
    return settings;
}

/**
 * The radical inverse of `index` in `base` (the Halton sequence), in [0, 1).
 * @param {number} index - From 1.
 * @param {number} base
 * @returns {number}
 */
export function Halton(index, base) {
    let result = 0, fraction = 1 / base, i = index;
    while (i > 0) {
        result += (i % base) * fraction;
        i = Math.floor(i / base);
        fraction /= base;
    }
    return result;
}

/**
 * The sub-pixel jitter of frame `frame` (pixels, each axis in (−½, ½)): Halton(2, 3) from index 1,
 * cycling over `samples`.
 * @param {number} frame
 * @param {number} [samples=8]
 * @param {number[]} [out]
 * @returns {number[]} [x, y]
 */
export function TaaJitter(frame, samples = TAA_DEFAULTS.samples, out = [0, 0]) {
    const index = (Math.max(0, Math.floor(frame)) % Math.max(1, samples)) + 1;
    out[0] = Halton(index, 2) - 0.5;
    out[1] = Halton(index, 3) - 0.5;
    return out;
}

/**
 * Offsets a column-major projection matrix by `(x, y)` in NDC (clip.xy += offset × clip.w): a
 * perspective or an orthographic projection moves its image by that much without changing depth.
 * @param {Float32Array|number[]} out - 16 numbers (may be `projection`).
 * @param {ArrayLike<number>} projection
 * @param {number} x
 * @param {number} y
 */
export function JitterProjection(out, projection, x, y) {
    for (let column = 0; column < 4; column++) {
        const w = projection[column * 4 + 3];
        out[column * 4] = projection[column * 4] + x * w;
        out[column * 4 + 1] = projection[column * 4 + 1] + y * w;
        out[column * 4 + 2] = projection[column * 4 + 2];
        out[column * 4 + 3] = w;
    }
    return out;
}

/** RGB to YCoCg (the resolve's clip space), on the CPU (the GLSL `gfTaaYCoCg` does the same). */
export function RgbToYCoCg([r, g, b]) {
    return [0.25 * r + 0.5 * g + 0.25 * b, 0.5 * r - 0.5 * b, -0.25 * r + 0.5 * g - 0.25 * b];
}
/** YCoCg to RGB (the inverse of RgbToYCoCg). */
export function YCoCgToRgb([y, co, cg]) {
    return [y + co - cg, y + cg, y - co - cg];
}

/**
 * Clips `history` towards the centre of the box [min, max] (Playdead's clip: the point where the
 * segment from the centre to `history` leaves the box), on the CPU; inside the box it is unchanged.
 * @param {number[]} min
 * @param {number[]} max
 * @param {number[]} history
 * @returns {number[]}
 */
export function ClipToBox(min, max, history) {
    const center = min.map((value, k) => 0.5 * (value + max[k]));
    const extent = min.map((value, k) => 0.5 * (max[k] - value) + 1e-6);
    const offset = history.map((value, k) => value - center[k]);
    const scale = Math.max(...offset.map((value, k) => Math.abs(value / extent[k])));
    return scale > 1 ? center.map((value, k) => value + offset[k] / scale) : history.slice();
}

/** The fragment header of the full-screen TAA passes. */
const HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
`;

/** View depth (positive) of a window depth `d` from the inverse projection's z and w rows (x: [2][2], y: [3][2], z: [2][3], w: [3][3]). */
const VIEW_DEPTH_GLSL = `
float gfTaaViewDepth(float d, vec4 rows) {
    float z = d * 2.0 - 1.0;
    return abs((rows.x * z + rows.y) / (rows.z * z + rows.w));
}
`;

/**
 * Camera motion of every pixel: its depth reprojected with the previous camera. rg: (current −
 * previous) position in UV units (the current one without this frame's jitter), b: the surface's
 * view depth in the previous frame.
 */
export const VELOCITY_CAMERA_FRAGMENT = `${HEADER}uniform sampler2D uVelDepth;
uniform mat4 uVelReproject;     // previous view-projection × inverse(this frame's jittered view-projection)
uniform mat4 uVelReprojectView; // previous view × inverse(this frame's jittered view-projection)
uniform vec2 uVelJitter;        // this frame's jitter (NDC)
out vec4 outColor;
void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    vec2 size = vec2(textureSize(uVelDepth, 0));
    float depth = texelFetch(uVelDepth, pixel, 0).r;
    vec4 ndc = vec4((vec2(pixel) + 0.5) / size * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec4 previous = uVelReproject * ndc;
    vec4 view = uVelReprojectView * ndc;
    vec2 now = ndc.xy - uVelJitter;
    outColor = vec4((now - previous.xy / previous.w) * 0.5, -view.z / view.w, 0.0);
}`;

/**
 * Velocity of a moving mesh (the VelocityVertex stage): rg the motion in UV units, b the previous
 * view depth. Fragments off the frame's visible surface (their view depth more than 1% from the
 * depth buffer's) are dropped, and so are the cut-out's (a hard test at `alphaTest`).
 */
export const VELOCITY_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
in vec4 vInstanceColor;
in vec4 vVelNow;
in vec4 vVelPrev;
in float vVelPrevDepth;
#ifdef GF_ALPHA_TEST
uniform sampler2D uAlbedoMap;
uniform bool uHasAlbedoMap;
uniform vec4 uAlbedoColor;
uniform vec2 uUvScale;
uniform float uAlphaTest;
#endif
uniform sampler2D uVelDepth;
uniform vec4 uVelDepthParams;   // the inverse projection's z and w rows (see gfTaaViewDepth)
out vec4 outColor;
${VIEW_DEPTH_GLSL}
void main() {
#ifdef GF_ALPHA_TEST
    float alpha = uAlbedoColor.a * vInstanceColor.a * (uHasAlbedoMap ? texture(uAlbedoMap, vUv * uUvScale).a : 1.0);
    if (alpha < uAlphaTest) discard;
#endif
    float scene = gfTaaViewDepth(texelFetch(uVelDepth, ivec2(gl_FragCoord.xy), 0).r, uVelDepthParams);
    float own = gfTaaViewDepth(gl_FragCoord.z, uVelDepthParams);
    if (abs(own - scene) > 0.01 * scene + 1e-4) discard;
    outColor = vec4((vVelNow.xy / vVelNow.w - vVelPrev.xy / vVelPrev.w) * 0.5, vVelPrevDepth, 1.0);
}`;

/** The VelocityVertex edits: declarations before gf_deform, the previous state in its helpers, and main(). */
const VELOCITY_GLOBALS = `uniform mat4 uModel;
// AAA-07 velocity (see Post/Taa.js): the standard stage runs twice, with the previous state first.
uniform mat4 uVelPrevModel;
uniform mat4 uVelViewProjection;      // this frame's, without the jitter
uniform mat4 uVelPrevViewProjection;
uniform mat4 uVelPrevView;
uniform vec4 uVelWind[2];             // the wind force now (0) and in the previous frame (1)
bool gfVelPrevious;
mat4 gfVelModel;
vec4 uWindForce;
#ifdef GF_VEL_PREV_POSITION
layout(location = 12) in vec3 aVelPrevPosition;
#endif
out vec4 vVelNow;
out vec4 vVelPrev;
out float vVelPrevDepth;`;

const VELOCITY_MAIN = `void main() {
#ifdef GF_VEL_PREV_POSITION
    vec3 previousPosition = aVelPrevPosition;
#else
    vec3 previousPosition = aPosition;
#endif
    gfVelPrevious = true; gfVelModel = uVelPrevModel; uWindForce = uVelWind[1];
    gfEmitVertex(previousPosition, aNormal, aTangent, aUv);
    vec4 previousWorld = vec4(vWorldPosition, 1.0);
    gfVelPrevious = false; gfVelModel = uModel; uWindForce = uVelWind[0];
    gfEmitVertex(aPosition, aNormal, aTangent, aUv);
    vVelNow = uVelViewProjection * vec4(vWorldPosition, 1.0);
    vVelPrev = uVelPrevViewProjection * previousWorld;
    vVelPrevDepth = -(uVelPrevView * previousWorld).z;
}`;

const VELOCITY_EDITS = Object.freeze([
    { find: "uniform mat4 uModel;", replace: VELOCITY_GLOBALS, required: true },
    { find: "    mat4 deform = gfModelMatrix(uModel) * gfSkinMatrix();", replace: "    mat4 deform = gfModelMatrix(gfVelModel) * gfSkinMatrix();", required: true },
    { find: "    mat4 deform = uModel;", replace: "    mat4 deform = gfVelModel;", required: true },
    { find: "layout(location = 6) in mat4 aInstanceMatrix;", replace: "layout(location = 6) in mat4 aInstanceMatrix;\nlayout(location = 12) in mat4 aVelPrevInstance;", required: true },
    { find: "    return model * aInstanceMatrix;", replace: "    return model * (gfVelPrevious ? aVelPrevInstance : aInstanceMatrix);", required: true },
    { find: "uniform highp sampler2D uJointMatrices;", replace: "uniform highp sampler2D uJointMatrices;\nuniform highp sampler2D uVelPrevJoints;", required: true },
    {
        find: "    int row = int(joint + 0.5);",
        replace: "    int row = int(joint + 0.5);\n    if (gfVelPrevious) return mat4(texelFetch(uVelPrevJoints, ivec2(0, row), 0), texelFetch(uVelPrevJoints, ivec2(1, row), 0),\n"
            + "        texelFetch(uVelPrevJoints, ivec2(2, row), 0), texelFetch(uVelPrevJoints, ivec2(3, row), 0));",
        required: true,
    },
    { find: "void main() {\n    gfEmitVertex(aPosition, aNormal, aTangent, aUv);\n}", replace: VELOCITY_MAIN, required: true },
].map(edit => Object.freeze(edit)));

/**
 * The velocity form of a standard vertex stage (includes expanded, variant defines and the
 * GF_FOLIAGE edit in place): its world matrix, instance matrices, joint palette, CPU-deformed
 * position (`GF_VEL_PREV_POSITION`) and wind clock switch between the previous and the current
 * state, and main() emits both positions. Null when the source is not the built-in stage (a
 * project's own override): its moving meshes then keep the camera's motion only.
 * @param {string} vertex
 * @returns {string|null}
 */
export function VelocityVertex(vertex) {
    let text = String(vertex ?? "");
    if (text.includes("gfVelPrevious")) return null;
    for (const { find, replace } of VELOCITY_EDITS) {
        const at = text.indexOf(find);
        if (at < 0 || text.indexOf(find, at + 1) >= 0) return null;
        text = text.slice(0, at) + replace + text.slice(at + find.length);
    }
    // The wind force is a variable set by main() (declared with the globals above).
    return text.replace(/^uniform vec4 uWindForce;[^\n]*$/gm, "");
}

/**
 * The resolve: the history reprojected by the velocity, clipped to the neighbourhood and blended
 * with the current frame; written with the frame's view depth in alpha (the next frame's
 * disocclusion test).
 */
export const TAA_RESOLVE_FRAGMENT = `${HEADER}uniform sampler2D uTaaColor;     // this frame (texel by texel)
uniform sampler2D uTaaHistory;   // the previous resolve (linear filtering; alpha: its view depth)
uniform sampler2D uTaaVelocity;
uniform sampler2D uTaaDepth;
uniform vec4 uTaaDepthParams;    // the inverse projection's z and w rows
uniform vec4 uTaaBlend;          // x: still weight, y: moving weight, z: 1 = restart from this frame, w: 1 = HDR (luma weighting)
uniform vec2 uTaaJitter;         // this frame's jitter (pixels): where each texel's sample lies off its centre
out vec4 outColor;
${VIEW_DEPTH_GLSL}
vec3 gfTaaYCoCg(vec3 c) { return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b); }
vec3 gfTaaRgb(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
// HDR: 1 / (1 + luma) weighting (Karis 2014), undone after the blend.
vec3 gfTaaWeigh(vec3 c) { return uTaaBlend.w > 0.5 ? c / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))) : c; }
vec3 gfTaaUnweigh(vec3 c) { return uTaaBlend.w > 0.5 ? c / max(1.0 - dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-3) : c; }
// 5-tap Catmull-Rom (bilinear taps; Jimenez 2016), clamped at 0.
vec3 gfTaaHistory(vec2 uv) {
    vec2 size = vec2(textureSize(uTaaHistory, 0));
    vec2 position = uv * size;
    vec2 center = floor(position - 0.5) + 0.5;
    vec2 f = position - center;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
    vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
    vec2 w3 = f * f * (-0.5 + 0.5 * f);
    vec2 w12 = w1 + w2;
    vec2 tc0 = (center - 1.0) / size, tc3 = (center + 2.0) / size, tc12 = (center + w2 / w12) / size;
    vec3 sum = textureLod(uTaaHistory, vec2(tc12.x, tc0.y), 0.0).rgb * (w12.x * w0.y)
        + textureLod(uTaaHistory, vec2(tc0.x, tc12.y), 0.0).rgb * (w0.x * w12.y)
        + textureLod(uTaaHistory, tc12, 0.0).rgb * (w12.x * w12.y)
        + textureLod(uTaaHistory, vec2(tc3.x, tc12.y), 0.0).rgb * (w3.x * w12.y)
        + textureLod(uTaaHistory, vec2(tc12.x, tc3.y), 0.0).rgb * (w12.x * w3.y);
    float total = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
    return max(sum / total, vec3(0.0));
}
// The point where the segment from the box's centre to the colour leaves the box (Playdead 2016).
vec3 gfTaaClip(vec3 low, vec3 high, vec3 color) {
    vec3 center = 0.5 * (low + high), extent = 0.5 * (high - low) + 1e-5;
    vec3 offset = color - center;
    vec3 units = abs(offset / extent);
    float scale = max(units.x, max(units.y, units.z));
    return scale > 1.0 ? center + offset / scale : color;
}
void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uTaaColor, 0);
    // The current frame at the pixel's centre: its 3×3 samples (each off its texel centre by the
    // jitter) weighted by a Blackman-Harris-like kernel (Karis 2014), so the jitter does not shimmer.
    vec3 center = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), low = vec3(1e9), high = vec3(-1e9);
    float total = 0.0;
    float nearest = 2.0;
    ivec2 front = pixel;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        ivec2 tap = clamp(pixel + ivec2(x, y), ivec2(0), size - 1);
        vec3 c = gfTaaYCoCg(gfTaaWeigh(max(texelFetch(uTaaColor, tap, 0).rgb, vec3(0.0))));
        vec2 offset = vec2(x, y) - uTaaJitter;
        float w = exp(-3.0 * dot(offset, offset));
        center += c * w; total += w;
        m1 += c; m2 += c * c;
        low = min(low, c); high = max(high, c);
        float d = texelFetch(uTaaDepth, tap, 0).r;
        if (d < nearest) { nearest = d; front = tap; }
    }
    center /= total;
    float depth = gfTaaViewDepth(texelFetch(uTaaDepth, pixel, 0).r, uTaaDepthParams);
    vec4 velocity = texelFetch(uTaaVelocity, front, 0);
    vec2 uv = (vec2(pixel) + 0.5) / vec2(size);
    vec2 previousUv = uv - velocity.xy;
    bool outside = any(lessThan(previousUv, vec2(0.0))) || any(greaterThan(previousUv, vec2(1.0)));
    if (uTaaBlend.z > 0.5 || outside) {
        outColor = vec4(gfTaaUnweigh(gfTaaRgb(center)), depth);
        return;
    }
    // Disocclusion: the surface was hidden in the previous frame when every one of the history's 4
    // texels around it was nearer than the surface was then (a history that is farther is a thin
    // surface between texel centres, not an occluder).
    vec2 historySize = vec2(textureSize(uTaaHistory, 0));
    ivec2 base = ivec2(floor(previousUv * historySize - 0.5));
    float farthest = 0.0;
    for (int k = 0; k < 4; k++) {
        ivec2 tap = clamp(base + ivec2(k & 1, k >> 1), ivec2(0), ivec2(historySize) - 1);
        farthest = max(farthest, texelFetch(uTaaHistory, tap, 0).a);
    }
    float disoccluded = smoothstep(0.03, 0.08, (velocity.z - farthest) / max(velocity.z, 1e-4));
    // Variance clip (Salvi 2016) inside the neighbourhood's min / max box.
    vec3 mean = m1 / 9.0, sigma = sqrt(max(m2 / 9.0 - mean * mean, 0.0));
    // The clip tightens with the motion (the history is resampled, parallax brings in other surfaces).
    float motion = length(velocity.xy * vec2(size));
    float gamma = mix(1.25, 0.75, clamp(motion * 0.5, 0.0, 1.0));
    vec3 history = gfTaaYCoCg(gfTaaWeigh(gfTaaHistory(previousUv)));
    history = gfTaaClip(max(low, mean - gamma * sigma), min(high, mean + gamma * sigma), history);
    float weight = mix(uTaaBlend.x, uTaaBlend.y, clamp(motion * 0.25, 0.0, 1.0));
    weight = max(weight, disoccluded);
    outColor = vec4(gfTaaUnweigh(gfTaaRgb(mix(history, center, weight))), depth);
}`;

/**
 * The output: the resolved history back into the scene target, with a contrast-adaptive sharpen
 * (AMD CAS's 5-tap form, in the 1 / (1 + max) tone-mapped space so it works on HDR values),
 * clamped to the 5 taps' range (no halo).
 */
export const TAA_OUTPUT_FRAGMENT = `${HEADER}uniform sampler2D uTaaResolved;
uniform float uTaaSharpness;     // 0: a copy
out vec4 outColor;
vec3 gfTaaFetch(ivec2 tap, ivec2 size) {
    vec3 c = texelFetch(uTaaResolved, clamp(tap, ivec2(0), size - 1), 0).rgb;
    return c / (1.0 + max(c.r, max(c.g, c.b)));
}
void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    vec3 resolved = texelFetch(uTaaResolved, pixel, 0).rgb;
    if (uTaaSharpness <= 0.0) { outColor = vec4(resolved, 1.0); return; }
    ivec2 size = textureSize(uTaaResolved, 0);
    vec3 c = gfTaaFetch(pixel, size);
    vec3 n = gfTaaFetch(pixel + ivec2(0, 1), size), s = gfTaaFetch(pixel - ivec2(0, 1), size);
    vec3 e = gfTaaFetch(pixel + ivec2(1, 0), size), w = gfTaaFetch(pixel - ivec2(1, 0), size);
    vec3 low = min(c, min(min(n, s), min(e, w))), high = max(c, max(max(n, s), max(e, w)));
    vec3 amplitude = sqrt(clamp(min(low, 1.0 - high) / max(high, 1e-5), 0.0, 1.0));
    vec3 lobe = amplitude * (-1.0 / mix(8.0, 5.0, uTaaSharpness));
    // Kept inside the 5 taps' range: no ring brighter or darker than the neighbourhood.
    vec3 t = clamp((c + (n + s + e + w) * lobe) / (1.0 + 4.0 * lobe), low, min(high, vec3(0.999)));
    outColor = vec4(t / (1.0 - max(t.r, max(t.g, t.b))), 1.0);
}`;

/** The per-frame noise rotations of `TaaNoiseFragment`, by effect: the line after which it applies. */
const NOISE_EDITS = Object.freeze({
    ssr: Object.freeze({ find: "    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));", add: "    jitter = fract(jitter + uTaaNoise);" }),
    volumetric: Object.freeze({ find: "    float jitter = fract(52.9829189 * fract(dot(vec2(texel), vec2(0.06711056, 0.00583715))));", add: "    jitter = fract(jitter + uTaaNoise);" }),
    gtao: Object.freeze({ find: "    float stepNoise = gfNoise(texel.yx + ivec2(1, 2));", add: "    sliceNoise = fract(sliceNoise + uTaaNoise);\n    stepNoise = fract(stepNoise + fract(uTaaNoise * 1.3247180));" }),
    contact: Object.freeze({ find: "    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));", add: "    jitter = fract(jitter + uTaaNoise);" }),
});

/**
 * An effect's fragment (G14 `"ssr"` trace, G15 `"volumetric"` march, G7 `"gtao"`, AAA-09 `"contact"` shadows) with its fixed
 * per-pixel noise rotated by `uTaaNoise` (a Cranley-Patterson rotation by the frame's golden-ratio
 * step, see `TaaNoise`), for TAA to average. Null when the line is not found.
 * @param {string} fragment
 * @param {"ssr"|"volumetric"|"gtao"|"contact"} effect
 * @returns {string|null}
 */
export function TaaNoiseFragment(fragment, effect) {
    const edit = NOISE_EDITS[effect];
    const text = String(fragment ?? "");
    const at = edit ? text.indexOf(edit.find) : -1;
    const main = text.indexOf("\nvoid main() {");
    if (at < 0 || main < 0 || text.indexOf(edit.find, at + 1) >= 0) return null;
    const end = at + edit.find.length;
    const edited = text.slice(0, end) + "\n" + edit.add + text.slice(end);
    return edited.slice(0, main) + "\nuniform float uTaaNoise;   // AAA-07: this frame's noise rotation" + edited.slice(main);
}

/**
 * The noise rotation of TAA frame `frame` (the golden-ratio sequence: any run of frames covers
 * [0, 1) evenly).
 * @param {number} frame
 * @returns {number}
 */
export function TaaNoise(frame) {
    const value = (Math.max(0, Math.floor(frame)) % 1024) * 0.6180339887498949;
    return value - Math.floor(value);
}

/**
 * @typedef {Object} TaaSettings
 * @property {number} blend - Weight of the new frame where the image is still (0.02..1).
 * @property {number} motionBlend - Weight of the new frame where it moves ≥ 4 px a frame (0.02..1).
 * @property {number} sharpness - Contrast-adaptive sharpening of the resolved frame (0..1).
 * @property {number} samples - Length of the Halton(2, 3) jitter sequence (2..32).
 * @property {boolean} effects - GTAO, SSR and volumetric fog rotate their noise every frame.
 */
