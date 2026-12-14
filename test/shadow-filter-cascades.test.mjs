// G4 (cascaded shadow maps) and G5 (Poisson / PCSS filters) on WebGL3DRenderer, with a recording
// WebGL2 stand-in. Pixels, penumbra growth, acne and seams: scripts/shadow-check.mjs (browser).
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, Mesh, PrimitiveMesh, StandardMaterial,
    DirectionalLight, AmbientLight, Transform3D, SHADOW_FILTERS, SHADOW_CASCADE_FITS, MAX_SHADOW_CASCADES,
} from "../src/3d/index.js";
import { RenderQueue3D } from "../src/3d/Render3D/Renderer/RenderQueue3D.js";
import { BuiltinShaders } from "../src/3d/Render3D/Shader/BuiltinShaders.js";
import { ShadowFragment } from "../src/3d/Render3D/Shader/ShadowVariant.js";
import { ShaderLibrary } from "../src/3d/Render3D/Shader/ShaderLibrary.js";
import { readFileSync } from "node:fs";
import { RecordingGL } from "./support/RecordingGL.mjs";

function setup(light = {}) {
    const gl = RecordingGL();
    const calls = [];
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => new Proxy(gl, {
        get(target, key) {
            const value = target[key];
            if (typeof value !== "function" || !["texImage3D", "framebufferTextureLayer", "bindTexture"].includes(key)) return value;
            return (...args) => { calls.push([key, ...args]); return value(...args); };
        },
    }) };
    const renderer = new WebGL3DRenderer(canvas, { assets: null });
    const scene = new Scene3D();
    const sun = scene.Add(new DirectionalLight({ direction: [-0.5, -0.8, 0.3], castShadow: true, shadowMapSize: 512, shadowDistance: 120, ...light }));
    scene.Add(new AmbientLight());
    const cube = PrimitiveMesh.Cube(1), material = new StandardMaterial();
    for (let z = 0; z >= -120; z -= 10) for (let x = -20; x <= 20; x += 10) scene.Add(new Mesh({ geometry: cube, material, transform: new Transform3D({ position: [x, 0.5, z] }) }));
    const camera = new PerspectiveCamera({ position: [0, 3, 6], target: [0, 1, -30], fov: 60, near: 0.1, far: 400 });
    return { gl, calls, renderer, scene, camera, sun };
}

const texelOf = (matrix, point, size) => [0, 1].map(row => ((matrix[row] * point[0] + matrix[4 + row] * point[1] + matrix[8 + row] * point[2] + matrix[12 + row]) * 0.5 + 0.5) * size);

test("shadow options: exported values and DirectionalLight defaults", () => {
    assert.deepEqual([...SHADOW_FILTERS], ["pcf3x3", "poisson", "pcss"]);
    assert.equal(MAX_SHADOW_CASCADES, 4);
    const light = new DirectionalLight();
    assert.deepEqual([...SHADOW_CASCADE_FITS], ["sphere", "visible"]);
    assert.deepEqual([light.shadowFilter, light.shadowRadius, light.shadowLightAngle, light.shadowCascades, light.shadowCascadeSplit, light.shadowCascadeBlend, light.shadowCascadeFit],
        ["pcf3x3", 1.5, 0.02, 1, 0.75, 0.1, "sphere"]);
});

