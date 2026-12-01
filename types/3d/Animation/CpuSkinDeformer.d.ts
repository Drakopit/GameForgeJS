/**
 * CPU linear blend skinning: deforms a private copy of the mesh geometry every pose. Works with
 * any renderer, but costs a matrix blend and inverse per vertex per frame; `GpuSkin` is the fast
 * path for WebGL3DRenderer.
 */
export class CpuSkinDeformer {
    constructor(mesh: any);
    mesh: any;
    part: any;
    positions: Float32Array<any>;
    normals: Float32Array<any>;
    tangents: Float32Array<any>;
    Apply(pose: any): void;
}
