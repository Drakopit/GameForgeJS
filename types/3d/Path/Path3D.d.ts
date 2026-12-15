/** The scene node type of a spline (`SceneNodeTypes`). */
export const PATH_NODE_TYPE: "Path3D";
/** The component on that node that holds the spline (`node.components.Path`). */
export const PATH_COMPONENT: "Path";
/** How the curve passes through its points (`Path.interpolation`). */
export const PATH_INTERPOLATIONS: readonly string[];
/** How the frame's normal is carried along the curve (`Path.frame`). */
export const PATH_FRAMES: readonly string[];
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
    static schema: Readonly<{
        label: "Path";
        fields: readonly any[];
    }>;
    /** A `Path` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * A control point in its full form, or null when malformed (no finite `[x, y, z]` position).
     * @param {any} value - `PathPointValue`.
     * @param {number} [width] - Width when the point has none.
     * @returns {PathPoint | null}
     */
    static Point(value: any, width?: number): PathPoint | null;
    /**
     * Points in the compact form the component stores: `[x, y, z]` when a point has nothing but a
     * position, otherwise an object with only the fields that differ from the defaults.
     * @param {readonly any[]} points - `PathPointValue`s or `PathPoint`s.
     * @param {number} [width] - The component's `width` (a point with this width omits it).
     * @returns {PathPointValue[]}
     */
    static Compact(points: readonly any[], width?: number): PathPointValue[];
    /**
     * @param {Record<string, any> & { transform?: any, name?: string }} [options] - `Path` component
     *   values plus the node transform (kept, not applied) and a name.
     */
    constructor({ transform, name, ...values }?: Record<string, any> & {
        transform?: any;
        name?: string;
    });
    name: string;
    transform: any;
    interpolation: any;
    closed: any;
    frame: any;
    alpha: any;
    defaultWidth: any;
    /** @type {readonly PathPoint[]} The control points (malformed ones dropped). */
    points: readonly PathPoint[];
    /** The component values of this path (points in the compact form). */
    ToJSON(): {
        points: PathPointValue[];
        interpolation: any;
        closed: any;
        width: any;
        frame: any;
        alpha: any;
        samples: number;
    };
    /** Number of cubic segments. */
    get segments(): number;
    /** Total arc length, world units. */
    Length(): number;
    /** Arc length at `t` (wrapped when closed, clamped when open). @param {number} t */
    DistanceAt(t: number): number;
    /**
     * Position at normalized arc length `t`.
     * @param {number} t
     * @param {number[]} [out]
     * @returns {number[]}
     */
    SampleAt(t: number, out?: number[]): number[];
    /**
     * Position at arc length `distance` from the start (wrapped when closed, clamped when open).
     * @param {number} distance
     * @param {number[]} [out]
     * @returns {number[]}
     */
    SampleAtDistance(distance: number, out?: number[]): number[];
    /**
     * Unit tangent (direction of travel) at `t`.
     * @param {number} t
     * @param {number[]} [out]
     */
    TangentAt(t: number, out?: number[]): any;
    /** Width at `t` (the per-point widths, C1 between points; never negative). @param {number} t */
    WidthAt(t: number): number;
    /** Tilt (roll) at `t`, degrees. @param {number} t */
    TiltAt(t: number): number;
    /**
     * The frame at `t`: position, unit tangent, normal and binormal (tilt applied), tilt and width.
     * @param {number} t
     * @param {PathFrame} [out] - Reused when given.
     * @returns {PathFrame}
     */
    FrameAt(t: number, out?: PathFrame): PathFrame;
    /**
     * The frame at arc length `distance` (see `FrameAt`).
     * @param {number} distance
     * @param {PathFrame} [out]
     * @returns {PathFrame}
     */
    FrameAtDistance(distance: number, out?: PathFrame): PathFrame;
    /**
     * AAA-10: a per-point scalar at arc length `distance`, interpolated like `width` and `tilt`
     * (uniform Catmull-Rom, C1; an open path's ends mirror their neighbour). `values[i]` belongs to
     * `points[i]`; a missing or non-finite entry takes `fallback` (a river's per-point depth).
     * @param {number} distance
     * @param {readonly number[]} values
     * @param {number} [fallback=0]
     * @returns {number}
     */
    ValueAtDistance(distance: number, values: readonly number[], fallback?: number): number;
    /**
     * Normalized arc length of the point of the path closest to `point` (see `Closest`).
     * @param {number[]} point
     * @param {{ planar?: boolean, near?: number, range?: number }} [options]
     */
    ClosestT(point: number[], options?: {
        planar?: boolean;
        near?: number;
        range?: number;
    }): number;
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
    Closest(point: number[], { planar, near, range }?: {
        planar?: boolean;
        near?: number;
        range?: number;
    }): PathClosest;
    #private;
}
/**
 * A control point as the `Path` component stores it: `[x, y, z]` or
 * `{ position, tilt, width, in, out }`. `tilt` is degrees, `width` world units (the component's
 * `width` when absent), `in` / `out` are Bézier handles relative to `position` (`bezier` only; one
 * given alone mirrors to the other, none gives the Catmull-Rom tangent).
 */
export type PathPointValue = number[] | {
    position: number[];
    tilt?: number;
    width?: number;
    in?: number[];
    out?: number[];
};
/**
 * A control point after `Path3D.Point`: every field present (`in` / `out` null when not given).
 */
export type PathPoint = {
    position: number[];
    /**
     * - Degrees.
     */
    tilt: number;
    width: number;
    in: number[] | null;
    out: number[] | null;
};
/**
 * The frame of the path at a parameter: an orthonormal basis with the tilt applied.
 */
export type PathFrame = {
    /**
     * - Normalized arc length (0..1).
     */
    t: number;
    /**
     * - Arc length from the start, world units.
     */
    distance: number;
    position: number[];
    /**
     * - Unit direction of travel.
     */
    tangent: number[];
    /**
     * - Unit "up" of the frame (rolled by `tilt`).
     */
    normal: number[];
    /**
     * - Unit "right" of the frame: `tangent x normal`.
     */
    binormal: number[];
    /**
     * - Degrees.
     */
    tilt: number;
    width: number;
};
/**
 * The closest point of the path to a query point.
 */
export type PathClosest = {
    /**
     * - Normalized arc length of the closest point.
     */
    t: number;
    /**
     * - Its arc length from the start.
     */
    distance: number;
    /**
     * - The closest point on the curve.
     */
    position: number[];
    /**
     * - Distance from the query to it (in the x-z plane with `planar`).
     */
    gap: number;
};
