// SC2-10: wet asphalt. `wetness` / `puddleMask` / `puddleScale` on ggx StandardMaterials (gf_wet,
// the GF_WET variant: wet film, puddles that mirror the IBL and the planar reflection), the profile's
// `weather.wetness` feeding materials with `wetResponse`, and WetSurfaceResponse generalised to it.
// The pixel checks (CPU reference chart, puddle reflections, cost) are in scripts/wet-check.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../src/3d/index.js";
import {
    BuiltinShaders, ShaderLibrary, StandardMaterial, SurfaceMaterial, MaterialSchema, Environment, EnvironmentProfile,
    WetSurfaceResponse, Texture,
} from "../src/3d/index.js";
import { PbrFragment, WetFragment, WET_EDIT, WET_REFLECTION_EDIT } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";
import { WetSurface, PuddleCoverage, SurfaceWetness, PUDDLE_EDGE } from "../src/3d/Render3D/Material/WetSurface.js";
import { MaterialFrames, MaterialScene, Resolver } from "./support/MaterialScene.mjs";

const programs = log => log.filter(line => line.startsWith("shaderSource(")).join("\n");
const ASPHALT = Object.freeze({ brdf: "ggx", albedoColor: [0.3, 0.3, 0.32, 1], roughness: 0.8, albedoMap: "albedo" });
const WEATHER = wetness => ({ schema: "gameforge.environment/1", name: "rain", time: { mode: "fixed", phase: 0.4 }, ...(wetness === undefined ? {} : { weather: { wetness } }) });

/** MaterialScene with extra settings (environment, planar reflection). */
function scene(materials, settings = {}) {
    const document = MaterialScene(materials);
    Object.assign(document.settings, settings);
    return document;
}

/** MaterialFrames with a "puddles" image (the fake images upload synchronously). */
function frames(document, options) {
    const base = Resolver(Texture);
    const puddles = base.image("ao");
    const cache = new Map();
    const resolver = {
        ...base,
        image: name => (name === "puddles" ? puddles : base.image(name)),
        texture(name, textureOptions = {}) {
            if (name !== "puddles") return base.texture(name, textureOptions);
            if (!cache.has(name)) cache.set(name, Texture.FromImage(puddles, textureOptions));
            return cache.get(name);
        },
    };
    // MaterialFrames builds its own resolver: give it ours.
    const patched = { ...engine, SceneManifest3D: { Create: (doc, o) => engine.SceneManifest3D.Create(doc, { ...o, assets: resolver }) } };
    return MaterialFrames(patched, document, options);
}

