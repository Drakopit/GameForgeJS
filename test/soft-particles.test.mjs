// G17 (SC1-26): soft particles, HDR emission and stretched quads on ParticleRenderer3D. The pixel
// checks (identical defaults, the edge step, bloom, cost) are in scripts/soft-particles-check.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { ParticleEmitter, SceneComponents, VisualEffectSpec } from "../src/core/index.js";
import { ParticleRenderer3D, ParticleVariant, SoftParticleFragment, PARTICLE_SHADER, PARTICLE_VERTEX, Scene3D, ShaderAsset } from "../src/3d/index.js";

/** An emitter drawn by a ParticleRenderer3D, stepped once. */
function drawn(settings, assets = null) {
    const emitter = new ParticleEmitter({ rate: 0, burst: 3, lifetime: [5, 5], speed: [2, 2], spread: 0, gravity: [0, 0, 0], seed: 4, ...settings }, { assets });
    const renderer = new ParticleRenderer3D(new Scene3D(), emitter);
    emitter.renderer = renderer;
    emitter.OnStart();
    emitter.OnUpdate(0.1);
    return { emitter, renderer };
}

test("the schema has renderMode, stretch, soft and emissive with defaults that change nothing", () => {
    const fields = new Map(SceneComponents.Fields("ParticleEmitter").map(field => [field.key, field]));
    assert.deepEqual(fields.get("renderMode").options, ["billboard", "stretched"]);
    assert.equal(fields.get("renderMode").default, "billboard");
    assert.equal(fields.get("soft").default, 0);
    assert.equal(fields.get("emissive").default, 1);
    assert.equal(fields.get("stretch").type, "number");
    const groups = new Map(VisualEffectSpec.EmitterFields().map(field => [field.key, field.group]));
    assert.equal(groups.get("emissive"), "look");
    for (const key of ["renderMode", "stretch", "soft"]) assert.equal(groups.get(key), "material", key);
    assert.equal(SceneComponents.Resolve("ParticleEmitter", { renderMode: "trail", soft: -1 }).renderMode, "billboard");
    assert.equal(SceneComponents.Resolve("ParticleEmitter", { soft: -1 }).soft, 0);
});

test("defaults: the built-in material, no velocity buffer, colours as simulated", () => {
    const { emitter, renderer } = drawn({});
    assert.equal(renderer.material, renderer.defaultMaterial);
    assert.equal(renderer.material.asset.vertex, PARTICLE_VERTEX);
    assert.doesNotMatch(renderer.material.asset.fragment, /uSceneDepth/, "no scene copy for a plain emitter");
    assert.equal(renderer.geometry.colors, null);
    const colors = [];
    emitter.ForEach((x, y, z, color) => colors.push([...color]));
    assert.deepEqual([...renderer.geometry.tangents.subarray(0, 4)], colors[0].map(Math.fround));
});

test("emissive multiplies RGB (HDR above 1), not alpha", () => {
    const { emitter, renderer } = drawn({ emissive: 6 });
    const colors = [];
    emitter.ForEach((x, y, z, color) => colors.push([...color]));
    const tangents = renderer.geometry.tangents;
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(tangents[c] - colors[0][c] * 6) < 1e-5);
    assert.equal(tangents[3], Math.fround(colors[0][3]));
    assert.ok(tangents[0] > 1, "an HDR value");
    assert.equal(renderer.material, renderer.defaultMaterial, "emission needs no other shader");
});

test("stretched: the velocity goes to the vertex stage and the quad follows it", () => {
    const { emitter, renderer } = drawn({ renderMode: "stretched", stretch: 0.25 });
    assert.match(renderer.material.asset.vertex, /layout\(location = 11\) in vec3 aVelocity;/);
    assert.equal(renderer.material.GetProperty("gfParticleStretch"), 0.25);
    const velocities = [];
    emitter.ForEach((x, y, z, color, size, angle, frame, t, velocity) => velocities.push([...velocity]));
    const colors = renderer.geometry.colors;
    assert.equal(colors.length, emitter.capacity * 4 * 3);
    for (let corner = 0; corner < 4; corner++) assert.deepEqual([...colors.subarray(corner * 3, corner * 3 + 3)], velocities[0].map(Math.fround));
    assert.ok(Math.hypot(...velocities[0]) > 1.9);
    // Back to billboards: the plain geometry and material again.
    emitter.Configure({ ...emitter.settings, renderMode: "billboard" });
    emitter.OnUpdate(0);
    assert.equal(renderer.geometry.colors, null);
    assert.equal(renderer.material, renderer.defaultMaterial);
    assert.equal(renderer.mesh.material, renderer.material);
});

