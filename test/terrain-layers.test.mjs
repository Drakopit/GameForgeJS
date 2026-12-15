// AAA-05: the layered terrain material (rules, PBR layer maps, triplanar, height blend, hex tiling,
// detail fade): opt-in material state, the CPU rules (Terrain3D.layerWeights, Grass3D), the
// GF_TERRAIN_LAYERS fragment edit and its programs, the schema and the scene pipeline. Real-GL
// measurements: scripts/terrain-layers-check.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Terrain3D, TerrainMaterial, Grass3D, SceneManifest3D, WebGL3DRenderer, Scene3D, PerspectiveCamera, DirectionalLight, BuiltinShaders, Texture,
} from "../src/3d/index.js";
import { ResolveTerrainRules, TerrainCoverage, TerrainLayerWeights, TerrainNoise, TERRAIN_RULE_OPEN } from "../src/3d/Terrain/TerrainLayers.js";
import { TerrainLayersFragment, TERRAIN_LAYER_UNITS } from "../src/3d/Render3D/Shader/TerrainLayerVariant.js";
import { SplatFragment } from "../src/3d/Render3D/Shader/SplatVariant.js";
import { PbrFragment, WetFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";
import { AssetManager, SceneDocument } from "../src/core/index.js";
import { RecordingGL } from "./support/RecordingGL.mjs";

/** A ramp along x: flat for x < 0, then rising at `degrees` (a side x side map over 32 m). */
function ramp(side, degrees, size = 32) {
    const data = new Float32Array(side * side), tan = Math.tan(degrees * Math.PI / 180);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        const x = (i / (side - 1) - 0.5) * size;
        data[j * side + i] = Math.max(0, x) * tan / 20;
    }
    return { width: side, height: side, data };
}

function TracingGL() {
    const gl = RecordingGL(), sources = [];
    return new Proxy(gl, {
        get(target, key) {
            if (key === "sources") return sources;
            if (key === "shaderSource") return (_, source) => sources.push(source);
            return target[key];
        },
    });
}

function render(meshes) {
    const gl = TracingGL();
    const canvas = { width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl };
    const renderer = new WebGL3DRenderer(canvas, { assets: null });
    const scene = new Scene3D();
    scene.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35] }));
    for (const mesh of meshes) scene.Add(mesh);
    renderer.Render(scene, new PerspectiveCamera({ position: [0, 30, 50], target: [0, 0, 0], far: 400, aspect: 16 / 9 }));
    return { gl, renderer };
}

const ROCK = { slope: [35, 90], softness: { slope: 2 } };

/* Material ------------------------------------------------------------------------------------- */

test("TerrainMaterial: not layered by default (the SC1-07 material); each AAA-05 option turns it on", () => {
    const plain = new TerrainMaterial({ layers: [{ color: [1, 0, 0], tiling: 3 }, { roughness: 0.5 }], textures: [{ isTexture: true }] });
    assert.equal(plain.layered, false);
    assert.equal(plain.layerUniforms, null);
    assert.equal(plain.hasLayerRules, false);
    const map = { isTexture: true };
    for (const options of [
        { layers: [{}, { rules: ROCK }] }, { layers: [{ triplanar: 40 }] }, { layers: [{}], layerMaps: [{ normal: map }] },
        { layers: [{}], layerMaps: [{ height: map }] }, { layers: [{ packedMap: map }] }, { heightBlend: 4 }, { antiTiling: "hex" }, { detailFade: [20, 60] },
    ]) {
        const material = new TerrainMaterial(options);
        assert.equal(material.layered, true, JSON.stringify(Object.keys(options)));
        assert.ok(material.layerUniforms);
    }
    // Strings (unresolved resource names) and a disabled rule set do not count.
    assert.equal(new TerrainMaterial({ layers: [{ normalMap: "rock_n", rules: { enabled: false } }] }).layered, false);
    assert.equal(new TerrainMaterial({ antiTiling: "voronoi" }).antiTiling, "none");
});

