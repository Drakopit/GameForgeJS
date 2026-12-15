// @ts-check
import { CLUSTERED_LIGHTING_CHUNK } from "../Light/ClusteredLights.js";
import { VOLUMETRIC_LOCAL_SHADOW_CHUNK } from "../Light/LocalShadows.js";
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

/**
 * G15 volumetric fog (opt-in, AAA-03): a raymarched participating medium at half resolution,
 * lit by the directional light through its shadow map (light shafts, "god rays"), by an ambient
 * in-scattered colour and optionally by the frame's point and spot lights; composited over the
 * opaque pass, before the transparent meshes, the bloom and the output transform.
 *
 * - **Medium.** Extinction `σ(p) = density + heightDensity · exp(−heightFalloff · (y − height))`,
 *   the same model as the analytic fog of gf_fog (`exp` mode with its height fog): each march
 *   segment's optical depth is integrated exactly (constant part × length, height part in closed
 *   form), so a homogeneous or height-only medium needs no steps to be right and does not change
 *   with `steps`. `noise` > 0 multiplies each segment by `1 + noise · (2·fbm − 1)` (two octaves of
 *   3D value noise at `noiseScale` per unit), scrolled by the scene's wind × `noiseSpeed`.
 * - **In-scattering.** Per segment `L = color + sun · lightScattering · 4π·HG(g, cosθ) · V(p)`
 *   (+ local lights): `color` is the ambient in-scattered radiance (left out: the scene fog's
 *   colour, so with no light the result *is* the analytic `exp` fog); `HG` is the
 *   Henyey-Greenstein phase with anisotropy `g` (`4π·HG` is 1 for g = 0); `V` the shadow map's
 *   visibility (1 sample per segment: the single fitted map, or with cascades the cascade the
 *   point's view depth falls in; outside the maps: lit). Energy-conserving segment integration
 *   (Hillaire 2015): `scatter += T · L · (1 − e^(−τ))`, `T ·= e^(−τ)`.
 * - **March.** `steps` segments from the camera to the opaque depth or `maxDistance`, spaced
 *   quadratically (finer near the camera); the light is sampled at a jittered point of each
 *   segment (interleaved gradient noise per pixel, fixed: a static camera sees a static image).
 *   Past `maxDistance` the rest of the ray to an opaque surface is integrated analytically, lit
 *   and unshadowed (no shafts there, the same fog as before it); the sky is marched to
 *   `maxDistance` only.
 * - **Blur and upsample.** Two separable 7-tap bilateral passes at half resolution (Gaussian ×
 *   view-depth weight), then a full-resolution composite whose four half-resolution taps are
 *   weighted by their depth difference to the pixel's own (joint bilateral upsample, as G7), drawn
 *   with `ONE, SRC_ALPHA` blending: `colour · T + scatter`. Scene-linear (RGBA16F half-resolution
 *   targets) in HDR; in LDR the display-referred frame is fogged the way gf_fog fogs it.
 *
 * The opaque depth is the main pass's own (one depth blit into the G16 scene-copy target, so a
 * frame that would be drawn on the canvas is drawn offscreen and shown at the end, as G16 does).
 * Transparent meshes, drawn after, keep their analytic fog only. The volumetric fog is a medium
 * of its own, *added to* the scene's analytic fog: with both on, a surface is fogged by both.
 *
 * Without `volumetric` (and no scene / profile value), nothing here runs and the frame is the
 * one drawn before G15. WebGL only (froxels on WebGPU are G21).
 */

/**
 * Defaults of `volumetric: true` (and of the keys an object leaves out).
 * @type {Readonly<VolumetricSettings>}
 */
export const VOLUMETRIC_DEFAULTS = Object.freeze({
    enabled: true, density: 0.02, heightDensity: 0, height: 0, heightFalloff: 0.5, anisotropy: 0.6, lightScattering: 1,
    color: null, noise: 0, noiseScale: 0.1, noiseSpeed: 1, steps: 24, maxDistance: 64, localLights: false,
});
/** Smallest and largest `steps`. */
export const VOLUMETRIC_MIN_STEPS = 4;
export const VOLUMETRIC_MAX_STEPS = 128;
/** Point and spot lights the medium is lit by at most (`localLights`): the most relevant at the camera. */
export const VOLUMETRIC_MAX_POINTS = 4;
export const VOLUMETRIC_MAX_SPOTS = 2;

