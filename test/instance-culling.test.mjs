// SC1-12 (AAA-GAP I2 + I3): per-instance CPU culling and screen-size LOD with hysteresis for
// InstancedMesh, matched against the WebGPU pilot of engine PR #49 (mesh studio swarm: 4,096
// spheres; its README's per-pass counts with culling and LOD), plus the renderer integration
// (each pass draws only its survivors, opt-in) and Scatter3D `cull` / variant `lods`.
import test from "node:test";
import assert from "node:assert/strict";
import {
    InstanceCuller, InstanceLod, FrustumPlanes, GeometrySphere, INSTANCE_CHUNK, InstancedMesh, Mesh, PerspectiveCamera,
    PrimitiveMesh, Scene3D, DirectionalLight, StandardMaterial, Transform3D, WebGL3DRenderer, Scatter3D, SCATTER_STRIDE,
    SceneManifest3D,
} from "../src/3d/index.js";
import { Mat4 } from "../src/core/Math/Mat4.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

/* The PR #49 swarm ---------------------------------------------------------------------------- */

/** The mesh studio swarm (examples/mesh-studio/studio.js at 9f14234): 64 x 64 spheres of radius 0.24. */
function swarm() {
    const mesh = new InstancedMesh({ geometry: PrimitiveMesh.Sphere(1, { widthSegments: 32, heightSegments: 24 }), capacity: 4096 });
    for (let i = 0; i < 4096; i++) {
        const position = [(i % 64 - 31.5) * 0.72, 0.42 + 0.26 * Math.sin(i * 1.7), (Math.floor(i / 64) - 31.5) * 0.72];
        mesh.Add(new Transform3D({ position, scale: [0.24, 0.24, 0.24] }).GetMatrix());
    }
    const camera = new PerspectiveCamera({ position: [3.65, 2.87, 6.7], target: [0, 1.15, 0], fov: 44, near: 0.1, far: 85 });
    camera.SetPosition(7, 7.8, 13.2);
    camera.UpdateProjection(1920 / 1080);
    camera.UpdateView();
    return { mesh, camera };
}

/** The pilot's light view-projection (examples/mesh-studio/webgpu.js `lightProjection`). */
function pilotLight(camera) {
    const direction = [0.9, -1.3, -0.55].map(v => v / Math.hypot(0.9, -1.3, -0.55)), distance = 14, size = 2048; // DirectionalLight normalises
    const view = Mat4.lookAt(Mat4.create(), [0, 0, 0], direction, Math.abs(direction[1]) > 0.92 ? [0, 0, 1] : [0, 1, 0]);
    const [x, y, z] = camera.target;
    const cx = view[0] * x + view[4] * y + view[8] * z, cy = view[1] * x + view[5] * y + view[9] * z, cz = view[2] * x + view[6] * y + view[10] * z;
    const radius = distance * 0.72, full = radius * 2, texel = full / size;
    const left = Math.floor((cx - radius) / texel) * texel, bottom = Math.floor((cy - radius) / texel) * texel;
    const near = Math.floor((-cz - Math.hypot(...direction) * distance) / texel) * texel + 0.1, far = near - 0.1 + distance * 3;
    return Mat4.multiply(Mat4.create(), Mat4.orthographic(Mat4.create(), left, left + full, bottom, bottom + full, near, far), view);
}

/** The pilot's three clip matrices: shadow, planar reflection (y mirrored), colour. */
function pilotPasses(camera) {
    const vp = Mat4.multiply(Mat4.create(), camera.projectionMatrix, camera.viewMatrix);
    const mirror = Mat4.create(); mirror[5] = -1;
    return { shadow: pilotLight(camera), reflection: Mat4.multiply(Mat4.create(), vp, mirror), color: vp };
}

/** The pilot's LOD distances (11 and 24 units) as screen sizes of a 0.24 sphere at fov 44. */
const pilotScreenSizes = camera => [11, 24].map(d => 0.24 * camera.projectionMatrix[5] / d);

const pack = () => ({ matrices: new Float32Array(0), colors: new Float32Array(0) });
const within = (actual, expected, tolerance = 0.01) => Math.abs(actual - expected) <= Math.max(1, expected * tolerance);

