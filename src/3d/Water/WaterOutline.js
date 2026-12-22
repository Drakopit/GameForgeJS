// @ts-check
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";

/**
 * DEM-02: the free outline of a `Water3D` (a pond that meets a channel, a pool between roots): a
 * closed polygon of `[x, z]` points in the node's space instead of the `size` rectangle.
 *
 * The surface is the node's grid (`subdivision` cells across the outline's longer side) clipped to
 * the polygon: cells wholly inside stay two triangles, cells on the edge take their share of the
 * outline's ear-clipped triangles (each cut to the cell), so the mesh
 * keeps the rectangle's density for waves and fog and its border is the outline itself. Its UV
 * carries the distance to the shore (u = distance / (2 × the deepest distance), v = 0.5), so the
 * WaterMaterial's shoreline and bank foam, which read the distance to the UV edges, follow the
 * outline: a square outline shades as the `size` rectangle of the same side.
 */

/**
 * The outline of a `Water` component: three or more finite `[x, z]` points, or null (the `size`
 * rectangle). A closing point equal to the first is dropped.
 * @param {unknown} value
 * @returns {number[][] | null}
 */
export function ResolveWaterOutline(value) {
    if (!Array.isArray(value)) return null;
    const points = [];
    for (const point of value) {
        if (!Array.isArray(point) || point.length < 2) return null;
        const x = Number(point[0]), z = Number(point[1]);
        if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
        const last = points[points.length - 1];
        if (!last || last[0] !== x || last[1] !== z) points.push([x, z]);
    }
    if (points.length > 1 && points[0][0] === points[points.length - 1][0] && points[0][1] === points[points.length - 1][1]) points.pop();
    return points.length >= 3 && Math.abs(SignedArea(points)) > 1e-9 ? points : null;
}

/** Twice the signed area of a polygon in x/z (positive: counter-clockwise seen from +y with x right, z down). @param {number[][]} points */
function SignedArea(points) {
    let area = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) area += points[j][0] * points[i][1] - points[i][0] * points[j][1];
    return area;
}

/**
 * Signed distance from a point to a polygon's border: negative inside (even-odd rule).
 * @param {number[][]} points @param {number} x @param {number} z
 */
export function OutlineDistance(points, x, z) {
    let best = Infinity, inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[j], b = points[i], ax = a[0], az = a[1], bx = b[0], bz = b[1];
        if ((az > z) !== (bz > z) && x < ax + (z - az) * (bx - ax) / (bz - az)) inside = !inside;
        const ex = bx - ax, ez = bz - az;
        const length = ex * ex + ez * ez;
        const t = length > 0 ? Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / length)) : 0;
        best = Math.min(best, Math.hypot(x - (ax + ex * t), z - (az + ez * t)));
    }
    return inside ? -best : best;
}

/** Sutherland–Hodgman: a convex polygon clipped to an axis-aligned cell. @param {number[][]} polygon */
function ClipToCell(polygon, x0, z0, x1, z1) {
    const planes = [[0, x0, 1], [0, x1, -1], [1, z0, 1], [1, z1, -1]];
    let result = polygon;
    for (const [axis, value, sign] of planes) {
        if (!result.length) break;
        const input = result;
        result = [];
        for (let i = 0; i < input.length; i++) {
            const current = input[i], previous = input[(i + input.length - 1) % input.length];
            const dc = (current[axis] - value) * sign, dp = (previous[axis] - value) * sign;
            if (dc >= 0) {
                if (dp < 0) result.push(Lerp(previous, current, dp / (dp - dc)));
                result.push(current);
            } else if (dp >= 0) result.push(Lerp(previous, current, dp / (dp - dc)));
        }
    }
    return result;
}

const Lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const Cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/**
 * Ear clipping of a simple polygon (positive `SignedArea`): its triangles as point triples. A
 * vertex on an ear's border blocks it unless it is one of the ear's corners.
 * @param {number[][]} polygon
 * @returns {number[][][]}
 */
