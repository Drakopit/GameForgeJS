// Deterministic fixture for the Arcanist arena: fixed times and shots from fixture.json, PNG
// captures, per-pass stats, CPU / GPU timings, resource ledgers and the environment they were
// measured on, plus image comparisons against the proposed tolerances. `?fixture` runs it in the
// page; run-fixture.mjs drives it headless and writes the PNGs and report.json.
import { createWebGL } from "./webgl.js";
import { createWebGPU } from "./webgpu.js";

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const BACKENDS = { gl: { key: "webgl", label: "WebGL 2" }, gpu: { key: "webgpu", label: "WebGPU" } };

export async function loadFixture() {
    const response = await fetch(new URL("./fixture.json", import.meta.url));
    if (!response.ok) throw new Error(`fixture.json: HTTP ${response.status}`);
    return response.json();
}

/** p50 / p95 (nearest rank) of a list of samples; null when empty. */
export function percentiles(samples) {
    const values = samples.filter(Number.isFinite);
    if (!values.length) return null;
    const sorted = values.toSorted((a, b) => a - b);
    const pct = p => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(3));
    return { p50: pct(0.50), p95: pct(0.95), n: sorted.length };
}

/**
 * Mean absolute RGB error (0-255) and the percentage of pixels with any RGB channel off by more
 * than `threshold` levels, between two top-down RGBA images of `size`.
 */
export function difference(a, b, size, threshold = 3) {
    const [width, height] = size;
    let total = 0, over = 0;
    for (let i = 0, end = 4 * width * height; i < end; i += 4) {
        const r = Math.abs(a[i] - b[i]), g = Math.abs(a[i + 1] - b[i + 1]), bDiff = Math.abs(a[i + 2] - b[i + 2]);
        total += r + g + bDiff;
        if (Math.max(r, g, bDiff) > threshold) over++;
    }
    const pixels = width * height;
    return { meanRGB8: Number((total / (3 * pixels)).toFixed(4)), pixelsAbove3Pct: Number((100 * over / pixels).toFixed(4)) };
}

export const within = (diff, limit) => diff.meanRGB8 <= limit.meanRGB8 && diff.pixelsAbove3Pct <= limit.pixelsAbove3Pct;

/** Poses the stage for a capture: its time, with or without facial animation, and its view if any. */
const poseFor = (stage, capture, expression = true) => stage.pose(capture.time, expression, capture.view ?? null);

/**
 * Renders every capture on both backends and compares their pixels, with facial animation on and
 * off for the captures marked `facialControl`. Used by `?parity` and by the fixture.
 */
export async function compareBackends(webgl, webgpu, stage, captures, size, threshold = 3, describe = () => {}) {
    const samples = [];
    for (const capture of captures) {
        describe(`Comparando o quadro ${capture.name ?? ""} em ${capture.time} s.`);
        await nextFrame();
        poseFor(stage, capture);
        const glPixels = webgl.pixels();
        const gpuPixels = await webgpu.pixels();
        const row = { name: capture.name, time: capture.time, ...difference(glPixels, gpuPixels, size, threshold) };
        if (capture.facialControl) {
            poseFor(stage, capture, false);
            row.facialAnimation = {
                webgl: difference(glPixels, webgl.pixels(), size, threshold),
                webgpu: difference(gpuPixels, await webgpu.pixels(), size, threshold),
            };
            poseFor(stage, capture);
        }
        samples.push(row);
    }
    return samples;
}

/** Browser strings (user agent and, in Chromium, the full version list). */
export async function browserInfo() {
    const info = {
        userAgent: navigator.userAgent, platform: navigator.platform, hardwareConcurrency: navigator.hardwareConcurrency,
        deviceMemory: navigator.deviceMemory ?? null, devicePixelRatio, crossOriginIsolated: globalThis.crossOriginIsolated ?? false,
    };
    try {
        const data = await navigator.userAgentData?.getHighEntropyValues(["fullVersionList", "platformVersion", "architecture", "model"]);
        if (data) info.userAgentData = { brands: data.fullVersionList, platform: data.platform, platformVersion: data.platformVersion, architecture: data.architecture };
    } catch { /* not exposed */ }
    return info;
}

