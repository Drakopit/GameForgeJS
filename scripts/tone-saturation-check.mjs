// Real-browser check of #181's output transforms that keep saturated colour (`outputTransform:
// "agx-srgb" | "agx-punchy-srgb" | "pbr-neutral-srgb"`, Grading/OutputTransform.js).
//
// A chart of flat emissive patches (scene-linear radiance written by an unlit ShaderMaterial):
// five neon colours (pink, cyan, green, blue, red) and a grey ramp, at 0.5 … 32 × their value, is
// drawn through the HDR resolve with each transform.
//
// 1. Off = identical: with --base (e.g. a `git archive` of master), the chart through "none",
//    "aces-fit-gamma22" and "aces-fit-srgb" is byte-identical to the base engine's.
// 2. GPU = CPU reference (`ApplyOutputTransformRgb`) within 1 level for every patch and transform.
// 3. Saturation (OkLab, from the GPU output): chroma of each patch relative to the colour's own
//    (the colour at 1×, unclipped), and its hue shift. Gates: grey ramp monotonic for every
//    transform; "pbr-neutral-srgb" hue within 8° up to 16× and chroma ≥ 1.25 × the ACES fit's at 4×
//    and 8×; "agx-punchy-srgb" hue within 15° up to 8× and chroma ≥ 0.95 × the ACES fit's at 4× and
//    8×; "agx-srgb" hue within 12° up to 8×. The ACES fit's own hue shifts are reported.
//
//   node scripts/tone-saturation-check.mjs [--base <engine dir with src/>] [--out dir]
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { extname, join, normalize, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { ApplyOutputTransformRgb } from "../src/3d/Render3D/Grading/OutputTransform.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const BASE = option("base", null) ? resolve(option("base")) : null;
const OUT = option("out", null);
const COLORS = { pink: [1, 0.12, 0.55], cyan: [0.1, 0.85, 1], green: [0.25, 1, 0.35], blue: [0.25, 0.35, 1], red: [1, 0.2, 0.12], grey: [0.18, 0.18, 0.18] };
const SCALES = [0.5, 1, 2, 4, 8, 16, 32];
const CELL = 64, WIDTH = SCALES.length * CELL, HEIGHT = Object.keys(COLORS).length * CELL;

async function playwright() {
    const candidates = [process.env.PLAYWRIGHT_MODULE, "playwright"].filter(Boolean);
    try { candidates.push(join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "playwright")); } catch { /* no npm */ }
    for (const candidate of candidates) {
        try {
            const isPath = /[\\/]/.test(candidate);
            const module = await import(isPath ? pathToFileURL(createRequire(import.meta.url).resolve(candidate)).href : candidate);
            return module.chromium ?? module.default.chromium;
        } catch { /* next */ }
    }
    return null;
}
const chromium = await playwright();
if (!chromium) {
    console.log("tone-saturation-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="module">
import * as current from "/src/3d/index.js";
const engines = { current };
if (location.search.includes("base")) engines.base = await import("/base/src/3d/index.js");
const COLORS = ${JSON.stringify(COLORS)}, SCALES = ${JSON.stringify(SCALES)}, CELL = ${CELL};
const encode = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };
window.chart = ({ engine = "current", transform }) => {
    const E = engines[engine];
    const canvas = document.createElement("canvas");
    const columns = SCALES.length, rows = Object.keys(COLORS).length;
    canvas.width = columns * CELL; canvas.height = rows * CELL;
    canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false, aa: "none", hdr: true, outputTransform: transform });
    const asset = new E.ShaderAsset({ format: "gameforge.shader", version: 1, name: "Patch", domain: "unlit",
        properties: [{ name: "uRadiance", type: "vec4", default: [1, 1, 1, 1] }],
        glsl: { fragment: "#version 300 es\\nprecision highp float;\\nuniform vec4 uRadiance;\\nout vec4 outColor;\\nvoid main() { outColor = vec4(uRadiance.rgb * uRadiance.w, 1.0); }" } });
    const scene = new E.Scene3D();
    scene.backgroundColor = [0, 0, 0, 1];
    const quad = E.PrimitiveMesh.Plane(1, 1);
    Object.values(COLORS).forEach((color, row) => SCALES.forEach((scale, column) => {
        const material = new E.ShaderMaterial({ shader: asset, properties: { uRadiance: [...color, scale] } });
        scene.Add(new E.Mesh({ geometry: quad, material, transform: new E.Transform3D({ position: [column - (columns - 1) / 2, 0, row - (rows - 1) / 2] }) }));
    }));
    const camera = new E.OrthographicCamera({ position: [0, 10, 0.0001], target: [0, 0, 0], viewHeight: rows, near: 0.1, far: 50 });
    camera.aspect = columns / rows;
    renderer.Render(scene, camera);
    const gl = renderer.gl, pixels = new Uint8Array(canvas.width * canvas.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    renderer.Dispose(); E.WebGL3DRenderer.ReleaseContext(gl);
    return encode(pixels);
};
window.engines = Object.keys(engines);
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
    const [base, rest] = path.startsWith("/base/") ? [BASE, path.slice("/base".length)] : [ROOT, path];
    if (!base) { response.writeHead(404); response.end(); return; }
    const file = normalize(join(base, rest));
    if (!file.startsWith(base)) { response.writeHead(403); response.end(); return; }
    try {
        const body = await readFile(file);
        response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
        response.end(body);
    } catch {
        response.writeHead(404); response.end();
    }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));

