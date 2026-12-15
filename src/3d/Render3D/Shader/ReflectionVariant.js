import { SSR_NORMAL_GLSL } from "../Post/Ssr.js";

/**
 * AAA-02 (G12 / G14): the GF_PROBES and GF_SSR forms of a GF_IBL lit fragment, and the
 * GF_SSR_GBUFFER form of any built-in lit fragment (the SSR pre-pass). Derived at compile time
 * from the program's own source, so programs without them keep their exact GLSL.
 *
 * GF_PROBES / GF_SSR replace the environment's specular lookup in gf_ibl (and, with GF_PROBES, its
 * SH9 diffuse irradiance) by gfReflectionRadiance() / gfReflectionIrradiance(): the up to 2 local
 * probes of the draw, box-projected and blended per pixel over the EnvironmentLight, then the
 * screen-space reflection where its ray hit. Probe and SSR radiance are absolute, so they are
 * divided by the environment's intensity, which gfIblLighting() multiplies back. A GF_WET
 * puddle's planar reflection subtracts what these return (it takes their place there).
 */

/** gf_ibl's specular lookup, its diffuse line and GF_WET's puddle subtraction. */
const IBL_SPECULAR = "    vec3 prefiltered = textureLod(uIblSpecular, gfIblDirection(R), r * uIblParams.y).rgb;";
const IBL_DIFFUSE = "    vec3 diffuse = gfBrdfDiffuseColor(albedo, metallic) * gfIblIrradiance(gfIblDirection(N));";
const PUDDLE_ENVIRONMENT = "    reflected -= textureLod(uIblSpecular, gfIblDirection(reflect(-V, N)), 0.0).rgb * uIblParams.x * ao;";
const IBL_LIGHTING = "\nvec3 gfIblLighting(";

