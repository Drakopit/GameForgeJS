// Opt-in pass-level profiling of WebGL3DRenderer: per-pass counters that add up to the aggregate
// stats, CPU phases, scoped GPU timer queries and the resource ledger (recording WebGL2 stand-in).
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, OrthographicCamera, Mesh, InstancedMesh, PrimitiveMesh, StandardMaterial,
    DirectionalLight, AmbientLight, Transform3D, ColorGrading,
} from "../src/3d/index.js";
import { RenderProfiler, ResourceLedger, GPU_SCOPES } from "../src/3d/Render3D/Renderer/RenderProfiler.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

/** RecordingGL plus a fake EXT_disjoint_timer_query_webgl2 (every query result is ready, 1 ms each). */
function TimerGL({ timer = true } = {}) {
    const gl = RecordingGL();
    const log = { extensions: [], queries: [], begun: 0, ended: 0, open: 0, nested: 0, disjoint: false };
    const ext = { TIME_ELAPSED_EXT: "TIME_ELAPSED_EXT", GPU_DISJOINT_EXT: "GPU_DISJOINT_EXT" };
    return new Proxy(gl, {
        get(target, key) {
            if (key === "log") return log;
            if (key === "getExtension") return name => { log.extensions.push(name); return timer && name === "EXT_disjoint_timer_query_webgl2" ? ext : null; };
            if (key === "createQuery") return () => { const query = { query: log.queries.length }; log.queries.push(query); return query; };
            if (key === "beginQuery") return () => { log.begun++; if (log.open++) log.nested++; };
            if (key === "endQuery") return () => { log.ended++; log.open--; };
            if (key === "getQueryParameter") return (_, name) => name === "QUERY_RESULT_AVAILABLE" ? true : 1e6;
            if (key === "getParameter") return name => name === "GPU_DISJOINT_EXT" ? log.disjoint : null;
            return target[key];
        },
        set(target, key, value) { target[key] = value; return true; },
        deleteProperty(target, key) { delete target[key]; return true; },
        has(target, key) { return key in target; },
    });
}

function setup({ gl = RecordingGL(), profiling, reflection = false, grading = false } = {}) {
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, aa: null }); // #113: the pre-FXAA-default frames
    if (profiling) renderer.EnableProfiling(profiling === true ? {} : profiling);
    const scene = new Scene3D({ planarReflection: reflection ? { height: -0.5 } : null });
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true, shadowMapSize: 1024, shadowDistance: 28 }));
    scene.Add(new AmbientLight());
    if (grading) scene.grading = new ColorGrading({ contrast: 1.1 });
    const cube = PrimitiveMesh.Cube(1);
    const material = new StandardMaterial();
    for (let x = -12; x <= 12; x += 3) for (let z = -12; z <= 12; z += 3) scene.Add(new Mesh({ geometry: cube, material, transform: new Transform3D({ position: [x, 0, z] }) }));
    const swarm = new InstancedMesh({ geometry: PrimitiveMesh.Sphere(0.3), material, capacity: 8 });
    for (let i = 0; i < 5; i++) swarm.SetTransformAt(swarm.Add(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i, 1, 0, 1])), { position: [i, 1, 0] });
    scene.Add(swarm);
    const camera = new OrthographicCamera({ position: [20, 14, 20], target: [0, 0, 0], viewHeight: 10, far: 100 });
    return { gl, renderer, scene, camera };
}

test("profiling is off by default: same stats fields, no extension lookup, no queries, no wrapped context", () => {
    const gl = TimerGL();
    const { renderer, scene, camera } = setup({ gl });
    renderer.Render(scene, camera);
    assert.equal(renderer.profiler, null);
    assert.deepEqual(Object.keys(renderer.stats), ["visible", "culled", "triangles", "instances", "drawCalls", "sky", "shadowCasters", "shadowCulled", "grading"]);
    assert.deepEqual(gl.log.extensions.filter(name => name.includes("timer")), []);
    assert.equal(gl.log.queries.length, 0);
    assert.equal(gl.log.begun, 0);
    assert.equal(Object.hasOwn(gl, "createBuffer"), false, "no ledger hooks on the context");
    assert.equal(ResourceLedger.Of(gl), null);
});

