import { createStage, duration } from "./stage.js";
import { createWebGL } from "./webgl.js";
import { createWebGPU } from "./webgpu.js";
import { browserInfo, compareBackends, loadFixture, percentiles as stats, runFixture } from "./fixture.js";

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
const fixtureRun = params.has("fixture");
const preferred = benchmark ? mode : params.get("backend");
const size = [1920, 1080];

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const describe = message => { status.textContent = message; };

function emit(data) {
    result.textContent = JSON.stringify(data, null, 2);
    result.hidden = false;
    result.dataset.state = "complete";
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
    emit({ backend: renderer.label, adapter: renderer.adapter, info: renderer.info(), browser: await browserInfo(), resolution: size, duration, warmup, sampled,
        batchSize, warmupBatches, gpuSamples: gpu.length, faceVertices: stage.faceCount,
        drawCount: stats(draws), gpuMs: stats(gpu), poseCpuMs: stats(cpuPose), renderCpuMs: stats(cpuRender),
        rafMs: stats(frameInterval) });
    describe("Medição concluída.");
}

async function compare(stage) {
    const fixture = await loadFixture();
    const other = document.createElement("canvas");
    [other.width, other.height] = size;
    const webgl = createWebGL(other, stage);
    try {
        // Offscreen like the fixture: pixels are read back and nothing needs presenting.
        const webgpu = await createWebGPU(canvas, stage, { capture: true, offscreen: true });
        try {
            // The fixture's fixed times and shots, without its timing and capture work.
            const samples = await compareBackends(webgl, webgpu, stage, fixture.captures, size, fixture.tolerance.threshold, describe);
            emit({ resolution: size, faceVertices: stage.faceCount, tolerance: fixture.tolerance.parity, samples });
            describe("Comparação concluída.");
        } finally { webgpu.dispose(); }
    } finally { webgl.dispose(); }
}

/** `?fixture[&backends=gl,gpu][&samples=n][&warmup=n]`: PNG captures and report (see fixture.js). */
async function fixture(stage) {
    const data = await loadFixture();
    const backends = (params.get("backends") ?? "gl,gpu").split(",").filter(id => id === "gl" || id === "gpu");
    const timing = {};
    for (const key of ["samples", "warmup"]) if (params.has(key)) timing[key] = Math.max(0, Math.round(Number(params.get(key))) || 0);
    // run-fixture.mjs exposes fixtureSink / fixtureBaseline; in a plain browser the PNGs become links.
    const links = [];
    const io = {
        write: window.fixtureSink ?? (async (path, base64) => links.push([path, base64])),
        baseline: window.fixtureBaseline,
    };
    const report = await runFixture({ stage, fixture: data, backends, timing, io, describe });
    emit(report);
    for (const [path, base64] of links) {
        const link = Object.assign(document.createElement("a"), { href: `data:image/png;base64,${base64}`, download: path.replace("/", "-"), textContent: path });
        result.before(link);
    }
    describe(report.verdict.pass ? "Fixture concluída." : `Fixture concluída com falhas: ${report.verdict.failures.join(", ")}`);
}

async function start() {
    if (benchmark || parity || fixtureRun) controls.hidden = true;
    if (benchmark || parity || fixtureRun) canvas.hidden = true;
    const stage = await createStage();
    if (fixtureRun) {
        await fixture(stage);
        return;
    }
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