/** The GLSL of GF_PROBES / GF_SSR, inserted before gfIblLighting() (after gf_ibl's uniforms). */
export const REFLECTION_GLSL = `
// GF_PROBES / GF_SSR (AAA-02): local reflection probes and screen-space reflections over the
// environment's specular, see ReflectionVariant.js.
#ifdef GF_PROBES
uniform samplerCube uProbeCube0;
uniform samplerCube uProbeCube1;
uniform int uProbeCount;            // probes of this draw (0..2), the more specific first
uniform vec3 uProbeBoxMin[2];
uniform vec3 uProbeBoxMax[2];
uniform vec3 uProbePosition[2];     // capture points
uniform vec4 uProbeParams[2];       // x: blend distance, y: levels - 1, z: intensity, w: 1 with box projection
uniform vec3 uProbeIrradiance0[9];  // SH9 irradiance / pi of each probe (as uIblIrradiance)
uniform vec3 uProbeIrradiance1[9];
uniform vec2 uProbeHasIrradiance;

// A probe's influence here: 1 deeper than its blend distance inside its box, 0 outside.
float gfProbeWeight(int i) {
    if (i >= uProbeCount) return 0.0;
    vec3 inside = min(vWorldPosition - uProbeBoxMin[i], uProbeBoxMax[i] - vWorldPosition);
    float m = min(min(inside.x, inside.y), inside.z);
    if (m < 0.0) return 0.0;
    return uProbeParams[i].x > 0.0 ? min(1.0, m / uProbeParams[i].x) : 1.0;
}

// The cube direction of a reflected ray: box-projected (where the ray leaves the box, seen from the
// capture point) or the ray itself.
vec3 gfProbeDirection(int i, vec3 R) {
    if (uProbeParams[i].w < 0.5) return R;
    vec3 safe = vec3(R.x >= 0.0 ? max(R.x, 1e-5) : min(R.x, -1e-5), R.y >= 0.0 ? max(R.y, 1e-5) : min(R.y, -1e-5), R.z >= 0.0 ? max(R.z, 1e-5) : min(R.z, -1e-5));
    vec3 exits = (mix(uProbeBoxMin[i], uProbeBoxMax[i], step(0.0, safe)) - vWorldPosition) / safe;
    float t = max(min(min(exits.x, exits.y), exits.z), 0.0);
    return vWorldPosition + R * t - uProbePosition[i];
}

// Weights of probe 0, probe 1 and (what remains) the environment.
vec2 gfProbeBlend() {
    float w0 = gfProbeWeight(0);
    return vec2(w0, gfProbeWeight(1) * (1.0 - w0));
}

vec3 gfProbeSH(vec3 c[9], vec3 n) {
    vec3 e = c[0] * 0.282095 + c[1] * (0.488603 * n.y) + c[2] * (0.488603 * n.z) + c[3] * (0.488603 * n.x)
        + c[4] * (1.092548 * n.x * n.y) + c[5] * (1.092548 * n.y * n.z) + c[6] * (0.315392 * (3.0 * n.z * n.z - 1.0))
        + c[7] * (1.092548 * n.x * n.z) + c[8] * (0.546274 * (n.x * n.x - n.y * n.y));
    return max(e, vec3(0.0));
}
#endif
#ifdef GF_SSR
uniform sampler2D uSsrMap;          // half-resolution SSR: premultiplied radiance, alpha = confidence
uniform vec2 uSsrTexel;             // 1 / the frame's size
#endif

// Specular radiance reflected along R at roughness r, in the environment's units (x its intensity).
vec3 gfReflectionRadiance(vec3 R, float r) {
    vec3 radiance = textureLod(uIblSpecular, gfIblDirection(R), r * uIblParams.y).rgb;
    float toEnvironment = 1.0 / max(uIblParams.x, 1e-4);
#ifdef GF_PROBES
    vec2 w = gfProbeBlend();
    vec3 local = vec3(0.0);
    if (w.x > 0.0) local += textureLod(uProbeCube0, gfProbeDirection(0, R), r * uProbeParams[0].y).rgb * (uProbeParams[0].z * w.x);
    if (w.y > 0.0) local += textureLod(uProbeCube1, gfProbeDirection(1, R), r * uProbeParams[1].y).rgb * (uProbeParams[1].z * w.y);
    radiance = radiance * (1.0 - w.x - w.y) + local * toEnvironment;
#endif
#ifdef GF_SSR
    vec4 ssr = textureLod(uSsrMap, gl_FragCoord.xy * uSsrTexel, 0.0);
    radiance = radiance * (1.0 - ssr.a) + ssr.rgb * toEnvironment;
#endif
    return radiance;
}

// Diffuse irradiance / pi at the normal: the environment's SH9, blended with the probes' own where
// they have it.
vec3 gfReflectionIrradiance(vec3 N) {
    vec3 irradiance = gfIblIrradiance(gfIblDirection(N));
#ifdef GF_PROBES
    vec2 w = gfProbeBlend() * uProbeHasIrradiance;
    float toEnvironment = 1.0 / max(uIblParams.x, 1e-4);
    vec3 local = vec3(0.0);
    if (w.x > 0.0) local += gfProbeSH(uProbeIrradiance0, N) * (uProbeParams[0].z * w.x);
    if (w.y > 0.0) local += gfProbeSH(uProbeIrradiance1, N) * (uProbeParams[1].z * w.y);
    irradiance = irradiance * (1.0 - w.x - w.y) + local * toEnvironment;
#endif
    return irradiance;
}
`;

/**
 * The GF_PROBES / GF_SSR form of a GF_IBL fragment (IblFragment's output, after GF_WET when wet):
 * REFLECTION_GLSL before gfIblLighting() and its lookups through it. Null when the source lacks an
 * edit point (a project's own `standard_fs`) or already has it.
 * @param {string} fragment - A GF_IBL fragment.
 * @returns {string|null}
 */
