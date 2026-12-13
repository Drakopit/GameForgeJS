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
    /** Reused { mesh, depth } sort entries. */
    entries: any[];
    opaque: any[];
    transparent: any[];
    /**
     * Culls and orders meshes for one view: opaque front-to-back, then transparent back-to-front.
     * @param {Object[]} objects - Mesh-like objects (geometry, transform, material).
     * @param {{projectionMatrix: Float32Array, viewMatrix: Float32Array}} camera - View to cull against.
     * @param {Object[]} [out] - Array to fill (cleared first); a new array when omitted.
     * @returns {Object[]} The meshes to draw, in draw order (`out` when given).
     */
    Build(objects: any[], camera: {
        projectionMatrix: Float32Array;
        viewMatrix: Float32Array;
    }, out?: any[]): any[];
    GetBounds(geometry: any): any;
    #private;
}
