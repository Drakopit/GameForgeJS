// M4: image-based lighting (EnvironmentLight, the GF_IBL variant of GF_PBR). Scenes without an
// EnvironmentLight (and materials without `brdf: "ggx"`) keep master's GL calls, shader sources and
// ledger; GF_IBL is defined only for ggx materials with a baked environment; the CPU references of
// the precompute (SH9, BRDF LUT, mip roughness) at known values; the Radiance decoder.
import test from "node:test";
import assert from "node:assert/strict";
import {
    Mesh, PrimitiveMesh, StandardMaterial, SurfaceMaterial, ToonMaterial, WaterMaterial, InstancedMesh, Transform3D, Sky,
    EnvironmentLight, DecodeRadiance, BuiltinShaders, ShaderLibrary, AmbientLight,
} from "../src/3d/index.js";
import { PbrFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { IblFragment } from "../src/3d/Render3D/Shader/IblVariant.js";
import {
    IntegrateBrdf, BuildBrdfLut, SampleBrdfLut, ProjectSH9, SH9Irradiance, SH9DiffuseCoefficients, SH9Diffuse, SH9Basis,
    IblMipRoughness, IblRoughnessLod, CubeFaceDirection, DirectionToCube, CubeFaceRayMatrix, RadicalInverse, Hammersley,
    ImportanceSampleGGX, PrefilterGGX, PrefilterSampleLod, IBL_SPECULAR_LEVELS, IBL_SPECULAR_SIZE,
} from "../src/3d/Render3D/Light/IblReference.js";
import { BrdfDirect } from "../src/3d/Render3D/Material/Brdf.js";
import { RenderLegacyScene, LogDigest, Sha256 } from "./support/LegacyScene.mjs";

/** RenderLegacyScene on master 8e8a16e (shader sources included): the legacy scene (as in pbr-brdf.test.mjs) and with GGX_SCENE added. */
const MASTER = Object.freeze({
    legacy: {
        ldr: { calls: 1898, log: "12b0ba0d5ecffce3bb7bac13b6d5698c779cfea954486d00dfb2d2f54e73b31e", ledger: "03742bb9cc6085ff961a8a25d160e14b577fe1833262c714595bab29f0de01c2" },
        hdr: { calls: 1975, log: "f2ad50af2689a2ea40f04b32e49b934338314f6a67990fb481a05b66d6115f51", ledger: "383bd4726284091065337e8b4b01da85f9fa9909d976b19d6fb737172e8800c2" },
    },
    ggx: {
        ldr: { calls: 2820, log: "1403ac3db4e52b6be821872584ee7dfc539b75ab5a34abb70c206597d4ef4d42", ledger: "f2ad097250bbce4a7b05b575ab33d4c4bf70cb86e6bd39c013f1ef967d08798a" },
        hdr: { calls: 2897, log: "ba6dda7f6c9bb9561ab7bc2a19f8895780bed36ec7b9ffa6a6fae8abf3659b13", ledger: "81655616acf95db87c3b35607e826341544ec7c1c914fa528bf3ef89fff60c6a" },
    },
});
const HDR = { hdr: true, outputTransform: "aces-fit-srgb" };
const MODES = [["ldr", {}], ["hdr", HDR]];

/** ggx materials (plain, SurfaceMaterial, instanced with alpha test) under a gradient sky. */
const GGX_SCENE = scene => {
    scene.sky = new Sky({ type: "gradient", params: { zenith: [0.2, 0.4, 0.9] } });
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Sphere(0.5), material: new StandardMaterial({ brdf: "ggx", roughness: 0.4, metallic: 1 }), transform: new Transform3D({ position: [0, 2, 0] }) }));
    scene.Add(new Mesh({ geometry: PrimitiveMesh.Sphere(0.5), material: new SurfaceMaterial({ preset: "stone", brdf: "ggx" }), transform: new Transform3D({ position: [2, 2, 0] }) }));
    const swarm = new InstancedMesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial({ brdf: "ggx", alphaTest: 0.3 }), capacity: 2 });
    swarm.Add(new Transform3D({ position: [0, 4, 0] }).GetMatrix());
    scene.Add(swarm);
};
const withEnvironment = (scene, options = {}) => scene.Add(new EnvironmentLight({ source: "sky", ...options }));