test("I2: per-pass culling of the PR #49 swarm matches the WebGPU counts (shadow 1,055, reflection 1,888, colour 1,887) within 1%", () => {
    const { mesh, camera } = swarm();
    const culler = new InstanceCuller(), model = Mat4.create();
    const expected = { shadow: 1055, reflection: 1888, color: 1887 };
    for (const [pass, clip] of Object.entries(pilotPasses(camera))) {
        const count = culler.Compact(mesh, model, FrustumPlanes(clip), pack());
        assert.ok(within(count, expected[pass]), `${pass}: ${count} vs WebGPU ${expected[pass]}`);
    }
});

test("I3: LOD of the PR #49 swarm matches the WebGPU bins per pass within 1% (thresholds = its 11 / 24 unit distances)", () => {
    const { mesh, camera } = swarm();
    const lod = new InstanceLod({ screenSizes: pilotScreenSizes(camera), hysteresis: 0.1 });
    lod.SetSpheres(new InstanceCuller().Spheres(mesh).spheres.slice());
    lod.Select(Mat4.create(), camera.position, camera.projectionMatrix);
    // The pilot classifies every instance by distance, then culls each pass: bins per pass.
    const expected = { shadow: [66, 791, 198], reflection: [6, 616, 1266], color: [17, 614, 1256] };
    const culler = new InstanceCuller();
    mesh.lod = lod;
    for (const [pass, clip] of Object.entries(pilotPasses(camera))) {
        const bins = [0, 1, 2].map(level => { mesh.lodLevel = level; return culler.Compact(mesh, Mat4.create(), FrustumPlanes(clip), pack()); });
        bins.forEach((count, level) => assert.ok(within(count, expected[pass][level]), `${pass} level ${level}: ${bins} vs WebGPU ${expected[pass]}`));
    }
    assert.equal(lod.counts.reduce((a, b) => a + b, 0), 4096);
});

/* Culling ------------------------------------------------------------------------------------- */

