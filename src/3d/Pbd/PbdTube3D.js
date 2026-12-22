import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";

/**
 * A tube mesh along polylines (ropes, cables, chains of particles), rewritten in place each frame
 * (PHY-01): `sides` vertices per ring, rings on parallel-transported frames (no twisting flips),
 * UVs around (u) and along (v, in metres / `uvScale`). Allocation-free after construction.
 */
export class PbdTube3D {
    /**
     * @param {number[]} counts - Points of each polyline.
     * @param {Object} [options]
     * @param {number} [options.sides=6] - Vertices around.
     * @param {number} [options.radius=0.02]
     * @param {number} [options.uvScale=1] - Metres per V unit.
     */
    constructor(counts, { sides = 6, radius = 0.02, uvScale = 1 } = {}) {
        this.counts = Int32Array.from(counts);
        this.sides = Math.max(3, Math.trunc(sides));
        this.radius = radius;
        this.uvScale = uvScale;
        const S = this.sides + 1; // a seam vertex for the UVs
        let vertices = 0, triangles = 0;
        for (const n of counts) { vertices += n * S; triangles += Math.max(0, n - 1) * this.sides * 2; }
        const indices = new Uint32Array(triangles * 3);
        let base = 0, o = 0;
        for (const n of counts) {
            for (let k = 0; k + 1 < n; k++) for (let s = 0; s < this.sides; s++) {
                const a = base + k * S + s, b = a + 1, c = a + S, d = c + 1;
                indices[o++] = a; indices[o++] = c; indices[o++] = b;
                indices[o++] = b; indices[o++] = c; indices[o++] = d;
            }
            base += n * S;
        }
        this.geometry = new Geometry3D({
            positions: new Float32Array(vertices * 3), normals: new Float32Array(vertices * 3),
            uvs: new Float32Array(vertices * 2), indices,
        });
        this.frame = new Float64Array(6);
    }

    /**
     * Rebuilds the tube around the polylines.
     * @param {ArrayLike<number>} points - XYZ of every polyline's points, one after the other.
     * @param {ArrayLike<number>|null} [radii=null] - A radius per point (null: `radius`).
     */
    Update(points, radii = null) {
        const g = this.geometry, P = g.positions, N = g.normals, U = g.uvs, S = this.sides + 1, f = this.frame;
        let p0 = 0, v0 = 0;
        for (const n of this.counts) {
            let along = 0;
            // Initial normal: any vector perpendicular to the first segment.
            let nx = 0, ny = 0, nz = 0;
            for (let k = 0; k < n; k++) {
                const o = (p0 + k) * 3;
                const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
                let tx = points[(p0 + b) * 3] - points[(p0 + a) * 3], ty = points[(p0 + b) * 3 + 1] - points[(p0 + a) * 3 + 1], tz = points[(p0 + b) * 3 + 2] - points[(p0 + a) * 3 + 2];
                const tl = Math.hypot(tx, ty, tz) || 1;
                tx /= tl; ty /= tl; tz /= tl;
                if (k === 0) {
                    if (Math.abs(ty) < 0.9) { nx = -tz; ny = 0; nz = tx; } else { nx = 0; ny = tz; nz = -ty; }
                } else {
                    // Parallel transport: remove the tangent part of the last normal.
                    const d = nx * tx + ny * ty + nz * tz;
                    nx -= d * tx; ny -= d * ty; nz -= d * tz;
                }
                const nl = Math.hypot(nx, ny, nz) || 1;
                nx /= nl; ny /= nl; nz /= nl;
                const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
                f[0] = nx; f[1] = ny; f[2] = nz; f[3] = bx; f[4] = by; f[5] = bz;
                if (k > 0) along += Math.hypot(points[o] - points[o - 3], points[o + 1] - points[o - 2], points[o + 2] - points[o - 1]);
                const r = radii ? radii[p0 + k] : this.radius;
                for (let s = 0; s < S; s++) {
                    const angle = (s / this.sides) * Math.PI * 2, c = Math.cos(angle), si = Math.sin(angle);
                    const rx = f[0] * c + f[3] * si, ry = f[1] * c + f[4] * si, rz = f[2] * c + f[5] * si;
                    const v = (v0 + k * S + s) * 3;
                    P[v] = points[o] + rx * r; P[v + 1] = points[o + 1] + ry * r; P[v + 2] = points[o + 2] + rz * r;
                    N[v] = rx; N[v + 1] = ry; N[v + 2] = rz;
                    U[(v0 + k * S + s) * 2] = s / this.sides; U[(v0 + k * S + s) * 2 + 1] = along / this.uvScale;
                }
            }
            p0 += n; v0 += n * S;
        }
        // The UVs run along the tube's length, which the simulation stretches: they change too.
        g.MarkUpdated(["positions", "normals", "uvs"]);
    }
}