/** The pinned asset revision and what fetch-assets.mjs staged (assets/manifest.json). */
async function assetRevision(fixture) {
    const pinned = fixture.assets;
    let staged = null;
    try {
        const response = await fetch(new URL("./assets/manifest.json", import.meta.url));
        if (response.ok) staged = await response.json();
    } catch { /* missing */ }
    return {
        repository: pinned.repository, revision: pinned.revision, sources: pinned.sources,
        staged, matchesPin: staged ? staged.revision === pinned.revision : null,
        note: staged ? undefined : "assets/manifest.json missing: rerun fetch-assets.mjs to record the staged revision and hashes.",
    };
}

/** Smallest non-zero step of performance.now (its effective resolution here). */
function clockResolution() {
    let best = Infinity, last = performance.now();
    for (let i = 0; i < 20000 && best > 0.001; i++) {
        const now = performance.now();
        if (now > last) { best = Math.min(best, now - last); last = now; }
    }
    return Number(best.toFixed(4));
}

/** CPU-side bytes the scene keeps: geometry streams and source images of its materials. */
function cpuLedger(scene) {
    const geometries = new Set(), images = new Set();
    for (const mesh of scene.GetRenderableObjects()) {
        if (mesh.geometry) geometries.add(mesh.geometry);
        if (mesh.material?.arenaImage) images.add(mesh.material.arenaImage);
    }
    let geometryBytes = 0, imageBytes = 0, vertices = 0;
    for (const g of geometries) {
        vertices += g.vertexCount ?? 0;
        for (const key of ["positions", "normals", "uvs", "tangents", "indices", "colors", "skinJoints", "skinWeights"]) geometryBytes += g[key]?.byteLength ?? 0;
    }
    for (const image of images) imageBytes += 4 * (image.naturalWidth || image.width || 0) * (image.naturalHeight || image.height || 0);
    return { geometries: geometries.size, vertices, geometryBytes, images: images.size, imageBytes, totalBytes: geometryBytes + imageBytes };
}

async function sha256(bytes) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** An opaque PNG of top-down RGBA pixels, as base64. */
async function encodePng(pixels, [width, height]) {
    const opaque = new Uint8ClampedArray(pixels);
    for (let i = 3; i < opaque.length; i += 4) opaque[i] = 255;
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d").putImageData(new ImageData(opaque, width, height), 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const url = await new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob); });
    return url.slice(url.indexOf(",") + 1);
}

/** Top-down RGBA pixels of a base64 PNG (baseline captures). */
async function decodePng(base64, [width, height]) {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    if (bitmap.width !== width || bitmap.height !== height) return null;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, width, height).data;
}

/** Waits for the WebGL profiler's GPU queries of the last frame; ms by pass, or null. */
async function webglGpuPasses(profiler, timeoutMs) {
    if (!profiler?.gpu.supported) return null;
    const start = performance.now();
    while (!profiler.Poll()) {
        if (performance.now() - start > timeoutMs) return null;
        await nextFrame();
    }
    return profiler.gpu.frame === profiler.frame ? profiler.gpu.passes : null;
}

const summarize = lists => Object.fromEntries(Object.entries(lists).map(([key, values]) => [key, percentiles(values)]));
const push = (lists, values) => { for (const [key, value] of Object.entries(values ?? {})) (lists[key] ??= []).push(value); };

async function createBackend(id, size, stage) {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = size;
    if (id === "gl") return createWebGL(canvas, stage, { profiling: { passes: true, cpu: true, gpu: true, ledger: true } });
    // Offscreen: the fixture reads pixels back and needs no presentation (headless shells cannot present WebGPU canvases).
    return createWebGPU(canvas, stage, { capture: true, passTimestamps: true, ledger: true, offscreen: true });
}

