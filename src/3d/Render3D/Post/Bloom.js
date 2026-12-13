// @ts-check
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

/**
 * H5 bloom (opt-in): a dual-filter mip chain (Jimenez, "Next Generation Post Processing in Call of
 * Duty: Advanced Warfare", SIGGRAPH 2014) over the scene colour, after the transparent meshes and
 * before the output transform.
 *
 * - **Prefilter** (first downsample, to half resolution): a 13-tap filter whose five 2×2 groups are
 *   Karis-averaged (weight `1 / (1 + luma)`, so a single bright texel cannot flicker), then a soft
 *   threshold: the brightest channel `b` keeps `max(b - threshold, curve) / b` of its colour, where
 *   `curve` is the quadratic knee `clamp(b - threshold + knee, 0, 2·knee)² / (4·knee)`.
 * - **Downsample**: the same 13-tap filter (no threshold) halves each level, down to `levels`
 *   levels or a 2-pixel level.
 * - **Upsample**: from the smallest level up, a 3×3 tent of radius `radius` texels is added to the
 *   next larger level, so level 0 holds the sum of every level's blur (a wide, long-tailed point
 *   spread function, like a lens's).
 * - **Composite**: `scene += intensity · level0 / levels`, additively into the scene target, one
 *   bilinear tap of level 0 per pixel (the level is already tent-filtered; a full-resolution tent
 *   would cost 9 taps per pixel for no visible gain).
 *   The division keeps the sum an average: `intensity` is the share of the thresholded energy
 *   that is spread (0.3: 30%), whatever the number of levels.
 *
 * The threshold compares *exposed* scene-linear values: the renderer divides it by `exposure`, so
 * `threshold: 1` means "brighter than display white before the tone curve" at any exposure.
 *
 * LDR (no `hdr`, or the half-float fallback): the same chain runs over the 8-bit display-referred
 * frame (drawn offscreen for it). Nothing there exceeds 1, so a threshold ≥ 1 blooms nothing: use
 * a lower one (e.g. 0.8) for a display-referred glow. The mip levels are RGBA16F when the GPU can
 * render to half floats, RGBA8 otherwise.
 */

/** Defaults of `bloom: true` (and of the keys an object leaves out). */
export const BLOOM_DEFAULTS = Object.freeze({ enabled: true, threshold: 1, knee: 0.5, intensity: 0.3, radius: 1, levels: 6 });
/** The most mip levels the chain draws. */
export const BLOOM_MAX_LEVELS = 8;

/**
 * The bloom settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.bloom` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ bloom })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const BLOOM_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Draw the bloom (false keeps the values for later)." },
    { key: "threshold", type: "number", min: 0, step: 0.05, default: 1, description: "Exposed scene-linear brightness where bloom starts (1: display white; LDR frames need < 1)." },
    { key: "knee", type: "number", min: 0, step: 0.05, default: 0.5, description: "Width of the soft transition below the threshold (0: a hard cut)." },
    { key: "intensity", type: "number", min: 0, max: 4, step: 0.05, default: 0.3, description: "Share of the thresholded light spread over the frame." },
    { key: "radius", type: "number", min: 0.25, max: 4, step: 0.25, default: 1, description: "Upsample tent radius in texels of each level (larger: softer, wider)." },
    { key: "levels", type: "number", min: 1, max: BLOOM_MAX_LEVELS, step: 1, default: 6, description: "Mip levels of the chain (each one doubles the reach)." },
].map(field => Object.freeze(field)));

const KEYS = BLOOM_FIELDS.map(field => field.key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);

/**
 * Checks a bloom value: `undefined`, `null`, `false`, `true` or an object of BLOOM_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.bloom`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateBloom(value, path) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || typeof value === "boolean") return { errors, warnings };
    if (!isObject(value)) {
        errors.push({ path, message: "expected true, false or { threshold, knee, intensity, radius, levels }" });
        return { errors, warnings };
    }
    const bloom = /** @type {Record<string, unknown>} */ (value);
    for (const key of Object.keys(bloom)) if (!KEYS.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    if ("enabled" in bloom && typeof bloom.enabled !== "boolean") errors.push({ path: `${path}.enabled`, message: "expected true or false" });
    for (const key of ["threshold", "knee", "intensity"])
        if (key in bloom && !(finite(bloom[key]) && /** @type {number} */ (bloom[key]) >= 0)) errors.push({ path: `${path}.${key}`, message: "expected a finite number ≥ 0" });
    if ("radius" in bloom && !(finite(bloom.radius) && /** @type {number} */ (bloom.radius) > 0)) errors.push({ path: `${path}.radius`, message: "expected a finite number > 0" });
    if ("levels" in bloom && !(Number.isInteger(bloom.levels) && /** @type {number} */ (bloom.levels) >= 1 && /** @type {number} */ (bloom.levels) <= BLOOM_MAX_LEVELS))
        errors.push({ path: `${path}.levels`, message: `expected an integer from 1 to ${BLOOM_MAX_LEVELS}` });
    return { errors, warnings };
}

