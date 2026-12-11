import {
    DirectionalLight, HemisphereLight, Mesh, PerspectiveCamera, PointLight, PrimitiveMesh,
    Scene3D, StandardMaterial, Texture, Transform3D, WebGL3DRenderer,
} from "../../src/3d/index.js";

const canvas = document.querySelector("#scene");
const status = document.querySelector("#status");
const renderer = new WebGL3DRenderer(canvas, { antialias: true, pixelRatio: Math.min(devicePixelRatio, 2) });
const scene = new Scene3D({ backgroundColor: [0.035, 0.047, 0.063, 1] });
scene.Add(new PerspectiveCamera({ position: [3.65, 2.3, 5.5], target: [0, 1.18, 0], fov: 34 }));
scene.Add(new HemisphereLight({ skyColor: [0.55, 0.72, 1], groundColor: [0.22, 0.11, 0.07], intensity: 0.54 }));
scene.Add(new DirectionalLight({ direction: [0.55, -1, -0.65], color: [1, 0.79, 0.61], intensity: 2.5, castShadow: true }));
scene.Add(new PointLight({ position: [2.8, 2.3, -1.9], color: [0.17, 0.55, 1], intensity: 6, range: 8 }));
scene.Add(new PointLight({ position: [-2.8, 1.4, 2.8], color: [0.8, 0.93, 1], intensity: 2.8, range: 7 }));

function mesh(name, geometry, material, position, scale = [1, 1, 1]) {
    return scene.Add(new Mesh({ name, geometry, material, transform: new Transform3D({ position, scale }) }));
}

function texture(size, sample) {
    const surface = document.createElement("canvas");
    surface.width = surface.height = size;
    const ctx = surface.getContext("2d");
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const [r, g, b] = sample(x / size, y / size, 1 / size);
        image.data[i] = r;
        image.data[i + 1] = g;
        image.data[i + 2] = b;
        image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return Texture.FromImage(surface, { anisotropy: 8 });
}

function relief(u, v) {
    const tau = Math.PI * 2;
    const pits = Math.sin(tau * (u * 33 + Math.sin(v * tau * 17) * 0.35)) *
        Math.cos(tau * (v * 28 + Math.cos(u * tau * 21) * 0.27));
    const grain = Math.sin(tau * (u * 139 + v * 61)) * Math.cos(tau * (u * 97 - v * 127));
    const swirl = Math.sin(tau * (u * 6 + v * 9 + 0.4 * Math.sin(v * tau * 4)));
    return 0.53 * pits + 0.12 * grain + 0.35 * swirl;
}

const generated = {
    albedoMap: texture(1024, (u, v) => {
        const luma = 192 + relief(u, v) * 60;
        return [luma, luma, luma];
    }),
    normalMap: texture(1024, (u, v, step) => {
        const x = (relief(u - step, v) - relief(u + step, v)) * 1.7;
        const y = (relief(u, v - step) - relief(u, v + step)) * 1.7;
        const length = Math.hypot(x, y, 1);
        return [128 + 127 * x / length, 128 + 127 * y / length, 128 + 127 / length];
    }),
    roughnessMap: texture(1024, (u, v) => {
        const value = 181 + 66 * relief(u, v);
        return [value, value, value];
    }),
};
const finish = {
    copper: { albedoColor: [0.91, 0.43, 0.19, 1], metallic: 0.69, roughness: 0.55 },
    stone: { albedoColor: [0.21, 0.24, 0.28, 1], metallic: 0, roughness: 0.93 },
    ceramic: { albedoColor: [0.09, 0.38, 0.71, 1], metallic: 0.11, roughness: 0.31 },
};
const surface = new StandardMaterial({ ...generated, ...finish.copper });
const globe = mesh("Material specimen", PrimitiveMesh.Sphere(1, { widthSegments: 160, heightSegments: 96 }), surface, [0, 1.45, 0]);
const base = new StandardMaterial({ albedoColor: [0.13, 0.17, 0.21], metallic: 0.35, roughness: 0.52 });
mesh("Pedestal", PrimitiveMesh.BeveledCube(0.055), base, [0, 0.32, 0], [2.35, 0.62, 2.35]);
mesh("Floor", PrimitiveMesh.Plane(200, 200), new StandardMaterial({ albedoColor: [0.05, 0.073, 0.11], roughness: 0.97 }), [0, 0, 0]).castShadow = false;

document.querySelector("#material").onchange = event => Object.assign(surface, finish[event.target.value]);
for (const key of Object.keys(generated)) {
    const input = document.querySelector(`#${key}`);
    input.onchange = async () => {
        const file = input.files[0];
        if (!file) return;
        const url = URL.createObjectURL(file);
        try {
            const image = new Image();
            image.src = url;
            await image.decode();
            if (input.files[0] !== file) return;
            const old = surface[key];
            surface[key] = Texture.FromImage(image, { anisotropy: 8 });
            if (old !== generated[key]) old.Dispose?.(renderer.gl);
            status.textContent = `${file.name} · ${image.naturalWidth} × ${image.naturalHeight}`;
        } catch {
            status.textContent = `Não foi possível abrir ${file.name}.`;
        } finally {
            URL.revokeObjectURL(url);
        }
    };
}
const spin = document.querySelector("#spin");
let rotating = false;
let phase = 0.7;
let previous;
spin.onclick = () => {
    rotating = !rotating;
    spin.textContent = rotating ? "Pausar esfera" : "Girar esfera";
};
function frame(now) {
    if (rotating && previous !== undefined) phase += Math.min(0.05, (now - previous) / 1000) * 0.35;
    previous = now;
    globe.transform.SetRotation(0, phase, -0.12);
    renderer.Render(scene);
    requestAnimationFrame(frame);
}
status.textContent = "WebGL 2 · mapas procedurais de 1024 px. Você pode substituir cada mapa acima.";
requestAnimationFrame(frame);
