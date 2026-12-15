// AAA-04: dense vegetation. FoliageMaterial (GF_FOLIAGE: wind with trunk / branch / leaf motion in the
// colour, shadow and AO normal passes, two-sided lighting, translucency, alpha-to-coverage or hashed
// alpha) and Grass3D (chunked instanced blades over a Terrain3D with per-chunk culling and LOD, colour
// variation, terrain colour at the root, interaction spheres). Unused, nothing changes.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, Mesh, PrimitiveMesh, StandardMaterial, FoliageMaterial, FOLIAGE_WIND_MASKS,
    DirectionalLight, AmbientLight, Transform3D, Geometry3D, Terrain3D, Grass3D, GRASS_COMPONENT, GRASS_MAX_INTERACTORS,
    NODE_COMPONENT_SCHEMAS, SceneManifest3D, MaterialSchema, BuiltinShaders, FoliageVertex, FoliageFragment, InstancedMesh, Texture,
} from "../src/3d/index.js";
import { SceneDocument } from "../src/core/index.js";
import { PbrFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { ShadowFragment } from "../src/3d/Render3D/Shader/ShadowVariant.js";
import { GtaoLitFragment } from "../src/3d/Render3D/Post/Gtao.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

/** RecordingGL that keeps shader sources, enable / disable calls and answers SAMPLES. */
function TracingGL({ samples = 0 } = {}) {
    const gl = RecordingGL();
    const sources = [], toggles = [], buffers = [];
    return new Proxy(gl, {
        get(target, key) {
            if (key === "sources") return sources;
            if (key === "toggles") return toggles;
            if (key === "buffers") return buffers;
            if (key === "shaderSource") return (_, source) => sources.push(source);
            if (key === "enable" || key === "disable") return capability => toggles.push(`${key} ${capability}`);
            if (key === "getParameter") return name => (name === "SAMPLES" ? samples : null);
            if (key === "bufferData") return (_, data) => buffers.push(data?.length ?? 0);
            return target[key];
        },
    });
}

function setup(options = {}) {
    const gl = TracingGL(options);
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null, ...(options.renderer ?? {}) });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35], castShadow: true }));
    scene.Add(new AmbientLight());
    const camera = new PerspectiveCamera({ position: [0, 3, 8], target: [0, 0, 0], fov: 55, far: 200 });
    return { gl, renderer, scene, camera };
}
const defines = (gl, name) => gl.sources.filter(source => source.includes(`#define ${name}\n`));

/** A small flat terrain: layer 0 on the left half, layer 1 (no grass) on the right. */
function terrain() {
    const n = 33, splat = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const left = i < (n - 1) / 2;
        splat[(j * n + i) * 4] = left ? 255 : 0; splat[(j * n + i) * 4 + 1] = left ? 0 : 255;
    }
    return new Terrain3D({ resolution: n, size: [32, 32], heightScale: 2, splat: { width: n, height: n, channels: 4, bitDepth: 8, data: splat },
        layers: [{ color: [0.1, 0.3, 0.05] }, { color: [0.4, 0.3, 0.2] }] });
}

