/**
 * Collision shapes a `PbdSolver` pushes its particles out of (PHY-01). Dimension-agnostic: the 3D
 * module fills it from the engine's colliders every fixed step (`PbdColliders3D`), a 2D game adds
 * planes and circles (spheres with z = 0) itself.
 *
 * Shapes are kept in typed arrays (no object per shape and step). Each shape has its pose at the
 * start of the fixed step (`prev`) and at its end (`current`); every substep reads the pose
 * interpolated between them, so a fast collider (a running character's capsule) sweeps through
 * the substeps instead of teleporting, and its motion drags the particles it touches (friction).
 *
 * Kinds and their parameters (`params`, `STRIDE` numbers per shape):
 * - `PLANE`: normal xyz (unit), offset d (points with n·p < d are inside).
 * - `SPHERE`: centre xyz, radius.
 * - `CAPSULE`: segment end a xyz, end b xyz, radius.
 * - `BOX`: centre xyz, half extents xyz, rotation (row-major 3x3, the box's axes as columns).
 * - `CUSTOM`: an object with `Closest(p, o, out)`: for the point `p[o..o+2]` and the reach in
 *   `out[0]`, it writes the signed distance from the surface (negative inside) and the outward
 *   unit normal to `out[0..3]` (and the surface's motion over the step to `out[4..6]`, zero by
 *   default), or returns false when nothing is within reach (a triangle mesh, a heightfield, a
 *   convex hull). It must not allocate.
 */
export class PbdColliders {
    static PLANE = 0;
    static SPHERE = 1;
    static CAPSULE = 2;
    static BOX = 3;
    static CUSTOM = 4;
    /** Numbers per shape in `params` / `prev`. */
    static STRIDE = 15;

    constructor(capacity = 8) {
        /** Number of shapes. */
        this.count = 0;
        this.kinds = new Uint8Array(capacity);
        /** Pose at the end of the fixed step. */
        this.params = new Float64Array(capacity * PbdColliders.STRIDE);
        /** Pose at the start of the fixed step. */
        this.prev = new Float64Array(capacity * PbdColliders.STRIDE);
        this.friction = new Float64Array(capacity);
        /** World AABB of each shape over the step (min xyz, max xyz); CUSTOM: from its `Bounds`. */
        this.bounds = new Float64Array(capacity * 6);
        /** @type {Array<any>} The CUSTOM objects (null for the other kinds). */
        this.custom = new Array(capacity).fill(null);
        /** Query inputs: [step fraction, reach] (`QueryAt`). */
        this.at = new Float64Array(2);
        /** 1 = the pose was set this step (prev is valid); 0 = first time (prev = current). */
        this.seen = new Uint8Array(capacity);
    }

    /** Removes every shape (capacity kept). */
    Clear() {
        this.count = 0;
    }

