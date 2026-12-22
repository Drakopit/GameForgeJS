/**
 * Conservative world AABB frustum rejection; transparent surfaces (and G16 water that reads the
 * scene, `material.readsScene`) sort back-to-front after the opaque ones.
 * Instanced meshes are tested with the bounds of their drawn instances (none drawn: skipped);
 * `mesh.cullPadding` grows the bounds (e.g. GPU-skinned meshes move beyond their bind pose).
 *
 * The queue keeps its scratch matrix, planes and sort entries between builds, so a renderer
 * that passes its own output array (`Build(objects, camera, out)`) allocates nothing per frame.
 * After each build `visibleBounds` holds the world AABB of the accepted meshes (`count` 0 when
 * none); the renderer fits the shadow map to it.
 */
export class RenderQueue3D {
    bounds: WeakMap<object, any>;
    culled: number;
    opaqueCount: number;
    /** World AABB of the meshes the last Build accepted (count = how many). */
    visibleBounds: {
        count: number;
        minX: number;
        minY: number;
        minZ: number;
        maxX: number;
        maxY: number;
        maxZ: number;
    };
    clip: Float32Array<ArrayBuffer>;
    matrix: Float32Array<ArrayBuffer>;
    planes: Float64Array<ArrayBuffer>;
    /** DepthRange scratch: view-space planes, frustum corners, box corners, clipped polygons. */
    depthPlanes: Float64Array<ArrayBuffer>;
    depthCorners: Float64Array<ArrayBuffer>;
    depthBox: Float64Array<ArrayBuffer>;
    depthPolygon: Float64Array<ArrayBuffer>;
    depthSwap: Float64Array<ArrayBuffer>;
    /** Reused { mesh, depth } sort entries. */
    entries: any[];
    opaque: any[];
    transparent: any[];
    /**
     * Culls and orders meshes for one view: opaque front-to-back, then transparent back-to-front.
     * @param {Object[]} objects - Mesh-like objects (geometry, transform, material).
     * @param {{projectionMatrix: Float32Array, viewMatrix: Float32Array}} camera - View to cull against.
     * @param {Object[]} [out] - Array to fill (cleared first); a new array when omitted.
     * @param {number} [stamp] - MF-03: the main view's time (ms). Every mesh tested gets
     *   `testedAt = stamp`, every accepted one `visibleAt = stamp` and `viewDepth` (its bounds'
     *   centre along the view): systems that may skip work for unseen meshes (a PBD body asleep
     *   off screen) read them. Other views (shadows, reflections) pass nothing.
     * @returns {Object[]} The meshes to draw, in draw order (`out` when given).
     */
    Build(objects: any[], camera: {
        projectionMatrix: Float32Array;
        viewMatrix: Float32Array;
    }, out?: any[], stamp?: number): any[];
    /**
     * The view-depth range that `meshes` can cover inside the camera's frustum between view depths
     * `near` and `far`: each mesh's world AABB (as Build bounds it) clipped to that frustum, exactly
     * (its faces clipped to the frustum's planes, plus the frustum corners inside it). Conservative:
     * the geometry lies inside its bounds. Meshes that receive no shadow (`receiveShadow: false`)
     * and post-domain materials are skipped. G4 fits its cascades to it (`shadowCascadeFit: "visible"`).
     * @param {Object[]} meshes - Visible meshes (e.g. what Build returned).
     * @param {{projectionMatrix: Float32Array, viewMatrix: Float32Array}} camera - The view.
     * @param {number} near - Smallest view depth considered (> 0 for a perspective camera).
     * @param {number} far - Largest view depth considered.
     * @param {{count: number, near: number, far: number}} [out] - Result to fill.
     * @returns {{count: number, near: number, far: number}} `count` meshes inside; `near` / `far`
     *   their nearest / farthest view depth (Infinity / -Infinity when none).
     */
    DepthRange(meshes: any[], camera: {
        projectionMatrix: Float32Array;
        viewMatrix: Float32Array;
    }, near: number, far: number, out?: {
        count: number;
        near: number;
        far: number;
    }): {
        count: number;
        near: number;
        far: number;
    };
    /**
     * The world bounding sphere of a mesh, as Build bounds it (the world AABB of its geometry or
     * drawn instances, grown by `cullPadding`; radius = half its diagonal). SC2-09 picks a mesh's
     * lights from it.
     * @param {Object} mesh - Mesh-like object (geometry, transform).
     * @param {Float64Array|number[]} [out] - [x, y, z, radius] to fill.
     * @returns {Float64Array|number[]} `out`.
     */
    WorldSphere(mesh: any, out?: Float64Array | number[]): Float64Array | number[];
    GetBounds(geometry: any): any;
    #private;
}