/** One capture: timed renders at the fixed time, then the pixels (and the neutral face control). */
async function capture(id, renderer, stage, shot, fixture, timing, io) {
    const size = fixture.resolution, threshold = fixture.tolerance.threshold;
    const profiler = id === "gl" ? renderer.profiler : null;
    for (let i = 0; i < timing.warmup; i++) { poseFor(stage, shot); renderer.render(); }
    const cpu = { pose: [], submit: [] }, phases = {}, gpu = {};
    for (let i = 0; i < timing.samples; i++) {
        await nextFrame();
        const start = performance.now();
        poseFor(stage, shot);
        const posed = performance.now();
        renderer.render();
        cpu.pose.push(posed - start);
        cpu.submit.push(performance.now() - posed);
        if (profiler?.cpu) push(phases, profiler.cpu);
        push(gpu, id === "gl" ? await webglGpuPasses(profiler, timing.gpuTimeoutMs) : await renderer.passTimes());
    }
    const stats = renderer.stats();
    const passes = id === "gl" ? stats.passes ?? null : stats;
    poseFor(stage, shot);
    const pixels = await renderer.pixels();
    const png = `${BACKENDS[id].key}/${shot.name}.png`;
    await io.write(png, await encodePng(pixels, size));
    const row = {
        name: shot.name, time: shot.time, view: shot.view ?? null, png, pixelsSha256: await sha256(pixels),
        drawCalls: id === "gl" ? stats.drawCalls : stats.shadow.drawCalls + stats.color.drawCalls,
        passes, aggregate: id === "gl" ? Object.fromEntries(Object.entries(stats).filter(([key]) => key !== "passes")) : null,
        cpuMs: { pose: percentiles(cpu.pose), submit: percentiles(cpu.submit), ...(profiler?.cpu ? { phases: summarize(phases) } : {}) },
        gpuMs: Object.keys(gpu).length ? summarize(gpu) : null,
        ledger: id === "gl" ? renderer.profiler?.ledger?.Snapshot() ?? null : renderer.ledger(),
    };
    if (shot.facialControl) {
        poseFor(stage, shot, false);
        const neutral = await renderer.pixels();
        poseFor(stage, shot);
        row.facialAnimation = difference(pixels, neutral, size, threshold);
    }
    const baseline = await io.baseline?.(png);
    if (baseline) {
        const reference = await decodePng(baseline, size);
        row.baseline = reference ? difference(pixels, reference, size, threshold) : { error: "baseline size differs" };
    }
    return { row, pixels };
}

/**
 * Runs the fixture on the requested backends ("gl", "gpu"). A backend that cannot start (e.g.
 * WebGPU unavailable) is reported as unavailable instead of failing the run.
 * @param {{stage, fixture, backends?: string[], timing?: object, io?: {write(path, base64), baseline?(path)}, describe?(message)}} options
 */
