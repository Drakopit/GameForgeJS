// AAA-10 (water 3: flow maps, rivers along a spline, waterfalls, wet banks): the GLSL edits
// (GF_FLOW, GF_WET_BAND, the TAA reactive mark), the CPU twins (two-phase blend, wet band),
// River3D (rings, seams, flow, distances), the carveRiver modifier, Waterfall3D, the scene
// pipeline (River3D / Waterfall3D nodes, wet bands, terrain wetness) and the default path: a scene
// without them issues the GL calls of master (hashes of fixtures/reflection-scene.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as E from "../src/3d/index.js";
import { SceneDocument, SceneNodeTypes, SceneComponents } from "../src/core/index.js";
import { FlowFragment, FlowResolveFragment, FlowVelocityFragment, FLOW_GLSL } from "../src/3d/Render3D/Shader/FlowVariant.js";
import { WetBandFragment, WetBandVertex, WET_BAND_ATTRIBUTE } from "../src/3d/Render3D/Shader/WetBandVariant.js";
import { WaterDepthFragment } from "../src/3d/Render3D/Shader/WaterDepthVariant.js";
import { PbrFragment, WetFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { TerrainLayersFragment } from "../src/3d/Render3D/Shader/TerrainLayerVariant.js";
import { SplatFragment } from "../src/3d/Render3D/Shader/SplatVariant.js";
import { DecalFragment } from "../src/3d/Render3D/Shader/DecalVariant.js";
import { TAA_RESOLVE_FRAGMENT, VELOCITY_FRAGMENT } from "../src/3d/Render3D/Post/Taa.js";
import { NODE_COMPONENT_SCHEMAS } from "../src/3d/NodeComponents.js";
import { LoggingGL, MODES, ReflectionScene } from "./fixtures/reflection-scene.mjs";

const hash = lines => createHash("sha256").update(lines.join("\n")).digest("hex");
const define = (source, ...names) => source.replace("\n", `\n${names.map(name => `#define ${name}`).join("\n")}\n`);
const lit = E.BuiltinShaders.standard.fragment;
const vertex = E.BuiltinShaders.standard.vertex;

/** Two frames of ReflectionScene per mode, recorded on master 9c3d971 (as decals.test.mjs). */
const MASTER = Object.freeze({
    ldr: { calls: 2110, hash: "9857113e26df8595350c68e1c9f9db5bbc25ed4308d22ba9196d19f70ef481d0" },
    hdrBloomFxaa: { calls: 2556, hash: "ec639e092ede0b423c8d9a5a9e3ec511f6dba2ec025c131afe7a4af3c11585cf" },
    msaa: { calls: 2024, hash: "b77e8505731e89a137ac111138559e63f1b42722ca1c1f8e501f46b78cac0bf8" },
    ao: { calls: 2612, hash: "117915213a001405e8eaa2c7445c07e4134eccf81268629e903fb4dcd6488dcc" },
    volumetric: { calls: 2371, hash: "eb35655e611052f5938754a12759f562a10c340d5bddbe37725bdf439c9ce75d" },
});

const RIVER_POINTS = [[-30, 2, 0], { position: [-10, 2, 6], width: 8 }, [10, 1.6, -4], [24, 1.4, 0], [30, -3, 0], [40, -3.2, 2]];

test("off: master's GL calls without AAA-10, and features left off (no flow, no band) change no call", () => {
    for (const [mode, options] of Object.entries(MODES)) {
        const { gl, render, renderer } = ReflectionScene(E, { options });
        render(2);
        renderer.Dispose();
        assert.deepEqual({ calls: gl.log.length, hash: hash(gl.log) }, MASTER[mode], mode);
        assert.equal(gl.log.some(line => /uFlow|uWetBand|GF_FLOW|GF_WET_BAND/.test(line)), false, mode);
    }
    // Plain water and a terrain whose band has no water: the same calls as without the options.
    const run = (water, terrain) => {
        const { gl, render, renderer, scene } = ReflectionScene(E, { options: MODES.hdrBloomFxaa });
        scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Plane(10, 10, { subdivisions: 4 }), material: new E.WaterMaterial(water) }));
        const ground = new E.Terrain3D({ size: [20, 20], resolution: 17, ...terrain });
        ground.SetWetBand([]);
        for (const mesh of ground.meshes) scene.Add(mesh);
        render(2);
        renderer.Dispose();
        return hash(gl.log);
    };
    assert.equal(run({ absorption: 0.8 }, {}), run({ absorption: 0.8, flowMap: null, flowPhase: 3, foamDepth: 0.5 }, { wetBand: 2 }));
});

