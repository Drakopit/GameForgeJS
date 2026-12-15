// #181: clustered forward lighting (Light/ClusteredLights.js) and the physical falloff.
import test from "node:test";
import assert from "node:assert/strict";
import {
    WebGL3DRenderer, Scene3D, PerspectiveCamera, OrthographicCamera, Mesh, PrimitiveMesh, StandardMaterial, ShaderMaterial, ShaderAsset,
    DirectionalLight, PointLight, SpotLight, AmbientLight, Transform3D, BuiltinShaders, LightSchema, SceneRenderSettings,
    LightClusters, LightAttenuation, LightBoundingSphere, LumensToIntensity, CLUSTERED_LIGHTING_DEFAULTS, CLUSTERED_LIGHTING_FIELDS, LIGHT_FALLOFFS,
} from "../src/3d/index.js";
import { ClusteredLightingFragment, ResolveClusteredLighting, ValidateClusteredLighting, CLUSTER_SHADOW_LINE } from "../src/3d/Render3D/Light/ClusteredLights.js";
import { LocalShadowFragment } from "../src/3d/Render3D/Light/LocalShadows.js";
import { PbrFragment } from "../src/3d/Render3D/Shader/PbrVariant.js";
import { VolumetricMarchFragment } from "../src/3d/Render3D/Post/Volumetric.js";

/** A WebGL2 stand-in that logs calls and keeps each shader's source. */
function LoggingGL() {
    const log = [], sources = [];
    let id = 0;
    return new Proxy({ log, sources, drawingBufferWidth: 640, drawingBufferHeight: 360 }, {
        get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (/^[A-Z_0-9]+$/.test(key)) return key;
            return (...args) => {
                log.push(key === "texImage2D" || key === "texSubImage2D" ? `${key}(${args.slice(0, 8).map(String).join(",")})` : key);
                if (key.startsWith("create")) return { id: ++id };
                if (key === "shaderSource") sources.push(args[1]);
                if (key === "getShaderParameter" || key === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
                if (key === "getUniformLocation") return { id: `u:${args[1]}` };
                if (key === "checkFramebufferStatus") return "FRAMEBUFFER_COMPLETE";
                if (key === "getParameter") return args[0] === "MAX_SAMPLES" ? 4 : null;
                if (key === "getContextAttributes") return { antialias: false };
                return null;
            };
        },
    });
}

function scene({ lights = 12, physical = false } = {}) {
    const s = new Scene3D();
    s.Add(new DirectionalLight({ direction: [-0.4, -1, -0.35] }));
    s.Add(new AmbientLight({ intensity: 0.2 }));
    for (let i = 0; i < lights; i++) s.Add(new PointLight({ position: [i * 3 - 15, 1.5, 0], range: 5, falloff: physical ? "physical" : "legacy" }));
    s.Add(new SpotLight({ position: [0, 4, 2], direction: [0, -1, 0], range: 8 }));
    s.Add(new Mesh({ geometry: PrimitiveMesh.Plane(40, 10), material: new StandardMaterial() }));
    s.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new StandardMaterial({ brdf: "ggx" }), transform: new Transform3D({ position: [0, 0.5, 0] }) }));
    return s;
}

