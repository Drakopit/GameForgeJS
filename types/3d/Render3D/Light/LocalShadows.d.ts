/**
 * Checks a `localShadows` value: `undefined`, `null`, a boolean or an object of LOCAL_SHADOW_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths.
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateLocalShadows(value: unknown, path: string): {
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
 * The settings a renderer keeps: null for `false` / `null` (no local shadows), the defaults for
 * `true` / `undefined`, else the object over the defaults. Throws on an invalid value.
 * @param {unknown} value
 * @returns {LocalShadowSettings|null}
 */
export function ResolveLocalShadows(value: unknown): LocalShadowSettings | null;
/**
 * A view matrix (column-major) looking along `forward` from `eye` with `up` (both unit and
 * orthogonal): rows R = F × U, U, −F.
 * @param {Float32Array|Float64Array|number[]} out
 * @param {ArrayLike<number>} eye
 * @param {ArrayLike<number>} forward
 * @param {ArrayLike<number>} up
 */
export function ShadowViewMatrix(out: Float32Array | Float64Array | number[], eye: ArrayLike<number>, forward: ArrayLike<number>, up: ArrayLike<number>): number[] | Float64Array<ArrayBufferLike> | Float32Array<ArrayBufferLike>;
/**
 * A square perspective projection (column-major) whose edge is at `tanHalf` (x / z and y / z).
 * @param {Float32Array|Float64Array|number[]} out
 * @param {number} tanHalf
 * @param {number} near
 * @param {number} far
 */
export function ShadowProjection(out: Float32Array | Float64Array | number[], tanHalf: number, near: number, far: number): number[] | Float64Array<ArrayBufferLike> | Float32Array<ArrayBufferLike>;
/**
 * A unit `up` for a spot looking along `forward` (world Y, or Z when the spot points up or down),
 * orthogonalized: U = R × F with R = normalize(F × Y).
 * @param {ArrayLike<number>} forward - Unit direction.
 * @returns {number[]}
 */
export function SpotUp(forward: ArrayLike<number>): number[];
/** The guard band of a point light's cube face (texels on each side), so the filter never leaves the face. */
export function CubeGuard(filter: any): 2 | 6;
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
export function PackShadowTiles(tiles: {
    size: number;
    x?: number;
    y?: number;
}[], atlas: number, cell: number): boolean;
/** Smallest power of two ≥ value (≥ 1). */
export function NextPowerOfTwo(value: any): number;
/**
 * A light's screen-size priority: its range over its distance to the camera (a light the camera
 * stands in has its range at least) × `shadowPriority`. 0 when its range sphere is outside the view
 * (`planes`: six normalized frustum planes, a x + b y + c z + d ≥ 0 inside).
 * @param {{position?: number[], range?: number, shadowPriority?: number}} light
 * @param {ArrayLike<number>} eye
 * @param {ArrayLike<number>|null} planes
 * @returns {number}
 */
export function LocalShadowPriority(light: {
    position?: number[];
    range?: number;
    shadowPriority?: number;
}, eye: ArrayLike<number>, planes: ArrayLike<number> | null): number;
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
export function AllocateLocalShadows(entries: {
    priority: number;
    pixels: number;
    requested: number;
    faces: number;
    previous: number;
    wanted?: number;
    size?: number;
    tiles?: {
        size: number;
        x?: number;
        y?: number;
    }[];
}[], settings: {
    atlasSize: number;
    minResolution: number;
}): number;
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
export function LocalShadowFragment(fragment: string): string | null;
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
export const MAX_LOCAL_SHADOWS: 8;
/** vec4 rows of one record in `uLocalShadowData`. */
export const LOCAL_SHADOW_RECORD: 7;
/** The `shadowFilter` values of point and spot lights. */
export const LOCAL_SHADOW_FILTERS: readonly ["pcf", "pcss"];
/** The `shadowUpdate` values of point and spot lights. */
export const LOCAL_SHADOW_UPDATES: readonly ["auto", "always"];
/** Defaults of `localShadows: true` (and of the keys an object leaves out). */
export const LOCAL_SHADOW_DEFAULTS: Readonly<{
    enabled: true;
    atlasSize: 2048;
    maxLights: 8;
    minResolution: 64;
}>;
/**
 * The local-shadow settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.localShadows` and of `WebGL3DRenderer({ localShadows })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const LOCAL_SHADOW_FIELDS: readonly Readonly<SchemaField>[];
/**
 * Cube faces of a point light's six tiles: forward axis F, up U and right R = F × U (so R × U = −F,
 * a right-handed GL camera looking down −Z). The GLSL in LOCAL_SHADOW_CHUNK picks the same faces.
 */
