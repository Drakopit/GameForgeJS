// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";

/** The scene node type of a spline (`SceneNodeTypes`). */
export const PATH_NODE_TYPE = "Path3D";
/** The component on that node that holds the spline (`node.components.Path`). */
export const PATH_COMPONENT = "Path";
/** How the curve passes through its points (`Path.interpolation`). */
export const PATH_INTERPOLATIONS = Object.freeze(["catmullRom", "bezier"]);
/** How the frame's normal is carried along the curve (`Path.frame`). */
export const PATH_FRAMES = Object.freeze(["rmf", "up"]);

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

// 5-point Gauss-Legendre on [-1, 1]: exact for polynomials up to degree 9.
const GL_X = [-0.906179845938664, -0.5384693101056831, 0, 0.5384693101056831, 0.906179845938664];
const GL_W = [0.23692688505618908, 0.47862867049936647, 0.5688888888888889, 0.47862867049936647, 0.23692688505618908];
const DEG = Math.PI / 180;
/** Above this |tangent . up| the `up` frame cannot use the world up and is carried instead. */
const UP_LIMIT = 0.999;

/**
 * A control point as the `Path` component stores it: `[x, y, z]` or
 * `{ position, tilt, width, in, out }`. `tilt` is degrees, `width` world units (the component's
 * `width` when absent), `in` / `out` are Bézier handles relative to `position` (`bezier` only; one
 * given alone mirrors to the other, none gives the Catmull-Rom tangent).
 * @typedef {number[] | { position: number[], tilt?: number, width?: number, in?: number[], out?: number[] }} PathPointValue
 */

/**
 * A control point after `Path3D.Point`: every field present (`in` / `out` null when not given).
 * @typedef {Object} PathPoint
 * @property {number[]} position
 * @property {number} tilt - Degrees.
 * @property {number} width
 * @property {number[] | null} in
 * @property {number[] | null} out
 */

/**
 * The frame of the path at a parameter: an orthonormal basis with the tilt applied.
 * @typedef {Object} PathFrame
 * @property {number} t - Normalized arc length (0..1).
 * @property {number} distance - Arc length from the start, world units.
 * @property {number[]} position
 * @property {number[]} tangent - Unit direction of travel.
 * @property {number[]} normal - Unit "up" of the frame (rolled by `tilt`).
 * @property {number[]} binormal - Unit "right" of the frame: `tangent x normal`.
 * @property {number} tilt - Degrees.
 * @property {number} width
 */

/**
 * The closest point of the path to a query point.
 * @typedef {Object} PathClosest
 * @property {number} t - Normalized arc length of the closest point.
 * @property {number} distance - Its arc length from the start.
 * @property {number[]} position - The closest point on the curve.
 * @property {number} gap - Distance from the query to it (in the x-z plane with `planar`).
 */

/**
 * A spline (the canonical `Path3D` node, SC2-01): a road, a camera rail, an AI route. A smooth
 * curve through `points`, open or `closed`, with a `tilt` (roll, degrees) and a `width` per point,
 * parameterized by arc length.
 *
 * ```json
 * { "id": "track", "type": "Path3D", "components": { "Path": {
 *     "closed": true, "width": 12,
 *     "points": [[0, 0, 0], [80, 2, -10], { "position": [120, 4, -90], "tilt": 8 }, [20, 0, -120]] } } }
 * ```
 *
 * Curve. `catmullRom` (default) passes through every point with the centripetal parameterization
 * (`alpha` 0.5: no cusps or self-loops on uneven spacing); an open path's ends use mirrored
 * phantom points. `bezier` passes through every point too, with the handles `in` / `out` of each
 * point (relative offsets); a point without handles takes the Catmull-Rom tangent. Either way each
 * segment is a cubic Bézier, so the curve is C1 where handles are smooth. `tilt` and `width` follow a
 * uniform Catmull-Rom (C1) between points.
 *
 * Parameter. `t` is normalized arc length: `t = distance / Length()`, so equal steps of `t` are
 * equal steps along the curve (a road's `v` texture coordinate, a lap's progress). The arc-length
 * table integrates `|C'|` with 5-point Gauss-Legendre over `samples` sub-intervals per segment; a
 * lookup refines the table by Newton steps on the exact integral. Open paths clamp `t` to 0..1;
 * closed paths wrap it (`SampleAt(1)` is `SampleAt(0)`, bit for bit, and `t = 1.25` is `0.25`).
 *
 * Frames. `frame: "rmf"` (default) carries the normal by parallel transport (rotation-minimizing
 * frames, double reflection) from the world up at the start, so it never flips, through loops,
 * helices and vertical sections; a closed path spreads the transport's closing twist evenly along
 * its length, so the frame meets itself at the seam. `frame: "up"` keeps the normal as close to
 * the world up as the tangent allows (no accumulated roll on a curve that turns while it climbs,
 * the usual choice for a road), falling back to transport where the path is near vertical. The
 * `tilt` then rolls the frame about the tangent (positive: the normal leans toward the binormal,
 * so the right edge drops, a right-hand turn's banking). `binormal = tangent x normal` points to
 * the right of travel; a road's edges are `position +- binormal * width / 2`.
 *
 * Space. Everything is in the node's space (no transform is applied); `transform` is kept for the
 * nodes built along the path.
 *
 * @example
 * const path = new Path3D({ points: [[0, 0, 0], [50, 0, -20], [100, 5, 0]], width: 10 });
 * const length = path.Length();
 * const frame = path.FrameAt(0.5);            // position, tangent, normal, binormal, tilt, width
 * const at = path.SampleAtDistance(25);         // 25 world units from the start
 * const t = path.ClosestT(car.position);        // progress of a car along the route
 */
