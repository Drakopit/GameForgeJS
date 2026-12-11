import { benchmark, parity, resolution, subjects } from "./benchmark.js";
import { createWebGL } from "./webgl.js";
import { createWebGPU } from "./webgpu.js";

const canvas = document.querySelector("canvas");
const subject = document.querySelector("#subject");
const incline = document.querySelector("#inclination");
const activity = document.querySelector("#activity");
const play = document.querySelector("#play");
const status = document.querySelector("#status");
const output = document.querySelector("#results");
const params = new URLSearchParams(location.search);
const measuring = params.get("benchmark");
const compare = params.has("parity");
const gpu = (measuring ?? params.get("backend")) === "gpu";
const initialSubject = Math.max(0, subjects.indexOf(params.get("subject")));

function setStatus(message) { status.textContent = message; }

function report(result) {
    output.hidden = false;
    output.textContent = JSON.stringify(result, null, 2);
    output.dataset.state = "complete";
}

async function run() {
    if (measuring || compare) {
        document.querySelector("#edit").hidden = true;
        [canvas.width, canvas.height] = resolution;
    }
    // Keep the dynamic drawing buffer outside the browser compositor in timed runs.
    if (measuring) canvas.hidden = true;

    if (compare) {
        const other = document.createElement("canvas");
        [other.width, other.height] = resolution;
        const webgl = createWebGL(other);
        try {
            const webgpu = await createWebGPU(canvas, { captureFrames: true });
            try {
                setStatus("Comparando pixels de WebGL 2 e WebGPU a 1080p.");
                report(await parity(webgl, webgpu));
                setStatus("Comparação concluída.");
            } finally { webgpu.dispose(); }
        } finally { webgl.dispose(); }
        return;
    }

    const renderer = gpu
        ? await createWebGPU(canvas, { instrumented: Boolean(measuring) })
        : createWebGL(canvas, Boolean(measuring));
    if (measuring) {
        try {
            report(await benchmark(renderer, setStatus, initialSubject));
            setStatus("Medição concluída.");
        } finally { renderer.dispose(); }
        return;
    }

    let stopped = false;
    renderer.lost?.then(info => {
        if (info.reason !== "destroyed") {
            stopped = true;
            setStatus(`Dispositivo WebGPU perdido. Recarregue a página. ${info.message}`);
        }
    });
    let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let last = performance.now(), time = 0, requested = false;
    subject.selectedIndex = initialSubject;

    function request() {
        if (requested || stopped) return;
        requested = true;
        requestAnimationFrame(frame);
    }

    function frame(now) {
        requested = false;
        if (stopped) return;
        resize();
        if (!paused) time += Math.min((now - last) / 1000, 0.05);
        last = now;
        renderer.draw({ time, subject: subject.selectedIndex, inclination: Number(incline.value),
            activity: Number(activity.value) });
        if (!paused) request();
    }

    function resize() {
        const width = Math.max(1, Math.round(canvas.clientWidth * 0.9));
        const height = Math.max(1, Math.round(canvas.clientHeight * 0.9));
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
    }

    function sync() {
        const choice = subjects[subject.selectedIndex];
        document.querySelector("#tilt").hidden = subject.selectedIndex !== 0;
        document.querySelector("#plasma").hidden = subject.selectedIndex === 0;
        document.querySelector("#webgl").href = `?backend=gl&subject=${choice}`;
        document.querySelector("#webgpu").href = `?backend=gpu&subject=${choice}`;
        play.textContent = paused ? "Animar" : "Pausar";
        play.setAttribute("aria-pressed", String(paused));
        request();
    }

    subject.onchange = sync;
    incline.oninput = request;
    activity.oninput = request;
    play.onclick = () => { paused = !paused; last = performance.now(); sync(); };
    document.querySelector(gpu ? "#webgpu" : "#webgl").setAttribute("aria-current", "page");
    new ResizeObserver(request).observe(canvas);
    setStatus(`Simulação visual em ${renderer.name}.`);
    sync();
}

run().catch(error => {
    setStatus(error.message);
    output.hidden = false;
    output.dataset.state = "failed";
    output.textContent = error.message;
});