const sources = log => log.filter(line => line.startsWith("shaderSource("));
const IBL_PATTERN = /GF_IBL|gfIblLighting|uIblSpecular|uIblBrdfLut|uIblIrradiance|uIblParams/;
const near = (actual, expected, epsilon, message = "") => assert.ok(Math.abs(actual - expected) <= epsilon, `${message} ${actual} != ${expected} (±${epsilon})`);

test("legacy unchanged: master's GL calls (shader sources included) and ledger, without an environment", () => {
    for (const [scene, extra] of [["legacy", null], ["ggx", GGX_SCENE]]) {
        for (const [mode, options] of MODES) {
            const { log, ledger, renderer } = RenderLegacyScene({ options, extra });
            const expected = MASTER[scene][mode];
            assert.equal(log.length, expected.calls, `${scene} ${mode}`);
            assert.equal(LogDigest(log), expected.log, `${scene} ${mode}`);
            assert.equal(Sha256(JSON.stringify(ledger)), expected.ledger, `${scene} ${mode}`);
            assert.equal(log.some(line => IBL_PATTERN.test(line)), false);
            assert.equal(renderer.environmentLighting, null);
            assert.equal("ibl" in renderer.stats, false);
        }
    }
});

test("legacy materials with an EnvironmentLight: baked, but drawn with master's programs and uniforms", () => {
    for (const [mode, options] of MODES) {
        const plain = RenderLegacyScene({ options });
        const lit = RenderLegacyScene({ options, extra: scene => { scene.sky = new Sky(); withEnvironment(scene); } });
        assert.equal(lit.renderer.environmentLighting.state, "ready", mode);
        // The only new programs are the sky's and the precompute's (full-screen, vNdc): no lit program has GF_IBL.
        assert.equal(sources(lit.log).some(line => IBL_PATTERN.test(line)), false);
        const text = lines => lines.map(line => line.replace(/^shaderSource\(#\d+,/, "shaderSource("));
        assert.deepEqual(text(sources(lit.log).filter(line => !/vNdc|uLutSize/.test(line))), text(sources(plain.log)));
        assert.equal(lit.log.some(line => /uniform.*uIbl/.test(line)), false);
        // Same draws per frame, plus the precompute's full-screen triangles (once).
        const draws = log => log.filter(line => /^draw(Arrays|Elements)/.test(line));
        const bake = 6 + 6 * IBL_SPECULAR_LEVELS + 1; // capture, prefilter, LUT
        assert.equal(draws(lit.log).length, draws(plain.log).length + bake + 2, mode); // + the sky pass of each frame
    }
});

test("GF_IBL is defined only for ggx materials with a baked environment", t => {
    const fragments = log => sources(log).filter(line => line.includes("void main()") && line.includes("outColor = vec4(gfFog("));
    // ggx + environment: every ggx program variant (plain, SurfaceMaterial, instanced alpha test) is GF_IBL.
    const both = RenderLegacyScene({ options: HDR, extra: scene => { GGX_SCENE(scene); withEnvironment(scene); } });
    const ibl = fragments(both.log).filter(line => line.includes("#define GF_IBL"));
    assert.equal(ibl.length, 2, "plain and instanced + alpha test");
    for (const line of ibl) {
        assert.ok(line.includes("#define GF_PBR"));
        assert.ok(line.includes("color += gfIblLighting(normal, viewDirection, albedo, roughness, metallic, ao);"));
    }
    assert.equal(fragments(both.log).filter(line => line.includes("gfLightingPbr(") && !line.includes("GF_IBL")).length, 0);
    assert.ok(both.log.includes("uniform1i(#u:uIblSpecular,9)"));
    assert.ok(both.log.includes("uniform1i(#u:uIblBrdfLut,10)"));
    assert.deepEqual(Object.keys(both.renderer.variantShaders.standard).map(Number).filter(flags => flags & 128).sort(), [192, 210]);
    // Legacy, toon and water materials ignore it; ggx without an environment has none.
    const others = RenderLegacyScene({ extra: scene => {
        withEnvironment(scene); scene.sky = new Sky();
        scene.Add(new Mesh({ geometry: PrimitiveMesh.Sphere(0.5), material: new ToonMaterial({ brdf: "ggx" }), transform: new Transform3D() }));
        scene.Add(new Mesh({ geometry: PrimitiveMesh.Plane(1, 1), material: new WaterMaterial({ brdf: "ggx" }), transform: new Transform3D() }));
    } });
    assert.equal(fragments(others.log).some(line => line.includes("GF_IBL") || line.includes("GF_PBR")), false);
    const none = RenderLegacyScene({ extra: GGX_SCENE });
    assert.equal(none.log.some(line => line.includes("GF_IBL")), false);
    // No EXT_color_buffer_float: no bake, no GF_IBL, one warning, stats.ibl "unavailable".
    const warn = t.mock.method(console, "warn", () => {});
    const light = new EnvironmentLight();
    const missing = RenderLegacyScene({ extensions: [], extra: scene => { GGX_SCENE(scene); scene.Add(light); } });
    assert.equal(missing.log.some(line => line.includes("GF_IBL")), false);
    assert.equal(missing.renderer.stats.ibl, "unavailable");
    assert.deepEqual(light.bake, { state: "unavailable", reason: "no-extension" });
    assert.equal(warn.mock.calls.filter(call => /environment lighting unavailable/.test(call.arguments[0])).length, 1);
    // "sky" with no sky in the scene waits (no bake, no GF_IBL) and warns once.
    const waiting = new EnvironmentLight();
    const noSky = RenderLegacyScene({ extra: scene => { scene.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial({ brdf: "ggx" }) })); scene.Add(waiting); } });
    assert.equal(noSky.log.some(line => line.includes("GF_IBL")), false);
    assert.equal(waiting.bake, null);
    assert.equal(warn.mock.calls.filter(call => /needs a scene sky/.test(call.arguments[0])).length, 1);
});

