// Real-browser check of ANI-01 (animation runtime): keyframe clips, the mixer, 3D skeletons and
// glTF + keyframe clips mixed in one player, drawn by WebGL3DRenderer.
//
//   node scripts/animation-check.mjs [--size 640x400] [--out dir] [--scale 2]   (npm run check:animation)
//
// 1. 3D skeleton: a `Skeleton3D` robot built from boxes on bone sockets; a keyframe clip waves the
//    right arm (bone rotations), two-bone IK puts the left hand on a moving target, look-at turns
//    the head to it. Gate: the IK hand reaches the target (≤ 1 cm) in every frame; frames differ.
// 2. glTF + keyframe mix: the skinned strip of the morph fixture plays its glTF clip "Act" (joint
//    rotation + morph weights) on the base layer, an additive keyframe clip bends its hip on a
//    second layer and a keyframe clip fades its colour. Gate: the strip's pixels change between
//    frames; with the additive layer they differ from the glTF clip alone.
// 3. Every frame: GL errors 0, no page errors.
// Screenshots (--out, device scale --scale): robot-*.png, gltf-mix-*.png.
//
// Playwright is not a dependency of the engine: the script skips (exit 0) without it.
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BuildMorphFixture } from "../test/fixtures/morph-fixture.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const [WIDTH, HEIGHT] = option("size", "640x400").split("x").map(Number);
const OUT = option("out", null);
const SCALE = Number(option("scale", 2));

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
    console.log("animation-check: skipped (Playwright is not installed).");
    process.exit(0);
}

const fixture = BuildMorphFixture();
const FIXTURE = JSON.stringify({ gltf: fixture.gltf, buffer: Buffer.from(fixture.buffer).toString("base64") });

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111">
<canvas id="view" style="display:block"></canvas>
<script type="module">
import * as E3 from "/src/3d/index.js";
import * as C from "/src/core/index.js";
const E = { ...C, ...E3 };
const canvas = document.getElementById("view");
let renderer = null, current = null;
const quatAxis = (axis, angle) => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]; };
const box = (color, size, rough = 0.6) => new E.Mesh({ geometry: E.PrimitiveMesh.Cube(1), material: new E.StandardMaterial({ albedoColor: color, roughness: rough }), transform: new E.Transform3D({ scale: size }) });

function setup(width, height) {
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = width + "px"; canvas.style.height = height + "px";
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    renderer ??= new E.WebGL3DRenderer(canvas, { assets: null, autoResize: false });
    renderer.Resize?.(canvas.width, canvas.height);
}

function lights(scene, shadows = true) {
    scene.Add(new E.DirectionalLight({ direction: [-0.4, -0.8, -0.5], intensity: 2.2, color: [1, 0.96, 0.9], castShadow: shadows, shadowDistance: 12 }));
    scene.Add(new E.HemisphereLight({ intensity: 0.5 }));
    const floor = new E.Mesh({ geometry: E.PrimitiveMesh.Plane(14, 14), material: new E.StandardMaterial({ albedoColor: [0.32, 0.34, 0.38, 1], roughness: 0.9 }) });
    scene.Add(floor);
}