test("settings: off by default, true = the defaults, objects validated and resolved", () => {
    assert.equal(ResolveClusteredLighting(undefined), null);
    assert.equal(ResolveClusteredLighting(false), null);
    assert.deepEqual(ResolveClusteredLighting(true), { ...CLUSTERED_LIGHTING_DEFAULTS });
    assert.deepEqual(ResolveClusteredLighting({ gridZ: 32 }), { ...CLUSTERED_LIGHTING_DEFAULTS, gridZ: 32 });
    assert.throws(() => ResolveClusteredLighting({ gridX: 0 }), /gridX/);
    assert.deepEqual(ValidateClusteredLighting({ maxLights: 5000, near: -1, extra: 1 }, "c").errors.map(e => e.path), ["c.near", "c.maxLights"]);
    assert.deepEqual(ValidateClusteredLighting({ extra: 1 }, "c").warnings.map(e => e.path), ["c.extra"]);
    assert.deepEqual(CLUSTERED_LIGHTING_FIELDS.map(field => field.key), ["enabled", "gridX", "gridY", "gridZ", "near", "maxLights"]);
    // settings.render.clusteredLighting, and the light's falloff field.
    assert.deepEqual(SceneRenderSettings.Validate({ clusteredLighting: { gridX: 8 } }), { valid: true, errors: [], warnings: [] });
    assert.equal(SceneRenderSettings.Validate({ clusteredLighting: 3 }).valid, false);
    for (const type of ["point", "spot"]) {
        const field = LightSchema.Fields(type).find(f => f.key === "falloff");
        assert.deepEqual([field.type, field.default, field.options], ["select", "legacy", LIGHT_FALLOFFS]);
    }
    assert.equal(new PointLight({ falloff: "physical" }).falloff, "physical");
    assert.equal(new SpotLight({ falloff: "nonsense" }).falloff, "legacy");
});

test("falloff: legacy (1 − d / r)², physical inverse-square with a window that reaches 0 at range", () => {
    assert.equal(LightAttenuation(2, 8), (1 - 2 / 8) ** 2);
    assert.equal(LightAttenuation(9, 8), 0);
    const near = LightAttenuation(1, 100, "physical"), far = LightAttenuation(2, 100, "physical");
    assert.ok(Math.abs(near / far - 4) < 1e-5, `${near / far}`);
    assert.equal(LightAttenuation(10, 10, "physical"), 0);
    assert.ok(LightAttenuation(9.9, 10, "physical") < 1e-3);
    assert.equal(LightAttenuation(0, 10, "physical"), 1e4, "1 cm² floor");
    assert.ok(Math.abs(LumensToIntensity(800) - 800 / (4 * Math.PI)) < 1e-12);
});

test("bounding spheres: a narrow spot's sphere is smaller than its range and holds its cone", () => {
    const out = new Float64Array(4);
    const spot = { type: "spot", position: [0, 5, 0], direction: [0, -1, 0], range: 10, outerAngle: 0.4 };
    LightBoundingSphere(spot, out);
    assert.ok(out[3] < 10 && out[3] > 5);
    for (const [angle, distance] of [[0, 10], [0.4, 10], [0.4, 3], [0.2, 0.01]]) {
        const p = [Math.sin(angle) * distance, 5 - Math.cos(angle) * distance, 0];
        assert.ok(Math.hypot(p[0] - out[0], p[1] - out[1], p[2] - out[2]) <= out[3] + 1e-9, `${angle} ${distance}`);
    }
    LightBoundingSphere({ type: "point", position: [1, 2, 3], range: 4 }, out);
    assert.deepEqual(Array.from(out), [1, 2, 3, 4]);
});

