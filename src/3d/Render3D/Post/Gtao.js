// @ts-check
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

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
export const AO_QUALITY = Object.freeze({
    low: Object.freeze({ slices: 2, steps: 4 }),
    medium: Object.freeze({ slices: 3, steps: 6 }),
    high: Object.freeze({ slices: 4, steps: 8 }),
});
/** The accepted `quality` names. */
export const AO_QUALITIES = Object.freeze(/** @type {("low"|"medium"|"high")[]} */ (Object.keys(AO_QUALITY)));
/** Defaults of `ao: true` (and of the keys an object leaves out). */
export const AO_DEFAULTS = Object.freeze({ enabled: true, intensity: 1, radius: 1, falloff: 0.6, quality: /** @type {"low"|"medium"|"high"} */ ("medium") });

/**
 * The AO settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.ao` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ ao })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const AO_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Draw the ambient occlusion (false keeps the values for later)." },
    { key: "intensity", type: "number", min: 0, max: 4, step: 0.05, default: 1, description: "Exponent of the visibility (1: physical; above 1 darker, 0 none)." },
    { key: "radius", type: "number", min: 0.01, step: 0.05, default: 1, description: "World distance (scene units) within which geometry occludes." },
    { key: "falloff", type: "number", min: 0.01, max: 1, step: 0.05, default: 0.6, description: "Share of the radius over which an occluder's weight fades out (0.01: a hard edge)." },
    { key: "quality", type: "select", options: AO_QUALITIES, default: "medium", description: "Samples per pixel: low 2 × 4, medium 3 × 6, high 4 × 8 (slices × steps, both directions)." },
].map(field => Object.freeze(field)));

const KEYS = AO_FIELDS.map(field => field.key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);

/**
 * Checks an AO value: `undefined`, `null`, `false`, `true` or an object of AO_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.ao`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateAo(value, path) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || typeof value === "boolean") return { errors, warnings };
    if (!isObject(value)) {
        errors.push({ path, message: "expected true, false or { intensity, radius, falloff, quality }" });
        return { errors, warnings };
    }
    const ao = /** @type {Record<string, unknown>} */ (value);
    for (const key of Object.keys(ao)) if (!KEYS.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    if ("enabled" in ao && typeof ao.enabled !== "boolean") errors.push({ path: `${path}.enabled`, message: "expected true or false" });
    if ("intensity" in ao && !(finite(ao.intensity) && /** @type {number} */ (ao.intensity) >= 0)) errors.push({ path: `${path}.intensity`, message: "expected a finite number ≥ 0" });
    if ("radius" in ao && !(finite(ao.radius) && /** @type {number} */ (ao.radius) > 0)) errors.push({ path: `${path}.radius`, message: "expected a finite number > 0" });
    if ("falloff" in ao && !(finite(ao.falloff) && /** @type {number} */ (ao.falloff) > 0 && /** @type {number} */ (ao.falloff) <= 1))
        errors.push({ path: `${path}.falloff`, message: "expected a number in (0, 1]" });
    if ("quality" in ao && !/** @type {readonly unknown[]} */ (AO_QUALITIES).includes(ao.quality))
        errors.push({ path: `${path}.quality`, message: `expected one of ${AO_QUALITIES.map(name => `"${name}"`).join(", ")}, got ${JSON.stringify(ao.quality)}` });
    return { errors, warnings };
}

/**
 * An AO value as the renderer keeps it: null for `undefined` / `null` / `false`, the defaults for
 * `true`, the defaults overlaid with an object's keys otherwise (a fresh object).
 * @param {unknown} value
 * @returns {AoSettings|null}
 * @throws {TypeError} When the value is invalid (see ValidateAo).
 */
