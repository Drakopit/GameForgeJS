// @ts-check
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */
import { CLUSTER_SHADOW_LINE } from "./ClusteredLights.js";

/**
 * AAA-09 (G6): shadow maps of point and spot lights, in one depth atlas.
 *
 * - **Opt-in per light:** a `PointLight` / `SpotLight` with `castShadow: true` (the default is
 *   false, so a scene without one draws exactly as before: no target, no pass, no program change).
 *   The renderer's `localShadows` settings (`WebGL3DRenderer({ localShadows })`,
 *   `settings.render.localShadows`) size the atlas and the budget; `false` turns every local
 *   shadow off.
 * - **Atlas:** one `DEPTH_COMPONENT24` texture (`atlasSize`², 2048 by default: 16 MiB). A spot
 *   light takes one square tile (a perspective map over its cone), a point light six (one per cube
 *   face, 90° plus a guard band). Tiles are powers of two from `minResolution` to the light's
 *   `shadowMapSize`, packed largest first along a Z-order curve (no fragmentation; see
 *   `PackShadowTiles`). One sampler for every local light: WebGL2 guarantees only 16 fragment
 *   samplers and the terrain programs already use them all, so a cube map or a 2D array per light
 *   was not an option; the six-tile cube also needs no seamless-cube support and filters with
 *   the same code as a spot. (Dual-paraboloid maps were rejected: their projection is not linear,
 *   so they need tessellated casters and still show seams; six perspective tiles are exact.)
 * - **Budget and priority:** at most `maxLights` lights (8) get a map per frame: those whose
 *   range sphere touches the view, by screen size (`range / distance`, × `shadowPriority`). Each
 *   light's tile size follows its screen size (with hysteresis), capped by `shadowMapSize`; when
 *   the tiles do not fit, the least important lights are halved, then dropped. A light past the
 *   budget lights its surfaces unshadowed.
 * - **Cache:** a tile is drawn again only when its light moved or changed, the layout changed, or
 *   one of the casters inside its frustum moved, appeared, disappeared or animates (skinning,
 *   wind, foliage, grass, a ShaderMaterial vertex stage, per-instance LOD, a geometry or instance
 *   update). Static lamps over a static street are drawn once. `shadowUpdate: "always"` redraws
 *   every frame.
 * - **Filtering:** `shadowFilter: "pcf"` (default: a 3 × 3 box of bilinear depth tests, 16 texel
 *   reads, stable under TAA) or `"pcss"` (PCSS-lite: a 16-tap blocker search, then a 16-tap
 *   rotated Poisson filter whose radius grows with the receiver-blocker distance and
 *   `shadowLightSize`). Depths are compared as linear view distances, with a constant bias and a
 *   normal offset both in texels of the map at the receiver (`shadowBias`, `shadowNormalBias`), so
 *   they keep their meaning at any range or resolution.
 */

/** The most local lights with a shadow record per frame (gf uniform array size). */
export const MAX_LOCAL_SHADOWS = 8;
/** vec4 rows of one record in `uLocalShadowData`. */
export const LOCAL_SHADOW_RECORD = 7;
/** The `shadowFilter` values of point and spot lights. */
export const LOCAL_SHADOW_FILTERS = Object.freeze(/** @type {const} */ (["pcf", "pcss"]));
/** The `shadowUpdate` values of point and spot lights. */
export const LOCAL_SHADOW_UPDATES = Object.freeze(/** @type {const} */ (["auto", "always"]));
/** Defaults of `localShadows: true` (and of the keys an object leaves out). */
export const LOCAL_SHADOW_DEFAULTS = Object.freeze({ enabled: true, atlasSize: 2048, maxLights: 8, minResolution: 64 });

