import { Mat4 } from "../../../core/Math/Mat4.js";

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
    constructor({
        fov = 60,
        aspect = 1,
        near = 0.1,
        far = 1000,
        position = [0, 4, 8],
        target = [0, 0, 0],
        up = [0, 1, 0],
        dof = null,
        motionBlur = null,
    } = {}) {
        this.isCamera3D = true;
        this.fov = fov;
        this.aspect = aspect;
        this.near = near;
        this.far = far;
        this.position = [...position];
        this.target = [...target];
        this.up = [...up];
        /**
         * AAA-08: depth-of-field values over the renderer's `dof` for frames drawn with this camera
         * (any of its fields: `focusDistance`, `fStop`, `focalLength`, `autoFocus`, `focusTarget`, …;
         * `enabled: true` turns it on with the renderer's other values, or the defaults; `enabled:
         * false` turns it off). Read every frame, never validated (invalid values are ignored), so a
         * sequence can animate it. Null: the renderer's settings.
         * @type {Record<string, unknown>|null}
         */
        this.dof = dof;
        /**
         * AAA-08: motion-blur values over the renderer's `motionBlur` for this camera (as `dof`).
         * @type {Record<string, unknown>|null}
         */
        this.motionBlur = motionBlur;
        this.viewMatrix = Mat4.create();
        this.projectionMatrix = Mat4.create();
        this.UpdateProjection(aspect);
        this.UpdateView();
    }

    /**
     * Sets world position and rebuilds the view matrix.
     * @param {number} x - World x coordinate.
     * @param {number} y - World y coordinate.
     * @param {number} z - World z coordinate.
     * @returns {PerspectiveCamera} This camera.
     */
    SetPosition(x, y, z) {
        this.position[0] = x;
        this.position[1] = y;
        this.position[2] = z;
        this.UpdateView();
        return this;
    }

    /**
     * Aims the camera at a world-space point.
     * @param {number[]} target - Three-component world position.
     * @returns {PerspectiveCamera} This camera.
     */
    LookAt(target) {
        this.target = [...target];
        this.UpdateView();
        return this;
    }

    UpdateProjection(aspect = this.aspect) {
        this.aspect = aspect || 1;
        Mat4.perspective(this.projectionMatrix, (this.fov * Math.PI) / 180, this.aspect, this.near, this.far);
        return this;
    }

    UpdateView() {
        Mat4.lookAt(this.viewMatrix, this.position, this.target, this.up);
        return this;
    }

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
    ScreenRay(x,y,width,height) {
        const inverse=Mat4.invert(Mat4.create(),Mat4.multiply(Mat4.create(),this.projectionMatrix,this.viewMatrix));
        if(!inverse||!width||!height)return null;
        const px=x/width*2-1, py=1-y/height*2;
        const unproject=depth=>{
            const w=inverse[3]*px+inverse[7]*py+inverse[11]*depth+inverse[15];
            return {x:(inverse[0]*px+inverse[4]*py+inverse[8]*depth+inverse[12])/w,
                y:(inverse[1]*px+inverse[5]*py+inverse[9]*depth+inverse[13])/w,
                z:(inverse[2]*px+inverse[6]*py+inverse[10]*depth+inverse[14])/w};
        };
        const near=unproject(-1), far=unproject(1);
        const dx=far.x-near.x, dy=far.y-near.y, dz=far.z-near.z, length=Math.hypot(dx,dy,dz);
        if(!Number.isFinite(length)||length===0)return null;
        return {origin:near,direction:{x:dx/length,y:dy/length,z:dz/length}};
    }

    Project(point,width,height) {
        const matrix=Mat4.multiply(Mat4.create(),this.projectionMatrix,this.viewMatrix);
        const {x,y,z}=point;
        const w=matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15];
        const px=(matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12])/w;
        const py=(matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13])/w;
        const depth=(matrix[2]*x+matrix[6]*y+matrix[10]*z+matrix[14])/w;
        return {x:(px+1)*width/2,y:(1-py)*height/2,depth,visible:w>0&&Math.abs(px)<=1&&Math.abs(py)<=1&&Math.abs(depth)<=1};
    }
}
