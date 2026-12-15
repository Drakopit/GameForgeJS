// SHD-01: `render.brdf: "ggx"` on a surface `.gfshader`: the graph's GFSurface is lit like a ggx
// StandardMaterial (GF_PBR), with the environment light (GF_IBL), the reflection probes around it
// (GF_PROBES) and screen-space reflections (GF_SSR, its own GF_SSR_GBUFFER pre-pass program). A
// shader without it keeps the GLSL it compiled before.
import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/3d/index.js";
import { SurfacePbrFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";
import { ReflectionFragment, SurfaceSsrGbufferFragment } from "../src/3d/Render3D/Shader/ReflectionVariant.js";
import { ReflectionScene } from "./fixtures/reflection-scene.mjs";

const FRAGMENT = `#version 300 es
precision highp float;
#include <gf_surface>
uniform vec4 uTint;
void main() {
    gfClipReflection();
    GFSurface s = gfDefaultSurface();
    s.albedo = uTint.rgb;
    s.metallic = 1.0;
    s.roughness = 0.04;
    gfWriteSurface(s);
}
`;
const shader = (render = {}) => ({
    format: "gameforge.shader", version: 1, name: "Chrome", domain: "surface",
    properties: [{ name: "uTint", type: "color", default: [0.9, 0.9, 0.9, 1] }],
    render, glsl: { fragment: FRAGMENT },
});

/** The fragment sources a log compiled (shaderSource of a stage without gl_Position). */
const fragments = log => log.map(line => /^shaderSource\(#\d+,(.*)\)$/s.exec(line)?.[1]).filter(source => source && !/\bgl_Position\b/.test(source));

test("ShaderAsset: render.brdf is absent by default (legacy lighting), ggx on request, anything else refused; ToJSON keeps ggx only", () => {
    assert.equal("brdf" in E.ShaderAsset.Parse(shader()).render, false, "legacy render settings are unchanged");
    assert.equal(E.ShaderAsset.Parse(shader({ brdf: "legacy" })).render.brdf, undefined);
    assert.equal(E.ShaderAsset.Parse(shader({ brdf: "ggx" })).render.brdf, "ggx");
    assert.throws(() => E.ShaderAsset.Parse(shader({ brdf: "phong" })), /render\.brdf/);
    assert.equal("brdf" in E.ShaderAsset.Parse(shader()).ToJSON().render, false);
    assert.equal(E.ShaderAsset.Parse(shader({ brdf: "ggx" })).ToJSON().render.brdf, "ggx");
});

test("GLSL: gf_surface's gfShade lights through gfLightingPbr; GF_IBL, GF_PROBES / GF_SSR and GF_SSR_GBUFFER apply to it", () => {
    const resolved = E.ResolveShaderIncludes(FRAGMENT);
    const pbr = SurfacePbrFragment(resolved);
    assert.ok(pbr.includes("vec3 color = gfLightingPbr(vWorldPosition, vShadowCoord, normal, viewDirection, s.albedo, roughness, s.metallic, s.ao);"));
    assert.equal(pbr.includes("= gfLighting(vWorldPosition"), false);
    assert.ok(pbr.indexOf("vec3 gfLightingPbr(") < pbr.indexOf("vec3 gfShade("));
    assert.equal(SurfacePbrFragment(pbr), null, "not twice");
    assert.equal(SurfacePbrFragment(E.ResolveShaderIncludes(E.BuiltinShaders.standard.fragment)), null, "gf_surface fragments only");
    const ibl = IblFragment(pbr);
    assert.ok(ibl.includes("color += gfIblLighting(normal, viewDirection, albedo, roughness, metallic, ao);"));
    const reflection = ReflectionFragment(ibl);
    assert.ok(reflection.includes("vec3 prefiltered = gfReflectionRadiance(R, r);"));
    const gbuffer = SurfaceSsrGbufferFragment(pbr);
    assert.ok(gbuffer.includes("outColor = vec4(gfSsrEncodeNormal(normalize(s.normal)), clamp(s.roughness, 0.0, 1.0), 1.0);"));
    assert.equal(SurfaceSsrGbufferFragment(gbuffer), null);
});

function chromeScene({ render, options, probe = false } = {}) {
    const built = ReflectionScene(E, { options, probe });
    const material = new E.ShaderMaterial({ shader: shader(render) });
    built.scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.6), material, transform: new E.Transform3D({ position: [-1.5, 0.8, 1] }) }));
    return { ...built, material };
}

test("renderer: a ggx graph draws GF_PBR + GF_IBL (units 9 / 10 bound, its textures elsewhere), probes and SSR with its own pre-pass", () => {
    const { gl, renderer, render } = chromeScene({ render: { brdf: "ggx" }, options: { ssr: true, hdr: true }, probe: true });
    render(3);
    const sources = fragments(gl.log).filter(source => source.includes("uniform vec4 uTint;"));
    const main = sources.find(source => source.includes("#define GF_IBL\n") && source.includes("gfLightingPbr(vWorldPosition, vShadowCoord, normal, viewDirection, s.albedo"));
    assert.ok(main, "the graph's GF_PBR + GF_IBL program");
    assert.ok(sources.some(source => source.includes("#define GF_SSR\n") && source.includes("gfReflectionRadiance(R, r)")), "GF_SSR");
    assert.ok(sources.some(source => source.includes("#define GF_PROBES\n")), "GF_PROBES");
    assert.ok(sources.some(source => source.includes("#define GF_SSR_GBUFFER\n") && source.includes("gfSsrEncodeNormal(normalize(s.normal))")), "its SSR pre-pass program");
    assert.ok(gl.log.includes("uniform1i(#u:uIblSpecular,9)"));
    renderer.Dispose();
});

test("renderer: without brdf the graph compiles exactly its legacy program (no GF_PBR / GF_IBL)", () => {
    const { gl, renderer, render } = chromeScene({ options: { ssr: true, hdr: true }, probe: true });
    render(3);
    const sources = fragments(gl.log).filter(source => source.includes("uniform vec4 uTint;"));
    assert.ok(sources.length > 0);
    assert.equal(sources.some(source => /GF_PBR|GF_IBL|GF_SSR|gfLightingPbr/.test(source)), false);
    renderer.Dispose();
});

test("renderer: a ggx graph without an EnvironmentLight is GF_PBR only", () => {
    const built = ReflectionScene(E, { environment: false });
    built.scene.Add(new E.Mesh({ geometry: E.PrimitiveMesh.Sphere(0.6), material: new E.ShaderMaterial({ shader: shader({ brdf: "ggx" }) }) }));
    built.render(2);
    const sources = fragments(built.gl.log).filter(source => source.includes("uniform vec4 uTint;"));
    assert.ok(sources.some(source => source.includes("#define GF_PBR\n") && source.includes("gfLightingPbr(")));
    assert.equal(sources.some(source => source.includes("GF_IBL")), false);
    built.renderer.Dispose();
});
