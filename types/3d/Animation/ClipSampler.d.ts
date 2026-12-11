/** Sample a glTF STEP/LINEAR TRS track, using shortest-path quaternion slerp. */
export function SampleTrack(sampler: any, path: any, time: any): any;
/**
 * Samples a glTF `weights` track (morph target weights of one mesh node) at `time` into `out`.
 * LINEAR and STEP behave as for TRS tracks; CUBICSPLINE follows the glTF Hermite spline (each key
 * stores in-tangents, values, out-tangents for every target). Before the first key the first value
 * is held, after the last key the last one. A pure function of `time`: seeking never depends on
 * playback history.
 * @param {{interpolation: string, input: ArrayLike<number>, output: ArrayLike<number>}} sampler
 * @param {number} count - Morph targets of the mesh (weights per key).
 * @param {number} time - Clip time in seconds.
 * @param {Float32Array} [out] - Receives `count` weights.
 * @returns {Float32Array} `out`.
 */
export function SampleWeights(sampler: {
    interpolation: string;
    input: ArrayLike<number>;
    output: ArrayLike<number>;
}, count: number, time: number, out?: Float32Array): Float32Array;