test("FoliageMaterial: defaults, validation, schema type", () => {
    const leaves = new FoliageMaterial();
    assert.equal(leaves.type, "foliage");
    assert.equal(leaves.isFoliageMaterial, true);
    assert.deepEqual([leaves.trunkSway, leaves.branchBend, leaves.leafFlutter, leaves.frequency, leaves.height], [0.08, 0.05, 0.015, 1.4, 4]);
    assert.deepEqual([leaves.windMask, leaves.gustScale, leaves.gustSpeed, leaves.translucency, leaves.twoSided], ["auto", 16, 5, 0.5, true]);
    assert.deepEqual(leaves.translucencyColor, [1, 1, 1]);
    assert.equal(leaves.alphaTest, 0);
    assert.deepEqual(FOLIAGE_WIND_MASKS, ["auto", "vertexColor", "height"]);
    assert.throws(() => new FoliageMaterial({ windMask: "wind" }), RangeError);
    assert.throws(() => new FoliageMaterial({ height: 0 }), RangeError);
    assert.throws(() => new FoliageMaterial({ translucency: 2 }), RangeError);
    assert.throws(() => new FoliageMaterial({ trunkSway: -1 }), RangeError);
    // The scene Material schema has the type (the Editor's inspector), without StandardMaterial's `wind`.
    const keys = MaterialSchema.Fields("foliage").map(item => item.key);
    for (const key of ["trunkSway", "branchBend", "leafFlutter", "frequency", "height", "windMask", "gustScale", "gustSpeed", "translucency", "translucencyColor", "twoSided", "alphaTest", "brdf"]) assert.ok(keys.includes(key), key);
    assert.equal(keys.includes("wind"), false);
    const created = SceneManifest3D.CreateMaterial({ type: "foliage", alphaTest: 0.5, windMask: "height", translucency: 0.7 });
    assert.ok(created instanceof FoliageMaterial);
    assert.deepEqual([created.alphaTest, created.windMask, created.translucency], [0.5, "height", 0.7]);
});

test("the variant is derived from the built-in sources, which keep their edit points for every later variant", () => {
    const vertex = FoliageVertex(BuiltinShaders.standard.vertex);
    const fragment = FoliageFragment(BuiltinShaders.standard.fragment);
    assert.ok(vertex?.includes("gfFoliageOffset(position, objectNormal, normalMatrix, deform, worldPosition.xyz)"));
    assert.ok(vertex.includes("gfFoliageVaryings(position, deform);\n    gl_Position"));
    assert.ok(fragment?.includes("baseColor.a = gfFoliageAlpha(baseColor.a, surfaceUv);"));
    assert.ok(fragment.includes("normal = gfFoliageNormal(normal);"));
    assert.ok(fragment.includes("litColor += gfFoliageTranslucency("));
    // Applied once only; another source (a project's override) has no variant.
    assert.equal(FoliageVertex(vertex), null);
    assert.equal(FoliageFragment(fragment), null);
    assert.equal(FoliageFragment("void main() {}"), null);
    // GF_PBR + GF_IBL, the shadow filter and GF_GTAO still find their lines after it.
    const pbr = PbrFragment(fragment);
    assert.ok(pbr && IblFragment(pbr) && ShadowFragment(pbr) && GtaoLitFragment(pbr));
    assert.ok(GtaoLitFragment(fragment) && ShadowFragment(fragment));
});

test("unused: no foliage program, define or uniform; a scene without wind uploads no wind", () => {
    const { gl, renderer, scene, camera } = setup();
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial({ alphaTest: 0.5, wind: true }) }));
    renderer.Render(scene, camera);
    for (const name of ["GF_FOLIAGE", "GF_FOLIAGE_MASK", "GF_GRASS", "GF_ALPHA_COVERAGE"]) assert.equal(defines(gl, name).length, 0, name);
    assert.equal(gl.sources.some(source => source.includes("gfFoliage")), false);
    for (const name of ["uFoliageMotion", "uFoliageShape", "uFoliageLight", "uGrassCamera", "uGrassLod"]) assert.equal(gl.uploads.get(name), undefined, name);
    assert.equal(gl.toggles.includes("enable SAMPLE_ALPHA_TO_COVERAGE"), false);
    assert.equal(renderer.stats.grass, undefined);
});