/**
 * A bloom value as the renderer keeps it: null for `undefined` / `null` / `false`, the defaults
 * for `true`, the defaults overlaid with an object's keys otherwise (a fresh object).
 * @param {unknown} value
 * @returns {BloomSettings|null}
 * @throws {TypeError} When the value is invalid (see ValidateBloom).
 */
export function ResolveBloom(value) {
    if (value === undefined || value === null || value === false) return null;
    const { errors } = ValidateBloom(value, "bloom");
    if (errors.length) throw new TypeError(`Invalid bloom: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
    if (value === true) return { ...BLOOM_DEFAULTS };
    const settings = { ...BLOOM_DEFAULTS };
    for (const key of KEYS) if (key in /** @type {object} */ (value)) settings[key] = value[key];
    return settings;
}

/**
 * Sizes of the chain's levels for a frame (half resolution first), at most `levels`, none under 2 pixels.
 * @param {number} width
 * @param {number} height
 * @param {number} levels
 * @returns {[number, number][]}
 */
export function BloomLevelSizes(width, height, levels) {
    /** @type {[number, number][]} */
    const sizes = [];
    let w = Math.max(1, width), h = Math.max(1, height);
    for (let level = 0; level < levels; level++) {
        w = Math.max(1, Math.floor(w / 2)); h = Math.max(1, Math.floor(h / 2));
        if (level > 0 && (w < 2 || h < 2)) break;
        sizes.push([w, h]);
    }
    return sizes;
}

/**
 * The soft threshold of the prefilter, on the CPU (the GLSL `gfBloomPrefilter` does the same per
 * pixel): the factor a colour whose brightest channel is `brightness` is multiplied by.
 * @param {number} brightness
 * @param {number} threshold
 * @param {number} knee
 * @returns {number}
 */
export function BloomThresholdWeight(brightness, threshold, knee) {
    const soft = Math.min(Math.max(brightness - threshold + knee, 0), 2 * knee);
    const curve = knee > 0 ? soft * soft / (4 * knee + 1e-5) : 0;
    return Math.max(curve, brightness - threshold) / Math.max(brightness, 1e-4);
}

const HEADER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
out vec4 outColor;
`;

/**
 * The downsample fragment: the 13-tap filter of Jimenez 2014. `prefilter`: Karis average of the
 * five 2×2 groups and the soft threshold (`uThreshold`: threshold, threshold − knee, 2·knee,
 * 1 / (4·knee)), for the first level.
 */
export function BloomDownsampleFragment(prefilter = false) {
    return `${HEADER}${prefilter ? "uniform vec4 uThreshold;\n" : ""}
vec3 gfTap(vec2 offset) { return texture(uSource, vUv + offset * uTexel).rgb; }
${prefilter ? `float gfKaris(vec3 c) { return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))); }
vec3 gfBloomPrefilter(vec3 c) {
    float brightness = max(c.r, max(c.g, c.b));
    float soft = clamp(brightness - uThreshold.y, 0.0, uThreshold.z);
    soft = soft * soft * uThreshold.w;
    return c * (max(soft, brightness - uThreshold.x) / max(brightness, 1e-4));
}
` : ""}void main() {
    vec3 a = gfTap(vec2(-2.0, 2.0)), b = gfTap(vec2(0.0, 2.0)), c = gfTap(vec2(2.0, 2.0));
    vec3 d = gfTap(vec2(-2.0, 0.0)), e = gfTap(vec2(0.0, 0.0)), f = gfTap(vec2(2.0, 0.0));
    vec3 g = gfTap(vec2(-2.0, -2.0)), h = gfTap(vec2(0.0, -2.0)), i = gfTap(vec2(2.0, -2.0));
    vec3 j = gfTap(vec2(-1.0, 1.0)), k = gfTap(vec2(1.0, 1.0)), l = gfTap(vec2(-1.0, -1.0)), m = gfTap(vec2(1.0, -1.0));
${prefilter ? `    vec3 g0 = (j + k + l + m) * 0.25, g1 = (a + b + d + e) * 0.25, g2 = (b + c + e + f) * 0.25;
    vec3 g3 = (d + e + g + h) * 0.25, g4 = (e + f + h + i) * 0.25;
    float w0 = 0.5 * gfKaris(g0), w1 = 0.125 * gfKaris(g1), w2 = 0.125 * gfKaris(g2), w3 = 0.125 * gfKaris(g3), w4 = 0.125 * gfKaris(g4);
    vec3 color = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
    // Clamped to the largest half float: an overflowed texel would smear over the whole chain.
    outColor = vec4(gfBloomPrefilter(min(color, vec3(65504.0))), 1.0);` : `    vec3 color = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
    outColor = vec4(color, 1.0);`}
}`;
}

