// A wet street for the AAA-02 tests (reflections.test.mjs): ggx materials under an EnvironmentLight
// (IBL), a puddle mask (GF_WET), legacy and transparent meshes, an instanced mesh and an optional
// reflection probe. Built from an engine module `E` (this checkout's src/3d, or another engine's for
// the recorded master hashes), drawn on a logging WebGL2 stand-in.

/** A WebGL2 stand-in that logs every call with its arguments (shader sources included). */
export function LoggingGL({ extensions = ["EXT_color_buffer_float"], antialias = true } = {}) {
    const log = [];
    let id = 0;
    const show = value => value && typeof value === "object"
        ? (value.id !== undefined ? `#${value.id}` : ArrayBuffer.isView(value) ? `[${value.constructor.name}:${value.length}]` : JSON.stringify(value))
        : String(value);
    return new Proxy({ log, drawingBufferWidth: 640, drawingBufferHeight: 360 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            return (...args) => {
                // Clock uniforms (performance.now) differ between runs: logged without their value.
                log.push(/(Time|uWindForce)$/.test(args[0]?.id ?? "") ? `${key}(${show(args[0])},<time>)` : `${key}(${args.map(show).join(",")})`);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "getExtension") return extensions.includes(args[0]) ? { name: args[0] } : null;
                if (key === "getShaderParameter" || key === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
                if (key === "getUniformLocation") return { id: `u:${args[1]}` };
                if (key === "checkFramebufferStatus") return "FRAMEBUFFER_COMPLETE";
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias };
                return null;
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        has(target, key) { return key in target; },
    });
}

/** The renderer modes the off path is checked in (as the AAA-02 acceptance lists them). */
export const MODES = Object.freeze({
    ldr: {},
    hdrBloomFxaa: { hdr: true, outputTransform: "aces-fit-srgb", bloom: true, aa: "fxaa" },
    msaa: { aa: "msaa" },
    ao: { ao: true },
    volumetric: { volumetric: { density: 0.02 } },
});

/**
 * The street scene and a renderer over a logging GL.
 * @param {any} E - An engine's src/3d module.
 */
export function ReflectionScene(E, { options = {}, probe = false, probeOptions = {}, environment = true, gl = LoggingGL() } = {}) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, ...options });
    const scene = new E.Scene3D();
    scene.sky = new E.Sky({ type: "gradient", params: { zenith: [0.02, 0.03, 0.06], horizon: [0.1, 0.08, 0.12] } });
    if (environment) scene.Add(new E.EnvironmentLight({ source: "sky", size: 16, levels: 3 }));
    scene.Add(new E.DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new E.AmbientLight({ intensity: 0.1 }));
    scene.Add(new E.PointLight({ position: [2, 3, 1], color: [1, 0.2, 0.6], range: 8 }));
    const puddles = new E.Texture({ width: 2, height: 2, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255]) });
    const T = (position, scale = [1, 1, 1]) => new E.Transform3D({ position, scale });
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(20, 40), material: new E.StandardMaterial({ brdf: "ggx", roughness: 0.6, wetness: 0.8, puddleMask: puddles }) }));
    const cube = E.PrimitiveMesh.Cube(1);
    scene.Add(new E.Mesh({ geometry: cube, material: new E.StandardMaterial({ brdf: "ggx", metallic: 1, roughness: 0.15, albedoColor: [0.6, 0.05, 0.05, 1] }), transform: T([1.5, 0.6, -2], [1.8, 1.2, 4]) }));
    scene.Add(new E.Mesh({ geometry: cube, material: new E.StandardMaterial({ emissiveColor: [1, 0.1, 0.6], emissiveIntensity: 6 }), transform: T([-4, 3, -6], [0.2, 1, 3]) }));
    scene.Add(new E.Mesh({ geometry: cube, material: new E.StandardMaterial({ albedoColor: [0.3, 0.3, 0.3, 1] }), transform: T([5, 3, -6], [2, 6, 8]) }));
    scene.Add(new E.Mesh({ geometry: cube, material: new E.StandardMaterial({ transparent: true, albedoColor: [1, 1, 1, 0.4] }), transform: T([0, 1, 2]) }));
    const swarm = new E.InstancedMesh({ geometry: E.PrimitiveMesh.Sphere(0.3), material: new E.StandardMaterial({ brdf: "ggx", roughness: 0.2 }), capacity: 3 });
    for (let i = 0; i < 3; i++) swarm.Add(T([i - 1, 0.3, 3]).GetMatrix());
    scene.Add(swarm);
    let reflectionProbe = null;
    if (probe) reflectionProbe = scene.Add(new E.ReflectionProbe({ position: [0, 1.5, -2], size: [12, 8, 16], blendDistance: 1, resolution: 16, ...probeOptions }));
    const camera = new E.PerspectiveCamera({ position: [0, 1.6, 8], target: [0, 1, -10], fov: 55, near: 0.1, far: 100 });
    const render = (frames = 2) => { const start = gl.log.length; for (let i = 0; i < frames; i++) renderer.Render(scene, camera); return gl.log.slice(start); };
    return { gl, renderer, scene, camera, render, probe: reflectionProbe };
}
