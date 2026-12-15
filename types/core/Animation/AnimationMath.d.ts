/**
 * Spherical interpolation of the quaternions `a[ao..ao+3]` and `b[bo..bo+3]` along the shortest
 * arc, written to `out[oo..oo+3]` (normalized). `out` may alias `a` or `b`.
 * @param {{[i:number]:number}} out @param {number} oo
 * @param {ArrayLike<number>} a @param {number} ao
 * @param {ArrayLike<number>} b @param {number} bo
 * @param {number} t
 */
export function QuatSlerp(out: {
    [i: number]: number;
}, oo: number, a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number, t: number): void;
/**
 * `QuatSlerp` with t read from `REG[0]` (no boxed argument).
 * @param {{[i:number]:number}} out @param {number} oo @param {ArrayLike<number>} a @param {number} ao @param {ArrayLike<number>} b @param {number} bo
 */
export function SlerpReg(out: {
    [i: number]: number;
}, oo: number, a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number): void;
/**
 * `out = a · b` (Hamilton product: rotate by b, then by a). `out` may alias either.
 * @param {{[i:number]:number}} out @param {number} oo
 * @param {ArrayLike<number>} a @param {number} ao @param {ArrayLike<number>} b @param {number} bo
 */
export function QuatMultiply(out: {
    [i: number]: number;
}, oo: number, a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number): void;
/** Normalizes the quaternion at `out[oo]` (identity when it is zero). @param {{[i:number]:number}} out @param {number} oo */
export function QuatNormalize(out: {
    [i: number]: number;
}, oo: number): void;
/**
 * Euler angles (radians) for `Transform3D` (R = Rx · Ry · Rz) from a unit quaternion.
 * @param {{[i:number]:number}} out @param {number} oo @param {ArrayLike<number>} q @param {number} qo
 */
export function QuatToEulerXYZ(out: {
    [i: number]: number;
}, oo: number, q: ArrayLike<number>, qo: number): void;
/**
 * Unit quaternion of `Transform3D` Euler angles (R = Rx · Ry · Rz).
 * @param {{[i:number]:number}} out @param {number} oo @param {number} ex @param {number} ey @param {number} ez
 */
export function QuatFromEulerXYZ(out: {
    [i: number]: number;
}, oo: number, ex: number, ey: number, ez: number): void;
/**
 * The parameter s (0..1) of a 1D cubic bezier x(s) = 3(1-s)²s·x1 + 3(1-s)s²·x2 + s³ (x0 = 0,
 * x3 = 1, handles clamped to 0..1 so x is monotonic) where x(s) = x. Newton steps, then
 * bisection when they stall; no allocation.
 * @param {number} x @param {number} x1 @param {number} x2
 */
export function BezierSolve(x: number, x1: number, x2: number): number;
/** `BezierSolve` reading x, x1, x2 from REG[1..3] and writing s to REG[0]. */
export function BezierSolveReg(): void;
/** Cubic bezier value at s with ends y0, y3 and handles y1, y2. @param {number} s @param {number} y0 @param {number} y1 @param {number} y2 @param {number} y3 */
export function Bezier(s: number, y0: number, y1: number, y2: number, y3: number): number;
/**
 * Allocation-free math the animation runtime samples and blends with: quaternions stored XYZW in
 * flat arrays at an offset (`Float32Array` buffers, plain arrays), cubic bezier timing and the
 * Euler conversion `Transform3D` needs (its rotation is X then Y then Z: R = Rx · Ry · Rz).
 */
/**
 * Scalar registers of the allocation-free paths: V8 boxes a double passed to (or returned from)
 * a call it does not inline, so the hot samplers read their scalars from here instead
 * (`SlerpReg`: t in REG[0]; `BezierSolveReg`: x, x1, x2 in REG[1..3], s out in REG[0]).
 */
export const REG: Float64Array<ArrayBuffer>;
