/**
 * G12: the view matrix of a probe's cube face: the camera at `position` whose NDC (x, y, -1) ray is
 * CubeFaceRayMatrix's (x, y, 1), so a face drawn with it is the face the EnvironmentLight capture
 * draws (same orientation; a proper rotation, so front faces stay counter-clockwise).
 * @param {Float32Array|number[]} out - 16 numbers.
 * @param {number} face
 * @param {ArrayLike<number>} position
 * @param {Float32Array} ray - 9-number scratch.
 */
export function ProbeFaceView(out: Float32Array | number[], face: number, position: ArrayLike<number>, ray: Float32Array): number[] | Float32Array<ArrayBufferLike>;
/** Initial or invalidated captures are atomic. Only ongoing refreshes consume the shared budget. */
export function CaptureSteps(probe: any, state: any, budget: any): {
    faces: number;
    restart: boolean;
};
/** G12: the steps of a probe update: 6 cube faces drawn, then 6 faces prefiltered. */
export const PROBE_STEPS: 12;