test("foliage: GF_FOLIAGE in the colour, shadow and AO pre-pass programs; two-sided; uniforms from the material", () => {
    const { gl, renderer, scene, camera } = setup({ renderer: { ao: true } });
    scene.environment = { state: { time: 2, phase: 0.5, wind: [0.6, 0, 0.8, 0.4], wetness: 0 } };
    const material = new FoliageMaterial({ trunkSway: 0.2, branchBend: 0.1, leafFlutter: 0.03, frequency: 2, height: 6, translucency: 0.5, translucencyColor: [1, 0.8, 0.6], alphaTest: 0.5 });
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(2, 2), material }));
    renderer.Render(scene, camera);
    const foliage = defines(gl, "GF_FOLIAGE");
    assert.ok(foliage.some(source => source.includes("gfFoliageTranslucency(normal")), "lit fragment");
    assert.ok(foliage.some(source => source.includes("FoliageDepth") || source.includes("outColor = vec4(0.0);")), "shadow fragment");
    // Vertex stages with the wind: lit, shadow caster and AO normal pre-pass.
    assert.ok(foliage.filter(source => source.includes("worldPosition.xyz += gfFoliageOffset(")).length >= 3, "three vertex stages move with the wind");
    assert.ok(gl.sources.some(source => source.includes("#define GF_FOLIAGE\n") && source.includes("octahedral") === false && source.includes("vInstanceColor") && source.includes("gfFoliageOffset")));
    assert.deepEqual([...gl.values.get("uFoliageMotion")], [0.2, 0.1, 0.03, 2].map(Math.fround));
    assert.deepEqual([...gl.values.get("uFoliageShape")].slice(0, 3), [6, 16, 5]);
    assert.deepEqual([...gl.values.get("uFoliageLight")].slice(0, 3).map(v => +v.toFixed(4)), [0.5, 0.4, 0.3]);
    assert.ok(gl.uploads.get("uFoliageMotion") >= 3, "colour, shadow and AO pre-pass");
    const force = gl.values.get("uWindForce");
    assert.ok(Math.abs(force[0] - 0.6) < 1e-6 && Math.abs(force[1] - 0.8) < 1e-6 && Math.abs(force[2] - 0.4) < 1e-6 && force[3] === 2);
    // Two-sided: back faces drawn (cull face off around the draws, then back on).
    assert.ok(gl.toggles.filter(toggle => toggle === "disable CULL_FACE").length >= 3);
    // No MSAA here: hashed alpha, not alpha-to-coverage.
    assert.equal(defines(gl, "GF_ALPHA_COVERAGE").length, 0);
    assert.ok(foliage.some(source => source.includes("gfFoliageThreshold()")));
});

test("foliage: COLOR_0 is the wind mask (auto / vertexColor), height otherwise; not a tint then", () => {
    const colored = new Geometry3D({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], colors: [1, 0, 0, 1, 0.5, 0, 1, 0.2, 1, 1, 1, 1], indices: [0, 1, 2] });
    for (const [windMask, masked] of [["auto", true], ["vertexColor", true], ["height", false]]) {
        const { gl, renderer, scene, camera } = setup();
        scene.Add(new Mesh({ geometry: colored, material: new FoliageMaterial({ windMask }) }));
        renderer.Render(scene, camera);
        assert.equal(defines(gl, "GF_FOLIAGE_MASK").length > 0, masked, windMask);
        if (masked) assert.ok(defines(gl, "GF_FOLIAGE_MASK").some(source => source.includes("vInstanceColor = gfInstanceTint();")));
    }
    // Without COLOR_0, "auto" falls back to the height.
    const { gl, renderer, scene, camera } = setup();
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(1, 1), material: new FoliageMaterial() }));
    renderer.Render(scene, camera);
    assert.equal(defines(gl, "GF_FOLIAGE_MASK").length, 0);
    assert.ok(defines(gl, "GF_FOLIAGE").length > 0);
});

test("foliage: alpha-to-coverage over multisampled passes (alpha kept out of the target)", () => {
    const { gl, renderer, scene, camera } = setup({ samples: 4 });
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(1, 1), material: new FoliageMaterial({ alphaTest: 0.5 }) }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(1, 1), material: new FoliageMaterial(), transform: new Transform3D({ position: [2, 0, 0] }) }));
    renderer.Render(scene, camera);
    assert.ok(defines(gl, "GF_ALPHA_COVERAGE").length > 0);
    const on = gl.toggles.filter(toggle => toggle === "enable SAMPLE_ALPHA_TO_COVERAGE").length;
    const off = gl.toggles.filter(toggle => toggle === "disable SAMPLE_ALPHA_TO_COVERAGE").length;
    assert.equal(on, 1, "only the cut-out material");
    assert.equal(off, 1);
});

