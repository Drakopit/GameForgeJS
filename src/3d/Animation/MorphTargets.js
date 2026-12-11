/**
 * CPU reference for glTF morph targets (blend shapes) on one mesh part.
 *
 * Pass contract (morph before skinning, both in the mesh's bind space):
 *   morphed position = base + Σ wᵢ·ΔPᵢ
 *   morphed normal   = normalize(base + Σ wᵢ·ΔNᵢ)
 * then skinning (when the part has a skin) deforms the morphed stream:
 *   final position = skin(morphed position), final normal = skin-normal(morphed normal).
 * The deformers write the result into the instance's private geometry, which both the color and
 * the shadow (depth) pass draw, so the two passes always see the same shape.
 *
 * Tangents keep their bind-pose values (glTF TANGENT deltas are not read). Normals of vertices
 * that no active target moves are left untouched (glTF requires unit normals).
 */
export class MorphTargets {
    /**
     * @param {Object} part - Model part with `morphTargets` (see ModelLoader).
     * @param {number} vertexCount - Vertices of the part.
     */
    constructor(part, vertexCount) {
        const targets = part.morphTargets ?? [];
        if (!targets.length) throw new Error('MorphTargets requires a part with morph targets.');
        this.targets = targets.map(target => {
            for (const stream of ['positions', 'normals']) {
                if (target[stream] && target[stream].length !== vertexCount * 3) {
                    throw new Error(`Morph target '${target.name}' has ${target[stream].length / 3} ${stream} for ${vertexCount} vertices.`);
                }
            }
            return { positions: target.positions, normals: target.normals, vertices: target.vertices ?? ActiveVertices(target, vertexCount) };
        });
        this.count = targets.length;
        this.positions = new Float32Array(vertexCount * 3);
        this.normals = new Float32Array(vertexCount * 3);
        /** Per-vertex marker of normals to renormalize (compared against `stamp`). */
        this.marks = new Uint32Array(vertexCount);
        this.stamp = 0;
    }

    /** True when every weight is 0: the morph is the identity and no work is needed. */
    static IsIdentity(weights) {
        for (let index = 0; index < weights.length; index++) if (weights[index] !== 0) return false;
        return true;
    }

    /**
     * Writes the morphed streams into `this.positions` / `this.normals`.
     * @param {Float32Array} positions - Base (bind-pose) positions.
     * @param {Float32Array} normals - Base (bind-pose) normals, same length.
     * @param {ArrayLike<number>} weights - One weight per target.
     * @returns {boolean} False (nothing written) when every weight is 0: use the base streams.
     */
    Blend(positions, normals, weights) {
        if (MorphTargets.IsIdentity(weights)) return false;
        const outPositions = this.positions, outNormals = this.normals, marks = this.marks;
        outPositions.set(positions);
        outNormals.set(normals);
        const stamp = this.stamp = (this.stamp + 1) >>> 0 || 1;
        if (stamp === 1) marks.fill(0);
        for (let target = 0; target < this.count; target++) {
            const weight = weights[target];
            if (!weight) continue;
            const { positions: dp, normals: dn, vertices } = this.targets[target];
            for (let item = 0; item < vertices.length; item++) {
                const offset = vertices[item] * 3;
                if (dp) {
                    outPositions[offset] += weight * dp[offset];
                    outPositions[offset + 1] += weight * dp[offset + 1];
                    outPositions[offset + 2] += weight * dp[offset + 2];
                }
                if (dn && (dn[offset] || dn[offset + 1] || dn[offset + 2])) {
                    outNormals[offset] += weight * dn[offset];
                    outNormals[offset + 1] += weight * dn[offset + 1];
                    outNormals[offset + 2] += weight * dn[offset + 2];
                    marks[vertices[item]] = stamp;
                }
            }
        }
        for (let vertex = 0; vertex < marks.length; vertex++) {
            if (marks[vertex] !== stamp) continue;
            const offset = vertex * 3;
            const length = Math.hypot(outNormals[offset], outNormals[offset + 1], outNormals[offset + 2]);
            if (length > 0) {
                outNormals[offset] /= length;
                outNormals[offset + 1] /= length;
                outNormals[offset + 2] /= length;
            }
        }
        return true;
    }
}

/** Vertices a target moves (any nonzero position or normal delta), in ascending order. */
export function ActiveVertices(target, vertexCount) {
    const active = [];
    const { positions, normals } = target;
    for (let vertex = 0; vertex < vertexCount; vertex++) {
        const offset = vertex * 3;
        if ((positions && (positions[offset] || positions[offset + 1] || positions[offset + 2]))
            || (normals && (normals[offset] || normals[offset + 1] || normals[offset + 2]))) active.push(vertex);
    }
    return Uint32Array.from(active);
}