test("GLSL: GF_FLOW replaces applyWater in main (after GF_SCENE_COPY), two phases, energy blend; overrides without edit points get null", () => {
    const water = define(lit, "GF_WATER");
    const flow = FlowFragment(water);
    assert.ok(flow);
    assert.ok(flow.includes("    gfFlowWater(baseColor.rgb, normal, roughness);"));
    assert.equal(flow.includes("    applyWater(baseColor.rgb, normal, roughness);"), false);
    assert.ok(flow.includes("(uFlowParams.x > 1.5 ? vec4(1.0) : vInstanceColor)"), "COLOR_0 carries the flow, not a tint");
    assert.ok(flow.indexOf("void gfFlowWater(") < flow.lastIndexOf("\nvoid main() {"));
    assert.ok(FLOW_GLSL.includes("inversesqrt(w0 * w0 + w1 * w1)"));
    assert.equal(FlowFragment(flow), null, "once");
    assert.equal(FlowFragment(lit), null, "GF_WATER only");
    assert.equal(FlowFragment(water.replace("    applyWater(baseColor.rgb, normal, roughness);", "")), null);
    // With the scene copy: GF_SCENE_COPY first, its edits stay unique and the flow water sets its path and foam cover.
    const copy = WaterDepthFragment(define(lit, "GF_WATER", "GF_SCENE_COPY"));
    const both = FlowFragment(copy);
    assert.ok(both.includes("gfWaterPath = gfWaterPathTo(gfWaterScreenUv());\n    bankDistance"));
    assert.ok(both.includes("gfWaterFoamCover = froth;"));
    assert.ok(both.includes("litColor = gfWaterVolume(litColor, normal, viewDirection);"));
    for (const source of [flow, both]) assert.equal(/uniform\s+\w+\s+(uAmbient|uShadow)\w*/.test(source.slice(source.indexOf("GF_FLOW (AAA-10)"))), false, "no gf_lights-named uniforms");
});

test("GLSL: GF_WET_BAND (vertex attribute 13, before the surface response, before decals and the wet film) on every lit form", () => {
    const bandVertex = WetBandVertex(vertex);
    assert.ok(bandVertex.includes(`layout(location = ${WET_BAND_ATTRIBUTE}) in float aGfWetDistance;`));
    assert.ok(bandVertex.includes("void main() {\n    vGfWetDistance = aGfWetDistance;"));
    assert.equal(WetBandVertex(bandVertex), null);
    assert.equal(WET_BAND_ATTRIBUTE, 13);
    const forms = {
        legacy: lit,
        wet: WetFragment(PbrFragment(lit)),
        splat: SplatFragment(PbrFragment(lit)),
        layers: TerrainLayersFragment(PbrFragment(lit)),
    };
    for (const [name, source] of Object.entries(forms)) {
        assert.ok(source, name);
        const band = WetBandFragment(source);
        assert.ok(band, name);
        const at = band.indexOf("    gfWetBand(baseColor.rgb, roughness);\n    applySurface(baseColor.rgb,normal,roughness);");
        assert.ok(at > 0, name);
        if (name === "splat" || name === "layers") assert.ok(at > band.indexOf("roughness = clamp(gfSplatRoughness") || at > band.indexOf("roughness = clamp(gfTerrainRoughness"), `${name}: after the layers' roughness`);
        const decals = DecalFragment(band);
        assert.ok(decals.indexOf("gfApplyDecals(baseColor.rgb") > decals.indexOf("gfWetBand(baseColor.rgb"), `${name}: decals compose over the band`);
        if (name === "wet") assert.ok(band.indexOf("gfWetSurface(baseColor.rgb") > at, "the band before the wet film");
        assert.equal(WetBandFragment(band), null, `${name}: once`);
    }
    assert.equal(WetBandFragment(lit.replace("    applySurface(baseColor.rgb,normal,roughness);", "")), null);
});