test("ggx foliage: GF_PBR with the foliage edits; no wet variant", () => {
    const { gl, renderer, scene, camera } = setup();
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(1, 1), material: new FoliageMaterial({ brdf: "ggx", wetness: 1 }) }));
    renderer.Render(scene, camera);
    assert.ok(defines(gl, "GF_PBR").some(source => source.includes("gfLightingPbr(") && source.includes("gfFoliageTranslucency(")));
    assert.equal(defines(gl, "GF_WET").length, 0);
});

test("scene.wind drives the wind without an Environment", () => {
    const { gl, renderer, scene, camera } = setup();
    scene.wind = { direction: [3, 4], strength: 2, gust: 0.5, time: 9 };
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(1, 1), material: new FoliageMaterial() }));
    renderer.Render(scene, camera);
    assert.deepEqual([...gl.values.get("uWindForce")].map(v => +v.toFixed(4)), [1.2, 1.6, 0.5, 9]);
    // An Environment wins.
    scene.environment = { state: { time: 1, wind: [0, 0, 0, 0], wetness: 0 } };
    renderer.Render(scene, camera);
    assert.deepEqual([...gl.values.get("uWindForce")], [0, 0, 0, 1]);
});

test("Grass3D: placement by the splat layer, sorted ranks, determinism, exclusions, root colour", () => {
    const ground = terrain();
    const grass = new Grass3D({ terrain: ground, density: 16, chunkSize: 8, seed: 4 });
    assert.ok(grass.count > 0);
    assert.equal(grass.meshes.length, 8, "only the left half (layer 0) has chunks");
    let blades = 0;
    for (const mesh of grass.meshes) {
        assert.ok(mesh instanceof InstancedMesh);
        assert.equal(mesh.grass, grass);
        assert.equal(mesh.material, grass.material);
        assert.ok(mesh.material instanceof FoliageMaterial && mesh.material.height === 1 && mesh.material.windMask === "height");
        for (let k = 1; k < mesh.ranks.length; k++) assert.ok(mesh.ranks[k] >= mesh.ranks[k - 1], "ranks ascend");
        for (let k = 0; k < mesh.count; k++) {
            assert.ok(mesh.matrices[k * 16 + 12] <= 0.01, "x in the left half");
            assert.equal(mesh.colors[k * 4 + 3], mesh.ranks[k], "the rank rides in the tint's alpha");
        }
        blades += mesh.count;
    }
    assert.equal(blades, grass.count);
    // Expected count: density x area (half of 32 x 32, the border cells half weighted).
    assert.ok(Math.abs(grass.count - 16 * 512) < 16 * 512 * 0.08, `${grass.count} blades`);
    // Root colour: the terrain's layer-0 colour inside the grass.
    const inner = grass.meshes.find(mesh => mesh.matrices[12] < -4);
    assert.deepEqual([...inner.colors.slice(0, 3)].map(v => +v.toFixed(3)), [0.1, 0.3, 0.05]);
    const again = new Grass3D({ terrain: ground, density: 16, chunkSize: 8, seed: 4 });
    assert.deepEqual(again.meshes.map(mesh => mesh.count), grass.meshes.map(mesh => mesh.count));
    assert.deepEqual([...again.meshes[0].matrices.slice(0, 32)], [...grass.meshes[0].matrices.slice(0, 32)]);
    const other = new Grass3D({ terrain: ground, density: 16, chunkSize: 8, seed: 5 });
    assert.notDeepEqual([...other.meshes[0].matrices.slice(0, 16)], [...grass.meshes[0].matrices.slice(0, 16)]);
    // Everywhere (-1), an exclusion strip, a mask.
    const everywhere = new Grass3D({ terrain: ground, density: 4, chunkSize: 8, layer: -1 });
    assert.equal(everywhere.meshes.length, 16);
    const path = new Grass3D({ terrain: ground, density: 4, chunkSize: 8, layer: -1, exclude: [{ path: [[-16, 0], [16, 0]], width: 4 }] });
    for (const mesh of path.meshes) for (let k = 0; k < mesh.count; k++) assert.ok(Math.abs(mesh.matrices[k * 16 + 14]) > 1.99);
    const mask = { width: 2, height: 2, channels: 1, bitDepth: 8, data: new Uint8Array([0, 0, 0, 0]) };
    assert.equal(new Grass3D({ terrain: ground, density: 4, layer: -1, maskData: mask }).count, 0);
    assert.throws(() => new Grass3D({ terrain: null }), TypeError);
});

