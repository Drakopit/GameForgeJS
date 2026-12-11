import { Mesh, PerspectiveCamera, PrimitiveMesh, Scene3D, Transform3D, UnlitMaterial, WebGL3DRenderer } from "../../src/3d/index.js";
import { WebGPU3DRenderer } from "../../src/webgpu/index.js";

const scene = new Scene3D({ backgroundColor: [0.07, 0.12, 0.19, 1] });
scene.Add(new PerspectiveCamera({ position: [7, 5, 10], target: [0, 1.25, 0], fov: 40 }));
const cube = PrimitiveMesh.Cube();
const bevel = PrimitiveMesh.BeveledCube();

function block(name, position, scale, color, geometry = cube) {
    return scene.Add(new Mesh({
        name, geometry, material: new UnlitMaterial({ color }),
        transform: new Transform3D({ position, scale }), castShadow: false, receiveShadow: false,
    }));
}

block("Foundation", [0, -0.32, 0], [7, 0.3, 4.6], [0.19, 0.29, 0.43, 1]);
for (let x = -3; x <= 3; x++) {
    for (let z = -2; z <= 2; z++) {
        const shade = (x + z) % 2 ? 0.29 : 0.37;
        block("Floor tile", [x, -0.12, z], [0.97, 0.12, 0.97], [shade * 0.72, shade, shade * 1.24, 1]);
    }
}

const shapes = [
    block("Amber monument", [-1.9, 0.9, 0], [1, 1.65, 1], [1, 0.6, 0.18, 1], bevel),
    block("Turquoise monument", [0, 1.2, 0], [1.1, 2.2, 1.1], [0.2, 0.86, 0.71, 1], bevel),
    block("Lilac monument", [1.9, 0.7, 0], [1, 1.25, 1], [0.7, 0.58, 0.97, 1], bevel),
];
for (const x of [-2.8, 2.8]) {
    block("Pillar", [x, 0.65, -1.7], [0.3, 1.4, 0.3], [0.54, 0.69, 0.83, 1]);
    block("Pillar cap", [x, 1.4, -1.7], [0.48, 0.15, 0.48], [0.85, 0.9, 0.95, 1]);
}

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
        shapes.forEach(({ transform }, i) => transform.SetRotation(0, elapsed * 0.55 + i * 0.45, 0));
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