test("TAA: the reactive velocity writes 1 + uFlowReactive in alpha; the resolve weighs the new frame by it (other alphas: 0 and 1 change nothing)", () => {
    const velocity = FlowVelocityFragment(VELOCITY_FRAGMENT);
    assert.ok(velocity.includes("uniform float uFlowReactive;"));
    assert.ok(velocity.includes("vVelPrevDepth, 1.0 + uFlowReactive);"));
    const resolve = FlowResolveFragment(TAA_RESOLVE_FRAGMENT);
    assert.ok(resolve.includes("weight = max(weight, clamp(velocity.a - 1.0, 0.0, 1.0));"));
    assert.equal(FlowResolveFragment("void main() {}"), null);
    // clamp(a - 1, 0, 1) is 0 for the camera pass (0) and moved meshes (1): the weight is unchanged.
    for (const a of [0, 1]) assert.equal(Math.min(1, Math.max(0, a - 1)), 0);
});

test("two-phase blend: the phases cross-fade at restarts; the energy blend keeps the variance of one sample (linear: half mid-blend)", () => {
    const period = 1.5;
    for (let t = 0; t < 3; t += 0.05) {
        const { phase0, phase1, w0, w1, travel0 } = E.FlowPhases(t, period);
        assert.ok(Math.abs(w0 + w1 - 1) < 1e-12);
        assert.ok(Math.abs(((phase1 - phase0 + 1) % 1) - 0.5) < 1e-9);
        assert.ok(travel0 <= period + 1e-9);
        if (phase0 < 1e-3 || phase0 > 1 - 1e-3) assert.ok(w0 < 3e-3, "a phase restarts unseen");
    }
    // Monte Carlo: two independent unit-variance samples.
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    const variance = (w0, energy) => {
        let sum = 0;
        for (let i = 0; i < 20000; i++) { const v = E.FlowBlend(random() * Math.sqrt(12), random() * Math.sqrt(12), w0, 1 - w0, energy); sum += v * v; }
        return sum / 20000;
    };
    for (const w0 of [0, 0.25, 0.5, 0.75, 1]) assert.ok(Math.abs(variance(w0, true) - 1) < 0.06, `energy ${w0}: ${variance(w0, true)}`);
    assert.ok(Math.abs(variance(0.5, false) - 0.5) < 0.05, "the linear blend loses half the variance mid-blend (pulsing)");
});

test("WaterMaterial: flow options validated; flowActive only with a flow map or vertex flow; schema fields", () => {
    const plain = new E.WaterMaterial();
    assert.equal(plain.flowActive, false);
    assert.deepEqual([plain.flowMap, plain.vertexFlow, plain.flowSpace, plain.flowPhase, plain.flowEnergy, plain.foamAcceleration, plain.foamDepth, plain.foamSteep, plain.flowReactive],
        [null, false, "world", 1.5, true, 1, 0, 1, 0.5]);
    assert.equal(new E.WaterMaterial({ vertexFlow: true }).flowActive, true);
    assert.equal(new E.WaterMaterial({ flowMap: new E.Texture({ width: 1, height: 1, data: new Uint8Array([128, 128, 0, 255]) }) }).flowActive, true);
    assert.throws(() => new E.WaterMaterial({ flowSpace: "polar" }), /flowSpace/);
    assert.throws(() => new E.WaterMaterial({ flowPhase: 0 }), /flowPhase/);
    assert.throws(() => new E.WaterMaterial({ flowReactive: 2 }), /flowReactive/);
    const keys = E.MaterialSchema.Fields("water").map(item => item.key);
    for (const key of ["flowMap", "vertexFlow", "flowSpace", "flowPhase", "flowEnergy", "foamAcceleration", "foamDepth", "foamSteep", "flowReactive"]) assert.ok(keys.includes(key), key);
    for (const key of ["flowMap", "flowPhase", "foamDepth", "flowReactive"]) assert.ok(E.Water3D.schema.fields.some(item => item.key === key), `Water3D.${key}`);
});

test("Path3D.ValueAtDistance: per-point values interpolated like the widths (at the points exactly)", () => {
    const path = new E.Path3D({ points: RIVER_POINTS, width: 6 });
    const depths = [1, 2, 1.5, 1, 0.5, 1];
    for (let i = 0; i < path.points.length; i++) {
        const distance = path.Closest(path.points[i].position).distance;
        assert.ok(Math.abs(path.ValueAtDistance(distance, depths) - depths[i]) < 1e-6, `point ${i}`);
        assert.ok(Math.abs(path.ValueAtDistance(distance, path.points.map(point => point.width)) - path.WidthAt(distance / path.Length())) < 1e-9, "width twin");
    }
    assert.equal(path.ValueAtDistance(3, [], 1.25), 1.25, "fallback");
});