/** A 16 m flat terrain with one layer of colour `color` and albedo `texture` (or none). */
function texturedTerrain(color, texture = null) {
    return new Terrain3D({ resolution: 17, size: [16, 16], heightScale: 0, layers: [{ color }], textures: [texture] });
}
const roots = grass => grass.meshes.flatMap(mesh => [...mesh.colors.slice(0, 3)].map(v => +v.toFixed(4)));

test("Grass3D root colour on a textured layer: the tint times the texture's average, re-read when it loads", () => {
    // Checker of two greens (stored values; no sRGB decode on a GF_SPLAT, non-sRGB texture).
    const data = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < 16; i++) data.set(i % 2 ? [40, 100, 20, 255] : [60, 140, 40, 255], i * 4);
    const pixels = { width: 4, height: 4, data };
    const textured = new Grass3D({ terrain: texturedTerrain([1, 1, 1], new Texture(pixels)), density: 4, chunkSize: 8, layer: -1, rootBlend: 1 });
    const expected = [50 / 255, 120 / 255, 30 / 255].map(v => +v.toFixed(4));
    assert.ok(textured.count > 0);
    for (const mesh of textured.meshes) for (let k = 0; k < mesh.ranks.length; k++) {
        assert.deepEqual([...mesh.colors.slice(k * 4, k * 4 + 3)].map(v => +v.toFixed(4)), expected, "not the white tint");
    }
    assert.deepEqual(textured.LayerColors().map(v => +v.toFixed(4)), expected);
    // A tint multiplies; an sRGB texture is averaged decoded (as the GPU samples it).
    const tinted = new Grass3D({ terrain: texturedTerrain([0.5, 1, 2], new Texture(pixels)), density: 1, layer: -1 });
    assert.deepEqual(tinted.LayerColors().map(v => +v.toFixed(4)), [25 / 255, 120 / 255, 60 / 255].map(v => +v.toFixed(4)));
    const srgb = new Grass3D({ terrain: texturedTerrain([1, 1, 1], new Texture(pixels, { colorSpace: "srgb" })), density: 1, layer: -1 });
    assert.deepEqual(srgb.LayerColors(), Texture.AverageColor(pixels, { decodeSrgb: true }));
    // A URL texture: the tint until the image is uploaded, then the roots are re-tinted once (Select).
    const url = new Texture("meadow.png");
    const loading = new Grass3D({ terrain: texturedTerrain([1, 1, 1], url), density: 4, chunkSize: 8, layer: -1, rootBlend: 1 });
    assert.ok(roots(loading).every(v => v === 1), "white until loaded");
    const versions = loading.meshes.map(mesh => mesh.version);
    loading.Select({ position: [0, 1, 0] });
    assert.deepEqual(loading.meshes.map(mesh => mesh.version), versions, "nothing re-uploaded while loading");
    url.Upload(RecordingGL(), pixels);
    loading.Select({ position: [0, 1, 0] });
    assert.deepEqual(roots(loading), roots(textured));
    assert.ok(loading.meshes.every((mesh, i) => mesh.version === versions[i] + 1));
    loading.Select({ position: [0, 1, 0] });
    assert.ok(loading.meshes.every((mesh, i) => mesh.version === versions[i] + 1), "once");
    // Untextured layers: the colour as it is, never refreshed.
    const plain = new Grass3D({ terrain: texturedTerrain([0.1, 0.3, 0.05]), density: 4, chunkSize: 8, layer: -1 });
    assert.deepEqual(plain.LayerColors(), [0.1, 0.3, 0.05]);
    assert.equal(plain.RefreshRootColors(), false);
    assert.equal(Math.fround(0.1), plain.meshes[0].colors[0]);
});

