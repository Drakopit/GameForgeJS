// Real-browser check of the HDR output transform (H3: `hdr: true, exposure, outputTransform`).
//
// A material chart (lit spheres and flat squares with known albedo and HDR intensities from 0.25 to
// 8) is rendered in headless Chromium two ways:
//   engine:   `hdr: true` + `outputTransform`, the material writes scene-linear radiance;
//   pilot:    the default LDR path, the material applies the curve itself (the #49 / Arcanist
//             in-material ACES fit, same constants, `pow(0.454545)`; or the sRGB OETF).
// The frames must match within the H3 tolerance of NEXT-STAGES §2.7: ≤ 0.05 mean absolute RGB
// error (0–255) and ≤ 0.05% of pixels with any RGB channel off by more than 3 levels. The flat
// squares are also checked against the CPU reference (OutputTransform.js) within 1 level. With
// grading on, the engine fuses tone map and grading in one pass while the pilot rounds to 8 bits
// before grading: those cases are gated on the share above 3 levels and a maximum of 2 levels.
//
// Highlight detail: the share of channels at 255 is reported for the engine transform, the pilot
// and the plain clamp (`hdr: true` without a transform), with the number of distinct colours in the
// two brightest columns; the engine transform must not clip more than the pilot.
//
//   node scripts/output-transform-check.mjs   (needs Playwright; skips with exit code 0 without it)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ApplyOutputTransform } from "../src/3d/Render3D/Grading/OutputTransform.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOLERANCE = { meanRgb: 0.05, above3Percent: 0.05, threshold: 3 };
const WIDTH = 960, HEIGHT = 720, VIEW_HEIGHT = 11;
const INTENSITIES = [0.25, 0.5, 1, 2, 4, 8];
/** Rows from the top: three lit sphere rows, then two rows of flat squares (exact CPU reference). */
const ROWS = [
    { kind: "lit", albedo: [0.8, 0.2, 0.15] },
    { kind: "lit", albedo: [0.2, 0.6, 0.25] },
    { kind: "lit", albedo: [0.75, 0.75, 0.75] },
    { kind: "flat", albedo: [0.9, 0.55, 0.25] },
    { kind: "flat", albedo: [0.18, 0.18, 0.18] },
];
const cellX = column => (column - (INTENSITIES.length - 1) / 2) * 2;
const cellY = row => ((ROWS.length - 1) / 2 - row) * 2;

