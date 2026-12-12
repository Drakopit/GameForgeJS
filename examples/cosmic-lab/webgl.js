import { PerspectiveCamera, Scene3D, ShaderMaterial, WebGL3DRenderer } from "../../src/3d/index.js";
import { cosmos } from "./shader.js";

export function createWebGL(canvas, instrumented) {
    const renderer = new WebGL3DRenderer(canvas, { antialias: false, autoResize: false });
    const { gl } = renderer;
    const scene = new Scene3D();
    scene.Add(new PerspectiveCamera());
    const shader = new ShaderMaterial({
        shader: {
            format: "gameforge.shader", version: 1, name: "Cosmic lab", domain: "post",
            properties: [
                { name: "uSubject", type: "float", default: 0 },
                { name: "uInclination", type: "float", default: 13 },
                { name: "uActivity", type: "float", default: 1 },
            ],
            glsl: { fragment: cosmos },
        },
    });
    const issue = renderer.ShaderAssetError(shader.asset);
    if (issue) {
        renderer.Dispose();
        WebGL3DRenderer.ReleaseContext(gl);
        throw new Error(issue);
    }
    renderer.SetPostProcess(shader);
    const ext = instrumented ? gl.getExtension("EXT_disjoint_timer_query_webgl2") : null;
    const query = ext && gl.createQuery();
    const debug = gl.getExtension("WEBGL_debug_renderer_info");

    function draw({ time, subject, inclination, activity }) {
        shader.time = time;
        shader.SetProperty("uSubject", subject);
        shader.SetProperty("uInclination", inclination);
        shader.SetProperty("uActivity", activity);
        renderer.Render(scene);
    }

    return {
        name: "WebGL 2",
        adapter: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        draw,
        canTime: Boolean(query),
        async time(states) {
            gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
            for (const state of states) draw(state);
            gl.endQuery(ext.TIME_ELAPSED_EXT);
            gl.flush();
            const start = performance.now();
            while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
                if (performance.now() - start > 5000) throw new Error("Tempo limite da consulta WebGL.");
                await new Promise(resolve => requestAnimationFrame(resolve));
            }
            if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
            const elapsed = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
            return elapsed > 0 ? elapsed : null;
        },
        capture(state) {
            draw(state);
            const width = canvas.width, height = canvas.height;
            const row = width * 4;
            const source = new Uint8Array(row * height);
            const pixels = new Uint8Array(source.length);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, source);
            for (let y = 0; y < height; y++) {
                pixels.set(source.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
            }
            return pixels;
        },
        dispose() {
            if (query) gl.deleteQuery(query);
            renderer.Dispose();
            WebGL3DRenderer.ReleaseContext(gl);
        },
    };
}
