// @ts-check
import { ResolveFields, ValidateFields } from "./PostSettings.js";
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

/**
 * AAA-08 per-pixel motion blur (opt-in, WebGL only): a reconstruction filter over the AAA-07
 * velocity buffer (McGuire, Hennessy, Bukowski, Osman, "A Reconstruction Filter for Plausible
 * Motion Blur", I3D 2012), in the scene's colour space after the TAA resolve and depth of field,
 * before the lens flare, bloom and the output transform.
 *
 * - **Velocity**: the TAA velocity target (camera motion from the reprojected depth, and the meshes
 *   that moved drawn again with their previous state: world matrices, GPU and CPU skins, morphs,
 *   instances, wind; see Post/Taa.js). With TAA on it is the TAA frame's own; without TAA the same
 *   pass runs for motion blur alone, without the jitter.
 * - **Blur vector** of a pixel: its motion over the frame in pixels × `shutterAngle` / 360 (the
 *   share of the frame the shutter is open: 180° = half the frame, the film default), centred on
 *   the frame's time, clamped to `maxBlur` pixels of half-length.
 * - **Tile max / neighbour max**: the largest blur vector of each `maxBlur`-pixel tile (two
 *   separable passes), then the largest of each tile's 3×3 neighbourhood: the dominant motion that
 *   can reach a pixel, so a moving object blurs over the still background around it.
 * - **Reconstruction** (full resolution): `samples` taps along the neighbourhood's vector with a
 *   per-pixel jitter (every other tap along the pixel's own vector when it moves: Jimenez 2014);
 *   each tap is weighted by McGuire's three cases (a blurry tap in front, the
 *   pixel itself blurred over what is behind it, both blurry: cylinders) with a soft depth compare,
 *   so foreground and background blur over one another correctly. A tile without motion (and so a
 *   still image) returns the pixel unchanged.
 *
 * A camera cut (`ResetTaaHistory()`, another camera object, another size) starts the velocity over:
 * the first frame after it has no camera motion.
 */

/** Defaults of `motionBlur: true` (and of the keys an object leaves out). */
export const MOTION_BLUR_DEFAULTS = Object.freeze({ enabled: true, shutterAngle: 180, samples: 12, maxBlur: 24 });
/** Bounds of `samples` and `maxBlur`. */
export const MOTION_BLUR_MIN_SAMPLES = 4;
export const MOTION_BLUR_MAX_SAMPLES = 32;
export const MOTION_BLUR_MAX_RADIUS = 64;

/**
 * The motion-blur settings in the `SceneComponents` field format: the sub-fields of
 * `settings.render.motionBlur` and of `WebGL3DRenderer({ motionBlur })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const MOTION_BLUR_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Draw the motion blur (false keeps the values for later)." },
    { key: "shutterAngle", type: "number", min: 0, max: 360, step: 15, default: 180, unit: "°", description: "Share of the frame the shutter is open, as a film camera's shutter angle (180: half the frame; 360: the whole frame)." },
    { key: "samples", type: "number", min: MOTION_BLUR_MIN_SAMPLES, max: MOTION_BLUR_MAX_SAMPLES, step: 1, integer: true, default: 12, description: "Taps along the motion per pixel." },
    { key: "maxBlur", type: "number", min: 1, max: MOTION_BLUR_MAX_RADIUS, step: 1, default: 24, unit: "px", description: "Longest blur, in pixels each side of a pixel (also the tile size of the neighbour search)." },
].map(field => Object.freeze(field)));

const SHAPE = "{ enabled, shutterAngle, samples, maxBlur }";

/**
 * Checks a motion-blur value: `undefined`, `null`, `false`, `true` or an object of MOTION_BLUR_FIELDS keys.
 * @param {unknown} value
 * @param {string} path
 */
export function ValidateMotionBlur(value, path) {
    return ValidateFields(MOTION_BLUR_FIELDS, value, path, SHAPE);
}

/**
 * A motion-blur value as the renderer keeps it: null when off, else the defaults overlaid with an object's keys.
 * @param {unknown} value
 * @returns {MotionBlurSettings|null}
 */