test("TerrainMaterial: layered uniforms pack maps, triplanar, rules and the blend settings", () => {
    const map = { isTexture: true };
    const material = new TerrainMaterial({
        layers: [{ tiling: 2 }, { tiling: 5, normalScale: 2, triplanar: 30, rules: { ...ROCK, height: [1, 9], facing: { direction: [0, 0, -2], min: 0.3 }, noise: { scale: 4, threshold: 0.6, seed: 2 }, strength: 0.5 } }],
        textures: [map, null], layerMaps: [null, { normal: map, roughness: map }], heightBlend: 8, antiTiling: "hex", hexScale: 2, detailFade: [30, 10], triplanarSharpness: 6,
    });
    const u = material.layerUniforms;
    assert.deepEqual([...u.tiling.subarray(0, 2)], [2, 5]);
    assert.deepEqual([...u.maps.subarray(0, 8)], [1, 0, 0, 1000, 0, 2, 1, 30]);
    assert.deepEqual([...u.slope.subarray(4, 8)], [35, TERRAIN_RULE_OPEN, 2, 0.5]);
    assert.deepEqual([...u.slope.subarray(0, 4)], [0, 0, 0, 0], "layer 0: no rules");
    assert.deepEqual([...u.height.subarray(4, 7)], [1, 9, 1]);
    assert.deepEqual([...u.facing.subarray(4, 8)].map(v => +v.toFixed(3)), [0, 0, -1, 0.3]);
    assert.deepEqual([...u.noise.subarray(4, 8)].map(v => +v.toFixed(3)), [4, 0.6, 0.15, 2]);
    assert.deepEqual([...u.blend], [8, 6, 2, 0]);
    assert.deepEqual(material.detailFade, [30, 30.001], "an end before the start is moved after it");
});

/* Rules ------------------------------------------------------------------------------------------ */

test("ResolveTerrainRules: open bounds, normalised facing, clamped values; null without rules", () => {
    assert.equal(ResolveTerrainRules(null), null);
    assert.equal(ResolveTerrainRules([]), null);
    assert.equal(ResolveTerrainRules({ enabled: false, slope: [10, 20] }), null);
    const open = ResolveTerrainRules({});
    assert.deepEqual(open.slope, [-TERRAIN_RULE_OPEN, TERRAIN_RULE_OPEN]);
    assert.deepEqual(open.height, [-TERRAIN_RULE_OPEN, TERRAIN_RULE_OPEN]);
    assert.equal(open.facing, null);
    assert.equal(open.noise, null);
    const rules = ResolveTerrainRules({ slope: [20, 60], height: [null, 5], facing: { direction: [0, 3, 4], min: 3 }, noise: { scale: 0 }, strength: 4 });
    assert.deepEqual(rules.slope, [20, 60]);
    assert.deepEqual(rules.height, [-TERRAIN_RULE_OPEN, 5]);
    assert.deepEqual(rules.facing, { direction: [0, 0.6, 0.8], min: 1 });
    assert.equal(rules.noise, null, "scale 0: no noise");
    assert.equal(rules.strength, 1);
});

test("TerrainCoverage / TerrainLayerWeights: bands by slope, height and facing; later layers cover earlier ones; weights sum to 1", () => {
    const flat = [0, 1, 0], steep = [Math.sin(1), Math.cos(1), 0]; // 57.3°
    const rock = ResolveTerrainRules(ROCK);
    assert.equal(TerrainCoverage(rock, flat, 0, 0, 0), 0);
    assert.equal(TerrainCoverage(rock, steep, 0, 0, 0), 1);
    const edge = TerrainCoverage(rock, [Math.sin(35 * Math.PI / 180), Math.cos(35 * Math.PI / 180), 0], 0, 0, 0);
    assert.ok(Math.abs(edge - 0.5) < 1e-9, "the middle of the band edge");
    const high = ResolveTerrainRules({ height: [10, Infinity], softness: { height: 1 } });
    assert.equal(TerrainCoverage(high, flat, 5, 0, 0), 0);
    assert.equal(TerrainCoverage(high, flat, 20, 0, 0), 1);
    const north = ResolveTerrainRules({ facing: { direction: [0, 0, -1], min: 0.5 } });
    assert.equal(TerrainCoverage(north, [0, 0.6, -0.8], 0, 0, 0), 1);
    assert.equal(TerrainCoverage(north, [0, 0.6, 0.8], 0, 0, 0), 0);
    // Noise: a 0..1 field, so a threshold 0.5 mask covers part of the ground.
    const patches = ResolveTerrainRules({ noise: { scale: 2, threshold: 0.5, softness: 0.05 } });
    let covered = 0;
    for (let k = 0; k < 400; k++) {
        const value = TerrainNoise(k * 0.37, k * 0.11);
        assert.ok(value >= 0 && value <= 1);
        covered += TerrainCoverage(patches, flat, 0, k * 0.73, k * 0.29);
    }
    assert.ok(covered > 60 && covered < 340, `covered ${covered} of 400`);
    // Painted: half layer 0, half layer 1; layer 3 (rock) covers on steep ground only.
    const rules = [null, null, null, rock];
    assert.deepEqual(Array.from(TerrainLayerWeights([2, 2, 0, 0], rules, flat, 0, 0, 0)), [0.5, 0.5, 0, 0]);
    assert.deepEqual(Array.from(TerrainLayerWeights([2, 2, 0, 0], rules, steep, 0, 0, 0)), [0, 0, 0, 1]);
    assert.deepEqual(Array.from(TerrainLayerWeights([0, 0, 0, 0], rules, flat, 0, 0, 0)), [1, 0, 0, 0], "nothing painted: layer 0");
    // Order: a later layer with rules covers an earlier one.
    const both = [null, ResolveTerrainRules({}), null, rock];
    assert.deepEqual(Array.from(TerrainLayerWeights([1, 0, 0, 0], both, steep, 0, 0, 0)), [0, 0, 0, 1]);
    assert.deepEqual(Array.from(TerrainLayerWeights([1, 0, 0, 0], both, flat, 0, 0, 0)), [0, 1, 0, 0]);
});

