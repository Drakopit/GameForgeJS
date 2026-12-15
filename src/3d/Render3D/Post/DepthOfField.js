// @ts-check
import { ResolveFields, ValidateFields } from "./PostSettings.js";
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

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
export const DOF_SHAPES = Object.freeze(/** @type {const} */ (["circle", "hexagon"]));
export const DOF_AUTOFOCUS = Object.freeze(/** @type {const} */ (["off", "center", "target"]));
export const DOF_QUALITIES = Object.freeze(/** @type {const} */ (["low", "medium", "high"]));
/** Rings of taps per quality (8 · k taps on ring k, plus the centre). */
export const DOF_RINGS = Object.freeze({ low: 2, medium: 3, high: 4 });
/** Largest CoC radius (full-resolution pixels). */
export const DOF_MAX_RADIUS = 48;

/** Defaults of `dof: true` (and of the keys an object leaves out). */
export const DOF_DEFAULTS = Object.freeze({
    enabled: true, focusDistance: 10, fStop: 2.8, focalLength: 0, sensorHeight: 24, autoFocus: /** @type {"off"|"center"|"target"} */ ("off"),
    focusTarget: /** @type {unknown} */ (null), shape: /** @type {"circle"|"hexagon"} */ ("circle"), rotation: 0, maxRadius: 16,
    quality: /** @type {"low"|"medium"|"high"} */ ("medium"), tiltShift: 0, tiltShiftCenter: 0.5, tiltShiftWidth: 0.15,
});

const focusTargetCheck = value => value === null || typeof value === "string" || (Array.isArray(value) && value.length === 3 && value.every(Number.isFinite))
    || (typeof value === "object" && !Array.isArray(value)) ? null : "expected null, a node id, [x, y, z] or an object with a position";

/**
 * The depth-of-field settings in the `SceneComponents` field format: the sub-fields of
 * `settings.render.dof` and of `WebGL3DRenderer({ dof })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const DOF_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Draw the depth of field (false keeps the values for later)." },
    { key: "focusDistance", type: "number", min: 0.01, step: 0.1, default: 10, unit: "m", description: "Distance from the camera that is in focus (autoFocus \"off\")." },
    { key: "fStop", type: "number", min: 0.5, max: 64, step: 0.1, default: 2.8, description: "Aperture as an f-number: focal length / aperture diameter (lower: shallower focus, more blur)." },
    { key: "focalLength", type: "number", min: 0, max: 2000, step: 1, default: 0, unit: "mm", description: "Lens focal length (0: from the camera's field of view and the sensor height)." },
    { key: "sensorHeight", type: "number", min: 1, max: 100, step: 0.5, default: 24, unit: "mm", description: "Height of the sensor (24: full frame); converts the circle of confusion to pixels." },
    { key: "autoFocus", type: "select", options: DOF_AUTOFOCUS, default: "off", description: "\"center\": focus on the depth at the middle of the screen; \"target\": on focusTarget; \"off\": focusDistance." },
    { key: "focusTarget", type: "json", default: null, check: focusTargetCheck, description: "What autoFocus \"target\" focuses on: a node id (scenes), a world point [x, y, z] or an object with a position (code)." },
    { key: "shape", type: "select", options: DOF_SHAPES, default: "circle", description: "Bokeh shape: a round aperture or six blades." },
    { key: "rotation", type: "number", min: -180, max: 180, step: 1, default: 0, unit: "°", description: "Rotation of the hexagonal bokeh." },
    { key: "maxRadius", type: "number", min: 1, max: DOF_MAX_RADIUS, step: 1, default: 16, unit: "px", description: "Largest circle of confusion (radius, pixels): the cost grows with it." },
    { key: "quality", type: "select", options: DOF_QUALITIES, default: "medium", description: "Gather taps: \"low\" 25, \"medium\" 49, \"high\" 81 (half resolution)." },
    { key: "tiltShift", type: "number", min: 0, max: 1, step: 0.05, default: 0, description: "Tilt-shift (miniature) blur by screen height instead of depth: share of maxRadius at the top and bottom (0: off)." },
    { key: "tiltShiftCenter", type: "number", min: 0, max: 1, step: 0.01, default: 0.5, description: "Height of the sharp band (0: bottom, 1: top)." },
    { key: "tiltShiftWidth", type: "number", min: 0, max: 1, step: 0.01, default: 0.15, description: "Half-height of the sharp band (share of the screen)." },
].map(field => Object.freeze(field)));

const SHAPE = "{ enabled, focusDistance, fStop, focalLength, autoFocus, shape, maxRadius, quality, tiltShift, … }";

/**
 * Checks a depth-of-field value: `undefined`, `null`, `false`, `true` or an object of DOF_FIELDS keys.
 * @param {unknown} value
 * @param {string} path
 */
