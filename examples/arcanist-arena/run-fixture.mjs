// Headless fixture runner: serves this checkout on localhost, opens `?fixture` in Playwright's
// Chromium and writes the PNG captures and report.json. Zero dependencies in the repository:
// Playwright is resolved from the environment (PLAYWRIGHT_MODULE, a local install or the global one).
//
//   node examples/arcanist-arena/run-fixture.mjs [--out dir] [--backends gl,gpu] [--samples n]
//        [--warmup n] [--baseline previous-out-dir] [--headed] [--timeout ms] [--launch-args "..."]
// FIXTURE_CHANNEL picks a Playwright browser channel (e.g. chrome on a machine with a real GPU).
//
// Exit code: 0 when every comparison is within the tolerances, 1 when one is not, 2 on errors.
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const args = process.argv.slice(2);
const option = (name, fallback = null) => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
};
const out = resolve(option("out", join(here, "fixture-output")));
const backends = option("backends", "gl,gpu");
const baseline = option("baseline");
const timeout = Number(option("timeout", 15 * 60 * 1000));
// WebGPU needs this flag in headless Chromium; --launch-args replaces it (e.g. "" to see WebGPU reported unavailable).
const launchArgs = option("launch-args", "--enable-unsafe-webgpu").split(" ").filter(Boolean);

async function playwright() {
    const candidates = [process.env.PLAYWRIGHT_MODULE, "playwright"].filter(Boolean);
    try { candidates.push(join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "playwright")); } catch { /* no npm */ }
    for (const candidate of candidates) {
        try {
            const path = candidate.includes(sep) ? createRequire(import.meta.url).resolve(candidate) : candidate;
            const module = await import(candidate.includes(sep) ? pathToFileURL(path).href : path);
            return module.chromium ?? module.default.chromium;
        } catch { /* next */ }
    }
    throw new Error("Playwright not found: install it or set PLAYWRIGHT_MODULE to its directory.");
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
    ".glb": "model/gltf-binary", ".png": "image/png", ".jpg": "image/jpeg", ".wasm": "application/wasm", ".css": "text/css" };

function serve() {
    const server = createServer((request, response) => {
        const path = normalize(join(root, decodeURIComponent(new URL(request.url, "http://localhost").pathname)));
        const file = existsSync(path) && statSync(path).isDirectory() ? join(path, "index.html") : path;
        if (!file.startsWith(root + sep) || !existsSync(file)) { response.writeHead(404).end(); return; }
        response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
        createReadStream(file).pipe(response);
    });
    return new Promise(done => server.listen(0, "127.0.0.1", () => done(server)));
}

function gitRevision(directory) {
    try {
        const revision = execFileSync("git", ["-C", directory, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
        const dirty = execFileSync("git", ["-C", directory, "status", "--porcelain", "--", "src", "examples/arcanist-arena"], { encoding: "utf8" }).trim() !== "";
        return { revision, dirty };
    } catch { return null; }
}

const started = Date.now();
const server = await serve();
let browser;
try {
    const chromium = await playwright();
    browser = await chromium.launch({ headless: !args.includes("--headed"), args: launchArgs, ...(process.env.FIXTURE_CHANNEL ? { channel: process.env.FIXTURE_CHANNEL } : {}) });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const console = [];
    page.on("console", message => console.push(`${message.type()}: ${message.text()}`));
    page.on("pageerror", error => console.push(`pageerror: ${error.message}`));
    mkdirSync(out, { recursive: true });
    await page.exposeFunction("fixtureSink", (path, base64) => {
        const file = join(out, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, Buffer.from(base64, "base64"));
    });
    await page.exposeFunction("fixtureBaseline", path => {
        const file = baseline && join(resolve(baseline), path);
        return file && existsSync(file) ? readFileSync(file).toString("base64") : null;
    });
    const query = new URLSearchParams({ fixture: "", backends });
    for (const key of ["samples", "warmup"]) if (option(key) !== null) query.set(key, option(key));
    const url = `http://127.0.0.1:${server.address().port}/examples/arcanist-arena/?${query}`;
    await page.goto(url);
    await page.waitForSelector("#results[data-state]", { state: "attached", timeout });
    const state = await page.getAttribute("#results", "data-state");
    const text = await page.textContent("#results");
    if (state !== "complete") throw new Error(`The fixture failed in the page: ${text}`);
    const report = JSON.parse(text);
    report.runner = {
        url, node: process.version, browser: `${chromium.name()} ${browser.version()}`, launchArgs,
        engine: gitRevision(root), startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
        baseline: baseline ? resolve(baseline) : null, console: console.slice(-50),
    };
    writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`${join(out, "report.json")}\n${JSON.stringify(report.verdict, null, 2)}\n`);
    process.exitCode = report.verdict.pass ? 0 : 1;
} catch (error) {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 2;
} finally {
    await browser?.close();
    server.close();
}