window.robot = (width, height) => {
    setup(width, height);
    const scene = new E.Scene3D({ backgroundColor: [0.55, 0.65, 0.78, 1] });
    lights(scene);
    const camera = new E.PerspectiveCamera({ fov: 40, aspect: width / height, position: [3.2, 2.6, 5.6], target: [0, 1.4, 0] });
    const skeleton = new E.Skeleton3D({ bones: [
        { name: "hips", position: [0, 1.1, 0] },
        { name: "chest", parent: "hips", position: [0, 0.55, 0] },
        { name: "head", parent: "chest", position: [0, 0.55, 0] },
        { name: "r_upper", parent: "chest", position: [-0.42, 0.3, 0] }, { name: "r_lower", parent: "r_upper", position: [0, -0.45, 0] }, { name: "r_hand", parent: "r_lower", position: [0, -0.42, 0] },
        { name: "l_upper", parent: "chest", position: [0.42, 0.3, 0] }, { name: "l_lower", parent: "l_upper", position: [0, -0.45, 0] }, { name: "l_hand", parent: "l_lower", position: [0, -0.42, 0] },
        { name: "r_leg", parent: "hips", position: [-0.18, -0.05, 0] }, { name: "l_leg", parent: "hips", position: [0.18, -0.05, 0] },
    ] });
    const part = (bone, color, size, offset) => {
        const mesh = box(color, [1, 1, 1]);
        const m = new Float32Array([size[0], 0, 0, 0, 0, size[1], 0, 0, 0, 0, size[2], 0, offset[0], offset[1], offset[2], 1]);
        skeleton.AttachToBone(bone, mesh, m);
        scene.Add(mesh);
    };
    const body = [0.85, 0.45, 0.2, 1], limb = [0.2, 0.45, 0.8, 1], joint = [0.9, 0.85, 0.75, 1];
    part("hips", body, [0.5, 0.3, 0.3], [0, 0, 0]);
    part("chest", body, [0.7, 0.75, 0.38], [0, 0, 0]);
    part("head", joint, [0.36, 0.36, 0.36], [0, 0.18, 0]);
    part("head", [0.1, 0.1, 0.1, 1], [0.24, 0.06, 0.05], [0, 0.24, 0.18]);
    for (const side of ["r", "l"]) {
        part(side + "_upper", limb, [0.16, 0.45, 0.16], [0, -0.22, 0]);
        part(side + "_lower", limb, [0.14, 0.42, 0.14], [0, -0.21, 0]);
        part(side + "_hand", joint, [0.16, 0.16, 0.16], [0, -0.06, 0]);
        part(side + "_leg", [0.25, 0.25, 0.28, 1], [0.2, 1.0, 0.22], [0, -0.5, 0]);
    }
    const target = [0.9, 1.4, 0.7];
    const marker = new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.08), material: new E.StandardMaterial({ albedoColor: [1, 0.2, 0.3, 1], emissiveColor: [1, 0.2, 0.3], emissiveIntensity: 0.6 }), transform: new E.Transform3D({ position: target }) });
    scene.Add(marker);
    skeleton.AddConstraint({ type: "twoBone", root: "l_upper", mid: "l_lower", end: "l_hand", target, pole: [1.5, 1.2, -1.5] });
    skeleton.AddConstraint({ type: "lookAt", bone: "head", target, axis: [0, 0, 1], weight: 0.8 });
    const mixer = new E.AnimationMixer(skeleton);
    const wave = new E.AnimationClip({ name: "wave", loop: true, duration: 1.2, tracks: [
        { property: "bones/r_upper.rotation", keys: [[0, quatAxis([0, 0, 1], -2.3)], [0.6, quatAxis([0, 0, 1], -2.7)], [1.2, quatAxis([0, 0, 1], -2.3)]], interpolation: "smooth" },
        { property: "bones/r_lower.rotation", interpolation: "bezier", keys: [[0, quatAxis([0, 0, 1], -0.2)], [0.6, quatAxis([0, 0, 1], -0.9)], [1.2, quatAxis([0, 0, 1], -0.2)]] },
        { property: "bones/chest.rotation", keys: [[0, quatAxis([0, 1, 0], -0.15)], [0.6, quatAxis([0, 1, 0], 0.15)], [1.2, quatAxis([0, 1, 0], -0.15)]], interpolation: "smooth" },
    ] });
    mixer.Play(wave);
    current = { scene, camera, update: time => {
        target[0] = 0.65 + 0.2 * Math.cos(time * 2.2); target[1] = 1.45 + 0.25 * Math.sin(time * 2.2); target[2] = 0.45;
        marker.transform.SetPosition(target[0], target[1], target[2]);
        mixer.Update(time - (current.time ?? 0)); current.time = time;
        skeleton.ApplyPose();
        const hand = skeleton.BonePosition("l_hand");
        return { reach: Math.hypot(hand[0] - target[0], hand[1] - target[1], hand[2] - target[2]) };
    } };
    return true;
};

