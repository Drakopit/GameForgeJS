// M2: the gf_brdf include and the GF_PBR variant of the lit program (`brdf: "ggx"`), and M3: the
// glTF import opt-in (`materials: "pbr"`). Materials without `brdf` keep master's GL calls, shader
// sources and ledger (hashes recorded on master d6863ab).
import test from "node:test";
import assert from "node:assert/strict";
import {
    Mesh, InstancedMesh, PrimitiveMesh, StandardMaterial, ToonMaterial, SurfaceMaterial, WaterMaterial, Transform3D,
    BuiltinShaders, ShaderLibrary, Texture,
} from "../src/3d/index.js";
import { BRDF_MODELS, PBR_EDITS, PbrFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import {
    BrdfAlpha, DistributionGGX, VisibilitySmithGGXCorrelated, FresnelSchlick, BrdfF0, BrdfDiffuseColor, BrdfDirect, BrdfAmbient,
    BRDF_MIN_ROUGHNESS,
} from "../src/3d/Render3D/Material/Brdf.js";
import { ModelLoader } from "../src/3d/Assets/ModelLoader.js";
import { ModelMeshFactory } from "../src/3d/Model/ModelMeshFactory.js";
import { AssetManager } from "../src/core/Assets/AssetManager.js";
import { RenderLegacyScene, LogDigest, Sha256 } from "./support/LegacyScene.mjs";
import { BuildPbrChartGltf } from "./fixtures/pbr-chart-gltf.mjs";

/** RenderLegacyScene on master d6863ab: call-log and ledger hashes (shader sources included). */
const MASTER = Object.freeze({
    ldr: { calls: 1898, log: "12b0ba0d5ecffce3bb7bac13b6d5698c779cfea954486d00dfb2d2f54e73b31e", ledger: "03742bb9cc6085ff961a8a25d160e14b577fe1833262c714595bab29f0de01c2" },
    hdr: { calls: 1975, log: "f2ad50af2689a2ea40f04b32e49b934338314f6a67990fb481a05b66d6115f51", ledger: "383bd4726284091065337e8b4b01da85f9fa9909d976b19d6fb737172e8800c2" },
});
const HDR = { hdr: true, outputTransform: "aces-fit-srgb" };

const sources = log => log.filter(line => line.startsWith("shaderSource("));
const near = (actual, expected, epsilon = 1e-9, message = "") =>
    assert.ok(Math.abs(actual - expected) <= epsilon, `${message} ${actual} != ${expected}`);
const addMesh = (material, options = {}) => scene => scene.Add(new Mesh({
    geometry: PrimitiveMesh.Sphere(0.5), material, transform: new Transform3D({ position: [0, 2, 0] }), ...options,
}));

test("legacy unchanged: master's GL calls (shader sources included) and ledger, LDR and HDR", () => {
    for (const [key, options] of [["ldr", {}], ["hdr", HDR]]) {
        const { log, ledger } = RenderLegacyScene({ options });
        assert.equal(log.length, MASTER[key].calls, key);
        assert.equal(LogDigest(log), MASTER[key].log, key);
        assert.equal(Sha256(JSON.stringify(ledger)), MASTER[key].ledger, key);
        assert.equal(log.some(line => /GF_PBR|gfLightingPbr|gfDistributionGGX|uOrmOcclusion/.test(line)), false);
    }
    // brdf: "legacy" spelled out is the default.
    const unset = RenderLegacyScene({ extra: addMesh(new StandardMaterial({ roughness: 0.3 })) });
    const legacy = RenderLegacyScene({ extra: addMesh(new StandardMaterial({ roughness: 0.3, brdf: "legacy" })) });
    assert.deepEqual(legacy.log, unset.log);
});

test("the built-in sources are master's: gf_brdf / gf_pbr are library chunks only", () => {
    for (const [name, stages] of Object.entries(BuiltinShaders)) {
        for (const [stage, source] of Object.entries(stages)) {
            assert.equal(/GF_PBR|gfBrdf|gfDistributionGGX|gfLightingPbr/.test(source), false, `${name}.${stage}`);
        }
    }
    assert.match(ShaderLibrary.gf_brdf, /float gfDistributionGGX\(/);
    assert.match(ShaderLibrary.gf_brdf, /float gfVisibilitySmithGGXCorrelated\(/);
    assert.match(ShaderLibrary.gf_brdf, /vec3 gfFresnelSchlick\(/);
    assert.match(ShaderLibrary.gf_pbr, /#include <gf_brdf>/);
    assert.match(ShaderLibrary.gf_pbr, /vec3 gfLightingPbr\(/);
});

test("variant selection: brdf \"ggx\" on Standard / Surface materials selects GF_PBR, with the other variants", () => {
    assert.deepEqual([...BRDF_MODELS], ["legacy", "ggx"]);
    assert.equal(new StandardMaterial().brdf, "legacy");
    assert.throws(() => new StandardMaterial({ brdf: "phong" }), /brdf must be one of "legacy", "ggx"/);
    const material = new StandardMaterial();
    assert.throws(() => { material.brdf = "GGX"; }, RangeError);

    const pbr = RenderLegacyScene({ extra: scene => {
        addMesh(new StandardMaterial({ brdf: "ggx" }))(scene);
        addMesh(new SurfaceMaterial({ preset: "stone", brdf: "ggx" }), { transform: new Transform3D({ position: [2, 2, 0] }) })(scene);
        addMesh(new StandardMaterial({ brdf: "ggx", alphaTest: 0.5 }), { transform: new Transform3D({ position: [4, 2, 0] }) })(scene);
        const swarm = new InstancedMesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial({ brdf: "ggx" }), capacity: 2 });
        swarm.Add(new Transform3D({ position: [0, 4, 0] }).GetMatrix());
        scene.Add(swarm);
    } });
    const pbrSources = sources(pbr.log).filter(line => line.includes("#define GF_PBR"));
    // Fragment stages of: plain, alpha test, instanced (the vertex stages carry the define too).
    const fragments = pbrSources.filter(line => line.includes("gfLightingPbr("));
    assert.equal(fragments.length, 3);
    assert.ok(fragments.some(line => line.includes("#define GF_INSTANCED")));
    assert.ok(fragments.some(line => line.includes("#define GF_ALPHA_TEST")));
    assert.ok(pbr.log.includes("uniform1i(#u:uOrmOcclusion,1)"));
    assert.equal(pbr.renderer.variantShaders.standard.filter((_, flags) => flags & 64).length, 3);

    // Toon and water keep their own lighting: brdf is not read there.
    const other = RenderLegacyScene({ extra: scene => {
        addMesh(new ToonMaterial({ brdf: "ggx" }))(scene);
        addMesh(new WaterMaterial({ brdf: "ggx" }), { geometry: PrimitiveMesh.Plane(1, 1) })(scene);
    } });
    assert.equal(other.log.some(line => line.includes("GF_PBR")), false);
});

test("the gf_brdf include is in the GF_PBR program only, once, after gf_lights", () => {
    for (const { find } of PBR_EDITS) {
        const body = BuiltinShaders.standard.fragment.slice(BuiltinShaders.standard.fragment.lastIndexOf("\nvoid main() {"));
        assert.equal(body.split(find).length, 2, `edit point present once: ${find.trim()}`);
    }
    const source = PbrFragment(BuiltinShaders.standard.fragment.replace("\n", "\n#define GF_PBR\n"));
    assert.ok(source);
    for (const marker of ["float readShadow(", "vec3 gfLighting(", "float gfDistributionGGX(", "vec3 gfLightingPbr(", "uniform bool uOrmOcclusion;"]) {
        assert.equal(source.split(marker).length, 2, `${marker} once`);
    }
    assert.ok(source.indexOf("float gfDistributionGGX(") > source.indexOf("float readShadow("));
    assert.ok(source.indexOf("vec3 gfLightingPbr(") < source.lastIndexOf("void main() {"));
    assert.match(source, /float metallic = uHasOrmMap \? orm\.b \* uMetallic : uMetallic;/);
    assert.match(source, /uHasOrmMap && uOrmOcclusion \? orm\.r : 1\.0/);
    assert.match(source, /emissive \*= texture\(uEmissiveMap, surfaceUv\)\.rgb;/);
    assert.equal(source.includes("vec3 litColor = gfLighting("), false);
    // Not a built-in source (a project's own standard_fs): no variant, the caller falls back.
    assert.equal(PbrFragment("#version 300 es\nvoid main() {}"), null);
});

test("a project shader override without the edit points: one warning, legacy lighting", t => {
    const warn = t.mock.method(console, "warn", () => {});
    const custom = BuiltinShaders.standard.fragment.replace("vec3 litColor = gfLighting(", "vec3 litColor = 1.0 * gfLighting(");
    const result = RenderLegacyScene({ options: { assets: { shaders: { standard_fs: custom } } }, extra: addMesh(new StandardMaterial({ brdf: "ggx" })) });
    assert.equal(result.log.some(line => line.includes("gfLightingPbr")), false);
    assert.equal(warn.mock.calls.filter(call => /no GF_PBR variant/.test(call.arguments[0])).length, 1);
});

test("CPU reference: D, V and F at known values", () => {
    near(BrdfAlpha(0.5), 0.25);
    near(BrdfAlpha(0), BRDF_MIN_ROUGHNESS ** 2);
    // D: 1/π at alpha 1 everywhere; 1/(π α²) at the peak.
    for (const NoH of [0, 0.3, 1]) near(DistributionGGX(NoH, 1), 1 / Math.PI, 1e-12);
    near(DistributionGGX(1, 0.25), 1 / (Math.PI * 0.0625), 1e-9);
    near(DistributionGGX(0.8, 0.5), 0.25 / (Math.PI * (0.64 * (0.25 - 1) + 1) ** 2), 1e-12);
    // D is normalised: ∫ D(h) (n·h) dω = 1 over the hemisphere.
    for (const alpha of [0.1, 0.3, 0.6, 1]) {
        const steps = 20000;
        let sum = 0;
        for (let i = 0; i < steps; i++) {
            const theta = (i + 0.5) / steps * Math.PI / 2;
            sum += DistributionGGX(Math.cos(theta), alpha) * Math.cos(theta) * Math.sin(theta) * 2 * Math.PI * (Math.PI / 2 / steps);
        }
        near(sum, 1, 2e-3, `∫D cos at alpha ${alpha}`);
    }
    // V: 0.5 / (N·L √(N·V²(1−α²)+α²) + N·V √(N·L²(1−α²)+α²)); at alpha 1 it is 0.5 / (N·L + N·V).
    near(VisibilitySmithGGXCorrelated(1, 1, 1), 0.25);
    near(VisibilitySmithGGXCorrelated(0.5, 0.8, 1), 0.5 / 1.3, 1e-12);
    near(VisibilitySmithGGXCorrelated(1, 1, 0.2), 0.25, 1e-12);
    near(VisibilitySmithGGXCorrelated(0.5, 0.5, 0.5), 0.5 / (2 * 0.5 * Math.sqrt(0.25 * 0.75 + 0.25)), 1e-12);
    // F: f0 at normal incidence, 1 at grazing, (1 − cos)^5 between.
    near(FresnelSchlick(0.04, 1), 0.04);
    near(FresnelSchlick(0.04, 0), 1);
    near(FresnelSchlick(0.04, 0.5), 0.04 + 0.96 / 32, 1e-12);
    assert.deepEqual(BrdfF0([0.9, 0.5, 0.2], 0), [0.04, 0.04, 0.04]);
    assert.deepEqual(BrdfF0([0.9, 0.5, 0.2], 1), [0.9, 0.5, 0.2]);
    BrdfF0([0.9, 0.5, 0.2], 0.5).forEach((value, c) => near(value, (0.04 + [0.9, 0.5, 0.2][c]) / 2, 1e-12));
    assert.deepEqual(BrdfDiffuseColor([0.8, 0.4, 0.2], 0.25), [0.6000000000000001, 0.30000000000000004, 0.15000000000000002]);
});

test("CPU reference: the full evaluation at known values and energy bounds", () => {
    const Z = [0, 0, 1], light = [2, 2, 2];
    // Head-on, rough dielectric: (albedo + π · (1/π) · 1/4 · 0.04) · light = (albedo + 0.01) · light.
    BrdfDirect(Z, Z, Z, light, [0.5, 0.25, 0.1], 1, 0).forEach((value, c) => near(value, ([0.5, 0.25, 0.1][c] + 0.01) * 2, 1e-12));
    // Head-on, rough metal: no diffuse, π · (1/π) · 1/4 · albedo.
    BrdfDirect(Z, Z, Z, light, [0.8, 0.6, 0.4], 1, 1).forEach((value, c) => near(value, 0.25 * [0.8, 0.6, 0.4][c] * 2, 1e-12));
    // Head-on, smooth dielectric (roughness 0.5, alpha 0.25): π · D(1) · V(1,1) · F0.
    near(BrdfDirect(Z, Z, Z, [1, 1, 1], [0, 0, 0], 0.5, 0)[0], Math.PI * (1 / (Math.PI * 0.0625)) * 0.25 * 0.04, 1e-12);
    // Light behind the surface: nothing.
    assert.deepEqual(BrdfDirect(Z, Z, [0, 0, -1], light, [1, 1, 1], 0.5, 0), [0, 0, 0]);
    // A 45° light, viewer on the normal (H at 22.5°): each term by hand.
    const L = [Math.SQRT1_2, 0, Math.SQRT1_2];
    const NoL = Math.SQRT1_2, H = [Math.SQRT1_2 / Math.hypot(Math.SQRT1_2, 1 + Math.SQRT1_2), 0, (1 + Math.SQRT1_2) / Math.hypot(Math.SQRT1_2, 1 + Math.SQRT1_2)];
    const alpha = 0.3 ** 2, f0 = 0.04 + (0.7 - 0.04) * 0.4;
    const expected = ((0.7 * 0.6) + Math.PI * DistributionGGX(H[2], alpha) * VisibilitySmithGGXCorrelated(1, NoL, alpha) * FresnelSchlick(f0, H[2])) * NoL;
    near(BrdfDirect(Z, Z, L, [1, 1, 1], [0.7, 0.7, 0.7], 0.3, 0.4)[0], expected, 1e-12);
    // White furnace of the specular lobe (F = 1, metal, white): directional albedo ≤ 1, near 1 when smooth.
    const albedoOf = (roughness, view) => {
        const steps = 400;
        let sum = 0;
        for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
            const theta = (i + 0.5) / steps * Math.PI / 2, phi = (j + 0.5) / steps * 2 * Math.PI;
            const l = [Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi), Math.cos(theta)];
            // BrdfDirect returns (π·f)·N·L for unit light: divide π back out for the hemisphere integral.
            sum += BrdfDirect(Z, view, l, [1, 1, 1], [1, 1, 1], roughness, 1)[0] / Math.PI
                * Math.sin(theta) * (Math.PI / 2 / steps) * (2 * Math.PI / steps);
        }
        return sum;
    };
    // Alpha 1 seen head-on: D = 1/π, V = 1/(2(1 + μ)), so E = ∫ μ/(1 + μ) dμ = 1 − ln 2 (single scattering).
    near(albedoOf(1, Z), 1 - Math.LN2, 2e-3, "E(alpha 1, head-on)");
    const smooth = albedoOf(0.3, [Math.sin(0.5), 0, Math.cos(0.5)]);
    assert.ok(smooth <= 1.01 && smooth > 0.9, `roughness 0.3 albedo ${smooth}`);
    // Ambient: irradiance x albedo x (1 − metallic) x ao.
    BrdfAmbient([0.5, 0.5, 0.5], [0.8, 0.4, 0.2], 0.5, 0.5).forEach((value, c) => near(value, 0.5 * [0.8, 0.4, 0.2][c] * 0.5 * 0.5, 1e-12));
    assert.deepEqual(BrdfAmbient([1, 1, 1], [0.8, 0.4, 0.2], 1), [0, 0, 0]);
});

test("ggx materials: emissive map multiplies emissiveColor (white by default), glTF style", () => {
    const map = new Texture({ width: 2, height: 2 });
    assert.deepEqual(new StandardMaterial({ brdf: "ggx", emissiveMap: map }).emissiveColor, [1, 1, 1]);
    assert.deepEqual(new StandardMaterial({ brdf: "ggx", emissiveMap: map, emissiveColor: [0.5, 0, 0] }).emissiveColor, [0.5, 0, 0]);
    assert.deepEqual(new StandardMaterial({ brdf: "ggx" }).emissiveColor, [0, 0, 0]);
    assert.deepEqual(new StandardMaterial({ emissiveMap: map }).emissiveColor, [0, 0, 0], "legacy: additive, black by default");
});

test("M3 glTF import: materials \"pbr\" maps pbrMetallicRoughness to ggx materials", () => {
    const info = (source, extra = {}) => ({ source, sampler: null, ...extra });
    const mr = { image: { width: 4, height: 4 } }, occlusion = { image: { width: 4, height: 4 } };
    const gltf = {
        name: "brass", baseColorFactor: [0.9, 0.7, 0.3, 1], metallicFactor: 0.8, roughnessFactor: 0.35,
        baseColorTexture: info({ image: { width: 4, height: 4 } }), metallicRoughnessTexture: info(mr),
        normalTexture: info({ image: { width: 4, height: 4 } }, { scale: 0.6 }), occlusionTexture: info(occlusion),
        emissiveTexture: info({ image: { width: 4, height: 4 } }), emissiveFactor: [1, 0.5, 0],
        extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2 } }, alphaMode: "MASK", alphaCutoff: 0.4,
    };
    const material = ModelMeshFactory.CreateMaterial({ material: gltf }, 0, "m", { materials: "pbr" });
    assert.equal(material.brdf, "ggx");
    assert.deepEqual(material.albedoColor, [0.9, 0.7, 0.3, 1]);
    assert.equal(material.metallic, 0.8);
    assert.equal(material.roughness, 0.35);
    assert.equal(material.normalScale, 0.6);
    assert.deepEqual(material.emissiveColor, [2, 1, 0]);
    assert.equal(material.alphaTest, 0.4);
    assert.equal(material.ormMap, material.metallicRoughnessTexture);
    assert.equal(material.ormOcclusion, false, "separate occlusion: MR.r is not occlusion");
    assert.ok(material.aoMap);
    assert.deepEqual([material.albedoMap, material.emissiveMap, material.normalMap, material.ormMap, material.aoMap].map(map => map.colorSpace),
        ["srgb", "srgb", "linear", "linear", "linear"], "implies textureColorSpaces");
    // Occlusion packed with metallic-roughness (one image): the ORM path reads R as occlusion.
    const packed = ModelMeshFactory.CreateMaterial({ material: { ...gltf, occlusionTexture: info(mr) } }, 0, "m", { materials: "pbr" });
    assert.equal(packed.ormOcclusion, true);
    assert.equal(packed.aoMap, null);
    // No material: the glTF default (white, metallic 1, roughness 1).
    const fallback = ModelMeshFactory.CreateMaterial({}, 0, "m", { materials: "pbr" });
    assert.deepEqual([fallback.brdf, fallback.metallic, fallback.roughness], ["ggx", 1, 1]);
    // The default import is today's.
    const legacy = ModelMeshFactory.CreateMaterial({ material: gltf }, 0, "m");
    assert.equal(legacy.brdf, "legacy");
    assert.equal(legacy.albedoMap.colorSpace, undefined);
    assert.equal(legacy.alphaTest, 0);
});