export function ResolveAo(value) {
    if (value === undefined || value === null || value === false) return null;
    const { errors } = ValidateAo(value, "ao");
    if (errors.length) throw new TypeError(`Invalid ao: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
    const settings = { ...AO_DEFAULTS };
    if (value !== true) for (const key of KEYS) if (key in /** @type {object} */ (value)) settings[key] = value[key];
    return settings;
}

/**
 * The half-resolution size of the AO targets for a frame (rounded up).
 * @param {number} width
 * @param {number} height
 * @returns {[number, number]}
 */
export function AoSize(width, height) {
    return [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))];
}

/**
 * The fragment stage of the normal pre-pass (paired with the standard vertex stage and its
 * variant defines): view-space geometric normal, alpha test of GF_ALPHA_TEST materials.
 */
export const AO_NORMAL_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUv;
in vec4 vInstanceColor;
uniform mat4 uView;
#ifdef GF_ALPHA_TEST
uniform sampler2D uAlbedoMap;
uniform bool uHasAlbedoMap;
uniform vec4 uAlbedoColor;
uniform vec2 uUvScale;
uniform float uAlphaTest;
#endif
out vec4 outColor;
void main() {
#ifdef GF_ALPHA_TEST
    float alpha = uAlbedoColor.a * vInstanceColor.a * (uHasAlbedoMap ? texture(uAlbedoMap, vUv * uUvScale).a : 1.0);
    if (alpha < uAlphaTest) discard;
#endif
    vec3 normal = normalize(mat3(uView) * normalize(vNormal));
    if (!gl_FrontFacing) normal = -normal;
    // Octahedral encoding, 16 bits per coordinate (two bytes each): an 8-bit normal would tilt the
    // tangent plane enough to occlude flat surfaces seen at grazing angles.
    vec2 o = normal.xy / (abs(normal.x) + abs(normal.y) + abs(normal.z));
    if (normal.z < 0.0) o = (1.0 - abs(o.yx)) * vec2(o.x >= 0.0 ? 1.0 : -1.0, o.y >= 0.0 ? 1.0 : -1.0);
    vec2 q = floor((o * 0.5 + 0.5) * 65535.0 + 0.5);
    vec2 high = floor(q / 256.0);
    outColor = vec4(high.x, q.x - high.x * 256.0, high.y, q.y - high.y * 256.0) / 255.0;
}`;

const POST_HEADER = `#version 300 es
precision highp float;
#define GF_PI 3.14159265359
#define GF_HALF_PI 1.57079632679
uniform highp sampler2D uDepth;     // half-resolution window depth (DEPTH_COMPONENT32F)
uniform sampler2D uNormal;          // view-space normal, octahedral, 16 bits per coordinate
uniform mat4 uInverseProjection;
out vec4 outColor;

vec3 gfViewPosition(ivec2 texel, float depth) {
    vec2 uv = (vec2(texel) + 0.5) / vec2(textureSize(uDepth, 0));
    vec4 p = uInverseProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
}
vec3 gfViewNormal(ivec2 texel) {
    vec4 b = floor(texelFetch(uNormal, texel, 0) * 255.0 + 0.5);
    vec2 o = vec2(b.x * 256.0 + b.y, b.z * 256.0 + b.w) / 65535.0 * 2.0 - 1.0;
    vec3 n = vec3(o, 1.0 - abs(o.x) - abs(o.y));
    if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
    return normalize(n);
}
`;

/**
 * The GTAO fragment of a quality (half resolution, into an RGBA8 target: visibility × 127/255 in red).
 * Uniforms: `uProjection` (x: projection[5], y: projection[11], z: projection[15]: clip w = y·z_view + z),
 * `uAo` (x: radius, y / z: falloff weight = clamp(distance·y + z, 0, 1), w: largest radius in texels).
 * @param {"low"|"medium"|"high"} quality
 * @returns {string}
 */
export function GtaoFragment(quality) {
    const { slices, steps } = AO_QUALITY[quality] ?? AO_QUALITY.medium;
    return `${POST_HEADER}#define GF_GTAO_SLICES ${slices}
#define GF_GTAO_STEPS ${steps}
uniform vec3 uProjection;
uniform vec4 uAo;

// A 4×4 ordered (Bayer) pattern of slice rotations and step jitters: any 4×4 block holds all 16
// once, and the denoise kernel weighs every residue mod 4 equally, so on a plane its average is
// the integral over 16 × slices directions (no bias left for the clamp to 1 to turn into occlusion).
const float GF_BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
float gfNoise(ivec2 pixel) {
    return (GF_BAYER[(pixel.y & 3) * 4 + (pixel.x & 3)] + 0.5) / 16.0;
}

void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uDepth, 0);
    float depth = texelFetch(uDepth, texel, 0).r;
    if (depth >= 1.0) { outColor = vec4(1.0); return; }
    vec3 P = gfViewPosition(texel, depth);
    vec3 N = gfViewNormal(texel);
    // Perspective: towards the eye; orthographic: along +z.
    vec3 V = uProjection.y < -0.5 ? normalize(-P) : vec3(0.0, 0.0, 1.0);
    float clipW = uProjection.y * P.z + uProjection.z;
    float radiusPixels = min(uAo.x * 0.5 * uProjection.x * float(size.y) / max(clipW, 1e-6), uAo.w);
    if (radiusPixels < 1.0) { outColor = vec4(1.0); return; }
    // The first sample lies past the pixel itself.
    float minS = 1.3 / radiusPixels;
    float sliceNoise = gfNoise(texel);
    float stepNoise = gfNoise(texel.yx + ivec2(1, 2));
    bool perspective = uProjection.y < -0.5;
    // Slices are spread evenly around V (the GTAO integral's parameterization; screen directions
    // spread evenly would favour some slices away from the view axis and darken planes there).
    vec3 tangent = normalize(vec3(V.z, 0.0, -V.x)), bitangent = cross(V, tangent);
    float visibility = 0.0;
    for (int slice = 0; slice < GF_GTAO_SLICES; slice++) {
        float phi = (float(slice) + sliceNoise) * (GF_PI / float(GF_GTAO_SLICES));
        vec3 orthoDirection = cos(phi) * tangent + sin(phi) * bitangent;
        // The slice's screen direction: where P + ε·orthoDirection projects.
        vec2 omega = perspective ? orthoDirection.xy * -P.z + P.xy * orthoDirection.z : orthoDirection.xy;
        float omegaLength = length(omega);
        if (omegaLength < 1e-6) continue;
        omega /= omegaLength;
        vec3 axis = normalize(cross(orthoDirection, V));
        vec3 projected = N - axis * dot(N, axis);
        float projectedLength = length(projected);
        if (projectedLength < 1e-4) continue;
        float cosN = clamp(dot(projected, V) / projectedLength, 0.0, 1.0);
        float n = sign(dot(orthoDirection, projected)) * acos(cosN);
        float low0 = cos(n + GF_HALF_PI), low1 = cos(n - GF_HALF_PI);
        float horizon0 = low0, horizon1 = low1;
        for (int k = 0; k < GF_GTAO_STEPS; k++) {
            float s = (float(k) + stepNoise) / float(GF_GTAO_STEPS);
            vec2 offset = (s * s + minS) * radiusPixels * omega;
            ivec2 t0 = ivec2(floor(gl_FragCoord.xy + offset)), t1 = ivec2(floor(gl_FragCoord.xy - offset));
            if (all(greaterThanEqual(t0, ivec2(0))) && all(lessThan(t0, size))) {
                vec3 d = gfViewPosition(t0, texelFetch(uDepth, t0, 0).r) - P;
                float len = length(d);
                float weight = clamp(len * uAo.y + uAo.z, 0.0, 1.0);
                horizon0 = max(horizon0, mix(low0, dot(d, V) / max(len, 1e-6), weight));
            }
            if (all(greaterThanEqual(t1, ivec2(0))) && all(lessThan(t1, size))) {
                vec3 d = gfViewPosition(t1, texelFetch(uDepth, t1, 0).r) - P;
                float len = length(d);
                float weight = clamp(len * uAo.y + uAo.z, 0.0, 1.0);
                horizon1 = max(horizon1, mix(low1, dot(d, V) / max(len, 1e-6), weight));
            }
        }
        // Horizon angles from V (positive towards +omega), clamped to the hemisphere about the projected normal.
        float h0 = -acos(clamp(horizon1, -1.0, 1.0)), h1 = acos(clamp(horizon0, -1.0, 1.0));
        h0 = n + clamp(h0 - n, -GF_HALF_PI, GF_HALF_PI);
        h1 = n + clamp(h1 - n, -GF_HALF_PI, GF_HALF_PI);
        float sinN = sin(n);
        float arc0 = (cosN + 2.0 * h0 * sinN - cos(2.0 * h0 - n)) * 0.25;
        float arc1 = (cosN + 2.0 * h1 * sinN - cos(2.0 * h1 - n)) * 0.25;
        visibility += projectedLength * (arc0 + arc1);
    }
    // Stored × 127/255 (1 is the byte 127 exactly): a single estimate can exceed 1 (the slices
    // average to 1 on a plane), so the denoise gets [0, 2] and clamps after averaging.
    outColor = vec4(min(visibility / float(GF_GTAO_SLICES), 2.0) * (127.0 / 255.0), 0.0, 0.0, 1.0);
}`;
}

/**
 * The denoise fragment (half resolution): a 5×5 average of the raw visibility (stored × 127/255), each tap weighted
 * by its distance to the centre texel's tangent plane over `uDenoise.x` (world units, from the
 * radius), then `pow(visibility, uDenoise.y)` (intensity) in red and the view distance / far
 * (`uDenoise.z`) packed in 24 bits in green, blue and alpha (read back by the lit programs' upsample).
 */
export const GTAO_DENOISE_FRAGMENT = `${POST_HEADER}uniform sampler2D uRaw;
uniform vec3 uDenoise;              // x: plane tolerance (world), y: intensity, z: far (the packed distance's unit)

vec3 gfPackDepth(float value01) {
    float value = floor(clamp(value01, 0.0, 1.0) * 16777215.0 + 0.5);
    float high = floor(value / 65536.0);
    value -= high * 65536.0;
    float middle = floor(value / 256.0);
    return vec3(high, middle, value - middle * 256.0) / 255.0;
}

void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uDepth, 0);
    float depth = texelFetch(uDepth, texel, 0).r;
    if (depth >= 1.0) { outColor = vec4(1.0, gfPackDepth(1.0)); return; }
    vec3 P = gfViewPosition(texel, depth);
    vec3 N = gfViewNormal(texel);
    float sum = 0.0, total = 0.0;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
        ivec2 tap = clamp(texel + ivec2(x, y), ivec2(0), size - 1);
        float tapDepth = texelFetch(uDepth, tap, 0).r;
        if (tapDepth >= 1.0) continue;
        float plane = dot(gfViewPosition(tap, tapDepth) - P, N) / uDenoise.x;
        // [0.5, 1, 1, 1, 0.5] per axis: every residue mod 4 of the noise pattern weighs the same.
        float weight = (abs(x) == 2 ? 0.5 : 1.0) * (abs(y) == 2 ? 0.5 : 1.0) * exp(-plane * plane);
        sum += texelFetch(uRaw, tap, 0).r * weight;
        total += weight;
    }
    float visibility = total > 0.0 ? min(sum / total * (255.0 / 127.0), 1.0) : 1.0;
    outColor = vec4(pow(max(visibility, 0.03), uDenoise.y), gfPackDepth(abs(P.z) / uDenoise.z));
}`;

/**
 * The GF_GTAO chunk of the lit programs: the joint bilateral upsample of the half-resolution AO
 * (four texels: bilinear weights × a Gaussian of the view-distance difference over the tolerance;
 * when every texel is off the surface, the nearest in depth).
 */
export const GTAO_LIT_CHUNK = `// GF_GTAO (G7): ambient occlusion of the frame (half resolution), joint bilateral upsample.
uniform highp sampler2D uGtaoMap;   // r: occlusion, gba: view distance / far (24 bits)
uniform vec4 uGtaoDepth;            // window depth -> view z: (x·z + y) / (z·z + w), z the NDC depth
uniform vec4 uGtaoUpsample;         // xy: half-resolution texels per pixel, z: absolute, w: relative depth tolerance
uniform float uGtaoFar;             // the distance the packed depths are divided by
float gfGtao() {
    vec2 p = gl_FragCoord.xy * uGtaoUpsample.xy - 0.5;
    ivec2 cell = ivec2(floor(p)), last = textureSize(uGtaoMap, 0) - 1;
    vec2 f = p - floor(p);
    ivec2 c0 = clamp(cell, ivec2(0), last), c1 = clamp(cell + 1, ivec2(0), last);
    vec4 s00 = texelFetch(uGtaoMap, c0, 0), s10 = texelFetch(uGtaoMap, ivec2(c1.x, c0.y), 0);
    vec4 s01 = texelFetch(uGtaoMap, ivec2(c0.x, c1.y), 0), s11 = texelFetch(uGtaoMap, c1, 0);
    const vec3 unpack = vec3(65536.0, 256.0, 1.0) * (255.0 / 16777215.0);
    vec4 depths = vec4(dot(s00.gba, unpack), dot(s10.gba, unpack), dot(s01.gba, unpack), dot(s11.gba, unpack)) * uGtaoFar;
    float zn = gl_FragCoord.z * 2.0 - 1.0;
    float z = abs((uGtaoDepth.x * zn + uGtaoDepth.y) / (uGtaoDepth.z * zn + uGtaoDepth.w));
    vec4 delta = abs(depths - z) / max(uGtaoUpsample.z, z * uGtaoUpsample.w);
    vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) * exp(-delta * delta);
    vec4 occlusion = vec4(s00.r, s10.r, s01.r, s11.r);
    float total = w.x + w.y + w.z + w.w;
    if (total > 0.02) return dot(occlusion, w) / total;
    // Every texel is off this surface (a thin or new edge): the one nearest in depth.
    float m = min(min(delta.x, delta.y), min(delta.z, delta.w));
    return m == delta.x ? occlusion.x : m == delta.y ? occlusion.y : m == delta.z ? occlusion.z : occlusion.w;
}
`;

/** gf_lights' and gf_pbr's lighting functions, whose `ao` argument GF_GTAO multiplies. */
const LIGHTING = "\nvec3 gfLighting(vec3 worldPosition, vec4 shadowCoord, vec3 normal, vec3 viewDirection, vec3 albedo, float roughness, float metallic, float ao) {";
const LIGHTING_PBR = "\nvec3 gfLightingPbr(vec3 worldPosition, vec4 shadowCoord, vec3 normal, vec3 viewDirection, vec3 albedo, float roughness, float metallic, float ao) {";
const MULTIPLY = "\n    ao *= gfGtao();";

/**
 * The GF_GTAO form of a lit fragment source (includes expanded): GTAO_LIT_CHUNK before gf_lights'
 * gfLighting(), and `ao *= gfGtao();` at the top of gfLighting() and (when present) gfLightingPbr().
 * Their `ao` scales only the ambient, hemisphere and image-based terms. Null when the source does
 * not hold gfLighting() exactly once (no gf_lights, or a project's own override): it is then drawn
 * without the occlusion.
 * @param {string} fragment
 * @returns {string|null}
 */
export function GtaoLitFragment(fragment) {
    const text = String(fragment ?? "");
    const at = text.indexOf(LIGHTING);
    if (at < 0 || text.indexOf(LIGHTING, at + 1) >= 0 || text.includes("gfGtao(")) return null;
    let out = text.slice(0, at) + "\n" + GTAO_LIT_CHUNK + text.slice(at, at + LIGHTING.length) + MULTIPLY + text.slice(at + LIGHTING.length);
    const pbr = out.indexOf(LIGHTING_PBR);
    if (pbr >= 0) out = out.slice(0, pbr + LIGHTING_PBR.length) + MULTIPLY + out.slice(pbr + LIGHTING_PBR.length);
    return out;
}

/**
 * AO as the renderer keeps it (`ResolveAo`, `renderer.ao`).
 * @typedef {Object} AoSettings
 * @property {boolean} enabled - Draw the occlusion (false keeps the values for later).
 * @property {number} intensity - Exponent of the visibility (1: physical, 0: none).
 * @property {number} radius - World distance within which geometry occludes.
 * @property {number} falloff - Share of the radius over which an occluder's weight fades out, (0, 1].
 * @property {"low"|"medium"|"high"} quality - Slices × steps per pixel (see AO_QUALITY).
 */
