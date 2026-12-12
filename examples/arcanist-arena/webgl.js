import { WebGL3DRenderer } from "../../src/3d/index.js";
import { arenaAsset } from "./material.js";
import { skyColor } from "./stage.js";

export function createWebGL(canvas, stage, { benchmark = false } = {}) {
    const renderer = new WebGL3DRenderer(canvas, { antialias: false, autoResize: false, clearColor: skyColor });
    const { gl } = renderer;
    if (!gl) throw new Error("WebGL 2 indisponível.");
    const issue = renderer.ShaderAssetError(arenaAsset);
    if (issue) {
        renderer.Dispose();
        WebGL3DRenderer.ReleaseContext(gl);
        throw new Error(issue);
    }
    const ext = benchmark ? gl.getExtension("EXT_disjoint_timer_query_webgl2") : null;
    const query = ext && gl.createQuery();
    const rendererInfo = gl.getExtension("WEBGL_debug_renderer_info");
    function render() {
        renderer.Render(stage.scene);
        return renderer.drawCalls;
    }

    return {
        label: "WebGL 2",
        adapter: rendererInfo ? gl.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        canTime: Boolean(query), render,
        async measure(times, pose) {
            if (!query) return null;
            gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
            for (const time of times) {
                pose(time);
                render();
            }
            gl.endQuery(ext.TIME_ELAPSED_EXT);
            gl.flush();
            const start = performance.now();
            while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
                if (performance.now() - start > 5000 || gl.isContextLost()) throw new Error("Consulta WebGL interrompida.");
                await new Promise(resolve => requestAnimationFrame(resolve));
            }
            if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
            return gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        },
        pixels() {
            render();
            const { width, height } = canvas;
            const row = width * 4, raw = new Uint8Array(row * height), data = new Uint8Array(row * height);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
            for (let y = 0; y < height; y++) data.set(raw.subarray(y * row, (y + 1) * row), (height - y - 1) * row);
            return data;
        },
        dispose() {
            if (query) gl.deleteQuery(query);
            renderer.Dispose();
            WebGL3DRenderer.ReleaseContext(gl);
        },
    };
}