export function ReflectionFragment(fragment) {
    let text = String(fragment ?? "");
    if (text.includes("gfReflectionRadiance(")) return null;
    const at = text.indexOf(IBL_LIGHTING);
    if (at < 0 || text.indexOf(IBL_LIGHTING, at + 1) >= 0) return null;
    for (const [find, replace, required] of [
        [IBL_SPECULAR, "    vec3 prefiltered = gfReflectionRadiance(R, r);", true],
        [IBL_DIFFUSE, "    vec3 diffuse = gfBrdfDiffuseColor(albedo, metallic) * gfReflectionIrradiance(N);", true],
        [PUDDLE_ENVIRONMENT, "    reflected -= gfReflectionRadiance(reflect(-V, N), 0.0) * uIblParams.x * ao;", false],
    ]) {
        const index = text.indexOf(find);
        if (index < 0) { if (required) return null; continue; }
        if (text.indexOf(find, index + 1) >= 0) return null;
        text = text.slice(0, index) + replace + text.slice(index + find.length);
    }
    const insert = text.indexOf(IBL_LIGHTING);
    return text.slice(0, insert) + "\n" + REFLECTION_GLSL + text.slice(insert);
}

/** The lighting lines of the built-in lit fragment (legacy) and of its GF_PBR form. */
const LEGACY_LIGHTING = "    vec3 litColor = gfLighting(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);";
const PBR_LIGHTING = "    vec3 litColor = gfLightingPbr(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);";
const MAIN = "\nvoid main() {";

/**
 * The GF_SSR_GBUFFER form of a built-in lit fragment (any of its variants): the surface code runs
 * as in the colour pass, then, in place of the lighting, the world shading normal (octahedral) and
 * the roughness are written and main() returns. The legacy lighting writes roughness 1 (no rays:
 * only GF_PBR materials reflect). Null when the source lacks the lighting line.
 * @param {string} fragment
 * @returns {string|null}
 */
export function SsrGbufferFragment(fragment) {
    const text = String(fragment ?? "");
    const main = text.lastIndexOf(MAIN);
    if (main < 0 || text.includes("gfSsrEncodeNormal(")) return null;
    let body = text.slice(main);
    const pbr = body.includes(PBR_LIGHTING);
    const line = pbr ? PBR_LIGHTING : LEGACY_LIGHTING;
    const at = body.indexOf(line);
    if (at < 0 || body.indexOf(line, at + 1) >= 0) return null;
    const write = "    // GF_SSR_GBUFFER: the SSR pre-pass writes the shading normal and roughness, not the colour.\n"
        + `    outColor = vec4(gfSsrEncodeNormal(normalize(normal)), ${pbr ? "clamp(roughness, 0.0, 1.0)" : "1.0"}, 1.0);\n`
        + "    return;\n";
    body = body.slice(0, at) + write + body.slice(at);
    return text.slice(0, main) + "\n// GF_SSR_GBUFFER: octahedral normals, see Post/Ssr.js." + SSR_NORMAL_GLSL + body;
}

const WRITE_SURFACE = "\nvoid gfWriteSurface(GFSurface s) {\n";

/**
 * SHD-01: the GF_SSR_GBUFFER form of a `surface` ShaderMaterial fragment (gf_surface): the graph's
 * surface code runs as in the colour pass, then gfWriteSurface() writes the world shading normal
 * (octahedral) and the roughness instead of the lit colour, so a `render.brdf: "ggx"` graph (a
 * mirror, chrome) gets screen-space reflections. Null when the source has no gfWriteSurface().
 * @param {string} fragment
 * @returns {string|null}
 */
export function SurfaceSsrGbufferFragment(fragment) {
    const text = String(fragment ?? "");
    const at = text.indexOf(WRITE_SURFACE);
    if (at < 0 || text.indexOf(WRITE_SURFACE, at + 1) >= 0 || text.includes("gfSsrEncodeNormal(")) return null;
    const write = "    // GF_SSR_GBUFFER: the SSR pre-pass writes the shading normal and roughness, not the colour.\n"
        + "    outColor = vec4(gfSsrEncodeNormal(normalize(s.normal)), clamp(s.roughness, 0.0, 1.0), 1.0);\n"
        + "    return;\n";
    return text.slice(0, at) + "\n// GF_SSR_GBUFFER: octahedral normals, see Post/Ssr.js." + SSR_NORMAL_GLSL
        + text.slice(at, at + WRITE_SURFACE.length) + write + text.slice(at + WRITE_SURFACE.length);
}
