import { WebGL3DRenderer } from "../../src/3d/index.js";
import { WebGPU3DRenderer } from "../../src/webgpu/index.js";
import { scene, pose } from "./scene.js";

const panels = ["gl", "gpu"].map(id => ({
    id, canvas: document.querySelector(`#${id}`), status: document.querySelector(`#${id}-status`),
}));
const pause = document.querySelector("#pause");
let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
let elapsed = 0;
let last;
let dirty = true;

function report(panel, state, message) {
    panel.status.dataset.state = state;
    panel.status.textContent = message;
}
async function start(panel) {
    try {
        if (panel.id === "gl") {
            panel.renderer = new WebGL3DRenderer(panel.canvas, { antialias: false });
        } else {
            panel.renderer = await WebGPU3DRenderer.Create(panel.canvas);
            panel.renderer.device.addEventListener("uncapturederror", event => {
                report(panel, "error", event.error.message);
                panel.renderer?.Dispose();
                panel.renderer = null;
            });
            panel.renderer.lost.then(info => {
                if (info.reason === "destroyed") return;
                panel.renderer?.Dispose();
                panel.renderer = null;
                report(panel, "error", info.message || "Dispositivo WebGPU perdido.");
            });
        }
        dirty = true;
    } catch (error) {
        report(panel, "error", error.message);
    }
}
function resize() {
    // Same physical drawing buffer on both canvases, including stacked layout.
    const width = Math.max(1, Math.min(...panels.map(({ canvas }) => canvas.clientWidth)));
    const height = Math.max(1, Math.round(width * 10 / 16));
    for (const { canvas } of panels) {
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
    }
    dirty = true;
}
const observer = new ResizeObserver(resize);
for (const panel of panels) observer.observe(panel.canvas);

function draw(now) {
    if (!paused && last !== undefined) elapsed += Math.min(0.05, (now - last) / 1000);
    last = now;
    if (dirty || !paused) {
        dirty = false;
        pose(elapsed);
        for (const panel of panels) {
            if (!panel.renderer) continue;
            try {
                panel.renderer.Render(scene);
                report(panel, "rendered", `${panel.canvas.width} × ${panel.canvas.height} · ${panel.renderer.drawCalls} draws`);
            } catch (error) {
                panel.renderer.Dispose();
                panel.renderer = null;
                report(panel, "error", error.message);
            }
        }
    }
    requestAnimationFrame(draw);
}
function syncPause() {
    pause.textContent = paused ? "Continuar" : "Pausar";
    pause.setAttribute("aria-pressed", String(paused));
}
pause.onclick = () => { paused = !paused; syncPause(); };
document.querySelector("#reset").onclick = () => {
    elapsed = 0;
    paused = true;
    dirty = true;
    syncPause();
};
syncPause();
panels.forEach(start);
requestAnimationFrame(draw);
