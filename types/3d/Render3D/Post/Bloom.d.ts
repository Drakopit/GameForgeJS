/**
 * Checks a bloom value: `undefined`, `null`, `false`, `true` or an object of BLOOM_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths (e.g. `settings.render.bloom`).
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateBloom(value: unknown, path: string): {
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
 * A bloom value as the renderer keeps it: null for `undefined` / `null` / `false`, the defaults
 * for `true`, the defaults overlaid with an object's keys otherwise (a fresh object).
 * @param {unknown} value
 * @returns {BloomSettings|null}
 * @throws {TypeError} When the value is invalid (see ValidateBloom).
 */
export function ResolveBloom(value: unknown): BloomSettings | null;
/**
 * Sizes of the chain's levels for a frame (half resolution first), at most `levels`, none under 2 pixels.
 * @param {number} width
 * @param {number} height
 * @param {number} levels
 * @returns {[number, number][]}
 */
export function BloomLevelSizes(width: number, height: number, levels: number): [number, number][];
/**
 * The soft threshold of the prefilter, on the CPU (the GLSL `gfBloomPrefilter` does the same per
 * pixel): the factor a colour whose brightest channel is `brightness` is multiplied by.
 * @param {number} brightness
 * @param {number} threshold
 * @param {number} knee
 * @returns {number}
 */
export function BloomThresholdWeight(brightness: number, threshold: number, knee: number): number;
/**
 * The downsample fragment: the 13-tap filter of Jimenez 2014. `prefilter`: Karis average of the
 * five 2×2 groups and the soft threshold (`uThreshold`: threshold, threshold − knee, 2·knee,
 * 1 / (4·knee)), for the first level.
 */
export function BloomDownsampleFragment(prefilter?: boolean): string;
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
export const BLOOM_DEFAULTS: Readonly<{
    enabled: true;
    threshold: 1;
    knee: 0.5;
    intensity: 0.3;
    radius: 1;
    levels: 6;
}>;
/** The most mip levels the chain draws. */
export const BLOOM_MAX_LEVELS: 8;
/**
 * The bloom settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.bloom` (see `SceneRenderSettings`) and of `WebGL3DRenderer({ bloom })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const BLOOM_FIELDS: readonly Readonly<SchemaField>[];
/** The upsample fragment: a 3×3 tent of `uRadius` texels, times `uScale` (drawn with additive blending). */
export const BLOOM_UPSAMPLE_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nuniform sampler2D uSource;\nuniform vec2 uTexel;\nout vec4 outColor;\nuniform float uRadius;\nuniform float uScale;\nvoid main() {\n    vec2 o = uTexel * uRadius;\n    vec3 sum = texture(uSource, vUv).rgb * 4.0;\n    sum += (texture(uSource, vUv + vec2(-o.x, 0.0)).rgb + texture(uSource, vUv + vec2(o.x, 0.0)).rgb\n          + texture(uSource, vUv + vec2(0.0, -o.y)).rgb + texture(uSource, vUv + vec2(0.0, o.y)).rgb) * 2.0;\n    sum += texture(uSource, vUv - o).rgb + texture(uSource, vUv + o).rgb\n         + texture(uSource, vUv + vec2(o.x, -o.y)).rgb + texture(uSource, vUv + vec2(-o.x, o.y)).rgb;\n    outColor = vec4(sum * (uScale / 16.0), 0.0);\n}";
/** The composite fragment: level 0 (bilinear), times `uScale` = intensity / levels (drawn with additive blending, alpha kept). */
export const BLOOM_COMPOSITE_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nuniform sampler2D uSource;\nuniform vec2 uTexel;\nout vec4 outColor;\nuniform float uScale;\nvoid main() {\n    outColor = vec4(texture(uSource, vUv).rgb * uScale, 0.0);\n}";
/**
 * A bloom as the renderer keeps it (`ResolveBloom`, `renderer.bloom`).
 */
export type BloomSettings = {
    /**
     * - Draw the bloom (false keeps the values for later).
     */
    enabled: boolean;
    /**
     * - Exposed scene-linear brightness where bloom starts (1: display white; LDR frames need < 1).
     */
    threshold: number;
    /**
     * - Width of the soft transition below the threshold (0: a hard cut).
     */
    knee: number;
    /**
     * - Share of the thresholded light spread over the frame.
     */
    intensity: number;
    /**
     * - Upsample tent radius in texels of each level.
     */
    radius: number;
    /**
     * - Mip levels of the chain, 1 to BLOOM_MAX_LEVELS.
     */
    levels: number;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