test("River3D: rings every step, seams shared bit for bit, watertight strips, flow along the river faster on the drop, foam where it changes", () => {
    const path = new E.Path3D({ points: RIVER_POINTS, width: 6 });
    const river = new E.River3D({ path, depth: 1.2, depths: [1, 1.6], chunkLength: 24, step: 1, across: 6 });
    assert.equal(NODE_COMPONENT_SCHEMAS.River, E.River3D.schema);
    assert.equal(E.River3D.Fields(), E.River3D.schema.fields);
    for (const field of E.River3D.schema.fields) assert.ok(field.description, field.key);
    assert.equal(path.river, river);
    assert.equal(Object.keys(path).includes("river"), false, "not enumerable (no cycle in JSON)");
    assert.ok(river.meshes.length >= 3);
    assert.ok(river.material.vertexFlow && river.material.flowSpace === "uv");
    const { distance, speed, change } = river.rings;
    for (let k = 1; k < distance.length; k++) assert.ok(distance[k] - distance[k - 1] <= 1 + 1e-9 && distance[k] > distance[k - 1]);
    // Seams: the last ring of a chunk is the first of the next.
    for (let c = 0; c + 1 < river.chunks.length; c++) {
        const a = river.chunks[c].mesh.geometry, b = river.chunks[c + 1].mesh.geometry, columns = 7;
        const tail = a.positions.slice(a.positions.length - columns * 3), head = b.positions.slice(0, columns * 3);
        assert.deepEqual(Array.from(tail), Array.from(head), `seam ${c}`);
    }
    // Watertight: every interior edge of a strip is shared by exactly two triangles.
    for (const { mesh } of river.chunks) {
        const edges = new Map(), idx = mesh.geometry.indices;
        for (let i = 0; i < idx.length; i += 3) for (const [p, q] of [[idx[i], idx[i + 1]], [idx[i + 1], idx[i + 2]], [idx[i + 2], idx[i]]]) {
            const key = p < q ? `${p},${q}` : `${q},${p}`;
            edges.set(key, (edges.get(key) ?? 0) + 1);
        }
        for (const count of edges.values()) assert.ok(count === 1 || count === 2);
        const normals = mesh.geometry.normals;
        for (let v = 0; v < normals.length; v += 3) assert.ok(normals[v + 1] > 0, "up");
    }
    const drop = distance.findIndex((d, k) => river.rings.along[k * 3 + 1] < -0.3);
    assert.ok(drop > 0, "the drop is found");
    assert.ok(speed[drop] > 2 * speed[1], `faster on the drop: ${speed[drop]} vs ${speed[1]}`);
    assert.ok(Math.max(...change) > 0.2, "foam where the speed changes");
    // Vertex flow: COLOR_0 = (0, along, change, width).
    const colors = river.chunks[0].mesh.geometry.colors;
    assert.equal(colors[0], 0);
    assert.ok(colors[1] > 0);
    assert.ok(colors[3] > 6, "width with the overlap");
    // Distances for a wet band: inside is negative, a bank point is width/2 + gap out.
    const center = river.rings.center, half = river.rings.half;
    const inside = river.WaterDistance(center[30], center[31], center[32]);
    assert.ok(inside.edge < 0 && Math.abs(inside.above) < 1e-6);
    const k = 10, right = river.rings.right;
    const out = river.WaterDistance(center[k * 3] + right[k * 3] * (half[k] + 2), center[k * 3 + 1] + 0.5, center[k * 3 + 2] + right[k * 3 + 2] * (half[k] + 2));
    assert.ok(Math.abs(out.edge - 2) < 0.1, `edge ${out.edge}`);
    assert.ok(Math.abs(out.above - 0.5) < 0.05);
    assert.equal(river.WaterDistance(0, 0, 200), null, "out of reach");
});