test("gf_wet is a library chunk only the GF_WET variant includes: default programs and gf_lights are unchanged", () => {
    for (const name of ["uPuddleMap", "uHasPuddleMap", "uPuddleScale"]) {
        assert.match(ShaderLibrary.gf_wet, new RegExp(`uniform \\w+ ${name};`), name);
        assert.doesNotMatch(ShaderLibrary.gf_lights, new RegExp(`\\b${name}\\b`));
        for (const [program, stages] of Object.entries(BuiltinShaders)) assert.doesNotMatch(stages.fragment, new RegExp(`\\b${name}\\b`), `${program}`);
    }
    const pbr = PbrFragment(BuiltinShaders.standard.fragment);
    for (const [label, source] of [["pbr", pbr], ["ibl", IblFragment(pbr)]]) {
        const wet = WetFragment(source);
        assert.ok(wet, label);
        assert.equal(wet.match(/uniform sampler2D uPuddleMap;/g).length, 1, `${label}: declared once`);
        assert.equal(wet.match(/float gfWetSurface\(/g).length, 1);
        assert.ok(wet.includes("roughness = mix(roughness, 0.1, uWetness * 0.75);"), "the SC1-05 film response is kept");
        assert.ok(wet.includes(WET_REFLECTION_EDIT.replace));
        assert.equal(WetFragment(wet), null, "applied once");
        // gf_brdf is not included twice.
        assert.equal(wet.match(/float gfBrdfAlpha\(/g).length, 1);
    }
    assert.ok(WET_EDIT.replace.startsWith(WET_EDIT.find) && WET_REFLECTION_EDIT.replace.startsWith(WET_REFLECTION_EDIT.find));
    assert.equal(WetFragment(BuiltinShaders.standard.fragment), null, "needs the GF_PBR lighting call");
});

test("wetness 0 = identical GL calls: puddle fields, wetResponse without weather, weather without wetResponse", () => {
    const dry = frames(scene([ASPHALT, { ...ASPHALT, roughness: 0.4 }]));
    const fields = { wetness: 0, wetResponse: 0.9, puddleMask: "puddles", puddleScale: [4, 4] };
    const withFields = frames(scene([{ ...ASPHALT, ...fields }, { ...ASPHALT, roughness: 0.4, ...fields }]));
    assert.equal(withFields.hash, dry.hash);
    assert.doesNotMatch(programs(dry.log), /GF_WET/);
    // An environment without weather, and one whose weather no material responds to, draw the same.
    const env = wetness => frames(scene([ASPHALT, { ...ASPHALT, roughness: 0.4 }], { environment: WEATHER(wetness) }));
    const plain = env(undefined);
    assert.equal(env(0.8).hash, plain.hash);
    assert.equal(frames(scene([{ ...ASPHALT, wetResponse: 1 }, { ...ASPHALT, roughness: 0.4, wetResponse: 1 }], { environment: WEATHER(0) })).hash, plain.hash);
});

test("weather.wetness feeds materials with wetResponse: drawn wetness = max(wetness, wetResponse x weather); materials are not modified", () => {
    const run = frames(scene([{ ...ASPHALT, wetResponse: 0.5 }, { ...ASPHALT, wetness: 0.7, wetResponse: 0.5 }, ASPHALT], { environment: WEATHER(0.8) }));
    assert.match(programs(run.log), /#define GF_WET/);
    const uploads = run.log.filter(line => line.startsWith("uniform1f(#u:uWetness,"));
    assert.ok(uploads.some(line => line.endsWith(",0.4)")), "0.5 x 0.8");
    assert.ok(uploads.some(line => line.endsWith(",0.7)")), "its own wetness when wetter");
    const materials = [...run.built.nodes.values()].map(node => node.materials?.[0] ?? node.meshes[0].material);
    assert.deepEqual(materials.map(material => material.wetness), [0, 0.7, 0]);
    assert.equal(run.built.environment.state.wetness, 0.8);
    // The curve over the day.
    const environment = new Environment({ profile: { ...WEATHER([[0.25, 0], [0.5, 1]]), time: { mode: "fixed", phase: 0.375 } } });
    assert.ok(Math.abs(environment.state.wetness - 0.5) < 1e-9);
    // A SurfaceMaterial takes the weather into its own wet look (no GF_WET).
    assert.equal(SurfaceWetness(new SurfaceMaterial({ wetResponse: 1 }), 0.6), 0.6);
    assert.equal(SurfaceWetness({ wetness: 0.3 }, 1), 0.3, "no wetResponse: the weather is ignored");
});

test("puddles: the mask is bound at its own unit with its repeats; the planar reflection reaches puddle materials, which leave the reflection pass", () => {
    const puddled = { ...ASPHALT, wetness: 0.6, puddleMask: "puddles", puddleScale: [3, 2] };
    const document = scene([puddled, { brdf: "ggx", roughness: 0.5 }], { planarReflection: { height: 0 } });
    const run = frames(document);
    const log = run.log;
    assert.ok(log.includes("uniform1i(#u:uHasPuddleMap,1)"));
    assert.ok(log.includes("uniform1i(#u:uPuddleMap,16)"));
    assert.ok(log.includes("uniform2f(#u:uPuddleScale,3,2)") || log.some(line => line.startsWith("uniform2fv(#u:uPuddleScale")), log.filter(line => line.includes("PuddleScale")).join("\n"));
    // Main pass: the puddle material reads the planar reflection.
    assert.ok(log.includes("uniform1i(#u:uHasPlanarReflection,1)"));
    // Reflection pass: only the other mesh (and no puddle draw) before the main pass.
    const material = run.built.nodes.get("m0").meshes[0].material;
    assert.equal(material.puddleMask instanceof Texture, true);
    // A dry material with a mask is drawn into the reflection like any other mesh.
    const dryMask = frames(scene([{ ...ASPHALT, puddleMask: "puddles" }, { brdf: "ggx", roughness: 0.5 }], { planarReflection: { height: 0 } }));
    const draws = result => result.log.filter(line => line.startsWith("drawElements")).length;
    assert.equal(draws(dryMask) - draws(run), 2, "the wet puddle mesh skips the reflection pass (2 frames)");
});

test("WetSurface (CPU reference of gf_wet): film, puddle coverage, flat dielectric mirror", () => {
    const film = WetSurface({ albedo: [0.5, 0.5, 0.5], roughness: 0.8, metallic: 0.2, wetness: 1 });
    assert.deepEqual(film.albedo.map(v => +v.toFixed(6)), [0.39, 0.39, 0.39]);
    assert.ok(Math.abs(film.roughness - (0.8 * 0.25 + 0.1 * 0.75)) < 1e-12);
    assert.equal(film.puddle, 0);
    assert.equal(PuddleCoverage(1, 0), 0);
    assert.equal(PuddleCoverage(0.5, 0.5), 0, "at the water level: the edge starts");
    assert.equal(PuddleCoverage(0.5 + PUDDLE_EDGE, 0.5), 1);
    assert.equal(PuddleCoverage(0, 1), 0, "a mask of 0 never floods");
    const puddle = WetSurface({ albedo: [0.5, 0.5, 0.5], roughness: 0.8, metallic: 0.5, wetness: 0.8, mask: 1, normal: [0.6, 0.8, 0], geometricNormal: [0, 1, 0] });
    assert.deepEqual([puddle.puddle, puddle.roughness, puddle.metallic], [1, 0, 0]);
    assert.deepEqual(puddle.normal, [0, 1, 0]);
    assert.ok(Math.abs(puddle.albedo[0] - 0.5 * (1 - 0.8 * 0.22) * 0.55) < 1e-12);
});

test("schema: wetResponse, puddleMask and puddleScale are material fields (the editor form), the profile has weather.wetness", () => {
    const fields = Object.fromEntries(MaterialSchema.Fields("standard").map(item => [item.key, item]));
    assert.equal(fields.puddleMask.type, "image");
    assert.equal(fields.wetResponse.type, "range");
    assert.equal(fields.puddleScale.type, "vec2");
    const material = engine.SceneManifest3D.CreateMaterial({ brdf: "ggx", wetness: 0.5, wetResponse: 0.7, puddleMask: "albedo", puddleScale: [8, 8] }, Resolver(Texture));
    assert.equal(material.puddleMask.colorSpace, "linear");
    assert.deepEqual([material.wetResponse, material.puddleScale], [0.7, [8, 8]]);
    assert.throws(() => new StandardMaterial({ wetResponse: 2 }), /wetResponse must be a number from 0 to 1/);
    const weather = EnvironmentProfile.Fields().find(field => field.path === "weather.wetness");
    assert.deepEqual({ type: weather.type, kind: weather.kind, min: weather.min, max: weather.max, default: weather.default }, { type: "curve", kind: "curve", min: 0, max: 1, default: 0 });
    assert.equal(EnvironmentProfile.Validate(WEATHER(0.5)).valid, true);
    assert.deepEqual(EnvironmentProfile.Validate(WEATHER(1.5)).errors.map(issue => issue.path), ["weather.wetness"]);
    const text = JSON.stringify(WEATHER([[0, 0.2], [0.5, 0.9]]));
    assert.equal(JSON.stringify(EnvironmentProfile.Serialize(EnvironmentProfile.Parse(JSON.parse(text)))), text);
});

test("WetSurfaceResponse: rain as before; an Environment source eases materials toward weather.wetness x wetResponse", () => {
    const rain = { enabled: true };
    const a = { wetness: 0 }, b = { wetness: 0.99 };
    const response = new WetSurfaceResponse(rain, [a, b], { wetting: 0.5, drying: 0.25 });
    response.OnUpdate(1);
    assert.deepEqual([a.wetness, b.wetness], [0.5, 1]);
    rain.enabled = false;
    response.OnUpdate(1);
    assert.deepEqual([a.wetness, b.wetness], [0.25, 0.75]);
    response.OnUpdate(4);
    assert.deepEqual([a.wetness, b.wetness], [0, 0]);
    const environment = new Environment({ profile: WEATHER(0.8) });
    const asphalt = new StandardMaterial({ brdf: "ggx", wetResponse: 0.5 }), plain = new StandardMaterial({ brdf: "ggx" });
    const easing = new WetSurfaceResponse(environment, [asphalt, plain], { wetting: 0.1 });
    easing.OnUpdate(1);
    assert.ok(Math.abs(asphalt.wetness - 0.1) < 1e-12 && Math.abs(plain.wetness - 0.1) < 1e-12);
    for (let i = 0; i < 20; i++) easing.OnUpdate(1);
    assert.ok(Math.abs(asphalt.wetness - 0.4) < 1e-12, "0.8 x wetResponse 0.5");
    assert.ok(Math.abs(plain.wetness - 0.8) < 1e-12, "no wetResponse: the weather itself");
    assert.equal(WetSurfaceResponse.Wetness({ wetness: 0, wetResponse: 1 }, 0.3), 0.3);
});

test("DEM-02 puddle ripples: GF_PUDDLE_RIPPLES only for wet puddles with puddleRipples > 0; 0 draws the GL calls of still puddles", async () => {
    const { RipplesFragment, RIPPLES_EDIT } = await import("../src/3d/Render3D/Shader/PbrVariant.js");
    const wet = WetFragment(PbrFragment(BuiltinShaders.standard.fragment));
    const rippled = RipplesFragment(wet);
    assert.ok(rippled.includes(RIPPLES_EDIT.replace) && rippled.includes("uniform vec3 uPuddleRipples;"));
    assert.equal(RipplesFragment(rippled), null, "applied once");
    assert.equal(RipplesFragment(BuiltinShaders.standard.fragment), null, "needs the GF_WET response line");
    for (const stages of Object.values(BuiltinShaders)) assert.doesNotMatch(stages.fragment, /uPuddleRipples/);

    const puddled = { ...ASPHALT, wetness: 0.7, puddleMask: "puddles", puddleScale: [3, 2] };
    const still = frames(scene([puddled]));
    assert.equal(frames(scene([{ ...puddled, puddleRipples: 0, puddleRippleScale: 8 }])).hash, still.hash, "still water: master's calls");
    assert.doesNotMatch(programs(still.log), /GF_PUDDLE_RIPPLES|uPuddleRipples/);
    // Ripples on a dry material, or without a mask, add nothing either.
    assert.doesNotMatch(programs(frames(scene([{ ...ASPHALT, puddleMask: "puddles", puddleRipples: 1 }])).log), /GF_PUDDLE_RIPPLES/);
    assert.doesNotMatch(programs(frames(scene([{ ...ASPHALT, wetness: 0.7, puddleRipples: 1 }])).log), /GF_PUDDLE_RIPPLES/);

    const rain = frames(scene([{ ...puddled, puddleRipples: 0.6, puddleRippleScale: 4 }]));
    assert.match(programs(rain.log), /#define GF_PUDDLE_RIPPLES[\s\S]*gfPuddleRipples\(normal, gfPuddle\);/);
    assert.ok(rain.log.some(line => /^uniform3fv\(#u:uPuddleRipples,\[Float32Array:3\]\)$/.test(line)));
    const material = rain.built.nodes.get("m0").meshes[0].material;
    assert.deepEqual([material.puddleRipples, material.puddleRippleScale], [0.6, 4]);
    assert.throws(() => new StandardMaterial({ puddleRipples: 2 }), /puddleRipples/);
    assert.throws(() => new StandardMaterial({ puddleRippleScale: 0 }), /puddleRippleScale/);
    // The schema lists both fields under ggx.
    const fields = Object.fromEntries(MaterialSchema.Fields("standard").map(item => [item.key, item]));
    assert.deepEqual([fields.puddleRipples.default, fields.puddleRippleScale.default, fields.puddleRipples.when], [0, 3, { brdf: "ggx" }]);
});