test("the GF_IBL fragment: gf_ibl once, before gfLightingPbr, which adds the environment last", () => {
    const pbr = PbrFragment(BuiltinShaders.standard.fragment.replace("\n", "\n#define GF_PBR\n"));
    const source = IblFragment(PbrFragment(BuiltinShaders.standard.fragment.replace("\n", "\n#define GF_PBR\n#define GF_IBL\n")));
    assert.ok(source);
    for (const marker of ["uniform samplerCube uIblSpecular;", "vec3 gfIblLighting(", "float gfDistributionGGX(", "vec3 gfLightingPbr(", "color += gfIblLighting("]) {
        assert.equal(source.split(marker).length, 2, `${marker} once`);
    }
    assert.ok(source.indexOf("vec3 gfIblLighting(") < source.indexOf("vec3 gfLightingPbr("));
    assert.ok(source.indexOf("color += gfIblLighting(") < source.indexOf("return min(color, vec3(GF_BRDF_MAX_RADIANCE));"));
    assert.match(source, /textureLod\(uIblSpecular, gfIblDirection\(R\), r \* uIblParams\.y\)/);
    // The GF_PBR source alone, the built-in sources and gf_pbr are untouched.
    assert.equal(IBL_PATTERN.test(pbr), false);
    assert.equal(IBL_PATTERN.test(ShaderLibrary.gf_pbr), false);
    for (const stages of Object.values(BuiltinShaders)) for (const stage of Object.values(stages)) assert.equal(IBL_PATTERN.test(stage), false);
    assert.equal(IblFragment(source), null, "already GF_IBL");
    assert.equal(IblFragment(BuiltinShaders.standard.fragment), null, "not a GF_PBR fragment");
});