test("carveRiver: the bed is the level at the water's edge and depth lower at the centre; the bank blends back", () => {
    const path = new E.Path3D({ points: [[-30, 2, 0], [30, 2, 0]], width: 6 });
    const river = new E.River3D({ path, depth: 1.5 });
    const terrain = new E.Terrain3D({ size: [64, 32], resolution: 129, heightScale: 1, heights: { width: 129, height: 129, data: new Float32Array(129 * 129).fill(3) },
        modifiers: [{ type: "carveRiver", path: "river", bank: 3, bankSlope: 0.25 }], paths: id => (id === "river" ? path : null) });
    assert.ok(Math.abs(terrain.HeightAt(0, 0) - 0.5) < 0.02, `centre ${terrain.HeightAt(0, 0)}`);
    assert.ok(Math.abs(terrain.HeightAt(0, 3) - 2) < 0.03, `edge ${terrain.HeightAt(0, 3)}`);
    assert.ok(Math.abs(terrain.HeightAt(0, -3) - 2) < 0.03);
    assert.equal(terrain.HeightAt(0, 10), 3, "untouched beyond the bank");
    assert.equal(river.DepthAtDistance(30), 1.5);
    assert.deepEqual(E.TerrainModifiers.Resolve({ type: "carveRiver", path: "r", bank: -1 }), { type: "carveRiver", path: "r", depth: 0, bank: 0, bankSlope: 0.25, enabled: true });
});

test("Terrain3D wet band: distances baked per vertex from the water, material wetBand on; off without a band or water; wetness fields reach the material", () => {
    const path = new E.Path3D({ points: [[-30, 1, 0], [30, 1, 0]], width: 6 });
    const river = new E.River3D({ path });
    const terrain = new E.Terrain3D({ size: [40, 40], resolution: 41, heightScale: 1, wetBand: 2, wetBandHeight: 0.5 });
    assert.deepEqual(terrain.wetBand, { width: 2, height: 0.5, darken: 0.35, roughness: 0.45, breakup: 0.6 });
    assert.ok(terrain.SetWetBand([river]) > 0);
    assert.deepEqual(terrain.material.wetBand, terrain.wetBand);
    const geometry = terrain.chunks[0].mesh.geometry;
    assert.equal(geometry.wetDistances.length, geometry.vertexCount);
    // A vertex at z = 5 (2 m outside the 3 m half width) and y = 0 (1 m under the level: below, so the edge distance wins).
    const p = geometry.positions;
    for (let v = 0; v < geometry.vertexCount; v++) {
        const z = p[v * 3 + 2];
        if (Math.abs(z - 5) < 1e-6) assert.ok(Math.abs(geometry.wetDistances[v] - 2) < 1e-4, `z 5: ${geometry.wetDistances[v]}`);
        if (Math.abs(z) < 1e-6) assert.ok(geometry.wetDistances[v] < 0);
    }
    assert.ok(Math.abs(E.WetBandAmount(1, 2) - 0.5) < 1e-12 && E.WetBandAmount(-1, 2) === 1 && E.WetBandAmount(2, 2) === 0);
    assert.ok(Math.abs(E.WetBandDistance({ edge: 0.5, above: 0.4 }, { width: 2, height: 0.5 }) - 1.6) < 1e-12);
    terrain.SetWetBand([]);
    assert.equal(geometry.wetDistances, null);
    assert.equal(terrain.material.wetBand, null);
    const dry = new E.Terrain3D({ size: [8, 8], resolution: 5 });
    assert.equal(dry.wetBand, null);
    assert.equal(dry.material.wetness ?? 0, 0);
    const wet = new E.Terrain3D({ size: [8, 8], resolution: 5, wetness: 0.6, puddleScale: [8, 8] });
    assert.equal(wet.material.wetness, 0.6);
    assert.deepEqual(wet.material.puddleScale, [8, 8]);
});