test("grid: every light that reaches a visible point is listed in that point's cluster (perspective, jittered, orthographic)", () => {
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const lights = [];
    for (let i = 0; i < 300; i++) {
        const spot = i % 4 === 0;
        const position = [random() * 80 - 40, random() * 6, random() * -80 + 10];
        lights.push(spot ? new SpotLight({ position, direction: [random() - 0.5, -1, random() - 0.5], range: 2 + random() * 10, outerAngle: 0.2 + random() * 1.2 })
            : new PointLight({ position, range: 1 + random() * 12 }));
    }
    const perspective = new PerspectiveCamera({ position: [0, 6, 12], target: [0, 0, -20], fov: 60, near: 0.1, far: 150 });
    perspective.aspect = 16 / 9;
    const jittered = new PerspectiveCamera({ position: [3, 2, 8], target: [-2, 1, -20], fov: 45, near: 0.3, far: 90 });
    jittered.aspect = 2;
    const ortho = new OrthographicCamera({ position: [0, 30, 1], target: [0, 0, -20], viewHeight: 50, near: 0.1, far: 100 });
    ortho.aspect = 1.5;
    for (const [name, camera, jitter] of [["perspective", perspective, false], ["jittered", jittered, true], ["orthographic", ortho, false]]) {
        const view = Float64Array.from(camera.viewMatrix), projection = Float64Array.from(camera.projectionMatrix);
        if (jitter) { projection[8] += 0.0007; projection[9] -= 0.0011; }
        const grid = new LightClusters().Build({ viewMatrix: view, projectionMatrix: projection }, lights, { ...CLUSTERED_LIGHTING_DEFAULTS, near: 0.5 });
        assert.equal(grid.stats.lights, 300);
        let checked = 0, listed = 0;
        for (let k = 0; k < 4000; k++) {
            const p = [random() * 100 - 50, random() * 8 - 1, random() * -100 + 15];
            // In the view volume?
            const m = grid.viewProjection;
            const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
            const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w, y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
            const z = (m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]) / w;
            if (!(w > 0) || Math.abs(x) > 1 || Math.abs(y) > 1 || Math.abs(z) > 1) continue;
            const inCluster = new Set(grid.LightsAt(p));
            listed += inCluster.size;
            lights.forEach((light, index) => {
                const d = Math.hypot(p[0] - light.position[0], p[1] - light.position[1], p[2] - light.position[2]);
                let reaches = d < light.range;
                if (reaches && light.type === "spot") {
                    const l = light.direction, cos = ((p[0] - light.position[0]) * l[0] + (p[1] - light.position[1]) * l[1] + (p[2] - light.position[2]) * l[2]) / Math.max(d, 1e-9);
                    reaches = cos > Math.cos(light.outerAngle);
                }
                if (reaches) assert.ok(inCluster.has(index), `${name}: light ${index} reaches ${p} but is not in its cluster`);
            });
            checked++;
        }
        assert.ok(checked > 300, `${name}: ${checked} points checked`);
        assert.ok(listed / checked < 40, `${name}: lists are culled (${(listed / checked).toFixed(1)} per point of 300)`);
    }
});

test("grid: maxLights drops the lights past it, disabled and dark lights are skipped", () => {
    const camera = new PerspectiveCamera({ position: [0, 2, 10], target: [0, 0, 0] });
    const lights = Array.from({ length: 10 }, (_, i) => new PointLight({ position: [i - 5, 1, 0], range: 3 }));
    lights[1].enabled = false; lights[2].intensity = 0;
    const grid = new LightClusters().Build(camera, lights, { ...CLUSTERED_LIGHTING_DEFAULTS, maxLights: 5 });
    assert.equal(grid.stats.lights, 5);
    assert.equal(grid.stats.dropped, 3);
    assert.deepEqual(grid.lights, [lights[0], ...lights.slice(3, 7)]);
    // Light records: position / range, colour / intensity, direction / cos outer, cos inner / spot / falloff / shadow.
    assert.deepEqual(Array.from(grid.floats.subarray(0, 4)), [-5, 1, 0, 3]);
    assert.equal(grid.floats[15], -1);
});

