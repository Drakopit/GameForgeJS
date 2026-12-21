// @ts-check
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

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
export const SSR_DEFAULTS = Object.freeze({
    enabled: true, intensity: 1, maxRoughness: 0.6, fadeStart: 0.35, maxDistance: 40, thickness: 0.4, steps: 32, refine: 5, edgeFade: 0.08, waterSteps: 16,
});
/** Bounds of `steps` and `refine`. */
export const SSR_MIN_STEPS = 8;
export const SSR_MAX_STEPS = 128;
export const SSR_MAX_REFINE = 8;
/** Bound of `waterSteps` (0: water keeps its planar / sky reflection) and the bisections water rays take at most. */
export const SSR_MAX_WATER_STEPS = 64;
export const SSR_MAX_WATER_REFINE = 4;

/**
 * The SSR settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.ssr` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ ssr })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const SSR_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Draw the screen-space reflections (false keeps the values for later)." },
    { key: "intensity", type: "number", min: 0, max: 1, step: 0.05, default: 1, description: "Share of the reflection SSR may take from the probe / environment where a ray hits (1: all of it)." },
    { key: "maxRoughness", type: "number", min: 0.01, max: 1, step: 0.05, default: 0.6, description: "Surfaces rougher than this get no rays (the probe / environment only)." },
    { key: "fadeStart", type: "number", min: 0, max: 1, step: 0.05, default: 0.35, description: "Roughness from which SSR fades out towards maxRoughness." },
    { key: "maxDistance", type: "number", min: 0.1, step: 1, default: 40, unit: "m", description: "Longest ray (view units)." },
    { key: "thickness", type: "number", min: 0.001, step: 0.05, default: 0.4, unit: "m", description: "How far behind the depth buffer a ray still counts as a hit (thicker: fewer gaps, more false hits)." },
    { key: "steps", type: "number", min: SSR_MIN_STEPS, max: SSR_MAX_STEPS, step: 1, default: 32, description: "Linear march steps per ray (half resolution)." },
    { key: "refine", type: "number", min: 0, max: SSR_MAX_REFINE, step: 1, default: 5, description: "Binary-search steps after the first hit." },
    { key: "edgeFade", type: "number", min: 0, max: 0.5, step: 0.01, default: 0.08, description: "Share of the screen at its edges over which reflections fade out." },
    { key: "waterSteps", type: "number", min: 0, max: SSR_MAX_WATER_STEPS, step: 1, default: 16, description: "March steps of the rays water surfaces trace themselves (WaterMaterial ssr: full resolution, per water pixel, plus up to 4 refine steps). 0: water keeps its planar / sky reflection." },
].map(field => Object.freeze(field)));

const KEYS = SSR_FIELDS.map(field => field.key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);

/**
 * Checks an SSR value: `undefined`, `null`, `false`, `true` or an object of SSR_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.ssr`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateSsr(value, path) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || typeof value === "boolean") return { errors, warnings };
    if (!isObject(value)) {
        errors.push({ path, message: "expected true, false or { maxRoughness, maxDistance, thickness, steps, … }" });
        return { errors, warnings };
    }
    const v = /** @type {Record<string, unknown>} */ (value);
    const fail = (key, message) => errors.push({ path: `${path}.${key}`, message });
    for (const key of Object.keys(v)) if (!KEYS.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    if ("enabled" in v && typeof v.enabled !== "boolean") fail("enabled", "expected true or false");
    for (const key of ["intensity", "fadeStart"])
        if (key in v && !(finite(v[key]) && /** @type {number} */ (v[key]) >= 0 && /** @type {number} */ (v[key]) <= 1)) fail(key, "expected a number from 0 to 1");
    if ("maxRoughness" in v && !(finite(v.maxRoughness) && /** @type {number} */ (v.maxRoughness) > 0 && /** @type {number} */ (v.maxRoughness) <= 1)) fail("maxRoughness", "expected a number in (0, 1]");
    for (const key of ["maxDistance", "thickness"])
        if (key in v && !(finite(v[key]) && /** @type {number} */ (v[key]) > 0)) fail(key, "expected a finite number > 0");
    if ("edgeFade" in v && !(finite(v.edgeFade) && /** @type {number} */ (v.edgeFade) >= 0 && /** @type {number} */ (v.edgeFade) <= 0.5)) fail("edgeFade", "expected a number from 0 to 0.5");
    if ("steps" in v && !(Number.isInteger(v.steps) && /** @type {number} */ (v.steps) >= SSR_MIN_STEPS && /** @type {number} */ (v.steps) <= SSR_MAX_STEPS))
        fail("steps", `expected an integer from ${SSR_MIN_STEPS} to ${SSR_MAX_STEPS}`);
    if ("refine" in v && !(Number.isInteger(v.refine) && /** @type {number} */ (v.refine) >= 0 && /** @type {number} */ (v.refine) <= SSR_MAX_REFINE))
        fail("refine", `expected an integer from 0 to ${SSR_MAX_REFINE}`);
    if ("waterSteps" in v && !(Number.isInteger(v.waterSteps) && /** @type {number} */ (v.waterSteps) >= 0 && /** @type {number} */ (v.waterSteps) <= SSR_MAX_WATER_STEPS))
        fail("waterSteps", `expected an integer from 0 to ${SSR_MAX_WATER_STEPS}`);
    return { errors, warnings };
}

