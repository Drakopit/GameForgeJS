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
export const CLIP_NORMALS = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]);

/** Floats per vertex: 8 distances, u axis + |G^-1|, v axis + 0. */
export const CLIP_FLOATS = 16;

/** Widest footprint radius (texels) the fit covers: the window each plane looks at around a card. */
export const CLIP_WINDOW = 64;

const wrapIndex = (i, n, wrap) => {
    if (wrap === "clamp") return i < 0 ? 0 : i >= n ? n - 1 : i;
    if (wrap === "mirror") { const p = 2 * n, m = ((i % p) + p) % p; return m < n ? m : p - 1 - m; }
    return ((i % n) + n) % n;
};

/**
 * The texels that can pass: alpha (bytes, row 0 = texture row 0, as the GL texture holds it) at
 * or above `threshold` (0..1). A Uint8Array of 0/1.
 */
export function PassingTexels(alpha, threshold) {
    const mask = new Uint8Array(alpha.length);
    // A byte passes when byte/255 >= threshold could hold after filtering in float: compare
    // against the byte just below the threshold.
    const limit = Math.max(0, Math.floor(threshold * 255 - 1e-3));
    for (let i = 0; i < alpha.length; i++) mask[i] = alpha[i] >= limit ? 1 : 0;
    return mask;
}

/**
 * Support values (max n.p over the passing texel squares) of a texel window [x0, x1) x [y0, y1),
 * wrapped like the sampler. -Infinity when no texel passes there.
 */
function Support(mask, width, height, x0, x1, y0, y1, wrapS, wrapT) {
    const h = new Float64Array(8).fill(-Infinity);
    for (let y = y0; y < y1; y++) {
        const row = wrapIndex(y, height, wrapT) * width;
        for (let x = x0; x < x1; x++) {
            if (!mask[row + wrapIndex(x, width, wrapS)]) continue;
            // The square [x, x+1] x [y, y+1]: its farthest corner along each normal.
            for (let k = 0; k < 8; k++) {
                const [nx, ny] = CLIP_NORMALS[k];
                const value = nx * (nx > 0 ? x + 1 : x) + ny * (ny > 0 ? y + 1 : y);
                if (value > h[k]) h[k] = value;
            }
        }
    }
    return h;
}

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
export function FitCutoutClip(geometry, mask, width, height, { uvScale = [1, 1], wrapS = "repeat", wrapT = "repeat" } = {}) {
    const { positions, uvs } = geometry;
    const vertexCount = geometry.vertexCount ?? positions.length / 3;
    if (!uvs || uvs.length < vertexCount * 2) return null;
    const indices = geometry.indices ?? Uint32Array.from({ length: vertexCount }, (_, i) => i);
    const triangles = Math.floor(indices.length / 3);
    // Union-find of vertices through triangles: a card is a connected component.
    const parent = new Int32Array(vertexCount);
    for (let i = 0; i < vertexCount; i++) parent[i] = i;
    const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    for (let t = 0; t < triangles; t++) {
        const a = find(indices[3 * t]), b = find(indices[3 * t + 1]);
        parent[b] = a;
        parent[find(indices[3 * t + 2])] = a;
    }
    const sx = width * uvScale[0], sy = height * uvScale[1];
    // Per card (indexed by its root vertex): ok, axes (6), |G^-1| bound, texel bounds, area.
    const cardOf = new Int32Array(vertexCount).fill(-1);
    const ok = [], axes = [], inverse = [], bounds = [], area = [];
    for (let t = 0; t < triangles; t++) {
        const i0 = indices[3 * t], i1 = indices[3 * t + 1], i2 = indices[3 * t + 2];
        const root = find(i0);
        let card = cardOf[root];
        if (card < 0) {
            card = cardOf[root] = ok.length;
            ok.push(true); axes.push(null); inverse.push(0); bounds.push([Infinity, -Infinity, Infinity, -Infinity]); area.push(0);
        }
        if (!ok[card]) continue;
        const u0 = uvs[2 * i0] * sx, v0 = uvs[2 * i0 + 1] * sy, u1 = uvs[2 * i1] * sx, v1 = uvs[2 * i1 + 1] * sy, u2 = uvs[2 * i2] * sx, v2 = uvs[2 * i2 + 1] * sy;
        // G = [t1 - t0, t2 - t0] (texels); E = [x1 - x0, x2 - x0] (object). Axes = E G^-1.
        const g00 = u1 - u0, g10 = v1 - v0, g01 = u2 - u0, g11 = v2 - v0;
        const det = g00 * g11 - g01 * g10;
        if (!(Math.abs(det) > 1e-9)) { ok[card] = false; continue; }
        const a = g11 / det, b = -g01 / det, c = -g10 / det, d = g00 / det; // G^-1, row-major
        const axis = new Float64Array(6);
        for (let k = 0; k < 3; k++) {
            const e1 = positions[3 * i1 + k] - positions[3 * i0 + k], e2 = positions[3 * i2 + k] - positions[3 * i0 + k];
            axis[k] = e1 * a + e2 * c;      // d position / d texel x
            axis[3 + k] = e1 * b + e2 * d;  // d position / d texel y
        }
        const known = axes[card];
        if (!known) axes[card] = axis;
        else {
            let scale = 1e-12;
            for (let k = 0; k < 6; k++) scale = Math.max(scale, Math.abs(known[k]));
            for (let k = 0; k < 6; k++) if (Math.abs(axis[k] - known[k]) > 1e-3 * scale) { ok[card] = false; break; }
        }
        // Spectral norm of G^-1 <= its Frobenius norm.
        inverse[card] = Math.max(inverse[card], Math.sqrt(a * a + b * b + c * c + d * d));
        const box = bounds[card];
        box[0] = Math.min(box[0], u0, u1, u2); box[1] = Math.max(box[1], u0, u1, u2);
        box[2] = Math.min(box[2], v0, v1, v2); box[3] = Math.max(box[3], v0, v1, v2);
        area[card] += Math.abs(det) / 2;
    }
    const data = new Float32Array(vertexCount * CLIP_FLOATS);
    const supports = new Map(), support = ok.map(() => null);
    let fitted = 0, keptArea = 0, totalArea = 0;
    for (let card = 0; card < ok.length; card++) {
        totalArea += area[card];
        if (!ok[card] || !axes[card]) { keptArea += area[card]; continue; }
        const box = bounds[card];
        const x0 = Math.floor(box[0]) - CLIP_WINDOW, x1 = Math.ceil(box[1]) + CLIP_WINDOW;
        const y0 = Math.floor(box[2]) - CLIP_WINDOW, y1 = Math.ceil(box[3]) + CLIP_WINDOW;
        const key = `${x0},${x1},${y0},${y1}`;
        let h = supports.get(key);
        if (!h) {
            // Nothing passes in the window: a finite plane that drops the whole card while the
            // footprint stays inside the window.
            h = Support(mask, width, height, x0, x1, y0, y1, wrapS, wrapT).map(value => Number.isFinite(value) ? value : -1e5);
            supports.set(key, h);
        }
        support[card] = h;
        fitted++;
        keptArea += area[card] * PolygonFraction(h, box);
    }
    if (!fitted) return null;
    for (let v = 0; v < vertexCount; v++) {
        const o = v * CLIP_FLOATS, card = cardOf[find(v)], h = card >= 0 ? support[card] : null;
        if (!h) { data.fill(1e6, o, o + 8); continue; }
        const x = uvs[2 * v] * sx, y = uvs[2 * v + 1] * sy, axis = axes[card];
        for (let k = 0; k < 8; k++) data[o + k] = h[k] - (CLIP_NORMALS[k][0] * x + CLIP_NORMALS[k][1] * y);
        data[o + 8] = axis[0]; data[o + 9] = axis[1]; data[o + 10] = axis[2]; data[o + 11] = inverse[card];
        data[o + 12] = axis[3]; data[o + 13] = axis[4]; data[o + 14] = axis[5];
    }
    return { data, cards: ok.length, fitted, keptArea: totalArea > 0 ? keptArea / totalArea : 1 };
}

