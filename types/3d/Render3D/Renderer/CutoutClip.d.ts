/**
 * The texels that can pass: alpha (bytes, row 0 = texture row 0, as the GL texture holds it) at
 * or above `threshold` (0..1). A Uint8Array of 0/1.
 */
export function PassingTexels(alpha: any, threshold: any): Uint8Array<any>;
/**
 * Per-vertex clip attributes of an indexed (or not) triangle geometry, or null when nothing can be
 * clipped. Triangles are grouped into cards (connected through shared vertices); a card is fitted
 * only when its texture mapping is affine (one pair of object-space texel axes for all its
 * triangles); every other vertex gets a huge distance (never clipped).
 * @param {{positions: Float32Array, uvs: Float32Array, indices?: Uint16Array|Uint32Array|null, vertexCount?: number}} geometry
 * @param {Uint8Array} mask PassingTexels of the texture
 * @param {number} width texture width
 * @param {number} height texture height
 * @param {{uvScale?: ArrayLike<number>, wrapS?: string, wrapT?: string}} [options]
 * @returns {{data: Float32Array, cards: number, fitted: number, keptArea: number}|null}
 */
export function FitCutoutClip(geometry: {
    positions: Float32Array;
    uvs: Float32Array;
    indices?: Uint16Array | Uint32Array | null;
    vertexCount?: number;
}, mask: Uint8Array, width: number, height: number, { uvScale, wrapS, wrapT }?: {
    uvScale?: ArrayLike<number>;
    wrapS?: string;
    wrapT?: string;
}): {
    data: Float32Array;
    cards: number;
    fitted: number;
    keptArea: number;
} | null;
/**
 * The GF_CUTOUT_CLIP form of a FoliageVertex source, or null when its edit points are missing.
 * @param {string} vertex
 * @returns {string|null}
 */
export function CutoutClipVertex(vertex: string): string | null;
/**
 * MF-04/MF-09: cut-out clip planes for foliage shadow casters (WEBGL_clip_cull_distance).
 *
 * A cut-out card rasterizes every texel of its quad and discards most of them. These planes clip
 * the card, at the rasterizer, to an 8-sided polygon (an 8-DOP in texel space) around the texels
 * that can pass the alpha test, without moving a vertex: the clip distances are affine in the
 * texture coordinate, so the kept part of each triangle is exactly a region of its texture.
 *
 * Conservative by construction (the image does not change):
 * - the passing set is every texel with alpha >= alphaTest / albedoColor.a (vertex and instance
 *   alpha <= 1 only lower the sampled alpha);
 * - any filtered sample (bilinear, trilinear, anisotropic, any box-like mip chain) is a weighted
 *   average of texels near the sample point: within R = 2 + 6.5 rho texels (Chebyshev), rho being
 *   the most texels a shadow-map pixel spans on the card. A sample can pass only if a passing
 *   texel lies within R. The vertex stage widens every plane by R;
 * - rho is bounded in the vertex stage from the card's texel axes, the light's orthographic
 *   projection and a bound on how far the wind can bend the triangle; when that bound is not
 *   finite (the card nearly edge-on to the light) or R exceeds the fitted window, nothing is
 *   clipped.
 *
 * Per vertex (locations 12-15): the 8 plane distances at R = 0 (texels), the card's object-space
 * texel axes (u, v) and the largest |G^-1| of its triangles (G: the triangle's texel edge matrix),
 * which turns a world-space bend into a texel-axis error.
 */
/** Plane normals in texel space (L1 norms 1 or 2). */
export const CLIP_NORMALS: readonly number[][];
/** Floats per vertex: 8 distances, u axis + |G^-1|, v axis + 0. */
export const CLIP_FLOATS: 16;
/** Widest footprint radius (texels) the fit covers: the window each plane looks at around a card. */
export const CLIP_WINDOW: 64;
/**
 * The vertex-stage chunk (GF_CUTOUT_CLIP; the FoliageVertex form of the standard stage). Called
 * after gl_Position with the vertex's deform matrix.
 */