/**
 * An SSR value as the renderer keeps it: null for `undefined` / `null` / `false`, the defaults for
 * `true`, the defaults overlaid with an object's keys otherwise (a fresh object).
 * @param {unknown} value
 * @returns {SsrSettings|null}
 * @throws {TypeError} When the value is invalid (see ValidateSsr).
 */
export function ResolveSsr(value) {
    if (value === undefined || value === null || value === false) return null;
    const { errors } = ValidateSsr(value, "ssr");
    if (errors.length) throw new TypeError(`Invalid ssr: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
    const settings = /** @type {SsrSettings} */ ({ ...SSR_DEFAULTS });
    if (value !== true) for (const key of KEYS) if (key in /** @type {object} */ (value)) settings[key] = value[key];
    return settings;
}

/**
 * The half-resolution size of the SSR targets for a frame (rounded up).
 * @param {number} width
 * @param {number} height
 * @returns {[number, number]}
 */
export function SsrSize(width, height) {
    return [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))];
}

/**
 * The roughness fade of a ray (CPU twin of the trace's): 1 up to `fadeStart`, 0 from `maxRoughness`.
 * @param {number} roughness
 * @param {{fadeStart: number, maxRoughness: number}} settings
 * @returns {number}
 */
export function SsrRoughnessFade(roughness, { fadeStart, maxRoughness }) {
    if (roughness >= maxRoughness) return 0;
    const edge0 = Math.min(fadeStart, maxRoughness - 1e-6);
    const t = Math.min(Math.max((roughness - edge0) / (maxRoughness - edge0), 0), 1);
    return 1 - t * t * (3 - 2 * t);
}

/**
 * Octahedral encoding of a unit vector to [-1, 1]² (CPU twin of gfSsrEncodeNormal).
 * @param {ArrayLike<number>} n
 * @returns {[number, number]}
 */
export function SsrEncodeNormal(n) {
    const l = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) || 1;
    const x = n[0] / l, y = n[1] / l, z = n[2] / l;
    if (z >= 0) return [x, y];
    return [(1 - Math.abs(y)) * (x >= 0 ? 1 : -1), (1 - Math.abs(x)) * (y >= 0 ? 1 : -1)];
}

/**
 * Octahedral decoding (CPU twin of gfSsrDecodeNormal).
 * @param {ArrayLike<number>} e
 * @returns {[number, number, number]}
 */
export function SsrDecodeNormal(e) {
    let x = e[0], y = e[1];
    const z = 1 - Math.abs(x) - Math.abs(y);
    const t = Math.max(-z, 0);
    x += x >= 0 ? -t : t; y += y >= 0 ? -t : t;
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
}

/** GLSL of the octahedral normal encoding shared by the pre-pass and the trace. */
export const SSR_NORMAL_GLSL = `
vec2 gfSsrEncodeNormal(vec3 n) {
    n /= abs(n.x) + abs(n.y) + abs(n.z);
    return n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
}
vec3 gfSsrDecodeNormal(vec2 e) {
    vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
    float t = max(-n.z, 0.0);
    n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t);
    return normalize(n);
}
`;

/**
 * The pre-pass fragment of meshes whose programs have no GF_SSR_GBUFFER form (unlit,
 * ShaderMaterials; paired with the standard vertex stage): the geometric world normal and
 * roughness 1 (occluders that do not reflect), with the alpha test of GF_ALPHA_TEST materials.
 */
export const SSR_OPAQUE_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUv;
in vec4 vInstanceColor;
#ifdef GF_ALPHA_TEST
uniform sampler2D uAlbedoMap;
uniform bool uHasAlbedoMap;
uniform vec4 uAlbedoColor;
uniform vec2 uUvScale;
uniform float uAlphaTest;
#endif
out vec4 outColor;
${SSR_NORMAL_GLSL}
void main() {
#ifdef GF_ALPHA_TEST
    float alpha = uAlbedoColor.a * vInstanceColor.a * (uHasAlbedoMap ? texture(uAlbedoMap, vUv * uUvScale).a : 1.0);
    if (alpha < uAlphaTest) discard;
#endif
    vec3 normal = normalize(vNormal);
    if (!gl_FrontFacing) normal = -normal;
    outColor = vec4(gfSsrEncodeNormal(normal), 1.0, 1.0);
}`;

/**
 * The resolve (POST_VERTEX, half resolution): a 3×3 tent over the trace's premultiplied result,
 * each tap weighted by its view-depth closeness to the centre's (no bleeding across silhouettes).
 * Softens the per-pixel hit / miss of the jittered march and the half-resolution stair-steps.
 */
export const SSR_RESOLVE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSsrTrace;
uniform sampler2D uSsrDepth;
uniform vec4 uSsrDepthParams;    // inverse projection's z and w rows (window depth -> view depth)
uniform vec2 uSsrSize;
float gfSsrLinear(vec2 uv) {
    float z = textureLod(uSsrDepth, uv, 0.0).r * 2.0 - 1.0;
    return (uSsrDepthParams.x * z + uSsrDepthParams.y) / (uSsrDepthParams.z * z + uSsrDepthParams.w);
}
void main() {
    float centre = gfSsrLinear(vUv);
    vec4 sum = vec4(0.0);
    float weights = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 uv = vUv + vec2(float(x), float(y)) / uSsrSize;
        float w = (2.0 - abs(float(x))) * (2.0 - abs(float(y)));
        w *= exp(-abs(gfSsrLinear(uv) - centre) / (0.01 * abs(centre) + 0.01));
        sum += textureLod(uSsrTrace, uv, 0.0) * w;
        weights += w;
    }
    outColor = sum / max(weights, 1e-5);
}`;

/**
 * The trace fragment (POST_VERTEX, half resolution) for a number of march and refinement steps.
 * @param {number} [steps=32]
 * @param {number} [refine=5]
 * @returns {string}
 */
export function SsrTraceFragment(steps = SSR_DEFAULTS.steps, refine = SSR_DEFAULTS.refine) {
    return `#version 300 es