test("precompute: mip roughness mapping, cube faces, ledger bytes and the ibl profiler phase", () => {
    const light = new EnvironmentLight({ intensity: 0.7, rotation: 0.3 });
    const { log, renderer, ledger, scene, camera } = RenderLegacyScene({ options: HDR, extra: scene => { GGX_SCENE(scene); scene.Add(light); } });
    // Mip m of the prefiltered cube holds roughness m / (levels - 1), at size 128 >> m.
    assert.deepEqual(Array.from({ length: 6 }, (_, level) => IblMipRoughness(level, 6)), [0, 0.2, 0.4, 0.6, 0.8, 1]);
    for (const roughness of [0, 0.1, 0.55, 1]) near(IblMipRoughness(IblRoughnessLod(roughness, 6), 6), roughness, 1e-12);
    assert.equal(IblRoughnessLod(0.55, 6), 2.75);
    assert.equal(IblRoughnessLod(2, 6), 5);
    // The bake runs before the frame's draws: its uRoughness uploads come first, one per level.
    const roughness = log.filter(line => line.startsWith("uniform1f(#u:uRoughness,")).map(line => Number(line.slice(24, -1)));
    assert.deepEqual(roughness.slice(0, 6), [0, 0.2, 0.4, 0.6, 0.8, 1]);
    const viewports = log.filter(line => line.startsWith("viewport(0,0,")).map(line => line.slice(13, -1));
    const start = viewports.indexOf("128,128");
    assert.deepEqual(viewports.slice(start, start + 7), ["128,128", "128,128", "64,64", "32,32", "16,16", "8,8", "4,4"], "capture, then the six levels");
    assert.ok(log.includes("texStorage2D(TEXTURE_CUBE_MAP,6,RGBA16F,128,128)"));
    assert.ok(log.includes("texStorage2D(TEXTURE_CUBE_MAP,8,RGBA16F,128,128)"), "source cube, full chain");
    assert.ok(log.includes("texStorage2D(TEXTURE_2D,1,RG16F,128,128)"));
    assert.equal(log.filter(line => line.startsWith("readPixels(")).length, 6, "SH9 from one level of each face");
    assert.ok(log.includes("readPixels(0,0,32,32,RGBA,FLOAT,[Float32Array:4096])"));
    // Ledger: the two named targets with their bytes; the source cube is gone.
    const specularBytes = 6 * 8 * (128 ** 2 + 64 ** 2 + 32 ** 2 + 16 ** 2 + 8 ** 2 + 4 ** 2);
    assert.equal(specularBytes, 1048320);
    assert.deepEqual(ledger.targets.iblSpecular, { format: "RGBA16F", colorSpace: "scene", cube: true, width: 128, height: 128, levels: 6, bytes: specularBytes });
    assert.deepEqual(ledger.targets.iblBrdfLut, { format: "RG16F", colorSpace: "data", width: 128, height: 128, levels: 1, bytes: 65536 });
    const state = renderer.environmentLighting;
    assert.deepEqual(renderer.profiler.ledger.Describe(state.specular), { internalFormat: "RGBA16F", colorSpace: "linear", width: 128, height: 128, levels: 6, bytes: specularBytes });
    assert.equal(renderer.profiler.ledger.Describe(state.brdfLut).bytes, 65536);
    assert.equal(light.bake.state, "ready");
    assert.equal(light.bake.bytes, specularBytes + 65536);
    assert.equal(light.bake.irradiance.length, 27);
    assert.equal(typeof renderer.profiler.cpu.ibl, "number");
    assert.equal(renderer.stats.ibl, "ready");
    // Baked once: the second frame did not bake again; Invalidate() bakes again and frees the old cube.
    assert.equal(log.filter(line => line.startsWith("texStorage2D(TEXTURE_CUBE_MAP,6,")).length, 1);
    const before = renderer.profiler.ledger.textures.live;
    light.Invalidate();
    renderer.Render(scene, camera);
    assert.notEqual(renderer.environmentLighting.specular, state.specular);
    assert.equal(renderer.profiler.ledger.textures.live, before, "old specular cube deleted");
    // Intensity, levels and rotation reach uIblParams; the SH coefficients uIblIrradiance[0].
    assert.ok(log.includes("uniform4fv(#u:uIblParams,[Float32Array:4])"));
    assert.ok(log.includes("uniform3fv(#u:uIblIrradiance[0],[Float32Array:27])"));
    assert.deepEqual(Array.from(renderer.scratch.iblParams), [0.7, 5, Math.cos(-0.3), Math.sin(-0.3)].map(Math.fround));
    renderer.Dispose();
    assert.equal(renderer.environmentLighting, null);
});

