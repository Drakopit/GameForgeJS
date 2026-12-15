// The main view's opaque / transparent split must survive the planar reflection pass, which
// rebuilds the shared RenderQueue3D for the mirrored camera (and its own list of meshes).
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, OrthographicCamera, Mesh, PrimitiveMesh, StandardMaterial, Sky,
    DirectionalLight, AmbientLight, Transform3D,
} from "../src/3d/index.js";

/** A WebGL2 stand-in that logs every call (as test/bloom-fxaa.test.mjs). */
function LoggingGL() {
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
                log.push(`${key}(${args.map(show).join(",")})`);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "getShaderParameter" || key === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
                if (key === "getUniformLocation") return { id: `u:${args[1]}` };
                if (key === "checkFramebufferStatus") return "FRAMEBUFFER_COMPLETE";
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias: true };
                if (key === "getExtension") return null;
                return null;
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        has(target, key) { return key in target; },
    });
}

const OPAQUE = 5, UNREFLECTED = 3, TRANSPARENT = 1;

function setup({ reflection, contactShadows = null }) {
    const gl = LoggingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null, contactShadows });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new AmbientLight());
    scene.sky = new Sky({ type: "gradient", params: { zenith: [0, 0, 1] } });
    const cube = PrimitiveMesh.Cube(1);
    // Five opaque cubes, three of which stay out of the reflection: the mirrored view has 2 opaque meshes.
    for (let index = 0; index < OPAQUE; index++) {
        const mesh = new Mesh({ geometry: cube, material: new StandardMaterial({ color: [0.6, 0.6, 0.6] }), transform: new Transform3D({ position: [index * 2 - 4, 1, 0] }) });
        if (index < UNREFLECTED) mesh.reflect = false;
        scene.Add(mesh);
    }
    scene.Add(new Mesh({ geometry: cube, material: new StandardMaterial({ color: [0.2, 0.4, 1], opacity: 0.5, transparent: true }), transform: new Transform3D({ position: [0, 1, 3] }) }));
    if (reflection) scene.planarReflection = { height: 0 };
    const camera = new OrthographicCamera({ position: [20, 14, 20], target: [0, 0, 0], viewHeight: 14, far: 100 });
    const render = () => { const start = gl.log.length; renderer.Render(scene, camera); return gl.log.slice(start); };
    render(); render();
    return { renderer, render };
}

/** The draws to `framebuffer` ("null": the canvas), as "mesh" (drawElements) or "sky" (the full-screen triangle). */
function drawsTo(calls, framebuffer) {
    let bound = "null";
    const out = [];
    for (const line of calls) {
        const bind = /^bindFramebuffer\((?:FRAMEBUFFER|DRAW_FRAMEBUFFER),(.*)\)$/.exec(line);
        if (bind) bound = bind[1];
        if (bound !== framebuffer) continue;
        if (/^drawElements/.test(line)) out.push("mesh");
        else if (line === "drawArrays(TRIANGLES,0,3)") out.push("sky");
    }
    return out;
}

const expected = (opaque, transparent) => [...Array(opaque).fill("mesh"), "sky", ...Array(transparent).fill("mesh")];

test("planar reflection: the main view draws its sky after its own opaque meshes, not the reflection's count", () => {
    const { renderer, render } = setup({ reflection: true });
    const frame = render();
    const reflection = `#${renderer.reflectionTarget.framebuffer.id}`;
    // The reflected view: 2 opaque cubes, the sky, the transparent cube.
    assert.deepEqual(drawsTo(frame, reflection), expected(OPAQUE - UNREFLECTED, TRANSPARENT));
    // The main view: all 5 opaque cubes before the sky (it used to come after the reflection's 2).
    assert.deepEqual(drawsTo(frame, "null"), expected(OPAQUE, TRANSPARENT));
    assert.equal(renderer.skyDraws, 1);
});

test("without a planar reflection the main view's split is unchanged", () => {
    const { render } = setup({ reflection: false });
    assert.deepEqual(drawsTo(render(), "null"), expected(OPAQUE, TRANSPARENT));
});

test("planar reflection: contact shadows count the main view's opaque casters, not the reflection's", () => {
    const { renderer, render } = setup({ reflection: true, contactShadows: true });
    render();
    assert.equal(renderer.contactStats.drawn, 1);
    assert.equal(renderer.contactStats.casters, OPAQUE);
});