/** mulberry32. */
function random(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

test("I2: chunked culling keeps exactly the instances whose sphere is not behind a plane, under any mesh transform", () => {
    const next = random(3);
    const geometry = PrimitiveMesh.Cube(1);
    const mesh = new InstancedMesh({ geometry, capacity: 16, cullInstances: true });
    for (let i = 0; i < 3000; i++) {
        const s = 0.2 + next() * 2;
        mesh.Add(new Transform3D({ position: [(next() - 0.5) * 300, next() * 10, (next() - 0.5) * 300], rotation: [next(), next() * 6, 0], scale: [s, s * (0.5 + next()), s] }).GetMatrix(), [next(), 1, 1, 1]);
    }
    const culler = new InstanceCuller(), out = pack();
    const sphere = GeometrySphere(geometry);
    assert.ok(Math.abs(sphere.r - Math.sqrt(3) / 2) < 1e-5, "tight sphere of a unit cube");
    for (let trial = 0; trial < 12; trial++) {
        const model = new Transform3D({ position: [next() * 20, 0, next() * 20], rotation: [0, next() * 6, 0], scale: [1 + next(), 1 + next(), 1 + next()] }).GetMatrix();
        const camera = new PerspectiveCamera({ position: [(next() - 0.5) * 200, 20 + next() * 60, (next() - 0.5) * 200], target: [(next() - 0.5) * 100, 0, (next() - 0.5) * 100], fov: 40 + next() * 40, far: 150 + next() * 200, aspect: 16 / 9 });
        camera.UpdateView();
        const planes = FrustumPlanes(Mat4.multiply(Mat4.create(), camera.projectionMatrix, camera.viewMatrix));
        const count = culler.Compact(mesh, model, planes, out);
        // Brute force: world sphere of every instance against the world planes.
        const kept = [];
        const scale = Math.max(...[0, 4, 8].map(c => Math.hypot(model[c], model[c + 1], model[c + 2])));
        for (let i = 0; i < mesh.count; i++) {
            const world = Mat4.multiply(Mat4.create(), model, mesh.GetMatrixAt(i));
            const local = mesh.GetMatrixAt(i);
            const r = sphere.r * Math.max(...[0, 4, 8].map(c => Math.hypot(local[c], local[c + 1], local[c + 2]))) * scale;
            const c = [0, 1, 2].map(k => world[k] * sphere.x + world[4 + k] * sphere.y + world[8 + k] * sphere.z + world[12 + k]);
            let inside = true;
            for (let p = 0; p < 24; p += 4) if (planes[p] * c[0] + planes[p + 1] * c[1] + planes[p + 2] * c[2] + planes[p + 3] < -r * (1 + 1e-5)) inside = false;
            if (inside) kept.push(i);
        }
        assert.ok(Math.abs(count - kept.length) <= 1, `trial ${trial}: ${count} vs brute force ${kept.length}`);
        // Packed in index order, tints follow their matrices.
        if (count === kept.length) {
            for (let k = 0; k < count; k += 97) {
                assert.deepEqual([...out.matrices.subarray(k * 16, k * 16 + 16)], [...mesh.GetMatrixAt(kept[k])]);
                assert.equal(out.colors[k * 4], mesh.colors[kept[k] * 4]);
            }
        }
    }
});

test("I2: culling is conservative: no instance with a vertex inside the clip volume is dropped", () => {
    const next = random(11);
    const geometry = PrimitiveMesh.Sphere(0.5, { widthSegments: 8, heightSegments: 6 });
    const mesh = new InstancedMesh({ geometry, capacity: 2000 });
    for (let i = 0; i < 2000; i++) mesh.Add(new Transform3D({ position: [(next() - 0.5) * 120, 0, (next() - 0.5) * 120], scale: [1 + next(), 1 + next() * 3, 1 + next()] }).GetMatrix());
    const culler = new InstanceCuller(), out = pack(), positions = geometry.positions;
    for (let trial = 0; trial < 6; trial++) {
        const camera = new PerspectiveCamera({ position: [next() * 40, 5 + next() * 20, next() * 40], target: [(next() - 0.5) * 60, 0, (next() - 0.5) * 60], far: 80, aspect: 1.6 });
        camera.UpdateView();
        const clip = Mat4.multiply(Mat4.create(), camera.projectionMatrix, camera.viewMatrix);
        const count = culler.Compact(mesh, Mat4.create(), FrustumPlanes(clip), out);
        const packed = new Set();
        for (let k = 0; k < count; k++) packed.add(out.matrices.subarray(k * 16, k * 16 + 16).join());
        for (let i = 0; i < mesh.count; i++) {
            const m = mesh.GetMatrixAt(i);
            let seen = false;
            for (let v = 0; v < positions.length && !seen; v += 3) {
                const w = [0, 1, 2].map(k => m[k] * positions[v] + m[4 + k] * positions[v + 1] + m[8 + k] * positions[v + 2] + m[12 + k]);
                const h = [0, 1, 2, 3].map(r => clip[r] * w[0] + clip[4 + r] * w[1] + clip[8 + r] * w[2] + clip[12 + r]);
                seen = h[3] > 0 && [0, 1, 2].every(k => Math.abs(h[k]) <= h[3]);
            }
            if (seen) assert.ok(packed.has(m.join()), `trial ${trial}: visible instance ${i} was culled`);
        }
    }
});

/* LOD ----------------------------------------------------------------------------------------- */

test("I3: hysteresis: a camera hovering on a threshold flips nothing; a sweep changes each instance once per threshold", () => {
    const spheres = new Float32Array(400 * 4);
    for (let i = 0; i < 400; i++) spheres.set([(i % 20) * 3, 0, Math.floor(i / 20) * 3, 0.5], i * 4);
    const camera = new PerspectiveCamera({ fov: 60, aspect: 1 });
    const projection = camera.projectionMatrix, model = Mat4.create();
    const at = z => [28.5, 2, z];
    // Hover on instance 0's first threshold: 2% nearer and farther than where its size is 0.1.
    const threshold = 0.5 * projection[5] / 0.1;
    const hover = d => [0, 0, -d];
    for (const [hysteresis, hovering] of [[0.1, 0], [0, null]]) {
        const lod = new InstanceLod({ screenSizes: [0.1, 0.03], hysteresis, spheres });
        lod.Select(model, hover(threshold), projection);
        assert.equal(lod.changes, 0, "the first selection is not a change");
        let flips = 0;
        for (let frame = 0; frame < 40; frame++) { lod.Select(model, hover(threshold * (frame % 2 ? 1.02 : 0.98)), projection); if (frame) flips += lod.changes; }
        if (hovering !== null) assert.equal(flips, hovering, "no flips with hysteresis");
        else assert.ok(flips > 0, "without hysteresis the same hover flips instances");
    }
    // A dolly in and back out: each instance changes level at most once per threshold each way.
    const lod = new InstanceLod({ screenSizes: [0.1, 0.03], hysteresis: 0.1, spheres });
    const history = Array.from({ length: 400 }, () => []);
    // The camera stays in front of the grid (z < 0 <= every instance's z): distances fall, then rise.
    const path = [...Array.from({ length: 120 }, (_, f) => -120 + f), ...Array.from({ length: 120 }, (_, f) => -1 - f)];
    for (const z of path) {
        lod.Select(model, at(z), projection);
        lod.levels.forEach((level, i) => { if (history[i].at(-1) !== level) history[i].push(level); });
    }
    for (const levels of history) {
        // In: levels only go finer; out: only coarser. At most 2 + 2 changes.
        const turn = levels.indexOf(Math.min(...levels));
        for (let k = 1; k <= turn; k++) assert.ok(levels[k] < levels[k - 1], `levels ${levels}`);
        for (let k = turn + 1; k < levels.length; k++) assert.ok(levels[k] > levels[k - 1], `levels ${levels}`);
    }
    assert.ok(history.some(levels => levels.length >= 5), "the sweep crosses both thresholds both ways");
    assert.throws(() => new InstanceLod({ screenSizes: [0.1, 0.2] }), /descending/);
});

/* Renderer ------------------------------------------------------------------------------------ */

/** RecordingGL that also logs the instance count of each instanced draw. */
function countingGL() {
    const gl = RecordingGL(), instanced = [];
    return new Proxy(gl, {
        get(target, key) {
            if (key === "instanced") return instanced;
            if (key === "drawElementsInstanced" || key === "drawArraysInstanced") return (...args) => { instanced.push(args.at(-1)); return target[key](...args); };
            return target[key];
        },
    });
}

function renderScene(objects, camera, { shadows = false } = {}) {
    const gl = countingGL();
    const canvas = { width: 1920, height: 1080, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, autoResize: false });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [0.9, -1.3, -0.55], castShadow: shadows, shadowDistance: 14 }));
    for (const object of objects) scene.Add(object);
    renderer.Render(scene, camera);
    return { renderer, gl };
}

