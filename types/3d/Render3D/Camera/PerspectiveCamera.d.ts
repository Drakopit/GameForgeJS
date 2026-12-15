/**
 * Perspective camera holding view and projection matrices for Render3D.
 *
 * @param {Object} [options] - Projection and pose settings.
 * @param {number} [options.fov=60] - Vertical field of view in degrees.
 * @param {number} [options.aspect=1] - Viewport aspect ratio.
 * @param {number[]} [options.position] - Camera world position.
 * @param {number[]} [options.target] - Initial look-at target.
 * @param {Object|null} [options.dof=null] - AAA-08: this camera's depth-of-field override (see `dof`).
 * @param {Object|null} [options.motionBlur=null] - AAA-08: this camera's motion-blur override (see `motionBlur`).
 */
export class PerspectiveCamera {
    constructor({ fov, aspect, near, far, position, target, up, dof, motionBlur, }?: {
        fov?: number;
        aspect?: number;
        near?: number;
        far?: number;
        position?: number[];
        target?: number[];
        up?: number[];
        dof?: any;
        motionBlur?: any;
    });
    isCamera3D: boolean;
    fov: number;
    aspect: number;
    near: number;
    far: number;
    position: number[];
    target: number[];
    up: number[];
    /**
     * AAA-08: depth-of-field values over the renderer's `dof` for frames drawn with this camera
     * (any of its fields: `focusDistance`, `fStop`, `focalLength`, `autoFocus`, `focusTarget`, …;
     * `enabled: true` turns it on with the renderer's other values, or the defaults; `enabled:
     * false` turns it off). Read every frame, never validated (invalid values are ignored), so a
     * sequence can animate it. Null: the renderer's settings.
     * @type {Record<string, unknown>|null}
     */
    dof: Record<string, unknown> | null;
    /**
     * AAA-08: motion-blur values over the renderer's `motionBlur` for this camera (as `dof`).
     * @type {Record<string, unknown>|null}
     */
    motionBlur: Record<string, unknown> | null;
    viewMatrix: Float32Array<ArrayBuffer>;
    projectionMatrix: Float32Array<ArrayBuffer>;
    /**
     * Sets world position and rebuilds the view matrix.
     * @param {number} x - World x coordinate.
     * @param {number} y - World y coordinate.
     * @param {number} z - World z coordinate.
     * @returns {PerspectiveCamera} This camera.
     */
    SetPosition(x: number, y: number, z: number): PerspectiveCamera;
    /**
     * Aims the camera at a world-space point.
     * @param {number[]} target - Three-component world position.
     * @returns {PerspectiveCamera} This camera.
     */
    LookAt(target: number[]): PerspectiveCamera;
    UpdateProjection(aspect?: number): this;
    UpdateView(): this;
    /**
     * Project a semantic world vector into logical HUD coordinates for labels or picking.
     * @param {{x:number,y:number,z:number}} point World position.
     * @param {number} width Logical Screen width.
     * @param {number} height Logical Screen height.
     * @returns {{x:number,y:number,depth:number,visible:boolean}} Screen point and clip visibility.
     */
    /**
     * The world-space ray under a logical screen point (the inverse of `Project`), for picking.
     * Perspective rays start at the near plane and fan out; orthographic rays are parallel.
     * @param {number} x Logical screen x. @param {number} y Logical screen y.
     * @param {number} width Logical Screen width. @param {number} height Logical Screen height.
     * @returns {{origin:{x:number,y:number,z:number}, direction:{x:number,y:number,z:number}}|null} Null when the matrices are singular.
     */
    ScreenRay(x: number, y: number, width: number, height: number): {
        origin: {
            x: number;
            y: number;
            z: number;
        };
        direction: {
            x: number;
            y: number;
            z: number;
        };
    } | null;
    Project(point: any, width: any, height: any): {
        x: number;
        y: number;
        depth: number;
        visible: boolean;
    };
}