export const CUBE_FACES: readonly Readonly<{
    right: number[];
    forward: number[];
    up: number[];
}>[];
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
export const LOCAL_SHADOW_CHUNK: "// GF_LOCAL_SHADOWS (AAA-09): point and spot light shadows from one depth atlas (Light/LocalShadows.js).\nuniform highp sampler2D uLocalShadowAtlas;   // DEPTH_COMPONENT24, NEAREST\nuniform vec4 uLocalShadowData[56];\nuniform int uLocalShadowPoint[4];             // the record of each point slot (-1: unshadowed)\nuniform int uLocalShadowSpot[2];              // the record of each spot slot\nuniform int uLocalShadowTaps;                 // 16 (MF-29: the filter loops' bound, not a constant)\n#ifdef GF_CONTACT_SHADOWS\nfloat gfContactShadow(int channel);\n#endif\n\n// View distance of a window depth (near, far).\nfloat gfLocalShadowLinear(float depth, vec2 nf) {\n    return 2.0 * nf.x * nf.y / (nf.y + nf.x - (depth * 2.0 - 1.0) * (nf.y - nf.x));\n}\n// The receiver plane (Isidoro 2006): over a planar receiver, 1 / z of a perspective map is affine\n// in its texel position, so every tap compares the depth stored at a texel centre against the\n// receiver's own depth along that texel's ray (no acne from wide kernels or grazing light).\n// plane = (1/z at the receiver's position, d(1/z) / d(texel)); bias in world units.\nfloat gfLocalShadowTest(vec2 texel, vec4 bounds, vec2 position, vec3 plane, float bias, vec2 nf) {\n    vec2 c = floor(clamp(texel, bounds.xy, bounds.zw)) + 0.5;\n    float z = 1.0 / max(plane.x + dot(plane.yz, c - position), 1e-6) - bias;\n    return gfLocalShadowLinear(texelFetch(uLocalShadowAtlas, ivec2(c), 0).r, nf) < z ? 0.0 : 1.0;\n}\nconst vec2 GF_LOCAL_POISSON[16] = vec2[16](\n    vec2(-0.94201624, -0.39906216), vec2(0.94558609, -0.76890725), vec2(-0.09418410, -0.92938870), vec2(0.34495938, 0.29387760),\n    vec2(-0.91588581, 0.45771432), vec2(-0.81544232, -0.87912464), vec2(-0.38277543, 0.27676845), vec2(0.97484398, 0.75648379),\n    vec2(0.44323325, -0.97511554), vec2(0.53742981, -0.47373420), vec2(-0.26496911, -0.41893023), vec2(0.79197514, 0.19090188),\n    vec2(-0.24188840, 0.99706507), vec2(-0.81409955, 0.91437590), vec2(0.19984126, 0.78641367), vec2(0.14383161, -0.14100790)\n);\n\n// MF-29: one filter for both modes, so the program holds one copy of the 16-tap loop, and loop\n// bounds the compiler cannot unroll (uLocalShadowTaps = 16, set per program): the light loop inlines this; two\n// unrolled filter bodies were ~20 % of these programs' link time on D3D11.\n// PCF (lightSize 0): a 3 x 3 box of bilinear depth tests, 4 x 4 texels weighted (1 - f, 1, 1, f)\n// per axis. PCSS-lite (lightSize > 0): blockers within half the light's size (in texels at the\n// receiver), then a Poisson filter of radius = penumbra / 2 = lightSize · (z − blocker) / blocker / 2,\n// at most maxRadius texels; no blocker: lit.\nfloat gfLocalShadowFilter(vec2 position, vec4 bounds, vec3 plane, float bias, vec2 nf, float texelWorld, float lightSize, float maxRadius) {\n    bool pcss = lightSize > 0.0;\n    mat2 rotation = mat2(1.0);\n    float radius = 1.0;\n    if (pcss) {\n        float angle = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));\n        rotation = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));\n        float search = clamp(0.5 * lightSize / texelWorld, 1.0, maxRadius);\n        float z0 = 1.0 / plane.x;\n        float blockers = 0.0, blocker = 0.0;\n        for (int i = 0; i < uLocalShadowTaps; i++) {\n            vec2 c = floor(clamp(position + rotation * GF_LOCAL_POISSON[i] * search, bounds.xy, bounds.zw)) + 0.5;\n            float d = gfLocalShadowLinear(texelFetch(uLocalShadowAtlas, ivec2(c), 0).r, nf);\n            if (d < 1.0 / max(plane.x + dot(plane.yz, c - position), 1e-6) - bias) { blockers += 1.0; blocker += d; }\n        }\n        if (blockers < 0.5) return 1.0;\n        blocker /= blockers;\n        radius = clamp(0.5 * lightSize * (z0 - blocker) / max(blocker, 1e-4) / texelWorld, 1.0, maxRadius);\n    }\n    vec2 base = floor(position - 0.5);\n    vec2 f = position - 0.5 - base;\n    vec4 wx = vec4(1.0 - f.x, 1.0, 1.0, f.x), wy = vec4(1.0 - f.y, 1.0, 1.0, f.y);\n    float sum = 0.0;\n    for (int k = 0; k < uLocalShadowTaps; k++) {\n        vec2 tap;\n        float w;\n        if (pcss) { tap = position + rotation * GF_LOCAL_POISSON[k] * radius; w = 1.0 / 16.0; }\n        else { int i = k % 4, j = k / 4; tap = base + vec2(float(i) - 0.5, float(j) - 0.5); w = wx[i] * wy[j] / 9.0; }\n        sum += w * gfLocalShadowTest(tap, bounds, position, plane, bias, nf);\n    }\n    return sum;\n}\n// The geometric normal (screen derivatives; before any non-uniform branch), on the shading normal's side.\nvec3 gfLocalShadowNormal(vec3 worldPosition, vec3 normal) {\n    vec3 n = cross(dFdx(worldPosition), dFdy(worldPosition));\n    float l = length(n);\n    n = l > 1e-12 ? n / l : normal;\n    return dot(n, normal) < 0.0 ? -n : n;\n}\n// Where a world point falls in a record's tile: (atlas texel x, y, distance along the view axis).\n// MF-29: one projective transform per lookup (a spot's view-projection, or the point light's cube\n// face as a matrix), set up once and applied to the receiver point and its two plane neighbours.\nvec3 gfLocalShadowAt(mat4 projection, vec3 tile, vec3 p) {\n    vec4 c = projection * vec4(p, 1.0);\n    return vec3(tile.xy + (c.xy / c.w * 0.5 + 0.5) * tile.z, c.w);\n}\n// Visibility (1 = lit) of one local light's record at a surface point.\nfloat gfLocalShadow(int record, vec3 worldPosition, vec3 geometricNormal) {\n    if (record < 0) return 1.0;\n    int b = record * 7;\n    vec4 params = uLocalShadowData[b + 5];\n    vec4 info = uLocalShadowData[b + 6];\n    float visibility = 1.0;\n    if (info.z < 1.5) {\n        bool point = info.z > 0.5;\n        // Texel size at the receiver: spot from its tile, point from its face (with the guard band).\n        vec4 tile = point ? uLocalShadowData[b + 1].yxzw : uLocalShadowData[b + 4].zwxy;   // x: size, y: tan half-angle, z: max radius (point)\n        mat4 projection = mat4(uLocalShadowData[b], uLocalShadowData[b + 1], uLocalShadowData[b + 2], uLocalShadowData[b + 3]);\n        float distance0;\n        if (point) {\n            vec3 a = abs(worldPosition - uLocalShadowData[b].xyz);\n            distance0 = max(a.x, max(a.y, a.z));\n        } else {\n            distance0 = (projection * vec4(worldPosition, 1.0)).w;\n        }\n        float texelWorld = 2.0 * max(distance0, info.x) * tile.y / tile.x;\n        vec3 p = worldPosition + geometricNormal * (params.y * texelWorld);\n        vec3 area;      // the tile: origin x, y, size\n        vec4 bounds;\n        if (point) {\n            // The cube face (CUBE_FACES) the point falls in, as rows of q = R (p - light): q.xy over\n            // q.z * tan half-angle is its position on the face, q.z the distance along its axis.\n            vec3 origin = uLocalShadowData[b].xyz, l = p - origin, a = abs(l);\n            int face = a.x >= a.y && a.x >= a.z ? (l.x > 0.0 ? 0 : 1) : a.y >= a.z ? (l.y > 0.0 ? 2 : 3) : (l.z > 0.0 ? 4 : 5);\n            float s = face % 2 == 0 ? 1.0 : -1.0;\n            vec3 r0 = face < 2 ? vec3(0.0, 0.0, s) : face < 4 ? vec3(s, 0.0, 0.0) : vec3(-s, 0.0, 0.0);\n            vec3 r1 = face < 2 || face >= 4 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);\n            vec3 r2 = face < 2 ? vec3(s, 0.0, 0.0) : face < 4 ? vec3(0.0, s, 0.0) : vec3(0.0, 0.0, s);\n            float t = tile.y;\n            projection = transpose(mat4(vec4(r0 / t, -dot(r0, origin) / t), vec4(r1 / t, -dot(r1, origin) / t), vec4(0.0), vec4(r2, -dot(r2, origin))));\n            vec4 pair = uLocalShadowData[b + 2 + face / 2];\n            area = vec3((face % 2 == 0) ? pair.xy : pair.zw, tile.x);\n            bounds = vec4(area.xy + 0.5, area.xy + tile.x - 0.5);\n        } else {\n            vec4 spotTile = uLocalShadowData[b + 4];\n            area = spotTile.xyz;\n            bounds = vec4(spotTile.xy + 0.5, spotTile.xy + spotTile.z - 0.5);\n        }\n        vec3 p0 = gfLocalShadowAt(projection, area, p);\n        bool inside = point || (all(greaterThanEqual(p0.xy, area.xy)) && all(lessThanEqual(p0.xy, area.xy + area.z)));\n        if (inside && p0.z > info.x && p0.z < info.y) {\n            // Two points on the receiver's plane, a few texels away, in the same tile: the plane's 1/z gradient.\n            vec3 t1 = normalize(cross(geometricNormal, abs(geometricNormal.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));\n            vec3 t2 = cross(geometricNormal, t1);\n            vec3 p1 = gfLocalShadowAt(projection, area, p + t1 * (2.0 * texelWorld));\n            vec3 p2 = gfLocalShadowAt(projection, area, p + t2 * (2.0 * texelWorld));\n            float w0 = 1.0 / p0.z;\n            vec2 d1 = p1.xy - p0.xy, d2 = p2.xy - p0.xy;\n            float a1 = 1.0 / p1.z - w0, a2 = 1.0 / p2.z - w0;\n            float det = d1.x * d2.y - d1.y * d2.x;\n            vec2 g = abs(det) > 1e-8 && p1.z > 0.0 && p2.z > 0.0 ? vec2(d2.y * a1 - d1.y * a2, d1.x * a2 - d2.x * a1) / det : vec2(0.0);\n            // At most a quarter of 1/z per texel (surfaces almost edge-on to the light).\n            float gl = length(g);\n            if (gl > 0.25 * w0) g *= 0.25 * w0 / gl;\n            vec3 plane = vec3(w0, g);\n            float bias = params.x * texelWorld;\n            visibility = gfLocalShadowFilter(p0.xy, bounds, plane, bias, info.xy, texelWorld, params.z, point ? tile.z : 16.0);\n        }\n    }\n#ifdef GF_CONTACT_SHADOWS\n    if (info.w > 0.5) visibility *= gfContactShadow(int(info.w + 0.5));\n#endif\n    return mix(1.0 - params.w, 1.0, visibility);\n}\n";
/**
 * G15 with AAA-09: the volumetric march's lookup of a local light's shadow (one depth test at the
 * march point, no filter: the blur smooths it). Uses the lit programs' record layout; needs
 * `uLocalShadowAtlas` / `uLocalShadowData` (declared here) and `uVolPointShadow` / `uVolSpotShadow`.
 */