test("Terrain3D.layerWeights: the painted weights when no layer has rules; the rules per sample otherwise", () => {
    const heights = ramp(65, 50);
    const plain = new Terrain3D({ heights, size: [32, 32], heightScale: 20, layers: [{}, {}] });
    assert.equal(plain.layerWeights, plain.weights, "no rules: the same array");
    const terrain = new Terrain3D({ heights, size: [32, 32], heightScale: 20, layers: [{}, {}, {}, { rules: ROCK }] });
    assert.notEqual(terrain.layerWeights, terrain.weights);
    assert.deepEqual(terrain.LayerWeightsAt(-8, 0), [1, 0, 0, 0], "flat: painted layer 0");
    const up = terrain.LayerWeightsAt(8, 0);
    assert.ok(up[3] > 0.999 && up[0] < 0.001, `50° ramp: rock ${up}`);
    // Sculpting flat refreshes the weights of that region only.
    const values = new Float32Array(terrain.heights);
    for (let j = 0; j < 65; j++) for (let i = 40; i < 65; i++) values[j * 65 + i] = values[j * 65 + 40];
    terrain.SetHeights(values, { i0: 40, j0: 0, i1: 64, j1: 64 });
    assert.ok(terrain.LayerWeightsAt(12, 0)[0] > 0.999, "flattened: grass again");
    assert.ok(terrain.LayerWeightsAt(2, 0)[3] > 0.999, "the ramp below stays rock");
    // Painting changes the base under the rules.
    const splat = { width: 1, height: 1, channels: 4, bitDepth: 8, data: new Uint8Array([0, 255, 0, 0]) };
    terrain.SetWeights(splat);
    assert.deepEqual(terrain.LayerWeightsAt(-8, 0), [0, 1, 0, 0]);
    assert.ok(terrain.LayerWeightsAt(2, 0)[3] > 0.999);
});

test("Grass3D: `layer` reads the weights after the rules (no blades where rock covers the grass layer)", () => {
    const heights = ramp(65, 50);
    const count = rules => {
        const terrain = new Terrain3D({ heights, size: [32, 32], heightScale: 20, layers: [{}, {}, {}, rules ? { rules: ROCK } : {}] });
        const grass = new Grass3D({ terrain, density: 6, layer: 0, seed: 1 });
        let steep = 0, flat = 0;
        for (const mesh of grass.meshes) for (let k = 0; k < mesh.count; k++) {
            const x = mesh.matrices[k * 16 + 12];
            if (x > 1) steep++;
            else if (x < -0.5) flat++;
        }
        return { flat, steep };
    };
    const without = count(false), withRules = count(true);
    assert.ok(without.steep > 500, `without rules the ramp has grass (${without.steep})`);
    assert.ok(withRules.steep < 20, `with the rock rule it has (nearly) none (${withRules.steep})`);
    assert.ok(Math.abs(withRules.flat - without.flat) <= without.flat * 0.02, `the flat part keeps its grass (${withRules.flat} vs ${without.flat})`);
});

/* Shader --------------------------------------------------------------------------------------------- */

test("TerrainLayersFragment: applies on the legacy, GF_PBR, GF_IBL and GF_WET fragments; refuses GF_SPLAT and foreign ones", () => {
    const fragment = BuiltinShaders.standard.fragment;
    const pbr = PbrFragment(fragment);
    for (const [name, source] of Object.entries({ legacy: fragment, pbr, ibl: IblFragment(pbr), wet: WetFragment(pbr), iblWet: WetFragment(IblFragment(pbr)) })) {
        const layered = TerrainLayersFragment(source);
        assert.ok(layered, name);
        for (const edit of ["gfTerrainLayers(vInstanceColor);", "vec4(gfTerrainAlbedo, 1.0)", "normal = gfTerrainNormal;", "roughness = clamp(gfTerrainRoughness", "metallic = gfTerrainMetallic;", "ao *= gfTerrainAo;"])
            assert.ok(layered.includes(edit), `${name}: ${edit}`);
        const main = layered.lastIndexOf("\nvoid main() {");
        assert.ok(layered.indexOf("ao *= gfTerrainAo;") < layered.indexOf("vec3 litColor = ", main), `${name}: occlusion before lighting`);
        assert.equal(TerrainLayersFragment(layered), null, "applied once");
        assert.equal(TerrainLayersFragment(SplatFragment(source)), null, "not over GF_SPLAT");
    }
    assert.equal(TerrainLayersFragment("#version 300 es\nvoid main() {}"), null);
    assert.deepEqual([...TERRAIN_LAYER_UNITS], [11, 12, 13]);
});

