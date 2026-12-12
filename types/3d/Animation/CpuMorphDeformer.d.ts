/**
 * CPU morph targets for a mesh part without a skin: writes base + Σ wᵢ·Δᵢ into a private copy of
 * the geometry (see `MorphTargets` for the contract). The copy is only rewritten, and re-uploaded,
 * when the weights change. Skinned parts are morphed by `CpuSkinDeformer` instead.
 */
export class CpuMorphDeformer {
    /**
     * @param {Mesh} mesh - Mesh whose `modelPart` has `morphTargets`.
     * @param {Float32Array|null} [morphWeights=null] - Live weights read on every `Apply`.
     */
    constructor(mesh: Mesh, morphWeights?: Float32Array | null);
    mesh: Mesh;
    part: any;
    positions: Float32Array<any>;
    normals: Float32Array<any>;
    morph: MorphTargets;
    morphWeights: Float32Array<ArrayBufferLike>;
    applied: Float32Array<any>;
    Apply(): void;
}
import { MorphTargets } from './MorphTargets.js';