export class Path3D {
    /** The `Path` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Path",
        fields: Object.freeze([
            field({ key: "points", type: "json", default: [[-10, 0, 0], [10, 0, 0]], description: "Control points in the node's space: `[x, y, z]`, or `{ position, tilt, width, in, out }` (tilt in degrees; `in` / `out` are Bézier handles relative to the point)." }),
            field({ key: "interpolation", type: "select", options: PATH_INTERPOLATIONS, default: "catmullRom", description: "catmullRom: smooth through the points (centripetal); bezier: through the points with their `in` / `out` handles." }),
            field({ key: "closed", type: "boolean", default: false, description: "The last point joins the first (a loop or a circuit)." }),
            field({ key: "width", type: "number", min: 0, step: 0.5, default: 8, description: "Width of a point that has no `width` of its own (world units)." }),
            field({ key: "frame", type: "select", options: PATH_FRAMES, default: "rmf", description: "rmf: parallel transport, never flips (loops, vertical sections); up: normal as close to the world up as possible (roads)." }),
            field({ key: "alpha", type: "number", min: 0, max: 1, step: 0.05, default: 0.5, description: "Catmull-Rom parameterization: 0 uniform, 0.5 centripetal (no cusps), 1 chordal." }),
            field({ key: "samples", type: "number", min: 2, max: 256, step: 1, default: 16, description: "Arc-length table sub-intervals per segment (accuracy of Length and of the frames)." }),
        ]),
    });

    /** A `Path` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Path3D.schema.fields, values);
    }

    /**
     * A control point in its full form, or null when malformed (no finite `[x, y, z]` position).
     * @param {any} value - `PathPointValue`.
     * @param {number} [width] - Width when the point has none.
     * @returns {PathPoint | null}
     */
    static Point(value, width = 8) {
        const vec = v => (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(Number.isFinite) ? [v[0], v[1], v[2]] : null);
        if (Array.isArray(value)) {
            const position = vec(value);
            return position ? { position, tilt: 0, width, in: null, out: null } : null;
        }
        if (!value || typeof value !== "object") return null;
        const position = vec(value.position);
        if (!position) return null;
        return {
            position,
            tilt: Number.isFinite(value.tilt) ? value.tilt : 0,
            width: Number.isFinite(value.width) ? Math.max(0, value.width) : width,
            in: vec(value.in),
            out: vec(value.out),
        };
    }

    /**
     * Points in the compact form the component stores: `[x, y, z]` when a point has nothing but a
     * position, otherwise an object with only the fields that differ from the defaults.
     * @param {readonly any[]} points - `PathPointValue`s or `PathPoint`s.
     * @param {number} [width] - The component's `width` (a point with this width omits it).
     * @returns {PathPointValue[]}
     */
    static Compact(points, width = 8) {
        /** @type {PathPointValue[]} */
        const out = [];
        for (const value of points ?? []) {
            const point = Path3D.Point(value, width);
            if (!point) continue;
            /** @type {Record<string, any>} */
            const entry = { position: point.position };
            if (point.tilt !== 0) entry.tilt = point.tilt;
            if (point.width !== width) entry.width = point.width;
            if (point.in) entry.in = point.in;
            if (point.out) entry.out = point.out;
            out.push(Object.keys(entry).length === 1 ? point.position : /** @type {PathPointValue} */ (entry));
        }
        return out;
    }

    /** Segments (cubic Béziers). */
    #segments = 1;
    /** Sub-intervals per segment in the arc-length table. */
    #samples = 16;
    /** Bézier control points, 12 per segment: b0, b1, b2, b3. */
    #ctrl = new Float64Array(12);
    /** Cubic Hermite of tilt (degrees) and width per segment: v1, v2, m1, m2. */
    #tilt = new Float64Array(4);
    #width = new Float64Array(4);
    /** Arc length at each knot (`segments * samples + 1`). */
    #arc = new Float64Array(1);
    /** Position, unit tangent and untilted unit normal at each knot. */
    #pos = new Float64Array(3);
    #tan = new Float64Array(3);
    #nrm = new Float64Array(3);
    /** Knots whose normal was carried by transport (an `up` frame near vertical). */
    #carried = new Uint8Array(1);
    #length = 0;
    // Scratch (no allocation on the hot paths).
    #p = [0, 0, 0];
    #d = [0, 0, 0];
    #dd = [0, 0, 0];
    #seg = 0;
    #u = 0;
    /** Chord distances and chord parameters of the last `Closest` (one per table interval). */
    #chordD2 = new Float64Array(1);
    #chordW = new Float64Array(1);