precision highp float;
#define GF_SSR_STEPS ${Math.max(1, Math.round(steps))}
#define GF_SSR_REFINE ${Math.max(0, Math.round(refine))}
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSsrDepth;     // pre-pass window depth (half resolution)
uniform sampler2D uSsrGbuffer;   // rg: octahedral world normal, b: roughness, a: 1 where an opaque mesh was drawn
uniform sampler2D uSsrHistory;   // the previous frame's colour (half resolution, mip chain)
uniform mat4 uSsrProjection;
uniform mat4 uSsrInverseProjection;
uniform mat4 uSsrView;           // world -> view (normals)
uniform mat4 uSsrReproject;      // view of this frame -> clip of the previous one
uniform vec4 uSsrRay;            // x: max distance, y: thickness, z: near plane distance, w: last history mip
uniform vec4 uSsrFade;           // x: fade-start roughness, y: max roughness, z: edge fade, w: intensity
uniform vec2 uSsrSize;           // trace target size (pixels)
${SSR_NORMAL_GLSL}
vec3 gfSsrViewPosition(vec2 uv, float depth) {
    vec4 p = uSsrInverseProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
}
float gfSsrViewDepth(vec2 uv) {
    float depth = textureLod(uSsrDepth, uv, 0.0).r;
    vec4 p = uSsrInverseProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    return p.z / p.w;
}
float gfSsrEdge(vec2 uv) {
    vec2 m = min(uv, 1.0 - uv);
    return uSsrFade.z > 0.0 ? smoothstep(0.0, uSsrFade.z, min(m.x, m.y)) : step(0.0, min(m.x, m.y));
}
void main() {
    outColor = vec4(0.0);
    vec4 surface = textureLod(uSsrGbuffer, vUv, 0.0);
    float roughness = surface.b;
    if (surface.a < 0.5 || roughness >= uSsrFade.y) return;
    float depth = textureLod(uSsrDepth, vUv, 0.0).r;
    if (depth >= 1.0) return;
    vec3 P = gfSsrViewPosition(vUv, depth);
    vec3 N = normalize(mat3(uSsrView) * gfSsrDecodeNormal(surface.rg));
    vec3 R = reflect(normalize(P), N);
    // Start a little off the surface (no self-hit), stop at the near plane.
    vec3 origin = P + N * (0.002 * -P.z);
    float rayLength = uSsrRay.x;
    if (R.z > 1e-4) rayLength = min(rayLength, (-uSsrRay.z - origin.z) / R.z * 0.999);
    if (rayLength <= 0.0) return;
    vec3 end = origin + R * rayLength;
    vec4 h0 = uSsrProjection * vec4(origin, 1.0), h1 = uSsrProjection * vec4(end, 1.0);
    float k0 = 1.0 / h0.w, k1 = 1.0 / h1.w;
    vec2 s0 = h0.xy * k0 * 0.5 + 0.5, s1 = h1.xy * k1 * 0.5 + 0.5;
    float z0 = origin.z * k0, z1 = end.z * k1;
    // The part of the segment on the screen.
    vec2 d = s1 - s0;
    float tEnd = 1.0;
    if (d.x > 0.0) tEnd = min(tEnd, (1.0 - s0.x) / d.x); else if (d.x < 0.0) tEnd = min(tEnd, -s0.x / d.x);
    if (d.y > 0.0) tEnd = min(tEnd, (1.0 - s0.y) / d.y); else if (d.y < 0.0) tEnd = min(tEnd, -s0.y / d.y);
    if (length(d * tEnd * uSsrSize) < 1.0) return;
    // Interleaved gradient noise, fixed per pixel.
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float stepT = tEnd / float(GF_SSR_STEPS);
    float previousT = 0.0, previousZ = origin.z, hitT = -1.0;
    for (int i = 0; i < GF_SSR_STEPS; i++) {
        float t = stepT * (float(i) + 0.25 + 0.75 * jitter);
        vec2 uv = s0 + d * t;
        float rayZ = mix(z0, z1, t) / mix(k0, k1, t);
        float gap = gfSsrViewDepth(uv) - rayZ;
        if (gap > 0.0 && gap < max(uSsrRay.y, abs(rayZ - previousZ))) { hitT = t; break; }
        previousT = t; previousZ = rayZ;
    }
    if (hitT < 0.0) return;
    float lo = previousT, hi = hitT;
    for (int i = 0; i < GF_SSR_REFINE; i++) {
        float mid = 0.5 * (lo + hi);
        float rayZ = mix(z0, z1, mid) / mix(k0, k1, mid);
        if (gfSsrViewDepth(s0 + d * mid) - rayZ > 0.0) hi = mid; else lo = mid;
    }
    vec2 hitUv = s0 + d * hi;
    float hitDepth = textureLod(uSsrDepth, hitUv, 0.0).r;
    if (hitDepth >= 1.0) return;
    vec3 hit = gfSsrViewPosition(hitUv, hitDepth);
    vec4 hitSurface = textureLod(uSsrGbuffer, hitUv, 0.0);
    // A back face (or nothing drawn there), or the ray's own plane (a grazing ray marching along
    // its surface, which the depth buffer's steps put "behind" it): no reflection of it.
    vec3 hitNormal = normalize(mat3(uSsrView) * gfSsrDecodeNormal(hitSurface.rg));
    if (hitSurface.a < 0.5 || dot(hitNormal, R) > 0.0) return;
    if (dot(hitNormal, N) > 0.97 && abs(dot(hit - P, N)) < 0.03 + 0.004 * -P.z) return;
    float rayZ = mix(z0, z1, hi) / mix(k0, k1, hi);
    float thickness = 1.0 - smoothstep(0.5, 1.0, abs(hit.z - rayZ) / max(uSsrRay.y, 1e-4));
    float travelled = distance(hit, origin);
    float fade = gfSsrEdge(hitUv)
        * (1.0 - smoothstep(uSsrFade.x, uSsrFade.y, roughness))
        * (1.0 - smoothstep(0.75, 1.0, travelled / uSsrRay.x))
        * (1.0 - smoothstep(0.5, 0.95, R.z))
        * thickness;
    // The hit in the previous frame.
    vec4 clip = uSsrReproject * vec4(hit, 1.0);
    if (clip.w <= 1e-6) return;
    vec2 previousUv = clip.xy / clip.w * 0.5 + 0.5;
    float alpha = clamp(fade * gfSsrEdge(previousUv) * uSsrFade.w, 0.0, 1.0);
    if (alpha <= 0.0) return;
    // Cone footprint: GGX alpha x hit distance, in pixels at the hit's depth.
    float radius = roughness * roughness * travelled / max(-hit.z, 1e-3) * uSsrProjection[1][1] * 0.5 * uSsrSize.y;
    float lod = clamp(log2(max(radius, 1.0)), 0.0, uSsrRay.w);
    outColor = vec4(textureLod(uSsrHistory, previousUv, lod).rgb * alpha, alpha);
}`;
}

/**
 * @typedef {Object} SsrSettings
 * @property {boolean} enabled
 * @property {number} intensity - 0..1: share of the reflection SSR may take where a ray hits.
 * @property {number} maxRoughness - No rays above it.
 * @property {number} fadeStart - Roughness from which SSR fades out towards maxRoughness.
 * @property {number} maxDistance - Longest ray (view units).
 * @property {number} thickness - Hit tolerance behind the depth buffer (view units).
 * @property {number} steps - Linear march steps (8..128).
 * @property {number} refine - Bisection steps (0..8).
 * @property {number} edgeFade - Screen-edge fade (share of the screen).
 * @property {number} waterSteps - March steps of the water surfaces' own rays (0..64; 0: off).
 */