/** The upsample fragment: a 3×3 tent of `uRadius` texels, times `uScale` (drawn with additive blending). */
export const BLOOM_UPSAMPLE_FRAGMENT = `${HEADER}uniform float uRadius;
uniform float uScale;
void main() {
    vec2 o = uTexel * uRadius;
    vec3 sum = texture(uSource, vUv).rgb * 4.0;
    sum += (texture(uSource, vUv + vec2(-o.x, 0.0)).rgb + texture(uSource, vUv + vec2(o.x, 0.0)).rgb
          + texture(uSource, vUv + vec2(0.0, -o.y)).rgb + texture(uSource, vUv + vec2(0.0, o.y)).rgb) * 2.0;
    sum += texture(uSource, vUv - o).rgb + texture(uSource, vUv + o).rgb
         + texture(uSource, vUv + vec2(o.x, -o.y)).rgb + texture(uSource, vUv + vec2(-o.x, o.y)).rgb;
    outColor = vec4(sum * (uScale / 16.0), 0.0);
}`;

/** The composite fragment: level 0 (bilinear), times `uScale` = intensity / levels (drawn with additive blending, alpha kept). */
export const BLOOM_COMPOSITE_FRAGMENT = `${HEADER}uniform float uScale;
void main() {
    outColor = vec4(texture(uSource, vUv).rgb * uScale, 0.0);
}`;

/**
 * A bloom as the renderer keeps it (`ResolveBloom`, `renderer.bloom`).
 * @typedef {Object} BloomSettings
 * @property {boolean} enabled - Draw the bloom (false keeps the values for later).
 * @property {number} threshold - Exposed scene-linear brightness where bloom starts (1: display white; LDR frames need < 1).
 * @property {number} knee - Width of the soft transition below the threshold (0: a hard cut).
 * @property {number} intensity - Share of the thresholded light spread over the frame.
 * @property {number} radius - Upsample tent radius in texels of each level.
 * @property {number} levels - Mip levels of the chain, 1 to BLOOM_MAX_LEVELS.
 */
