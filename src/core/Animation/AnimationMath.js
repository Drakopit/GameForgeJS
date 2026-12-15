// @ts-check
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
export const REG = new Float64Array(4);

/**
 * Spherical interpolation of the quaternions `a[ao..ao+3]` and `b[bo..bo+3]` along the shortest
 * arc, written to `out[oo..oo+3]` (normalized). `out` may alias `a` or `b`.
 * @param {{[i:number]:number}} out @param {number} oo
 * @param {ArrayLike<number>} a @param {number} ao
 * @param {ArrayLike<number>} b @param {number} bo
 * @param {number} t
 */
export function QuatSlerp(out, oo, a, ao, b, bo, t) {
    const ax = a[ao], ay = a[ao + 1], az = a[ao + 2], aw = a[ao + 3];
    let bx = b[bo], by = b[bo + 1], bz = b[bo + 2], bw = b[bo + 3];
    let dot = ax * bx + ay * by + az * bz + aw * bw;
    if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    let left = 1 - t, right = t;
    if (dot < 0.9995) {
        const angle = Math.acos(dot), sin = Math.sin(angle);
        left = Math.sin((1 - t) * angle) / sin;
        right = Math.sin(t * angle) / sin;
    }
    const x = ax * left + bx * right, y = ay * left + by * right, z = az * left + bz * right, w = aw * left + bw * right;
    const length = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
    out[oo] = x / length; out[oo + 1] = y / length; out[oo + 2] = z / length; out[oo + 3] = w / length;
}

/**
 * `QuatSlerp` with t read from `REG[0]` (no boxed argument).
 * @param {{[i:number]:number}} out @param {number} oo @param {ArrayLike<number>} a @param {number} ao @param {ArrayLike<number>} b @param {number} bo
 */
export function SlerpReg(out, oo, a, ao, b, bo) {
    const t = REG[0];
    const ax = a[ao], ay = a[ao + 1], az = a[ao + 2], aw = a[ao + 3];
    let bx = b[bo], by = b[bo + 1], bz = b[bo + 2], bw = b[bo + 3];
    let dot = ax * bx + ay * by + az * bz + aw * bw;
    if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    let left = 1 - t, right = t;
    if (dot < 0.9995) {
        const angle = Math.acos(dot), sin = Math.sin(angle);
        left = Math.sin((1 - t) * angle) / sin;
        right = Math.sin(t * angle) / sin;
    }
    const x = ax * left + bx * right, y = ay * left + by * right, z = az * left + bz * right, w = aw * left + bw * right;
    const length = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
    out[oo] = x / length; out[oo + 1] = y / length; out[oo + 2] = z / length; out[oo + 3] = w / length;
}

/**
 * `out = a · b` (Hamilton product: rotate by b, then by a). `out` may alias either.
 * @param {{[i:number]:number}} out @param {number} oo
 * @param {ArrayLike<number>} a @param {number} ao @param {ArrayLike<number>} b @param {number} bo
 */
