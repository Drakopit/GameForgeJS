// Render loop hygiene and stable shadows (WebGL3DRenderer with a recording WebGL2 stand-in).
import test from "node:test";
import assert from "node:assert/strict";
import { Mat4 } from "../src/core/Math/Mat4.js";
import { RenderQueue3D } from "../src/3d/Render3D/Renderer/RenderQueue3D.js";
import {
    WebGL3DRenderer, Scene3D, OrthographicCamera, PerspectiveCamera, Mesh, PrimitiveMesh, StandardMaterial,
    DirectionalLight, PointLight, AmbientLight, Transform3D,
} from "../src/3d/index.js";

/** A WebGL2 stand-in: every call succeeds; uniform uploads are counted by name. */
export function RecordingGL() {
    const uploads = new Map();
    let id = 0;
    const gl = new Proxy({ uploads, drawingBufferWidth: 640, drawingBufferHeight: 360 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            if (key.startsWith("create")) return () => ({ id: ++id, kind: key });
            if (key === "getShaderParameter" || key === "getProgramParameter") return (_, name) => name === "ACTIVE_UNIFORMS" ? 0 : true;
            if (key === "getUniformLocation") return (_, name) => ({ name });
            if (key === "checkFramebufferStatus") return () => "FRAMEBUFFER_COMPLETE";
            if (key.startsWith("uniform")) return location => { if (location) uploads.set(location.name, (uploads.get(location.name) ?? 0) + 1); };
            return () => null;
        },
    });
    return gl;
}

function setup({ camera = new OrthographicCamera({ position: [20, 14, 20], target: [0, 0, 0], viewHeight: 10, far: 100 }) } = {}) {
    const gl = RecordingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null });
    const scene = new Scene3D();
    const sun = scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true, shadowMapSize: 1024, shadowDistance: 28 }));
    scene.Add(new AmbientLight());
    scene.Add(new PointLight({ position: [0, 2, 0] }));
    const cube = PrimitiveMesh.Cube(1);
    const material = new StandardMaterial();
    for (let x = -12; x <= 12; x += 2) for (let z = -12; z <= 12; z += 2) scene.Add(new Mesh({ geometry: cube, material, transform: new Transform3D({ position: [x, 0, z] }) }));
    return { gl, renderer, scene, camera, sun };
}

/** Shadow-map texel coordinates of a world point under a light view-projection. */
function texelOf(matrix, point, size) {
    const p = [0, 1, 2].map(row => matrix[row] * point[0] + matrix[4 + row] * point[1] + matrix[8 + row] * point[2] + matrix[12 + row]);
    return [(p[0] * 0.5 + 0.5) * size, (p[1] * 0.5 + 0.5) * size];
}

test("render queue: Build fills a caller array, keeps the draw order and reports the visible bounds", () => {
    const camera = new PerspectiveCamera({ position: [0, 0, 10], target: [0, 0, 0] });
    const cube = PrimitiveMesh.Cube(1);
    const near = new Mesh({ geometry: cube, material: new StandardMaterial(), transform: new Transform3D({ position: [0, 0, 2] }) });
    const far = new Mesh({ geometry: cube, material: new StandardMaterial(), transform: new Transform3D({ position: [1, 0, -5] }) });
    const glass = new Mesh({ geometry: cube, material: new StandardMaterial({ transparent: true }), transform: new Transform3D({ position: [0, 1, 0] }) });
    const outside = new Mesh({ geometry: cube, material: new StandardMaterial(), transform: new Transform3D({ position: [500, 0, 0] }) });
    const queue = new RenderQueue3D();
    const fresh = queue.Build([glass, far, outside, near], camera);
    const out = ["stale"];
    assert.equal(queue.Build([glass, far, outside, near], camera, out), out);
    assert.deepEqual(out, fresh);
    assert.deepEqual(out, [near, far, glass]);
    assert.equal(queue.culled, 1);
    const bounds = queue.visibleBounds;
    assert.equal(bounds.count, 3);
    assert.deepEqual([bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ], [-0.5, 1.5, -5.5, 2.5]);
});

test("shadows: the light's texel grid is fixed in the world while the camera pans (no shimmer)", () => {
    const { renderer, scene, camera, sun } = setup();
    const point = [3.21, 0.5, -1.7];
    renderer.Render(scene, camera);
    const first = texelOf(Mat4.clone(renderer.lightViewProjection), point, sun.shadowMapSize);
    for (const delta of [0.013, 0.37, 1.234, -2.71]) {
        camera.target = [delta, 0, delta * 0.5];
        camera.position = [20 + delta, 14, 20 + delta * 0.5];
        renderer.Render(scene, camera);
        const moved = texelOf(renderer.lightViewProjection, point, sun.shadowMapSize);
        for (const axis of [0, 1]) {
            const shift = moved[axis] - first[axis];
            assert.ok(Math.abs(shift - Math.round(shift)) < 1e-3, `whole-texel shift on axis ${axis}: ${shift}`);
        }
    }
});

test("shadows: the legacy box size is kept, casters outside the visible area are culled", () => {
    const { renderer, scene, camera, sun } = setup();
    renderer.Render(scene, camera);
    // Same texel size as before: the box spans 2 * shadowDistance * 0.72 in light space.
    const a = texelOf(renderer.lightViewProjection, [0, 0, 0], sun.shadowMapSize);
    const b = texelOf(renderer.lightViewProjection, [1, 0, 0], sun.shadowMapSize);
    const c = texelOf(renderer.lightViewProjection, [0, 0, 1], sun.shadowMapSize);
    const texelsPerUnitSquared = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    const legacy = sun.shadowMapSize / (2 * 28 * 0.72);
    const projected = Math.abs(sun.direction[1]) / Math.hypot(...sun.direction); // ground area shrinks by the light's slant
    assert.ok(Math.abs(texelsPerUnitSquared - legacy * legacy * projected) / (legacy * legacy * projected) < 1e-3);
    assert.ok(renderer.shadowFit.fitted);
    assert.ok(renderer.stats.shadowCulled > 0, "casters the camera cannot see are skipped");
    assert.ok(renderer.stats.shadowCasters >= renderer.stats.visible, "every visible mesh still casts");
    assert.ok(renderer.shadowScissor[2] < sun.shadowMapSize || renderer.shadowScissor[3] < sun.shadowMapSize, "only the visible texels are rasterized");
});

test("lights and camera uniforms are uploaded once per program per frame, not per draw", () => {
    const { gl, renderer, scene, camera } = setup();
    renderer.Render(scene, camera);
    gl.uploads.clear();
    renderer.Render(scene, camera);
    assert.ok(renderer.stats.visible > 20);
    assert.equal(gl.uploads.get("uAmbientColor"), 1, "one lit program: one upload");
    assert.equal(gl.uploads.get("uPointLightPositions[0]"), 1);
    assert.equal(gl.uploads.get("uView"), 1);
    assert.equal(gl.uploads.get("uModel"), renderer.stats.drawCalls, "per draw: the model matrix");
});

test("no shadow light: identity light matrix and no shadow pass", () => {
    const { renderer, scene, camera, sun } = setup();
    scene.Remove(sun);
    renderer.Render(scene, camera);
    assert.deepEqual([...renderer.lightViewProjection], [...Mat4.create()]);
    assert.equal(renderer.stats.shadowCasters, 0);
    assert.equal(renderer.stats.drawCalls, renderer.stats.visible);
});
