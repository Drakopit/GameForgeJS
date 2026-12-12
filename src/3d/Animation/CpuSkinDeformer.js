import { Mat4 } from '../../core/Math/Mat4.js';
import { Geometry3D } from '../Render3D/Mesh/Geometry3D.js';
import { MorphTargets } from './MorphTargets.js';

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
    constructor(mesh, morphWeights = null) {
        this.mesh = mesh;
        this.part = mesh.modelPart;
        if (this.part.targets?.length && !this.part.morphTargets?.length) {
            throw new Error('CPU skinning requires morph targets parsed by ModelLoader (part.morphTargets).');
        }
        this.positions = new Float32Array(mesh.geometry.positions);
        this.normals = new Float32Array(mesh.geometry.EnsureNormals().normals);
        this.tangents = new Float32Array(mesh.geometry.EnsureTangents().tangents);
        // Never mutate a loaded asset or a geometry shared with other model instances: deform a copy.
        mesh.geometry = new Geometry3D({
            positions: new Float32Array(this.positions),
            normals: new Float32Array(this.normals),
            uvs: mesh.geometry.uvs,
            tangents: new Float32Array(this.tangents),
            indices: mesh.geometry.indices,
        });
        const count = mesh.geometry.vertexCount * 4;
        if (this.part.joints?.length !== count || this.part.weights?.length !== count) {
            throw new Error('Skinned geometry requires four joint indices and weights per vertex.');
        }
        for (let i = 0; i < count; i++) {
            if (!Number.isInteger(this.part.joints[i]) || this.part.joints[i] < 0
                || this.part.joints[i] >= this.part.skin.joints.length
                || !Number.isFinite(this.part.weights[i]) || this.part.weights[i] < 0) {
                throw new Error('Invalid skin joint index or weight.');
            }
        }
        this.morph = this.part.morphTargets?.length ? new MorphTargets(this.part, mesh.geometry.vertexCount) : null;
        this.morphWeights = this.morph ? morphWeights ?? Float32Array.from(this.part.morphWeights ?? []) : null;
        if (this.morph && this.morphWeights.length !== this.morph.count) throw new Error('Morph weights must match the morph targets.');
    }

    Apply(pose) {
        const { mesh, part } = this;
        const inverseMesh = Mat4.create();
        if (!Mat4.invert(inverseMesh, pose.world[part.node.index])) throw new Error('Singular skinned mesh transform.');
        const palette = part.skin.joints.map((joint, index) => {
            const bind = part.skin.inverseBindMatrices
                ? part.skin.inverseBindMatrices.subarray(index * 16, index * 16 + 16) : Mat4.create();
            return Mat4.multiply(Mat4.create(), inverseMesh,
                Mat4.multiply(Mat4.create(), pose.world[joint], bind));
        });
        // Morph before skinning (bind space). All-zero weights skin the base streams unchanged.
        const morphed = this.morph?.Blend(this.positions, this.normals, this.morphWeights) ?? false;
        const positions = morphed ? this.morph.positions : this.positions;
        const normals = morphed ? this.morph.normals : this.normals;
        const blended = new Float32Array(16);
        const normalMatrix = Mat4.create();
        for (let vertex = 0; vertex < mesh.geometry.vertexCount; vertex++) {
            blended.fill(0);
            let totalWeight = 0;
            for (let influence = 0; influence < 4; influence++) {
                const index = vertex * 4 + influence;
                const weight = part.weights[index];
                const matrix = palette[part.joints[index]];
                totalWeight += weight;
                for (let cell = 0; cell < 16; cell++) blended[cell] += matrix[cell] * weight;
            }
            if (totalWeight === 0) Mat4.identity(blended);
            else for (let cell = 0; cell < 16; cell++) blended[cell] /= totalWeight;
            TransformVector(blended, positions, mesh.geometry.positions, vertex * 3, 1);
            if (!Mat4.invert(normalMatrix, blended)) throw new Error('Singular skin deformation.');
            Mat4.transpose(normalMatrix, normalMatrix);
            TransformVector(normalMatrix, normals, mesh.geometry.normals, vertex * 3, 0);
            Normalize(mesh.geometry.normals, vertex * 3);
            TransformVector(blended, this.tangents, mesh.geometry.tangents, vertex * 4, 0);
            Normalize(mesh.geometry.tangents, vertex * 4);
        }
        mesh.geometry.MarkUpdated();
    }
}

function TransformVector(matrix, source, target, offset, w) {
    const x = source[offset], y = source[offset + 1], z = source[offset + 2];
    target[offset] = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12] * w;
    target[offset + 1] = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13] * w;
    target[offset + 2] = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14] * w;
}

function Normalize(vector, offset) {
    const length = Math.hypot(vector[offset], vector[offset + 1], vector[offset + 2]) || 1;
    for (let component = 0; component < 3; component++) vector[offset + component] /= length;
}