    /**
     * @param {Record<string, any> & { transform?: any, name?: string }} [options] - `Path` component
     *   values plus the node transform (kept, not applied) and a name.
     */
    constructor({ transform = null, name = "Path", ...values } = {}) {
        const settings = Path3D.Resolve(values);
        this.name = name;
        this.transform = transform;
        this.interpolation = settings.interpolation;
        this.closed = settings.closed;
        this.frame = settings.frame;
        this.alpha = settings.alpha;
        this.defaultWidth = settings.width;
        this.#samples = Math.round(settings.samples);
        /** @type {readonly PathPoint[]} The control points (malformed ones dropped). */
        this.points = Object.freeze((Array.isArray(settings.points) ? settings.points : [])
            .map(value => Path3D.Point(value, settings.width))
            .filter(point => point !== null)
            .map(point => Object.freeze(point)));
        this.#Build();
    }

    /** The component values of this path (points in the compact form). */
    ToJSON() {
        return {
            points: Path3D.Compact(this.points, this.defaultWidth),
            interpolation: this.interpolation,
            closed: this.closed,
            width: this.defaultWidth,
            frame: this.frame,
            alpha: this.alpha,
            samples: this.#samples,
        };
    }

    /** Number of cubic segments. */
    get segments() {
        return this.#segments;
    }

    /** Total arc length, world units. */
    Length() {
        return this.#length;
    }

    /** Arc length at `t` (wrapped when closed, clamped when open). @param {number} t */
    DistanceAt(t) {
        return this.#Wrap(t * this.#length);
    }

