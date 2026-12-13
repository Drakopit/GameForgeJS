/** An `outputTransform` of the HDR resolve (see WebGL3DRenderer). */
export type OutputTransform = "none" | "aces-fit-gamma22" | "aces-fit-srgb";
/** The accepted `outputTransform` values. */
export const OUTPUT_TRANSFORMS: readonly OutputTransform[];
/**
 * The GLSL defines of a transform (throws a TypeError on an unknown name): GF_OUTPUT_ACES_FIT
 * selects the curve, GF_OUTPUT_SRGB / GF_OUTPUT_GAMMA22 the encode.
 */
export function OutputTransformDefines(transform: string): readonly string[];
/** Declarations and functions of the transform: `uSceneHdr`, `uExposure` and `gfOutputTransform(hdr)`. */
export function OutputTransformChunk(transform: string): string;
/** The resolve fragment shader with a transform (no grading). */
export function OutputTransformFragment(transform: string): string;
/** The scene input of the fused tone map + grading pass (see `GradingFragment({ input })`). */
export function OutputTransformInput(transform: string): {
    declarations: string;
    read: string;
};
/** CPU reference of the ACES fit (one channel, unclamped). */
export function AcesFit(x: number): number;
/** CPU reference of the exact sRGB OETF, linear [0, 1] to encoded [0, 1]. */
export function SrgbOetf(c: number): number;
/** CPU reference of the whole transform for one channel: exposure, curve, clamp, encode. */
export function ApplyOutputTransform(value: number, transform: string, exposure?: number): number;
