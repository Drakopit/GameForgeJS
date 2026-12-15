/**
 * Checks a motion-blur value: `undefined`, `null`, `false`, `true` or an object of MOTION_BLUR_FIELDS keys.
 * @param {unknown} value
 * @param {string} path
 */
export function ValidateMotionBlur(value: unknown, path: string): {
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
 * A motion-blur value as the renderer keeps it: null when off, else the defaults overlaid with an object's keys.
 * @param {unknown} value
 * @returns {MotionBlurSettings|null}
 */
export function ResolveMotionBlur(value: unknown): MotionBlurSettings | null;
/**
 * The blur half-vector of a pixel (pixels), on the CPU (the GLSL `gfMbVelocity` does the same):
 * its motion over the frame × shutterAngle / 360 / 2, clamped to `maxBlur`.
 * @param {number[]} motion - Pixels the surface moved since the previous frame [x, y].
 * @param {Pick<MotionBlurSettings, "shutterAngle"|"maxBlur">} settings
 * @returns {number[]}
 */
export function MotionBlurVector(motion: number[], { shutterAngle, maxBlur }: Pick<MotionBlurSettings, "shutterAngle" | "maxBlur">): number[];
/** The tile size of a maxBlur (pixels). @param {number} maxBlur */
export function MotionBlurTile(maxBlur: number): number;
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
export const MOTION_BLUR_DEFAULTS: Readonly<{
    enabled: true;
    shutterAngle: 180;
    samples: 12;
    maxBlur: 24;
}>;
/** Bounds of `samples` and `maxBlur`. */
export const MOTION_BLUR_MIN_SAMPLES: 4;
export const MOTION_BLUR_MAX_SAMPLES: 32;
export const MOTION_BLUR_MAX_RADIUS: 64;
/**
 * The motion-blur settings in the `SceneComponents` field format: the sub-fields of
 * `settings.render.motionBlur` and of `WebGL3DRenderer({ motionBlur })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const MOTION_BLUR_FIELDS: readonly Readonly<SchemaField>[];
/** Tile max, first pass: the longest blur vector of `tile` pixels along x (from the velocity target). */
export const MOTION_BLUR_TILE_X_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nout vec4 outColor;\nuniform sampler2D uMbVelocity;\nuniform vec4 uMbScale;   // x: 0.5 · shutterAngle / 360, y: maxBlur (px), z: tile size (px), w: samples\nvec2 gfMbVelocity(ivec2 p) {\n    vec2 v = texelFetch(uMbVelocity, p, 0).xy * vec2(textureSize(uMbVelocity, 0)) * uMbScale.x;\n    float l = length(v);\n    return l > uMbScale.y ? v * (uMbScale.y / l) : v;\n}\n\nvoid main() {\n    ivec2 p = ivec2(gl_FragCoord.xy);\n    ivec2 size = textureSize(uMbVelocity, 0);\n    int tile = int(uMbScale.z);\n    vec2 best = vec2(0.0);\n    float longest = -1.0;\n    for (int i = 0; i < 64; i++) {\n        if (i >= tile) break;\n        int x = p.x * tile + i;\n        if (x >= size.x) break;\n        vec2 v = gfMbVelocity(ivec2(x, p.y));\n        float l = dot(v, v);\n        if (l > longest) { longest = l; best = v; }\n    }\n    outColor = vec4(best, 0.0, 1.0);\n}";
/** Tile max, second pass: the longest of `tile` rows of the first pass. */
export const MOTION_BLUR_TILE_Y_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nout vec4 outColor;\nuniform sampler2D uMbTiles;\nuniform vec4 uMbScale;\nvoid main() {\n    ivec2 p = ivec2(gl_FragCoord.xy);\n    ivec2 size = textureSize(uMbTiles, 0);\n    int tile = int(uMbScale.z);\n    vec2 best = vec2(0.0);\n    float longest = -1.0;\n    for (int i = 0; i < 64; i++) {\n        if (i >= tile) break;\n        int y = p.y * tile + i;\n        if (y >= size.y) break;\n        vec2 v = texelFetch(uMbTiles, ivec2(p.x, y), 0).xy;\n        float l = dot(v, v);\n        if (l > longest) { longest = l; best = v; }\n    }\n    outColor = vec4(best, 0.0, 1.0);\n}";
/**
 * Neighbour max: the longest tile vector of the 3×3 tiles around (a diagonal neighbour only when
 * its vector points at this tile, as in McGuire 2012's errata: a corner tile moving away cannot blur into it).
 */
export const MOTION_BLUR_NEIGHBOR_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nout vec4 outColor;\nuniform sampler2D uMbTiles;\nvoid main() {\n    ivec2 p = ivec2(gl_FragCoord.xy);\n    ivec2 size = textureSize(uMbTiles, 0);\n    vec2 best = vec2(0.0);\n    float longest = -1.0;\n    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {\n        ivec2 q = p + ivec2(x, y);\n        if (any(lessThan(q, ivec2(0))) || any(greaterThanEqual(q, size))) continue;\n        vec2 v = texelFetch(uMbTiles, q, 0).xy;\n        if (x != 0 && y != 0) {\n            // A diagonal tile counts when it moves towards this one (either way along its vector).\n            vec2 toward = normalize(vec2(-x, -y));\n            float l = length(v);\n            if (l > 0.0 && abs(dot(v / l, toward)) < 0.7) continue;\n        }\n        float l = dot(v, v);\n        if (l > longest) { longest = l; best = v; }\n    }\n    outColor = vec4(best, 0.0, 1.0);\n}";
/** The reconstruction (McGuire 2012) at full resolution. */
export const MOTION_BLUR_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nout vec4 outColor;\nuniform sampler2D uMbVelocity;\nuniform vec4 uMbScale;   // x: 0.5 · shutterAngle / 360, y: maxBlur (px), z: tile size (px), w: samples\nvec2 gfMbVelocity(ivec2 p) {\n    vec2 v = texelFetch(uMbVelocity, p, 0).xy * vec2(textureSize(uMbVelocity, 0)) * uMbScale.x;\n    float l = length(v);\n    return l > uMbScale.y ? v * (uMbScale.y / l) : v;\n}\nuniform sampler2D uMbColor;\nuniform sampler2D uMbNeighbor;\nuniform sampler2D uMbDepth;\nuniform vec4 uMbDepthParams;   // the inverse projection's z and w rows: x [2][2], y [3][2], z [2][3], w [3][3]\nfloat gfMbDepth(ivec2 p) {\n    float z = texelFetch(uMbDepth, p, 0).r * 2.0 - 1.0;\n    return abs((uMbDepthParams.x * z + uMbDepthParams.y) / (uMbDepthParams.z * z + uMbDepthParams.w));\n}\n// 1 when a is in front of b (positive view distances), fading over a soft extent.\nfloat gfMbFront(float a, float b, float extent) { return clamp(1.0 - (a - b) / extent, 0.0, 1.0); }\nfloat gfMbCone(float distance, float speed) { return clamp(1.0 - distance / speed, 0.0, 1.0); }\nfloat gfMbCylinder(float distance, float speed) { return 1.0 - smoothstep(0.95 * speed, 1.05 * speed, distance); }\nvoid main() {\n    ivec2 p = ivec2(gl_FragCoord.xy);\n    ivec2 size = textureSize(uMbColor, 0);\n    vec4 center = texelFetch(uMbColor, p, 0);\n    int tile = int(uMbScale.z);\n    vec2 vN = texelFetch(uMbNeighbor, p / tile, 0).xy;\n    float lengthN = length(vN);\n    if (lengthN < 0.5) { outColor = center; return; }\n    vec2 vX = gfMbVelocity(p);\n    float speedX = max(length(vX), 0.5);\n    float zX = gfMbDepth(p);\n    float extent = max(0.02 * zX, 0.01);\n    int samples = int(uMbScale.w);\n    // Interleaved gradient noise: the taps' offset along the vector, per pixel.\n    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;\n    float weight = 1.0 / speedX;\n    vec3 sum = center.rgb * weight;\n    for (int i = 0; i < 32; i++) {\n        if (i >= samples) break;\n        float t = mix(-1.0, 1.0, (float(i) + jitter + 1.0) / float(samples + 1));\n        // Every other tap along the pixel's own motion when it has one (Jimenez 2014): where the\n        // pixel moves another way than its neighbourhood's dominant motion, it still blurs along\n        // its own (no tile-shaped smear of the neighbourhood's direction over it).\n        vec2 offset = ((i & 1) == 1 && speedX > 1.0 ? vX : vN) * t;\n        ivec2 q = clamp(p + ivec2(floor(offset + 0.5)), ivec2(0), size - 1);\n        float distance = length(vec2(q - p));\n        float zY = gfMbDepth(q);\n        float speedY = max(length(gfMbVelocity(q)), 0.5);\n        float front = gfMbFront(zY, zX, extent), back = gfMbFront(zX, zY, extent);\n        float w = front * gfMbCone(distance, speedY) + back * gfMbCone(distance, speedX)\n            + gfMbCylinder(distance, speedY) * gfMbCylinder(distance, speedX) * 2.0;\n        weight += w;\n        sum += texelFetch(uMbColor, q, 0).rgb * w;\n    }\n    outColor = vec4(sum / weight, center.a);\n}";
/**
 * Motion-blur settings as the renderer keeps them (`ResolveMotionBlur`, `renderer.motionBlur`).
 */
export type MotionBlurSettings = {
    /**
     * - Draw the motion blur.
     */
    enabled: boolean;
    /**
     * - Share of the frame the shutter is open, in degrees (0..360).
     */
    shutterAngle: number;
    /**
     * - Taps along the motion per pixel (4..32).
     */
    samples: number;
    /**
     * - Longest blur in pixels each side (1..64), also the tile size.
     */
    maxBlur: number;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