export const VOLUMETRIC_LOCAL_SHADOW_CHUNK: "uniform highp sampler2D uLocalShadowAtlas;\nuniform vec4 uLocalShadowData[56];\nuniform int uVolPointShadow[4];\nuniform int uVolSpotShadow[2];\nfloat gfLocalShadowLinear(float depth, vec2 nf) {\n    return 2.0 * nf.x * nf.y / (nf.y + nf.x - (depth * 2.0 - 1.0) * (nf.y - nf.x));\n}\nfloat gfVolLocalShadow(int record, vec3 p) {\n    if (record < 0) return 1.0;\n    int b = record * 7;\n    vec4 info = uLocalShadowData[b + 6];\n    vec2 position;\n    float z;\n    if (info.z < 0.5) {\n        mat4 m = mat4(uLocalShadowData[b], uLocalShadowData[b + 1], uLocalShadowData[b + 2], uLocalShadowData[b + 3]);\n        vec4 tile = uLocalShadowData[b + 4];\n        vec4 clip = m * vec4(p, 1.0);\n        vec2 ndc = clip.xy / clip.w;\n        if (clip.w <= info.x || any(greaterThan(abs(ndc), vec2(1.0)))) return 1.0;\n        position = tile.xy + (ndc * 0.5 + 0.5) * tile.z;\n        z = clip.w * 0.99;\n    } else if (info.z < 1.5) {\n        vec3 l = p - uLocalShadowData[b].xyz, a = abs(l);\n        vec4 face = uLocalShadowData[b + 1];\n        vec2 uv;\n        int index;\n        if (a.x >= a.y && a.x >= a.z) { z = a.x; index = l.x > 0.0 ? 0 : 1; uv = vec2(sign(l.x) * l.z, l.y); }\n        else if (a.y >= a.z) { z = a.y; index = l.y > 0.0 ? 2 : 3; uv = vec2(sign(l.y) * l.x, l.z); }\n        else { z = a.z; index = l.z > 0.0 ? 4 : 5; uv = vec2(-sign(l.z) * l.x, l.y); }\n        if (z <= info.x) return 1.0;\n        vec4 pair = uLocalShadowData[b + 2 + index / 2];\n        vec2 corner = (index % 2 == 0) ? pair.xy : pair.zw;\n        position = corner + (uv / (z * face.x) * 0.5 + 0.5) * face.y;\n        z *= 0.99;\n    } else {\n        return 1.0;\n    }\n    float depth = texelFetch(uLocalShadowAtlas, ivec2(position), 0).r;\n    return gfLocalShadowLinear(depth, info.xy) < z ? 0.0 : 1.0;\n}\n";
/**
 * The local-shadow settings as the renderer keeps them (`ResolveLocalShadows`, `renderer.localShadows`).
 */
export type LocalShadowSettings = {
    /**
     * - Draw local shadows (false keeps the values for later).
     */
    enabled: boolean;
    /**
     * - Side of the shared depth atlas (a power of two, 512 … 8192).
     */
    atlasSize: number;
    /**
     * - Shadowed local lights per frame at most (1 … 8).
     */
    maxLights: number;
    /**
     * - Smallest tile (a power of two, 32 … 256).
     */
    minResolution: number;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