    /**
     * Position at normalized arc length `t`.
     * @param {number} t
     * @param {number[]} [out]
     * @returns {number[]}
     */
    SampleAt(t, out = [0, 0, 0]) {
        return this.SampleAtDistance(t * this.#length, out);
    }

    /**
     * Position at arc length `distance` from the start (wrapped when closed, clamped when open).
     * @param {number} distance
     * @param {number[]} [out]
     * @returns {number[]}
     */
    SampleAtDistance(distance, out = [0, 0, 0]) {
        this.#Locate(this.#Wrap(distance));
        return this.#Eval(this.#seg, this.#u, out);
    }

    /**
     * Unit tangent (direction of travel) at `t`.
     * @param {number} t
     * @param {number[]} [out]
     */
    TangentAt(t, out = [0, 0, 0]) {
        this.#Locate(this.#Wrap(t * this.#length));
        return this.#Tangent(this.#seg, this.#u, out);
    }

    /** Width at `t` (the per-point widths, C1 between points; never negative). @param {number} t */
    WidthAt(t) {
        this.#Locate(this.#Wrap(t * this.#length));
        return Math.max(0, Path3D.#Hermite(this.#width, this.#seg, this.#u));
    }

    /** Tilt (roll) at `t`, degrees. @param {number} t */
    TiltAt(t) {
        this.#Locate(this.#Wrap(t * this.#length));
        return Path3D.#Hermite(this.#tilt, this.#seg, this.#u);
    }

    /**
     * The frame at `t`: position, unit tangent, normal and binormal (tilt applied), tilt and width.
     * @param {number} t
     * @param {PathFrame} [out] - Reused when given.
     * @returns {PathFrame}
     */
    FrameAt(t, out) {
        return this.FrameAtDistance(t * this.#length, out);
    }

    /**
     * The frame at arc length `distance` (see `FrameAt`).
     * @param {number} distance
     * @param {PathFrame} [out]
     * @returns {PathFrame}
     */
    FrameAtDistance(distance, out) {
        const frame = out ?? { t: 0, distance: 0, position: [0, 0, 0], tangent: [0, 0, 0], normal: [0, 0, 0], binormal: [0, 0, 0], tilt: 0, width: 0 };
        const s = this.#Wrap(distance);
        this.#Locate(s);
        const seg = this.#seg, u = this.#u, K = this.#samples;
        this.#Eval(seg, u, frame.position);
        const T = this.#Tangent(seg, u, frame.tangent);
        // Interpolate the knot normals around u, then make the result orthogonal to the exact tangent.
        const local = u * K;
        const k = Math.min(K - 1, Math.floor(local));
        const i = seg * K + k, w = local - k;
        const N = this.#nrm;
        let nx, ny, nz, len;
        if (this.frame === "up" && !this.#carried[i] && !this.#carried[i + 1] && Math.abs(T[1]) <= UP_LIMIT) {
            // The world up made orthogonal to the exact tangent.
            nx = -T[1] * T[0]; ny = 1 - T[1] * T[1]; nz = -T[1] * T[2];
            len = Math.hypot(nx, ny, nz);
            nx /= len; ny /= len; nz /= len;
        } else {
            const blend = this.#Blend(i, w, T, this.#dd);
            nx = blend[0]; ny = blend[1]; nz = blend[2];
        }
        let bx = T[1] * nz - T[2] * ny, by = T[2] * nx - T[0] * nz, bz = T[0] * ny - T[1] * nx;
        const tilt = Path3D.#Hermite(this.#tilt, seg, u);
        if (tilt !== 0) {
            const c = Math.cos(tilt * DEG), sn = Math.sin(tilt * DEG);
            const rx = nx * c + bx * sn, ry = ny * c + by * sn, rz = nz * c + bz * sn;
            bx = bx * c - nx * sn; by = by * c - ny * sn; bz = bz * c - nz * sn;
            nx = rx; ny = ry; nz = rz;
        }
        frame.normal[0] = nx; frame.normal[1] = ny; frame.normal[2] = nz;
        frame.binormal[0] = bx; frame.binormal[1] = by; frame.binormal[2] = bz;
        frame.tilt = tilt;
        frame.width = Math.max(0, Path3D.#Hermite(this.#width, seg, u));
        frame.distance = s;
        frame.t = this.#length > 0 ? s / this.#length : 0;
        return frame;
    }

    /**
     * AAA-10: a per-point scalar at arc length `distance`, interpolated like `width` and `tilt`
     * (uniform Catmull-Rom, C1; an open path's ends mirror their neighbour). `values[i]` belongs to
     * `points[i]`; a missing or non-finite entry takes `fallback` (a river's per-point depth).
     * @param {number} distance
     * @param {readonly number[]} values
     * @param {number} [fallback=0]
     * @returns {number}
     */
    ValueAtDistance(distance, values, fallback = 0) {
        const n = this.points.length;
        const value = index => {
            const v = values?.[index];
            return Number.isFinite(v) ? v : fallback;
        };
        if (n < 2) return value(0);
        const closed = this.closed;
        const scalar = index => {
            if (closed) return value(((index % n) + n) % n);
            if (index < 0) return 2 * value(0) - value(1);
            if (index >= n) return 2 * value(n - 1) - value(n - 2);
            return value(index);
        };
        this.#Locate(this.#Wrap(distance));
        const s = this.#seg, u = this.#u;
        const v0 = scalar(s - 1), v1 = scalar(s), v2 = scalar(s + 1), v3 = scalar(s + 2);
        const m1 = (v2 - v0) / 2, m2 = (v3 - v1) / 2, u2 = u * u, u3 = u2 * u;
        return (2 * u3 - 3 * u2 + 1) * v1 + (-2 * u3 + 3 * u2) * v2 + (u3 - 2 * u2 + u) * m1 + (u3 - u2) * m2;
    }

    /**
     * Normalized arc length of the point of the path closest to `point` (see `Closest`).
     * @param {number[]} point
     * @param {{ planar?: boolean, near?: number, range?: number }} [options]
     */
    ClosestT(point, options) {
        return this.Closest(point, options).t;
    }

    /**
     * The point of the path closest to `point`: a global search over the arc-length table's chords
     * (the best local minima of the chord distance, so a hairpin or a crossing cannot capture it)
     * refined by damped Newton steps on the exact curve.
     * @param {number[]} point
     * @param {Object} [options]
     * @param {boolean} [options.planar=false] - Measure in the x-z plane (ignore heights): a terrain
     *   sample against a road, a car's progress on a track with bridges.
     * @param {number} [options.near] - Search only around this `t` (tracking a moving point: a lap
     *   cannot jump to another part of the track that passes close by).
     * @param {number} [options.range] - With `near`: half-width of the window, world units along the
     *   path (default a tenth of the length).
     * @returns {PathClosest}
     */
    Closest(point, { planar = false, near, range } = {}) {
        const px = point[0], py = planar ? 0 : point[1], pz = point[2];
        const K = this.#samples, N = this.#segments * K, P = this.#pos, A = this.#arc, L = this.#length;
        const useWindow = near !== undefined && Number.isFinite(near) && L > 0;
        const center = useWindow ? this.#Wrap(near * L) : 0;
        const half = useWindow ? Math.max(0, range ?? L / 10) : Infinity;
        // Squared distance to each chord (Infinity outside the window).
        const D = this.#chordD2, W = this.#chordW;
        for (let i = 0; i < N; i++) {
            if (useWindow) {
                let gap = Math.abs((A[i] + A[i + 1]) / 2 - center);
                if (this.closed) gap = Math.min(gap, L - gap);
                if (gap > half) { D[i] = Infinity; continue; }
            }
            const ax = P[i * 3], ay = planar ? 0 : P[i * 3 + 1], az = P[i * 3 + 2];
            const ex = P[i * 3 + 3] - ax, ey = (planar ? 0 : P[i * 3 + 4]) - ay, ez = P[i * 3 + 5] - az;
            const qx = px - ax, qy = py - ay, qz = pz - az;
            const ee = ex * ex + ey * ey + ez * ez;
            const w = ee > 0 ? Math.min(1, Math.max(0, (qx * ex + qy * ey + qz * ez) / ee)) : 0;
            const dx = qx - w * ex, dy = qy - w * ey, dz = qz - w * ez;
            D[i] = dx * dx + dy * dy + dz * dz;
            W[i] = w;
        }
        // The (up to) 4 smallest local minima of the chord distance are the candidates.
        /** @type {{ index: number, d2: number }[]} */
        const best = [];
        for (let i = 0; i < N; i++) {
            const d2 = D[i];
            if (d2 === Infinity) continue;
            const before = i > 0 ? D[i - 1] : this.closed ? D[N - 1] : Infinity;
            const after = i < N - 1 ? D[i + 1] : this.closed ? D[0] : Infinity;
            if (d2 > before || d2 > after) continue;
            if (best.length === 4 && d2 >= best[3].d2) continue;
            best.push({ index: i, d2 });
            best.sort((a, b) => a.d2 - b.d2);
            if (best.length > 4) best.pop();
        }
        // A window that holds no chord (range 0 between knots): search the whole path.
        if (!best.length && useWindow) return this.Closest(point, { planar });
        let result = { g: 0, d2: Infinity };
        for (const candidate of best) {
            const refined = this.#Refine(candidate.index + W[candidate.index], px, py, pz, planar, N);
            if (refined.d2 < result.d2) result = refined;
        }
        const seg = Math.min(this.#segments - 1, Math.floor(result.g / K));
        const u = Math.min(1, result.g / K - seg);
        const distance = this.#DistanceOf(seg, u);
        const position = this.#Eval(seg, u, [0, 0, 0]);
        const t = L > 0 ? (this.closed && distance >= L ? 0 : distance / L) : 0;
        return { t, distance: this.closed && distance >= L ? 0 : distance, position, gap: Math.sqrt(Math.max(0, result.d2)) };
    }

    /** The knot normals around interval `i` blended at `w`, made orthogonal to the tangent `T`, into `out`. */
    #Blend(i, w, T, out) {
        const N = this.#nrm;
        let nx = N[i * 3] * (1 - w) + N[i * 3 + 3] * w;
        let ny = N[i * 3 + 1] * (1 - w) + N[i * 3 + 4] * w;
        let nz = N[i * 3 + 2] * (1 - w) + N[i * 3 + 5] * w;
        const dot = nx * T[0] + ny * T[1] + nz * T[2];
        nx -= dot * T[0]; ny -= dot * T[1]; nz -= dot * T[2];
        let len = Math.hypot(nx, ny, nz);
        if (len < 1e-9) { nx = N[i * 3]; ny = N[i * 3 + 1]; nz = N[i * 3 + 2]; len = Math.hypot(nx, ny, nz) || 1; }
        out[0] = nx / len; out[1] = ny / len; out[2] = nz / len;
        return out;
    }

    /* Construction ----------------------------------------------------------------------------- */

    #Build() {
        const points = this.points.length ? this.points : [{ position: [0, 0, 0], tilt: 0, width: this.defaultWidth, in: null, out: null }];
        const n = points.length;
        const closed = this.closed && n >= 2;
        const segments = n < 2 ? 1 : closed ? n : n - 1;
        this.#segments = segments;
        this.#ctrl = new Float64Array(segments * 12);
        this.#tilt = new Float64Array(segments * 4);
        this.#width = new Float64Array(segments * 4);
        const at = index => {
            if (closed) return points[((index % n) + n) % n].position;
            if (index < 0) return mirror(points[0].position, points[Math.min(1, n - 1)].position);
            if (index >= n) return mirror(points[n - 1].position, points[Math.max(0, n - 2)].position);
            return points[index].position;
        };
        const mirror = (a, b) => [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]];
        const scalar = (index, key) => {
            if (closed) return points[((index % n) + n) % n][key];
            if (index < 0) return 2 * points[0][key] - points[Math.min(1, n - 1)][key];
            if (index >= n) return 2 * points[n - 1][key] - points[Math.max(0, n - 2)][key];
            return points[index][key];
        };
        const bezier = this.interpolation === "bezier";
        for (let s = 0; s < segments; s++) {
            const p0 = at(s - 1), p1 = at(s), p2 = at(s + 1), p3 = at(s + 2);
            const [m1, m2] = this.#CatmullRom(p0, p1, p2, p3);
            const o = s * 12;
            for (let c = 0; c < 3; c++) {
                this.#ctrl[o + c] = p1[c];
                this.#ctrl[o + 3 + c] = p1[c] + m1[c] / 3;
                this.#ctrl[o + 6 + c] = p2[c] - m2[c] / 3;
                this.#ctrl[o + 9 + c] = p2[c];
            }
            if (bezier && n >= 2) {
                const a = points[s % n], b = points[(s + 1) % n];
                const out = a.out ?? (a.in ? a.in.map(v => -v) : null);
                const into = b.in ?? (b.out ? b.out.map(v => -v) : null);
                if (out) for (let c = 0; c < 3; c++) this.#ctrl[o + 3 + c] = p1[c] + out[c];
                if (into) for (let c = 0; c < 3; c++) this.#ctrl[o + 6 + c] = p2[c] + into[c];
            }
            for (const [key, target] of /** @type {const} */ ([["tilt", this.#tilt], ["width", this.#width]])) {
                const v0 = scalar(s - 1, key), v1 = scalar(s, key), v2 = scalar(s + 1, key), v3 = scalar(s + 2, key);
                target[s * 4] = v1;
                target[s * 4 + 1] = n < 2 ? v1 : v2;
                target[s * 4 + 2] = n < 2 ? 0 : (v2 - v0) / 2;
                target[s * 4 + 3] = n < 2 ? 0 : (v3 - v1) / 2;
            }
        }
        this.#BuildTable();
        this.#BuildFrames();
    }

    /**
     * Segment tangents (per unit of the segment parameter) of a non-uniform Catmull-Rom through
     * p1-p2 with knot spacing |Pi+1 - Pi|^alpha (Barry-Goldman, as cubic Hermite).
     */
    #CatmullRom(p0, p1, p2, p3) {
        const span = (a, b) => {
            const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
            return d > 1e-12 ? d ** this.alpha : 1;
        };
        const d01 = span(p0, p1), d12 = span(p1, p2), d23 = span(p2, p3);
        const m1 = [0, 0, 0], m2 = [0, 0, 0];
        for (let c = 0; c < 3; c++) {
            m1[c] = d12 * ((p1[c] - p0[c]) / d01 - (p2[c] - p0[c]) / (d01 + d12) + (p2[c] - p1[c]) / d12);
            m2[c] = d12 * ((p2[c] - p1[c]) / d12 - (p3[c] - p1[c]) / (d12 + d23) + (p3[c] - p2[c]) / d23);
        }
        return [m1, m2];
    }

    #BuildTable() {
        const K = this.#samples, S = this.#segments, N = S * K;
        this.#arc = new Float64Array(N + 1);
        this.#pos = new Float64Array((N + 1) * 3);
        let total = 0;
        for (let s = 0; s < S; s++) {
            for (let k = 0; k < K; k++) {
                const i = s * K + k;
                this.#arc[i] = total;
                this.#Eval(s, k / K, this.#p);
                this.#pos.set(this.#p, i * 3);
                total += this.#Integrate(s, k / K, (k + 1) / K);
            }
        }
        this.#arc[N] = total;
        this.#chordD2 = new Float64Array(N);
        this.#chordW = new Float64Array(N);
        this.#Eval(S - 1, 1, this.#p);
        this.#pos.set(this.#p, N * 3);
        this.#length = total;
    }

    #BuildFrames() {
        const K = this.#samples, N = this.#segments * K;
        const T = this.#tan = new Float64Array((N + 1) * 3);
        const R = this.#nrm = new Float64Array((N + 1) * 3);
        const P = this.#pos, t = [0, 0, 0];
        for (let i = 0; i <= N; i++) {
            const seg = Math.min(this.#segments - 1, Math.floor(i / K));
            this.#Tangent(seg, i / K - seg, t);
            T.set(t, i * 3);
        }
        const up = this.frame === "up";
        const upNormal = (i, out) => {
            const ty = T[i * 3 + 1];
            if (Math.abs(ty) > UP_LIMIT) return false;
            const x = -ty * T[i * 3], y = 1 - ty * ty, z = -ty * T[i * 3 + 2];
            const len = Math.hypot(x, y, z);
            out[0] = x / len; out[1] = y / len; out[2] = z / len;
            return true;
        };
        const r = [0, 0, 0];
        const carried = this.#carried = new Uint8Array(N + 1);
        if (!upNormal(0, r)) {
            carried[0] = 1;
            // Vertical start: a horizontal normal (world x, else z, made orthogonal to the tangent).
            const axis = Math.abs(T[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
            const d = axis[0] * T[0] + axis[1] * T[1] + axis[2] * T[2];
            const x = axis[0] - d * T[0], y = axis[1] - d * T[1], z = axis[2] - d * T[2];
            const len = Math.hypot(x, y, z);
            r[0] = x / len; r[1] = y / len; r[2] = z / len;
        }
        R.set(r, 0);
        let transported = false;
        for (let i = 0; i < N; i++) {
            const j = i + 1;
            if (up && upNormal(j, r)) { R.set(r, j * 3); continue; }
            transported = true;
            carried[j] = 1;
            // Double reflection (Wang, Jüttler, Zheng and Liu 2008).
            const v1x = P[j * 3] - P[i * 3], v1y = P[j * 3 + 1] - P[i * 3 + 1], v1z = P[j * 3 + 2] - P[i * 3 + 2];
            const c1 = v1x * v1x + v1y * v1y + v1z * v1z;
            let rx = R[i * 3], ry = R[i * 3 + 1], rz = R[i * 3 + 2];
            let tx = T[i * 3], ty = T[i * 3 + 1], tz = T[i * 3 + 2];
            if (c1 > 1e-24) {
                const fr = 2 * (v1x * rx + v1y * ry + v1z * rz) / c1, ft = 2 * (v1x * tx + v1y * ty + v1z * tz) / c1;
                rx -= fr * v1x; ry -= fr * v1y; rz -= fr * v1z;
                tx -= ft * v1x; ty -= ft * v1y; tz -= ft * v1z;
            }
            const v2x = T[j * 3] - tx, v2y = T[j * 3 + 1] - ty, v2z = T[j * 3 + 2] - tz;
            const c2 = v2x * v2x + v2y * v2y + v2z * v2z;
            if (c2 > 1e-24) {
                const f = 2 * (v2x * rx + v2y * ry + v2z * rz) / c2;
                rx -= f * v2x; ry -= f * v2y; rz -= f * v2z;
            }
            // Re-orthonormalize against the tangent (round-off only).
            const d = rx * T[j * 3] + ry * T[j * 3 + 1] + rz * T[j * 3 + 2];
            rx -= d * T[j * 3]; ry -= d * T[j * 3 + 1]; rz -= d * T[j * 3 + 2];
            const len = Math.hypot(rx, ry, rz) || 1;
            R[j * 3] = rx / len; R[j * 3 + 1] = ry / len; R[j * 3 + 2] = rz / len;
        }
        // Closed: rotate the transported normals by a share of the closing twist proportional to the
        // arc length, so the last knot's normal is the first one's.
        if (this.closed && transported && this.#length > 0) {
            const e = N * 3;
            const tx = T[e], ty = T[e + 1], tz = T[e + 2];
            const d = R[0] * tx + R[1] * ty + R[2] * tz;
            const gx = R[0] - d * tx, gy = R[1] - d * ty, gz = R[2] - d * tz;
            const ex = R[e], ey = R[e + 1], ez = R[e + 2];
            const cx = ey * gz - ez * gy, cy = ez * gx - ex * gz, cz = ex * gy - ey * gx;
            const angle = Math.atan2(cx * tx + cy * ty + cz * tz, ex * gx + ey * gy + ez * gz);
            for (let i = 1; i <= N; i++) {
                const a = angle * this.#arc[i] / this.#length;
                if (a === 0) continue;
                const c = Math.cos(a), s = Math.sin(a), o = i * 3;
                const nx = R[o], ny = R[o + 1], nz = R[o + 2];
                const bx = T[o + 1] * nz - T[o + 2] * ny, by = T[o + 2] * nx - T[o] * nz, bz = T[o] * ny - T[o + 1] * nx;
                R[o] = nx * c + bx * s; R[o + 1] = ny * c + by * s; R[o + 2] = nz * c + bz * s;
            }
        }
    }

    /* Evaluation ------------------------------------------------------------------------------- */

    /** Position of segment `seg` at `u`. */
    #Eval(seg, u, out) {
        const b = this.#ctrl, o = seg * 12, v = 1 - u;
        const w0 = v * v * v, w1 = 3 * v * v * u, w2 = 3 * v * u * u, w3 = u * u * u;
        out[0] = w0 * b[o] + w1 * b[o + 3] + w2 * b[o + 6] + w3 * b[o + 9];
        out[1] = w0 * b[o + 1] + w1 * b[o + 4] + w2 * b[o + 7] + w3 * b[o + 10];
        out[2] = w0 * b[o + 2] + w1 * b[o + 5] + w2 * b[o + 8] + w3 * b[o + 11];
        return out;
    }

    /** dC/du of segment `seg`. */
    #Deriv(seg, u, out) {
        const b = this.#ctrl, o = seg * 12, v = 1 - u;
        const w0 = 3 * v * v, w1 = 6 * v * u, w2 = 3 * u * u;
        for (let c = 0; c < 3; c++) out[c] = w0 * (b[o + 3 + c] - b[o + c]) + w1 * (b[o + 6 + c] - b[o + 3 + c]) + w2 * (b[o + 9 + c] - b[o + 6 + c]);
        return out;
    }

    /** d2C/du2 of segment `seg`. */
    #Deriv2(seg, u, out) {
        const b = this.#ctrl, o = seg * 12, v = 1 - u;
        for (let c = 0; c < 3; c++) out[c] = 6 * (v * (b[o + 6 + c] - 2 * b[o + 3 + c] + b[o + c]) + u * (b[o + 9 + c] - 2 * b[o + 6 + c] + b[o + 3 + c]));
        return out;
    }

    /** Unit tangent; where dC/du vanishes (a zero handle), the limit direction. */
    #Tangent(seg, u, out) {
        this.#Deriv(seg, u, out);
        let len = Math.hypot(out[0], out[1], out[2]);
        if (len < 1e-12) {
            this.#Deriv2(seg, u, out);
            const sign = u < 0.5 ? 1 : -1;
            out[0] *= sign; out[1] *= sign; out[2] *= sign;
            len = Math.hypot(out[0], out[1], out[2]);
        }
        if (len < 1e-12) {
            const b = this.#ctrl, o = seg * 12;
            for (let c = 0; c < 3; c++) out[c] = b[o + 9 + c] - b[o + c];
            len = Math.hypot(out[0], out[1], out[2]);
        }
        if (len < 1e-12) { out[0] = 1; out[1] = 0; out[2] = 0; return out; }
        out[0] /= len; out[1] /= len; out[2] /= len;
        return out;
    }

    /** |dC/du| of segment `seg`. */
    #Speed(seg, u) {
        const d = this.#Deriv(seg, u, this.#d);
        return Math.hypot(d[0], d[1], d[2]);
    }

