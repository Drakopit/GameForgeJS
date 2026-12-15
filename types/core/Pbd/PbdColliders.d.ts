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
    static PLANE: number;
    static SPHERE: number;
    static CAPSULE: number;
    static BOX: number;
    static CUSTOM: number;
    /** Numbers per shape in `params` / `prev`. */
    static STRIDE: number;
    constructor(capacity?: number);
    /** Number of shapes. */
    count: number;
    kinds: Uint8Array<ArrayBuffer>;
    /** Pose at the end of the fixed step. */
    params: Float64Array<ArrayBuffer>;
    /** Pose at the start of the fixed step. */
    prev: Float64Array<ArrayBuffer>;
    friction: Float64Array<ArrayBuffer>;
    /** World AABB of each shape over the step (min xyz, max xyz); CUSTOM: from its `Bounds`. */
    bounds: Float64Array<ArrayBuffer>;
    /** @type {Array<any>} The CUSTOM objects (null for the other kinds). */
    custom: Array<any>;
    /** Query inputs: [step fraction, reach] (`QueryAt`). */
    at: Float64Array<ArrayBuffer>;
    /** 1 = the pose was set this step (prev is valid); 0 = first time (prev = current). */
    seen: Uint8Array<ArrayBuffer>;
    /** Removes every shape (capacity kept). */
    Clear(): void;
    /**
     * Adds a shape (its parameters are set with the `Set*` methods, each fixed step).
     * @param {number} kind - `PbdColliders.PLANE` … `CUSTOM`.
     * @param {number} [friction=0.3] - Coulomb friction coefficient against particles.
     * @param {any} [custom=null] - The CUSTOM object.
     * @returns {number} The shape's index.
     */
    Add(kind: number, friction?: number, custom?: any): number;
    /** Starts a fixed step: the poses set last step become the previous poses. */
    BeginStep(): void;
    /** Pose of a plane. @param {number} k @param {number} nx @param {number} ny @param {number} nz @param {number} d */
    SetPlane(k: number, nx: number, ny: number, nz: number, d: number): void;
    /** Pose of a sphere. @param {number} k @param {number} x @param {number} y @param {number} z @param {number} r */
    SetSphere(k: number, x: number, y: number, z: number, r: number): void;
    /**
     * Pose of a capsule: the segment a-b and the radius.
     * @param {number} k @param {number} ax @param {number} ay @param {number} az
     * @param {number} bx @param {number} by @param {number} bz @param {number} r
     */
    SetCapsule(k: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): void;
    /**
     * Pose of an oriented box.
     * @param {number} k @param {number} cx @param {number} cy @param {number} cz
     * @param {number} hx @param {number} hy @param {number} hz - Half extents.
     * @param {ArrayLike<number>|null} [rotation=null] - Row-major 3x3 (null: axis-aligned).
     */
    SetBox(k: number, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, rotation?: ArrayLike<number> | null): void;
    /**
     * Bounds of a CUSTOM shape for this step (infinite when not given).
     * @param {number} k @param {number} minX @param {number} minY @param {number} minZ @param {number} maxX @param {number} maxY @param {number} maxZ
     */
    SetCustomBounds(k: number, minX?: number, minY?: number, minZ?: number, maxX?: number, maxY?: number, maxZ?: number): void;
    /**
     * Signed distance of a point from shape k at a step fraction t (0 = start, 1 = end), and the
     * surface's outward normal and motion there.
     * @param {number} k @param {number} t @param {number} x @param {number} y @param {number} z
     * @param {number} reach - Farther than this from the surface: may answer false.
     * @param {Float64Array} out - [distance, nx, ny, nz, mx, my, mz] (m: surface motion over the whole step).
     * @returns {boolean}
     */
    Query(k: number, t: number, x: number, y: number, z: number, reach: number, out: Float64Array): boolean;
    /**
     * `Query` for the point `p[o..o+2]`, at the step fraction `at[0]` within `at[1]` (no number is
     * passed by value: the solver's hot loop allocates nothing).
     * @param {number} k @param {Float64Array} p @param {number} o @param {Float64Array} out
     * @returns {boolean}
     */
    QueryAt(k: number, p: Float64Array, o: number, out: Float64Array): boolean;
    #private;
}
