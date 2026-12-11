import { WebGL3DRenderer } from "../../src/3d/index.js";
import { WebGPU3DRenderer } from "../../src/webgpu/index.js";
import { scene, pose } from "./scene.js";

const output = document.querySelector("pre");
const canvas = document.querySelector("canvas");
const backend = new URLSearchParams(location.search).get("backend") === "gpu" ? "gpu" : "gl";
const resolution = [1920, 1080];
const warmup = 120;
const sampleCount = 360;

function summary(samples) {
    const values = samples.toSorted((a, b) => a - b);
    const percentile = p => Number(values[Math.ceil(values.length * p) - 1].toFixed(3));
    return { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99) };
}


function makeGLTimer(gl) {
    const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    if (!ext) return null;
    const queries = [];
    return {
        start() {
            const query = gl.createQuery();
            queries.push(query);
            gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
        },
        end() { gl.endQuery(ext.TIME_ELAPSED_EXT); },
        async read() {
            for (let i = 0; i < 60 && !gl.getQueryParameter(queries.at(-1), gl.QUERY_RESULT_AVAILABLE); i++) {
                await new Promise(requestAnimationFrame);
            }
            if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return [];
            return queries.filter(query => gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE))
                .map(query => gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
        },
        destroy() { for (const query of queries) gl.deleteQuery(query); },
    };
}

function makeGPUTimer(device) {
    if (!device.features.has("timestamp-query")) return null;
    const count = sampleCount * 2;
    const querySet = device.createQuerySet({ type: "timestamp", count });
    const resolve = device.createBuffer({ size: count * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    const readback = device.createBuffer({ size: count * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    return {
        timestamps(i) {
            return { querySet, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 };
        },
        async read() {
            const encoder = device.createCommandEncoder();
            encoder.resolveQuerySet(querySet, 0, count, resolve, 0);
            encoder.copyBufferToBuffer(resolve, 0, readback, 0, count * 8);
            device.queue.submit([encoder.finish()]);
            await readback.mapAsync(GPUMapMode.READ);
            const values = new BigUint64Array(readback.getMappedRange());
            const samples = [];
            for (let i = 0; i < count; i += 2) {
                if (values[i + 1] >= values[i]) samples.push(Number(values[i + 1] - values[i]) / 1e6);
            }
            readback.unmap();
            return samples;
        },
        destroy() { querySet.destroy(); resolve.destroy(); readback.destroy(); },
    };
}

async function run() {
    canvas.width = resolution[0];
    canvas.height = resolution[1];
    canvas.style.display = "none"; // WebGL keeps the requested drawing-buffer size.
    const gpu = backend === "gpu";
    const renderer = gpu
        ? await WebGPU3DRenderer.Create(canvas, { timestampQueries: true })
        : new WebGL3DRenderer(canvas, { antialias: false });
    const gl = renderer.gl;
    const timer = gpu ? makeGPUTimer(renderer.device) : makeGLTimer(gl);
    try {
        const debug = gl?.getExtension("WEBGL_debug_renderer_info");
        const adapter = gpu ? renderer.adapterInfo : debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null;
        const raf = [];
        const cpu = [];
        let previous;
        for (let i = 0; i < warmup + sampleCount; i++) {
            const frame = await new Promise(requestAnimationFrame);
            if (document.hidden) throw new Error("Mantenha esta aba visível durante toda a medição.");
            pose(i / 60);
            const measuring = i >= warmup;
            if (measuring) timer?.start?.();
            const start = performance.now();
            renderer.Render(scene, scene.camera, measuring ? timer?.timestamps?.(i - warmup) : undefined);
            const end = performance.now();
            if (measuring) timer?.end?.();
            if (i >= warmup) {
                raf.push(frame - previous);
                cpu.push(end - start);
            }
            previous = frame;
        }
        if (gpu) await renderer.device.queue.onSubmittedWorkDone();
        else gl.finish();
        const gpuSamples = timer ? await timer.read() : [];
        output.textContent = JSON.stringify({
            backend, adapter, resolution, warmup, samples: sampleCount,
            drawCalls: renderer.drawCalls, rafIntervalMs: summary(raf),
            cpuRenderSubmitMs: summary(cpu),
            gpuSamples: gpuSamples.length,
            gpuTimeMs: gpuSamples.length ? summary(gpuSamples) : null,
        }, null, 2);
        output.dataset.state = "complete";
    } finally {
        timer?.destroy();
        renderer.Dispose();
    }
}

run().catch(error => {
    output.dataset.state = "error";
    output.textContent = error.message;
});
