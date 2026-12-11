import { loadAssets } from "./assets.js";
import { createGL,createGPU,width,height } from "./renderers.js";

const output = document.querySelector("#status");
const results = document.querySelector("#results");
const mode = new URLSearchParams(location.search).get("benchmark");
const canvas = id => document.querySelector(`#${id}`);
const frame = () => new Promise(requestAnimationFrame);

function percentiles(samples) {
    if (!samples.length) return null;
    const sorted = samples.toSorted((a,b) => a-b);
    return Object.fromEntries([50,95,99].map(p => [`p${p}`,Number(sorted[Math.ceil(sorted.length*p/100)-1].toFixed(3))]));
}

function parity(left,right) {
    let sum = 0, max = 0, changed = 0;
    for (let i = 0; i < left.length; i += 4) {
        let largest = 0;
        for (let c = 0; c < 3; c++) {
            const diff = Math.abs(left[i+c]-right[i+c]);
            largest = Math.max(largest,diff);
            sum += diff;
        }
        max = Math.max(max,largest);
        if (largest > 3) changed++;
    }
    return { mean:sum/(width*height*3), max, above3:100*changed/(width*height) };
}

async function benchmark(renderer) {
    const samples = [];
    const cpu = [];
    let previous;
    output.textContent = "Medindo frames visíveis. Mantenha a aba em primeiro plano.";
    for (let i = 0; i < 255; i++) {
        const time = await frame();
        if (document.hidden) throw new Error("A aba perdeu visibilidade. Repita o teste.");
        const begin = performance.now();
        renderer.draw(i/60);
        if (i >= 75) {
            samples.push(time-previous);
            cpu.push(performance.now()-begin);
        }
        previous = time;
    }
    output.textContent = "Medindo conclusão e timestamps de GPU em lotes.";
    const gpu = [], throughput = [];
    const count = 8;
    for (let batch = 0; batch < 26; batch++) {
        await frame();
        const stats = await renderer.batch(Array.from({length:count},(_,i) => (batch*count+i)/60));
        if (batch < 6) continue;
        if (stats.gpu !== null) gpu.push(stats.gpu/count);
        throughput.push(stats.elapsed/count);
    }
    results.textContent = JSON.stringify({
        backend:mode,resolution:[width,height],adapter:renderer.adapter,
        warmupFrames:75,visibleFrameSamples:samples.length,
        frameIntervalMs:percentiles(samples),cpuSubmitMs:percentiles(cpu),
        batchSize:count,batchSamples:throughput.length,
        batchCompletionPerFrameMs:percentiles(throughput),
        gpuScopePerFrameMs:percentiles(gpu),gpuScopeSamples:gpu.length,
    },null,2);
    output.textContent = "Medição concluída.";
    results.dataset.state = "complete";
    renderer.draw(0);
}

async function start() {
    const measuring = mode === "gl" || mode === "gpu";
    if (measuring) {
        document.querySelector(`#${mode === "gl" ? "gpu" : "gl"}-panel`).hidden = true;
        document.querySelector("main").classList.add("single");
    }
    const assets = await loadAssets();
    const gl = mode !== "gpu" ? createGL(canvas("gl"),assets) : null;
    let gpu;
    try {
        if (mode !== "gl") gpu = await createGPU(canvas("gpu"),assets);
    } catch (error) {
        if (measuring) throw error;
        output.textContent = `WebGL 2 disponível. WebGPU: ${error.message}`;
        gl.draw(0);
        return;
    } finally {
        for (const map of assets.maps) map.close();
    }
    gpu?.device.addEventListener("uncapturederror", event => {
        output.textContent = `WebGPU: ${event.error.message}`;
    });
    if (measuring) return benchmark(gl ?? gpu);

    const [left,right] = await Promise.all([gl.capture(0),gpu.capture(0)]);
    const comparison = parity(left,right);
    output.textContent = `Diferença média RGB: ${comparison.mean.toFixed(3)}/255 · pixels com diferença acima de 3 níveis: ${comparison.above3.toFixed(3)}% · máximo: ${comparison.max}/255.`;
    // Present a fresh WebGPU swap texture after the asynchronous readback.
    gl.draw(0);
    gpu.draw(0);
    const button = document.querySelector("#animate");
    button.hidden = false;
    let animation = 0;
    const animate = time => {
        const pose = time / 1000;
        gl.draw(pose);
        gpu.draw(pose);
        animation = requestAnimationFrame(animate);
    };
    button.onclick = () => {
        if (animation) {
            cancelAnimationFrame(animation);
            animation = 0;
            button.textContent = "Girar material";
        } else {
            animation = requestAnimationFrame(animate);
            button.textContent = "Pausar";
        }
    };
}
start().catch(error => {
    output.textContent = error.message;
    results.dataset.state = "error";
});
