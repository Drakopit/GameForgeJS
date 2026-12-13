// Real-browser parity check of the opt-in HDR scene target (`hdr: true`, container mode).
//
// Renders the same lit scene with the default LDR path and with `hdr: true` in headless Chromium
// and compares the canvases: in container mode (clamp resolve, no tone map) they must match within
// the parity tolerance of the #52 fixture (GameForgeJS.Demos `arcanist-arena-3d/fixture.json`):
// ≤ 0.01 mean absolute RGB error (0–255 scale) and ≤ 0.01% of pixels with any RGB channel off by
// more than 3 levels (#52 `difference()`). The share of pixels off by any amount is reported too:
// the half-float target rounds twice (to half, then to 8 bits), so isolated 1-level steps are expected.
//
//   node scripts/hdr-parity.mjs            (needs Playwright; skips with exit code 0 without it)
//
// Playwright is not a dependency of the engine: the script looks for an installed copy and skips
// when there is none, so `npm test` stays zero-dependency.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOLERANCE = { meanRgb: 0.01, above3Percent: 0.01, threshold: 3 };

let chromium;
try {
    ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
    console.log("hdr-parity: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, Mesh, PrimitiveMesh, StandardMaterial,
    DirectionalLight, AmbientLight, PointLight, Transform3D, ColorGrading,
} from "/src/3d/index.js";

/** Renders the test scene once and returns its pixels and what the renderer reports. */
window.renderScene = ({ hdr, antialias, grading, noFloat = false, width = 640, height = 360 }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    if (noFloat) {
        // A GPU without float render targets: the colour-buffer extensions are reported missing.
        const context = canvas.getContext("webgl2", { antialias });
        const getExtension = context.getExtension.bind(context);
        context.getExtension = name => name.startsWith("EXT_color_buffer_") ? null : getExtension(name);
    }
    const renderer = new WebGL3DRenderer(canvas, { hdr, antialias, assets: null, autoResize: false });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.5, -1, -0.3], intensity: 1.8, castShadow: true, shadowDistance: 20 }));
    scene.Add(new AmbientLight({ intensity: 0.35 }));
    // A strong point light pushes lit values above 1 (clamped identically on both paths).
    scene.Add(new PointLight({ position: [0, 2.5, 2], color: [1, 0.85, 0.6], intensity: 3, range: 8 }));
    if (grading) scene.grading = new ColorGrading({ contrast: 1.06, saturation: 1.12, lift: 0.015, gamma: 1.02, vignette: 0.12 });
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(30, 30), material: new StandardMaterial({ color: [0.55, 0.6, 0.5, 1] }), transform: new Transform3D({ position: [0, -0.5, 0] }) }));
    const colors = [[0.9, 0.2, 0.2, 1], [0.2, 0.7, 0.3, 1], [0.2, 0.4, 0.9, 1], [0.95, 0.85, 0.3, 1]];
    for (let i = 0; i < 8; i++) {
        const geometry = i % 2 ? PrimitiveMesh.Sphere(0.6) : PrimitiveMesh.Cube(1);
        scene.Add(new Mesh({ geometry, material: new StandardMaterial({ color: colors[i % 4], roughness: 0.3 + 0.08 * i }),
            transform: new Transform3D({ position: [(i % 4) * 2 - 3, 0.1, Math.floor(i / 4) * 2 - 1] }) }));
    }
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1.2), material: new StandardMaterial({ color: [0.8, 0.8, 1, 0.45], transparent: true }),
        transform: new Transform3D({ position: [0, 1.4, 0.5] }) }));
    const camera = new PerspectiveCamera({ position: [6, 5, 8], target: [0, 0, 0], fov: 50, near: 0.1, far: 100 });
    renderer.Render(scene, camera);
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const result = { hdrActive: renderer.hdrActive, stats: { ...renderer.stats }, pixels: Array.from(pixels),
        extension: Boolean(gl.getExtension("EXT_color_buffer_float")), renderer: gl.getParameter(gl.VERSION) };
    renderer.Dispose();
    return result;
};
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".glsl": "text/plain", ".json": "application/json" };
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) { response.writeHead(403); response.end(); return; }
    try {
        const body = await readFile(file);
        response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
        response.end(body);
    } catch {
        response.writeHead(404); response.end();
    }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/`;

/** Mean absolute RGB difference (0–255), share of pixels off by more than 3 levels and by any amount. */
function compare(a, b) {
    let sum = 0, above = 0, differing = 0, max = 0;
    const count = a.length / 4;
    for (let i = 0; i < a.length; i += 4) {
        let pixel = 0;
        for (let c = 0; c < 3; c++) {
            const d = Math.abs(a[i + c] - b[i + c]);
            sum += d; pixel = Math.max(pixel, d);
        }
        if (pixel) differing++;
        if (pixel > TOLERANCE.threshold) above++;
        max = Math.max(max, pixel);
    }
    return { meanRgb: sum / (count * 3), above3Percent: above / count * 100, differingPercent: differing / count * 100, maxChannel: max };
}

let failed = false;
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(url);
    await page.waitForFunction(() => window.ready === true);
    const cases = [
        { name: "no AA", antialias: false, grading: false, gate: true },
        { name: "no AA + grading", antialias: false, grading: true, gate: true },
        // The default anti-aliasing (FXAA since #113) runs after the resolve on both paths, so the
        // edges match too and the case is gated. (Before #113 the LDR path drew into the
        // multisampled canvas and the HDR target was single-sampled: informational only. With
        // `aa: "msaa"` the HDR target is multisampled: scripts/bloom-fxaa-check.mjs gates that.)
        { name: "default AA (FXAA)", antialias: true, grading: false, gate: true },
        // Fallback: without the extension, hdr: true must draw exactly the LDR frame.
        { name: "fallback (exact)", antialias: true, grading: true, gate: true, noFloat: true },
    ];
    for (const { name, antialias, grading, gate, noFloat = false } of cases) {
        const ldr = await page.evaluate(options => window.renderScene(options), { hdr: false, antialias, grading });
        const hdr = await page.evaluate(options => window.renderScene(options), { hdr: true, antialias, grading, noFloat });
        const result = compare(ldr.pixels, hdr.pixels);
        const pass = noFloat
            ? result.differingPercent === 0 && !hdr.hdrActive && hdr.stats.hdr === "unavailable"
            : result.meanRgb <= TOLERANCE.meanRgb && result.above3Percent <= TOLERANCE.above3Percent && hdr.hdrActive;
        if (gate && !pass) failed = true;
        console.log(`${name.padEnd(18)} hdrActive=${hdr.hdrActive} stats.hdr=${hdr.stats.hdr} ` +
            `mean=${result.meanRgb.toFixed(4)} above3=${result.above3Percent.toFixed(4)}% anyDiff=${result.differingPercent.toFixed(4)}% max=${result.maxChannel} ` +
            `${gate ? (pass ? "PASS" : "FAIL") : "(not gated)"}`);
        if (name === "no AA") console.log(`  ${ldr.renderer}; EXT_color_buffer_float=${hdr.extension}`);
    }
    if (errors.length) { failed = true; console.log("page errors:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "hdr-parity: FAIL" : `hdr-parity: PASS (tolerance ≤ ${TOLERANCE.meanRgb} mean RGB, ≤ ${TOLERANCE.above3Percent}% pixels above ${TOLERANCE.threshold} levels)`);
process.exit(failed ? 1 : 0);
