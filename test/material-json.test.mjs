// SC1-04: a scene's Material JSON names each texture slot's colour space (`colorSpace`, sRGB albedo
// and emissive by default under `brdf: "ggx"`), and a model node's `material.import: "pbr"` reaches
// ModelMeshFactory (M3). Scenes written before SC1-04 draw the GL calls they drew on master.
import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../src/3d/index.js";
import { MATERIAL_COLOR_SPACES, MATERIAL_IMPORT_MODES, MATERIAL_SLOT_COLOR_SPACES, ModelMeshFactory, PrimitiveMesh, SceneManifest3D } from "../src/3d/index.js";
import { ModelLoader } from "../src/3d/Assets/ModelLoader.js";
import { AssetManager } from "../src/core/Assets/AssetManager.js";
import { IMAGES, LEGACY_TEXTURED, MaterialFrames, MaterialScene, Resolver } from "./support/MaterialScene.mjs";
import { BuildPbrChartGltf } from "./fixtures/pbr-chart-gltf.mjs";

/** MaterialFrames of the legacy scene below on master 11e90ec (before SC1-04). */
const MASTER_LEGACY = Object.freeze({ calls: 1363, hash: "fa647741b92aad60e3f34ee0fe42ca96101829045a6e974c50fc448b0e06b3b4" });
const LEGACY_SCENE = () => MaterialScene([
    undefined, LEGACY_TEXTURED, { ...LEGACY_TEXTURED, type: "toon" }, { type: "surface", preset: "metal", albedoMap: "albedo" },
    { type: "water", normalMap: "normal" }, { albedoMap: "albedo", anisotropy: 4 },
]);
const SLOTS = ["albedoMap", "normalMap", "roughnessMap", "aoMap", "ormMap", "heightMap", "emissiveMap"];
const spaces = material => Object.fromEntries(SLOTS.map(slot => [slot, material[slot]?.colorSpace]));

test("legacy scenes: master's GL calls, texture uploads included (no colour space without brdf ggx)", () => {
    const { log, hash } = MaterialFrames(engine, LEGACY_SCENE());
    assert.equal(log.length, MASTER_LEGACY.calls);
    assert.equal(hash, MASTER_LEGACY.hash);
    assert.equal(log.some(line => line.startsWith("texStorage2D(")), false, "unsized RGBA uploads only");
    const material = SceneManifest3D.CreateMaterial(LEGACY_TEXTURED, Resolver(engine.Texture));
    assert.deepEqual(spaces(material), Object.fromEntries(SLOTS.map(slot => [slot, undefined])));
});

test("brdf ggx: albedo and emissive sRGB, data maps linear; colorSpace overrides per slot", () => {
    assert.deepEqual(MATERIAL_COLOR_SPACES, ["srgb", "linear"]);
    // SC2-10 added the puddle mask slot (linear), drawn by wet ggx materials only.
    // AAA-10 added the water flow map slot (linear).
    assert.deepEqual(Object.keys(MATERIAL_SLOT_COLOR_SPACES).sort(), [...SLOTS, "puddleMask", "flowMap"].sort());
    assert.equal(MATERIAL_SLOT_COLOR_SPACES.puddleMask, "linear");
    const ggx = SceneManifest3D.CreateMaterial({ ...LEGACY_TEXTURED, brdf: "ggx" }, Resolver(engine.Texture));
    assert.deepEqual(spaces(ggx), { albedoMap: "srgb", normalMap: "linear", roughnessMap: "linear", aoMap: "linear", ormMap: "linear", heightMap: "linear", emissiveMap: "srgb" });
    // Surface materials take brdf too.
    const surface = SceneManifest3D.CreateMaterial({ type: "surface", brdf: "ggx", albedoMap: "albedo", ormMap: "orm" }, Resolver(engine.Texture));
    assert.deepEqual([surface.albedoMap.colorSpace, surface.ormMap.colorSpace], ["srgb", "linear"]);
    // An explicit slot wins, in both directions; a legacy material may opt one slot in.
    const override = SceneManifest3D.CreateMaterial({ brdf: "ggx", albedoMap: "albedo", ormMap: "orm", colorSpace: { albedoMap: "linear" } }, Resolver(engine.Texture));
    assert.deepEqual([override.albedoMap.colorSpace, override.ormMap.colorSpace], ["linear", "linear"]);
    const legacy = SceneManifest3D.CreateMaterial({ albedoMap: "albedo", normalMap: "normal", colorSpace: { albedoMap: "srgb" } }, Resolver(engine.Texture));
    assert.deepEqual([legacy.albedoMap.colorSpace, legacy.normalMap.colorSpace], ["srgb", undefined]);
    // anisotropy still applies; one image in two colour spaces is two textures.
    const both = Resolver(engine.Texture);
    const a = SceneManifest3D.CreateMaterial({ brdf: "ggx", albedoMap: "albedo", anisotropy: 8 }, both);
    const b = SceneManifest3D.CreateMaterial({ albedoMap: "albedo", anisotropy: 8 }, both);
    assert.equal(a.albedoMap.anisotropy, 8);
    assert.notEqual(a.albedoMap, b.albedoMap);
    // "" is no map; the scene-only keys do not reach the material.
    const empty = SceneManifest3D.CreateMaterial({ brdf: "ggx", albedoMap: "", colorSpace: {} }, Resolver(engine.Texture));
    assert.equal(empty.albedoMap, null);
    assert.equal("colorSpace" in empty || "import" in empty, false);
});