test("Waterfall3D: ballistic sheet, pool around the impact, mist settings a ParticleEmitter accepts, spray hook, schema", () => {
    assert.equal(NODE_COMPONENT_SCHEMAS.Waterfall, E.Waterfall3D.schema);
    assert.equal(E.Waterfall3D.Fields(), E.Waterfall3D.schema.fields);
    const falls = new E.Waterfall3D({ width: 4, height: 9.81 / 2, lipSpeed: 2, transform: new E.Transform3D({ position: [1, 10, 0] }) });
    assert.ok(Math.abs(falls.fallTime - 1) < 1e-12);
    assert.ok(Math.abs(falls.throw - 2) < 1e-12);
    assert.deepEqual(falls.impact.map(v => +v.toFixed(6)), [1, 10 - 9.81 / 2, 2]);
    assert.equal(falls.meshes.length, 2);
    assert.ok(falls.sheetMaterial.twoSided && falls.sheetMaterial.vertexFlow && falls.sheetMaterial.flowSpace === "uv");
    const colors = falls.sheet.geometry.colors;
    assert.ok(colors[colors.length - 3] > colors[1], "faster at the foot");
    const settings = SceneComponents.Resolve("ParticleEmitter", falls.mistSettings);
    assert.equal(settings.soft, 0.8);
    assert.equal(settings.sprite, "soft");
    assert.ok(falls.spray.rate > 0 && falls.spray.speed > 9);
    assert.ok(falls.WaterDistance(1, 5, 2).edge < 0);
    assert.equal(new E.Waterfall3D({ poolRadius: 0 }).meshes.length, 1);
});

test("scene pipeline: River3D / Waterfall3D nodes build, a Path3D River too, carved terrain, baked wet band, node types and ToManifest3D", () => {
    assert.deepEqual(SceneNodeTypes.Components("Waterfall3D"), { Waterfall: {} });
    assert.ok(SceneNodeTypes.Components("River3D").River);
    const document = new SceneDocument({
        format: "gameforgejs.scene", version: 1, dimension: "3d", id: "w3", name: "Water 3",
        nodes: [
            { id: "ground", type: "Terrain3D", components: { Terrain: { size: [80, 40], resolution: 81, heightScale: 1, wetBand: 2,
                modifiers: [{ type: "carveRiver", path: "river" }] } } },
            { id: "river", type: "River3D", components: { Path: { width: 6, points: [[-30, 0.5, 0], [30, 0.5, 0]] }, River: { depth: 1 } } },
            { id: "road", type: "Path3D", components: { Path: { points: [[0, 0, 10], [10, 0, 10]] }, River: { depth: 0.5 } } },
            { id: "falls", type: "Waterfall3D", transform: { position: [0, 6, -12] }, components: { Waterfall: { height: 5, mist: 0 } } },
        ],
    });
    const manifest = document.ToManifest3D();
    assert.deepEqual(manifest.objects.find(object => object.id === "river").components.River, { depth: 1 });
    assert.equal(manifest.objects.find(object => object.id === "falls").nodeType, "Waterfall3D");
    const built = E.SceneManifest3D.Create(manifest, { aspect: 16 / 9 });
    const river = built.nodes.get("river").river, terrain = built.nodes.get("ground").terrain;
    assert.ok(river instanceof E.River3D && built.nodes.get("road").river instanceof E.River3D);
    assert.ok(built.nodes.get("falls").waterfall instanceof E.Waterfall3D);
    assert.ok(Math.abs(terrain.HeightAt(0, 0) - -0.5) < 0.05, `carved: ${terrain.HeightAt(0, 0)}`);
    assert.ok(terrain.material.wetBand);
    assert.ok(terrain.chunks.every(chunk => chunk.mesh.geometry.wetDistances));
    for (const mesh of [...river.meshes, ...built.nodes.get("falls").waterfall.meshes]) assert.ok(built.scene.objects.includes(mesh));
});

test("renderer: a river draws GF_FLOW (uFlow*), a banded terrain GF_WET_BAND (attribute 13); TAA marks the flowing surface reactive", () => {
    const gl = LoggingGL();
    const { render, renderer, scene } = ReflectionScene(E, { options: { aa: "taa" }, gl });
    const path = new E.Path3D({ points: [[-8, 0.05, 2], [8, 0.05, -2]], width: 4 });
    const river = new E.River3D({ path });
    for (const mesh of river.meshes) scene.Add(mesh);
    const terrain = new E.Terrain3D({ size: [20, 20], resolution: 21, wetBand: 2 });
    terrain.SetWetBand([river]);
    for (const mesh of terrain.meshes) scene.Add(mesh);
    const log = render(3);
    renderer.Dispose();
    const text = log.join("\n");
    assert.ok(/uFlowParams/.test(text) && /uFlowFoam/.test(text), "flow uniforms");
    assert.ok(/uWetBand/.test(text), "wet band uniform");
    assert.ok(/uFlowReactive/.test(text), "reactive velocity");
    assert.ok(/vertexAttribPointer\(13,1/.test(text.replace(/\s/g, "")) || /13, 1/.test(text), "attribute 13");
});
