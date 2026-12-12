import { Geometry3D } from '../Render3D/Mesh/Geometry3D.js';
import { MorphTargets } from './MorphTargets.js';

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
    constructor(mesh, morphWeights = null) {
        this.mesh = mesh;
        this.part = mesh.modelPart;
        this.positions = new Float32Array(mesh.geometry.positions);
        this.normals = new Float32Array(mesh.geometry.EnsureNormals().normals);
        this.morph = new MorphTargets(this.part, mesh.geometry.vertexCount);
        this.morphWeights = morphWeights ?? Float32Array.from(this.part.morphWeights ?? []);
        if (this.morphWeights.length !== this.morph.count) throw new Error('Morph weights must match the morph targets.');
        // Never mutate a loaded asset or a geometry shared with other model instances.
        const source = mesh.geometry;
        mesh.geometry = new Geometry3D({
            positions: new Float32Array(this.positions),
            normals: new Float32Array(this.normals),
            uvs: source.uvs,
            tangents: source.tangents,
            colors: source.colors,
            indices: source.indices,
        });
        this.applied = new Float32Array(this.morph.count);
    }

    Apply() {
        const weights = this.morphWeights, applied = this.applied;
        let changed = false;
        for (let index = 0; index < weights.length; index++) if (weights[index] !== applied[index]) changed = true;
        if (!changed) return;
        applied.set(weights);
        const geometry = this.mesh.geometry;
        if (this.morph.Blend(this.positions, this.normals, weights)) {
            geometry.positions.set(this.morph.positions);
            geometry.normals.set(this.morph.normals);
        } else {
            geometry.positions.set(this.positions);
            geometry.normals.set(this.normals);
        }
        geometry.MarkUpdated();
    }
}
