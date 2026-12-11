export const subjects = ["black-hole", "sun", "red-giant", "blue-star"];
export const resolution = [1920, 1080];

const stateAt = (subject, time) => ({ subject, time, inclination: 13, activity: 1 });
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const visibleFrame = async () => {
    if (document.hidden) throw new Error("Mantenha a aba visível durante a medição.");
    const timestamp = await nextFrame();
    if (document.hidden) throw new Error("A aba ficou oculta. Repita a medição.");
    return timestamp;
};

function stats(samples) {
    if (!samples.length) return null;
    const sorted = samples.toSorted((a, b) => a - b);
    const percentile = p => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(3));
    return { p50: percentile(0.5), p95: percentile(0.95) };
}

export async function benchmark(renderer, setStatus, firstSubject = 0) {
    const warmupFrames = 24, sampledFrames = 90;
    const timerWarmup = 3, timerBatches = 12, batchSize = 16, preheat = 8;
    const rows = [];
    for (let offset = 0; offset < subjects.length; offset++) {
        const subject = (firstSubject + offset) % subjects.length;
        setStatus(`Medindo ${subjects[subject]} em ${renderer.name}. Mantenha a aba visível.`);
        const cadence = [], submit = [], gpu = [];
        let last;
        for (let i = 0; i < warmupFrames + sampledFrames; i++) {
            const now = await visibleFrame();
            if (i === warmupFrames || i === warmupFrames + sampledFrames / 2) {
                setStatus(`Medindo ${subjects[subject]} em ${renderer.name} (${i - warmupFrames}/${sampledFrames} quadros).`);
            }
            const state = stateAt(subject, i / 30);
            const start = performance.now();
            renderer.draw(state);
            if (i >= warmupFrames) {
                submit.push(performance.now() - start);
                cadence.push(now - last);
            }
            last = now;
        }
        if (renderer.canTime) {
            setStatus(`Coletando timestamps de ${subjects[subject]} em ${renderer.name}.`);
            for (let i = 0; i < timerWarmup + timerBatches; i++) {
                await visibleFrame();
                const phase = n => stateAt(subject, (i * batchSize + n) / 60);
                for (let n = -preheat; n < 0; n++) renderer.draw(phase(n));
                const elapsed = await renderer.time(Array.from({ length: batchSize }, (_, n) => phase(n)));
                if (i >= timerWarmup && elapsed !== null) gpu.push(elapsed / batchSize);
            }
        }
        rows.push({ subject: subjects[subject], gpuSamples: gpu.length, gpuMs: stats(gpu),
            frameIntervalMs: stats(cadence), cpuSubmitMs: stats(submit) });
    }
    return { backend: renderer.name, adapter: renderer.adapter, resolution, warmupFrames, sampledFrames,
        timerWarmup, timerBatches, batchSize, preheat, rows };
}

function compare(webgl, webgpu) {
    let error = 0, distinctPixels = 0;
    for (let i = 0; i < webgl.length; i += 4) {
        const r = Math.abs(webgl[i] - webgpu[i]);
        const g = Math.abs(webgl[i + 1] - webgpu[i + 1]);
        const b = Math.abs(webgl[i + 2] - webgpu[i + 2]);
        error += r + g + b;
        if (Math.max(r, g, b) > 3) distinctPixels++;
    }
    const pixels = webgl.length / 4;
    return { meanRGB8: Number((error / (3 * pixels)).toFixed(5)),
        pixelsAbove3Pct: Number((100 * distinctPixels / pixels).toFixed(5)) };
}

export async function parity(webgl, webgpu) {
    const samples = [];
    for (const [subject, name] of subjects.entries()) {
        for (const time of [0.75, 2.25]) {
            await visibleFrame();
            const state = stateAt(subject, time);
            const gl = webgl.capture(state);
            const gpu = await webgpu.capture(state);
            samples.push({ subject: name, time, ...compare(gl, gpu) });
        }
    }
    return { resolution, samples };
}