/**
 * The volumetric settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.volumetric` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ volumetric })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const VOLUMETRIC_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Draw the volumetric fog (false keeps the values for later)." },
    { key: "density", type: "number", min: 0, step: 0.005, default: 0.02, description: "Constant extinction per scene unit (as an exp fog's density)." },
    { key: "heightDensity", type: "number", min: 0, step: 0.01, default: 0, description: "Extra extinction at `height`, falling off above it (as a height fog's density)." },
    { key: "height", type: "number", step: 0.5, default: 0, description: "World height where heightDensity applies in full." },
    { key: "heightFalloff", type: "number", min: 0.0001, step: 0.05, default: 0.5, description: "How fast the height part thins out per unit above `height`." },
    { key: "anisotropy", type: "range", min: -0.95, max: 0.95, step: 0.05, default: 0.6, description: "Henyey-Greenstein g: > 0 scatters forward (bright shafts towards the sun), 0 evenly." },
    { key: "lightScattering", type: "number", min: 0, step: 0.05, default: 1, description: "Multiplier of the light scattered from the directional (and local) lights." },
    { key: "color", type: "color", alpha: false, default: null, optional: true, description: "Ambient in-scattered colour (linear RGB). Left out: the scene fog's colour." },
    { key: "noise", type: "range", min: 0, max: 1, step: 0.05, default: 0, description: "Patchiness: how much 3D noise varies the density (0: uniform)." },
    { key: "noiseScale", type: "number", min: 0.0001, step: 0.01, default: 0.1, description: "Noise frequency per scene unit (0.1: patches about 10 units wide)." },
    { key: "noiseSpeed", type: "number", min: 0, step: 0.1, default: 1, description: "Multiplier of the scene wind that scrolls the noise." },
    { key: "steps", type: "number", min: VOLUMETRIC_MIN_STEPS, max: VOLUMETRIC_MAX_STEPS, step: 1, default: 24, description: "March segments per half-resolution pixel (shaft detail; cost)." },
    { key: "maxDistance", type: "number", min: 0.01, step: 1, default: 64, description: "Marched distance (shadowed shafts end there; the rest of the ray is fogged analytically)." },
    { key: "localLights", type: "boolean", default: false, description: "Point and spot lights scatter in the fog too (the 4 + 2 most relevant at the camera; shadowed by their shadow maps when they cast one)." },
].map(field => Object.freeze(field)));

const KEYS = VOLUMETRIC_FIELDS.map(field => field.key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);

/**
 * Checks a volumetric value: `undefined`, `null`, `false`, `true` or an object of VOLUMETRIC_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.volumetric`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateVolumetric(value, path) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || typeof value === "boolean") return { errors, warnings };
    if (!isObject(value)) {
        errors.push({ path, message: "expected true, false or { density, heightDensity, anisotropy, steps, … }" });
        return { errors, warnings };
    }
    const v = /** @type {Record<string, unknown>} */ (value);
    const fail = (key, message) => errors.push({ path: `${path}.${key}`, message });
    for (const key of Object.keys(v)) if (!KEYS.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    for (const key of ["enabled", "localLights"]) if (key in v && typeof v[key] !== "boolean") fail(key, "expected true or false");
    for (const key of ["density", "heightDensity", "lightScattering", "noiseSpeed"])
        if (key in v && !(finite(v[key]) && /** @type {number} */ (v[key]) >= 0)) fail(key, "expected a finite number ≥ 0");
    for (const key of ["heightFalloff", "noiseScale", "maxDistance"])
        if (key in v && !(finite(v[key]) && /** @type {number} */ (v[key]) > 0)) fail(key, "expected a finite number > 0");
    if ("height" in v && !finite(v.height)) fail("height", "expected a finite number");
    if ("anisotropy" in v && !(finite(v.anisotropy) && Math.abs(/** @type {number} */ (v.anisotropy)) <= 0.95)) fail("anisotropy", "expected a number from -0.95 to 0.95");
    if ("noise" in v && !(finite(v.noise) && /** @type {number} */ (v.noise) >= 0 && /** @type {number} */ (v.noise) <= 1)) fail("noise", "expected a number from 0 to 1");
    if ("steps" in v && !(Number.isInteger(v.steps) && /** @type {number} */ (v.steps) >= VOLUMETRIC_MIN_STEPS && /** @type {number} */ (v.steps) <= VOLUMETRIC_MAX_STEPS))
        fail("steps", `expected an integer from ${VOLUMETRIC_MIN_STEPS} to ${VOLUMETRIC_MAX_STEPS}`);
    if ("color" in v && v.color !== null && !(Array.isArray(v.color) && v.color.length >= 3 && v.color.slice(0, 3).every(c => finite(c) && c >= 0)))
        fail("color", "expected null or [r, g, b] (linear, ≥ 0)");
    return { errors, warnings };
}

