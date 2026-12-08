// Program lifecycle: a renderer never draws with a deleted program. Programs are shared per WebGL
// context (ContextPrograms), so a tool, a preview or another renderer on the same context can delete
// one this renderer still has cached; the browser then reports "location is not from the associated
// program" for every uniform and "no valid shader program in use" for the draw.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, Mesh, InstancedMesh, PrimitiveMesh, StandardMaterial, UnlitMaterial, ShaderMaterial, ShaderAsset,
    DirectionalLight, Environment, ENVIRONMENT_SCHEMA,
} from "../src/3d/index.js";
import { ValidatingGL } from "./support/ValidatingGL.mjs";

const canvasFor = gl => ({ width: 320, height: 180, clientWidth: 0, clientHeight: 0, getContext: () => gl });
const asset = (name, tint) => new ShaderAsset({
    format: "gameforge.shader", version: 1, name, domain: "surface", properties: [],
    glsl: { fragment: `#version 300 es\nprecision highp float;\n#include <gf_surface>\nvoid main() {\n    GFSurface s = gfDefaultSurface();\n    s.albedo = vec3(${tint});\n    gfWriteSurface(s);\n}` },
});
const LAYERED = Object.freeze({
    schema: ENVIRONMENT_SCHEMA, name: "lifecycle", time: { mode: "fixed", phase: 0.4 },
    sky: { type: "procedural", zenith: "#3d6fb6", horizon: "#e8d2a8", sun: { azimuth: 120, maxElevation: 55 }, bodies: [{ type: "sun", id: "sun", size: 2 }, { type: "stars", id: "stars" }] },
    atmosphere: { wind: { direction: [1, 0], strength: 0.5 }, layers: [{ type: "clouds", id: "clouds", coverage: 0.5 }] },
    distant: { layers: [{ type: "parallax", id: "hills", height: 6, color: "#5b6e57" }] },
    grading: { tint: "#fff0dc", contrast: 1.1, saturation: 1.2 },
});

/** A scene with every program kind: standard, unlit, wind + alpha-test variant, instanced, a ShaderMaterial, sky layers and grading. */
function stage(shaderAsset = asset("A", "0.8, 0.2, 0.2")) {
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.5, -1, -0.3], castShadow: true }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(), material: new StandardMaterial() }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(), material: new UnlitMaterial({ color: [1, 1, 1, 1] }) }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(1, 1), material: new StandardMaterial({ wind: true, alphaTest: 0.5 }) }));
    const instanced = new InstancedMesh({ geometry: PrimitiveMesh.Cube(), material: new StandardMaterial(), count: 3 });
    scene.Add(instanced);
    const shaded = new Mesh({ geometry: PrimitiveMesh.Sphere?.() ?? PrimitiveMesh.Cube(), material: new ShaderMaterial({ shader: shaderAsset }) });
    scene.Add(shaded);
    const environment = new Environment({ profile: structuredClone(LAYERED) }).Attach(scene);
    const camera = new PerspectiveCamera({ position: [4, 3, 5], target: [0, 0, 0] });
    return { scene, camera, environment, shaded };
}

const clean = (gl, what) => assert.deepEqual(gl.errors.splice(0), [], what);

test("the validating stand-in reports what the browser reports", () => {
    const gl = ValidatingGL();
    const renderer = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    const { scene, camera } = stage();
    renderer.Render(scene, camera);
    clean(gl, "a normal frame has no WebGL errors");
    // Reproduces the owner's console: a cached program deleted outside the renderer (no self-healing).
    const shader = renderer.standardShader;
    shader.Dispose();
    const warnings = [], warn = console.warn;
    console.warn = message => warnings.push(String(message));
    try { shader.Use(); shader.Use(); } finally { console.warn = warn; }
    assert.equal(warnings.length, 1, "a deleted program in use is reported once, by name");
    assert.match(warnings[0], /Shader "StandardShader": Use\(\) after Dispose\(\)/);
    gl.uniform1f(shader.uniforms.values().next().value, 1);
    gl.drawElements();
    assert.match(gl.errors.join("\n"), /location is not from the associated program[\s\S]*drawElements: no valid shader program in use/);
});