test("profiling does not change what is drawn", () => {
    const plain = setup({ reflection: true, grading: true });
    const profiled = setup({ reflection: true, grading: true, profiling: { gpu: true, ledger: true } });
    for (const { renderer, scene, camera } of [plain, profiled]) { renderer.Render(scene, camera); renderer.Render(scene, camera); }
    const calls = gl => gl.draws.map(draw => draw.call);
    assert.deepEqual(calls(profiled.gl), calls(plain.gl));
    const { passes, ...aggregate } = profiled.renderer.stats;
    assert.ok(passes);
    assert.deepEqual(aggregate, plain.renderer.stats);
});

test("pass counters: color, shadow and reflection draws add up to the aggregate drawCalls", () => {
    const { renderer, scene, camera } = setup({ reflection: true, grading: true, profiling: true });
    renderer.Render(scene, camera);
    const { stats } = renderer;
    const { color, shadow, reflection, sky, post, grading } = stats.passes;
    assert.ok(color.drawCalls > 0 && shadow.drawCalls > 0 && reflection.drawCalls > 0);
    assert.equal(color.drawCalls + shadow.drawCalls + reflection.drawCalls, stats.drawCalls);
    assert.equal(color.drawCalls, stats.visible);
    assert.equal(shadow.drawCalls, stats.shadowCasters);
    assert.equal(color.triangles, stats.triangles, "main pass triangles, instances included");
    assert.equal(sky.drawCalls, stats.sky);
    assert.equal(post.drawCalls, 0);
    assert.deepEqual(grading, { drawCalls: 1, triangles: 1, vertices: 3 });
    assert.equal(color.vertices, color.triangles * 3);
    // Counters are per frame, not cumulative.
    renderer.Render(scene, camera);
    assert.equal(stats.passes.color.drawCalls + stats.passes.shadow.drawCalls + stats.passes.reflection.drawCalls, stats.drawCalls);
});

test("pass counters split instanced draws by copies and leave the shadow pass empty without a shadow light", () => {
    const { renderer, scene, camera } = setup({ profiling: { passes: true, cpu: false } });
    scene.Remove(scene.GetLights().find(light => light.type === "directional"));
    renderer.Render(scene, camera);
    assert.equal(renderer.stats.passes.shadow.drawCalls, 0);
    assert.equal(renderer.stats.passes.color.drawCalls, renderer.stats.drawCalls);
    assert.equal(renderer.stats.passes.color.triangles, renderer.stats.triangles);
    assert.equal(renderer.profiler.cpu, null);
});

test("CPU phases are measured per frame; caller phases such as pose are kept", () => {
    const { renderer, scene, camera } = setup({ profiling: true });
    const profiler = renderer.profiler;
    profiler.BeginCpu("pose");
    profiler.EndCpu("pose");
    renderer.Render(scene, camera);
    const { cpu } = profiler.Snapshot();
    for (const phase of ["scene", "shadow", "color", "render", "pose"]) assert.equal(typeof cpu[phase], "number", phase);
    assert.ok(cpu.render >= cpu.scene + cpu.shadow + cpu.color - 1e-6);
});

test("GPU timer queries: one scope per pass that runs, never nested, published after Poll", () => {
    const gl = TimerGL();
    const { renderer, scene, camera } = setup({ gl, grading: true, profiling: { gpu: true } });
    const profiler = renderer.profiler;
    assert.equal(profiler.gpu.supported, true);
    assert.deepEqual(profiler.gpu.scopes, [...GPU_SCOPES]);
    renderer.Render(scene, camera);
    assert.equal(gl.log.nested, 0);
    assert.equal(gl.log.begun, 3, "shadow, color and grading (no reflection or post this frame)");
    assert.equal(gl.log.begun, gl.log.ended);
    assert.equal(profiler.gpu.passes, null, "results arrive later");
    assert.equal(profiler.Poll(), true);
    assert.deepEqual(profiler.gpu.passes, { shadow: 1, color: 1, grading: 1 });
    assert.equal(profiler.gpu.frame, 1);
    renderer.Render(scene, camera);
    renderer.Render(scene, camera);
    assert.ok(gl.log.queries.length <= 3, "queries are pooled");
    gl.log.disjoint = true;
    profiler.Poll();
    assert.equal(profiler.gpu.disjoint, 1, "a disjoint event discards the frame");
    renderer.Dispose();
});

test("GPU timing asked for but unavailable: reported unsupported, no queries", () => {
    const gl = TimerGL({ timer: false });
    const { renderer, scene, camera } = setup({ gl, profiling: { gpu: true } });
    renderer.Render(scene, camera);
    assert.equal(renderer.profiler.gpu.supported, false);
    assert.equal(gl.log.queries.length, 0);
    assert.equal(renderer.profiler.Snapshot().gpu.requested, true);
});