test("EnvironmentLight: options, the panorama source and the implicit ambient", () => {
    assert.throws(() => new EnvironmentLight({ size: 100 }), /power of two/);
    assert.throws(() => new EnvironmentLight({ levels: 1 }), /levels/);
    assert.equal(new EnvironmentLight({ size: 16, levels: 9 }).levels, 5, "clamped to the full chain");
    const light = new EnvironmentLight();
    assert.deepEqual([light.type, light.source, light.intensity, light.size, light.levels, light.version], ["environment", "sky", 1, IBL_SPECULAR_SIZE, IBL_SPECULAR_LEVELS, 0]);
    light.Invalidate();
    assert.equal(light.version, 1);
    // Equirect HDR data: uploaded as RGBA16F floats, captured at width / 4 (clamped to [size, 512]), then freed.
    const data = { width: 1024, height: 512, data: new Float32Array(1024 * 512 * 4).fill(0.5) };
    const panorama = new EnvironmentLight({ source: data });
    const { log, renderer } = RenderLegacyScene({ extra: scene => { GGX_SCENE(scene); scene.Add(panorama); } });
    assert.ok(log.includes("texImage2D(TEXTURE_2D,0,RGBA16F,1024,512,0,RGBA,FLOAT,[Float32Array:2097152])"));
    assert.ok(log.includes("texStorage2D(TEXTURE_CUBE_MAP,9,RGBA16F,256,256)"));
    assert.equal(panorama.bake.sourceSize, 256);
    assert.equal(renderer.skyTextures.has(data), false, "the captured panorama is not kept");
    assert.throws(() => RenderLegacyScene({ extra: scene => scene.Add(new EnvironmentLight({ source: 42 })) }), /source must be/);
    // GF_IBL programs: no AmbientLight means no implicit 0.12 ambient; an AmbientLight still adds.
    const implicit = RenderLegacyScene({ extra: scene => { GGX_SCENE(scene); withEnvironment(scene); scene.lights = scene.lights.filter(l => l.type !== "ambient"); } });
    assert.ok(implicit.log.includes("uniform1f(#u:uAmbientIntensity,0)"));
    assert.ok(implicit.log.includes("uniform1f(#u:uAmbientIntensity,0.12)"), "non-IBL programs keep it");
    const explicit = RenderLegacyScene({ extra: scene => { GGX_SCENE(scene); withEnvironment(scene); } });
    assert.equal(explicit.log.includes("uniform1f(#u:uAmbientIntensity,0)"), false);
    assert.ok(new AmbientLight().intensity > 0);
});

test("CPU reference: SH9 projection of known functions and their irradiance", () => {
    const sh = ProjectSH9(() => [2, 1, 0.5]);
    sh[0].forEach((value, c) => near(value, [2, 1, 0.5][c] * 2 * Math.sqrt(Math.PI), 1e-5, "c00 (0.282095 = 1 / (2√π) to 6 places)"));
    for (let k = 1; k < 9; k++) for (const value of sh[k]) near(value, 0, 1e-9, `c${k}`);
    // A uniform environment: E = π L for every normal; gf_ibl's diffuse term (E / π) is L (white furnace).
    for (const n of [[0, 1, 0], [1, 0, 0], [0.6, -0.48, 0.64]]) {
        SH9Irradiance(sh, n).forEach((value, c) => near(value, Math.PI * [2, 1, 0.5][c], 1e-4));
        SH9Diffuse(SH9DiffuseCoefficients(sh), n).forEach((value, c) => near(value, [2, 1, 0.5][c], 1e-5));
    }
    // L = y (band 1): c(1,-1) = 0.488603 · 4π/3, and E(n) = 2π/3 · n.y exactly.
    const linear = ProjectSH9(d => [d[1], d[1], d[1]]);
    near(linear[1][0], 0.488603 * 4 * Math.PI / 3, 1e-4, "c1-1");
    for (const k of [0, 2, 3, 4, 5, 6, 7, 8]) near(linear[k][0], 0, 1e-6, `c${k}`);
    for (const n of [[0, 1, 0], [0, -1, 0], [0.6, 0.8, 0]]) near(SH9Irradiance(linear, n)[0], 2 * Math.PI / 3 * n[1], 1e-4);
    // L = 3z² − 1 (band 2): c20 = 0.315392 · 16π/5; a function of x picks c11 (orientation of the faces).
    near(ProjectSH9(d => Array(3).fill(3 * d[2] * d[2] - 1))[6][0], 0.315392 * 16 * Math.PI / 5, 2e-3, "c20");
    const x = ProjectSH9(d => [d[0], 0, 0]);
    near(x[3][0], 0.488603 * 4 * Math.PI / 3, 1e-4, "c11");
    near(x[1][0], 0, 1e-6); near(x[2][0], 0, 1e-6);
    assert.deepEqual(SH9Basis([0, 0, 1]).map(v => Math.round(v * 1e6) / 1e6), [0.282095, 0, 0.488603, 0, 0, 0, 0.630784, 0, 0]);
});