test("ShaderMaterial programs deleted by a tool (the editor's Live Preview) are compiled again, not drawn deleted", () => {
    const gl = ValidatingGL();
    const renderer = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    const { scene, camera } = stage();
    renderer.Render(scene, camera);
    clean(gl, "first frame");
    // What GameForgeJsEditor's GraphPreview.releasePrograms did: dispose shared entries it did not recognise.
    for (const entry of renderer.materialPrograms.values()) entry.shader?.Dispose();
    renderer.Render(scene, camera);
    clean(gl, "the frame after the shared ShaderMaterial, sky and grading programs were deleted");
    renderer.Render(scene, camera);
    clean(gl, "and the next one");
});

test("built-in and variant programs deleted under a renderer are compiled again", () => {
    const gl = ValidatingGL();
    const renderer = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    const { scene, camera } = stage();
    renderer.Render(scene, camera);
    clean(gl, "first frame");
    for (const entry of renderer.variantPrograms.values()) entry.shader?.Dispose();
    for (const shader of renderer.builtinPrograms.values()) shader.Dispose();
    renderer.Render(scene, camera);
    clean(gl, "built-ins and variants (GF_INSTANCED, GF_WIND | GF_ALPHA_TEST) deleted");
    // A second renderer on the same context (a level change, or an editor view) after a tool deleted the shared base program.
    renderer.standardShader.Dispose();
    renderer.Dispose();
    const next = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    next.Render(scene, camera);
    clean(gl, "a new renderer on the context never takes a deleted program from the shared cache");
});

test("quality changes, renderer swaps and ReleaseContext keep every frame free of WebGL errors", () => {
    const gl = ValidatingGL();
    let renderer = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    const { scene, camera, environment } = stage();
    for (const quality of [3, 0, 1, 2, 3]) {
        environment.SetQuality?.(quality);
        renderer.Render(scene, camera);
        clean(gl, `quality ${quality}`);
    }
    renderer.Dispose();
    assert.equal(WebGL3DRenderer.ReleaseContext(gl), true);
    renderer = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    renderer.Render(scene, camera);
    clean(gl, "after ReleaseContext, a new renderer on the same context compiles fresh programs");
    // Two renderers on one context, one disposed: the other keeps drawing.
    const other = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    other.Render(scene, camera);
    other.Dispose();
    renderer.Render(scene, camera);
    clean(gl, "a sibling renderer's Dispose leaves the shared programs alone");
});

test("ReleaseMaterialPrograms drops other ShaderMaterial programs, keeps the given assets' and the next frame is clean", () => {
    const gl = ValidatingGL();
    const renderer = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    const first = asset("A", "0.8, 0.2, 0.2");
    const { scene, camera, shaded } = stage(first);
    renderer.Render(scene, camera);
    const second = asset("A", "0.2, 0.8, 0.2"); // the next revision of the same graph
    shaded.material = new ShaderMaterial({ shader: second });
    renderer.Render(scene, camera);
    assert.equal(renderer.ShaderAssetError(second), null);
    const compiled = gl.programsCreated;
    const released = renderer.ReleaseMaterialPrograms({ keep: [second] });
    assert.ok(released >= 1, "the earlier revision's program is deleted");
    renderer.Render(scene, camera);
    clean(gl, "the kept asset draws with its program");
    assert.equal(gl.programsCreated, compiled, "kept programs, sky and grading are not compiled again");
    shaded.material = new ShaderMaterial({ shader: first });
    renderer.Render(scene, camera);
    clean(gl, "a released revision drawn again compiles again");
    assert.equal(gl.programsCreated, compiled + 1);
});

test("ShaderAssetError reports a program that does not compile", () => {
    const gl = ValidatingGL();
    const failing = new Proxy(gl, { get: (target, key) => key === "getShaderParameter" ? (_, name) => name !== "COMPILE_STATUS" : key === "getShaderInfoLog" ? () => "ERROR: 0:3: syntax error" : target[key] });
    const renderer = new WebGL3DRenderer(canvasFor(gl), { assets: null });
    const broken = asset("Broken", "1.0");
    renderer.gl = failing;
    const original = console.error; console.error = () => {};
    try { assert.match(renderer.ShaderAssetError(broken), /syntax error/); } finally { console.error = original; renderer.gl = gl; }
});
