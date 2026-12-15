/**
 * A tube mesh along polylines (ropes, cables, chains of particles), rewritten in place each frame
 * (PHY-01): `sides` vertices per ring, rings on parallel-transported frames (no twisting flips),
 * UVs around (u) and along (v, in metres / `uvScale`). Allocation-free after construction.
 */
export class PbdTube3D {
    /**
     * @param {number[]} counts - Points of each polyline.
     * @param {Object} [options]
     * @param {number} [options.sides=6] - Vertices around.
     * @param {number} [options.radius=0.02]
     * @param {number} [options.uvScale=1] - Metres per V unit.
     */
    constructor(counts: number[], { sides, radius, uvScale }?: {
        sides?: number;
        radius?: number;
        uvScale?: number;
    });
    counts: Int32Array<ArrayBuffer>;
    sides: number;
    radius: number;
    uvScale: number;
    geometry: Geometry3D;
    frame: Float64Array<ArrayBuffer>;
    /**
     * Rebuilds the tube around the polylines.
     * @param {ArrayLike<number>} points - XYZ of every polyline's points, one after the other.
     * @param {ArrayLike<number>|null} [radii=null] - A radius per point (null: `radius`).
     */
    Update(points: ArrayLike<number>, radii?: ArrayLike<number> | null): void;
}
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