export async function runFixture({ stage, fixture, backends = ["gl", "gpu"], timing = {}, io = {}, describe = () => {} }) {
    const size = fixture.resolution, tolerance = fixture.tolerance;
    const settings = { ...fixture.timing, ...timing };
    const files = [];
    const sink = { write: async (path, base64) => { files.push(path); await io.write?.(path, base64); }, baseline: io.baseline };
    const report = {
        format: "gameforge.arcanist-fixture-report", version: 1,
        fixture: { captures: fixture.captures, timing: settings, tolerance },
        assets: await assetRevision(fixture),
        environment: { browser: await browserInfo() },
        resolution: size, devicePixelRatio,
        clocks: null, scopes: null, cpuLedger: cpuLedger(stage.scene),
        backends: {}, comparisons: { parity: [], facialControl: [], determinism: [], baseline: [] },
        verdict: null, files,
    };
    const captured = {};
    for (const id of backends) {
        const { key, label } = BACKENDS[id];
        describe(`Fixture: iniciando ${label}.`);
        let renderer;
        try {
            renderer = await createBackend(id, size, stage);
        } catch (error) {
            report.backends[key] = { available: false, label, reason: error.message };
            continue;
        }
        try {
            const entry = report.backends[key] = {
                available: true, label, info: renderer.info(),
                profiling: id === "gl"
                    ? (renderer.profiler ? { engine: "RenderProfiler", gpuTimer: renderer.profiler.gpu.supported, scopes: renderer.profiler.gpu.scopes }
                        : { engine: null, note: "This engine build has no WebGL3DRenderer.EnableProfiling: per-pass stats, phases, GPU passes and ledger are unavailable." })
                    : { engine: "example adapter", gpuTimer: Boolean(renderer.info().timestampQuery), scopes: renderer.info().timestampQuery ? ["shadow", "color"] : [] },
                captures: [],
            };
            const pixels = captured[id] = new Map();
            for (const shot of fixture.captures) {
                describe(`Fixture: ${label}, ${shot.name} em ${shot.time} s.`);
                const { row, pixels: image } = await capture(id, renderer, stage, shot, fixture, settings, sink);
                entry.captures.push(row);
                pixels.set(shot.name, image);
                if (row.facialAnimation) report.comparisons.facialControl.push({ backend: key, name: shot.name, ...row.facialAnimation,
                    pass: row.facialAnimation.pixelsAbove3Pct >= tolerance.facialControl.minPixelsAbove3Pct });
                if (row.baseline && !row.baseline.error) report.comparisons.baseline.push({ backend: key, name: shot.name, ...row.baseline, pass: within(row.baseline, tolerance.baseline) });
            }
            // Seek independence: the first shot again, after every other one, renders the same pixels.
            const first = fixture.captures[0];
            poseFor(stage, first);
            const again = difference(pixels.get(first.name), await renderer.pixels(), size, tolerance.threshold);
            report.comparisons.determinism.push({ backend: key, name: first.name, ...again, pass: within(again, tolerance.determinism) });
            entry.ledger = id === "gl" ? renderer.profiler?.ledger?.Snapshot() ?? null : renderer.ledger();
        } finally {
            renderer.dispose();
        }
    }
    if (captured.gl && captured.gpu) {
        for (const shot of fixture.captures) {
            const diff = difference(captured.gl.get(shot.name), captured.gpu.get(shot.name), size, tolerance.threshold);
            report.comparisons.parity.push({ name: shot.name, time: shot.time, ...diff, pass: within(diff, tolerance.parity) });
        }
    }
    const webgl = report.backends.webgl, webgpu = report.backends.webgpu;
    report.clocks = {
        stage: { source: "stage.pose(seconds): camera, face and skeleton derive from the time only (no playback history)", sampled: fixture.captures.map(shot => shot.time) },
        cpu: { source: "performance.now()", resolutionMs: clockResolution() },
        gpu: {
            webgl: webgl?.profiling?.gpuTimer ? "EXT_disjoint_timer_query_webgl2 TIME_ELAPSED_EXT, one query per pass" : "unavailable",
            webgpu: webgpu?.profiling?.gpuTimer ? "timestamp-query, beginning and end of each render pass" : "unavailable",
        },
    };
    report.scopes = {
        cpu: {
            pose: "stage.pose: timeline camera, face deltas, animation seek with CPU skinning, staff and motes",
            submit: "renderer.render(): the backend's whole CPU submission of one frame",
            phases: webgl?.profiling?.engine ? "WebGL RenderProfiler: scene (gather + cull), shadow, reflection, color, post, grading, render" : "unavailable",
        },
        gpu: { webgl: webgl?.profiling?.gpuTimer ? webgl.profiling.scopes : [], webgpu: webgpu?.profiling?.gpuTimer ? ["shadow", "color"] : [] },
    };
    const failures = Object.entries(report.comparisons).flatMap(([kind, rows]) => rows.filter(row => !row.pass).map(row => `${kind}: ${row.backend ?? "webgl/webgpu"} ${row.name}`));
    report.verdict = {
        pass: failures.length === 0, failures, toleranceStatus: tolerance.status,
        backends: Object.fromEntries(Object.entries(report.backends).map(([key, entry]) => [key, entry.available ? "captured" : `unavailable: ${entry.reason}`])),
    };
    return report;
}