function EarClip(polygon) {
    const ring = polygon.map((_, index) => index);
    const triangles = [];
    const blocks = (a, b, c, p) => Cross(a, b, p) >= 0 && Cross(b, c, p) >= 0 && Cross(c, a, p) >= 0;
    while (ring.length > 3) {
        let clipped = false;
        for (let i = 0; i < ring.length; i++) {
            const ia = ring[(i + ring.length - 1) % ring.length], ib = ring[i], ic = ring[(i + 1) % ring.length];
            const a = polygon[ia], b = polygon[ib], c = polygon[ic];
            const turn = Cross(a, b, c);
            if (turn < 0) continue;
            if (turn > 0 && ring.some(k => {
                const p = polygon[k];
                return k !== ia && k !== ib && k !== ic && !Same(p, a) && !Same(p, b) && !Same(p, c) && blocks(a, b, c, p);
            })) continue;
            if (turn > 0) triangles.push([a, b, c]);
            ring.splice(i, 1);
            clipped = true;
            break;
        }
        // Not simple (a self-crossing outline): close it with a fan rather than loop.
        if (!clipped) {
            for (let i = 1; i < ring.length - 1; i++) triangles.push([polygon[ring[0]], polygon[ring[i]], polygon[ring[i + 1]]]);
            return triangles;
        }
    }
    if (Cross(polygon[ring[0]], polygon[ring[1]], polygon[ring[2]]) > 0) triangles.push(ring.map(k => polygon[k]));
    return triangles;
}

const Same = (a, b) => a[0] === b[0] && a[1] === b[1];

/**
 * The surface mesh of an outline: its grid clipped to the polygon, the shore distance in its UV.
 * @param {number[][]} outline - From ResolveWaterOutline.
 * @param {number} [subdivision=32] - Cells across the outline's longer side.
 * @returns {Geometry3D}
 */
export function WaterOutlineGeometry(outline, subdivision = 32) {
    const points = SignedArea(outline) > 0 ? outline : [...outline].reverse();
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const [x, z] of points) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    const cell = Math.max(maxX - minX, maxZ - minZ) / Math.max(1, Math.round(subdivision));
    const columns = Math.max(1, Math.ceil((maxX - minX) / cell - 1e-9)), rows = Math.max(1, Math.ceil((maxZ - minZ) / cell - 1e-9));
    const half = cell * Math.SQRT1_2;
    /** @type {number[][]} */
    const vertices = [];
    /** @type {number[]} */
    const triangles = [];
    /** A convex piece (positive `SignedArea`) as a fan. @param {number[][]} piece */
    const emit = piece => {
        if (piece.length < 3 || SignedArea(piece) < cell * cell * 1e-9) return;
        const base = vertices.length;
        for (let i = 1; i < piece.length - 1; i++) triangles.push(base, base + i, base + i + 1);
        vertices.push(...piece);
    };
    // Cells wholly inside are whole quads; the others take their share of the outline's own
    // triangles (convex ∩ convex: no bridges, no overlaps on a concave outline).
    const inside = new Uint8Array(columns * rows);
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            const x0 = minX + column * cell, z0 = minZ + row * cell;
            if (OutlineDistance(points, x0 + cell / 2, z0 + cell / 2) >= -half) continue;
            inside[row * columns + column] = 1;
            emit([[x0, z0], [x0 + cell, z0], [x0 + cell, z0 + cell], [x0, z0 + cell]]);
        }
    }
    for (const triangle of EarClip(points)) {
        const xs = triangle.map(point => point[0]), zs = triangle.map(point => point[1]);
        const c0 = Math.max(0, Math.floor((Math.min(...xs) - minX) / cell)), c1 = Math.min(columns - 1, Math.floor((Math.max(...xs) - minX) / cell));
        const r0 = Math.max(0, Math.floor((Math.min(...zs) - minZ) / cell)), r1 = Math.min(rows - 1, Math.floor((Math.max(...zs) - minZ) / cell));
        for (let row = r0; row <= r1; row++) {
            for (let column = c0; column <= c1; column++) {
                if (inside[row * columns + column]) continue;
                const x0 = minX + column * cell, z0 = minZ + row * cell;
                emit(ClipToCell(triangle, x0, z0, x0 + cell, z0 + cell));
            }
        }
    }
    const depths = vertices.map(([x, z]) => Math.max(0, -OutlineDistance(points, x, z)));
    const deepest = Math.max(1e-6, ...depths);
    const positions = [], normals = [], uvs = [], tangents = [], indices = [];
    vertices.forEach(([x, z], index) => {
        positions.push(x, 0, z);
        normals.push(0, 1, 0);
        uvs.push(Math.min(0.5, depths[index] / (2 * deepest)), 0.5);
        tangents.push(1, 0, 0, -1);
    });
    // SignedArea > 0 here winds clockwise seen from +y: emit (a, c, b) so the faces point up, as Plane's do.
    for (let i = 0; i < triangles.length; i += 3) indices.push(triangles[i], triangles[i + 2], triangles[i + 1]);
    return new Geometry3D({ positions, normals, uvs, tangents, indices });
}