    #Grow() {
        const S = PbdColliders.STRIDE, capacity = Math.max(8, this.kinds.length * 2);
        const grow = (array, size) => { const next = new /** @type {any} */ (array.constructor)(size); next.set(array); return next; };
        this.kinds = grow(this.kinds, capacity);
        this.params = grow(this.params, capacity * S);
        this.prev = grow(this.prev, capacity * S);
        this.friction = grow(this.friction, capacity);
        this.bounds = grow(this.bounds, capacity * 6);
        this.seen = grow(this.seen, capacity);
        this.custom.length = capacity;
        this.custom.fill(null, this.count);
    }

    /**
     * Adds a shape (its parameters are set with the `Set*` methods, each fixed step).
     * @param {number} kind - `PbdColliders.PLANE` … `CUSTOM`.
     * @param {number} [friction=0.3] - Coulomb friction coefficient against particles.
     * @param {any} [custom=null] - The CUSTOM object.
     * @returns {number} The shape's index.
     */
    Add(kind, friction = 0.3, custom = null) {
        if (this.count === this.kinds.length) this.#Grow();
        const k = this.count++;
        this.kinds[k] = kind;
        this.friction[k] = Math.max(0, Number(friction) || 0);
        this.custom[k] = custom;
        this.seen[k] = 0;
        return k;
    }

    /** Starts a fixed step: the poses set last step become the previous poses. */
    BeginStep() {
        this.prev.set(this.params);
    }

    /** Stores a shape's new pose (the first one is also its previous pose). */
    #Commit(k) {
        const S = PbdColliders.STRIDE;
        if (!this.seen[k]) {
            for (let q = 0; q < S; q++) this.prev[k * S + q] = this.params[k * S + q];
            this.seen[k] = 1;
        }
    }

    /** Pose of a plane. @param {number} k @param {number} nx @param {number} ny @param {number} nz @param {number} d */
    SetPlane(k, nx, ny, nz, d) {
        const p = this.params, o = k * PbdColliders.STRIDE, l = Math.hypot(nx, ny, nz) || 1;
        p[o] = nx / l; p[o + 1] = ny / l; p[o + 2] = nz / l; p[o + 3] = d / l;
        this.#Commit(k);
        const b = this.bounds, q = k * 6;
        b[q] = b[q + 1] = b[q + 2] = -Infinity; b[q + 3] = b[q + 4] = b[q + 5] = Infinity;
    }

    /** Pose of a sphere. @param {number} k @param {number} x @param {number} y @param {number} z @param {number} r */
    SetSphere(k, x, y, z, r) {
        const p = this.params, o = k * PbdColliders.STRIDE;
        p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = r;
        this.#Commit(k);
        this.#Bounds(k, Math.min(x, this.prev[o]) - r, Math.min(y, this.prev[o + 1]) - r, Math.min(z, this.prev[o + 2]) - r,
            Math.max(x, this.prev[o]) + r, Math.max(y, this.prev[o + 1]) + r, Math.max(z, this.prev[o + 2]) + r);
    }

    /**
     * Pose of a capsule: the segment a-b and the radius.
     * @param {number} k @param {number} ax @param {number} ay @param {number} az
     * @param {number} bx @param {number} by @param {number} bz @param {number} r
     */
    SetCapsule(k, ax, ay, az, bx, by, bz, r) {
        const p = this.params, o = k * PbdColliders.STRIDE;
        p[o] = ax; p[o + 1] = ay; p[o + 2] = az; p[o + 3] = bx; p[o + 4] = by; p[o + 5] = bz; p[o + 6] = r;
        this.#Commit(k);
        const q = this.prev;
        this.#Bounds(k,
            Math.min(ax, bx, q[o], q[o + 3]) - r, Math.min(ay, by, q[o + 1], q[o + 4]) - r, Math.min(az, bz, q[o + 2], q[o + 5]) - r,
            Math.max(ax, bx, q[o], q[o + 3]) + r, Math.max(ay, by, q[o + 1], q[o + 4]) + r, Math.max(az, bz, q[o + 2], q[o + 5]) + r);
    }

    /**
     * Pose of an oriented box.
     * @param {number} k @param {number} cx @param {number} cy @param {number} cz
     * @param {number} hx @param {number} hy @param {number} hz - Half extents.
     * @param {ArrayLike<number>|null} [rotation=null] - Row-major 3x3 (null: axis-aligned).
     */
    SetBox(k, cx, cy, cz, hx, hy, hz, rotation = null) {
        const p = this.params, o = k * PbdColliders.STRIDE;
        p[o] = cx; p[o + 1] = cy; p[o + 2] = cz; p[o + 3] = hx; p[o + 4] = hy; p[o + 5] = hz;
        if (rotation) for (let q = 0; q < 9; q++) p[o + 6 + q] = rotation[q];
        else { p[o + 6] = 1; p[o + 7] = 0; p[o + 8] = 0; p[o + 9] = 0; p[o + 10] = 1; p[o + 11] = 0; p[o + 12] = 0; p[o + 13] = 0; p[o + 14] = 1; }
        this.#Commit(k);
        // Extent of the rotated box along each world axis.
        let ex = 0, ey = 0, ez = 0;
        for (let q = 0; q < 3; q++) {
            const h = p[o + 3 + q];
            ex += Math.abs(p[o + 6 + q]) * h; ey += Math.abs(p[o + 9 + q]) * h; ez += Math.abs(p[o + 12 + q]) * h;
        }
        const r = this.prev;
        this.#Bounds(k, Math.min(cx, r[o]) - ex, Math.min(cy, r[o + 1]) - ey, Math.min(cz, r[o + 2]) - ez,
            Math.max(cx, r[o]) + ex, Math.max(cy, r[o + 1]) + ey, Math.max(cz, r[o + 2]) + ez);
    }

    /**
     * Bounds of a CUSTOM shape for this step (infinite when not given).
     * @param {number} k @param {number} minX @param {number} minY @param {number} minZ @param {number} maxX @param {number} maxY @param {number} maxZ
     */
    SetCustomBounds(k, minX = -Infinity, minY = -Infinity, minZ = -Infinity, maxX = Infinity, maxY = Infinity, maxZ = Infinity) {
        this.seen[k] = 1;
        this.#Bounds(k, minX, minY, minZ, maxX, maxY, maxZ);
    }

    #Bounds(k, a, b, c, d, e, f) {
        const q = k * 6, o = this.bounds;
        o[q] = a; o[q + 1] = b; o[q + 2] = c; o[q + 3] = d; o[q + 4] = e; o[q + 5] = f;
    }

    /**
     * Signed distance of a point from shape k at a step fraction t (0 = start, 1 = end), and the
     * surface's outward normal and motion there.
     * @param {number} k @param {number} t @param {number} x @param {number} y @param {number} z
     * @param {number} reach - Farther than this from the surface: may answer false.
     * @param {Float64Array} out - [distance, nx, ny, nz, mx, my, mz] (m: surface motion over the whole step).
     * @returns {boolean}
     */
    Query(k, t, x, y, z, reach, out) {
        const point = this.#point;
        point[0] = x; point[1] = y; point[2] = z;
        this.at[0] = t; this.at[1] = reach;
        return this.QueryAt(k, point, 0, out);
    }

    #point = new Float64Array(3);

    /**
     * `Query` for the point `p[o..o+2]`, at the step fraction `at[0]` within `at[1]` (no number is
     * passed by value: the solver's hot loop allocates nothing).
     * @param {number} k @param {Float64Array} p @param {number} o @param {Float64Array} out
     * @returns {boolean}
     */
    QueryAt(k, p, o, out) {
        const S = PbdColliders.STRIDE, b = k * S, P = this.params, q = this.prev, t = this.at[0], u = 1 - t;
        const x = p[o], y = p[o + 1], z = p[o + 2];
        switch (this.kinds[k]) {
            case PbdColliders.PLANE: {
                const nx = P[b], ny = P[b + 1], nz = P[b + 2];
                out[0] = nx * x + ny * y + nz * z - (u * q[b + 3] + t * P[b + 3]);
                out[1] = nx; out[2] = ny; out[3] = nz;
                out[4] = 0; out[5] = 0; out[6] = 0;
                return true;
            }
            case PbdColliders.SPHERE: {
                const cx = u * q[b] + t * P[b], cy = u * q[b + 1] + t * P[b + 1], cz = u * q[b + 2] + t * P[b + 2];
                const dx = x - cx, dy = y - cy, dz = z - cz, l = Math.sqrt(dx * dx + dy * dy + dz * dz);
                out[0] = l - P[b + 3];
                if (l > 1e-12) { out[1] = dx / l; out[2] = dy / l; out[3] = dz / l; } else { out[1] = 0; out[2] = 1; out[3] = 0; }
                out[4] = P[b] - q[b]; out[5] = P[b + 1] - q[b + 1]; out[6] = P[b + 2] - q[b + 2];
                return true;
            }
            case PbdColliders.CAPSULE: {
                const ax = u * q[b] + t * P[b], ay = u * q[b + 1] + t * P[b + 1], az = u * q[b + 2] + t * P[b + 2];
                const bx = u * q[b + 3] + t * P[b + 3], by = u * q[b + 4] + t * P[b + 4], bz = u * q[b + 5] + t * P[b + 5];
                const ex = bx - ax, ey = by - ay, ez = bz - az, ee = ex * ex + ey * ey + ez * ez;
                let s = ee > 1e-18 ? ((x - ax) * ex + (y - ay) * ey + (z - az) * ez) / ee : 0;
                s = s < 0 ? 0 : s > 1 ? 1 : s;
                const cx = ax + ex * s, cy = ay + ey * s, cz = az + ez * s;
                const dx = x - cx, dy = y - cy, dz = z - cz, l = Math.sqrt(dx * dx + dy * dy + dz * dz);
                out[0] = l - P[b + 6];
                if (l > 1e-12) { out[1] = dx / l; out[2] = dy / l; out[3] = dz / l; } else { out[1] = 0; out[2] = 1; out[3] = 0; }
                const v = 1 - s;
                out[4] = v * (P[b] - q[b]) + s * (P[b + 3] - q[b + 3]);
                out[5] = v * (P[b + 1] - q[b + 1]) + s * (P[b + 4] - q[b + 4]);
                out[6] = v * (P[b + 2] - q[b + 2]) + s * (P[b + 5] - q[b + 5]);
                return true;
            }
            case PbdColliders.BOX: {
                const cx = u * q[b] + t * P[b], cy = u * q[b + 1] + t * P[b + 1], cz = u * q[b + 2] + t * P[b + 2];
                const R = b + 6, dx = x - cx, dy = y - cy, dz = z - cz;
                // Local coordinates: R^T d (the axes are R's columns).
                const lx = P[R] * dx + P[R + 3] * dy + P[R + 6] * dz;
                const ly = P[R + 1] * dx + P[R + 4] * dy + P[R + 7] * dz;
                const lz = P[R + 2] * dx + P[R + 5] * dy + P[R + 8] * dz;
                const qx = Math.abs(lx) - P[b + 3], qy = Math.abs(ly) - P[b + 4], qz = Math.abs(lz) - P[b + 5];
                let nx = 0, ny = 0, nz = 0;
                if (qx > 0 || qy > 0 || qz > 0) {
                    const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0, oz = qz > 0 ? qz : 0;
                    const l = Math.sqrt(ox * ox + oy * oy + oz * oz);
                    out[0] = l;
                    nx = (lx < 0 ? -ox : ox) / l; ny = (ly < 0 ? -oy : oy) / l; nz = (lz < 0 ? -oz : oz) / l;
                } else if (qx >= qy && qx >= qz) { out[0] = qx; nx = lx < 0 ? -1 : 1; }
                else if (qy >= qz) { out[0] = qy; ny = ly < 0 ? -1 : 1; }
                else { out[0] = qz; nz = lz < 0 ? -1 : 1; }
                out[1] = P[R] * nx + P[R + 1] * ny + P[R + 2] * nz;
                out[2] = P[R + 3] * nx + P[R + 4] * ny + P[R + 5] * nz;
                out[3] = P[R + 6] * nx + P[R + 7] * ny + P[R + 8] * nz;
                out[4] = P[b] - q[b]; out[5] = P[b + 1] - q[b + 1]; out[6] = P[b + 2] - q[b + 2];
                return true;
            }
            default: {
                const shape = this.custom[k];
                out[0] = this.at[1];
                out[4] = 0; out[5] = 0; out[6] = 0;
                return shape ? shape.Closest(p, o, out) : false;
            }
        }
    }
}
