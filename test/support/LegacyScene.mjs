// A lit scene of legacy (no `brdf`) materials and the GL calls it makes, for the M2 "legacy
// unchanged" check: the log (every call with its arguments, shader sources included) is hashed and
// compared with the hash recorded on master d6863ab.
import { createHash } from "node:crypto";
import {
    WebGL3DRenderer, Scene3D, OrthographicCamera, Mesh, InstancedMesh, PrimitiveMesh, StandardMaterial, ToonMaterial,
    SurfaceMaterial, WaterMaterial, DirectionalLight, AmbientLight, HemisphereLight, PointLight, SpotLight, Transform3D,
} from "../../src/3d/index.js";

/** A WebGL2 stand-in that logs every call with its arguments (as in hdr-target.test.mjs). */
export function LoggingGL({ extensions = ["EXT_color_buffer_float"] } = {}) {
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
                log.push(/Time$/.test(args[0]?.id ?? "") ? `${key}(${show(args[0])},<time>)` : `${key}(${args.map(show).join(",")})`);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "getExtension") return extensions.includes(args[0]) ? { name: args[0] } : null;
                if (key === "getShaderParameter" || key === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
                if (key === "getUniformLocation") return { id: `u:${args[1]}` };
                if (key === "checkFramebufferStatus") return "FRAMEBUFFER_COMPLETE";
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias: true };
                return null;
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        deleteProperty(target, key) { delete target[key]; return true; },
        has(target, key) { return key in target; },
    });
}

/**
 * Renders two frames of the legacy scene; `extra(scene)` may add meshes after the legacy ones.
 * @returns {{ gl, renderer, scene, camera, log: string[], ledger: object }}
 */
export function RenderLegacyScene({ options = {}, extra = null, extensions = undefined } = {}) {
    const gl = LoggingGL(extensions ? { extensions } : undefined);
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null, ...options }); // #113: the pre-FXAA-default frames
    renderer.EnableProfiling({ ledger: true });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new AmbientLight());
    scene.Add(new HemisphereLight());
    scene.Add(new PointLight({ position: [2, 3, 1], range: 8 }));
    scene.Add(new SpotLight({ position: [-2, 4, 2], direction: [0.3, -1, -0.2] }));
    const cube = PrimitiveMesh.Cube(1), sphere = PrimitiveMesh.Sphere(0.6), plane = PrimitiveMesh.Plane(2, 2);
    const materials = [
        new StandardMaterial(),
        new StandardMaterial({ albedoColor: [0.8, 0.3, 0.2, 1], roughness: 0.3, metallic: 0.9, emissiveColor: [0.1, 0, 0] }),
        new StandardMaterial({ alphaTest: 0.4 }),
        new ToonMaterial(),
        new SurfaceMaterial({ preset: "metal" }),
        new WaterMaterial(),
    ];
    materials.forEach((material, i) => scene.Add(new Mesh({
        geometry: i === 5 ? plane : i % 2 ? sphere : cube, material, transform: new Transform3D({ position: [i * 2 - 5, 0, 0] }),
    })));
    const swarm = new InstancedMesh({ geometry: sphere, material: new StandardMaterial({ roughness: 0.4 }), capacity: 3 });
    for (let i = 0; i < 3; i++) swarm.Add(new Transform3D({ position: [i * 2 - 2, 0, 3] }).GetMatrix());
    scene.Add(swarm);
    extra?.(scene);
    const camera = new OrthographicCamera({ position: [20, 14, 20], target: [0, 0, 0], viewHeight: 10, far: 100 });
    renderer.Render(scene, camera);
    renderer.Render(scene, camera);
    return { gl, renderer, scene, camera, log: gl.log, ledger: renderer.profiler.Snapshot().ledger };
}

export const Sha256 = text => createHash("sha256").update(text).digest("hex");
/** Hash of a call log, one call per line. */
export const LogDigest = log => Sha256(log.join("\n"));
