/**
 * GPU linear blend skinning for one skinned mesh. Each pose only computes the joint palette
 * (`palette`, one 4x4 matrix per joint); WebGL3DRenderer uploads it as a texture and the vertex
 * shader blends the four influences, so the geometry stays in its bind pose and can be shared by
 * every instance of the model. Same palette as `CpuSkinDeformer`:
 * inverse(mesh node world) * joint world * inverse bind matrix.
 */
export class GpuSkin {
    constructor(mesh: any);
    mesh: any;
    part: any;
    jointCount: any;
    palette: Float32Array<ArrayBuffer>;
    version: number;
    inverseMesh: Float32Array<ArrayBuffer>;
    scratch: Float32Array<ArrayBuffer>;
    joint: Float32Array<ArrayBuffer>;
    /** Computes the joint palette of a pose (no vertex work). */
    Apply(pose: any): void;
}