export const CUTOUT_CLIP_VERTEX: "\n// MF-04/MF-09: cut-out clip planes (see CutoutClip.js).\nlayout(location = 12) in vec4 aCutoutA;\nlayout(location = 13) in vec4 aCutoutB;\nlayout(location = 14) in vec4 aCutoutU;   // object-space position per texel x, w: |G^-1|\nlayout(location = 15) in vec4 aCutoutV;   // object-space position per texel y\nuniform vec4 uCutout;                     // x: half the target size (pixels per clip unit), y: fitted window (texels), z: 1 on\nvoid gfCutoutClip(mat4 deform) {\n    float widen = 1e6;\n    if (uCutout.z > 0.0 && aCutoutU.w > 0.0 && gfInstanceTint().a <= 1.0) {\n        mat3 project = mat3(uProjection * uView);\n        vec3 wu = mat3(deform) * aCutoutU.xyz, wv = mat3(deform) * aCutoutV.xyz;\n        vec2 ju = (project * wu).xy * uCutout.x, jv = (project * wv).xy * uCutout.x;\n        // Largest wind displacement of a vertex (FoliageVariant gfFoliageOffset), so two vertices\n        // of a triangle move apart by at most twice that.\n        float strength = length(uWindForce.xy), gust = 1.0 + abs(uWindForce.z);\n        float most = strength * (1.0112 * abs(uFoliageMotion.x) * gust + 1.1662 * abs(uFoliageMotion.y) * gust + abs(uFoliageMotion.z) * (0.6 + 0.4 * gust));\n        most += 0.5 * most * most / max(uFoliageShape.x * length(deform[1].xyz), 1e-3);\n        float rows = sqrt(dot(vec3(project[0][0], project[1][0], project[2][0]), vec3(project[0][0], project[1][0], project[2][0]))\n                        + dot(vec3(project[0][1], project[1][1], project[2][1]), vec3(project[0][1], project[1][1], project[2][1]))) * uCutout.x;\n        float error = rows * 1.4143 * 2.0 * most * aCutoutU.w;\n        // Smallest singular value of the texel -> pixel map, bent by up to `error`.\n        float sigma = abs(ju.x * jv.y - ju.y * jv.x) / max(sqrt(dot(ju, ju) + dot(jv, jv)), 1e-30) - error;\n        if (sigma > 0.0) {\n            float reach = 2.0 + 6.5 / sigma;\n            if (reach <= uCutout.y) widen = reach;\n        }\n    }\n    gl_ClipDistance[0] = aCutoutA.x + widen;\n    gl_ClipDistance[1] = aCutoutA.y + widen;\n    gl_ClipDistance[2] = aCutoutA.z + widen;\n    gl_ClipDistance[3] = aCutoutA.w + widen;\n    gl_ClipDistance[4] = aCutoutB.x + 2.0 * widen;\n    gl_ClipDistance[5] = aCutoutB.y + 2.0 * widen;\n    gl_ClipDistance[6] = aCutoutB.z + 2.0 * widen;\n    gl_ClipDistance[7] = aCutoutB.w + 2.0 * widen;\n}\n";
/**
 * MF-04/MF-09: fits and texture alphas shared by every renderer of the page, keyed by what they are
 * made from: the geometry's attribute buffers (a model's accessors are views over the buffer its
 * ModelSourceCache keeps, so a model loaded again, a Play / Stop or a second view finds its fit)
 * and the texture's source (its URL, else its image). Entries go with the buffers and images.
 */
export const CutoutFitCache: Readonly<{
    alphas: Map<any, any>;
    imageAlphas: WeakMap<object, any>;
    fits: WeakMap<object, any>;
    /**
     * The level-0 alpha of `texture` (read once per source and size by `read`).
     * @param {{source?: any, image?: any, size?: number[]}} texture
     * @param {() => ({width: number, height: number, data: Uint8Array}|null)} read
     */
    Alpha(texture: {
        source?: any;
        image?: any;
        size?: number[];
    }, read: () => ({
        width: number;
        height: number;
        data: Uint8Array;
    } | null)): any;
    /**
     * The fit of `geometry` over `alpha` at `limit`, made once (`counted(true)` when made here,
     * `counted(false)` when shared).
     */
    Fit(geometry: any, alpha: any, limit: any, options: any, counted: any): any;
}>;