test("renderer: an InstancedMesh with cullInstances draws only what each pass sees; without it, every instance (unchanged)", () => {
    const { mesh, camera } = swarm();
    const plain = renderScene([mesh], camera, { shadows: true });
    assert.deepEqual(plain.gl.instanced, [4096, 4096], "shadow + colour, all instances");
    assert.equal(plain.renderer.stats.instances, 4096);
    mesh.cullInstances = true;
    const culled = renderScene([mesh], camera, { shadows: true });
    const [shadow, color] = culled.gl.instanced;
    assert.ok(within(color, 1887), `colour ${color}`);
    assert.ok(shadow > 0 && shadow < 4096, `shadow ${shadow}`);
    assert.equal(culled.renderer.stats.instances, color);
    assert.equal(culled.renderer.stats.triangles, color * mesh.geometry.indices.length / 3);
    assert.ok(culled.renderer.instanceStats.cullMs >= 0 && culled.renderer.instanceStats.meshes === 2);
});

test("renderer: LOD meshes sharing an InstanceLod draw the camera's levels in every pass; a level with no instance draws nothing", () => {
    const { mesh, camera } = swarm();
    const lod = new InstanceLod({ screenSizes: pilotScreenSizes(camera) });
    lod.SetSpheres(new InstanceCuller().Spheres(mesh).spheres.slice());
    const geometries = [mesh.geometry, PrimitiveMesh.Sphere(1, { widthSegments: 16, heightSegments: 12 }), PrimitiveMesh.Sphere(1, { widthSegments: 8, heightSegments: 6 })];
    const levels = geometries.map((geometry, level) => {
        const copy = new InstancedMesh({ geometry, capacity: 4096, cullInstances: true, lod, lodLevel: level });
        copy.matrices.set(mesh.matrices); copy.count = mesh.count; copy.MarkUpdated();
        return copy;
    });
    const { gl, renderer } = renderScene(levels, camera);
    assert.deepEqual([...lod.counts].length, 3);
    const drawn = gl.instanced.slice().sort((a, b) => a - b);
    const expected = [17, 614, 1256];
    drawn.forEach((count, k) => assert.ok(within(count, expected[k]), `${drawn} vs ${expected}`));
    assert.equal(renderer.stats.instances, drawn.reduce((a, b) => a + b, 0));
    // Far away, the finest level has no instance: it is not drawn at all.
    camera.SetPosition(0, 60, 120); camera.UpdateView();
    const far = renderScene(levels, camera);
    assert.equal(far.gl.instanced.length, far.renderer.stats.drawCalls);
    assert.ok(far.gl.instanced.length < 3);
});