/**
 * The local-shadow settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.localShadows` and of `WebGL3DRenderer({ localShadows })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const LOCAL_SHADOW_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Draw the shadows of point and spot lights with castShadow (false: none, the values are kept)." },
    { key: "atlasSize", type: "number", min: 512, max: 8192, step: 512, default: 2048, description: "Side of the shadow atlas every local light's tiles share (rounded up to a power of two; 2048: 16 MiB)." },
    { key: "maxLights", type: "number", min: 1, max: MAX_LOCAL_SHADOWS, step: 1, default: 8, description: "Local lights with a shadow map per frame at most: the largest on screen (× shadowPriority)." },
    { key: "minResolution", type: "number", min: 32, max: 256, step: 32, default: 64, description: "Smallest tile a distant light's map shrinks to (rounded up to a power of two)." },
].map(field => Object.freeze(field)));

const KEYS = LOCAL_SHADOW_FIELDS.map(field => field.key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Checks a `localShadows` value: `undefined`, `null`, a boolean or an object of LOCAL_SHADOW_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths.
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateLocalShadows(value, path) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || typeof value === "boolean") return { errors, warnings };
    if (!isObject(value)) {
        errors.push({ path, message: "expected true, false or { enabled, atlasSize, maxLights, minResolution }" });
        return { errors, warnings };
    }
    const v = /** @type {Record<string, unknown>} */ (value);
    for (const key of Object.keys(v)) if (!KEYS.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    if ("enabled" in v && typeof v.enabled !== "boolean") errors.push({ path: `${path}.enabled`, message: "expected true or false" });
    if ("atlasSize" in v && !(Number.isInteger(v.atlasSize) && /** @type {number} */ (v.atlasSize) >= 512 && /** @type {number} */ (v.atlasSize) <= 8192))
        errors.push({ path: `${path}.atlasSize`, message: "expected an integer from 512 to 8192 (rounded up to a power of two)" });
    if ("maxLights" in v && !(Number.isInteger(v.maxLights) && /** @type {number} */ (v.maxLights) >= 1 && /** @type {number} */ (v.maxLights) <= MAX_LOCAL_SHADOWS))
        errors.push({ path: `${path}.maxLights`, message: `expected an integer from 1 to ${MAX_LOCAL_SHADOWS}` });
    if ("minResolution" in v && !(Number.isInteger(v.minResolution) && /** @type {number} */ (v.minResolution) >= 32 && /** @type {number} */ (v.minResolution) <= 256))
        errors.push({ path: `${path}.minResolution`, message: "expected an integer from 32 to 256 (rounded up to a power of two)" });
    return { errors, warnings };
}

/**
 * The settings a renderer keeps: null for `false` / `null` (no local shadows), the defaults for
 * `true` / `undefined`, else the object over the defaults. Throws on an invalid value.
 * @param {unknown} value
 * @returns {LocalShadowSettings|null}
 */