export function ValidateDof(value, path) {
    return ValidateFields(DOF_FIELDS, value, path, SHAPE);
}

/**
 * A depth-of-field value as the renderer keeps it: null when off, else the defaults overlaid with an object's keys.
 * @param {unknown} value
 * @returns {DofSettings|null}
 */
export function ResolveDof(value) {
    return ResolveFields(DOF_FIELDS, DOF_DEFAULTS, value, "dof", SHAPE);
}

/**
 * The focal length in millimetres: `focalLength`, or (0) the one a `sensorHeight` sensor needs for
 * the camera's vertical field of view.
 * @param {Pick<DofSettings, "focalLength"|"sensorHeight">} settings
 * @param {number} fov - Vertical field of view, degrees.
 */
export function DofFocalLength({ focalLength, sensorHeight }, fov) {
    if (focalLength > 0) return focalLength;
    return sensorHeight / (2 * Math.tan(Math.max(1e-3, fov) * Math.PI / 360));
}

/**
 * The signed circle of confusion (radius in pixels of a `height`-pixel frame, before the
 * `maxRadius` clamp) of a surface `distance` metres from the camera: the thin-lens formula of the
 * module comment. Negative in front of the focus. The GLSL `gfDofCoc` does the same.
 * @param {number} distance
 * @param {Pick<DofSettings, "focusDistance"|"fStop"|"focalLength"|"sensorHeight">} settings
 * @param {{fov: number, height: number, focus?: number}} view - The camera's vertical field of view (degrees), the frame height (pixels) and the focus distance (default `focusDistance`).
 */
export function DofCircleOfConfusion(distance, settings, { fov, height, focus = settings.focusDistance }) {
    const f = DofFocalLength(settings, fov) / 1000, sensor = settings.sensorHeight / 1000;
    const aperture = f / settings.fStop;
    const diameter = aperture * f / Math.max(focus - f, 1e-6) * (distance - focus) / Math.max(distance, 1e-6);
    return diameter * 0.5 / sensor * height;
}

/**
 * The lens uniform of the GLSL CoC: x = the radius scale `A · f · height / sensor / 2` (pixels ×
 * metres), y = f (metres), so that `c = x / (S − y) · (z − S) / z`.
 * @param {Pick<DofSettings, "fStop"|"focalLength"|"sensorHeight">} settings
 * @param {number} fov
 * @param {number} height
 * @returns {[number, number]}
 */
export function DofLens(settings, fov, height) {
    const f = DofFocalLength(settings, fov) / 1000, sensor = settings.sensorHeight / 1000;
    return [(f / settings.fStop) * f * 0.5 / sensor * height, f];
}

/** The tap offsets of a quality (unit disk, rings of 8 · k taps, alternate rings turned half a step): [x, y, ring radius] triples. @param {number} rings */
export function DofTaps(rings) {
    const taps = [[0, 0, 0]];
    for (let ring = 1; ring <= rings; ring++) {
        const count = 8 * ring, radius = ring / rings;
        for (let k = 0; k < count; k++) {
            const angle = (k + (ring % 2) * 0.5) / count * Math.PI * 2;
            taps.push([Math.cos(angle) * radius, Math.sin(angle) * radius, radius]);
        }
    }
    return taps;
}

const HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
`;

/** The CoC of a view distance (and the screen height, for tilt-shift), in full-resolution pixels. */
const COC_GLSL = `uniform sampler2D uDofDepth;
uniform sampler2D uDofFocus;     // 1×1, r: the auto-focus distance (autoFocus "center")
uniform vec4 uDofDepthParams;    // the inverse projection's z and w rows: x [2][2], y [3][2], z [2][3], w [3][3]
uniform vec4 uDofLens;           // x: A·f·height/sensor/2, y: f (m), z: focus distance (m; ≤ 0: uDofFocus), w: maxRadius (px)
uniform vec4 uDofTilt;           // x: tilt-shift share of maxRadius, y: centre, z: half-width, w: 1 = tilt-shift
float gfDofDistance(float d) {
    float z = d * 2.0 - 1.0;
    return abs((uDofDepthParams.x * z + uDofDepthParams.y) / (uDofDepthParams.z * z + uDofDepthParams.w));
}
float gfDofFocus() { return uDofLens.z > 0.0 ? uDofLens.z : texelFetch(uDofFocus, ivec2(0), 0).r; }
float gfDofCoc(float d, float height) {
    if (uDofTilt.w > 0.5) {
        float offset = height - uDofTilt.y;
        float amount = smoothstep(uDofTilt.z, uDofTilt.z + 0.25, abs(offset)) * uDofTilt.x * uDofLens.w;
        return offset >= 0.0 ? amount : -amount;
    }
    float z = gfDofDistance(d), s = gfDofFocus();
    return clamp(uDofLens.x / max(s - uDofLens.y, 1e-4) * (z - s) / max(z, 1e-4), -uDofLens.w, uDofLens.w);
}
`;

/** Auto-focus (1×1): the mean view distance of 5 taps around the middle of the screen. */
export const DOF_FOCUS_FRAGMENT = `${HEADER}uniform sampler2D uDofDepth;
uniform vec4 uDofDepthParams;
out vec4 outColor;
float gfDofDistance(float d) {
    float z = d * 2.0 - 1.0;
    return abs((uDofDepthParams.x * z + uDofDepthParams.y) / (uDofDepthParams.z * z + uDofDepthParams.w));
}
void main() {
    ivec2 size = textureSize(uDofDepth, 0), c = size / 2;
    int r = max(1, size.y / 50);
    float sum = gfDofDistance(texelFetch(uDofDepth, c, 0).r) + gfDofDistance(texelFetch(uDofDepth, c + ivec2(r, 0), 0).r)
        + gfDofDistance(texelFetch(uDofDepth, c - ivec2(r, 0), 0).r) + gfDofDistance(texelFetch(uDofDepth, c + ivec2(0, r), 0).r)
        + gfDofDistance(texelFetch(uDofDepth, c - ivec2(0, r), 0).r);
    outColor = vec4(sum / 5.0, 0.0, 0.0, 1.0);
}`;

/**
 * Prepare (half resolution): rgb the colour, a the CoC (half-resolution pixels) of a 2×2 block. A
 * block across a depth edge keeps one side only: the texels in front of the focus when there are
 * any (the foreground keeps its edge), else the farthest ones (an object in focus never leaks into
 * the blurred background behind it).
 */
export const DOF_PREPARE_FRAGMENT = `${HEADER}${COC_GLSL}uniform sampler2D uDofColor;
out vec4 outColor;
void main() {
    ivec2 h = ivec2(gl_FragCoord.xy), size = textureSize(uDofColor, 0);
    vec3 colors[4];
    float cocs[4];
    float nearest = 1e9, farthest = -1e9;
    for (int k = 0; k < 4; k++) {
        ivec2 p = min(h * 2 + ivec2(k & 1, k >> 1), size - 1);
        colors[k] = min(texelFetch(uDofColor, p, 0).rgb, vec3(65504.0));
        cocs[k] = gfDofCoc(texelFetch(uDofDepth, p, 0).r, (float(p.y) + 0.5) / float(size.y));
        nearest = min(nearest, cocs[k]);
        farthest = max(farthest, cocs[k]);
    }
    bool near = nearest < -0.5;
    vec3 color = vec3(0.0);
    float coc = 0.0, count = 0.0;
    for (int k = 0; k < 4; k++) {
        if (near ? cocs[k] > nearest + 1.0 : cocs[k] < farthest - 1.0) continue;
        color += colors[k]; coc += cocs[k]; count += 1.0;
    }
    outColor = vec4(color / count, coc / count * 0.5);
}`;

/** Tiles, first pass: the largest near (r) and far (g) CoC of `tile` texels along x. */
export const DOF_TILE_X_FRAGMENT = `${HEADER}uniform sampler2D uDofSource;
uniform float uDofTile;
out vec4 outColor;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uDofSource, 0);
    int tile = int(uDofTile);
    vec2 best = vec2(0.0);
    for (int i = 0; i < ${DOF_MAX_RADIUS}; i++) {
        if (i >= tile) break;
        int x = p.x * tile + i;
        if (x >= size.x) break;
        float coc = texelFetch(uDofSource, ivec2(x, p.y), 0).a;
        best = max(best, vec2(-coc, coc));
    }
    outColor = vec4(best, 0.0, 1.0);
}`;

/** Tiles, second pass: the largest of `tile` rows of the first pass. */
export const DOF_TILE_Y_FRAGMENT = `${HEADER}uniform sampler2D uDofSource;
uniform float uDofTile;
out vec4 outColor;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uDofSource, 0);
    int tile = int(uDofTile);
    vec2 best = vec2(0.0);
    for (int i = 0; i < ${DOF_MAX_RADIUS}; i++) {
        if (i >= tile) break;
        int y = p.y * tile + i;
        if (y >= size.y) break;
        best = max(best, texelFetch(uDofSource, ivec2(p.x, y), 0).rg);
    }
    outColor = vec4(best, 0.0, 1.0);
}`;

/** Tiles, dilation: the near CoC over the 3×3 tiles around (the far one stays the tile's own). */
export const DOF_DILATE_FRAGMENT = `${HEADER}uniform sampler2D uDofSource;
out vec4 outColor;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uDofSource, 0);
    vec2 own = texelFetch(uDofSource, p, 0).rg;
    float near = own.r;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
        near = max(near, texelFetch(uDofSource, clamp(p + ivec2(x, y), ivec2(0), size - 1), 0).r);
    outColor = vec4(near, own.g, 0.0, 1.0);
}`;

/**
 * The gather (half resolution): location 0 the far field (rgb, a: the pixel's own CoC), location 1
 * the near field (rgb, a: its coverage). `uDofShape`: x rings, y 1 = hexagon, z rotation (rad), w tile size.
 */
export const DOF_GATHER_FRAGMENT = `${HEADER}uniform sampler2D uDofSource;
uniform sampler2D uDofTiles;
uniform vec4 uDofShape;
layout(location = 0) out vec4 outFar;
layout(location = 1) out vec4 outNear;
// Radius of a hexagon of unit inradius… scaled to unit circumradius, in direction angle (blades turned by z).
float gfDofHexagon(float angle) {
    float sector = 1.0471976;
    float a = mod(angle - uDofShape.z, sector) - 0.5 * sector;
    return 0.8660254 / cos(a);
}
void main() {
    ivec2 h = ivec2(gl_FragCoord.xy), size = textureSize(uDofSource, 0);
    vec4 center = texelFetch(uDofSource, h, 0);
    float cocC = center.a;
    vec2 tile = texelFetch(uDofTiles, h / int(uDofShape.w), 0).rg;
    float radius = max(abs(cocC), tile.r);
    if (radius < 0.5) { outFar = center; outNear = vec4(0.0); return; }
    int rings = int(uDofShape.x);
    // Every tap stands for the same share of the disc's area (8·k taps on ring k).
    float taps = float(1 + 4 * rings * (rings + 1));
    float area = radius * radius / taps;
    vec3 farSum = vec3(0.0), nearSum = vec3(0.0);
    float farWeight = 0.0, nearWeight = 0.0;
    float farLimit = max(cocC, 0.0);
    // The rings turn by a per-pixel step (interleaved gradient noise): no fixed tap pattern in the bokeh (the fill pass smooths the noise).
    float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    for (int ring = 0; ring <= 4; ring++) {
        if (ring > rings) break;
        int count = ring == 0 ? 1 : 8 * ring;
        float rho = float(ring) / float(rings) * radius;
        for (int k = 0; k < 32; k++) {
            if (k >= count) break;
            float angle = (float(k) + turn) / float(count) * 6.2831853;
            vec2 direction = vec2(cos(angle), sin(angle)) * (uDofShape.y > 0.5 ? gfDofHexagon(angle) : 1.0);
            ivec2 q = clamp(h + ivec2(floor(direction * rho + 0.5)), ivec2(0), size - 1);
            vec4 tap = texelFetch(uDofSource, q, 0);
            // Far field: the tap's disc, limited by the pixel's own CoC (no halo either way).
            float far = max(min(tap.a, farLimit), 0.0);
            float wf = clamp(far - rho + 1.0, 0.0, 1.0) / max(far * far, 1.0);
            farSum += tap.rgb * wf; farWeight += wf;
            // Near field: taps in front of the focus whose disc covers the pixel, by their area.
            float near = -tap.a;
            float wn = smoothstep(0.25, 0.75, near) * clamp(near - rho + 1.0, 0.0, 1.0) * area / max(near * near, 1.0);
            nearSum += tap.rgb * wn; nearWeight += wn;
        }
    }
    outFar = vec4(farWeight > 0.0 ? farSum / farWeight : center.rgb, cocC);
    outNear = vec4(nearWeight > 0.0 ? nearSum / nearWeight : vec3(0.0), clamp(nearWeight, 0.0, 1.0));
}`;

/**
 * The fill (half resolution, two outputs): a 3×3 tent over both fields (the far one weighted by
 * the texels' CoC against the pixel's, so it does not cross depth edges), hiding the sparse taps.
 */
export const DOF_FILL_FRAGMENT = `${HEADER}uniform sampler2D uDofFar;
uniform sampler2D uDofNear;
layout(location = 0) out vec4 outFar;
layout(location = 1) out vec4 outNear;
void main() {
    ivec2 h = ivec2(gl_FragCoord.xy), size = textureSize(uDofFar, 0);
    vec4 own = texelFetch(uDofFar, h, 0);
    vec3 far = vec3(0.0), near = vec3(0.0);
    float farWeight = 0.0, nearAlpha = 0.0, nearWeight = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        ivec2 q = clamp(h + ivec2(x, y), ivec2(0), size - 1);
        float tent = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
        vec4 f = texelFetch(uDofFar, q, 0);
        float wf = tent * exp(-abs(f.a - own.a));
        far += f.rgb * wf; farWeight += wf;
        vec4 n = texelFetch(uDofNear, q, 0);
        near += n.rgb * n.a * tent; nearAlpha += n.a * tent; nearWeight += tent;
    }
    outFar = vec4(far / farWeight, own.a);
    outNear = vec4(nearAlpha > 0.0 ? near / nearAlpha : vec3(0.0), nearAlpha / nearWeight);
}`;

/** The composite (full resolution, into the next post target): far field (bilateral upsample), then the near field over it. */
export const DOF_COMPOSITE_FRAGMENT = `${HEADER}${COC_GLSL}uniform sampler2D uDofColor;
uniform sampler2D uDofFar;
uniform sampler2D uDofNear;
out vec4 outColor;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uDofColor, 0);
    vec4 sharp = texelFetch(uDofColor, p, 0);
    float coc = gfDofCoc(texelFetch(uDofDepth, p, 0).r, (float(p.y) + 0.5) / float(size.y));
    ivec2 half_ = textureSize(uDofFar, 0);
    vec2 position = (vec2(p) + 0.5) * 0.5 - 0.5;
    ivec2 base = ivec2(floor(position));
    vec2 f = position - vec2(base);
    vec3 far = vec3(0.0);
    float total = 0.0;
    for (int k = 0; k < 4; k++) {
        ivec2 o = ivec2(k & 1, k >> 1);
        vec4 tap = texelFetch(uDofFar, clamp(base + o, ivec2(0), half_ - 1), 0);
        float bilinear = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
        // The half-resolution texel's CoC against this pixel's (both in full-resolution pixels).
        float w = bilinear * exp(-abs(tap.a * 2.0 - coc) * 0.5) + 1e-5 * bilinear;
        far += tap.rgb * w; total += w;
    }
    far /= max(total, 1e-6);
    vec3 color = mix(sharp.rgb, far, smoothstep(1.0, 2.0, coc));
    vec4 near = texture(uDofNear, vUv);
    color = mix(color, near.rgb, near.a);
    outColor = vec4(color, sharp.a);
}`;

/**
 * Depth-of-field settings as the renderer keeps them (`ResolveDof`, `renderer.dof`).
 * @typedef {Object} DofSettings
 * @property {boolean} enabled - Draw the depth of field.
 * @property {number} focusDistance - Distance in focus (m).
 * @property {number} fStop - Aperture f-number.
 * @property {number} focalLength - Focal length (mm; 0: from the field of view).
 * @property {number} sensorHeight - Sensor height (mm).
 * @property {"off"|"center"|"target"} autoFocus - Where the focus comes from.
 * @property {unknown} focusTarget - autoFocus "target": a world point, an object with a position / transform, or a node id (scenes).
 * @property {"circle"|"hexagon"} shape - Bokeh shape.
 * @property {number} rotation - Hexagon rotation (degrees).
 * @property {number} maxRadius - Largest CoC radius (px).
 * @property {"low"|"medium"|"high"} quality - Gather taps.
 * @property {number} tiltShift - Tilt-shift amount (0: off).
 * @property {number} tiltShiftCenter - Sharp band height (0..1).
 * @property {number} tiltShiftWidth - Sharp band half-height (0..1).
 */