test("ShadowFragment: replaces gf_lights' readShadow only where it is present, once", () => {
    const fragment = BuiltinShaders.standard.fragment;
    const variant = ShadowFragment(fragment);
    assert.ok(variant && variant !== fragment);
    assert.ok(variant.includes("uniform highp sampler2DArray uShadowMap;"));
    assert.ok(variant.includes("float gfShadowCascade("));
    assert.ok(!variant.includes("// 3x3 PCF visibility"), "the legacy filter is gone from the variant");
    assert.equal(variant.match(/float readShadow\(/g).length, 1);
    assert.ok(fragment.includes("// 3x3 PCF visibility"), "the built-in source itself is untouched");
    assert.equal(ShadowFragment("#version 300 es\nvoid main() {}"), null);
    assert.equal(ShadowFragment(fragment + fragment), null);
});

test("default filter, one cascade: no shadow variant, no cascade uniforms, no texture array", () => {
    const { gl, calls, renderer, scene, camera } = setup();
    renderer.Render(scene, camera);
    assert.equal(renderer.frame.shadowFlags, 0);
    assert.equal(renderer.shadowCascades.count, 0);
    assert.equal(renderer.shadowResult.ext, null);
    assert.ok(!gl.uploads.has("uCascadeMaps") && !gl.uploads.has("uSoftShadowRadius"));
    assert.ok(!calls.some(([name]) => name === "texImage3D"));
    assert.ok(!renderer.renderTargets.has("shadowCascades"));
});

test("poisson / pcss on the single map: the variant's uniforms, the map's legacy fit and bias", () => {
    for (const filter of ["poisson", "pcss"]) {
        const { gl, renderer, scene, camera, sun } = setup({ shadowFilter: filter, shadowLightAngle: 0.05 });
        renderer.Render(scene, camera);
        assert.ok(renderer.frame.shadowFlags > 0, filter);
        assert.equal(gl.values.get("uCascadeCount"), 1);
        assert.ok(Math.abs(gl.values.get("uSoftShadowLightTan") - Math.tan(0.025)) < 1e-9);
        assert.equal(gl.values.get("uSoftShadowRadius"), 1.5);
        // Cascade 0 is clip -> texture; its bias is shadowBias itself on the original map.
        const scales = gl.values.get("uCascadeScale");
        assert.ok(Math.abs(scales[3] - sun.shadowBias) < 1e-9);
        assert.ok(Math.abs(scales[0] - 1 / (2 * 120 * 0.72)) < 1e-9 && Math.abs(scales[1] - 1 / 360) < 1e-9);
        assert.deepEqual(Array.from(gl.values.get("uCascadeMaps").slice(0, 16)), [0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);
        assert.equal(renderer.shadowCascades.count, 0);
    }
});

test("cascades: one DEPTH_COMPONENT24 array layer each, splits to shadowDistance, ledger bytes", () => {
    const { gl, calls, renderer, scene, camera } = setup({ shadowCascades: 3, shadowFilter: "pcss" });
    renderer.Render(scene, camera);
    const info = renderer.shadowCascades;
    assert.equal(info.count, 3);
    assert.equal(info.splits.length, 4);
    assert.equal(info.splits[0], 0.1);
    assert.equal(info.splits[3], 120);
    for (let i = 1; i < 4; i++) assert.ok(info.splits[i] > info.splits[i - 1]);
    assert.ok(info.radius[0] < info.radius[1] && info.radius[1] < info.radius[2]);
    assert.deepEqual(calls.filter(([name]) => name === "texImage3D").map(call => call.slice(3, 8)), [["DEPTH_COMPONENT24", 512, 512, 3, 0]]);
    assert.deepEqual(calls.filter(([name]) => name === "framebufferTextureLayer").map(call => call[5]), [0, 1, 2]);
    assert.equal(info.bytes, 512 * 512 * 3 * 4);
    assert.equal(renderer.renderTargets.get("shadowCascades").bytes, info.bytes);
    assert.equal(gl.values.get("uCascadeCount"), 3);
    assert.ok(calls.some(([name, target]) => name === "bindTexture" && target === "TEXTURE_2D_ARRAY"));
    // The split lambda: 0 = uniform splits.
    const uniform = setup({ shadowCascades: 4, shadowCascadeSplit: 0 });
    uniform.renderer.Render(uniform.scene, uniform.camera);
    const even = uniform.renderer.shadowCascades.splits;
    for (let i = 1; i < 4; i++) assert.ok(Math.abs((even[i] - even[i - 1]) - (even[i + 1] - even[i])) < 1e-9);
    // Fewer cascades later: the array is rebuilt, the ledger follows.
    const { renderer: again, scene: s2, camera: c2, sun } = setup({ shadowCascades: 4 });
    again.Render(s2, c2);
    sun.shadowCascades = 1;
    again.Render(s2, c2);
    assert.equal(again.shadowCascades.count, 0);
    sun.shadowCascades = 2;
    again.Render(s2, c2);
    assert.equal(again.renderTargets.get("shadowCascades").layers, 2);
});

test("cascades are stable: texel grid fixed in the world while the camera pans, radius fixed while it turns", () => {
    const { renderer, scene, camera, sun } = setup({ shadowCascades: 4 });
    const point = [3.21, 0.5, -17.7];
    renderer.Render(scene, camera);
    const radius = [...renderer.shadowCascades.radius];
    const fraction = c => texelOf(renderer.cascadeMatrices.viewProjection[c], point, sun.shadowMapSize).map(v => v - Math.floor(v));
    const first = [0, 1, 2, 3].map(fraction);
    for (const delta of [0.013, 0.37, 1.234, -2.71]) {
        camera.position = [delta, 3, 6 + delta * 0.5];
        camera.target = [delta, 1, -30 + delta * 0.5];
        renderer.Render(scene, camera);
        for (let c = 0; c < 4; c++) {
            const moved = fraction(c);
            for (let axis = 0; axis < 2; axis++) assert.ok(Math.abs(moved[axis] - first[c][axis]) < 1e-3, `cascade ${c}: sub-texel offset kept (${moved} vs ${first[c]})`);
        }
    }
    for (const yaw of [0.3, 1.1, 2.5]) {
        camera.target = [Math.sin(yaw) * 36, 1, 6 - Math.cos(yaw) * 36];
        camera.position = [0, 3, 6];
        renderer.Render(scene, camera);
        assert.deepEqual(renderer.shadowCascades.radius, radius, `yaw ${yaw}`);
    }
});

test("RenderQueue3D.DepthRange: mesh bounds clipped to the view frustum, exactly", () => {
    const camera = new PerspectiveCamera({ position: [0, 3, 8], target: [0, 3, -40], fov: 60, near: 0.1, far: 400 });
    camera.UpdateProjection(16 / 9);
    camera.UpdateView();
    const queue = new RenderQueue3D();
    const material = new StandardMaterial();
    // A flat ground (zero-height bounds) under a level camera 3 m up: the bottom frustum plane
    // (30° down) meets it at a view depth of 3 / tan(30°).
    const ground = new Mesh({ geometry: PrimitiveMesh.Plane(600, 600), material, transform: new Transform3D({ position: [0, 0, -150] }) });
    const range = queue.DepthRange([ground], camera, 0.1, 200);
    assert.equal(range.count, 1);
    assert.ok(Math.abs(range.near - 3 / Math.tan(Math.PI / 6)) < 1e-6, `${range.near}`);
    assert.equal(range.far, 200);
    // A box the camera stands in: the near plane. Boxes outside the view: none. receiveShadow false: skipped.
    const around = new Mesh({ geometry: PrimitiveMesh.Cube(4), material, transform: new Transform3D({ position: [0, 3, 8] }) });
    assert.equal(queue.DepthRange([around], camera, 0.1, 200).near, 0.1);
    const behind = new Mesh({ geometry: PrimitiveMesh.Cube(1), material, transform: new Transform3D({ position: [0, 3, 20] }) });
    assert.equal(queue.DepthRange([behind], camera, 0.1, 200).count, 0);
    const cube = new Mesh({ geometry: PrimitiveMesh.Cube(1), material, transform: new Transform3D({ position: [0, 3, -2] }) });
    const box = queue.DepthRange([cube], camera, 0.1, 200);
    assert.ok(Math.abs(box.near - 9.5) < 1e-9 && Math.abs(box.far - 10.5) < 1e-9, `${box.near} ${box.far}`);
    cube.receiveShadow = false;
    assert.equal(queue.DepthRange([cube, ground], camera, 0.1, 200).count, 1);
});

test("shadowCascadeFit visible: splits from the nearest surface, cascades fitted to their slice, grid fixed while panning", () => {
    const sphere = setup({ shadowCascades: 4, shadowCascadeSplit: 0.95 });
    sphere.renderer.Render(sphere.scene, sphere.camera);
    const reference = structuredClone(sphere.renderer.shadowCascades);
    assert.equal(reference.fit, "sphere");
    assert.deepEqual(reference.visibleDepth, [0, 0]);
    const { renderer, scene, camera, sun } = setup({ shadowCascades: 4, shadowCascadeFit: "visible", shadowCascadeSplit: 0.95 });
    renderer.Render(scene, camera);
    const info = renderer.shadowCascades;
    assert.equal(info.fit, "visible");
    // The nearest cube (x 0, z 0, 1 m) is ~5.5 m away; the split range starts at the 1/8 octave below.
    const [nearest, farthest] = info.visibleDepth;
    assert.ok(nearest > 4 && nearest < 7, `${nearest}`);
    assert.ok(info.splits[0] <= nearest && info.splits[0] > nearest / Math.pow(2, 1 / 8) - 1e-9, `${info.splits[0]}`);
    assert.ok(Math.abs(Math.log2(info.splits[0]) * 8 - Math.round(Math.log2(info.splits[0]) * 8)) < 1e-9);
    assert.ok(farthest <= 120 && info.splits[4] <= 120 && info.splits[4] >= farthest);
    for (let c = 0; c < 4; c++) {
        // Never coarser than the sphere's box (same slice or a nearer one), finer in the first cascade.
        assert.ok(info.texelWorld[c] <= 2 * info.radius[c] / sun.shadowMapSize + 1e-12, `cascade ${c}`);
    }
    // Screen size of a texel (per metre of view depth) at its coarsest from the nearest surface on:
    // each cascade at its start (or at the nearest surface). The visible fit's worst is much finer.
    const worst = cascades => Math.max(...cascades.texelWorld.slice(0, 4).map((texel, c) => cascades.splits[c + 1] > nearest ? texel / Math.max(cascades.splits[c], nearest) : 0));
    assert.ok(worst(info) < worst(reference) * 0.75, `${worst(info)} vs ${worst(reference)}`);
    // Panning a little: same split range and texel sizes, the grid stays fixed in the world.
    const point = [3.21, 0.5, -17.7];
    const texels = [...info.texelWorld], splits = [...info.splits];
    const fraction = c => texelOf(renderer.cascadeMatrices.viewProjection[c], point, sun.shadowMapSize).map(v => v - Math.floor(v));
    const first = [0, 1, 2, 3].map(fraction);
    for (const delta of [0.013, 0.05, -0.04]) {
        camera.position = [delta, 3, 6];
        camera.target = [delta, 1, -30];
        renderer.Render(scene, camera);
        assert.deepEqual(renderer.shadowCascades.splits, splits, `pan ${delta}`);
        assert.deepEqual(renderer.shadowCascades.texelWorld, texels, `pan ${delta}`);
        for (let c = 0; c < 4; c++) {
            const moved = fraction(c);
            for (let axis = 0; axis < 2; axis++) assert.ok(Math.abs(moved[axis] - first[c][axis]) < 1e-3, `cascade ${c}: sub-texel offset kept`);
        }
    }
    // Nothing visible: the sphere fit's range.
    for (const mesh of scene.GetRenderableObjects()) mesh.receiveShadow = false;
    renderer.Render(scene, camera);
    assert.equal(renderer.shadowCascades.splits[0], 0.1);
    assert.equal(renderer.shadowCascades.splits[4], 120);
});

test("gf_shadow declares every G4 / G5 uniform the renderer binds; gf_lights' interface is unchanged", () => {
    const renderer = readFileSync(new URL("../src/3d/Render3D/Renderer/WebGL3DRenderer.js", import.meta.url), "utf8");
    const bound = new Set([...renderer.matchAll(/[`"](u(?:Cascade|SoftShadow)\w*)/g)].map(match => match[1]));
    assert.ok(bound.size >= 8, [...bound].join());
    for (const name of bound) {
        assert.match(ShaderLibrary.gf_shadow, new RegExp(`uniform \\w+(?: \\w+)? ${name}\\b`), name);
        assert.doesNotMatch(ShaderLibrary.gf_lights, new RegExp(`\\b${name}\\b`), `${name} is not part of gf_lights`);
    }
});