    /** Arc length of segment `seg` between `a` and `b` (5-point Gauss-Legendre). */
    #Integrate(seg, a, b) {
        const half = (b - a) / 2, mid = (a + b) / 2;
        let sum = 0;
        for (let q = 0; q < 5; q++) sum += GL_W[q] * this.#Speed(seg, mid + half * GL_X[q]);
        return sum * half;
    }

    /** Cubic Hermite of a per-segment scalar. */
    static #Hermite(table, seg, u) {
        const o = seg * 4, u2 = u * u, u3 = u2 * u;
        return (2 * u3 - 3 * u2 + 1) * table[o] + (-2 * u3 + 3 * u2) * table[o + 1] + (u3 - 2 * u2 + u) * table[o + 2] + (u3 - u2) * table[o + 3];
    }

    /** Arc length wrapped (closed) or clamped (open) to 0..Length. */
    #Wrap(s) {
        const L = this.#length;
        if (!(L > 0) || !Number.isFinite(s)) return 0;
        if (this.closed) {
            const r = s - Math.floor(s / L) * L;
            return r >= L ? 0 : r;
        }
        return Math.min(L, Math.max(0, s));
    }

    /** Segment and segment parameter at arc length `s` (in 0..Length): sets #seg and #u. */
    #Locate(s) {
        const K = this.#samples, A = this.#arc, N = this.#segments * K;
        if (!(this.#length > 0)) { this.#seg = 0; this.#u = 0; return; }
        let lo = 0, hi = N - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (A[mid] <= s) lo = mid; else hi = mid - 1;
        }
        const seg = Math.floor(lo / K), k = lo - seg * K;
        const ua = k / K, ub = (k + 1) / K, target = s - A[lo], span = A[lo + 1] - A[lo];
        let u = span > 0 ? ua + (ub - ua) * Math.min(1, target / span) : ua;
        const tolerance = 1e-12 * (1 + this.#length);
        for (let iteration = 0; iteration < 8 && span > 0; iteration++) {
            const error = this.#Integrate(seg, ua, u) - target;
            if (Math.abs(error) <= tolerance) break;
            const speed = this.#Speed(seg, u);
            if (speed < 1e-12) break;
            u = Math.min(ub, Math.max(ua, u - error / speed));
        }
        this.#seg = seg;
        this.#u = u;
    }

    /** Arc length of segment `seg` at `u`. */
    #DistanceOf(seg, u) {
        const K = this.#samples;
        const k = Math.min(K - 1, Math.floor(u * K));
        return this.#arc[seg * K + k] + this.#Integrate(seg, k / K, u);
    }

    /**
     * Damped Newton on the squared distance over the knot parameter g (0..N, segment = g / samples),
     * from `g0`, staying within one knot interval each side (wrapping on a closed path).
     */
    #Refine(g0, px, py, pz, planar, N) {
        const K = this.#samples, closed = this.closed;
        const lo = closed ? g0 - 1.5 : Math.max(0, g0 - 1.5), hi = closed ? g0 + 1.5 : Math.min(N, g0 + 1.5);
        const p = this.#p, d = this.#d, dd = this.#dd;
        const evaluate = g => {
            let w = closed ? g - Math.floor(g / N) * N : g;
            if (w >= N) w = closed ? 0 : N;
            const seg = Math.min(this.#segments - 1, Math.floor(w / K));
            const u = Math.min(1, w / K - seg);
            this.#Eval(seg, u, p);
            const dx = p[0] - px, dy = planar ? 0 : p[1] - py, dz = p[2] - pz;
            return { seg, u, w, dx, dy, dz, d2: dx * dx + dy * dy + dz * dz };
        };
        let g = g0, current = evaluate(g);
        for (let iteration = 0; iteration < 32; iteration++) {
            this.#Deriv(current.seg, current.u, d);
            this.#Deriv2(current.seg, current.u, dd);
            // Derivatives per unit of g (g = K * u within a segment).
            const ax = d[0] / K, ay = planar ? 0 : d[1] / K, az = d[2] / K;
            const bx = dd[0] / (K * K), by = planar ? 0 : dd[1] / (K * K), bz = dd[2] / (K * K);
            const f = current.dx * ax + current.dy * ay + current.dz * az;
            const speed2 = ax * ax + ay * ay + az * az;
            if (speed2 < 1e-30) break;
            const curvature = speed2 + current.dx * bx + current.dy * by + current.dz * bz;
            let step = -f / (curvature > speed2 * 0.1 ? curvature : speed2);
            let next = null;
            for (let halving = 0; halving < 30; halving++) {
                const candidate = Math.min(hi, Math.max(lo, g + step));
                const trial = evaluate(candidate);
                if (trial.d2 <= current.d2) { next = { g: candidate, trial }; break; }
                step /= 2;
            }
            if (!next) break;
            const moved = Math.abs(next.g - g);
            g = next.g; current = next.trial;
            if (moved < 1e-13 * K) break;
        }
        return { g: current.w, d2: current.d2 };
    }
}