/** The fraction of a card's texel bounding box inside the 8-DOP at R = 0 (statistics only). */
function PolygonFraction(h, box) {
    const n = 8;
    let inside = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = box[0] + (box[1] - box[0]) * (i + 0.5) / n, y = box[2] + (box[3] - box[2]) * (j + 0.5) / n;
        let kept = true;
        for (let k = 0; k < 8 && kept; k++) kept = CLIP_NORMALS[k][0] * x + CLIP_NORMALS[k][1] * y <= h[k];
        if (kept) inside++;
    }
    return inside / (n * n);
}

/**
 * The vertex-stage chunk (GF_CUTOUT_CLIP; the FoliageVertex form of the standard stage). Called
 * after gl_Position with the vertex's deform matrix.
 */
export const CUTOUT_CLIP_VERTEX = `
// MF-04/MF-09: cut-out clip planes (see CutoutClip.js).
layout(location = 12) in vec4 aCutoutA;
layout(location = 13) in vec4 aCutoutB;
layout(location = 14) in vec4 aCutoutU;   // object-space position per texel x, w: |G^-1|
layout(location = 15) in vec4 aCutoutV;   // object-space position per texel y
uniform vec4 uCutout;                     // x: half the target size (pixels per clip unit), y: fitted window (texels), z: 1 on
void gfCutoutClip(mat4 deform) {
    float widen = 1e6;
    if (uCutout.z > 0.0 && aCutoutU.w > 0.0 && gfInstanceTint().a <= 1.0) {
        mat3 project = mat3(uProjection * uView);
        vec3 wu = mat3(deform) * aCutoutU.xyz, wv = mat3(deform) * aCutoutV.xyz;
        vec2 ju = (project * wu).xy * uCutout.x, jv = (project * wv).xy * uCutout.x;
        // Largest wind displacement of a vertex (FoliageVariant gfFoliageOffset), so two vertices
        // of a triangle move apart by at most twice that.
        float strength = length(uWindForce.xy), gust = 1.0 + abs(uWindForce.z);
        float most = strength * (1.0112 * abs(uFoliageMotion.x) * gust + 1.1662 * abs(uFoliageMotion.y) * gust + abs(uFoliageMotion.z) * (0.6 + 0.4 * gust));
        most += 0.5 * most * most / max(uFoliageShape.x * length(deform[1].xyz), 1e-3);
        float rows = sqrt(dot(vec3(project[0][0], project[1][0], project[2][0]), vec3(project[0][0], project[1][0], project[2][0]))
                        + dot(vec3(project[0][1], project[1][1], project[2][1]), vec3(project[0][1], project[1][1], project[2][1]))) * uCutout.x;
        float error = uCutout.w > 0.0 ? 0.0 : rows * 1.4143 * 2.0 * most * aCutoutU.w; // exp diagnostic
        // Smallest singular value of the texel -> pixel map, bent by up to \`error\`.
        float sigma = abs(ju.x * jv.y - ju.y * jv.x) / max(sqrt(dot(ju, ju) + dot(jv, jv)), 1e-30) - error;
        if (sigma > 0.0) {
            float reach = 2.0 + 6.5 / sigma;
            if (reach <= uCutout.y) widen = reach;
        }
    }
    gl_ClipDistance[0] = aCutoutA.x + widen;
    gl_ClipDistance[1] = aCutoutA.y + widen;
    gl_ClipDistance[2] = aCutoutA.z + widen;
    gl_ClipDistance[3] = aCutoutA.w + widen;
    gl_ClipDistance[4] = aCutoutB.x + 2.0 * widen;
    gl_ClipDistance[5] = aCutoutB.y + 2.0 * widen;
    gl_ClipDistance[6] = aCutoutB.z + 2.0 * widen;
    gl_ClipDistance[7] = aCutoutB.w + 2.0 * widen;
}
`;

