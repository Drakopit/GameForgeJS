/**
 * Packs a grade into the 16 floats of the `uGrade` uniform.
 * @param {ColorGrading|Object} grading
 * @param {Float32Array} out - 16 numbers.
 * @param {number} [lutSize=0]
 * @returns {Float32Array} out
 */
export function PackGrading(grading: ColorGrading | any, out: Float32Array, lutSize?: number): Float32Array;
/**
 * Colour grading: an opt-in final pass over the rendered 3D frame (`scene.grading`).
 *
 * When a scene has an enabled ColorGrading, the renderer draws the frame into an offscreen target
 * (multisampled when the canvas is antialiased, so edges stay smooth), then one full-screen
 * triangle grades it onto the canvas: exposure and tint, lift / gamma / gain, saturation,
 * contrast, an optional vignette and an optional colour lookup table (LUT). It only ever touches
 * the WebGL canvas it renders to: a UI drawn on another canvas (or in the DOM) is never graded.
 * A scene without grading renders exactly as before (no offscreen target, no extra pass).
 *
 * LUT images are strips of `size` squares of `size` x `size` pixels (red across a square, green
 * down, blue across the squares), e.g. 256 x 16 for size 16; the identity strip leaves colours
 * unchanged.
 */
export const GRADING_VERTEX: "#version 300 es\nprecision highp float;\nout vec2 vUv;\nvoid main() {\n    vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));\n    vUv = corner;\n    gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);\n}";
/**
 * The grading fragment shader. uGrade[0]: exposure, contrast, saturation, vignette;
 * [1] rgb tint; [2] x lift, y gamma, z gain, w LUT strength; [3] x LUT size.
 *
 * `input` replaces how the frame is read (default: `uSceneColor`, an RGBA8 target). The HDR path
 * passes the output transform's (see OutputTransform.js), which fuses tone map and grading in
 * one pass; without it the source is exactly the grading shader of the LDR path.
 * @param {{lut?: boolean, input?: {declarations: string, read: string}|null}} [options]
 * @returns {string}
 */
export function GradingFragment({ lut, input }?: {
    lut?: boolean;
    input?: {
        declarations: string;
        read: string;
    } | null;
}): string;
/**
 * A grade for `scene.grading`. Plain data, updated in place by an Environment (profile `grading`).
 */
export class ColorGrading {
    /**
     * @param {Object} [options]
     * @param {boolean} [options.enabled=true]
     * @param {number} [options.exposure=1] - Colour multiplier.
     * @param {number[]} [options.tint] - RGB multiplier (default white).
     * @param {number} [options.contrast=1] - Around mid grey; 1 leaves contrast unchanged.
     * @param {number} [options.saturation=1] - 0 grey, 1 unchanged.
     * @param {number} [options.lift=0] - Raises (positive) or crushes (negative) the shadows.
     * @param {number} [options.gamma=1] - Mid tones: above 1 brighter.
     * @param {number} [options.gain=1] - Highlights multiplier.
     * @param {number} [options.vignette=0] - Darkening towards the corners, 0..1.
     * @param {any} [options.lut=null] - LUT strip image (or resources.json name); null for none.
     * @param {number} [options.lutStrength=1] - 0..1.
     */
    constructor({ enabled, exposure, tint, contrast, saturation, lift, gamma, gain, vignette, lut, lutStrength }?: {
        enabled?: boolean;
        exposure?: number;
        tint?: number[];
        contrast?: number;
        saturation?: number;
        lift?: number;
        gamma?: number;
        gain?: number;
        vignette?: number;
        lut?: any;
        lutStrength?: number;
    });
    isColorGrading: boolean;
    enabled: boolean;
    exposure: number;
    tint: number[];
    contrast: number;
    saturation: number;
    lift: number;
    gamma: number;
    gain: number;
    vignette: number;
    lut: any;
    lutStrength: number;
}
