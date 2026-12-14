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
export const RigidMath3D: Readonly<{
    /** @param {number[]} a @param {number[]} b @returns {number} */
    dot: (a: number[], b: number[]) => number;
    /** @param {number[]} a @param {number[]} b @returns {number[]} */
    cross: (a: number[], b: number[]) => number[];
    /** @param {number[]} a @param {number[]} b @returns {number[]} */
    sub: (a: number[], b: number[]) => number[];
    /** @param {number[]} a @param {number[]} b @returns {number[]} */
    add: (a: number[], b: number[]) => number[];
    /** @param {number[]} a @param {number} s @returns {number[]} */
    scale: (a: number[], s: number) => number[];
    /** @param {number[]} a @returns {number} */
    length: (a: number[]) => number;
    /** @param {number[]} a @returns {number[]} Unit vector (or [0, 1, 0] for a zero vector). */
    normalize(a: number[]): number[];
    /**
     * Two unit tangents completing `n` to an orthonormal basis (a deterministic function of `n`).
     * @param {number[]} n - Unit normal.
     * @returns {number[][]} `[t1, t2]`.
     */
    tangents(n: number[]): number[][];
    /** Identity 3x3. @returns {number[]} */
    identity: () => number[];
    /** @param {number[]} m @param {number[]} v @returns {number[]} m * v */
    mulVec: (m: number[], v: number[]) => number[];
    /** @param {number[]} m @param {number[]} v @returns {number[]} transpose(m) * v */
    mulTVec: (m: number[], v: number[]) => number[];
    /** @param {number[]} a @param {number[]} b @returns {number[]} a * b */
    mul(a: number[], b: number[]): number[];
    /** @param {number[]} m @returns {number[]} */
    transpose: (m: number[]) => number[];
    /** R * D * R^T for a diagonal D (`d` its diagonal): a body tensor in world axes. @param {number[]} r @param {number[]} d */
    rotateDiagonal(r: number[], d: number[]): any[];
    /** R * M * R^T. @param {number[]} r @param {number[]} m */
    rotateTensor(r: number[], m: number[]): number[];
    /** Inverse of a 3x3 (zero matrix when singular). @param {number[]} m @returns {number[]} */
    inverse(m: number[]): number[];
    /** Rotation matrix of a unit quaternion. @param {number[]} q @returns {number[]} */
    quatToMat3(q: number[]): number[];
    /** @param {number[]} a @param {number[]} b @returns {number[]} The Hamilton product a * b. */
    quatMul: (a: number[], b: number[]) => number[];
    /** @param {number[]} q @returns {number[]} Unit quaternion. */
    quatNormalize(q: number[]): number[];
    /**
     * Advances an orientation by a world angular velocity over `h`: q + h/2 (w, 0) q, normalised.
     * @param {number[]} q @param {number[]} w @param {number} h @returns {number[]}
     */
    quatIntegrate(q: number[], w: number[], h: number): number[];
    /**
     * Quaternion of Euler angles in the `Transform3D` order (R = Rx * Ry * Rz).
     * @param {{ x: number, y: number, z: number }} e - Radians.
     * @returns {number[]}
     */
    quatFromEuler(e: {
        x: number;
        y: number;
        z: number;
    }): number[];
    /**
     * Euler angles (the `Transform3D` order, R = Rx * Ry * Rz) of a rotation matrix.
     * @param {number[]} m - Row-major rotation.
     * @returns {{ x: number, y: number, z: number }} Radians, y in [-pi/2, pi/2].
     */
    eulerFromMat3(m: number[]): {
        x: number;
        y: number;
        z: number;
    };
}>;
