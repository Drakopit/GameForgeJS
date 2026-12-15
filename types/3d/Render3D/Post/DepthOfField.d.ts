/**
 * Checks a depth-of-field value: `undefined`, `null`, `false`, `true` or an object of DOF_FIELDS keys.
 * @param {unknown} value
 * @param {string} path
 */
export function ValidateDof(value: unknown, path: string): {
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
 * A depth-of-field value as the renderer keeps it: null when off, else the defaults overlaid with an object's keys.
 * @param {unknown} value
 * @returns {DofSettings|null}
 */
export function ResolveDof(value: unknown): DofSettings | null;
/**
 * The focal length in millimetres: `focalLength`, or (0) the one a `sensorHeight` sensor needs for
 * the camera's vertical field of view.
 * @param {Pick<DofSettings, "focalLength"|"sensorHeight">} settings
 * @param {number} fov - Vertical field of view, degrees.
 */
export function DofFocalLength({ focalLength, sensorHeight }: Pick<DofSettings, "focalLength" | "sensorHeight">, fov: number): number;
/**
 * The signed circle of confusion (radius in pixels of a `height`-pixel frame, before the
 * `maxRadius` clamp) of a surface `distance` metres from the camera: the thin-lens formula of the
 * module comment. Negative in front of the focus. The GLSL `gfDofCoc` does the same.
 * @param {number} distance
 * @param {Pick<DofSettings, "focusDistance"|"fStop"|"focalLength"|"sensorHeight">} settings
 * @param {{fov: number, height: number, focus?: number}} view - The camera's vertical field of view (degrees), the frame height (pixels) and the focus distance (default `focusDistance`).
 */
export function DofCircleOfConfusion(distance: number, settings: Pick<DofSettings, "focusDistance" | "fStop" | "focalLength" | "sensorHeight">, { fov, height, focus }: {
    fov: number;
    height: number;
    focus?: number;
}): number;
/**
 * The lens uniform of the GLSL CoC: x = the radius scale `A · f · height / sensor / 2` (pixels ×
 * metres), y = f (metres), so that `c = x / (S − y) · (z − S) / z`.
 * @param {Pick<DofSettings, "fStop"|"focalLength"|"sensorHeight">} settings
 * @param {number} fov
 * @param {number} height
 * @returns {[number, number]}
 */
export function DofLens(settings: Pick<DofSettings, "fStop" | "focalLength" | "sensorHeight">, fov: number, height: number): [number, number];
/** The tap offsets of a quality (unit disk, rings of 8 · k taps, alternate rings turned half a step): [x, y, ring radius] triples. @param {number} rings */
export function DofTaps(rings: number): number[][];
/**
 * AAA-08 depth of field (opt-in, WebGL only): a thin-lens circle of confusion and a half-resolution
 * scatter-as-gather bokeh with separate near and far fields (Jimenez, "Next Generation Post
 * Processing in Call of Duty: Advanced Warfare", 2014; Sousa, "CryEngine 3 Graphics Gems", 2013),
 * in the scene's colour space after the TAA resolve, before motion blur, the lens flare and bloom.
 *
 * - **Circle of confusion** (thin lens, signed: negative in front of the focus, positive behind):
 *   `c = A · f / (S − f) · (z − S) / z`, with the aperture `A = f / fStop`, the focal length `f`
 *   (`focalLength` mm; 0 = the camera's: `sensorHeight / (2 tan(fov / 2))`), the focus distance `S`
 *   and the view distance `z`; on the sensor, so in pixels `c · height / sensorHeight`, clamped to
 *   `maxRadius`. The focus is `focusDistance`, or with `autoFocus` `"center"` the depth at the
 *   middle of the screen (a 1×1 pass on the GPU, no read-back) and `"target"` the view distance of
 *   `focusTarget` (a world point, or an object with a position / transform).
 * - **Prepare** (half resolution): the colour and the CoC of each 2×2 block (the nearest CoC when
 *   one is in front of the focus, so the foreground keeps its edge).
 * - **Tiles**: the largest near (and far) CoC of each tile, then the near one dilated over the 3×3
 *   tiles around: how far the foreground can bleed.
 * - **Gather** (half resolution, two outputs): taps on concentric rings (a circle, or a hexagonal
 *   aperture with `shape: "hexagon"`, turned by `rotation`) over the largest radius that can reach
 *   the pixel. A tap is counted where its own disc covers the pixel (scatter as gather), divided by
 *   its disc's area. *Far field*: a tap's CoC is limited by the pixel's own, so a blurred
 *   background never spreads over an object in focus (no halo) and an object in focus never leaks
 *   into the blurred background. *Near field*: only taps in front of the focus, their coverage
 *   summed into an alpha, so the blurred foreground spreads over what is behind it, in focus or not
 *   (foreground bleed).
 * - **Fill** (half resolution): a 3×3 tent over both fields (the far one weighted by CoC), which
 *   smooths the per-pixel turn of the tap rings (no fixed tap pattern shows in the bokeh).
 * - **Composite** (full resolution): the far field upsampled with weights on the CoC of the
 *   half-resolution texels (bilateral: no bleeding across depth edges), blended in from 1 to 2 pixels
 *   of CoC; then the near field over it by its alpha.
 * - **Tilt-shift** (`tiltShift` > 0): the CoC follows the height on the screen instead of the depth
 *   (sharp band at `tiltShiftCenter`, `tiltShiftWidth` wide; above it behaves as behind the focus,
 *   below as in front), the miniature look.
 *
 * Orthographic cameras have no depth of field (tilt-shift still applies).
 */
/** The `shape`, `autoFocus` and `quality` values. */
export const DOF_SHAPES: readonly ["circle", "hexagon"];
export const DOF_AUTOFOCUS: readonly ["off", "center", "target"];
export const DOF_QUALITIES: readonly ["low", "medium", "high"];
/** Rings of taps per quality (8 · k taps on ring k, plus the centre). */
export const DOF_RINGS: Readonly<{
    low: 2;
    medium: 3;
    high: 4;
}>;
/** Largest CoC radius (full-resolution pixels). */
export const DOF_MAX_RADIUS: 48;
/** Defaults of `dof: true` (and of the keys an object leaves out). */
export const DOF_DEFAULTS: Readonly<{
    enabled: boolean;
    focusDistance: number;
    fStop: number;
    focalLength: number;
    sensorHeight: number;
    autoFocus: "off" | "center" | "target";
    focusTarget: unknown;
    shape: "circle" | "hexagon";
    rotation: number;
    maxRadius: number;
    quality: "low" | "medium" | "high";
    tiltShift: number;
    tiltShiftCenter: number;
    tiltShiftWidth: number;
}>;
/**
 * The depth-of-field settings in the `SceneComponents` field format: the sub-fields of
 * `settings.render.dof` and of `WebGL3DRenderer({ dof })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const DOF_FIELDS: readonly Readonly<SchemaField>[];
/** Auto-focus (1×1): the mean view distance of 5 taps around the middle of the screen. */
export const DOF_FOCUS_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uDofDepth;\nuniform vec4 uDofDepthParams;\nout vec4 outColor;\nfloat gfDofDistance(float d) {\n    float z = d * 2.0 - 1.0;\n    return abs((uDofDepthParams.x * z + uDofDepthParams.y) / (uDofDepthParams.z * z + uDofDepthParams.w));\n}\nvoid main() {\n    ivec2 size = textureSize(uDofDepth, 0), c = size / 2;\n    int r = max(1, size.y / 50);\n    float sum = gfDofDistance(texelFetch(uDofDepth, c, 0).r) + gfDofDistance(texelFetch(uDofDepth, c + ivec2(r, 0), 0).r)\n        + gfDofDistance(texelFetch(uDofDepth, c - ivec2(r, 0), 0).r) + gfDofDistance(texelFetch(uDofDepth, c + ivec2(0, r), 0).r)\n        + gfDofDistance(texelFetch(uDofDepth, c - ivec2(0, r), 0).r);\n    outColor = vec4(sum / 5.0, 0.0, 0.0, 1.0);\n}";
/**
 * Prepare (half resolution): rgb the colour, a the CoC (half-resolution pixels) of a 2×2 block. A
 * block across a depth edge keeps one side only: the texels in front of the focus when there are
 * any (the foreground keeps its edge), else the farthest ones (an object in focus never leaks into
 * the blurred background behind it).
 */
export const DOF_PREPARE_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uDofDepth;\nuniform sampler2D uDofFocus;     // 1×1, r: the auto-focus distance (autoFocus \"center\")\nuniform vec4 uDofDepthParams;    // the inverse projection's z and w rows: x [2][2], y [3][2], z [2][3], w [3][3]\nuniform vec4 uDofLens;           // x: A·f·height/sensor/2, y: f (m), z: focus distance (m; ≤ 0: uDofFocus), w: maxRadius (px)\nuniform vec4 uDofTilt;           // x: tilt-shift share of maxRadius, y: centre, z: half-width, w: 1 = tilt-shift\nfloat gfDofDistance(float d) {\n    float z = d * 2.0 - 1.0;\n    return abs((uDofDepthParams.x * z + uDofDepthParams.y) / (uDofDepthParams.z * z + uDofDepthParams.w));\n}\nfloat gfDofFocus() { return uDofLens.z > 0.0 ? uDofLens.z : texelFetch(uDofFocus, ivec2(0), 0).r; }\nfloat gfDofCoc(float d, float height) {\n    if (uDofTilt.w > 0.5) {\n        float offset = height - uDofTilt.y;\n        float amount = smoothstep(uDofTilt.z, uDofTilt.z + 0.25, abs(offset)) * uDofTilt.x * uDofLens.w;\n        return offset >= 0.0 ? amount : -amount;\n    }\n    float z = gfDofDistance(d), s = gfDofFocus();\n    return clamp(uDofLens.x / max(s - uDofLens.y, 1e-4) * (z - s) / max(z, 1e-4), -uDofLens.w, uDofLens.w);\n}\nuniform sampler2D uDofColor;\nout vec4 outColor;\nvoid main() {\n    ivec2 h = ivec2(gl_FragCoord.xy), size = textureSize(uDofColor, 0);\n    vec3 colors[4];\n    float cocs[4];\n    float nearest = 1e9, farthest = -1e9;\n    for (int k = 0; k < 4; k++) {\n        ivec2 p = min(h * 2 + ivec2(k & 1, k >> 1), size - 1);\n        colors[k] = min(texelFetch(uDofColor, p, 0).rgb, vec3(65504.0));\n        cocs[k] = gfDofCoc(texelFetch(uDofDepth, p, 0).r, (float(p.y) + 0.5) / float(size.y));\n        nearest = min(nearest, cocs[k]);\n        farthest = max(farthest, cocs[k]);\n    }\n    bool near = nearest < -0.5;\n    vec3 color = vec3(0.0);\n    float coc = 0.0, count = 0.0;\n    for (int k = 0; k < 4; k++) {\n        if (near ? cocs[k] > nearest + 1.0 : cocs[k] < farthest - 1.0) continue;\n        color += colors[k]; coc += cocs[k]; count += 1.0;\n    }\n    outColor = vec4(color / count, coc / count * 0.5);\n}";
/** Tiles, first pass: the largest near (r) and far (g) CoC of `tile` texels along x. */
export const DOF_TILE_X_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uDofSource;\nuniform float uDofTile;\nout vec4 outColor;\nvoid main() {\n    ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uDofSource, 0);\n    int tile = int(uDofTile);\n    vec2 best = vec2(0.0);\n    for (int i = 0; i < 48; i++) {\n        if (i >= tile) break;\n        int x = p.x * tile + i;\n        if (x >= size.x) break;\n        float coc = texelFetch(uDofSource, ivec2(x, p.y), 0).a;\n        best = max(best, vec2(-coc, coc));\n    }\n    outColor = vec4(best, 0.0, 1.0);\n}";
/** Tiles, second pass: the largest of `tile` rows of the first pass. */
export const DOF_TILE_Y_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uDofSource;\nuniform float uDofTile;\nout vec4 outColor;\nvoid main() {\n    ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uDofSource, 0);\n    int tile = int(uDofTile);\n    vec2 best = vec2(0.0);\n    for (int i = 0; i < 48; i++) {\n        if (i >= tile) break;\n        int y = p.y * tile + i;\n        if (y >= size.y) break;\n        best = max(best, texelFetch(uDofSource, ivec2(p.x, y), 0).rg);\n    }\n    outColor = vec4(best, 0.0, 1.0);\n}";
/** Tiles, dilation: the near CoC over the 3×3 tiles around (the far one stays the tile's own). */
export const DOF_DILATE_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uDofSource;\nout vec4 outColor;\nvoid main() {\n    ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uDofSource, 0);\n    vec2 own = texelFetch(uDofSource, p, 0).rg;\n    float near = own.r;\n    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)\n        near = max(near, texelFetch(uDofSource, clamp(p + ivec2(x, y), ivec2(0), size - 1), 0).r);\n    outColor = vec4(near, own.g, 0.0, 1.0);\n}";
/**
 * The gather (half resolution): location 0 the far field (rgb, a: the pixel's own CoC), location 1
 * the near field (rgb, a: its coverage). `uDofShape`: x rings, y 1 = hexagon, z rotation (rad), w tile size.
 */