export function QuatMultiply(out, oo, a, ao, b, bo) {
    const ax = a[ao], ay = a[ao + 1], az = a[ao + 2], aw = a[ao + 3];
    const bx = b[bo], by = b[bo + 1], bz = b[bo + 2], bw = b[bo + 3];
    out[oo] = aw * bx + ax * bw + ay * bz - az * by;
    out[oo + 1] = aw * by - ax * bz + ay * bw + az * bx;
    out[oo + 2] = aw * bz + ax * by - ay * bx + az * bw;
    out[oo + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** Normalizes the quaternion at `out[oo]` (identity when it is zero). @param {{[i:number]:number}} out @param {number} oo */
export function QuatNormalize(out, oo) {
    const length = Math.sqrt(out[oo] * out[oo] + out[oo + 1] * out[oo + 1] + out[oo + 2] * out[oo + 2] + out[oo + 3] * out[oo + 3]);
    if (length < 1e-12) { out[oo] = 0; out[oo + 1] = 0; out[oo + 2] = 0; out[oo + 3] = 1; return; }
    out[oo] /= length; out[oo + 1] /= length; out[oo + 2] /= length; out[oo + 3] /= length;
}

/**
 * Euler angles (radians) for `Transform3D` (R = Rx · Ry · Rz) from a unit quaternion.
 * @param {{[i:number]:number}} out @param {number} oo @param {ArrayLike<number>} q @param {number} qo
 */
export function QuatToEulerXYZ(out, oo, q, qo) {
    const x = q[qo], y = q[qo + 1], z = q[qo + 2], w = q[qo + 3];
    // Matrix terms of R = Rx·Ry·Rz: m02 = sin(y), m12 = -sin(x)cos(y), m22 = cos(x)cos(y), m01 = -cos(y)sin(z), m00 = cos(y)cos(z).
    const m02 = 2 * (x * z + w * y);
    const sy = Math.max(-1, Math.min(1, m02));
    out[oo + 1] = Math.asin(sy);
    if (Math.abs(sy) < 0.9999999) {
        const m12 = 2 * (y * z - w * x), m22 = 1 - 2 * (x * x + y * y);
        const m01 = 2 * (x * y - w * z), m00 = 1 - 2 * (y * y + z * z);
        out[oo] = Math.atan2(-m12, m22);
        out[oo + 2] = Math.atan2(-m01, m00);
    } else {
        const m21 = 2 * (y * z + w * x), m11 = 1 - 2 * (x * x + z * z);
        out[oo] = Math.atan2(m21, m11);
        out[oo + 2] = 0;
    }
}

/**
 * Unit quaternion of `Transform3D` Euler angles (R = Rx · Ry · Rz).
 * @param {{[i:number]:number}} out @param {number} oo @param {number} ex @param {number} ey @param {number} ez
 */
export function QuatFromEulerXYZ(out, oo, ex, ey, ez) {
    const cx = Math.cos(ex / 2), sx = Math.sin(ex / 2), cy = Math.cos(ey / 2), sy = Math.sin(ey / 2), cz = Math.cos(ez / 2), sz = Math.sin(ez / 2);
    out[oo] = sx * cy * cz + cx * sy * sz;
    out[oo + 1] = cx * sy * cz - sx * cy * sz;
    out[oo + 2] = cx * cy * sz + sx * sy * cz;
    out[oo + 3] = cx * cy * cz - sx * sy * sz;
}

/**
 * The parameter s (0..1) of a 1D cubic bezier x(s) = 3(1-s)²s·x1 + 3(1-s)s²·x2 + s³ (x0 = 0,
 * x3 = 1, handles clamped to 0..1 so x is monotonic) where x(s) = x. Newton steps, then
 * bisection when they stall; no allocation.
 * @param {number} x @param {number} x1 @param {number} x2
 */
export function BezierSolve(x, x1, x2) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    x1 = x1 < 0 ? 0 : x1 > 1 ? 1 : x1;
    x2 = x2 < 0 ? 0 : x2 > 1 ? 1 : x2;
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    let s = x;
    for (let i = 0; i < 8; i++) {
        const fx = ((ax * s + bx) * s + cx) * s - x;
        if (Math.abs(fx) < 1e-7) return s;
        const d = (3 * ax * s + 2 * bx) * s + cx;
        if (Math.abs(d) < 1e-6) break;
        s -= fx / d;
    }
    let low = 0, high = 1;
    s = x;
    for (let i = 0; i < 40; i++) {
        const fx = ((ax * s + bx) * s + cx) * s;
        if (Math.abs(fx - x) < 1e-7) break;
        if (fx < x) low = s; else high = s;
        s = (low + high) / 2;
    }
    return s;
}

/** `BezierSolve` reading x, x1, x2 from REG[1..3] and writing s to REG[0]. */
export function BezierSolveReg() {
    const x = REG[1];
    if (x <= 0) { REG[0] = 0; return; }
    if (x >= 1) { REG[0] = 1; return; }
    const x1 = REG[2] < 0 ? 0 : REG[2] > 1 ? 1 : REG[2], x2 = REG[3] < 0 ? 0 : REG[3] > 1 ? 1 : REG[3];
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    let s = x, done = false;
    for (let i = 0; i < 8; i++) {
        const fx = ((ax * s + bx) * s + cx) * s - x;
        if (Math.abs(fx) < 1e-7) { done = true; break; }
        const d = (3 * ax * s + 2 * bx) * s + cx;
        if (Math.abs(d) < 1e-6) break;
        s -= fx / d;
    }
    if (!done) {
        let low = 0, high = 1;
        s = x;
        for (let i = 0; i < 40; i++) {
            const fx = ((ax * s + bx) * s + cx) * s;
            if (Math.abs(fx - x) < 1e-7) break;
            if (fx < x) low = s; else high = s;
            s = (low + high) / 2;
        }
    }
    REG[0] = s;
}

/** Cubic bezier value at s with ends y0, y3 and handles y1, y2. @param {number} s @param {number} y0 @param {number} y1 @param {number} y2 @param {number} y3 */
export function Bezier(s, y0, y1, y2, y3) {
    const u = 1 - s;
    return u * u * u * y0 + 3 * u * u * s * y1 + 3 * u * s * s * y2 + s * s * s * y3;
}
