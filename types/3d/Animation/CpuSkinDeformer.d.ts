/**
 * CPU linear blend skinning: deforms a private copy of the mesh geometry every pose. Works with
 * any renderer, but costs a matrix blend and inverse per vertex per frame; `GpuSkin` is the fast
 * path for WebGL3DRenderer.
 *
 * Parts with glTF morph targets (`part.morphTargets`, see ModelLoader) are morphed first, in bind
 * space, then skinned (see `MorphTargets` for the pass contract). When every weight is 0 the morph
 * step is skipped and the base streams are skinned exactly as for a part without targets.
 */
export class CpuSkinDeformer {
    /**
     * @param {Mesh} mesh - Skinned mesh (with `modelPart`).
     * @param {Float32Array|null} [morphWeights=null] - Live morph weights (one per target) read on
     *   every `Apply`; defaults to a copy of `part.morphWeights`.
     */
    constructor(mesh: Mesh, morphWeights?: Float32Array | null);
    mesh: Mesh;
    part: any;
    positions: Float32Array<any>;
    normals: Float32Array<any>;
    tangents: Float32Array<any>;
    morph: MorphTargets;
    morphWeights: Float32Array<ArrayBufferLike>;
    Apply(pose: any): void;
}
import { MorphTargets } from './MorphTargets.js';