export function ResolveLocalShadows(value) {
    if (value === null || value === false) return null;
    if (value === undefined || value === true) return { ...LOCAL_SHADOW_DEFAULTS };
    const { errors } = ValidateLocalShadows(value, "localShadows");
    if (errors.length) throw new TypeError(`Invalid localShadows: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
    const settings = /** @type {LocalShadowSettings} */ ({ ...LOCAL_SHADOW_DEFAULTS });
    for (const key of KEYS) if (key in /** @type {object} */ (value)) settings[key] = value[key];
    settings.atlasSize = NextPowerOfTwo(settings.atlasSize);
    settings.minResolution = NextPowerOfTwo(settings.minResolution);
    return settings;
}

/**
 * Cube faces of a point light's six tiles: forward axis F, up U and right R = F × U (so R × U = −F,
 * a right-handed GL camera looking down −Z). The GLSL in LOCAL_SHADOW_CHUNK picks the same faces.
 */
export const CUBE_FACES = Object.freeze([
    { forward: [1, 0, 0], up: [0, 1, 0] }, { forward: [-1, 0, 0], up: [0, 1, 0] },
    { forward: [0, 1, 0], up: [0, 0, 1] }, { forward: [0, -1, 0], up: [0, 0, 1] },
    { forward: [0, 0, 1], up: [0, 1, 0] }, { forward: [0, 0, -1], up: [0, 1, 0] },
].map(face => Object.freeze({ ...face, right: Cross(face.forward, face.up) })));

function Cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * A view matrix (column-major) looking along `forward` from `eye` with `up` (both unit and
 * orthogonal): rows R = F × U, U, −F.
 * @param {Float32Array|Float64Array|number[]} out
 * @param {ArrayLike<number>} eye
 * @param {ArrayLike<number>} forward
 * @param {ArrayLike<number>} up
 */
export function ShadowViewMatrix(out, eye, forward, up) {
    const r = Cross(/** @type {number[]} */ ([forward[0], forward[1], forward[2]]), /** @type {number[]} */ ([up[0], up[1], up[2]]));
    const f = forward, u = up;
    out[0] = r[0]; out[1] = u[0]; out[2] = -f[0]; out[3] = 0;
    out[4] = r[1]; out[5] = u[1]; out[6] = -f[1]; out[7] = 0;
    out[8] = r[2]; out[9] = u[2]; out[10] = -f[2]; out[11] = 0;
    out[12] = -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]);
    out[13] = -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]);
    out[14] = f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2];
    out[15] = 1;
    return out;
}

/**
 * A square perspective projection (column-major) whose edge is at `tanHalf` (x / z and y / z).
 * @param {Float32Array|Float64Array|number[]} out
 * @param {number} tanHalf
 * @param {number} near
 * @param {number} far
 */
export function ShadowProjection(out, tanHalf, near, far) {
    out.fill(0);
    out[0] = 1 / tanHalf; out[5] = 1 / tanHalf;
    out[10] = -(far + near) / (far - near); out[11] = -1;
    out[14] = -2 * far * near / (far - near);
    return out;
}

/**
 * A unit `up` for a spot looking along `forward` (world Y, or Z when the spot points up or down),
 * orthogonalized: U = R × F with R = normalize(F × Y).
 * @param {ArrayLike<number>} forward - Unit direction.
 * @returns {number[]}
 */
export function SpotUp(forward) {
    const f = [forward[0], forward[1], forward[2]];
    const hint = Math.abs(f[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const r = Cross(f, hint), length = Math.hypot(r[0], r[1], r[2]) || 1;
    return Cross([r[0] / length, r[1] / length, r[2] / length], f);
}

/** The guard band of a point light's cube face (texels on each side), so the filter never leaves the face. */
export function CubeGuard(filter) {
    return filter === "pcss" ? 6 : 2;
}

/**
 * Packs square power-of-two tiles into a square power-of-two atlas: largest first (ties keep
 * their order), each at the next free index of a Z-order curve of `cell`-texel cells. With sizes
 * that are powers of two sorted in decreasing order every tile lands aligned, without gaps, so a
 * set fits exactly when the areas add up to at most the atlas. Returns false (and places nothing)
 * when they do not.
 * @param {{size: number, x?: number, y?: number}[]} tiles - Sizes in texels (powers of two ≥ cell).
 * @param {number} atlas - Atlas side in texels.
 * @param {number} cell - Smallest tile side.
 * @returns {boolean}
 */
export function PackShadowTiles(tiles, atlas, cell) {
    const order = tiles.map((tile, index) => index).sort((a, b) => tiles[b].size - tiles[a].size || a - b);
    let used = 0;
    for (const index of order) used += (tiles[index].size / cell) ** 2;
    if (used > (atlas / cell) ** 2) return false;
    let cursor = 0;
    for (const index of order) {
        const tile = tiles[index];
        const [x, y] = Morton(cursor);
        tile.x = x * cell; tile.y = y * cell;
        cursor += (tile.size / cell) ** 2;
    }
    return true;
}

/** The (x, y) of a Z-order index. */
function Morton(index) {
    let x = 0, y = 0;
    for (let bit = 0; index >> (2 * bit); bit++) {
        x |= ((index >> (2 * bit)) & 1) << bit;
        y |= ((index >> (2 * bit + 1)) & 1) << bit;
    }
    return [x, y];
}

/** Smallest power of two ≥ value (≥ 1). */
export function NextPowerOfTwo(value) {
    return 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(1, value))));
}

/**
 * A light's screen-size priority: its range over its distance to the camera (a light the camera
 * stands in has its range at least) × `shadowPriority`. 0 when its range sphere is outside the view
 * (`planes`: six normalized frustum planes, a x + b y + c z + d ≥ 0 inside).
 * @param {{position?: number[], range?: number, shadowPriority?: number}} light
 * @param {ArrayLike<number>} eye
 * @param {ArrayLike<number>|null} planes
 * @returns {number}
 */
export function LocalShadowPriority(light, eye, planes) {
    const p = light.position ?? [0, 0, 0], range = Math.max(Number(light.range) || 0, 0);
    if (!(range > 0)) return 0;
    if (planes) for (let i = 0; i < 24; i += 4) if (planes[i] * p[0] + planes[i + 1] * p[1] + planes[i + 2] * p[2] + planes[i + 3] < -range) return 0;
    const distance = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
    return range / Math.max(distance, range * 0.25, 1e-3) * Math.max(Number(light.shadowPriority ?? 1) || 0, 0);
}

/**
 * The tiles of the frame's shadowed lights: each light's size from its screen size (hysteresis:
 * the previous size is kept while the wanted one is within ±0.75 octave of it), then the least
 * important lights halved, then dropped, until the tiles fit. `entries` are sorted by priority
 * (first = most important) and get `wanted` (the size before the fit: pass it back as `previous`
 * next frame), `size` (0: dropped) and their tiles' `x`, `y`.
 * @param {{priority: number, pixels: number, requested: number, faces: number, previous: number, wanted?: number, size?: number, tiles?: {size: number, x?: number, y?: number}[]}[]} entries
 * @param {{atlasSize: number, minResolution: number}} settings
 * @returns {number} Texels in use.
 */
export function AllocateLocalShadows(entries, settings) {
    const atlas = settings.atlasSize, min = Math.min(settings.minResolution, atlas);
    for (const entry of entries) {
        const cap = Math.min(NextPowerOfTwo(entry.requested), atlas);
        const wanted = Math.min(Math.max(entry.pixels, min), cap);
        let size = Math.min(Math.max(NextPowerOfTwo(wanted), min), cap);
        if (entry.previous >= min && entry.previous <= cap && Math.abs(Math.log2(wanted) - Math.log2(entry.previous)) < 0.75) size = entry.previous;
        // The size before the fit below: the next frame's `previous` (the fit does not feed back into the hysteresis).
        entry.wanted = size;
        entry.size = size;
    }
    const area = () => entries.reduce((sum, entry) => sum + (entry.size ? entry.faces * entry.size * entry.size : 0), 0);
    while (area() > atlas * atlas) {
        let changed = false;
        for (let index = entries.length - 1; index >= 0; index--) {
            const entry = entries[index];
            if (entry.size > min) { entry.size /= 2; changed = true; break; }
        }
        if (changed) continue;
        // Everything is at the minimum: drop the least important light still placed.
        for (let index = entries.length - 1; index >= 0; index--) if (entries[index].size) { entries[index].size = 0; break; }
    }
    const tiles = [];
    for (const entry of entries) {
        entry.tiles = [];
        if (!entry.size) continue;
        for (let face = 0; face < entry.faces; face++) { const tile = { size: entry.size }; entry.tiles.push(tile); tiles.push(tile); }
    }
    PackShadowTiles(tiles, atlas, min);
    return area();
}

/**
 * The shadow lookup of the GF_LOCAL_SHADOWS lit programs (see LocalShadowFragment). One record per
 * shadowed light, LOCAL_SHADOW_RECORD vec4 rows:
 *
 * - spot: rows 0-3 the light's view-projection (columns), row 4 (tile x, y, size, tan half-angle);
 * - point: row 0 (position, 0), row 1 (tan half-angle with the guard band, size, 0, 0), rows 2-4
 *   the six faces' tile origins (two per row);
 * - both: row 5 (bias, normal bias (texels at the receiver), PCSS light size (world; 0 = PCF),
 *   strength), row 6 (near, far, type: 0 spot / 1 point / 2 contact only, contact channel 0-3).
 */
export const LOCAL_SHADOW_CHUNK = `// GF_LOCAL_SHADOWS (AAA-09): point and spot light shadows from one depth atlas (Light/LocalShadows.js).
uniform highp sampler2D uLocalShadowAtlas;   // DEPTH_COMPONENT24, NEAREST
uniform vec4 uLocalShadowData[${MAX_LOCAL_SHADOWS * LOCAL_SHADOW_RECORD}];
uniform int uLocalShadowPoint[4];             // the record of each point slot (-1: unshadowed)
uniform int uLocalShadowSpot[2];              // the record of each spot slot
uniform int uLocalShadowTaps;                 // 16 (MF-29: the filter loops' bound, not a constant)
#ifdef GF_CONTACT_SHADOWS
float gfContactShadow(int channel);
#endif

// View distance of a window depth (near, far).
float gfLocalShadowLinear(float depth, vec2 nf) {
    return 2.0 * nf.x * nf.y / (nf.y + nf.x - (depth * 2.0 - 1.0) * (nf.y - nf.x));
}
// The receiver plane (Isidoro 2006): over a planar receiver, 1 / z of a perspective map is affine
// in its texel position, so every tap compares the depth stored at a texel centre against the
// receiver's own depth along that texel's ray (no acne from wide kernels or grazing light).
// plane = (1/z at the receiver's position, d(1/z) / d(texel)); bias in world units.
float gfLocalShadowTest(vec2 texel, vec4 bounds, vec2 position, vec3 plane, float bias, vec2 nf) {
    vec2 c = floor(clamp(texel, bounds.xy, bounds.zw)) + 0.5;
    float z = 1.0 / max(plane.x + dot(plane.yz, c - position), 1e-6) - bias;
    return gfLocalShadowLinear(texelFetch(uLocalShadowAtlas, ivec2(c), 0).r, nf) < z ? 0.0 : 1.0;
}
const vec2 GF_LOCAL_POISSON[16] = vec2[16](
    vec2(-0.94201624, -0.39906216), vec2(0.94558609, -0.76890725), vec2(-0.09418410, -0.92938870), vec2(0.34495938, 0.29387760),
    vec2(-0.91588581, 0.45771432), vec2(-0.81544232, -0.87912464), vec2(-0.38277543, 0.27676845), vec2(0.97484398, 0.75648379),
    vec2(0.44323325, -0.97511554), vec2(0.53742981, -0.47373420), vec2(-0.26496911, -0.41893023), vec2(0.79197514, 0.19090188),
    vec2(-0.24188840, 0.99706507), vec2(-0.81409955, 0.91437590), vec2(0.19984126, 0.78641367), vec2(0.14383161, -0.14100790)
);

// MF-29: one filter for both modes, so the program holds one copy of the 16-tap loop, and loop
// bounds the compiler cannot unroll (uLocalShadowTaps = 16, set per program): the light loop inlines this; two
// unrolled filter bodies were ~20 % of these programs' link time on D3D11.
// PCF (lightSize 0): a 3 x 3 box of bilinear depth tests, 4 x 4 texels weighted (1 - f, 1, 1, f)
// per axis. PCSS-lite (lightSize > 0): blockers within half the light's size (in texels at the
// receiver), then a Poisson filter of radius = penumbra / 2 = lightSize · (z − blocker) / blocker / 2,
// at most maxRadius texels; no blocker: lit.
float gfLocalShadowFilter(vec2 position, vec4 bounds, vec3 plane, float bias, vec2 nf, float texelWorld, float lightSize, float maxRadius) {
    bool pcss = lightSize > 0.0;
    mat2 rotation = mat2(1.0);
    float radius = 1.0;
    if (pcss) {
        float angle = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        rotation = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
        float search = clamp(0.5 * lightSize / texelWorld, 1.0, maxRadius);
        float z0 = 1.0 / plane.x;
        float blockers = 0.0, blocker = 0.0;
        for (int i = 0; i < uLocalShadowTaps; i++) {
            vec2 c = floor(clamp(position + rotation * GF_LOCAL_POISSON[i] * search, bounds.xy, bounds.zw)) + 0.5;
            float d = gfLocalShadowLinear(texelFetch(uLocalShadowAtlas, ivec2(c), 0).r, nf);
            if (d < 1.0 / max(plane.x + dot(plane.yz, c - position), 1e-6) - bias) { blockers += 1.0; blocker += d; }
        }
        if (blockers < 0.5) return 1.0;
        blocker /= blockers;
        radius = clamp(0.5 * lightSize * (z0 - blocker) / max(blocker, 1e-4) / texelWorld, 1.0, maxRadius);
    }
    vec2 base = floor(position - 0.5);
    vec2 f = position - 0.5 - base;
    vec4 wx = vec4(1.0 - f.x, 1.0, 1.0, f.x), wy = vec4(1.0 - f.y, 1.0, 1.0, f.y);
    float sum = 0.0;
    for (int k = 0; k < uLocalShadowTaps; k++) {
        vec2 tap;
        float w;
        if (pcss) { tap = position + rotation * GF_LOCAL_POISSON[k] * radius; w = 1.0 / 16.0; }
        else { int i = k % 4, j = k / 4; tap = base + vec2(float(i) - 0.5, float(j) - 0.5); w = wx[i] * wy[j] / 9.0; }
        sum += w * gfLocalShadowTest(tap, bounds, position, plane, bias, nf);
    }
    return sum;
}
// The geometric normal (screen derivatives; before any non-uniform branch), on the shading normal's side.
vec3 gfLocalShadowNormal(vec3 worldPosition, vec3 normal) {
    vec3 n = cross(dFdx(worldPosition), dFdy(worldPosition));
    float l = length(n);
    n = l > 1e-12 ? n / l : normal;
    return dot(n, normal) < 0.0 ? -n : n;
}
// Where a world point falls in a record's tile: (atlas texel x, y, distance along the view axis).
// MF-29: one projective transform per lookup (a spot's view-projection, or the point light's cube
// face as a matrix), set up once and applied to the receiver point and its two plane neighbours.
vec3 gfLocalShadowAt(mat4 projection, vec3 tile, vec3 p) {
    vec4 c = projection * vec4(p, 1.0);
    return vec3(tile.xy + (c.xy / c.w * 0.5 + 0.5) * tile.z, c.w);
}
// Visibility (1 = lit) of one local light's record at a surface point.
float gfLocalShadow(int record, vec3 worldPosition, vec3 geometricNormal) {
    if (record < 0) return 1.0;
    int b = record * ${LOCAL_SHADOW_RECORD};
    vec4 params = uLocalShadowData[b + 5];
    vec4 info = uLocalShadowData[b + 6];
    float visibility = 1.0;
    if (info.z < 1.5) {
        bool point = info.z > 0.5;
        // Texel size at the receiver: spot from its tile, point from its face (with the guard band).
        vec4 tile = point ? uLocalShadowData[b + 1].yxzw : uLocalShadowData[b + 4].zwxy;   // x: size, y: tan half-angle, z: max radius (point)
        mat4 projection = mat4(uLocalShadowData[b], uLocalShadowData[b + 1], uLocalShadowData[b + 2], uLocalShadowData[b + 3]);
        float distance0;
        if (point) {
            vec3 a = abs(worldPosition - uLocalShadowData[b].xyz);
            distance0 = max(a.x, max(a.y, a.z));
        } else {
            distance0 = (projection * vec4(worldPosition, 1.0)).w;
        }
        float texelWorld = 2.0 * max(distance0, info.x) * tile.y / tile.x;
        vec3 p = worldPosition + geometricNormal * (params.y * texelWorld);
        vec3 area;      // the tile: origin x, y, size
        vec4 bounds;
        if (point) {
            // The cube face (CUBE_FACES) the point falls in, as rows of q = R (p - light): q.xy over
            // q.z * tan half-angle is its position on the face, q.z the distance along its axis.
            vec3 origin = uLocalShadowData[b].xyz, l = p - origin, a = abs(l);
            int face = a.x >= a.y && a.x >= a.z ? (l.x > 0.0 ? 0 : 1) : a.y >= a.z ? (l.y > 0.0 ? 2 : 3) : (l.z > 0.0 ? 4 : 5);
            float s = face % 2 == 0 ? 1.0 : -1.0;
            vec3 r0 = face < 2 ? vec3(0.0, 0.0, s) : face < 4 ? vec3(s, 0.0, 0.0) : vec3(-s, 0.0, 0.0);
            vec3 r1 = face < 2 || face >= 4 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
            vec3 r2 = face < 2 ? vec3(s, 0.0, 0.0) : face < 4 ? vec3(0.0, s, 0.0) : vec3(0.0, 0.0, s);
            float t = tile.y;
            projection = transpose(mat4(vec4(r0 / t, -dot(r0, origin) / t), vec4(r1 / t, -dot(r1, origin) / t), vec4(0.0), vec4(r2, -dot(r2, origin))));
            vec4 pair = uLocalShadowData[b + 2 + face / 2];
            area = vec3((face % 2 == 0) ? pair.xy : pair.zw, tile.x);
            bounds = vec4(area.xy + 0.5, area.xy + tile.x - 0.5);
        } else {
            vec4 spotTile = uLocalShadowData[b + 4];
            area = spotTile.xyz;
            bounds = vec4(spotTile.xy + 0.5, spotTile.xy + spotTile.z - 0.5);
        }
        vec3 p0 = gfLocalShadowAt(projection, area, p);
        bool inside = point || (all(greaterThanEqual(p0.xy, area.xy)) && all(lessThanEqual(p0.xy, area.xy + area.z)));
        if (inside && p0.z > info.x && p0.z < info.y) {
            // Two points on the receiver's plane, a few texels away, in the same tile: the plane's 1/z gradient.
            vec3 t1 = normalize(cross(geometricNormal, abs(geometricNormal.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
            vec3 t2 = cross(geometricNormal, t1);
            vec3 p1 = gfLocalShadowAt(projection, area, p + t1 * (2.0 * texelWorld));
            vec3 p2 = gfLocalShadowAt(projection, area, p + t2 * (2.0 * texelWorld));
            float w0 = 1.0 / p0.z;
            vec2 d1 = p1.xy - p0.xy, d2 = p2.xy - p0.xy;
            float a1 = 1.0 / p1.z - w0, a2 = 1.0 / p2.z - w0;
            float det = d1.x * d2.y - d1.y * d2.x;
            vec2 g = abs(det) > 1e-8 && p1.z > 0.0 && p2.z > 0.0 ? vec2(d2.y * a1 - d1.y * a2, d1.x * a2 - d2.x * a1) / det : vec2(0.0);
            // At most a quarter of 1/z per texel (surfaces almost edge-on to the light).
            float gl = length(g);
            if (gl > 0.25 * w0) g *= 0.25 * w0 / gl;
            vec3 plane = vec3(w0, g);
            float bias = params.x * texelWorld;
            visibility = gfLocalShadowFilter(p0.xy, bounds, plane, bias, info.xy, texelWorld, params.z, point ? tile.z : 16.0);
        }
    }
#ifdef GF_CONTACT_SHADOWS
    if (info.w > 0.5) visibility *= gfContactShadow(int(info.w + 0.5));
#endif
    return mix(1.0 - params.w, 1.0, visibility);
}
`;

/** gf_lights' and gf_pbr's lighting functions. */
const LIGHTING = "\nvec3 gfLighting(vec3 worldPosition, vec4 shadowCoord, vec3 normal, vec3 viewDirection, vec3 albedo, float roughness, float metallic, float ao) {";
const LIGHTING_PBR = "\nvec3 gfLightingPbr(vec3 worldPosition, vec4 shadowCoord, vec3 normal, vec3 viewDirection, vec3 albedo, float roughness, float metallic, float ao) {";
const NORMAL_LINE = "\n    vec3 gfLocalShadowN = gfLocalShadowNormal(worldPosition, normal);";
/** The attenuation lines of the point and spot loops (gf_lights and gf_pbr). */
const POINT_LINE = "        attenuation *= attenuation;\n";
const SPOT_LINE = "        attenuation *= attenuation * coneFade;\n";
const POINT_SHADOW = "        if (attenuation > 0.0) attenuation *= gfLocalShadow(uLocalShadowPoint[i], worldPosition, gfLocalShadowN);\n";
const SPOT_SHADOW = "        if (attenuation > 0.0) attenuation *= gfLocalShadow(uLocalShadowSpot[i], worldPosition, gfLocalShadowN);\n";
const CLUSTER_SHADOW = "        if (attenuation > 0.0) attenuation *= gfLocalShadow(light.shadow, worldPosition, gfLocalShadowN);\n";

/**
 * The GF_LOCAL_SHADOWS form of a lit fragment source (includes expanded, #defines added): the
 * chunk before gf_lights' gfLighting(), and every point / spot attenuation in gfLighting() and
 * gfLightingPbr() multiplied by its light's shadow (#181: a GF_CLUSTERED loop's light by its own
 * record, see ClusteredLights.js). Null when the source does not hold gfLighting()
 * exactly once (no gf_lights, a project's own override) or its loops were edited: it then draws
 * unshadowed by local lights.
 * @param {string} fragment
 * @returns {string|null}
 */
export function LocalShadowFragment(fragment) {
    const text = String(fragment ?? "");
    const at = text.indexOf(LIGHTING);
    if (at < 0 || text.indexOf(LIGHTING, at + 1) >= 0 || text.includes("gfLocalShadow(")) return null;
    let out = text.slice(0, at) + "\n" + LOCAL_SHADOW_CHUNK + text.slice(at);
    const functions = [LIGHTING, LIGHTING_PBR];
    let edited = 0;
    for (const header of functions) {
        const start = out.indexOf(header);
        if (start < 0) continue;
        const bodyStart = start + header.length;
        const end = out.indexOf("\n}", bodyStart);
        let body = out.slice(bodyStart, end);
        // #181: a GF_CLUSTERED loop (ClusteredLights.js) reads each light's own shadow record.
        if (body.split(CLUSTER_SHADOW_LINE).length === 2) {
            body = NORMAL_LINE + body.replace(CLUSTER_SHADOW_LINE, CLUSTER_SHADOW);
            out = out.slice(0, bodyStart) + body + out.slice(end);
            edited++;
            continue;
        }
        const points = body.split(POINT_LINE).length - 1, spots = body.split(SPOT_LINE).length - 1;
        if (points !== 1 || spots !== 1) return null;
        body = NORMAL_LINE + body.replace(POINT_LINE, POINT_LINE + POINT_SHADOW).replace(SPOT_LINE, SPOT_LINE + SPOT_SHADOW);
        out = out.slice(0, bodyStart) + body + out.slice(end);
        edited++;
    }
    return edited ? out : null;
}

/**
 * G15 with AAA-09: the volumetric march's lookup of a local light's shadow (one depth test at the
 * march point, no filter: the blur smooths it). Uses the lit programs' record layout; needs
 * `uLocalShadowAtlas` / `uLocalShadowData` (declared here) and `uVolPointShadow` / `uVolSpotShadow`.
 */
export const VOLUMETRIC_LOCAL_SHADOW_CHUNK = `uniform highp sampler2D uLocalShadowAtlas;
uniform vec4 uLocalShadowData[${MAX_LOCAL_SHADOWS * LOCAL_SHADOW_RECORD}];
uniform int uVolPointShadow[4];
uniform int uVolSpotShadow[2];
float gfLocalShadowLinear(float depth, vec2 nf) {
    return 2.0 * nf.x * nf.y / (nf.y + nf.x - (depth * 2.0 - 1.0) * (nf.y - nf.x));
}
float gfVolLocalShadow(int record, vec3 p) {
    if (record < 0) return 1.0;
    int b = record * ${LOCAL_SHADOW_RECORD};
    vec4 info = uLocalShadowData[b + 6];
    vec2 position;
    float z;
    if (info.z < 0.5) {
        mat4 m = mat4(uLocalShadowData[b], uLocalShadowData[b + 1], uLocalShadowData[b + 2], uLocalShadowData[b + 3]);
        vec4 tile = uLocalShadowData[b + 4];
        vec4 clip = m * vec4(p, 1.0);
        vec2 ndc = clip.xy / clip.w;
        if (clip.w <= info.x || any(greaterThan(abs(ndc), vec2(1.0)))) return 1.0;
        position = tile.xy + (ndc * 0.5 + 0.5) * tile.z;
        z = clip.w * 0.99;
    } else if (info.z < 1.5) {
        vec3 l = p - uLocalShadowData[b].xyz, a = abs(l);
        vec4 face = uLocalShadowData[b + 1];
        vec2 uv;
        int index;
        if (a.x >= a.y && a.x >= a.z) { z = a.x; index = l.x > 0.0 ? 0 : 1; uv = vec2(sign(l.x) * l.z, l.y); }
        else if (a.y >= a.z) { z = a.y; index = l.y > 0.0 ? 2 : 3; uv = vec2(sign(l.y) * l.x, l.z); }
        else { z = a.z; index = l.z > 0.0 ? 4 : 5; uv = vec2(-sign(l.z) * l.x, l.y); }
        if (z <= info.x) return 1.0;
        vec4 pair = uLocalShadowData[b + 2 + index / 2];
        vec2 corner = (index % 2 == 0) ? pair.xy : pair.zw;
        position = corner + (uv / (z * face.x) * 0.5 + 0.5) * face.y;
        z *= 0.99;
    } else {
        return 1.0;
    }
    float depth = texelFetch(uLocalShadowAtlas, ivec2(position), 0).r;
    return gfLocalShadowLinear(depth, info.xy) < z ? 0.0 : 1.0;
}
`;

/**
 * The local-shadow settings as the renderer keeps them (`ResolveLocalShadows`, `renderer.localShadows`).
 * @typedef {Object} LocalShadowSettings
 * @property {boolean} enabled - Draw local shadows (false keeps the values for later).
 * @property {number} atlasSize - Side of the shared depth atlas (a power of two, 512 … 8192).
 * @property {number} maxLights - Shadowed local lights per frame at most (1 … 8).
 * @property {number} minResolution - Smallest tile (a power of two, 32 … 256).
 */
