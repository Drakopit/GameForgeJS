// @ts-check
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

/**
 * AAA-09 (H7): screen-space contact shadows. Shadow maps miss what is smaller than a texel: a foot
 * on the ground, a pebble on the grass, a cup on a table. Contact shadows march a short ray from
 * every pixel towards the light through the depth of the frame and darken the pixel when something
 * in front of the ray (within `thickness`) covers it.
 *
 * - **Opt-in:** `WebGL3DRenderer({ contactShadows })`, `renderer.contactShadows`,
 *   `settings.render.contactShadows`. Off (the default) nothing runs and nothing is allocated.
 * - **Depth pre-pass, not the previous frame:** the opaque meshes of the view are drawn once more,
 *   depth only, at full resolution (`DEPTH_COMPONENT32F`, the shadow casters' depth programs:
 *   skinning, instancing, wind, foliage and grass cut-outs; with TAA's jitter), so the mask is
 *   ready **before** the colour pass, whose opaque lit programs read it (GF_CONTACT_SHADOWS).
 * - **Mask:** a full-screen pass writes RGBA8: r for the main directional light (with its
 *   `contactShadows`, true by default), g, b, a for up to three local lights with
 *   `contactShadows: true` (the largest on screen). Each march is `steps` samples over `length`
 *   world units (shorter near a local light), jittered per pixel (rotated per frame under TAA),
 *   faded at the screen edges and towards `maxDistance`.
 * - **Only direct light:** the directional term (and its `gfKeyLightColor`) and the local lights'
 *   shadow factor; ambient, hemisphere and IBL are untouched. Transparent meshes do not read it.
 */

/** Defaults of `contactShadows: true` (and of the keys an object leaves out). */
export const CONTACT_SHADOW_DEFAULTS = Object.freeze({ enabled: true, length: 0.3, thickness: 0.15, steps: 12, intensity: 1, maxDistance: 40, localLights: true });
/** Bounds of `steps`. */
export const CONTACT_MIN_STEPS = 4;
export const CONTACT_MAX_STEPS = 32;
/** Local lights the mask holds at most (its g, b and a channels). */
export const CONTACT_MAX_LOCAL = 3;

/**
 * The contact-shadow settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.contactShadows` and of `WebGL3DRenderer({ contactShadows })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const CONTACT_SHADOW_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Draw the contact shadows (false keeps the values for later)." },
    { key: "length", type: "number", min: 0.01, step: 0.05, default: 0.3, description: "World length of the ray marched towards the light from each pixel." },
    { key: "thickness", type: "number", min: 0.005, step: 0.01, default: 0.15, description: "How thick a surface in front of the ray is assumed to be (world units): thinner misses less, thicker shadows more." },
    { key: "steps", type: "number", min: CONTACT_MIN_STEPS, max: CONTACT_MAX_STEPS, step: 1, default: 12, description: "Depth samples per ray (detail; cost)." },
    { key: "intensity", type: "range", min: 0, max: 1, step: 0.05, default: 1, description: "How much of the light a contact shadow removes." },
    { key: "maxDistance", type: "number", min: 1, step: 1, default: 40, description: "View distance where contact shadows have faded out." },
    { key: "localLights", type: "boolean", default: true, description: "Also for up to three point / spot lights with contactShadows (the largest on screen)." },
].map(field => Object.freeze(field)));

const KEYS = CONTACT_SHADOW_FIELDS.map(field => field.key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);

/**
 * Checks a `contactShadows` value: `undefined`, `null`, a boolean or an object of CONTACT_SHADOW_FIELDS keys.
 * @param {unknown} value
 * @param {string} path
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateContactShadows(value, path) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || typeof value === "boolean") return { errors, warnings };
    if (!isObject(value)) {
        errors.push({ path, message: "expected true, false or { length, thickness, steps, intensity, maxDistance, localLights }" });
        return { errors, warnings };
    }
    const v = /** @type {Record<string, unknown>} */ (value);
    const positive = key => { if (key in v && !(finite(v[key]) && /** @type {number} */ (v[key]) > 0)) errors.push({ path: `${path}.${key}`, message: "expected a finite number > 0" }); };
    for (const key of Object.keys(v)) if (!KEYS.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    for (const key of ["enabled", "localLights"]) if (key in v && typeof v[key] !== "boolean") errors.push({ path: `${path}.${key}`, message: "expected true or false" });
    for (const key of ["length", "thickness", "maxDistance"]) positive(key);
    if ("intensity" in v && !(finite(v.intensity) && /** @type {number} */ (v.intensity) >= 0 && /** @type {number} */ (v.intensity) <= 1))
        errors.push({ path: `${path}.intensity`, message: "expected a number in [0, 1]" });
    if ("steps" in v && !(Number.isInteger(v.steps) && /** @type {number} */ (v.steps) >= CONTACT_MIN_STEPS && /** @type {number} */ (v.steps) <= CONTACT_MAX_STEPS))
        errors.push({ path: `${path}.steps`, message: `expected an integer from ${CONTACT_MIN_STEPS} to ${CONTACT_MAX_STEPS}` });
    return { errors, warnings };
}