export const DOF_GATHER_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uDofSource;\nuniform sampler2D uDofTiles;\nuniform vec4 uDofShape;\nlayout(location = 0) out vec4 outFar;\nlayout(location = 1) out vec4 outNear;\n// Radius of a hexagon of unit inradius… scaled to unit circumradius, in direction angle (blades turned by z).\nfloat gfDofHexagon(float angle) {\n    float sector = 1.0471976;\n    float a = mod(angle - uDofShape.z, sector) - 0.5 * sector;\n    return 0.8660254 / cos(a);\n}\nvoid main() {\n    ivec2 h = ivec2(gl_FragCoord.xy), size = textureSize(uDofSource, 0);\n    vec4 center = texelFetch(uDofSource, h, 0);\n    float cocC = center.a;\n    vec2 tile = texelFetch(uDofTiles, h / int(uDofShape.w), 0).rg;\n    float radius = max(abs(cocC), tile.r);\n    if (radius < 0.5) { outFar = center; outNear = vec4(0.0); return; }\n    int rings = int(uDofShape.x);\n    // Every tap stands for the same share of the disc's area (8·k taps on ring k).\n    float taps = float(1 + 4 * rings * (rings + 1));\n    float area = radius * radius / taps;\n    vec3 farSum = vec3(0.0), nearSum = vec3(0.0);\n    float farWeight = 0.0, nearWeight = 0.0;\n    float farLimit = max(cocC, 0.0);\n    // The rings turn by a per-pixel step (interleaved gradient noise): no fixed tap pattern in the bokeh (the fill pass smooths the noise).\n    float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));\n    for (int ring = 0; ring <= 4; ring++) {\n        if (ring > rings) break;\n        int count = ring == 0 ? 1 : 8 * ring;\n        float rho = float(ring) / float(rings) * radius;\n        for (int k = 0; k < 32; k++) {\n            if (k >= count) break;\n            float angle = (float(k) + turn) / float(count) * 6.2831853;\n            vec2 direction = vec2(cos(angle), sin(angle)) * (uDofShape.y > 0.5 ? gfDofHexagon(angle) : 1.0);\n            ivec2 q = clamp(h + ivec2(floor(direction * rho + 0.5)), ivec2(0), size - 1);\n            vec4 tap = texelFetch(uDofSource, q, 0);\n            // Far field: the tap's disc, limited by the pixel's own CoC (no halo either way).\n            float far = max(min(tap.a, farLimit), 0.0);\n            float wf = clamp(far - rho + 1.0, 0.0, 1.0) / max(far * far, 1.0);\n            farSum += tap.rgb * wf; farWeight += wf;\n            // Near field: taps in front of the focus whose disc covers the pixel, by their area.\n            float near = -tap.a;\n            float wn = smoothstep(0.25, 0.75, near) * clamp(near - rho + 1.0, 0.0, 1.0) * area / max(near * near, 1.0);\n            nearSum += tap.rgb * wn; nearWeight += wn;\n        }\n    }\n    outFar = vec4(farWeight > 0.0 ? farSum / farWeight : center.rgb, cocC);\n    outNear = vec4(nearWeight > 0.0 ? nearSum / nearWeight : vec3(0.0), clamp(nearWeight, 0.0, 1.0));\n}";
/**
 * The fill (half resolution, two outputs): a 3×3 tent over both fields (the far one weighted by
 * the texels' CoC against the pixel's, so it does not cross depth edges), hiding the sparse taps.
 */
