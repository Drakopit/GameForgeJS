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
 * @param {{positions: Float32Array, uvs: Float32Array, indices?: Uint16Array|Uint32Array, vertexCount: number}} geometry
 * @param {Uint8Array} mask PassingTexels of the texture
 * @param {number} width texture width
 * @param {number} height texture height
 * @param {{uvScale?: number[], wrapS?: string, wrapT?: string}} [options]
 * @returns {{data: Float32Array, cards: number, fitted: number, keptArea: number}|null}
 */
export function FitCutoutClip(geometry, mask, width, height, { uvScale = [1, 1], wrapS = "repeat", wrapT = "repeat" } = {}) {
    const { positions, uvs } = geometry;
    const vertexCount = geometry.vertexCount ?? positions.length / 3;
    if (!uvs || uvs.length < vertexCount * 2) return null;
    const indices = geometry.indices ?? Uint32Array.from({ length: vertexCount }, (_, i) => i);
    const triangles = Math.floor(indices.length / 3);
    // Union-find of vertices through triangles: a card is a connected component.
    const parent = Int32Array.from({ length: vertexCount }, (_, i) => i);
    const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    for (let t = 0; t < triangles; t++) {
        const a = find(indices[3 * t]), b = find(indices[3 * t + 1]), c = find(indices[3 * t + 2]);
        parent[b] = a; parent[find(c)] = a;
    }
    const sx = width * uvScale[0], sy = height * uvScale[1];
    const texel = (i, out) => { out[0] = uvs[2 * i] * sx; out[1] = uvs[2 * i + 1] * sy; return out; };
    const cards = new Map();
    const p0 = [0, 0], p1 = [0, 0], p2 = [0, 0];
    for (let t = 0; t < triangles; t++) {
        const i0 = indices[3 * t], i1 = indices[3 * t + 1], i2 = indices[3 * t + 2];
        const root = find(i0);
        let card = cards.get(root);
        if (!card) cards.set(root, card = { ok: true, axes: null, inverse: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, area: 0 });
        if (!card.ok) continue;
        texel(i0, p0); texel(i1, p1); texel(i2, p2);
        // G = [t1 - t0, t2 - t0] (texels); E = [x1 - x0, x2 - x0] (object). Axes = E G^-1.
        const g00 = p1[0] - p0[0], g10 = p1[1] - p0[1], g01 = p2[0] - p0[0], g11 = p2[1] - p0[1];
        const det = g00 * g11 - g01 * g10;
        if (!(Math.abs(det) > 1e-9)) { card.ok = false; continue; }
        const inv = [g11 / det, -g01 / det, -g10 / det, g00 / det]; // G^-1, row-major
        const axes = new Float64Array(6);
        for (let c = 0; c < 3; c++) {
            const e1 = positions[3 * i1 + c] - positions[3 * i0 + c], e2 = positions[3 * i2 + c] - positions[3 * i0 + c];
            axes[c] = e1 * inv[0] + e2 * inv[2];      // d position / d texel x
            axes[3 + c] = e1 * inv[1] + e2 * inv[3];  // d position / d texel y
        }
        if (!card.axes) card.axes = axes;
        else {
            const scale = Math.max(...card.axes.map(Math.abs), 1e-12);
            for (let k = 0; k < 6; k++) if (Math.abs(axes[k] - card.axes[k]) > 1e-3 * scale) { card.ok = false; break; }
        }
        // Spectral norm of G^-1 <= its Frobenius norm.
        card.inverse = Math.max(card.inverse, Math.hypot(...inv));
        for (const p of [p0, p1, p2]) {
            card.x0 = Math.min(card.x0, p[0]); card.x1 = Math.max(card.x1, p[0]);
            card.y0 = Math.min(card.y0, p[1]); card.y1 = Math.max(card.y1, p[1]);
        }
        card.area += Math.abs(det) / 2;
    }
    const data = new Float32Array(vertexCount * CLIP_FLOATS);
    // Never clipped: distances far positive, no axes (w = 0 turns the planes off in the shader).
    for (let v = 0; v < vertexCount; v++) data.fill(1e6, v * CLIP_FLOATS, v * CLIP_FLOATS + 8);
    const supports = new Map();
    let fitted = 0, keptArea = 0, totalArea = 0;
    const member = new Map();
    for (let v = 0; v < vertexCount; v++) { const r = find(v); if (cards.has(r)) (member.get(r) ?? member.set(r, []).get(r)).push(v); }
    for (const [root, card] of cards) {
        totalArea += card.area;
        if (!card.ok || !card.axes) { keptArea += card.area; continue; }
        const x0 = Math.floor(card.x0) - CLIP_WINDOW, x1 = Math.ceil(card.x1) + CLIP_WINDOW;
        const y0 = Math.floor(card.y0) - CLIP_WINDOW, y1 = Math.ceil(card.y1) + CLIP_WINDOW;
        const key = `${x0},${x1},${y0},${y1}`;
        let h = supports.get(key);
        if (!h) supports.set(key, h = Support(mask, width, height, x0, x1, y0, y1, wrapS, wrapT));
        fitted++;
        // Nothing passes in the window: the planes still clip (to an empty polygon) only while the
        // footprint stays inside the window; keep a finite plane that drops the whole card.
        const support = h.map(value => Number.isFinite(value) ? value : -1e5);
        for (const v of member.get(root) ?? []) {
            texel(v, p0);
            const o = v * CLIP_FLOATS;
            for (let k = 0; k < 8; k++) {
                const [nx, ny] = CLIP_NORMALS[k];
                data[o + k] = support[k] - (nx * p0[0] + ny * p0[1]);
            }
            data[o + 8] = card.axes[0]; data[o + 9] = card.axes[1]; data[o + 10] = card.axes[2];
            data[o + 11] = card.inverse;
            data[o + 12] = card.axes[3]; data[o + 13] = card.axes[4]; data[o + 14] = card.axes[5];
            data[o + 15] = 0;
        }
        keptArea += card.area * PolygonFraction(support, card);
    }
    if (!fitted) return null;
    return { data, cards: cards.size, fitted, keptArea: totalArea > 0 ? keptArea / totalArea : 1 };
}

/** The fraction of a card's texel bounding box inside the 8-DOP at R = 0 (statistics only). */
function PolygonFraction(h, card) {
    const nx = 32, ny = 32;
    let inside = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = card.x0 + (card.x1 - card.x0) * (i + 0.5) / nx, y = card.y0 + (card.y1 - card.y0) * (j + 0.5) / ny;
        let ok = true;
        for (let k = 0; k < 8 && ok; k++) ok = CLIP_NORMALS[k][0] * x + CLIP_NORMALS[k][1] * y <= h[k];
        if (ok) inside++;
    }
    return inside / (nx * ny);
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
uniform vec4 uCutout;                     // x: half the target size (pixels per clip unit), y: fitted window (texels), z: 1 on, w: diagnostic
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
        // Diagnostic (uCutout.w = 1, exp only): no wind bound, to measure what a tighter bound would give.
        float error = uCutout.w > 0.0 ? 0.0 : rows * 1.4143 * 2.0 * most * aCutoutU.w;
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