test("sRGB ramp: a ggx scene material's albedo is stored SRGB8_ALPHA8, its ORM RGBA8", () => {
    const { log } = MaterialFrames(engine, MaterialScene([{ ...LEGACY_TEXTURED, brdf: "ggx" }]));
    const storage = log.filter(line => line.startsWith("texStorage2D("));
    const stored = (format, image) => storage.some(line => line.endsWith(`,${format},${image.width},4)`));
    assert.ok(stored("SRGB8_ALPHA8", IMAGES.albedo), storage.join("\n"));
    assert.ok(stored("SRGB8_ALPHA8", IMAGES.emissive));
    for (const name of ["normal", "orm", "ao", "height", "rough"]) assert.ok(stored("RGBA8", IMAGES[name]), name);
    assert.equal(storage.length, SLOTS.length, "every slot takes the explicit upload");
    assert.ok(log.some(line => line.includes("#define GF_PBR")));
});

test("invalid colorSpace entries fail with their path; a lenient resolver warns and keeps the default", t => {
    const strict = Resolver(engine.Texture);
    assert.throws(() => SceneManifest3D.CreateMaterial({ albedoMap: "albedo", colorSpace: { albedoMap: "rec709" } }, strict), /material\.colorSpace\.albedoMap must be "srgb" or "linear", got "rec709"/);
    assert.throws(() => SceneManifest3D.CreateMaterial({ colorSpace: { diffuse: "srgb" } }, strict), /material\.colorSpace\.diffuse is not a texture slot/);
    assert.throws(() => SceneManifest3D.CreateMaterial({ colorSpace: "srgb" }, strict), /material\.colorSpace must be an object/);
    const warn = t.mock.method(console, "warn", () => {});
    const material = SceneManifest3D.CreateMaterial({ brdf: "ggx", albedoMap: "albedo", colorSpace: { albedoMap: "rec709" } }, Resolver(engine.Texture, { lenient: true }));
    assert.equal(material.albedoMap.colorSpace, "srgb");
    assert.equal(warn.mock.callCount(), 1);
});

test("model nodes: material.import \"pbr\" is FromAsset({ materials: \"pbr\" }) (the M3 chart), legacy by default", async () => {
    assert.deepEqual(MATERIAL_IMPORT_MODES, ["legacy", "pbr"]);
    const sphere = PrimitiveMesh.Sphere(0.5, { widthSegments: 8, heightSegments: 4 });
    const cells = [0, 1].flatMap(metallic => [0.2, 0.9].map(roughness => ({
        translation: [roughness * 4, metallic * 2, 0], baseColorFactor: [0.9, 0.55, 0.25, 1], metallicFactor: metallic, roughnessFactor: roughness,
    })));
    const { gltf, buffer } = BuildPbrChartGltf(sphere, cells);
    const assets = AssetManager.instance ?? new AssetManager();
    assets.models.chart = await ModelLoader.Parse(gltf, [buffer]);
    const resolver = { ...Resolver(engine.Texture), model: name => name === "chart" };
    const build = material => SceneManifest3D.BuildObject({ model: "chart", ...(material ? { material } : {}) }, { assets: resolver });
    const factors = result => result.materials.map(material => [material.brdf, material.metallic, material.roughness, ...material.albedoColor]);
    const reference = ModelMeshFactory.FromAsset("chart", { materials: "pbr" }).meshes.map(mesh => mesh.material);
    const pbr = build({ import: "pbr" });
    assert.deepEqual(factors(pbr), reference.map(material => [material.brdf, material.metallic, material.roughness, ...material.albedoColor]));
    for (const [index, cell] of cells.entries()) {
        const [brdf, metallic, roughness, ...albedo] = factors(pbr)[index];
        assert.equal(brdf, "ggx");
        assert.ok(Math.abs(metallic - cell.metallicFactor) <= 0.05 && Math.abs(roughness - cell.roughnessFactor) <= 0.05);
        albedo.forEach((value, channel) => assert.ok(Math.abs(value - cell.baseColorFactor[channel]) <= 0.05));
    }
    assert.ok(build().materials.every(material => material.brdf === "legacy"), "no import: today's materials");
    assert.ok(build({ import: "legacy" }).materials.every(material => material.brdf === "legacy"));
    // Toon conversion and model features keep the import.
    const toon = build({ import: "pbr", type: "toon", alphaTest: 0.3 });
    assert.ok(toon.materials.every(material => material.type === "toon" && material.alphaTest === 0.3 && material.metallic === reference[toon.materials.indexOf(material)].metallic));
    // An explicit colour replaces the model's materials, as before.
    assert.ok(build({ import: "pbr", albedoColor: [1, 0, 0, 1] }).materials.every(material => material.brdf === "legacy"));
    assert.throws(() => build({ import: "gltf" }), /material\.import must be "legacy" or "pbr", got "gltf"/);
    delete assets.models.chart;
});
