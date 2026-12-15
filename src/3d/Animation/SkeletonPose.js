import { Mat4 } from '../../core/Math/Mat4.js';

/**
 * Instance-local node transforms (glTF nodes, or a `Skeleton3D`'s bones), independent of the
 * shared loaded asset: `local[i]` translation / rotation (XYZW) / scale arrays, written in place
 * by animation, and `world[i]` matrices (model space). `Reset` and `UpdateWorld` allocate nothing.
 */
export class SkeletonPose {
    /** @param {{name?: string, children: number[], translation: number[], rotation: number[], scale: number[], matrix?: number[]|null}[]} nodes */
    constructor(nodes) {
        this.nodes = nodes;
        this.world = nodes.map(() => Mat4.create());
        this.parents = nodes.map(() => -1);
        nodes.forEach((node, index) => {
            for (const child of node.children) {
                if (!nodes[child] || this.parents[child] !== -1) throw new Error('Invalid skeleton hierarchy.');
                this.parents[child] = index;
            }
        });
        /** Node indices, parents before children. */
        this.order = [];
        const status = new Uint8Array(nodes.length);
        const visit = index => {
            if (status[index] === 2) return;
            if (status[index] === 1) throw new Error('Skeleton hierarchy contains a cycle.');
            status[index] = 1;
            if (this.parents[index] !== -1) visit(this.parents[index]);
            status[index] = 2;
            this.order.push(index);
        };
        nodes.forEach((node, index) => visit(index));
        this.localMatrix = Mat4.create();
        this.local = nodes.map(node => ({ translation: [...node.translation], rotation: [...node.rotation], scale: [...node.scale] }));
    }

    /** Back to the rest pose (in place). */
    Reset() {
        for (let i = 0; i < this.nodes.length; i++) {
            const node = this.nodes[i], pose = this.local[i];
            for (let c = 0; c < 3; c++) { pose.translation[c] = node.translation[c]; pose.scale[c] = node.scale[c]; }
            for (let c = 0; c < 4; c++) pose.rotation[c] = node.rotation[c];
        }
    }

    /** World (model-space) matrices from the local transforms, parents first. */
    UpdateWorld() {
        const local = this.localMatrix;
        for (let k = 0; k < this.order.length; k++) {
            const index = this.order[k];
            const node = this.nodes[index];
            if (node.matrix) Mat4.copy(local, node.matrix);
            else ComposeTRS(local, this.local[index]);
            const parent = this.parents[index];
            if (parent !== -1) Mat4.multiply(this.world[index], this.world[parent], local);
            else Mat4.copy(this.world[index], local);
        }
    }
}

/**
 * T · R · S into `out` (XYZW quaternion; no allocation).
 * @param {Float32Array} out @param {{translation: ArrayLike<number>, rotation: ArrayLike<number>, scale: ArrayLike<number>}} pose
 */
export function ComposeTRS(out, pose) {
    const q = pose.rotation, t = pose.translation, s = pose.scale;
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
    out[0] = (1 - 2 * (yy + zz)) * s[0]; out[1] = 2 * (xy + wz) * s[0]; out[2] = 2 * (xz - wy) * s[0]; out[3] = 0;
    out[4] = 2 * (xy - wz) * s[1]; out[5] = (1 - 2 * (xx + zz)) * s[1]; out[6] = 2 * (yz + wx) * s[1]; out[7] = 0;
    out[8] = 2 * (xz + wy) * s[2]; out[9] = 2 * (yz - wx) * s[2]; out[10] = (1 - 2 * (xx + yy)) * s[2]; out[11] = 0;
    out[12] = t[0]; out[13] = t[1]; out[14] = t[2]; out[15] = 1;
    return out;
}