test("GF_TERRAIN_LAYERS: a layered terrain draws its variant; a plain terrain draws exactly GF_SPLAT", () => {
    const heights = ramp(33, 40);
    const plain = new Terrain3D({ heights, size: [32, 32], heightScale: 20, layers: [{}, {}] });
    const a = render(plain.meshes);
    assert.ok(a.gl.sources.some(source => source.includes("gfSplat(")));
    assert.ok(a.gl.sources.every(source => !source.includes("GF_TERRAIN_LAYERS") && !source.includes("gfTerrainLayers") && !source.includes("sampler2DArray uLayer")));
    assert.ok(![...a.gl.uploads.keys()].some(name => name.startsWith("uLayer") || name.startsWith("uRule") || name.startsWith("uTerrain")), "no layered uniforms");

    const layered = new Terrain3D({ heights, size: [32, 32], heightScale: 20, heightBlend: 8, layers: [{}, {}, {}, { rules: ROCK, triplanar: 30 }] });
    const b = render(layered.meshes);
    const fragment = b.gl.sources.find(source => source.includes("gfTerrainLayers(vInstanceColor)"));
    assert.ok(fragment, "the layered program");
    assert.ok(fragment.includes("#define GF_TERRAIN_LAYERS") && fragment.includes("#define GF_SPLAT") && fragment.includes("gfLightingPbr("));
    assert.ok(!fragment.includes("gfSplat("), "in place of the splat");
    for (const name of ["uLayerMaps[0]", "uRuleSlope[0]", "uTerrainBlend", "uTerrainFrame", "uLayerAlbedo", "uLayerNormal", "uLayerPacked"]) assert.ok(b.gl.uploads.has(name), name);
    assert.equal(b.gl.values.get("uLayerAlbedo"), 11);
    assert.equal(b.renderer.stats.drawCalls, b.renderer.stats.visible + b.renderer.stats.shadowCasters);
});

/* Schema and scene ------------------------------------------------------------------------------------ */

test("Terrain schema: AAA-05 fields default to off; a Terrain3D node resolves its layer maps (linear) from images", () => {
    const resolved = Terrain3D.Resolve({});
    assert.equal(resolved.heightBlend, 0);
    assert.equal(resolved.antiTiling, "none");
    assert.deepEqual(resolved.detailFade, [0, 0]);
    assert.equal(new Terrain3D({}).material.layered, false, "the defaults are the SC1-07 material");
    assert.equal(Terrain3D.Resolve({ antiTiling: "nope", heightBlend: 1000 }).antiTiling, "none");
    assert.equal(Terrain3D.Resolve({ heightBlend: 1000 }).heightBlend, 64);

    const manager = new AssetManager({ shared: false });
    const image = { width: 4, height: 4, naturalWidth: 4, naturalHeight: 4 };
    manager.images = { rock_n: image, rock_h: image, rock_c: image };
    manager.HasImage = name => name in manager.images;
    manager.GetImage = name => manager.images[name];
    const document = new SceneDocument({
        format: "gameforgejs.scene", version: 1, id: "valley", dimension: "3d", name: "Valley",
        nodes: [{ id: "ground", type: "Terrain3D", components: { Terrain: { size: [16, 16], resolution: 17, heightBlend: 6, antiTiling: "hex",
            layers: [{}, { texture: "rock_c", normalMap: "rock_n", heightMap: "rock_h", triplanar: 40, rules: ROCK }] } } }],
    });
    const { nodes } = SceneManifest3D.Create(document.ToManifest3D(), { assets: manager });
    const material = nodes.get("ground").terrain.material;
    assert.equal(material.layered, true);
    assert.equal(material.heightBlend, 6);
    assert.equal(material.antiTiling, "hex");
    const rock = material.splatLayers[1];
    assert.ok(rock.map instanceof Texture && rock.map.colorSpace === "srgb");
    assert.ok(rock.maps.normal instanceof Texture && rock.maps.normal.colorSpace === "linear");
    assert.ok(rock.maps.height instanceof Texture && rock.maps.height.colorSpace === "linear");
    assert.equal(rock.maps.packed, null);
    assert.equal(rock.triplanar, 40);
});