/**
 * The GF_CUTOUT_CLIP form of a FoliageVertex source, or null when its edit points are missing.
 * @param {string} vertex
 * @returns {string|null}
 */
export function CutoutClipVertex(vertex) {
    const version = "#version 300 es\n";
    const emit = "\nvoid gfEmitVertex(";
    const position = "    gl_Position = uProjection * uView * worldPosition;\n}";
    if (!vertex.startsWith(version) || vertex.indexOf(emit) < 0 || vertex.indexOf(position) < 0 || vertex.indexOf(position) !== vertex.lastIndexOf(position)) return null;
    return version + "#extension GL_ANGLE_clip_cull_distance : require\n" + vertex.slice(version.length)
        .replace(emit, CUTOUT_CLIP_VERTEX + emit)
        .replace(position, position.slice(0, -1) + "    gfCutoutClip(deform);\n}");
}

const bufferIds = new WeakMap();
let nextBufferId = 1;
const idOf = object => {
    let id = bufferIds.get(object);
    if (!id) bufferIds.set(object, id = nextBufferId++);
    return id;
};
const viewKey = view => view ? `${idOf(view.buffer)}:${view.byteOffset}:${view.length}` : "-";

/**
 * MF-04/MF-09: fits and texture alphas shared by every renderer of the page, keyed by what they are
 * made from: the geometry's attribute buffers (a model's accessors are views over the buffer its
 * ModelSourceCache keeps, so a model loaded again, a Play / Stop or a second view finds its fit)
 * and the texture's source (its URL, else its image). Entries go with the buffers and images.
 */
export const CutoutFitCache = Object.freeze({
    alphas: new Map(),
    imageAlphas: new WeakMap(),
    fits: new WeakMap(),

    /**
     * The level-0 alpha of `texture` (read once per source and size by `read`).
     * @param {{source?: any, image?: any, size?: number[]}} texture
     * @param {() => ({width: number, height: number, data: Uint8Array}|null)} read
     */
    Alpha(texture, read) {
        const size = `${texture.size?.[0]}x${texture.size?.[1]}`;
        const source = typeof texture.source === "string" ? texture.source : null;
        const image = source ? null : texture.image ?? texture.source;
        const table = source ? this.alphas : image && typeof image === "object" ? this.imageAlphas : null;
        const key = source ? `${source}#${size}` : image;
        let entry = table?.get(key);
        if (entry && (source || entry.size === size)) return entry.alpha;
        const alpha = read();
        if (alpha && table) table.set(key, { size, alpha });
        return alpha;
    },

    /**
     * The fit of `geometry` over `alpha` at `limit`, made once (`counted(true)` when made here,
     * `counted(false)` when shared).
     */
    Fit(geometry, alpha, limit, options, counted) {
        const positions = geometry.positions;
        const key = [viewKey(geometry.uvs), viewKey(geometry.indices), viewKey(geometry.colors), idOf(alpha.data), limit,
            options.uvScale[0], options.uvScale[1], options.wrapS, options.wrapT].join("/");
        let table = this.fits.get(positions.buffer);
        if (!table) this.fits.set(positions.buffer, table = new Map());
        const full = `${positions.byteOffset}:${positions.length}/${key}`;
        if (table.has(full)) { counted(false); return table.get(full); }
        const result = FitCutoutClip(geometry, PassingTexels(alpha.data, limit), alpha.width, alpha.height, options);
        table.set(full, result);
        counted(true);
        return result;
    },
});
