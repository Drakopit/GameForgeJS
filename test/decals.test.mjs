// AAA-06 (projected box decals): the component schema and Decal3D, the CPU twins (projection, fades,
// layers, order), the GLSL (GF_DECALS edits, pre-pass and box programs), the renderer passes and the
// default path: a scene without decals (or with none that draws) issues the GL calls of master
// (hashes of fixtures/reflection-scene.mjs recorded on master 9c3d971, as in reflections.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as E from "../src/3d/index.js";
import { SceneDocument } from "../src/core/index.js";
import { DecalFade, DecalAngleCosines, SortDecals } from "../src/3d/Render3D/Decal/Decal3D.js";
import { DecalFragment, DECAL_FRAGMENT, DECAL_PREPASS_FRAGMENT, DECAL_VERTEX, DECAL_GLSL } from "../src/3d/Render3D/Shader/DecalVariant.js";
import { PbrFragment, WetFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";
import { SplatFragment } from "../src/3d/Render3D/Shader/SplatVariant.js";
import { SsrGbufferFragment } from "../src/3d/Render3D/Shader/ReflectionVariant.js";
import { NODE_COMPONENT_SCHEMAS } from "../src/3d/NodeComponents.js";
import { GPU_SCOPES, RENDER_PASSES } from "../src/3d/Render3D/Renderer/RenderProfiler.js";
import { LoggingGL, MODES, ReflectionScene } from "./fixtures/reflection-scene.mjs";

const hash = lines => createHash("sha256").update(lines.join("\n")).digest("hex");
const near = (actual, expected, epsilon = 1e-6, message = "") => assert.ok(Math.abs(actual - expected) <= epsilon, `${message} ${actual} != ${expected}`);

/** Two frames of ReflectionScene per mode, recorded on master 9c3d971 (as reflections.test.mjs). */
const MASTER = Object.freeze({
    ldr: { calls: 2110, hash: "9857113e26df8595350c68e1c9f9db5bbc25ed4308d22ba9196d19f70ef481d0" },
    hdrBloomFxaa: { calls: 2556, hash: "ec639e092ede0b423c8d9a5a9e3ec511f6dba2ec025c131afe7a4af3c11585cf" },
    msaa: { calls: 2024, hash: "b77e8505731e89a137ac111138559e63f1b42722ca1c1f8e501f46b78cac0bf8" },
    ao: { calls: 2612, hash: "117915213a001405e8eaa2c7445c07e4134eccf81268629e903fb4dcd6488dcc" },
    volumetric: { calls: 2371, hash: "eb35655e611052f5938754a12759f562a10c340d5bddbe37725bdf439c9ce75d" },
});

const lit = SourceOf("standard");
function SourceOf(name) {
    const fragment = E.BuiltinShaders[name].fragment;
    return fragment;
}

test("off: no decals, or decals that draw nothing (disabled, transparent, out of view, no receiver in their layers) issue the GL calls of master", () => {
    const variants = {
        none: () => {},
        disabled: scene => scene.Add(new E.Decal3D({ position: [0, 0, 0], size: [4, 1, 4], enabled: false })),
        transparent: scene => scene.Add(new E.Decal3D({ position: [0, 0, 0], size: [4, 1, 4], opacity: 0 })),
        outOfView: scene => scene.Add(new E.Decal3D({ position: [0, 0, 60], size: [2, 1, 2] })),
        noReceiver: scene => scene.Add(new E.Decal3D({ position: [0, 0, 0], size: [4, 1, 4], layerMask: 128 })),
    };
    for (const [mode, options] of Object.entries(MODES)) {
        for (const [name, add] of Object.entries(variants)) {
            const { gl, render, renderer, scene } = ReflectionScene(E, { options });
            add(scene);
            render(2);
            const stats = renderer.stats.decals;
            renderer.Dispose();
            if (name === "none") assert.equal(stats, undefined);
            else assert.equal(scene.decals.length, 1);
            if (name === "disabled" || name === "transparent") assert.equal(stats.decals, 0, name);
            // Out of view / no receiver: culled before any GL work, so even the target is never made.
            assert.deepEqual({ calls: gl.log.length, hash: hash(gl.log) }, MASTER[mode], `${mode}, ${name}`);
            assert.equal(gl.log.some(line => /uDecal|GF_DECALS|TEXTURE_2D_ARRAY/.test(line)), false, `${mode}, ${name}`);
        }
    }
});

test("Decal3D: schema fields (editor inspector), Resolve, node component, Fields(), defaults match the constructor", () => {
    assert.equal(NODE_COMPONENT_SCHEMAS.Decal, E.Decal3D.schema);
    assert.equal(E.Decal3D.Fields(), E.DECAL_FIELDS);
    assert.equal(E.DECAL_COMPONENT, "Decal");
    const keys = E.DECAL_FIELDS.map(field => field.key);
    assert.deepEqual(keys, ["enabled", "size", "albedoMap", "normalMap", "ormMap", "color", "opacity", "albedoBlend", "normalBlend", "flatten", "surfaceBlend",
        "normalScale", "roughness", "metallic", "emissive", "angleFade", "edgeFade", "depthFade", "order", "layerMask", "uvOffset", "uvScale"]);
    for (const field of E.DECAL_FIELDS) assert.ok(field.description, field.key);
    const decal = new E.Decal3D();
    for (const field of E.DECAL_FIELDS) {
        if (field.type === "image") assert.equal(decal[field.key], null, field.key);
        else assert.deepEqual(decal[field.key], structuredClone(field.default), field.key);
    }
    const resolved = E.Decal3D.Resolve({ opacity: 3, order: 2.6, layerMask: 300, angleFade: [10], bogus: 1 });
    assert.equal(resolved.opacity, 1);
    assert.equal(resolved.order, 3);
    assert.equal(resolved.layerMask, 255);
    assert.deepEqual(resolved.angleFade, [40, 60]);
    assert.equal(resolved.bogus, 1);
    assert.throws(() => new E.Decal3D({ size: [1, 0, 1] }), RangeError);
    // Scene3D keeps decals apart from the meshes.
    const scene = new E.Scene3D();
    scene.Add(decal);
    assert.deepEqual(scene.decals, [decal]);
    assert.equal(scene.objects.length, 0);
    scene.Remove(decal);
    assert.deepEqual(scene.decals, []);
});

test("Decal3D CPU twin: projection along −Y, UV axes, atlas tile, rotation and scale; outside the box is null", () => {
    const decal = new E.Decal3D({ position: [2, 0, -1], size: [4, 1, 2] });
    // Centre, +X edge and +Z / −Z: u runs along +X, v along −Z.
    assert.deepEqual(decal.Sample([2, 0, -1], [0, 1, 0]).uv, [0.5, 0.5]);
    const right = decal.Sample([3.9, 0, -1], [0, 1, 0]);
    near(right.uv[0], 0.975); near(right.uv[1], 0.5);
    const back = decal.Sample([2, 0, -1.9], [0, 1, 0]);
    near(back.uv[1], 0.95);
    assert.equal(decal.Sample([4.1, 0, -1], [0, 1, 0]), null);
    assert.equal(decal.Sample([2, 0.6, -1], [0, 1, 0]), null);
    // Atlas tile.
    const atlas = new E.Decal3D({ size: [2, 1, 2], uvOffset: [0.5, 0.25], uvScale: [0.5, 0.25] });
    const uv = atlas.Sample([0.5, 0, 0], [0, 1, 0]).uv;
    near(uv[0], 0.5 + 0.75 * 0.5); near(uv[1], 0.25 + 0.5 * 0.25);
    // Rotated 90° about Y: local +X is world −Z.
    const turned = new E.Decal3D({ rotation: [0, Math.PI / 2, 0], size: [2, 1, 1] });
    near(turned.Sample([0, 0, -0.9], [0, 1, 0]).uv[0], 0.95);
    // Projecting on a wall: rotated −90° about X, the projection axis (+Y of the box) is world +Z.
    const wall = new E.Decal3D({ rotation: [Math.PI / 2, 0, 0], size: [2, 1, 2] });
    assert.equal(wall.Sample([0, 0, 0], [0, 0, 1]).fade, 1);
    assert.equal(wall.Sample([0, 0, 0], [0, 1, 0]).fade, 0);
    // Bounding sphere.
    const sphere = new E.Decal3D({ position: [1, 2, 3], size: [2, 2, 2], scale: [2, 2, 2] }).Sphere();
    near(sphere[3], Math.sqrt(12)); assert.deepEqual(sphere.slice(0, 3), [1, 2, 3]);
});

test("fades: angle (cosines, full to the start, none past the end), edges, depth", () => {
    const [start, end] = DecalAngleCosines([40, 60]);
    near(start, Math.cos(40 * Math.PI / 180)); near(end, 0.5);
    assert.deepEqual(DecalAngleCosines([60, 60]).map(value => Math.round(value * 1e6) / 1e6), [Math.round(Math.cos(59.5 * Math.PI / 180) * 1e6) / 1e6, 0.5]);
    const at = degrees => DecalFade(Math.cos(degrees * Math.PI / 180), [0, 0, 0], [40, 60], 0, 0);
    assert.equal(at(0), 1); assert.equal(at(40), 1); assert.equal(at(60), 0); assert.equal(at(89), 0);
    assert.ok(at(50) > 0.2 && at(50) < 0.8);
    assert.equal(DecalFade(-1, [0, 0, 0], [40, 60], 0, 0), 0, "faces turned away");
    near(DecalFade(1, [0.49, 0, 0], [40, 60], 0.2, 0), smoothstep(0, 0.1, 0.01));
    near(DecalFade(1, [0, 0.45, 0], [40, 60], 0, 0.2), smoothstep(0, 0.1, 0.05));
    assert.equal(DecalFade(1, [0.3, 0.3, 0.3], [40, 60], 0, 0), 1);
    function smoothstep(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
});

test("layers: auto (static lit 1, skinned / foliage / water / transparent / unlit / shader 0), explicit bits; SortDecals by order, stable", () => {
    const standard = new E.StandardMaterial();
    assert.equal(E.DecalLayersOf(new E.Mesh({ material: standard })), 1);
    assert.equal(E.DecalLayersOf(Object.assign(new E.Mesh({ material: standard }), { skin: {} })), 0);
    assert.equal(E.DecalLayersOf(Object.assign(new E.Mesh({ material: standard }), { skin: {}, decalLayers: 2 })), 2);
    assert.equal(E.DecalLayersOf(new E.Mesh({ material: standard, decalLayers: 0 })), 0);
    assert.equal(E.DecalLayersOf(new E.Mesh({ material: standard, decalLayers: 0x1ff })), 255);
    assert.equal(E.DecalLayersOf(new E.Mesh({ material: new E.StandardMaterial({ transparent: true }), decalLayers: 1 })), 0);
    assert.equal(E.DecalLayersOf(new E.Mesh({ material: new E.UnlitMaterial() })), 0);
    assert.equal(E.DecalLayersOf(new E.Mesh({ material: new E.FoliageMaterial() })), 0);
    assert.equal(E.DecalLayersOf(new E.Mesh({ material: new E.WaterMaterial() })), 0);
    const a = new E.Decal3D({ order: 2, name: "a" }), b = new E.Decal3D({ order: -1, name: "b" }), c = new E.Decal3D({ order: 2, name: "c" });
    const off = new E.Decal3D({ enabled: false }), masked = new E.Decal3D({ layerMask: 0 }), nothing = new E.Decal3D({ albedoBlend: 0, surfaceBlend: 0 });
    assert.deepEqual(SortDecals([a, off, b, masked, c, nothing]).map(decal => decal.name), ["b", "a", "c"]);
    assert.equal(SortDecals([new E.Decal3D({ albedoBlend: 0, surfaceBlend: 0, flatten: 1 })]).length, 1);
});

test("GLSL: GF_DECALS edits every lit form (legacy, PBR, IBL, wet, splat) before the wet response and GF_SSR_GBUFFER; overrides without the edit points get null", () => {
    const forms = {
        legacy: lit,
        pbr: PbrFragment(lit),
        ibl: IblFragment(PbrFragment(lit)),
        wet: WetFragment(IblFragment(PbrFragment(lit))),
        splat: SplatFragment(lit),
    };
    for (const [name, source] of Object.entries(forms)) {
        assert.ok(source, name);
        const decal = DecalFragment(source);
        assert.ok(decal, name);
        assert.ok(decal.includes("uniform highp sampler2DArray uDecalBuffer;"), name);
        const apply = decal.indexOf("gfApplyDecals(baseColor.rgb, normal, roughness, metallic, gfDecalEmissive);");
        assert.ok(apply > decal.indexOf("applySurface(baseColor.rgb,normal,roughness);\n"), name);
        if (name === "wet") assert.ok(apply < decal.indexOf("gfWetSurface(baseColor.rgb"), "decals before the wet film");
        assert.ok(decal.includes("    emissive += gfDecalEmissive;\n    outColor = vec4(gfFog(litColor + emissive"), name);
        assert.equal(DecalFragment(decal), null, `${name}: once`);
        // GF_SSR_GBUFFER writes after the decals.
        const gbuffer = SsrGbufferFragment(decal);
        assert.ok(gbuffer.indexOf("gfSsrEncodeNormal(normalize(normal))") > gbuffer.indexOf("gfApplyDecals(baseColor"), name);
    }
    assert.equal(DecalFragment("#version 300 es\nvoid main() {\n}"), null);
    assert.ok(DECAL_GLSL.includes("uDecalScale"));
    // Uniform names keep to the uDecal* prefix (gf_lights owns uAmbient* / uShadow*).
    for (const source of [DECAL_FRAGMENT, DECAL_VERTEX, DECAL_PREPASS_FRAGMENT, DECAL_GLSL]) {
        for (const [, name] of source.matchAll(/uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?\w+\s+(\w+)/g)) {
            assert.ok(/^uDecal/.test(name) || ["uAlbedoMap", "uHasAlbedoMap", "uAlbedoColor", "uUvScale", "uAlphaTest"].includes(name), name);
        }
    }
    // The box: 36 indices, 12 triangles, counter-clockwise seen from outside.
    const indices = /int\[36\]\(([^)]*)\)/.exec(DECAL_VERTEX)[1].split(",").map(Number);
    assert.equal(indices.length, 36);
    const corner = i => [i & 1, (i >> 1) & 1, (i >> 2) & 1].map(value => value - 0.5);
    for (let t = 0; t < 36; t += 3) {
        const [a, b, c] = indices.slice(t, t + 3).map(corner);
        const u = b.map((v, i) => v - a[i]), v = c.map((w, i) => w - a[i]);
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const centre = [0, 1, 2].map(i => (a[i] + b[i] + c[i]) / 3);
        assert.ok(n[0] * centre[0] + n[1] * centre[1] + n[2] * centre[2] > 0, `triangle ${t / 3} faces out`);
    }
});

test("on: pre-pass, box pass and GF_DECALS programs; stats; the decal buffer at its own unit; receivers only; profiler pass", () => {
    assert.ok(RENDER_PASSES.indexOf("decals") === RENDER_PASSES.indexOf("ao") + 1 && RENDER_PASSES.indexOf("ssr") === RENDER_PASSES.indexOf("decals") + 1);
    assert.ok(GPU_SCOPES.includes("decals"));
    for (const [mode, options] of Object.entries({ ...MODES, ssr: { ssr: true }, taa: { aa: "taa" } })) {
        const { gl, render, renderer, scene } = ReflectionScene(E, { options });
        const albedo = new E.Texture({ width: 2, height: 2, data: new Uint8Array(16).fill(200) });
        scene.Add(new E.Decal3D({ position: [0, 0, 0], size: [4, 1, 4], albedoMap: albedo, emissive: 2 }));
        scene.Add(new E.Decal3D({ position: [1.5, 1.2, -2], size: [1, 1, 1], normalMap: albedo, order: 1 }));
        const log = render(3);
        const stats = renderer.stats.decals;
        renderer.Dispose();
        assert.equal(stats.decals, 2, mode);
        assert.equal(stats.visible, 2, mode);
        // The plane, the red cube, two opaque cubes and the instanced spheres (not the transparent cube).
        assert.equal(stats.receivers, 5, mode);
        const sources = log.filter(line => line.startsWith("shaderSource("));
        assert.ok(sources.some(line => line.includes("#define GF_DECALS") && line.includes("gfApplyDecals(")), mode);
        assert.ok(sources.some(line => line.includes("uDecalLayers / 255.0")), mode);
        assert.ok(sources.some(line => line.includes("outSurface")), mode);
        // Three layers of one 2D array, drawn by one framebuffer; blended over, back faces.
        assert.ok(log.some(line => /^texImage3D\(TEXTURE_2D_ARRAY,0,RGBA8,640,360,3,/.test(line)), mode);
        assert.equal(log.filter(line => line.startsWith("framebufferTextureLayer(")).length, 3, mode);
        assert.ok(log.includes("blendFuncSeparate(SRC_ALPHA,ONE_MINUS_SRC_ALPHA,ZERO,ONE_MINUS_SRC_ALPHA)"), mode);
        assert.ok(log.includes("drawArrays(TRIANGLES,0,36)"), mode);
        assert.ok(log.includes("cullFace(FRONT)"), mode);
        assert.ok(log.includes("bindTexture(TEXTURE_2D_ARRAY,#" + log.find(line => /^bindTexture\(TEXTURE_2D_ARRAY,#/.test(line)).match(/#(\d+)/)[1] + ")"));
        assert.ok(log.some(line => /^uniform1i\(#u:uDecalBuffer,21\)$/.test(line)), mode);
        // Decal order: the order-1 decal draws after the order-0 one (its normal map is bound second).
        assert.ok(log.some(line => /^uniform4i\(#u:uDecalFlags,1,0,0,1\)$/.test(line)) && log.some(line => /^uniform4i\(#u:uDecalFlags,0,1,0,1\)$/.test(line)), mode);
        if (mode === "ssr") assert.ok(sources.some(line => line.includes("#define GF_DECALS") && line.includes("GF_SSR_GBUFFER: the SSR pre-pass")), "SSR pre-pass reads the decals");
    }
    // The transparent cube's program never reads the decal buffer; a mesh on another layer does not either.
    const { gl, render, renderer, scene } = ReflectionScene(E, { options: {} });
    scene.objects.forEach(mesh => { if (!mesh.isInstancedMesh) mesh.decalLayers = 2; });
    scene.Add(new E.Decal3D({ size: [4, 1, 4], layerMask: 1 }));
    render(1);
    assert.equal(renderer.stats.decals.receivers, 1, "only the instanced spheres (auto, layer 1)");
    renderer.Dispose();
    assert.ok(gl.log.length > 0);
});

test("profiling: the decals pass counts its pre-pass and box draws; the ledger lists the decal target", () => {
    const { render, renderer, scene } = ReflectionScene(E, { options: {} });
    scene.Add(new E.Decal3D({ size: [4, 1, 4] }));
    scene.Add(new E.Decal3D({ size: [2, 1, 2], position: [0, 0, 1] }));
    renderer.EnableProfiling();
    render(2);
    const pass = renderer.profiler.passes.decals;
    assert.equal(pass.drawCalls, 5 + 2);
    assert.ok(renderer.renderTargets.has("decals"));
    const target = renderer.renderTargets.get("decals");
    assert.deepEqual([target.width, target.height, target.format, target.bytes], [640, 360, "RGBA8", 640 * 360 * 20]);
    renderer.Dispose();
});

test("manifest and scene document: Decal components become decals (world matrix, or following their node), mesh decalLayers", () => {
    const decal = E.SceneManifest3D.CreateDecal({ id: "d", size: [2, 1, 3], opacity: 0.5, angleFade: [30, 50], matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 0, 5, 1] });
    assert.equal(decal.name, "d");
    assert.equal(decal.opacity, 0.5);
    assert.deepEqual(decal.angleFade, [30, 50]);
    assert.deepEqual([...decal.BoxMatrix()].slice(12, 15), [4, 0, 5]);
    assert.deepEqual([...decal.BoxMatrix()].slice(0, 1), [2]);
    const document = new SceneDocument({
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "street", name: "street", settings: {},
        nodes: [
            { id: "ground", type: "Node3D", name: "ground", transform: { position: [0, 0, 0] }, components: { Mesh: { type: "plane", size: 10 }, Data: { decalLayers: 3 } } },
            { id: "tag", type: "Node3D", name: "tag", transform: { position: [1, 0, 2], rotation: [0, 0, 0], scale: [2, 1, 2] }, components: { Decal: { size: [1, 0.5, 1], roughness: 0.1 } } },
        ],
    });
    const manifest = document.ToManifest3D();
    assert.equal(manifest.decals.length, 1);
    assert.equal(manifest.decals[0].roughness, 0.1);
    assert.deepEqual(manifest.decals[0].matrix.slice(12, 15), [1, 0, 2]);
    const { scene } = E.SceneManifest3D.Create(manifest, { assets: { image: () => null, texture: () => null, shader: () => null, model: () => false, data: () => null } });
    assert.equal(scene.decals.length, 1);
    assert.equal(scene.decals[0].roughness, 0.1);
    assert.equal(scene.decals[0].BoxMatrix()[0], 2);
    assert.equal(scene.objects[0].decalLayers, 3);
});

test("a minimal scene: one plane receives a decal through the GF_DECALS program", () => {
    const gl = LoggingGL();
    const canvas = { width: 64, height: 64, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new E.WebGL3DRenderer(canvas, { assets: null });
    const scene = new E.Scene3D();
    scene.Add(new E.DirectionalLight({ direction: [0, -1, 0] }));
    scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(10, 10), material: new E.StandardMaterial() }));
    scene.Add(new E.Decal3D({ size: [4, 1, 4] }));
    const camera = new E.PerspectiveCamera({ position: [0, 5, 5], target: [0, 0, 0] });
    renderer.Render(scene, camera);
    assert.equal(renderer.stats.decals.receivers, 1);
    assert.ok(gl.log.some(line => line.includes("#define GF_DECALS")));
    renderer.Dispose();
});