const bytes = base64 => new Uint8Array(Buffer.from(base64, "base64"));
const sha = data => createHash("sha256").update(data).digest("hex");
const linear = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
function oklab([r, g, b]) {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
const chroma = lab => Math.hypot(lab[1], lab[2]);
const hue = lab => Math.atan2(lab[2], lab[1]) * 180 / Math.PI;
const hueShift = (a, b) => ((a - b + 540) % 360) - 180;
/** The patch centre's RGB (0–255) of a chart (GL rows bottom-up: row 0 of the chart is at the top). */
function patch(pixels, row, column) {
    const rows = Object.keys(COLORS).length;
    const x = column * CELL + CELL / 2, y = (rows - 1 - row) * CELL + CELL / 2;
    const p = (y * WIDTH + x) * 4;
    return [pixels[p], pixels[p + 1], pixels[p + 2]];
}
function png(pixels, width, height) {
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) { raw[y * (width * 4 + 1)] = 0; Buffer.from(pixels.buffer, pixels.byteOffset + (height - 1 - y) * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1); }
    const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = buffer => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/${BASE ? "?base" : ""}`);
    await page.waitForFunction(() => window.ready === true);
    if (BASE && !(await page.evaluate(() => window.engines)).includes("base")) throw new Error(`--base ${BASE}: src/3d/index.js did not load`);
    const chart = async (transform, engine = "current") => bytes(await page.evaluate(o => window.chart(o), { transform, engine }));

    console.log(`tone-saturation-check ${WIDTH}×${HEIGHT}${BASE ? ` (base engine: ${BASE})` : ""}`);
    const charts = {};
    for (const transform of ["none", "aces-fit-gamma22", "aces-fit-srgb", "agx-srgb", "agx-punchy-srgb", "pbr-neutral-srgb"]) {
        charts[transform] = await chart(transform);
        if (OUT) { await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, `chart-${transform}.png`), png(charts[transform], WIDTH, HEIGHT)); }
    }
    if (BASE) {
        console.log("1. existing transforms = base engine");
        for (const transform of ["none", "aces-fit-gamma22", "aces-fit-srgb"]) {
            const base = await chart(transform, "base");
            gate(transform, sha(base) === sha(charts[transform]), `sha256 ${sha(charts[transform]).slice(0, 16)} vs ${sha(base).slice(0, 16)}`);
        }
    }
    console.log("2. GPU = CPU reference (ApplyOutputTransformRgb)");
    for (const [transform, pixels] of Object.entries(charts)) {
        let worst = 0, at = "";
        Object.values(COLORS).forEach((color, row) => SCALES.forEach((scale, column) => {
            const expected = ApplyOutputTransformRgb(color.map(v => v * scale), transform).map(v => v * 255);
            const got = patch(pixels, row, column);
            const error = Math.max(...got.map((v, i) => Math.abs(v - expected[i])));
            if (error > worst) { worst = error; at = `${Object.keys(COLORS)[row]} × ${scale}`; }
        }));
        gate(transform, worst <= 1.5, `largest difference ${worst.toFixed(2)} levels${at ? ` (${at})` : ""}`);
    }
    console.log("3. saturation and hue in OkLab (chroma / the colour's own, hue shift), from the GPU output");
    const metrics = {};
    for (const transform of ["aces-fit-srgb", "agx-srgb", "agx-punchy-srgb", "pbr-neutral-srgb"]) {
        metrics[transform] = {};
        console.log(`  ${transform}`);
        Object.entries(COLORS).forEach(([name, color], row) => {
            if (name === "grey") return;
            const own = oklab(color);
            const cells = SCALES.map((scale, column) => {
                const lab = oklab(patch(charts[transform], row, column).map(v => linear(v / 255)));
                return { scale, chroma: chroma(lab) / chroma(own), hue: hueShift(hue(lab), hue(own)) };
            });
            metrics[transform][name] = cells;
            console.log(`    ${name.padEnd(6)} ${cells.map(c => `${c.scale}×: ${c.chroma.toFixed(2)} ${c.hue >= 0 ? "+" : ""}${c.hue.toFixed(0)}°`).join("  ")}`);
        });
    }
    const greyRow = Object.keys(COLORS).indexOf("grey");
    for (const [transform, pixels] of Object.entries(charts)) {
        const ramp = SCALES.map((_, column) => patch(pixels, greyRow, column)[1]);
        gate(`${transform}: grey ramp monotonic`, ramp.every((v, i) => i === 0 || v >= ramp[i - 1]), ramp.join(" "));
    }
    const colourNames = Object.keys(COLORS).filter(name => name !== "grey");
    const cell = (transform, name, scale) => metrics[transform][name].find(c => c.scale === scale);
    const maxHue = (transform, upTo) => Math.max(...colourNames.flatMap(name => metrics[transform][name].filter(c => c.scale <= upTo).map(c => Math.abs(c.hue))));
    const ratio = (transform, scale) => Math.min(...colourNames.map(name => cell(transform, name, scale).chroma / cell("aces-fit-srgb", name, scale).chroma));
    console.log(`  (aces-fit-srgb: hue shift up to ${maxHue("aces-fit-srgb", 8).toFixed(0)}° at ≤ 8×, ${maxHue("aces-fit-srgb", 16).toFixed(0)}° at ≤ 16×)`);
    gate("pbr-neutral-srgb: hue within 8° up to 16×", maxHue("pbr-neutral-srgb", 16) <= 8, `${maxHue("pbr-neutral-srgb", 16).toFixed(1)}°`);
    gate("pbr-neutral-srgb: chroma ≥ 1.25 × ACES fit at 4× and 8×", ratio("pbr-neutral-srgb", 4) >= 1.25 && ratio("pbr-neutral-srgb", 8) >= 1.25, `lowest ratio ${ratio("pbr-neutral-srgb", 4).toFixed(2)} (4×), ${ratio("pbr-neutral-srgb", 8).toFixed(2)} (8×)`);
    gate("agx-punchy-srgb: hue within 15° up to 8×", maxHue("agx-punchy-srgb", 8) <= 15, `${maxHue("agx-punchy-srgb", 8).toFixed(1)}°`);
    gate("agx-punchy-srgb: chroma ≥ 0.95 × ACES fit at 4× and 8×", ratio("agx-punchy-srgb", 4) >= 0.95 && ratio("agx-punchy-srgb", 8) >= 0.95, `lowest ratio ${ratio("agx-punchy-srgb", 4).toFixed(2)} (4×), ${ratio("agx-punchy-srgb", 8).toFixed(2)} (8×)`);
    gate("agx-srgb: hue within 12° up to 8×", maxHue("agx-srgb", 8) <= 12, `${maxHue("agx-srgb", 8).toFixed(1)}°`);
    if (errors.length) { failed = true; console.log(`  page errors:\n    ${errors.join("\n    ")}`); }
} finally {
    await browser.close();
    server.close();
}
process.exit(failed ? 1 : 0);
