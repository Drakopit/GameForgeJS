// @ts-check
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

export const GRADING_VERTEX = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
    vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    vUv = corner;
    gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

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
export const GradingFragment = ({ lut = false, input = null } = {}) => `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
${input ? input.declarations : "uniform sampler2D uSceneColor;"}
uniform vec4 uGrade[4];
${lut ? "uniform sampler2D uGradeLut;" : ""}
${lut ? `vec3 gfLut(vec3 c) {
    float size = uGrade[3].x;
    float blue = c.b * (size - 1.0);
    float slice = floor(blue);
    vec2 texel = vec2(1.0 / (size * size), 1.0 / size);
    vec2 uv = vec2(c.r * (size - 1.0) + 0.5, c.g * (size - 1.0) + 0.5) * texel;
    vec3 a = texture(uGradeLut, uv + vec2(slice / size, 0.0)).rgb;
    vec3 b = texture(uGradeLut, uv + vec2(min(slice + 1.0, size - 1.0) / size, 0.0)).rgb;
    return mix(a, b, blue - slice);
}` : ""}
void main() {
    vec4 scene = ${input ? input.read : "texture(uSceneColor, vUv)"};
    vec3 c = scene.rgb * uGrade[0].x * uGrade[1].rgb;
    c = uGrade[2].z * (c + uGrade[2].x * (1.0 - c));
    c = pow(max(c, vec3(0.0)), vec3(1.0 / max(uGrade[2].y, 0.01)));
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(luma), c, uGrade[0].z);
    c = (c - 0.5) * uGrade[0].y + 0.5;
    if (uGrade[0].w > 0.0) {
        vec2 q = vUv - 0.5;
        c *= 1.0 - uGrade[0].w * smoothstep(0.25, 0.75, length(q) * 1.2);
    }
    c = clamp(c, 0.0, 1.0);
${lut ? "    c = mix(c, gfLut(c), uGrade[2].w);" : ""}
    outColor = vec4(c, scene.a);
}`;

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
    constructor({ enabled = true, exposure = 1, tint = [1, 1, 1], contrast = 1, saturation = 1, lift = 0, gamma = 1, gain = 1, vignette = 0, lut = null, lutStrength = 1 } = {}) {
        this.isColorGrading = true;
        this.enabled = enabled;
        this.exposure = exposure;
        this.tint = [...tint];
        this.contrast = contrast;
        this.saturation = saturation;
        this.lift = lift;
        this.gamma = gamma;
        this.gain = gain;
        this.vignette = vignette;
        this.lut = lut;
        this.lutStrength = lutStrength;
    }
}

/**
 * Packs a grade into the 16 floats of the `uGrade` uniform.
 * @param {ColorGrading|Object} grading
 * @param {Float32Array} out - 16 numbers.
 * @param {number} [lutSize=0]
 * @returns {Float32Array} out
 */
export function PackGrading(grading, out, lutSize = 0) {
    const g = /** @type {any} */ (grading), tint = g.tint ?? [1, 1, 1];
    out[0] = g.exposure ?? 1; out[1] = g.contrast ?? 1; out[2] = g.saturation ?? 1; out[3] = g.vignette ?? 0;
    out[4] = tint[0]; out[5] = tint[1]; out[6] = tint[2]; out[7] = 1;
    out[8] = g.lift ?? 0; out[9] = g.gamma ?? 1; out[10] = g.gain ?? 1; out[11] = g.lutStrength ?? 1;
    out[12] = lutSize; out[13] = 0; out[14] = 0; out[15] = 0;
    return out;
}