test("renderer: scenes without per-instance culling draw the same calls as before (non-instanced and instanced)", () => {
    const material = new StandardMaterial({ albedoColor: [0.4, 0.5, 0.6] });
    const camera = new PerspectiveCamera({ position: [0, 8, 20], target: [0, 0, 0], aspect: 16 / 9 });
    const cube = new Mesh({ geometry: PrimitiveMesh.Cube(1), material });
    const batch = new InstancedMesh({ geometry: PrimitiveMesh.Cube(0.5), material, capacity: 4 });
    for (let i = 0; i < 40; i++) batch.Add(new Transform3D({ position: [i - 20, 0, -i] }).GetMatrix());
    const { gl, renderer } = renderScene([cube, batch], camera, { shadows: true });
    assert.deepEqual(gl.instanced, [40, 40]);
    assert.equal(renderer.stats.instances, 40);
    assert.equal(renderer.instanceStats.meshes, 0);
});

/* Scatter3D ------------------------------------------------------------------------------------ */

function scatterData(count, seed, size = 200) {
    const next = random(seed), data = new Float32Array(count * SCATTER_STRIDE);
    for (let i = 0; i < count; i++) {
        const o = i * SCATTER_STRIDE;
        data[o] = (next() - 0.5) * size; data[o + 2] = (next() - 0.5) * size;
        data[o + 3] = next() * 6.28; data[o + 4] = 0.6 + next() * 0.8; data[o + 7] = next() < 0.7 ? 0 : 1;
    }
    return data;
}
const part = (geometry, matrix) => ({ geometry, material: new StandardMaterial(), ...(matrix ? { matrix } : {}) });

test("Scatter3D: cull is on by default; variant lods add one mesh per level part sharing the variant's InstanceLod", () => {
    const crown = new Transform3D({ position: [0, 1.4, 0] }).GetMatrix();
    const variants = [
        { parts: [part(PrimitiveMesh.Cube(0.25)), part(PrimitiveMesh.Sphere(0.7, { widthSegments: 12, heightSegments: 8 }), crown)],
          lods: [{ parts: [part(PrimitiveMesh.Sphere(0.7, { widthSegments: 6, heightSegments: 4 }), crown)], screenSize: 0.05 }, { parts: [], screenSize: 0.01 }] },
        { parts: [part(PrimitiveMesh.Sphere(0.4, { widthSegments: 10, heightSegments: 6 }))] },
    ];
    const layer = new Scatter3D({ instances: scatterData(5000, 7), variants });
    assert.equal(layer.meshes.length, 4, "2 parts + 1 LOD1 part + 1 rock part");
    assert.deepEqual(layer.parts.map(p => [p.variant, p.level, p.part]), [[0, 0, 0], [0, 0, 1], [0, 1, 0], [1, 0, 0]]);
    assert.ok(layer.meshes.every(mesh => mesh.cullInstances));
    const lod = layer.meshes[0].lod;
    assert.ok(lod instanceof InstanceLod);
    assert.equal(layer.meshes[2].lod, lod);
    assert.equal(layer.meshes[3].lod, null, "no lods: no LOD group");
    assert.equal(lod.levels.length, layer.meshes[0].count);
    assert.deepEqual([...lod.screenSizes], [0.05, 0.01]);
    // Rendering: levels add up to the visible instances of the variant; the far ones are not drawn.
    const camera = new PerspectiveCamera({ position: [0, 45, 120], target: [0, 0, 0], near: 0.5, far: 400 });
    const { renderer } = renderScene(layer.meshes, camera);
    assert.equal(lod.counts.reduce((a, b) => a + b, 0), layer.meshes[0].count);
    assert.ok(lod.counts[0] > 0 && lod.counts[1] > 0, `${[...lod.counts]}`);
    assert.ok(renderer.stats.instances < layer.drawn * 2);
    // Opting out draws every instance of the full-detail parts.
    const off = new Scatter3D({ instances: scatterData(5000, 7), variants: [{ parts: variants[0].parts }], cull: false });
    assert.ok(off.meshes.every(mesh => !mesh.cullInstances && !mesh.lod));
});