test("soft: the built-in fragment fades by the scene depth copy", () => {
    const { emitter, renderer } = drawn({ soft: 0.5 });
    const fragment = renderer.material.asset.fragment;
    assert.match(fragment, /uniform highp sampler2D uSceneDepth;/, "names uSceneDepth, so the renderer makes the G16 copy");
    assert.match(fragment, /void gfParticleMain\(\)/);
    assert.match(fragment, /outColor\.a \*= gfParticleSoftFade\(\);/);
    assert.equal(renderer.material.GetProperty("gfParticleSoft"), 0.5);
    assert.equal(renderer.material.transparent, true);
    // Variants are cached and combine.
    emitter.Configure({ ...emitter.settings, renderMode: "stretched" });
    emitter.OnUpdate(0);
    assert.match(renderer.material.asset.vertex, /aVelocity/);
    assert.match(renderer.material.asset.fragment, /gfParticleSoftFade/);
    emitter.Configure({ ...emitter.settings, renderMode: "billboard", soft: 0 });
    emitter.OnUpdate(0);
    assert.equal(renderer.material, renderer.defaultMaterial);
    assert.equal(renderer.builtInMaterials.size, 3);
});

test("SoftParticleFragment wraps explicit outputs and gf_fragment's outColor, and refuses the rest", () => {
    const explicit = "#version 300 es\nprecision highp float;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }";
    assert.match(SoftParticleFragment(explicit), /fragColor\.a \*= gfParticleSoftFade\(\);/);
    const included = "#version 300 es\nprecision highp float;\n#include <gf_fragment>\nuniform sampler2D uSceneDepth;\nvoid main() { outColor = vec4(1.0); }";
    const wrapped = SoftParticleFragment(included);
    assert.match(wrapped, /outColor\.a \*= /);
    assert.equal(wrapped.match(/sampler2D uSceneDepth/g).length, 1, "an existing declaration is reused");
    assert.equal(SoftParticleFragment("#version 300 es\nout vec4 a;\nout vec4 b;\nvoid main() {}"), null);
    assert.equal(SoftParticleFragment("#version 300 es\nout vec4 a;\nvoid other() {}"), null);
    assert.equal(ParticleVariant(PARTICLE_SHADER), PARTICLE_SHADER);
    assert.ok(ShaderAsset.Parse(ParticleVariant(PARTICLE_SHADER, { soft: true, stretched: true })).GetProperty("gfParticleSoft"));
});

test("soft and stretched apply to a .gfshader; one without a single output is drawn without the fade", () => {
    const glow = {
        format: "gameforge.shader", version: 1, name: "Glow", domain: "unlit", properties: [], render: { transparent: true },
        glsl: { fragment: "#version 300 es\nprecision highp float;\n#include <gf_fragment>\nin vec4 vInstanceColor;\nvoid main() { outColor = vInstanceColor; }" },
    };
    const odd = { ...glow, name: "Odd", glsl: { fragment: "#version 300 es\nprecision highp float;\nout vec4 a;\nout vec4 b;\nvoid main() { a = vec4(1.0); b = a; }" } };
    const { renderer } = drawn({ shader: "glow", soft: 1, renderMode: "stretched" }, { shaders: { glow, odd } });
    assert.equal(renderer.material.asset.name, "Glow (particles) stretched soft");
    assert.match(renderer.material.asset.fragment, /gfParticleSoftFade/);
    const warn = console.warn, warnings = [];
    console.warn = message => warnings.push(message);
    let other;
    try { other = drawn({ shader: "odd", soft: 1 }, { shaders: { glow, odd } }); } finally { console.warn = warn; }
    assert.equal(other.renderer.material.asset.name, "Odd (particles)");
    assert.equal(other.renderer.materialProblem, null);
    assert.match(warnings.join("\n"), /no single colour output/);
});