window.gltf = async (width, height, { additive = true } = {}) => {
    setup(width, height);
    const scene = new E.Scene3D({ backgroundColor: [0.16, 0.18, 0.22, 1] });
    lights(scene, false);
    const camera = new E.PerspectiveCamera({ fov: 35, aspect: width / height, position: [0.6, 1.5, 7], target: [0.6, 1.2, 0] });
    const { gltf, buffer } = await (await fetch("/fixture.json")).json();
    const bytes = Uint8Array.from(atob(buffer), c => c.charCodeAt(0));
    const parts = await E.ModelLoader.Parse(gltf, [bytes.buffer]);
    const assets = new E.AssetManager();
    assets.models.strip = parts;
    const model = E.ModelMeshFactory.FromAsset("strip");
    for (const mesh of model.meshes) { mesh.material = new E.StandardMaterial({ albedoColor: [0.95, 0.75, 0.3, 1], roughness: 0.5, doubleSided: true }); mesh.material.doubleSided = true; }
    model.AddTo(scene);
    model.animator = new E.SkeletalAnimator(model);
    const node = { model, meshes: model.meshes, root: model.transform };
    const mixer = new E.AnimationMixer(node);
    mixer.Play(E.AnimationClip.FromGltf(parts, "Act", { loop: true }));
    if (additive) {
        mixer.AddLayer("sway", { additive: true });
        mixer.Play(new E.AnimationClip({ name: "sway", loop: true, duration: 2, tracks: [{ property: "bones/Hip.rotation", interpolation: "smooth",
            keys: [[0, [0, 0, 0, 1]], [1, quatAxis([0, 0, 1], 0.5)], [2, [0, 0, 0, 1]]] }] }), { layer: "sway" });
        mixer.AddLayer("tint");
        mixer.Play(new E.AnimationClip({ name: "tint", loop: true, duration: 2, tracks: [{ property: "color", keys: [[0, [0.95, 0.75, 0.3, 1]], [1, [0.3, 0.75, 0.95, 1]], [2, [0.95, 0.75, 0.3, 1]]] }] }), { layer: "tint" });
    }
    current = { scene, camera, update: time => { mixer.Update(time - (current.time ?? 0)); current.time = time; return {}; } };
    return true;
};

window.frame = time => {
    const result = current.update(time);
    renderer.Render(current.scene, current.camera);
    const gl = renderer.gl;
    return { ...result, error: gl.getError(), warnings: [...(renderer.warnings ?? [])] };
};
window.ready = true;
</script>`;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".glsl": "text/plain" };
const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/") { response.writeHead(200, { "content-type": "text/html" }); response.end(PAGE); return; }
    if (path === "/fixture.json") { response.writeHead(200, { "content-type": "application/json" }); response.end(FIXTURE); return; }
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) { response.writeHead(403); response.end(); return; }
    try {
        const body = await readFile(file);
        response.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
        response.end(body);
    } catch { response.writeHead(404); response.end(); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));

let failed = false;
const gate = (name, pass, detail) => { if (!pass) failed = true; console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: SCALE });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready === true);
    if (OUT) await mkdir(OUT, { recursive: true });
    const shot = async name => {
        const png = await page.locator("#view").screenshot();
        if (OUT) await writeFile(join(OUT, `${name}.png`), png);
        return png;
    };
    const differ = (a, b) => Buffer.compare(a, b) !== 0;

    console.log("1. 3D skeleton: keyframed bones, two-bone IK, look-at, sockets");
    await page.evaluate(([w, h]) => window.robot(w, h), [WIDTH, HEIGHT]);
    const robot = [];
    let worst = 0, glErrors = 0;
    for (const [index, time] of [0, 0.3, 0.6, 0.9].entries()) {
        const r = await page.evaluate(t => window.frame(t), time);
        worst = Math.max(worst, r.reach);
        glErrors += r.error ? 1 : 0;
        robot.push(await shot(`robot-${index}`));
    }
    gate("IK reach", worst <= 0.01, `worst hand-to-target distance ${(worst * 100).toFixed(2)} cm`);
    gate("animated", differ(robot[0], robot[1]) && differ(robot[1], robot[2]), "consecutive frames differ");

    console.log("2. glTF clip + additive keyframe layer + colour clip in one mixer");
    await page.evaluate(([w, h]) => window.gltf(w, h, { additive: false }), [WIDTH, HEIGHT]);
    await page.evaluate(t => window.frame(t), 0.5);
    const alone = await shot("gltf-only-0.5");
    await page.evaluate(([w, h]) => window.gltf(w, h), [WIDTH, HEIGHT]);
    const mix = [];
    for (const [index, time] of [0, 0.5, 1.0, 1.5].entries()) {
        const r = await page.evaluate(t => window.frame(t), time);
        glErrors += r.error ? 1 : 0;
        mix.push(await shot(`gltf-mix-${index}`));
    }
    gate("glTF animated", differ(mix[0], mix[1]) && differ(mix[1], mix[2]), "consecutive frames differ");
    gate("keyframe layers change the glTF pose", differ(alone, mix[1]), "glTF alone vs glTF + additive + colour at 0.5 s");
    gate("GL errors", glErrors === 0, `${glErrors}`);
    gate("page errors", errors.length === 0, errors.length ? errors.slice(0, 3).join(" | ") : "none");
    if (OUT) console.log(`  screenshots (×${SCALE}) in ${OUT}`);
} finally {
    await browser.close();
    server.close();
}
process.exit(failed ? 1 : 0);