test("Grass3D.Select: per-chunk count from the density at the nearest point, fade, detail with hysteresis", () => {
    const ground = terrain();
    const grass = new Grass3D({ terrain: ground, density: 16, chunkSize: 8, layer: -1, lodDistance: 4, fadeStart: 20, fadeEnd: 30, detailDistance: 10 });
    const total = grass.meshes.map(mesh => mesh.ranks.length);
    grass.Select({ position: [0, 200, 0] });
    assert.equal(grass.stats.chunks, 0, "beyond fadeEnd: nothing");
    assert.ok(grass.meshes.every(mesh => mesh.count === 0));
    grass.Select({ position: [0, 1, 0] });
    const near = grass.meshes.map(mesh => mesh.count);
    assert.ok(near.some((count, i) => count === total[i]), "chunks around the camera draw every blade");
    assert.ok(near.some((count, i) => count > 0 && count < total[i]), "farther chunks draw only the first ranks");
    for (const mesh of grass.meshes) {
        if (!mesh.count || mesh.count === mesh.ranks.length) continue;
        const d = Math.max(0, Math.hypot(mesh.sphere[0], mesh.sphere[1] - 1, mesh.sphere[2]) - mesh.sphere[3]);
        const t = Math.min(1, Math.max(0, (d - 20) / 10)), density = (d > 4 ? (4 / d) ** 2 : 1) * (1 - t * t * (3 - 2 * t));
        assert.ok(mesh.ranks[mesh.count - 1] < density && (mesh.count === mesh.ranks.length || mesh.ranks[mesh.count] >= density));
    }
    assert.equal(grass.stats.blades, near.reduce((a, b) => a + b, 0));
    // Detail: the coarse blade past detailDistance x 1.1, back below x 0.9.
    const corner = grass.meshes[0];
    const distance = Math.max(0, Math.hypot(corner.sphere[0], corner.sphere[1] - 1, corner.sphere[2]) - corner.sphere[3]);
    assert.equal(corner.geometry, distance > 11 ? grass.coarse : grass.fine);
    assert.equal(Grass3D.Blade(4).vertexCount, 9);
    assert.equal(Grass3D.Blade(1).indices.length, 3);
    // Bounds stay those of every blade whatever the count (count changes need no re-upload).
    const bounds = corner.GetLocalBounds();
    grass.Select({ position: [0, 1, 0] });
    assert.equal(corner.GetLocalBounds(), corner.count ? bounds : null);
});

test("Grass3D: interaction spheres (fixed or following a transform), at most GRASS_MAX_INTERACTORS", () => {
    const follow = new Transform3D({ position: [1, 2, 3] });
    const grass = new Grass3D({ terrain: terrain(), density: 1, interactors: [
        { position: [5, 0, 5], radius: 1 }, { transform: follow, radius: 0.5 }, { position: [0, 0, 0] }, { position: [1, 1, 1], radius: 2 },
        { position: [2, 2, 2], radius: 2 }, { position: [3, 3, 3], radius: 2 }] });
    const out = new Float32Array(GRASS_MAX_INTERACTORS * 4);
    grass.InteractUniforms(out, 1);
    assert.deepEqual([...out], [5, 0, 5, 1, 1, 2, 3, 0.5, 1, 1, 1, 2, 2, 2, 2, 2]);
    follow.SetPosition(4, 5, 6);
    grass.InteractUniforms(out, 1);
    assert.equal(out[4], 1, "cached for the frame");
    grass.InteractUniforms(out, 2);
    assert.deepEqual([...out.slice(4, 8)], [4, 5, 6, 0.5]);
});

