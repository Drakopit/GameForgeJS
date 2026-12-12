/** Vertices a target moves (any nonzero position or normal delta), in ascending order. */
export function ActiveVertices(target: any, vertexCount: any): Uint32Array<ArrayBuffer>;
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
    /** True when every weight is 0: the morph is the identity and no work is needed. */
    static IsIdentity(weights: any): boolean;
    /**
     * @param {Object} part - Model part with `morphTargets` (see ModelLoader).
     * @param {number} vertexCount - Vertices of the part.
     */
    constructor(part: any, vertexCount: number);
    targets: any;
    count: any;
    positions: Float32Array<ArrayBuffer>;
    normals: Float32Array<ArrayBuffer>;
    /** Per-vertex marker of normals to renormalize (compared against `stamp`). */
    marks: Uint32Array<ArrayBuffer>;
    stamp: number;
    /**
     * Writes the morphed streams into `this.positions` / `this.normals`.
     * @param {Float32Array} positions - Base (bind-pose) positions.
     * @param {Float32Array} normals - Base (bind-pose) normals, same length.
     * @param {ArrayLike<number>} weights - One weight per target.
     * @returns {boolean} False (nothing written) when every weight is 0: use the base streams.
     */
    Blend(positions: Float32Array, normals: Float32Array, weights: ArrayLike<number>): boolean;
}
