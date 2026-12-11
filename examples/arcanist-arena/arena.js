import { createStage, duration } from "./stage.js";
import { createWebGL } from "./webgl.js";
import { createWebGPU } from "./webgpu.js";

const canvas = document.querySelector("canvas");
const status = document.querySelector("#status");
const result = document.querySelector("#results");
const controls = document.querySelector("#controls");
const play = document.querySelector("#play");
const timeline = document.querySelector("#timeline");
const face = document.querySelector("#face");
const seconds = document.querySelector("#seconds");
const params = new URLSearchParams(location.search);
const mode = params.get("benchmark");
const benchmark = mode === "gl" || mode === "gpu";
const parity = params.has("parity");
const preferred = benchmark ? mode : params.get("backend");
const size = [1920, 1080];
const frames = [0.65, 5.47, 6.75, 9.15];

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const describe = message => { status.textContent = message; };

function emit(data) {
    result.textContent = JSON.stringify(data, null, 2);
    result.hidden = false;
    result.dataset.state = "complete";
}

function stats(samples) {
    if (!samples.length) return null;
    const sorted = samples.toSorted((a, b) => a - b);
    const pct = p => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(3));
    return { p50: pct(0.50), p95: pct(0.95) };
}

async function visibleFrame() {
    const time = await nextFrame();
    if (document.hidden) throw new Error("A aba ficou oculta. Repita a medição.");
    return time;
}

async function measure(renderer, stage) {
    const warmup = 24, sampled = 120, batchSize = 8, warmupBatches = 3, batches = 12;
    const gpu = [], cpuPose = [], cpuRender = [], frameInterval = [], draws = [];
    const delta = duration / sampled;
    let previous;
    describe(`Medindo animação, CPU e cadência em ${renderer.label}.`);
    for (let i = 0; i < warmup + sampled; i++) {
        const now = await visibleFrame();
        const start = performance.now();
        stage.pose(Math.max(0, i - warmup) * delta);
        const submitted = performance.now();
        const calls = renderer.render();
        if (i >= warmup) {
            cpuPose.push(submitted - start);
            cpuRender.push(performance.now() - submitted);
            frameInterval.push(now - previous);
            draws.push(calls);
        }
        previous = now;
    }
    if (renderer.canTime) {
        for (let j = -warmupBatches; j < batches; j++) {
            describe(`Medindo sombra e cor em ${renderer.label} (${Math.max(0, j + 1)}/${batches}).`);
            await visibleFrame();
            const seed = Math.max(0, j) * duration / batches;
            for (let i = 0; i < 4; i++) {
                stage.pose(seed + i * 0.025);
                renderer.render();
            }
            const phases = Array.from({ length: batchSize }, (_, i) => seed + i * 0.025);
            const elapsed = await renderer.measure(phases, stage.pose);
            if (j >= 0 && elapsed !== null && elapsed > 0) gpu.push(elapsed / batchSize);
        }
    }
    emit({ backend: renderer.label, adapter: renderer.adapter, resolution: size, duration, warmup, sampled,
        batchSize, warmupBatches, gpuSamples: gpu.length, faceVertices: stage.faceCount,
        drawCount: stats(draws), gpuMs: stats(gpu), poseCpuMs: stats(cpuPose), renderCpuMs: stats(cpuRender),
        rafMs: stats(frameInterval) });
    describe("Medição concluída.");
}

function difference(a, b, crop) {
    const [x0, y0, w, h] = crop;
    let total = 0, over = 0;
    for (let y = y0; y < y0+h; y++) for (let x = x0; x < x0+w; x++) {
        const i = 4 * (y*size[0] + x);
        const r = Math.abs(a[i] - b[i]), g = Math.abs(a[i+1] - b[i+1]), bDiff = Math.abs(a[i+2] - b[i+2]);
        total += r + g + bDiff;
        if (Math.max(r, g, bDiff) > 3) over++;
    }
    return { meanRGB8: Number((total / (3*w*h)).toFixed(4)), pixelsAbove3Pct: Number((100*over/(w*h)).toFixed(4)) };
}