let chromium;
try {
    ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
    console.log("output-transform-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import {
    WebGL3DRenderer, Scene3D, OrthographicCamera, Mesh, PrimitiveMesh, ShaderMaterial, ShaderAsset, Transform3D, ColorGrading,
} from "/src/3d/index.js";
import { Shader } from "/src/3d/Render3D/Shader/Shader.js";
import { GRADING_VERTEX, GradingFragment } from "/src/3d/Render3D/Grading/ColorGrading.js";
import { OUTPUT_TRANSFORMS, OutputTransformFragment, OutputTransformInput } from "/src/3d/Render3D/Grading/OutputTransform.js";

const ROWS = ${JSON.stringify(ROWS)}, INTENSITIES = ${JSON.stringify(INTENSITIES)};
const cellX = ${cellX.toString()}, cellY = ${cellY.toString()};

// encode: "linear" (scene-linear radiance for the engine transform), "pilot" (the Arcanist
// in-material ACES fit and pow 0.454545) or "srgb" (the same curve and the exact sRGB OETF).
const ENCODE = {
    linear: "outColor = vec4(radiance, 1.0);",
    pilot: "vec3 light = radiance * uKind.y;\\n    vec3 mapped = (light*(2.51*light+vec3(0.03))) / (light*(2.43*light+vec3(0.59))+vec3(0.14));\\n    outColor = vec4(pow(clamp(mapped, vec3(0.0), vec3(1.0)), vec3(0.454545)), 1.0);",
    srgb: "vec3 light = radiance * uKind.y;\\n    vec3 mapped = clamp((light*(2.51*light+vec3(0.03))) / (light*(2.43*light+vec3(0.59))+vec3(0.14)), 0.0, 1.0);\\n    outColor = vec4(mix(mapped * 12.92, 1.055 * pow(mapped, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), mapped)), 1.0);",
};
const assets = {};
function chartAsset(encode) {
    return assets[encode] ??= new ShaderAsset({
        format: ShaderAsset.FORMAT, version: ShaderAsset.VERSION, name: "Chart " + encode, domain: "surface",
        properties: [{ name: "uAlbedo", type: "vec4", default: [1, 1, 1, 1] }, { name: "uKind", type: "vec4", default: [0, 1, 0, 0] }],
        glsl: { fragment: \`#version 300 es
precision highp float;
#include <gf_fragment>
uniform vec4 uAlbedo, uKind;
void main() {
    vec3 radiance = uAlbedo.rgb * uAlbedo.w;
    if (uKind.x < 0.5) {
        vec3 n = normalize(vNormal);
        vec3 key = normalize(vec3(-0.45, 0.6, 0.66));
        float diffuse = max(dot(n, key), 0.0);
        float spec = pow(max(dot(n, normalize(key + gfViewDirection())), 0.0), 48.0) * diffuse;
        radiance = uAlbedo.w * (uAlbedo.rgb * (vec3(0.08, 0.09, 0.12) + vec3(1.0, 0.95, 0.85) * diffuse) + vec3(0.6) * spec);
    }
    \${ENCODE[encode]}
}\` },
    });
}

window.compileAll = () => {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    const results = [];
    for (const transform of OUTPUT_TRANSFORMS) {
        for (const [name, vertex, fragment] of [
            ["resolve", GRADING_VERTEX, OutputTransformFragment(transform)],
            ["graded", GRADING_VERTEX, GradingFragment({ input: OutputTransformInput(transform) })],
            ["graded+lut", GRADING_VERTEX, GradingFragment({ lut: true, input: OutputTransformInput(transform) })],
        ]) {
            try { new Shader(gl, vertex, fragment, transform + " " + name).Dispose?.(); results.push([transform, name, "ok"]); }
            catch (error) { results.push([transform, name, error.message]); }
        }
    }
    return results;
};

window.renderChart = ({ hdr = false, outputTransform, exposure = 1, encode, grading = false, width, height, viewHeight }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const options = { hdr, antialias: false, assets: null, autoResize: false, clearColor: [0, 0, 0, 1] };
    if (outputTransform) options.outputTransform = outputTransform;
    if (exposure !== 1 && hdr) options.exposure = exposure;
    const renderer = new WebGL3DRenderer(canvas, options);
    const scene = new Scene3D();
    // Black background: under a transform the clear colour is scene-linear too (black maps to black).
    scene.backgroundColor = [0, 0, 0, 1];
    if (grading) scene.grading = new ColorGrading({ contrast: 1.06, saturation: 1.12, lift: 0.015, gamma: 1.02, vignette: 0.12 });
    const sphere = PrimitiveMesh.Sphere(0.8, { widthSegments: 48, heightSegments: 24 }), cube = PrimitiveMesh.Cube(1.4);
    const asset = chartAsset(encode);
    ROWS.forEach((row, r) => INTENSITIES.forEach((intensity, c) => {
        const material = new ShaderMaterial({ shader: asset, properties: {
            uAlbedo: [...row.albedo, intensity], uKind: [row.kind === "flat" ? 1 : 0, hdr ? 1 : exposure, 0, 0],
        } });
        scene.Add(new Mesh({ geometry: row.kind === "flat" ? cube : sphere, material, transform: new Transform3D({ position: [cellX(c), cellY(r), 0] }) }));
    }));
    const camera = new OrthographicCamera({ position: [0, 0, 10], target: [0, 0, 0], viewHeight, near: 0.1, far: 50 });
    renderer.Render(scene, camera);
    const gl = renderer.gl;
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const result = { hdrActive: renderer.hdrActive, stats: { hdr: renderer.stats.hdr, grading: renderer.stats.grading },
        fused: renderer.gradeTarget === null && grading && renderer.hdrActive, pixels: Array.from(pixels), renderer: gl.getParameter(gl.RENDERER) };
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

/** #52 difference(): mean absolute RGB (0–255) and share of pixels with a channel off by more than 3. */
function compare(a, b) {
    let sum = 0, above = 0, max = 0;
    const count = a.length / 4;
    for (let i = 0; i < a.length; i += 4) {
        let pixel = 0;
        for (let c = 0; c < 3; c++) { const d = Math.abs(a[i + c] - b[i + c]); sum += d; pixel = Math.max(pixel, d); }
        if (pixel > TOLERANCE.threshold) above++;
        max = Math.max(max, pixel);
    }
    return { meanRgb: sum / (count * 3), above3Percent: above / count * 100, maxChannel: max };
}

/** Share of RGB channels at 255 over the frame (%). */
function clipped(pixels) {
    let at = 0;
    for (let i = 0; i < pixels.length; i += 4) for (let c = 0; c < 3; c++) if (pixels[i + c] === 255) at++;
    return at / (pixels.length / 4 * 3) * 100;
}

/** Pixel rectangle (readPixels rows, bottom-up) of a chart cell, shrunk by `inset` pixels. */
function cellRect(row, column, half, inset = 0) {
    const scale = HEIGHT / VIEW_HEIGHT;
    const cx = WIDTH / 2 + cellX(column) * scale, cy = HEIGHT / 2 + cellY(row) * scale;
    const r = half * scale - inset;
    return { x0: Math.round(cx - r), x1: Math.round(cx + r), y0: Math.round(cy - r), y1: Math.round(cy + r) };
}

/** In the lit sphere cells of the given columns: share of channels at 255 and of pixels blown to white. */
function highlightDetail(pixels, columns) {
    let at = 0, channels = 0, blown = 0, count = 0;
    for (const row of ROWS.keys()) {
        if (ROWS[row].kind !== "lit") continue;
        for (const column of columns) {
            const { x0, x1, y0, y1 } = cellRect(row, column, 0.8);
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
                const i = (y * WIDTH + x) * 4;
                if (pixels[i] + pixels[i + 1] + pixels[i + 2] === 0) continue; // background
                count++;
                if (pixels[i] === 255 && pixels[i + 1] === 255 && pixels[i + 2] === 255) blown++;
                for (let c = 0; c < 3; c++) { channels++; if (pixels[i + c] === 255) at++; }
            }
        }
    }
    return { at255Percent: at / channels * 100, blownPercent: blown / count * 100 };
}

/** Flat squares against the CPU reference: worst channel error (levels) over each square's interior. */
function flatReference(pixels, transform, exposure) {
    let worst = 0;
    for (const [row, { kind, albedo }] of ROWS.entries()) {
        if (kind !== "flat") continue;
        INTENSITIES.forEach((intensity, column) => {
            const expected = albedo.map(a => Math.round(ApplyOutputTransform(a * intensity, transform, exposure) * 255));
            const { x0, x1, y0, y1 } = cellRect(row, column, 0.7, 4);
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
                const i = (y * WIDTH + x) * 4;
                for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(pixels[i + c] - expected[c]));
            }
        });
    }
    return worst;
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
    const render = options => page.evaluate(o => window.renderChart(o), { width: WIDTH, height: HEIGHT, viewHeight: VIEW_HEIGHT, ...options });

    const compiled = await page.evaluate(() => window.compileAll());
    const broken = compiled.filter(([, , status]) => status !== "ok");
    console.log(`compile: ${compiled.length - broken.length}/${compiled.length} programs (3 transforms × resolve, graded, graded+lut)`);
    if (broken.length) { failed = true; console.log(broken); }

    const cases = [
        { name: "aces-fit-srgb", transform: "aces-fit-srgb", encode: "srgb" },
        { name: "aces-fit-gamma22 (pilot)", transform: "aces-fit-gamma22", encode: "pilot" },
        { name: "aces-fit-srgb, exposure 0.5", transform: "aces-fit-srgb", encode: "srgb", exposure: 0.5 },
        { name: "aces-fit-srgb + grading (fused)", transform: "aces-fit-srgb", encode: "srgb", grading: true },
        { name: "aces-fit-gamma22 + grading", transform: "aces-fit-gamma22", encode: "pilot", grading: true },
    ];
    const frames = {};
    for (const { name, transform, encode, exposure = 1, grading = false } of cases) {
        const engine = await render({ hdr: true, outputTransform: transform, exposure, encode: "linear", grading });
        const pilot = await render({ hdr: false, exposure, encode, grading });
        const result = compare(engine.pixels, pilot.pixels);
        const flat = grading ? null : flatReference(engine.pixels, transform, exposure);
        // Graded: the pilot path rounds to 8 bits between its curve and the grade, the fused pass does
        // not, and the grade's gamma / contrast spread those 1-level steps; gated on above3 and max.
        const pass = engine.hdrActive && result.above3Percent <= TOLERANCE.above3Percent
            && (grading ? engine.fused && result.maxChannel <= 2 : result.meanRgb <= TOLERANCE.meanRgb && flat <= 1);
        if (!pass) failed = true;
        console.log(`${name.padEnd(32)} hdrActive=${engine.hdrActive}${grading ? ` fused=${engine.fused}` : ""} mean=${result.meanRgb.toFixed(4)} ` +
            `above3=${result.above3Percent.toFixed(4)}% max=${result.maxChannel}${grading ? " (mean informational)" : ""}${flat === null ? "" : ` flatVsCPU=${flat}`} ${pass ? "PASS" : "FAIL"}`);
        if (!frames.renderer) frames.renderer = engine.renderer;
        if (!grading && exposure === 1) frames[transform] = { engine: engine.pixels, pilot: pilot.pixels };
    }

    // Highlight detail: the plain clamp of the same linear radiance (hdr: true, no transform).
    const clamp = await render({ hdr: true, encode: "linear" });
    const bright = [4, 5];
    const rows = [
        ["clamp (hdr, no transform)", clamp.pixels],
        ["engine aces-fit-srgb", frames["aces-fit-srgb"].engine],
        ["engine aces-fit-gamma22", frames["aces-fit-gamma22"].engine],
        ["pilot in-material gamma22", frames["aces-fit-gamma22"].pilot],
    ];
    console.log(`highlights (frame share of channels at 255; lit spheres at intensity ${bright.map(c => INTENSITIES[c]).join(" and ")}):`);
    const share = {};
    for (const [name, pixels] of rows) {
        const detail = highlightDetail(pixels, bright);
        share[name] = clipped(pixels);
        console.log(`  ${name.padEnd(28)} at255=${share[name].toFixed(3)}%  bright spheres: at255=${detail.at255Percent.toFixed(2)}% white=${detail.blownPercent.toFixed(2)}%`);
    }
    const highlightPass = share["engine aces-fit-gamma22"] <= share["pilot in-material gamma22"] && share["engine aces-fit-srgb"] < share["clamp (hdr, no transform)"];
    if (!highlightPass) failed = true;
    console.log(`  engine ≤ pilot at 255, and below the clamp: ${highlightPass ? "PASS" : "FAIL"}`);
    console.log(`  ${frames.renderer}`);
    if (errors.length) { failed = true; console.log("page errors:", errors); }
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "output-transform-check: FAIL" : `output-transform-check: PASS (tolerance ≤ ${TOLERANCE.meanRgb} mean RGB, ≤ ${TOLERANCE.above3Percent}% pixels above ${TOLERANCE.threshold} levels)`);
process.exit(failed ? 1 : 0);
