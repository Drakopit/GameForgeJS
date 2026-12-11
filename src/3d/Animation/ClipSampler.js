/** Sample a glTF STEP/LINEAR TRS track, using shortest-path quaternion slerp. */
export function SampleTrack(sampler, path, time) {
    const size = path === 'rotation' ? 4 : 3;
    const times = sampler.input;
    if (!times.length) throw new Error('Animation track has no keyframes.');
    if (!['LINEAR', 'STEP'].includes(sampler.interpolation)) {
        throw new Error(`Unsupported animation interpolation: ${sampler.interpolation}`);
    }
    let low = 0;
    let high = times.length - 1;
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (times[middle] <= time) low = middle;
        else high = middle - 1;
    }
    const next = Math.min(low + 1, times.length - 1);
    const a = Array.from(sampler.output.slice(low * size, (low + 1) * size));
    if (sampler.interpolation === 'STEP' || low === next || time <= times[0]) return a;
    const b = Array.from(sampler.output.slice(next * size, (next + 1) * size));
    const t = (time - times[low]) / (times[next] - times[low]);
    if (path !== 'rotation') return a.map((value, index) => value + (b[index] - value) * t);
    return Slerp(a, b, t);
}

function Slerp(a, b, t) {
    let dot = a.reduce((sum, value, index) => sum + value * b[index], 0);
    if (dot < 0) {
        b = b.map(value => -value);
        dot = -dot;
    }
    let result;
    if (dot > 0.9995) result = a.map((value, index) => value + (b[index] - value) * t);
    else {
        const angle = Math.acos(Math.min(1, dot));
        const left = Math.sin((1 - t) * angle) / Math.sin(angle);
        const right = Math.sin(t * angle) / Math.sin(angle);
        result = a.map((value, index) => value * left + b[index] * right);
    }
    const length = Math.hypot(...result);
    return result.map(value => value / length);
}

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
export function SampleWeights(sampler, count, time, out = new Float32Array(count)) {
    const times = sampler.input;
    if (!times.length) throw new Error('Animation track has no keyframes.');
    const cubic = sampler.interpolation === 'CUBICSPLINE';
    if (!cubic && !['LINEAR', 'STEP'].includes(sampler.interpolation)) {
        throw new Error(`Unsupported animation interpolation: ${sampler.interpolation}`);
    }
    let low = 0;
    let high = times.length - 1;
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (times[middle] <= time) low = middle;
        else high = middle - 1;
    }
    const next = Math.min(low + 1, times.length - 1);
    const stride = cubic ? count * 3 : count;
    const a = low * stride + (cubic ? count : 0);
    const values = sampler.output;
    if (sampler.interpolation === 'STEP' || low === next || time <= times[0]) {
        for (let index = 0; index < count; index++) out[index] = values[a + index];
        return out;
    }
    const b = next * stride + (cubic ? count : 0);
    const span = times[next] - times[low];
    const t = (time - times[low]) / span;
    if (!cubic) {
        for (let index = 0; index < count; index++) out[index] = values[a + index] + (values[b + index] - values[a + index]) * t;
        return out;
    }
    const t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    const outTangent = low * stride + 2 * count, inTangent = next * stride;
    for (let index = 0; index < count; index++) {
        out[index] = h00 * values[a + index] + h10 * span * values[outTangent + index]
            + h01 * values[b + index] + h11 * span * values[inTangent + index];
    }
    return out;
}