test("resource ledger: counts and bytes of buffers and textures, current totals and peak", () => {
    const { gl, renderer, scene, camera } = setup({ profiling: { ledger: true } });
    const ledger = renderer.profiler.ledger;
    assert.equal(ledger.textures.created, 0, "resources created before profiling are not tracked");
    renderer.Render(scene, camera);
    // Cube and sphere: position, normal, uv, tangent and index buffers each; instance matrices and colours.
    assert.equal(ledger.buffers.created, 12);
    assert.equal(ledger.buffers.live, 12);
    const cube = PrimitiveMesh.Cube(1);
    const sphere = PrimitiveMesh.Sphere(0.3);
    const geometryBytes = g => [g.positions, g.normals, g.uvs, g.tangents, g.indices].reduce((sum, data) => sum + data.byteLength, 0);
    for (const g of [cube, sphere]) { g.EnsureNormals(); g.EnsureUvs(); g.EnsureTangents(); }
    assert.equal(ledger.buffers.bytes, geometryBytes(cube) + geometryBytes(sphere) + 8 * 16 * 4 + 8 * 4 * 4);
    assert.equal(ledger.textures.created, 1, "the shadow map");
    assert.equal(ledger.textures.bytes, 1024 * 1024 * 4);
    assert.equal(ledger.total.bytes, ledger.buffers.bytes + ledger.textures.bytes + ledger.renderbuffers.bytes);
    const peak = ledger.total.peakBytes;
    assert.equal(peak, ledger.total.bytes);
    renderer.Render(scene, camera);
    assert.equal(ledger.buffers.created, 12, "nothing new on the second frame");
    renderer.Dispose();
    assert.equal(ledger.buffers.live, 0);
    assert.equal(ledger.buffers.deleted, 12);
    assert.equal(ledger.textures.live, 0);
    assert.equal(ledger.total.bytes, 0);
    assert.equal(ledger.total.peakBytes, peak, "the peak survives");
    assert.equal(Object.hasOwn(gl, "createBuffer"), false, "the hooks are removed with the last profiler");
    assert.equal(renderer.profiler, null);
});

test("resource ledger: resized and multisampled render targets, upload bytes per frame", () => {
    const gl = RecordingGL();
    const ledger = ResourceLedger.Attach(gl);
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 64, 32, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    assert.equal(ledger.textures.bytes, 64 * 32 * 4);
    assert.equal(ledger.uploadBytes, 0, "an allocation without data uploads nothing");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    assert.equal(ledger.textures.bytes, 16 * 16 * 4, "a resize replaces the level");
    assert.equal(ledger.textures.peakBytes, 64 * 32 * 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, 8, gl.RGBA, gl.FLOAT, new Float32Array(4 * 8 * 4));
    assert.equal(ledger.uploadBytes, 4 * 8 * 16);
    const renderbuffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.DEPTH_COMPONENT24, 10, 10);
    assert.equal(ledger.renderbuffers.bytes, 4 * 10 * 10 * 4);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, 256, gl.DYNAMIC_DRAW);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(10));
    assert.equal(ledger.buffers.bytes, 256);
    ledger.BeginFrame();
    assert.equal(ledger.lastFrameUploadBytes, 4 * 8 * 16 + 40);
    assert.equal(ledger.uploadBytes, 0);
    gl.deleteRenderbuffer(renderbuffer);
    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    assert.deepEqual(ledger.total, { bytes: 0, peakBytes: 64 * 32 * 4 }, "the first allocation was the largest total");
    ledger.Detach();
    assert.equal(ResourceLedger.Of(gl), null);
});

test("EnableProfiling / DisableProfiling at run time, and a standalone profiler snapshot", () => {
    const { renderer, scene, camera } = setup();
    const profiler = renderer.EnableProfiling({ cpu: false });
    assert.ok(profiler instanceof RenderProfiler);
    renderer.Render(scene, camera);
    assert.equal(renderer.stats.passes.color.drawCalls, renderer.stats.visible);
    const snapshot = profiler.Snapshot();
    assert.equal(snapshot.frame, 1);
    assert.equal(snapshot.ledger, null);
    assert.equal(snapshot.gpu.supported, false);
    renderer.DisableProfiling();
    assert.equal("passes" in renderer.stats, false);
    renderer.Render(scene, camera);
    assert.equal(renderer.profiler, null);
});