test("I2: chunks follow a Z-order of the instances (compact patches) while the mesh keeps its own order", () => {
    const data = scatterData(20000, 5);
    const layer = new Scatter3D({ instances: data, variants: [{ parts: [part(PrimitiveMesh.Cube(1))] }] });
    const mesh = layer.meshes[0], { chunks, order } = new InstanceCuller().Spheres(mesh);
    assert.equal(mesh.GetMatrixAt(0)[12], data[0], "instance 0 is still first");
    assert.equal(new Set(order).size, mesh.count, "a permutation");
    let total = 0;
    for (let c = 3; c < chunks.length; c += 4) total += chunks[c];
    // 20k instances over 200 x 200: 313 chunks of 64 cover ~128 m² each (~6 m radius); random order would be ~140 m.
    assert.ok(total / (chunks.length / 4) < 20, `mean chunk radius ${total / (chunks.length / 4)}`);
    assert.equal(INSTANCE_CHUNK, 64);
});

test("SceneManifest3D: a variant's lods build their own parts; a screenSize alone stops drawing; a bad screenSize throws", () => {
    const resolver = { model: () => null, json: () => null, data: () => null, lenient: false };
    const definition = lods => ({ nodeType: "Scatter3D", name: "grass", components: { Scatter: {
        inline: Scatter3D.EncodeBase64(scatterData(50, 1).map((v, i) => (i % SCATTER_STRIDE === 7 ? 0 : v))),
        variants: [{ primitive: { type: "sphere", radius: 0.5 }, weight: 1, lods }],
    } } });
    const result = SceneManifest3D.BuildObject(definition([{ primitive: { type: "cube", size: 0.5 }, screenSize: 0.1 }, { screenSize: 0.02 }]), { assets: resolver });
    assert.equal(result.meshes.length, 2);
    assert.equal(result.scatter.parts[1].level, 1);
    assert.deepEqual([...result.meshes[0].lod.screenSizes], [0.1, 0.02]);
    assert.throws(() => SceneManifest3D.BuildObject(definition([{ primitive: { type: "cube" } }]), { assets: resolver }), /screenSize/);
});

/* Owner requirements -------------------------------------------------------------------------- */

/** Scatter data with real tilts (upX, upZ) and both variants. */
function tilted(count, seed) {
    const next = random(seed), data = new Float32Array(count * SCATTER_STRIDE);
    for (let i = 0; i < count; i++) {
        const o = i * SCATTER_STRIDE;
        data.set([(next() - 0.5) * 200, next() * 3, (next() - 0.5) * 200, next() * 6.28, 0.5 + next(), (next() - 0.5) * 0.6, (next() - 0.5) * 0.6, next() < 0.6 ? 0 : 1], o);
    }
    return data;
}
function lodVariants() {
    const crown = new Transform3D({ position: [0, 1.4, 0], scale: [1, 1.4, 1] }).GetMatrix();
    return [
        { parts: [part(PrimitiveMesh.Cube(0.25)), part(PrimitiveMesh.Sphere(0.7, { widthSegments: 12, heightSegments: 8 }), crown)],
          lods: [{ parts: [part(PrimitiveMesh.Cube(0.25)), part(PrimitiveMesh.Sphere(0.7, { widthSegments: 6, heightSegments: 4 }), crown)], screenSize: 0.06 },
                 { parts: [part(PrimitiveMesh.Sphere(0.7, { widthSegments: 4, heightSegments: 3 }), crown)], screenSize: 0.025 }, { parts: [], screenSize: 0.006 }] },
        { parts: [part(PrimitiveMesh.Sphere(0.4))], lods: [{ parts: [part(PrimitiveMesh.Sphere(0.4, { widthSegments: 4, heightSegments: 3 }))], screenSize: 0.02 }] },
    ];
}

