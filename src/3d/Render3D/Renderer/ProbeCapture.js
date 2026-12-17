import { CubeFaceRayMatrix } from "../Light/IblReference.js";

/** G12: the steps of a probe update: 6 cube faces drawn, then 6 faces prefiltered. */
export const PROBE_STEPS = 12;

/**
 * G12: the view matrix of a probe's cube face: the camera at `position` whose NDC (x, y, -1) ray is
 * CubeFaceRayMatrix's (x, y, 1), so a face drawn with it is the face the EnvironmentLight capture
 * draws (same orientation; a proper rotation, so front faces stay counter-clockwise).
 * @param {Float32Array|number[]} out - 16 numbers.
 * @param {number} face
 * @param {ArrayLike<number>} position
 * @param {Float32Array} ray - 9-number scratch.
 */
export function ProbeFaceView(out, face, position, ray) {
    CubeFaceRayMatrix(ray, face, 0);
    // Camera axes in world space: right = s, up = t, back = -n (columns of the ray matrix).
    const right = [ray[0], ray[1], ray[2]], up = [ray[3], ray[4], ray[5]], back = [-ray[6], -ray[7], -ray[8]];
    for (let i = 0; i < 3; i++) { out[i * 4] = right[i]; out[i * 4 + 1] = up[i]; out[i * 4 + 2] = back[i]; out[i * 4 + 3] = 0; }
    out[12] = -(right[0] * position[0] + right[1] * position[1] + right[2] * position[2]);
    out[13] = -(up[0] * position[0] + up[1] * position[1] + up[2] * position[2]);
    out[14] = -(back[0] * position[0] + back[1] * position[1] + back[2] * position[2]);
    out[15] = 1;
    return out;
}

/** G12: whether a probe still has the position, box size and centre it was captured with. */
function SameProbePlacement(placement, probe) {
    for (const key of ["position", "size", "center"]) for (let i = 0; i < 3; i++) if (placement[key][i] !== (probe[key]?.[i] ?? 0)) return false;
    return true;
}

/** Initial or invalidated captures are atomic. Only ongoing refreshes consume the shared budget. */
export function CaptureSteps(probe, state, budget) {
    const changed = probe.mode === "onChange" && state.ready && !SameProbePlacement(state.placement, probe);
    if (!state.ready || state.version !== probe.version || changed) return { faces: PROBE_STEPS, restart: true };
    const updating = probe.mode === "realtime" || state.cursor > 0;
    return { faces: updating ? Math.min(budget, PROBE_STEPS - state.cursor) : 0, restart: false };
}