test("CPU reference: BRDF LUT against known split-sum values and a brute-force integral", () => {
    // Alpha 1 head-on: A + B is the directional albedo of the white lobe, 1 − ln 2 (as in M2's furnace).
    const [a1, b1] = IntegrateBrdf(1, 1, 4096);
    near(a1 + b1, 1 - Math.LN2, 2e-3, "A + B (N·V 1, roughness 1)");
    // Smooth: the lobe is a mirror, F0·A + B → Schlick: A + B → 1, B → (1 − N·V)^5.
    for (const NoV of [0.25, 0.5, 1]) {
        const [a, b] = IntegrateBrdf(NoV, 0, 256);
        near(a + b, 1, 2e-3, `A + B at roughness 0, N·V ${NoV}`);
        near(b, (1 - NoV) ** 5, 2e-3, `B at roughness 0, N·V ${NoV}`);
    }
    // Against a brute-force hemisphere integral of the M2 BRDF (BrdfDirect: π·f·N·L for a unit light):
    // a white metal (F = 1) gives A + B, a black metal (F0 = 0) gives B.
    const integrate = (NoV, roughness, albedo) => {
        const V = [Math.sqrt(1 - NoV * NoV), 0, NoV], N = [0, 0, 1], steps = 360;
        let sum = 0;
        for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
            const theta = (i + 0.5) / steps * Math.PI / 2, phi = (j + 0.5) / steps * 2 * Math.PI;
            const L = [Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi), Math.cos(theta)];
            sum += BrdfDirect(N, V, L, [1, 1, 1], [albedo, albedo, albedo], roughness, 1)[0] / Math.PI * Math.sin(theta) * (Math.PI / 2 / steps) * (2 * Math.PI / steps);
        }
        return sum;
    };
    for (const [NoV, roughness] of [[0.5, 0.5], [0.9, 0.7], [0.2, 0.4], [0.7, 1]]) {
        const [a, b] = IntegrateBrdf(NoV, roughness, 2048);
        near(a + b, integrate(NoV, roughness, 1), 6e-3, `A + B at (${NoV}, ${roughness})`);
        near(b, integrate(NoV, roughness, 0), 3e-3, `B at (${NoV}, ${roughness})`);
    }
    // Known values of this LUT (engine's height-correlated Smith V), and the bilinear read.
    const [a, b] = IntegrateBrdf(0.5, 0.5, 4096);
    near(a, 0.835, 3e-3); near(b, 0.022, 2e-3);
    const lut = BuildBrdfLut(8, 64);
    assert.equal(lut.length, 128);
    const texel = IntegrateBrdf(2.5 / 8, 5.5 / 8, 64);
    SampleBrdfLut(lut, 8, 2.5 / 8, 5.5 / 8).forEach((value, c) => near(value, texel[c], 1e-6));
});

