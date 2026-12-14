/**
 * Small allocation-light vector, quaternion and 3x3 matrix helpers for the rigid-body solver of
 * `PhysicsWorld3D` (physics v2, SC2-05). Vectors are `[x, y, z]`, quaternions `[x, y, z, w]` and
 * matrices row-major arrays of 9 numbers. Only `+ - * /` and `Math.sqrt` are used on simulation
 * state (no transcendental functions), so a step is bit-reproducible on a given JavaScript engine;
 * `Math.sin` / `Math.cos` / `Math.atan2` / `Math.asin` only convert to and from the transform's
 * Euler angles.
 *
 * Euler convention: the same as `Transform3D.GetMatrix`, `R = Rx(x) * Ry(y) * Rz(z)`.
 */
export const RigidMath3D = Object.freeze({
    /** @param {number[]} a @param {number[]} b @returns {number} */
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],

    /** @param {number[]} a @param {number[]} b @returns {number[]} */
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],

    /** @param {number[]} a @param {number[]} b @returns {number[]} */
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],

    /** @param {number[]} a @param {number[]} b @returns {number[]} */
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],

    /** @param {number[]} a @param {number} s @returns {number[]} */
    scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],

    /** @param {number[]} a @returns {number} */
    length: a => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]),

    /** @param {number[]} a @returns {number[]} Unit vector (or [0, 1, 0] for a zero vector). */
    normalize(a) {
        const length = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
        return length > 0 ? [a[0] / length, a[1] / length, a[2] / length] : [0, 1, 0];
    },

    /**
     * Two unit tangents completing `n` to an orthonormal basis (a deterministic function of `n`).
     * @param {number[]} n - Unit normal.
     * @returns {number[][]} `[t1, t2]`.
     */
    tangents(n) {
        const t1 = Math.abs(n[0]) >= 0.57735
            ? RigidMath3D.normalize([n[1], -n[0], 0])
            : RigidMath3D.normalize([0, n[2], -n[1]]);
        return [t1, RigidMath3D.cross(n, t1)];
    },

    /** Identity 3x3. @returns {number[]} */
    identity: () => [1, 0, 0, 0, 1, 0, 0, 0, 1],

    /** @param {number[]} m @param {number[]} v @returns {number[]} m * v */
    mulVec: (m, v) => [
        m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
        m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
        m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
    ],

    /** @param {number[]} m @param {number[]} v @returns {number[]} transpose(m) * v */
    mulTVec: (m, v) => [
        m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
        m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
        m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
    ],

    /** @param {number[]} a @param {number[]} b @returns {number[]} a * b */
    mul(a, b) {
        const out = new Array(9);
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
            out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
        }
        return out;
    },

    /** @param {number[]} m @returns {number[]} */
    transpose: m => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]],

    /** R * D * R^T for a diagonal D (`d` its diagonal): a body tensor in world axes. @param {number[]} r @param {number[]} d */
    rotateDiagonal(r, d) {
        const out = new Array(9);
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
            out[i * 3 + j] = r[i * 3] * d[0] * r[j * 3] + r[i * 3 + 1] * d[1] * r[j * 3 + 1] + r[i * 3 + 2] * d[2] * r[j * 3 + 2];
        }
        return out;
    },

    /** R * M * R^T. @param {number[]} r @param {number[]} m */
    rotateTensor(r, m) {
        return RigidMath3D.mul(RigidMath3D.mul(r, m), RigidMath3D.transpose(r));
    },

    /** Inverse of a 3x3 (zero matrix when singular). @param {number[]} m @returns {number[]} */
    inverse(m) {
        const c00 = m[4] * m[8] - m[5] * m[7], c01 = m[5] * m[6] - m[3] * m[8], c02 = m[3] * m[7] - m[4] * m[6];
        const det = m[0] * c00 + m[1] * c01 + m[2] * c02;
        if (!(Math.abs(det) > 1e-300)) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
        const inv = 1 / det;
        return [
            c00 * inv, (m[2] * m[7] - m[1] * m[8]) * inv, (m[1] * m[5] - m[2] * m[4]) * inv,
            c01 * inv, (m[0] * m[8] - m[2] * m[6]) * inv, (m[2] * m[3] - m[0] * m[5]) * inv,
            c02 * inv, (m[1] * m[6] - m[0] * m[7]) * inv, (m[0] * m[4] - m[1] * m[3]) * inv,
        ];
    },

    /** Rotation matrix of a unit quaternion. @param {number[]} q @returns {number[]} */
    quatToMat3(q) {
        const [x, y, z, w] = q;
        const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
        return [
            1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy),
            2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx),
            2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy),
        ];
    },

    /** @param {number[]} a @param {number[]} b @returns {number[]} The Hamilton product a * b. */
    quatMul: (a, b) => [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ],

    /** @param {number[]} q @returns {number[]} Unit quaternion. */
    quatNormalize(q) {
        const length = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
        return length > 0 ? [q[0] / length, q[1] / length, q[2] / length, q[3] / length] : [0, 0, 0, 1];
    },

    /**
     * Advances an orientation by a world angular velocity over `h`: q + h/2 (w, 0) q, normalised.
     * @param {number[]} q @param {number[]} w @param {number} h @returns {number[]}
     */
    quatIntegrate(q, w, h) {
        const half = 0.5 * h;
        const dq = RigidMath3D.quatMul([w[0], w[1], w[2], 0], q);
        return RigidMath3D.quatNormalize([q[0] + dq[0] * half, q[1] + dq[1] * half, q[2] + dq[2] * half, q[3] + dq[3] * half]);
    },

    /**
     * Quaternion of Euler angles in the `Transform3D` order (R = Rx * Ry * Rz).
     * @param {{ x: number, y: number, z: number }} e - Radians.
     * @returns {number[]}
     */
    quatFromEuler(e) {
        const axis = (k, angle) => { const q = [0, 0, 0, Math.cos(angle / 2)]; q[k] = Math.sin(angle / 2); return q; };
        return RigidMath3D.quatNormalize(RigidMath3D.quatMul(RigidMath3D.quatMul(axis(0, e.x), axis(1, e.y)), axis(2, e.z)));
    },

    /**
     * Euler angles (the `Transform3D` order, R = Rx * Ry * Rz) of a rotation matrix.
     * @param {number[]} m - Row-major rotation.
     * @returns {{ x: number, y: number, z: number }} Radians, y in [-pi/2, pi/2].
     */
    eulerFromMat3(m) {
        const s = Math.max(-1, Math.min(1, m[2]));
        const y = Math.asin(s);
        if (Math.abs(s) < 0.9999999) return { x: Math.atan2(-m[5], m[8]), y, z: Math.atan2(-m[1], m[0]) };
        // Gimbal lock: z folds into x.
        return { x: Math.atan2(m[7], m[4]), y, z: 0 };
    },
});
