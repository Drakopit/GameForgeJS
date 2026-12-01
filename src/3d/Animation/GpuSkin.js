import { Mat4 } from '../../core/Math/Mat4.js';

/**
 * GPU linear blend skinning for one skinned mesh. Each pose only computes the joint palette
 * (`palette`, one 4x4 matrix per joint); WebGL3DRenderer uploads it as a texture and the vertex
 * shader blends the four influences, so the geometry stays in its bind pose and can be shared by
 * every instance of the model. Same palette as `CpuSkinDeformer`:
 * inverse(mesh node world) * joint world * inverse bind matrix.
 */
export class GpuSkin {
    constructor(mesh) {
        this.mesh = mesh;
        this.part = mesh.modelPart;
        if (this.part.targets?.length) throw new Error('GPU skinning does not support morph targets yet.');
        const geometry = mesh.geometry;
        const count = geometry.vertexCount * 4;
        const jointCount = this.part.skin.joints.length;
        if (this.part.joints?.length !== count || this.part.weights?.length !== count) {
            throw new Error('Skinned geometry requires four joint indices and weights per vertex.');
        }
        if (!geometry.skinJoints) {
            for (let i = 0; i < count; i++) {
                if (!Number.isInteger(this.part.joints[i]) || this.part.joints[i] < 0 || this.part.joints[i] >= jointCount
                    || !Number.isFinite(this.part.weights[i]) || this.part.weights[i] < 0) {
                    throw new Error('Invalid skin joint index or weight.');
                }
            }
            // Shared, read-only vertex attributes: identical for every instance of this part.
            geometry.skinJoints = Float32Array.from(this.part.joints);
            geometry.skinWeights = Float32Array.from(this.part.weights);
        }
        this.jointCount = jointCount;
        this.palette = new Float32Array(jointCount * 16);
        this.version = 0;
        this.inverseMesh = Mat4.create();
        this.scratch = Mat4.create();
        this.joint = Mat4.create();
        // The skinned shape moves within its bind-pose bounds plus a margin (frustum culling).
        mesh.cullPadding = Math.max(mesh.cullPadding ?? 0, 0.5);
        mesh.skin = this;
    }

    /** Computes the joint palette of a pose (no vertex work). */
    Apply(pose) {
        const { part } = this;
        if (!Mat4.invert(this.inverseMesh, pose.world[part.node.index])) throw new Error('Singular skinned mesh transform.');
        const binds = part.skin.inverseBindMatrices;
        for (let index = 0; index < this.jointCount; index++) {
            const world = pose.world[part.skin.joints[index]];
            if (binds) Mat4.multiply(this.scratch, world, binds.subarray(index * 16, index * 16 + 16));
            else Mat4.copy(this.scratch, world);
            Mat4.multiply(this.joint, this.inverseMesh, this.scratch);
            this.palette.set(this.joint, index * 16);
        }
        this.version++;
    }
}