/**
 * The settings a renderer keeps: null for `undefined` / `null` / `false` (off), the defaults for
 * `true`, else the object over the defaults. Throws on an invalid value.
 * @param {unknown} value
 * @returns {ContactShadowSettings|null}
 */
export function ResolveContactShadows(value) {
    if (value === undefined || value === null || value === false) return null;
    const { errors } = ValidateContactShadows(value, "contactShadows");
    if (errors.length) throw new TypeError(`Invalid contactShadows: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
    const settings = { ...CONTACT_SHADOW_DEFAULTS };
    if (value !== true) for (const key of KEYS) if (key in /** @type {object} */ (value)) settings[key] = value[key];
    return settings;
}

/**
 * The mask pass (full resolution, RGBA8): r the directional light, g / b / a up to three local lights.
 * @param {number} steps
 * @returns {string}
 */
export function ContactShadowFragment(steps) {
    const count = Math.min(Math.max(Math.round(steps) || CONTACT_SHADOW_DEFAULTS.steps, CONTACT_MIN_STEPS), CONTACT_MAX_STEPS);
    return `#version 300 es
precision highp float;
#define GF_CONTACT_STEPS ${count}
uniform highp sampler2D uDepth;     // full-resolution window depth (DEPTH_COMPONENT32F)
uniform mat4 uProjection;
uniform mat4 uInverseProjection;
uniform vec4 uContact;              // length, thickness, intensity, maxDistance
uniform vec4 uContactSun;           // xyz: view-space direction towards the directional light, w: 1 when on
uniform vec4 uContactLights[${CONTACT_MAX_LOCAL}];     // xyz: view-space position, w: range (0: off)
out vec4 outColor;

vec3 gfContactView(vec2 uv, float depth) {
    vec4 p = uInverseProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
}
float gfContactViewDepth(float depth) {
    vec4 p = uInverseProjection * vec4(0.0, 0.0, depth * 2.0 - 1.0, 1.0);
    return -p.z / p.w;
}

// 1 = lit; 1 - intensity where the ray towards the light passes behind a surface within thickness.
float gfContactMarch(vec3 origin, vec3 direction, float span, float jitter, vec2 size) {
    float bias = 0.004 * -origin.z + 0.002;
    for (int i = 0; i < GF_CONTACT_STEPS; i++) {
        float t = span * (float(i) + jitter) / float(GF_CONTACT_STEPS);
        vec3 q = origin + direction * t;
        if (q.z > -1e-4) break;
        vec4 clip = uProjection * vec4(q, 1.0);
        vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
        if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
        float scene = gfContactViewDepth(texelFetch(uDepth, ivec2(uv * size), 0).r);
        float delta = -q.z - scene;
        if (delta > bias && delta < uContact.y) {
            vec2 edge = min(uv, 1.0 - uv) * 20.0;
            return 1.0 - uContact.z * clamp(min(edge.x, edge.y), 0.0, 1.0);
        }
    }
    return 1.0;
}

void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    vec2 size = vec2(textureSize(uDepth, 0));
    float depth = texelFetch(uDepth, texel, 0).r;
    if (depth >= 1.0) { outColor = vec4(1.0); return; }
    vec3 p = gfContactView((vec2(texel) + 0.5) / size, depth);
    float fade = clamp((uContact.w + p.z) / (0.25 * uContact.w), 0.0, 1.0);
    if (fade <= 0.0) { outColor = vec4(1.0); return; }
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec4 mask = vec4(1.0);
    if (uContactSun.w > 0.5) mask.r = gfContactMarch(p, uContactSun.xyz, uContact.x, jitter, size);
    for (int i = 0; i < ${CONTACT_MAX_LOCAL}; i++) {
        vec4 light = uContactLights[i];
        if (light.w <= 0.0) continue;
        vec3 toLight = light.xyz - p;
        float distance = length(toLight);
        if (distance >= light.w) continue;
        mask[i + 1] = gfContactMarch(p, toLight / max(distance, 1e-4), min(uContact.x, distance * 0.9), jitter, size);
    }
    outColor = mix(vec4(1.0), mask, fade);
}`;
}

/** The GF_CONTACT_SHADOWS chunk of the lit programs: the mask at this pixel. */
export const CONTACT_LIT_CHUNK = `// GF_CONTACT_SHADOWS (AAA-09): the frame's contact-shadow mask (Post/ContactShadows.js).
uniform highp sampler2D uContactShadowMap;   // r: directional light, g / b / a: local lights
float gfContactShadow(int channel) {
    vec4 m = texelFetch(uContactShadowMap, ivec2(gl_FragCoord.xy), 0);
    return channel == 0 ? m.r : channel == 1 ? m.g : channel == 2 ? m.b : m.a;
}
`;

const LIGHTING = "\nvec3 gfLighting(vec3 worldPosition, vec4 shadowCoord, vec3 normal, vec3 viewDirection, vec3 albedo, float roughness, float metallic, float ao) {";
/** The directional light's shadowed terms of gfLighting(), gfLightingPbr() and gfKeyLightColor(). */
const DIRECTIONAL_TERMS = Object.freeze([
    "            uDirectionalIntensity * readShadow(shadowCoord),",
    "        vec3 light = uDirectionalColor * uDirectionalIntensity * readShadow(shadowCoord);",
    "    if (uHasDirectionalLight) return uDirectionalColor * uDirectionalIntensity * readShadow(shadowCoord);",
]);

/**
 * The GF_CONTACT_SHADOWS form of a lit fragment source (includes expanded, #defines added): the
 * chunk before gfLighting(), and the directional light's shadow multiplied by the mask's r channel
 * (local lights read theirs in GF_LOCAL_SHADOWS). Null when gfLighting() is not there exactly once
 * or its directional term was edited.
 * @param {string} fragment
 * @returns {string|null}
 */
export function ContactShadowLitFragment(fragment) {
    const text = String(fragment ?? "");
    const at = text.indexOf(LIGHTING);
    if (at < 0 || text.indexOf(LIGHTING, at + 1) >= 0 || text.includes("uContactShadowMap")) return null;
    let out = text.slice(0, at) + "\n" + CONTACT_LIT_CHUNK + text.slice(at);
    if (!out.includes(DIRECTIONAL_TERMS[0])) return null;
    for (const term of DIRECTIONAL_TERMS) {
        const index = term.lastIndexOf("readShadow(shadowCoord)") + "readShadow(shadowCoord)".length;
        out = out.split(term).join(term.slice(0, index) + " * gfContactShadow(0)" + term.slice(index));
    }
    return out;
}

/**
 * Contact shadows as the renderer keeps them (`ResolveContactShadows`, `renderer.contactShadows`).
 * @typedef {Object} ContactShadowSettings
 * @property {boolean} enabled - Draw them (false keeps the values for later).
 * @property {number} length - World length of each ray.
 * @property {number} thickness - Assumed thickness of what the ray passes behind (world units).
 * @property {number} steps - Samples per ray (4 … 32).
 * @property {number} intensity - Light removed by a contact shadow (0 … 1).
 * @property {number} maxDistance - View distance where they have faded out.
 * @property {boolean} localLights - Up to three local lights with `contactShadows` get theirs too.
 */