test("M3: a generated glTF with known factors imports as the ggx chart and draws GF_PBR", async () => {
    const sphere = PrimitiveMesh.Sphere(0.5, { widthSegments: 8, heightSegments: 4 });
    const cells = [0, 1].flatMap(metallic => [0.2, 0.9].map(roughness => ({
        translation: [roughness * 4, metallic * 2, 0], baseColorFactor: [0.9, 0.55, 0.25, 1], metallicFactor: metallic, roughnessFactor: roughness,
    })));
    const { gltf, buffer } = BuildPbrChartGltf(sphere, cells);
    const assets = AssetManager.instance ?? new AssetManager();
    assets.models.pbrChart = await ModelLoader.Parse(gltf, [buffer]);
    assert.throws(() => ModelMeshFactory.FromAsset("pbrChart", { materials: "metal" }), /materials must be "legacy" or "pbr"/);
    const model = ModelMeshFactory.FromAsset("pbrChart", { materials: "pbr" });
    assert.deepEqual(model.meshes.map(mesh => [mesh.material.brdf, mesh.material.metallic, mesh.material.roughness]),
        cells.map(cell => ["ggx", cell.metallicFactor, cell.roughnessFactor]));
    const result = RenderLegacyScene({ options: HDR, extra: scene => model.AddTo(scene) });
    assert.ok(sources(result.log).some(line => line.includes("#define GF_PBR") && line.includes("gfLightingPbr(")));
    const defaults = ModelMeshFactory.FromAsset("pbrChart");
    assert.ok(defaults.meshes.every(mesh => mesh.material.brdf === "legacy"));
    delete assets.models.pbrChart;
});