test("GF_CLUSTERED edit: one cluster loop in gfLighting and gfLightingPbr, local shadows by the light's record", () => {
    const fragment = BuiltinShaders.standard.fragment;
    const edited = ClusteredLightingFragment(fragment);
    assert.ok(edited);
    assert.ok(!/MAX_POINT_LIGHTS; i\+\+/.test(edited.slice(edited.indexOf("vec3 gfLighting("))));
    assert.equal(edited.split("gfClusterRange(worldPosition)").length - 1, 1);
    assert.equal(ClusteredLightingFragment(edited), null, "applied once");
    assert.equal(ClusteredLightingFragment("void main() {}"), null);
    const pbr = ClusteredLightingFragment(PbrFragment(fragment));
    assert.equal(pbr.split("gfClusterRange(worldPosition)").length - 1, 2);
    assert.match(pbr, /color \+= gfBrdfDirect\(normal, viewDirection, lightDirection, light\.color \* light\.intensity \* attenuation/);
    const shadowed = LocalShadowFragment(pbr);
    assert.ok(shadowed);
    assert.equal(shadowed.split("gfLocalShadow(light.shadow, worldPosition, gfLocalShadowN)").length - 1, 2);
    assert.ok(!shadowed.includes(CLUSTER_SHADOW_LINE));
    // Without the edit, LocalShadowFragment is unchanged.
    assert.equal(LocalShadowFragment(fragment).includes("light.shadow"), false);
    // The volumetric march: its own cluster loop only when asked.
    assert.ok(!VolumetricMarchFragment({ steps: 16, lights: true }).includes("gfClusterRange"));
    assert.ok(VolumetricMarchFragment({ steps: 16, lights: true, clustered: true, localShadows: true }).includes("gfVolLocalShadow(gfLight.shadow, p)"));
});

test("renderer: off draws no cluster data; on, lit programs get GF_CLUSTERED, one grid per pass camera, stats", () => {
    const camera = new PerspectiveCamera({ position: [0, 6, 14], target: [0, 0, 0], near: 0.1, far: 100 });
    const offGl = LoggingGL();
    const off = new WebGL3DRenderer({ width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => offGl }, { assets: null });
    off.Render(scene(), camera);
    assert.equal(off.clusteredLighting, null);
    assert.equal(off.stats.clusteredLighting, undefined);
    assert.ok(!offGl.log.some(call => call.includes("RGBA32UI")));
    assert.ok(!offGl.sources.some(source => source.includes("GF_CLUSTERED")));

    const gl = LoggingGL();
    const renderer = new WebGL3DRenderer({ width: 640, height: 360, clientWidth: 0, clientHeight: 0, getContext: () => gl }, { assets: null, clusteredLighting: true });
    const s = scene({ lights: 40, physical: true });
    renderer.Render(s, camera);
    const stats = renderer.stats.clusteredLighting;
    assert.ok(stats, "stats.clusteredLighting");
    assert.equal(stats.lights, 41);
    assert.equal(stats.builds, 1);
    assert.equal(stats.clusters, 16 * 9 * 24);
    assert.ok(stats.indices > 0);
    assert.ok(gl.log.some(call => call.startsWith("texImage2D(TEXTURE_2D,0,RGBA32UI,1024,")));
    assert.ok(gl.log.some(call => call.startsWith("texSubImage2D(TEXTURE_2D,0,0,0,1024,")));
    assert.ok(gl.sources.some(source => source.includes("#define GF_CLUSTERED") && source.includes("gfClusterRange(worldPosition)")));
    // No per-object assignment for clustered programs (past 4 + 2 lights).
    assert.ok(!renderer.stats.lights || renderer.stats.lights.objects === 0);
    // A second frame rebuilds (lights may move); a ShaderMaterial that includes gf_lights gets the loop too.
    const asset = new ShaderAsset({ format: "gameforge.shader", version: 1, name: "Lit", domain: "surface", properties: [],
        glsl: { fragment: "#version 300 es\nprecision highp float;\n#include <gf_surface>\nvoid main() {\n    GFSurface s = gfDefaultSurface();\n    s.albedo = vec3(0.7);\n    gfWriteSurface(s);\n}" } });
    s.Add(new Mesh({ geometry: PrimitiveMesh.Cube(1), material: new ShaderMaterial({ shader: asset }), transform: new Transform3D({ position: [2, 0.5, 0] }) }));
    renderer.Render(s, camera);
    assert.equal(renderer.stats.clusteredLighting.builds, 1);
    assert.ok(gl.sources.some(source => source.includes("gfClusterRange(worldPosition)") && source.includes("gfWriteSurface")));
    // Writable: off again draws as without it.
    renderer.clusteredLighting = false;
    renderer.Render(s, camera);
    assert.equal(renderer.stats.clusteredLighting, undefined);
});
