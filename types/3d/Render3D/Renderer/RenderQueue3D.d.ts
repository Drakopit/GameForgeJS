/**
 * Conservative world AABB frustum rejection; transparent surfaces sort back-to-front.
 * Instanced meshes are tested with the bounds of their drawn instances (none drawn: skipped);
 * `mesh.cullPadding` grows the bounds (e.g. GPU-skinned meshes move beyond their bind pose).
 */
export class RenderQueue3D {
    bounds: WeakMap<object, any>;
    culled: number;
    Build(objects: any, camera: any): any[];
    GetBounds(geometry: any): any;
}