test("Grass3D in the renderer: GF_GRASS, selection once per frame, stats.grass, no re-upload when counts change", () => {
    const { gl, renderer, scene, camera } = setup({ renderer: { ao: true } });
    const grass = new Grass3D({ terrain: terrain(), density: 8, chunkSize: 8, lodDistance: 4, castShadow: true });
    for (const mesh of grass.meshes) scene.Add(mesh);
    renderer.Render(scene, camera);
    assert.ok(defines(gl, "GF_GRASS").some(source => source.includes("gfGrassLod(")));
    const stats = renderer.stats.grass;
    assert.equal(stats.fields, 1);
    assert.equal(stats.chunks, grass.stats.chunks);
    assert.equal(stats.blades, grass.stats.blades);
    assert.ok(stats.ms >= 0);
    assert.deepEqual([...gl.values.get("uGrassCamera")].slice(0, 3), [0, 3, 8]);
    assert.deepEqual([...gl.values.get("uGrassLod")], [4, 50, 70, 4]);
    assert.equal(gl.values.get("uGrassUp"), 0.5);
    // From above every chunk is in view: moving changes their counts, not their uploaded blades.
    camera.SetPosition(0, 16, 0.1);
    renderer.Render(scene, camera);
    const counts = grass.meshes.map(mesh => mesh.count), uploads = gl.buffers.length;
    assert.ok(counts.every(count => count > 0));
    camera.SetPosition(5, 12, 0.1);
    renderer.Render(scene, camera);
    assert.notDeepEqual(grass.meshes.map(mesh => mesh.count), counts);
    assert.equal(gl.buffers.slice(uploads).filter(length => length >= 16 * 8).length, 0, "no instance re-upload");
});

test("scene documents: Grass on a Terrain3D node, interactor node ids, settings.wind", () => {
    assert.equal(NODE_COMPONENT_SCHEMAS[GRASS_COMPONENT], Grass3D.schema);
    for (const item of Grass3D.schema.fields) assert.ok(item.description?.length > 8 && "default" in item, item.key);
    const document = new SceneDocument({
        format: "gameforgejs.scene", version: 1, dimension: "3d", name: "meadow",
        settings: { wind: { direction: [1, 0], strength: 0.5, gust: 0.2 } },
        nodes: [
            { id: "ground", type: "Terrain3D", name: "Ground", components: { Terrain: { resolution: 17, size: [16, 16] }, Grass: { density: 4, layer: -1, interactors: [{ node: "player", radius: 0.7 }] } } },
            { id: "player", type: "MeshInstance3D", name: "Player", transform: { position: [1, 0, 2] }, components: { Mesh: { type: "box" } } },
        ],
    });
    const manifest = document.ToManifest3D();
    assert.deepEqual(manifest.objects[0].components.Grass.interactors, [{ node: "player", radius: 0.7 }]);
    assert.deepEqual(manifest.wind, { direction: [1, 0], strength: 0.5, gust: 0.2 });
    const built = SceneManifest3D.Create(manifest);
    const node = built.nodes.get("ground");
    assert.ok(node.grass instanceof Grass3D);
    assert.ok(node.grass.meshes.length > 0 && node.grass.meshes.every(mesh => built.scene.objects.includes(mesh)));
    assert.equal(node.grass.interactors[0].transform, built.nodes.get("player").root);
    assert.deepEqual(built.scene.wind, { direction: [1, 0], strength: 0.5, gust: 0.2 });
    const out = node.grass.InteractUniforms(new Float32Array(16), 1);
    assert.deepEqual([...out.slice(0, 4)].map(v => +v.toFixed(3)), [1, 0, 2, 0.7]);
});
