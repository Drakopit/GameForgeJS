// GPU resources: renderers release what they own; a context's shared programs go with ReleaseContext.
import test from "node:test";
import assert from "node:assert/strict";
import { WebGL3DRenderer, Scene3D, PerspectiveCamera, Mesh, PrimitiveMesh, StandardMaterial, module3D } from "../src/3d/index.js";
import { createGame } from "../src/core/index.js";

/** A WebGL2 stand-in that tracks live objects (created and not deleted). */
function TrackingGL() {
    const live = new Set();
    let programs = 0;
    return new Proxy({ live, get programsCreated() { return programs; }, drawingBufferWidth: 64, drawingBufferHeight: 64 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            if (key.startsWith("create")) return () => { if (key === "createProgram") programs++; const object = { kind: key }; live.add(object); return object; };
            if (key.startsWith("delete")) return object => live.delete(object);
            if (key === "getShaderParameter" || key === "getProgramParameter") return (_, name) => name === "ACTIVE_UNIFORMS" ? 0 : true;
            if (key === "getUniformLocation") return () => ({});
            if (key === "checkFramebufferStatus") return () => "FRAMEBUFFER_COMPLETE";
            return () => null;
        },
    });
}

function draw(renderer) {
    const scene = new Scene3D();
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(), material: new StandardMaterial() }));
    renderer.Render(scene, new PerspectiveCamera());
}

const canvasFor = gl => ({ width: 64, height: 64, clientWidth: 0, clientHeight: 0, getContext: () => gl });

test("programs survive a renderer swap on the same context (level change) and go with ReleaseContext", () => {
    const gl = TrackingGL();
    const first = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    draw(first);
    const compiled = gl.programsCreated;
    first.Dispose();
    const second = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    draw(second);
    assert.equal(gl.programsCreated, compiled, "the next renderer reuses the compiled programs");
    assert.equal(WebGL3DRenderer.ReleaseContext(gl), false, "nothing is deleted while a renderer still draws");
    second.Dispose();
    assert.ok([...gl.live].every(object => object.kind === "createProgram"), "a disposed renderer leaves only the shared programs");
    assert.equal(WebGL3DRenderer.ReleaseContext(gl), true);
    assert.equal(gl.live.size, 0);
    assert.equal(WebGL3DRenderer.ReleaseContext(gl), true, "releasing twice is harmless");
});

test("module3D releases every GPU object of its renderers when the game is disposed", async () => {
    const gl = TrackingGL();
    const game = createGame({ requestFrame: () => 0, cancelFrame: () => {}, now: () => 0, canvas: canvasFor(gl), modules: [module3D()] });
    await game.start();
    draw(game.context.services.get("renderer3d"));
    assert.ok(gl.live.size > 0);
    await game.dispose();
    assert.equal(gl.live.size, 0);
});