export const DOF_FILL_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uDofFar;\nuniform sampler2D uDofNear;\nlayout(location = 0) out vec4 outFar;\nlayout(location = 1) out vec4 outNear;\nvoid main() {\n    ivec2 h = ivec2(gl_FragCoord.xy), size = textureSize(uDofFar, 0);\n    vec4 own = texelFetch(uDofFar, h, 0);\n    vec3 far = vec3(0.0), near = vec3(0.0);\n    float farWeight = 0.0, nearAlpha = 0.0, nearWeight = 0.0;\n    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {\n        ivec2 q = clamp(h + ivec2(x, y), ivec2(0), size - 1);\n        float tent = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);\n        vec4 f = texelFetch(uDofFar, q, 0);\n        float wf = tent * exp(-abs(f.a - own.a));\n        far += f.rgb * wf; farWeight += wf;\n        vec4 n = texelFetch(uDofNear, q, 0);\n        near += n.rgb * n.a * tent; nearAlpha += n.a * tent; nearWeight += tent;\n    }\n    outFar = vec4(far / farWeight, own.a);\n    outNear = vec4(nearAlpha > 0.0 ? near / nearAlpha : vec3(0.0), nearAlpha / nearWeight);\n}";
/** The composite (full resolution, into the next post target): far field (bilateral upsample), then the near field over it. */
export const DOF_COMPOSITE_FRAGMENT: "#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nuniform sampler2D uDofDepth;\nuniform sampler2D uDofFocus;     // 1×1, r: the auto-focus distance (autoFocus \"center\")\nuniform vec4 uDofDepthParams;    // the inverse projection's z and w rows: x [2][2], y [3][2], z [2][3], w [3][3]\nuniform vec4 uDofLens;           // x: A·f·height/sensor/2, y: f (m), z: focus distance (m; ≤ 0: uDofFocus), w: maxRadius (px)\nuniform vec4 uDofTilt;           // x: tilt-shift share of maxRadius, y: centre, z: half-width, w: 1 = tilt-shift\nfloat gfDofDistance(float d) {\n    float z = d * 2.0 - 1.0;\n    return abs((uDofDepthParams.x * z + uDofDepthParams.y) / (uDofDepthParams.z * z + uDofDepthParams.w));\n}\nfloat gfDofFocus() { return uDofLens.z > 0.0 ? uDofLens.z : texelFetch(uDofFocus, ivec2(0), 0).r; }\nfloat gfDofCoc(float d, float height) {\n    if (uDofTilt.w > 0.5) {\n        float offset = height - uDofTilt.y;\n        float amount = smoothstep(uDofTilt.z, uDofTilt.z + 0.25, abs(offset)) * uDofTilt.x * uDofLens.w;\n        return offset >= 0.0 ? amount : -amount;\n    }\n    float z = gfDofDistance(d), s = gfDofFocus();\n    return clamp(uDofLens.x / max(s - uDofLens.y, 1e-4) * (z - s) / max(z, 1e-4), -uDofLens.w, uDofLens.w);\n}\nuniform sampler2D uDofColor;\nuniform sampler2D uDofFar;\nuniform sampler2D uDofNear;\nout vec4 outColor;\nvoid main() {\n    ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uDofColor, 0);\n    vec4 sharp = texelFetch(uDofColor, p, 0);\n    float coc = gfDofCoc(texelFetch(uDofDepth, p, 0).r, (float(p.y) + 0.5) / float(size.y));\n    ivec2 half_ = textureSize(uDofFar, 0);\n    vec2 position = (vec2(p) + 0.5) * 0.5 - 0.5;\n    ivec2 base = ivec2(floor(position));\n    vec2 f = position - vec2(base);\n    vec3 far = vec3(0.0);\n    float total = 0.0;\n    for (int k = 0; k < 4; k++) {\n        ivec2 o = ivec2(k & 1, k >> 1);\n        vec4 tap = texelFetch(uDofFar, clamp(base + o, ivec2(0), half_ - 1), 0);\n        float bilinear = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);\n        // The half-resolution texel's CoC against this pixel's (both in full-resolution pixels).\n        float w = bilinear * exp(-abs(tap.a * 2.0 - coc) * 0.5) + 1e-5 * bilinear;\n        far += tap.rgb * w; total += w;\n    }\n    far /= max(total, 1e-6);\n    vec3 color = mix(sharp.rgb, far, smoothstep(1.0, 2.0, coc));\n    vec4 near = texture(uDofNear, vUv);\n    color = mix(color, near.rgb, near.a);\n    outColor = vec4(color, sharp.a);\n}";
/**
 * Depth-of-field settings as the renderer keeps them (`ResolveDof`, `renderer.dof`).
 */
export type DofSettings = {
    /**
     * - Draw the depth of field.
     */
    enabled: boolean;
    /**
     * - Distance in focus (m).
     */
    focusDistance: number;
    /**
     * - Aperture f-number.
     */
    fStop: number;
    /**
     * - Focal length (mm; 0: from the field of view).
     */
    focalLength: number;
    /**
     * - Sensor height (mm).
     */
    sensorHeight: number;
    /**
     * - Where the focus comes from.
     */
    autoFocus: "off" | "center" | "target";
    /**
     * - autoFocus "target": a world point, an object with a position / transform, or a node id (scenes).
     */
    focusTarget: unknown;
    /**
     * - Bokeh shape.
     */
    shape: "circle" | "hexagon";
    /**
     * - Hexagon rotation (degrees).
     */
    rotation: number;
    /**
     * - Largest CoC radius (px).
     */
    maxRadius: number;
    /**
     * - Gather taps.
     */
    quality: "low" | "medium" | "high";
    /**
     * - Tilt-shift amount (0: off).
     */
    tiltShift: number;
    /**
     * - Sharp band height (0..1).
     */
    tiltShiftCenter: number;
    /**
     * - Sharp band half-height (0..1).
     */
    tiltShiftWidth: number;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