test("CPU reference: Hammersley points, GGX sampling, the prefilter and cube faces", () => {
    assert.deepEqual([0, 1, 2, 3].map(RadicalInverse), [0, 0.5, 0.25, 0.75]);
    assert.deepEqual(Hammersley(3, 8), [0.375, 0.75]);
    // Alpha → 0: every half vector is N; the prefilter of a smooth lobe is the mirror value.
    const N = [0.6, 0.48, 0.64];
    ImportanceSampleGGX([0.3, 0.9], N, 1e-4).forEach((value, c) => near(value, N[c], 1e-3));
    const radiance = d => [1 + d[1], 1, 1];
    near(PrefilterGGX(radiance, [0, 1, 0], 0.045, 256)[0], 2, 2e-3);
    // A rough lobe pulls a linear environment towards its mean (prefiltered L = 1 + k·y, k < 1).
    const rough = PrefilterGGX(radiance, [0, 1, 0], 1, 4096)[0];
    assert.ok(rough > 1.3 && rough < 1.9, `${rough}`);
    assert.ok(PrefilterSampleLod(1, 0.04, 128, 512) === 0, "a sharp lobe samples level 0");
    assert.ok(PrefilterSampleLod(0.5, 1, 128, 512) > 3, "a wide one a small mip");
    // Faces: the centre of face f is its axis; DirectionToCube inverts CubeFaceDirection.
    const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    axes.forEach((axis, face) => {
        assert.deepEqual(CubeFaceDirection(face, 0, 0).map(v => v + 0), axis);
        const hit = DirectionToCube(CubeFaceDirection(face, 0.4, -0.7));
        assert.equal(hit.face, face);
        near(hit.s, 0.7, 1e-12); near(hit.t, 0.15, 1e-12);
        // The face's ray matrix maps (ndc, 1) to the same direction (unnormalised).
        const m = CubeFaceRayMatrix(new Float64Array(9), face), v = [0.4, -0.7, 1];
        const ray = [0, 1, 2].map(r => m[r] * v[0] + m[3 + r] * v[1] + m[6 + r] * v[2]);
        const length = Math.hypot(...ray);
        ray.forEach((value, c) => near(value / length, CubeFaceDirection(face, 0.4, -0.7)[c], 1e-12));
    });
    // Rotation turns the capture like SkyRayMatrix: +90° samples +X's texel from −Z… (−rotation).
    const turned = CubeFaceRayMatrix(new Float64Array(9), 0, Math.PI / 2);
    near(turned[6], 0, 1e-12); near(turned[8], 1, 1e-12);
});

test("DecodeRadiance: run-length and flat scanlines", () => {
    const header = text => [...text].map(c => c.charCodeAt(0));
    const value = (mantissa, exponent) => exponent ? mantissa * 2 ** (exponent - 136) : 0;
    // 8 × 1, run-length: R a run of 128, G literal 0..7 × 16, B a run of 64, E a run of 129.
    const rle = [...header("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 8\n"), 2, 2, 0, 8,
        128 + 8, 128, 8, 0, 16, 32, 48, 64, 80, 96, 112, 128 + 8, 64, 128 + 8, 129];
    const image = DecodeRadiance(new Uint8Array(rle));
    assert.deepEqual([image.width, image.height, image.data.length], [8, 1, 32]);
    for (let x = 0; x < 8; x++) assert.deepEqual(Array.from(image.data.slice(x * 4, x * 4 + 4)), [value(128, 129), value(16 * x, 129), value(64, 129), 1]);
    assert.equal(image.data[0], 1);
    // 2 × 2, flat RGBE quadruples (row 0 is the top).
    const flat = [...header("#?RGBE\nFORMAT=32-bit_rle_rgbe\nEXPOSURE=1\n\n-Y 2 +X 2\n"), 128, 64, 32, 130, 0, 0, 0, 0, 255, 255, 255, 128, 1, 2, 3, 136];
    const small = DecodeRadiance(new Uint8Array(flat).buffer);
    assert.deepEqual(Array.from(small.data), [2, 1, 0.5, 1, 0, 0, 0, 1, value(255, 128), value(255, 128), value(255, 128), 1, 1, 2, 3, 1]);
    assert.throws(() => DecodeRadiance(new Uint8Array(header("P6\n"))), /signature|truncated/);
    assert.throws(() => DecodeRadiance(new Uint8Array(header("#?RADIANCE\nFORMAT=32-bit_rle_xyze\n\n-Y 1 +X 8\n"))), /unsupported format/);
    assert.throws(() => DecodeRadiance(new Uint8Array(rle.slice(0, -3))), /truncated|run/);
});
