#!/usr/bin/env node
// M1 real-GL check: uploads a 256-step sRGB ramp through Texture({ colorSpace: "srgb" }) in
// headless Chromium (WebGL2), samples every texel with texelFetch into an RGBA8 target (and an
// RGBA32F one when EXT_color_buffer_float is there), reads it back and compares it with the
// analytic sRGB -> linear curve. Passes when the RGBA8 readback is within 1 level everywhere.
//
//   node scripts/srgb-ramp-check.mjs
//
// Needs Playwright (not a dependency of the engine): exits 0 with "skipped" when it is missing,
// so it never blocks the zero-dependency `npm test`.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

let playwright;
try {
    playwright = createRequire(import.meta.url)("playwright");
} catch {
    console.log("srgb-ramp-check: skipped (playwright is not installed)");
    process.exit(0);
}

const PAGE = `<!doctype html><meta charset="utf-8"><canvas id="c" width="256" height="1"></canvas>
<script type="module">
import { Texture } from "/src/3d/Render3D/Texture/Texture.js";
const gl = document.getElementById("c").getContext("webgl2");
const ramp = new ImageData(256, 1);
for (let i = 0; i < 256; i++) ramp.data.set([i, i, i, 255], i * 4);
const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
const program = gl.createProgram();
gl.attachShader(program, shader(gl.VERTEX_SHADER, "#version 300 es\\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0,1);}"));
gl.attachShader(program, shader(gl.FRAGMENT_SHADER, "#version 300 es\\nprecision highp float;uniform sampler2D t;out vec4 o;void main(){o=texelFetch(t,ivec2(gl_FragCoord.xy),0);}"));
gl.linkProgram(program);
gl.useProgram(program);
const floatTargets = Boolean(gl.getExtension("EXT_color_buffer_float"));
function read(options, internalFormat) {
    const texture = new Texture(ramp, options).Upload(gl, ramp);
    const target = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, 256, 1);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    gl.viewport(0, 0, 256, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const float = internalFormat === gl.RGBA32F;
    const pixels = float ? new Float32Array(256 * 4) : new Uint8Array(256 * 4);
    gl.readPixels(0, 0, 256, 1, gl.RGBA, float ? gl.FLOAT : gl.UNSIGNED_BYTE, pixels);
    return Array.from({ length: 256 }, (_, i) => float ? pixels[i * 4] * 255 : pixels[i * 4]);
}
window.result = {
    renderer: gl.getParameter(gl.RENDERER),
    srgb8: read({ colorSpace: "srgb", mips: "none" }, gl.RGBA8),
    srgbMips8: read({ colorSpace: "srgb", mips: "auto" }, gl.RGBA8),
    legacy8: read(undefined, gl.RGBA8),
    srgbFloat: floatTargets ? read({ colorSpace: "srgb", mips: "none" }, gl.RGBA32F) : null,
    error: gl.getError(),
};
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html" };
const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === "/") return response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) return response.writeHead(403).end();
    try {
        response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(await readFile(file));
    } catch {
        response.writeHead(404).end();
    }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

const srgbToLinear = code => { const c = code / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const maxError = values => Math.max(...values.map((value, code) => Math.abs(value - srgbToLinear(code) * 255)));

const browser = await playwright.chromium.launch();
let failed = false;
try {
    const page = await browser.newPage();
    page.on("pageerror", error => { console.error(error); failed = true; });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const result = await page.waitForFunction(() => window.result, null, { timeout: 15000 }).then(handle => handle.jsonValue());
    const report = {
        renderer: result.renderer,
        glError: result.error,
        srgbRgba8MaxErrorLevels: maxError(result.srgb8),
        srgbMipsRgba8MaxErrorLevels: maxError(result.srgbMips8),
        srgbFloatMaxErrorLevels: result.srgbFloat ? maxError(result.srgbFloat) : "n/a (no EXT_color_buffer_float)",
        defaultRgba8MaxErrorLevels: maxError(result.legacy8),
    };
    console.log(JSON.stringify(report, null, 2));
    if (result.error !== 0) failed = true;
    if (!(report.srgbRgba8MaxErrorLevels <= 1 && report.srgbMipsRgba8MaxErrorLevels <= 1)) failed = true;
} finally {
    await browser.close();
    server.close();
}
console.log(failed ? "srgb-ramp-check: FAIL" : "srgb-ramp-check: PASS (sRGB ramp within 1 level of the analytic curve)");
process.exit(failed ? 1 : 0);