async function compare(stage) {
    const other = document.createElement("canvas");
    [other.width, other.height] = size;
    const webgl = createWebGL(other, stage);
    try {
        const webgpu = await createWebGPU(canvas, stage, { capture: true });
        try {
            const data = [];
            for (const time of frames) {
                describe(`Comparando o quadro em ${time} s.`);
                await nextFrame();
                stage.pose(time);
                const glPixels = webgl.pixels();
                const gpuPixels = await webgpu.pixels();
                const row = { time, ...difference(glPixels, gpuPixels, [0, 0, ...size]) };
                if (time === frames[1] || time === frames[2]) {
                    stage.pose(time, false);
                    const neutralGl = webgl.pixels();
                    const neutralGpu = await webgpu.pixels();
                    row.facialAnimation = {
                        webgl: difference(glPixels, neutralGl, [0, 0, ...size]),
                        webgpu: difference(gpuPixels, neutralGpu, [0, 0, ...size]),
                    };
                }
                data.push(row);
            }
            emit({ resolution: size, faceVertices: stage.faceCount, samples: data });
            describe("Comparação concluída.");
        } finally { webgpu.dispose(); }
    } finally { webgl.dispose(); }
}

async function start() {
    if (benchmark || parity) controls.hidden = true;
    if (benchmark) canvas.hidden = true;
    const stage = await createStage();
    if (parity) {
        await compare(stage);
        return;
    }
    const renderer = await (preferred === "gpu" ? createWebGPU : createWebGL)(canvas, stage, { benchmark });
    if (benchmark) {
        try { await measure(renderer, stage); } finally { renderer.dispose(); }
        return;
    }
    const requestedTime = Number(params.get("time"));
    let time = Number.isFinite(requestedTime) && params.has("time")
        ? Math.min(duration - 0.01, Math.max(0, requestedTime)) : 0;
    let paused = params.has("time") || matchMedia("(prefers-reduced-motion: reduce)").matches;
    let last = performance.now(), pending = false, stopped = false;
    const timeFormat = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    function request() {
        if (pending || stopped) return;
        pending = true;
        requestAnimationFrame(frame);
    }
    function frame(now) {
        pending = false;
        if (stopped) return;
        if (!paused) time = (time + Math.min((now - last)/1000, 0.05)) % duration;
        last = now;
        stage.pose(time, face.checked);
        renderer.render();
        timeline.value = time;
        seconds.value = `${timeFormat.format(time)} s`;
        for (const backend of ["gl", "gpu"]) {
            document.querySelector(`#${backend}`).href = `?backend=${backend}&time=${time.toFixed(2)}`;
        }
        if (!paused) request();
    }
    function sync() {
        play.textContent = paused ? "Animar" : "Pausar";
        last = performance.now();
        request();
    }
    function seek(to) {
        time = to;
        paused = true;
        sync();
    }
    play.onclick = () => { paused = !paused; sync(); };
    timeline.oninput = () => seek(Number(timeline.value));
    face.onchange = request;
    for (const button of controls.querySelectorAll("[data-time]")) button.onclick = () => seek(Number(button.dataset.time));
    function lose(message) { stopped = true; describe(message); }
    canvas.addEventListener("webglcontextlost", () => lose("Contexto WebGL perdido. Recarregue a página."));
    renderer.lost?.then(info => {
        if (info.reason !== "destroyed") lose("Dispositivo WebGPU perdido. Recarregue a página.");
    });
    document.querySelector(preferred === "gpu" ? "#gpu" : "#gl").setAttribute("aria-current", "page");
    describe(`Poço Lunar · ${renderer.label} · 1920 × 1080`);
    sync();
}

start().catch(error => {
    describe(error.message);
    result.dataset.state = "failed";
    result.textContent = error.message;
    result.hidden = false;
});
