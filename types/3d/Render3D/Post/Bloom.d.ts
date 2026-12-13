/**
 * H5 bloom (opt-in): a dual-filter mip chain (Jimenez 2014) over the scene colour, after the
 * transparent meshes and before the output transform: a Karis-averaged 13-tap prefilter with a
 * soft threshold, 13-tap downsamples, 3×3 tent upsamples, and `scene += intensity · level0 / levels`.
 * The threshold compares exposed scene-linear values. Without HDR the chain runs over the 8-bit
 * display-referred frame, where only a threshold below 1 blooms.
 */
export type BloomSettings = {
    /** Draw the bloom (false keeps the values for later). */
    enabled: boolean;
    /** Exposed scene-linear brightness where bloom starts (1: display white; LDR frames need < 1). */
    threshold: number;
    /** Width of the soft transition below the threshold (0: a hard cut). */
    knee: number;
    /** Share of the thresholded light spread over the frame. */
    intensity: number;
    /** Upsample tent radius in texels of each level. */
    radius: number;
    /** Mip levels of the chain, 1 to BLOOM_MAX_LEVELS. */
    levels: number;
};
/** Defaults of `bloom: true` (and of the keys an object leaves out). */
export const BLOOM_DEFAULTS: Readonly<{ enabled: true; threshold: 1; knee: 0.5; intensity: 0.3; radius: 1; levels: 6 }>;
/** The most mip levels the chain draws. */
export const BLOOM_MAX_LEVELS: 8;
/** The bloom settings in the `SceneComponents` field format: the sub-fields of `settings.render.bloom`. */
export const BLOOM_FIELDS: readonly Readonly<import("../Scene/SceneRenderSettings.js").SchemaField>[];
/** Checks a bloom value (`undefined`, `null`, a boolean or an object of BLOOM_FIELDS keys). Never throws. */
export function ValidateBloom(value: unknown, path: string): {
    errors: { path: string; message: string }[];
    warnings: { path: string; message: string }[];
};
/** A bloom value as the renderer keeps it: null when off, the defaults overlaid with an object's keys otherwise. Throws a TypeError when invalid. */
export function ResolveBloom(value: unknown): BloomSettings | null;
/** Sizes of the chain's levels for a frame (half resolution first), at most `levels`, none under 2 pixels. */
export function BloomLevelSizes(width: number, height: number, levels: number): [number, number][];
/** The prefilter's soft threshold on the CPU: the factor a colour whose brightest channel is `brightness` is multiplied by. */
export function BloomThresholdWeight(brightness: number, threshold: number, knee: number): number;
/** The downsample fragment (13 taps); `prefilter`: Karis average and soft threshold, for the first level. */
export function BloomDownsampleFragment(prefilter?: boolean): string;
/** The upsample fragment: a 3×3 tent of `uRadius` texels, times `uScale`. */
export const BLOOM_UPSAMPLE_FRAGMENT: string;
/** The composite fragment: level 0 (bilinear) times `uScale` = intensity / levels. */
export const BLOOM_COMPOSITE_FRAGMENT: string;