export function ResolveMotionBlur(value) {
    return ResolveFields(MOTION_BLUR_FIELDS, MOTION_BLUR_DEFAULTS, value, "motionBlur", SHAPE);
}

/**
 * The blur half-vector of a pixel (pixels), on the CPU (the GLSL `gfMbVelocity` does the same):
 * its motion over the frame × shutterAngle / 360 / 2, clamped to `maxBlur`.
 * @param {number[]} motion - Pixels the surface moved since the previous frame [x, y].
 * @param {Pick<MotionBlurSettings, "shutterAngle"|"maxBlur">} settings
 * @returns {number[]}
 */
export function MotionBlurVector(motion, { shutterAngle, maxBlur }) {
    const scale = 0.5 * shutterAngle / 360;
    const x = motion[0] * scale, y = motion[1] * scale, length = Math.hypot(x, y);
    return length > maxBlur ? [x * maxBlur / length, y * maxBlur / length] : [x, y];
}

/** The tile size of a maxBlur (pixels). @param {number} maxBlur */
export function MotionBlurTile(maxBlur) {
    return Math.max(4, Math.min(MOTION_BLUR_MAX_RADIUS, Math.ceil(maxBlur)));
}

const HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 outColor;
`;

/** The blur half-vector of a texel of the velocity target (see MotionBlurVector). */
const VELOCITY_GLSL = `uniform sampler2D uMbVelocity;
uniform vec4 uMbScale;   // x: 0.5 · shutterAngle / 360, y: maxBlur (px), z: tile size (px), w: samples
vec2 gfMbVelocity(ivec2 p) {
    vec2 v = texelFetch(uMbVelocity, p, 0).xy * vec2(textureSize(uMbVelocity, 0)) * uMbScale.x;
    float l = length(v);
    return l > uMbScale.y ? v * (uMbScale.y / l) : v;
}
`;

/** Tile max, first pass: the longest blur vector of `tile` pixels along x (from the velocity target). */
export const MOTION_BLUR_TILE_X_FRAGMENT = `${HEADER}${VELOCITY_GLSL}
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uMbVelocity, 0);
    int tile = int(uMbScale.z);
    vec2 best = vec2(0.0);
    float longest = -1.0;
    for (int i = 0; i < ${MOTION_BLUR_MAX_RADIUS}; i++) {
        if (i >= tile) break;
        int x = p.x * tile + i;
        if (x >= size.x) break;
        vec2 v = gfMbVelocity(ivec2(x, p.y));
        float l = dot(v, v);
        if (l > longest) { longest = l; best = v; }
    }
    outColor = vec4(best, 0.0, 1.0);
}`;

/** Tile max, second pass: the longest of `tile` rows of the first pass. */
export const MOTION_BLUR_TILE_Y_FRAGMENT = `${HEADER}uniform sampler2D uMbTiles;
uniform vec4 uMbScale;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uMbTiles, 0);
    int tile = int(uMbScale.z);
    vec2 best = vec2(0.0);
    float longest = -1.0;
    for (int i = 0; i < ${MOTION_BLUR_MAX_RADIUS}; i++) {
        if (i >= tile) break;
        int y = p.y * tile + i;
        if (y >= size.y) break;
        vec2 v = texelFetch(uMbTiles, ivec2(p.x, y), 0).xy;
        float l = dot(v, v);
        if (l > longest) { longest = l; best = v; }
    }
    outColor = vec4(best, 0.0, 1.0);
}`;

/**
 * Neighbour max: the longest tile vector of the 3×3 tiles around (a diagonal neighbour only when
 * its vector points at this tile, as in McGuire 2012's errata: a corner tile moving away cannot blur into it).
 */
export const MOTION_BLUR_NEIGHBOR_FRAGMENT = `${HEADER}uniform sampler2D uMbTiles;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uMbTiles, 0);
    vec2 best = vec2(0.0);
    float longest = -1.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        ivec2 q = p + ivec2(x, y);
        if (any(lessThan(q, ivec2(0))) || any(greaterThanEqual(q, size))) continue;
        vec2 v = texelFetch(uMbTiles, q, 0).xy;
        if (x != 0 && y != 0) {
            // A diagonal tile counts when it moves towards this one (either way along its vector).
            vec2 toward = normalize(vec2(-x, -y));
            float l = length(v);
            if (l > 0.0 && abs(dot(v / l, toward)) < 0.7) continue;
        }
        float l = dot(v, v);
        if (l > longest) { longest = l; best = v; }
    }
    outColor = vec4(best, 0.0, 1.0);
}`;

/** The reconstruction (McGuire 2012) at full resolution. */
export const MOTION_BLUR_FRAGMENT = `${HEADER}${VELOCITY_GLSL}uniform sampler2D uMbColor;
uniform sampler2D uMbNeighbor;
uniform sampler2D uMbDepth;
uniform vec4 uMbDepthParams;   // the inverse projection's z and w rows: x [2][2], y [3][2], z [2][3], w [3][3]
float gfMbDepth(ivec2 p) {
    float z = texelFetch(uMbDepth, p, 0).r * 2.0 - 1.0;
    return abs((uMbDepthParams.x * z + uMbDepthParams.y) / (uMbDepthParams.z * z + uMbDepthParams.w));
}
// 1 when a is in front of b (positive view distances), fading over a soft extent.
float gfMbFront(float a, float b, float extent) { return clamp(1.0 - (a - b) / extent, 0.0, 1.0); }
float gfMbCone(float distance, float speed) { return clamp(1.0 - distance / speed, 0.0, 1.0); }
float gfMbCylinder(float distance, float speed) { return 1.0 - smoothstep(0.95 * speed, 1.05 * speed, distance); }
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uMbColor, 0);
    vec4 center = texelFetch(uMbColor, p, 0);
    int tile = int(uMbScale.z);
    vec2 vN = texelFetch(uMbNeighbor, p / tile, 0).xy;
    float lengthN = length(vN);
    if (lengthN < 0.5) { outColor = center; return; }
    vec2 vX = gfMbVelocity(p);
    float speedX = max(length(vX), 0.5);
    float zX = gfMbDepth(p);
    float extent = max(0.02 * zX, 0.01);
    int samples = int(uMbScale.w);
    // Interleaved gradient noise: the taps' offset along the vector, per pixel.
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    float weight = 1.0 / speedX;
    vec3 sum = center.rgb * weight;
    for (int i = 0; i < ${MOTION_BLUR_MAX_SAMPLES}; i++) {
        if (i >= samples) break;
        float t = mix(-1.0, 1.0, (float(i) + jitter + 1.0) / float(samples + 1));
        // Every other tap along the pixel's own motion when it has one (Jimenez 2014): where the
        // pixel moves another way than its neighbourhood's dominant motion, it still blurs along
        // its own (no tile-shaped smear of the neighbourhood's direction over it).
        vec2 offset = ((i & 1) == 1 && speedX > 1.0 ? vX : vN) * t;
        ivec2 q = clamp(p + ivec2(floor(offset + 0.5)), ivec2(0), size - 1);
        float distance = length(vec2(q - p));
        float zY = gfMbDepth(q);
        float speedY = max(length(gfMbVelocity(q)), 0.5);
        float front = gfMbFront(zY, zX, extent), back = gfMbFront(zX, zY, extent);
        float w = front * gfMbCone(distance, speedY) + back * gfMbCone(distance, speedX)
            + gfMbCylinder(distance, speedY) * gfMbCylinder(distance, speedX) * 2.0;
        weight += w;
        sum += texelFetch(uMbColor, q, 0).rgb * w;
    }
    outColor = vec4(sum / weight, center.a);
}`;

/**
 * Motion-blur settings as the renderer keeps them (`ResolveMotionBlur`, `renderer.motionBlur`).
 * @typedef {Object} MotionBlurSettings
 * @property {boolean} enabled - Draw the motion blur.
 * @property {number} shutterAngle - Share of the frame the shutter is open, in degrees (0..360).
 * @property {number} samples - Taps along the motion per pixel (4..32).
 * @property {number} maxBlur - Longest blur in pixels each side (1..64), also the tile size.
 */
