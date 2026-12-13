/**
 * H6 FXAA: a port of FXAA 3.11 "quality" (12 search steps), run over the finished
 * display-referred frame as the last pass to the canvas (`WebGL3DRenderer({ aa: "fxaa" })`).
 */
/** FXAA 3.11 tuning: sub-pixel removal, local contrast threshold, darkness threshold. */
export const FXAA_DEFAULTS: Readonly<{ subpix: 0.75; edgeThreshold: 0.166; edgeThresholdMin: 0.0833 }>;
/** The FXAA fragment (`uSource`, `uTexel` = 1 / size, `uFxaa` = subpix, edgeThreshold, edgeThresholdMin). */
export const FXAA_FRAGMENT: string;