/**
 * A volumetric value as the renderer keeps it: null for `undefined` / `null` / `false`, the
 * defaults for `true`, the defaults overlaid with an object's keys otherwise (a fresh object;
 * `color` copied as `[r, g, b]`).
 * @param {unknown} value
 * @returns {VolumetricSettings|null}
 * @throws {TypeError} When the value is invalid (see ValidateVolumetric).
 */
export function ResolveVolumetric(value) {
    if (value === undefined || value === null || value === false) return null;
    const { errors } = ValidateVolumetric(value, "volumetric");
    if (errors.length) throw new TypeError(`Invalid volumetric: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
    const settings = /** @type {VolumetricSettings} */ ({ ...VOLUMETRIC_DEFAULTS });
    if (value !== true) for (const key of KEYS) if (key in /** @type {object} */ (value)) settings[key] = value[key];
    if (settings.color) settings.color = [settings.color[0], settings.color[1], settings.color[2]];
    return settings;
}

/**
 * The half-resolution size of the volumetric targets for a frame (rounded up).
 * @param {number} width
 * @param {number} height
 * @returns {[number, number]}
 */
export function VolumetricSize(width, height) {
    return [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))];
}

/**
 * Henyey-Greenstein phase × 4π (1 everywhere for g = 0), the CPU twin of the shader's.
 * @param {number} g - Anisotropy (-1, 1).
 * @param {number} cosTheta - Cosine of the scattering angle (1: straight on, the light behind the medium).
 * @returns {number}
 */
export function HenyeyGreenstein4Pi(g, cosTheta) {
    return (1 - g * g) / Math.pow(Math.max(1 + g * g - 2 * g * cosTheta, 1e-6), 1.5);
}

/**
 * Transmittance and in-scattered radiance of a ray through the medium without shadows or noise,
 * lit by a constant radiance `L` (the reference the shader integrates exactly): the analytic `exp`
 * fog with height fog of gf_fog for the same density, height density, base and falloff.
 * @param {{density: number, heightDensity: number, height: number, heightFalloff: number}} medium
 * @param {number[]} origin - Ray origin (world).
 * @param {number[]} direction - Unit ray direction.
 * @param {number} distance - Ray length.
 * @returns {{transmittance: number, opticalDepth: number}} `scatter = L · (1 − transmittance)`.
 */
export function VolumetricTransmittance(medium, origin, direction, distance) {
    let tau = medium.density * distance;
    if (medium.heightDensity > 0) {
        const f = medium.heightFalloff, k = f * direction[1] * distance;
        const start = medium.heightDensity * Math.exp(-f * (origin[1] - medium.height));
        tau += start * distance * (Math.abs(k) > 1e-4 ? (1 - Math.exp(-k)) / k : 1);
    }
    return { transmittance: Math.exp(-tau), opticalDepth: tau };
}

/** Shared by the three passes: the full-resolution depth and its view distance. */
const HEADER = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform highp sampler2D uDepth;     // full-resolution window depth of the opaque pass
uniform vec4 uLinear;               // window depth -> view z: (x·zn + y) / (z·zn + w), zn the NDC depth
out vec4 outColor;

float gfVolViewZ(float depth) {
    float zn = depth * 2.0 - 1.0;
    return abs((uLinear.x * zn + uLinear.y) / (uLinear.z * zn + uLinear.w));
}
// The full-resolution texel a half-resolution texel stands for (its depth and its march).
ivec2 gfVolFull(ivec2 texel) {
    return min(texel * 2, textureSize(uDepth, 0) - 1);
}
`;

/**
 * The raymarch fragment (half resolution, RGBA: in-scattered radiance, transmittance).
 * AAA-09: with `localShadows` (and `lights`), the point and spot lights' shafts are shadowed by
 * their local shadow maps (one depth test per march point: GF_VOL_LOCAL_SHADOWS).
 * #181: with `clustered` (and `lights`), every point and spot light of each march point's cluster
 * scatters (GF_VOL_CLUSTERED: the lit programs' cluster data, `uVolLightScattering` scales them).
 * @param {{steps: number, csm?: boolean, noise?: boolean, lights?: boolean, localShadows?: boolean, clustered?: boolean}} options
 * @returns {string}
 */
export function VolumetricMarchFragment({ steps, csm = false, noise = false, lights = false, localShadows = false, clustered = false }) {
    const count = Math.min(Math.max(Math.round(steps) || VOLUMETRIC_DEFAULTS.steps, VOLUMETRIC_MIN_STEPS), VOLUMETRIC_MAX_STEPS);
    return `${HEADER}#define GF_VOL_STEPS ${count}
${csm ? "#define GF_VOL_CSM\n" : ""}${noise ? "#define GF_VOL_NOISE\n" : ""}${lights ? "#define GF_VOL_LIGHTS\n" : ""}${lights && localShadows ? "#define GF_VOL_LOCAL_SHADOWS\n" : ""}${lights && clustered ? "#define GF_VOL_CLUSTERED\n" : ""}
uniform mat4 uInverseViewProjection;
uniform vec4 uCamera;               // xyz: camera position, w: 1 perspective (rays from the eye), 0 orthographic
uniform vec3 uForward;              // camera forward (view depth of a point, for the cascades)
uniform vec4 uMedium;               // density, heightDensity, height, heightFalloff
uniform vec4 uMarch;                // maxDistance, anisotropy g, noise amount, noise scale
uniform vec3 uNoiseOffset;          // the noise's wind scroll (world units)
uniform vec3 uVolAmbient;              // ambient in-scattered radiance
uniform vec3 uVolSun;                  // directional light colour × intensity × lightScattering (0: none)
uniform vec3 uVolSunDirection;         // the direction the light travels
uniform int uVolUseShadow;
#ifdef GF_VOL_CSM
uniform highp sampler2DArray uVolShadowMap;
uniform mat4 uVolCascadeWorld[4];      // world -> texture space [0, 1]^3 of each cascade
uniform vec4 uVolCascadeEnd;           // view depth where each cascade ends
uniform vec4 uVolCascadeBias;          // depth bias of each cascade (texture units)
uniform int uVolCascadeCount;
#else
uniform highp sampler2D uVolShadowMap;
uniform mat4 uVolShadowWorld;          // world -> texture space [0, 1]^3 of the fitted map
uniform float uVolShadowBias;
#endif
#ifdef GF_VOL_LIGHTS
uniform int uPointCount;
uniform vec3 uPointPosition[4];
uniform vec3 uPointColor[4];        // colour × intensity × lightScattering
uniform float uPointRange[4];
uniform int uSpotCount;
uniform vec3 uSpotPosition[2];
uniform vec3 uSpotDirection[2];
uniform vec3 uSpotColor[2];
uniform float uSpotRange[2];
uniform vec2 uSpotCone[2];          // cos(outer), cos(inner)
#endif
${lights && localShadows ? VOLUMETRIC_LOCAL_SHADOW_CHUNK : ""}${lights && clustered ? `${CLUSTERED_LIGHTING_CHUNK}uniform float uVolLightScattering;\n` : ""}
// Henyey-Greenstein × 4π: 1 for g = 0.
float gfVolPhase(float cosTheta) {
    float g = uMarch.y;
    return (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * cosTheta, 1e-6), 1.5);
}

// Optical depth of the segment [t0, t1] of the ray o + d·t (constant part and height part, exact).
float gfVolOpticalDepth(vec3 o, vec3 d, float t0, float t1) {
    float span = t1 - t0;
    float tau = uMedium.x * span;
    if (uMedium.y > 0.0) {
        float f = uMedium.w;
        float start = uMedium.y * exp(min(-f * (o.y + d.y * t0 - uMedium.z), 60.0));
        float k = max(f * d.y * span, -60.0);
        tau += start * span * (abs(k) > 1e-4 ? (1.0 - exp(-k)) / k : 1.0);
    }
    return tau;
}

float gfVolShadow(vec3 p) {
    if (uVolUseShadow == 0) return 1.0;
#ifdef GF_VOL_CSM
    float depth = dot(p - uCamera.xyz, uForward);
    for (int c = 0; c < 4; c++) {
        if (c >= uVolCascadeCount) break;
        if (depth < uVolCascadeEnd[c]) {
            vec3 q = (uVolCascadeWorld[c] * vec4(p, 1.0)).xyz;
            if (any(lessThan(q, vec3(0.0))) || any(greaterThan(q, vec3(1.0)))) return 1.0;
            return q.z - uVolCascadeBias[c] > texture(uVolShadowMap, vec3(q.xy, float(c))).r ? 0.0 : 1.0;
        }
    }
    return 1.0;
#else
    vec4 h = uVolShadowWorld * vec4(p, 1.0);
    vec3 q = h.xyz / h.w;
    if (any(lessThan(q, vec3(0.0))) || any(greaterThan(q, vec3(1.0)))) return 1.0;
    return q.z - uVolShadowBias > texture(uVolShadowMap, q.xy).r ? 0.0 : 1.0;
#endif
}

#ifdef GF_VOL_NOISE
float gfVolHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float gfVolValueNoise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(gfVolHash(i), gfVolHash(i + vec3(1, 0, 0)), f.x), mix(gfVolHash(i + vec3(0, 1, 0)), gfVolHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(gfVolHash(i + vec3(0, 0, 1)), gfVolHash(i + vec3(1, 0, 1)), f.x), mix(gfVolHash(i + vec3(0, 1, 1)), gfVolHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// 1 + noise · (2·fbm − 1): the medium's mean density is kept.
float gfVolNoise(vec3 p) {
    vec3 q = (p - uNoiseOffset) * uMarch.w;
    float fbm = 0.65 * gfVolValueNoise(q) + 0.35 * gfVolValueNoise(q * 2.03 + vec3(17.1, 3.7, 9.2));
    return max(1.0 + uMarch.z * (2.0 * fbm - 1.0), 0.0);
}
#endif

void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    ivec2 full = gfVolFull(texel);
    vec2 ndc = (vec2(full) + 0.5) / vec2(textureSize(uDepth, 0)) * 2.0 - 1.0;
    float depth = texelFetch(uDepth, full, 0).r;
    vec4 nearPoint = uInverseViewProjection * vec4(ndc, -1.0, 1.0);
    vec4 farPoint = uInverseViewProjection * vec4(ndc, depth < 1.0 ? depth * 2.0 - 1.0 : 1.0, 1.0);
    vec3 origin = uCamera.w > 0.5 ? uCamera.xyz : nearPoint.xyz / nearPoint.w;
    vec3 end = farPoint.xyz / farPoint.w;
    vec3 ray = end - origin;
    float sceneDistance = length(ray);
    vec3 dir = ray / max(sceneDistance, 1e-6);
    float marched = depth < 1.0 ? min(sceneDistance, uMarch.x) : uMarch.x;

    // Interleaved gradient noise (Jimenez 2014): where in each segment the light is sampled.
    float jitter = fract(52.9829189 * fract(dot(vec2(texel), vec2(0.06711056, 0.00583715))));
    float sunPhase = gfVolPhase(dot(dir, -uVolSunDirection));
    vec3 sun = uVolSun * sunPhase;
    vec3 scatter = vec3(0.0);
    float transmittance = 1.0;
    float t0 = 0.0;
    for (int k = 1; k <= GF_VOL_STEPS; k++) {
        float s = float(k) / float(GF_VOL_STEPS);
        float t1 = marched * s * s;
        float tau = gfVolOpticalDepth(origin, dir, t0, t1);
        vec3 p = origin + dir * mix(t0, t1, jitter);
#ifdef GF_VOL_NOISE
        tau *= gfVolNoise(p);
#endif
        vec3 light = uVolAmbient;
        if (uVolSun.x + uVolSun.y + uVolSun.z > 0.0) light += sun * gfVolShadow(p);
${lights && clustered ? `#if defined(GF_VOL_CLUSTERED)
        ivec2 gfCluster = gfClusterRange(p);
        for (int gfEntry = 0; gfEntry < gfCluster.y; gfEntry++) {
            int gfIndex = gfClusterLightIndex(gfCluster.x + gfEntry);
            vec4 gfHead = gfClusterLightHead(gfIndex);
            vec3 toPoint = p - gfHead.xyz;
            float d = length(toPoint);
            if (d >= gfHead.w) continue;
            GfClusterLight gfLight = gfClusterLightRest(gfIndex, gfHead);
            vec3 l = toPoint / max(d, 1e-4);
            float a = gfClusterAttenuation(gfLight, d, -l);
${localShadows ? "            if (a > 0.0) a *= gfVolLocalShadow(gfLight.shadow, p);\n" : ""}            light += gfLight.color * (gfLight.intensity * uVolLightScattering * a) * gfVolPhase(dot(l, -dir));
        }
#elif defined(GF_VOL_LIGHTS)` : "#ifdef GF_VOL_LIGHTS"}
        for (int i = 0; i < 4; i++) {
            if (i >= uPointCount) break;
            vec3 toPoint = p - uPointPosition[i];
            float d = length(toPoint);
            float a = clamp(1.0 - d / uPointRange[i], 0.0, 1.0);
${lights && localShadows ? `            float pointLight = a * a;
            if (pointLight > 0.0) pointLight *= gfVolLocalShadow(uVolPointShadow[i], p);
            light += uPointColor[i] * pointLight * gfVolPhase(dot(toPoint / max(d, 1e-4), -dir));`
        : "            light += uPointColor[i] * (a * a) * gfVolPhase(dot(toPoint / max(d, 1e-4), -dir));"}
        }
        for (int i = 0; i < 2; i++) {
            if (i >= uSpotCount) break;
            vec3 toPoint = p - uSpotPosition[i];
            float d = length(toPoint);
            vec3 l = toPoint / max(d, 1e-4);
            float a = clamp(1.0 - d / uSpotRange[i], 0.0, 1.0);
            float cone = smoothstep(uSpotCone[i].x, uSpotCone[i].y, dot(normalize(uSpotDirection[i]), l));
${lights && localShadows ? `            float spotLight = a * a * cone;
            if (spotLight > 0.0) spotLight *= gfVolLocalShadow(uVolSpotShadow[i], p);
            light += uSpotColor[i] * spotLight * gfVolPhase(dot(l, -dir));`
        : "            light += uSpotColor[i] * (a * a * cone) * gfVolPhase(dot(l, -dir));"}
        }
#endif
        float segment = exp(-tau);
        scatter += transmittance * light * (1.0 - segment);
        transmittance *= segment;
        t0 = t1;
    }
    // Past maxDistance, up to an opaque surface: lit, unshadowed, without noise (its mean).
    if (depth < 1.0 && sceneDistance > marched) {
        float segment = exp(-gfVolOpticalDepth(origin, dir, marched, sceneDistance));
        scatter += transmittance * (uVolAmbient + sun) * (1.0 - segment);
        transmittance *= segment;
    }
    outColor = vec4(scatter, transmittance);
}`;
}

/**
 * One separable bilateral blur pass (half resolution): 7 taps along `uAxis`, Gaussian (σ = 2 texels)
 * × a Gaussian of the view-depth difference over 10% of the centre's depth.
 */
export const VOLUMETRIC_BLUR_FRAGMENT = `${HEADER}uniform sampler2D uSource;
uniform ivec2 uAxis;
void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uSource, 0);
    float z = gfVolViewZ(texelFetch(uDepth, gfVolFull(texel), 0).r);
    float tolerance = max(z * 0.1, 0.05);
    vec4 sum = vec4(0.0);
    float total = 0.0;
    for (int i = -3; i <= 3; i++) {
        ivec2 tap = clamp(texel + uAxis * i, ivec2(0), size - 1);
        float dz = (gfVolViewZ(texelFetch(uDepth, gfVolFull(tap), 0).r) - z) / tolerance;
        float weight = exp(-float(i * i) / 8.0 - dz * dz);
        sum += texelFetch(uSource, tap, 0) * weight;
        total += weight;
    }
    outColor = sum / total;
}`;

/**
 * The full-resolution composite: joint bilateral upsample of the half-resolution result (four
 * texels, bilinear × depth weights; the nearest in depth when every one is off the surface),
 * blended `ONE, SRC_ALPHA` into the scene: `colour · transmittance + scatter`.
 */
export const VOLUMETRIC_COMPOSITE_FRAGMENT = `${HEADER}uniform sampler2D uFog;
void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    float z = gfVolViewZ(texelFetch(uDepth, pixel, 0).r);
    vec2 p = vec2(pixel) * 0.5;
    ivec2 cell = ivec2(floor(p)), last = textureSize(uFog, 0) - 1;
    vec2 f = p - floor(p);
    ivec2 c0 = clamp(cell, ivec2(0), last), c1 = clamp(cell + 1, ivec2(0), last);
    ivec2 t[4] = ivec2[4](c0, ivec2(c1.x, c0.y), ivec2(c0.x, c1.y), c1);
    vec4 bilinear = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
    float tolerance = max(z * 0.05, 0.05);
    vec4 sum = vec4(0.0);
    float total = 0.0, best = 1e30;
    vec4 nearest = vec4(0.0, 0.0, 0.0, 1.0);
    for (int i = 0; i < 4; i++) {
        vec4 value = texelFetch(uFog, t[i], 0);
        float dz = abs(gfVolViewZ(texelFetch(uDepth, gfVolFull(t[i]), 0).r) - z) / tolerance;
        float weight = bilinear[i] * exp(-dz * dz);
        sum += value * weight;
        total += weight;
        if (dz < best) { best = dz; nearest = value; }
    }
    outColor = total > 0.02 ? sum / total : nearest;
}`;

/**
 * Volumetric fog as the renderer keeps it (`ResolveVolumetric`, `renderer.volumetric`).
 * @typedef {Object} VolumetricSettings
 * @property {boolean} enabled - Draw it (false keeps the values for later).
 * @property {number} density - Constant extinction per unit.
 * @property {number} heightDensity - Extra extinction at `height`, thinning out above it.
 * @property {number} height - World height of `heightDensity`.
 * @property {number} heightFalloff - Exponential falloff of the height part per unit.
 * @property {number} anisotropy - Henyey-Greenstein g, [-0.95, 0.95].
 * @property {number} lightScattering - Multiplier of the scattered direct light.
 * @property {number[]|null} color - Ambient in-scattered radiance (null: the scene fog's colour).
 * @property {number} noise - Density variation by 3D noise, [0, 1].
 * @property {number} noiseScale - Noise frequency per unit.
 * @property {number} noiseSpeed - Multiplier of the wind scrolling the noise.
 * @property {number} steps - March segments per half-resolution pixel.
 * @property {number} maxDistance - Marched distance.
 * @property {boolean} localLights - Point and spot lights scatter too.
 */