test("owner (1): culling and LOD leave the stored instances alone: same seed, same sidecar bytes and hash, before and after rendering", () => {
    const source = tilted(10_000, 42), bytes = new Uint8Array(Scatter3D.Encode(source));
    const hash = Scatter3D.Hash(source);
    const plain = new Scatter3D({ instances: Scatter3D.Encode(source), variants: variants2(), cull: false });
    const layer = new Scatter3D({ instances: Scatter3D.Encode(source), variants: lodVariants() });
    assert.equal(Scatter3D.Hash(layer.data), hash);
    assert.equal(Scatter3D.Hash(plain.data), hash, "the same hash as without culling / LOD");
    const camera = new PerspectiveCamera({ position: [0, 45, 120], target: [0, 0, 0], near: 0.5, far: 400 });
    for (let frame = 0; frame < 3; frame++) {
        camera.SetPosition(frame * 20, 45, 120 - frame * 30);
        renderScene(layer.meshes, camera, { shadows: true });
    }
    assert.deepEqual(new Uint8Array(Scatter3D.Encode(layer.data)), bytes, "sidecar bytes unchanged by rendering");
    assert.equal(Scatter3D.Hash(layer.data), hash);
    const again = new Scatter3D({ instances: Scatter3D.Encode(tilted(10_000, 42)), variants: lodVariants() });
    assert.equal(Scatter3D.Hash(again.data), hash, "same seed, same hash");
    // Mesh storage (what a pass packs from) is not reordered or rewritten by culling either.
    layer.meshes.forEach((mesh, k) => assert.deepEqual(mesh.matrices.subarray(0, mesh.count * 16), again.meshes[k].matrices.subarray(0, mesh.count * 16)));
});
function variants2() { return lodVariants().map(v => ({ parts: v.parts })); }

test("owner (2): every LOD level keeps the instance's upX / upZ alignment exactly (packed matrices are byte copies)", () => {
    const data = tilted(3000, 9);
    const layer = new Scatter3D({ instances: data, variants: lodVariants() });
    const instance = new Float32Array(16), placed = new Float32Array(16);
    // Instance order is shared by every mesh of a variant: recover it from level 0's first part (identity part matrix).
    for (const variant of [0, 1]) {
        const parts = layer.parts.filter(p => p.variant === variant);
        const base = parts.find(p => p.level === 0 && p.part === 0).mesh;
        const order = [];
        for (let k = 0; k < base.count; k++) {
            const m = base.GetMatrixAt(k);
            for (let i = 0; i < layer.count; i++) {
                if (data[i * SCATTER_STRIDE + 7] === variant && data[i * SCATTER_STRIDE] === m[12] && data[i * SCATTER_STRIDE + 2] === m[14]) { order.push(i); break; }
            }
        }
        assert.equal(order.length, base.count);
        for (const { mesh, matrix } of parts) {
            assert.equal(mesh.count, base.count);
            for (let k = 0; k < mesh.count; k += 7) {
                const i = order[k];
                Scatter3D.InstanceMatrix(data, i, instance);
                assert.deepEqual(mesh.GetMatrixAt(k), Mat4.multiply(placed, instance, matrix), `variant ${variant} level ${mesh.lodLevel} instance ${i}`);
                // The instance's up axis: the stored (upX, upZ) direction.
                const o = i * SCATTER_STRIDE, up = [instance[4], instance[5], instance[6]], length = Math.hypot(...up);
                assert.ok(Math.abs(up[0] / length - data[o + 5]) < 1e-6 && Math.abs(up[2] / length - data[o + 6]) < 1e-6);
            }
        }
    }
    // Culling packs byte-identical matrices for every level.
    const camera = new PerspectiveCamera({ position: [0, 30, 90], target: [0, 0, 0], far: 300, aspect: 16 / 9 });
    camera.UpdateView();
    const planes = FrustumPlanes(Mat4.multiply(Mat4.create(), camera.projectionMatrix, camera.viewMatrix));
    const culler = new InstanceCuller();
    for (const mesh of layer.meshes) {
        mesh.lod?.Select(Mat4.create(), camera.position, camera.projectionMatrix);
        const out = pack(), count = culler.Compact(mesh, Mat4.create(), planes, out);
        const all = new Set();
        for (let k = 0; k < mesh.count; k++) all.add(mesh.matrices.subarray(k * 16, k * 16 + 16).join());
        for (let k = 0; k < count; k++) assert.ok(all.has(out.matrices.subarray(k * 16, k * 16 + 16).join()));
    }
});
