/**
 * GPU programs of the image-based lighting precompute (M4, `EnvironmentLight`), run by
 * WebGL3DRenderer at load time. They draw one full-screen triangle per target (the sky pass's
 * vertex stage, `vNdc`) and include gf_brdf, so the LUT and the prefilter use the same GGX alpha,
 * D and V as the lit program. CPU reference: Render3D/Light/IblReference.js.
 */
import { IBL_LUT_SAMPLES, IBL_PREFILTER_SAMPLES } from "../Light/IblReference.js";

/** Hammersley points and GGX importance sampling (IblReference: Hammersley, ImportanceSampleGGX). */
const SAMPLING = `
float gfRadicalInverse(uint bits) {
    bits = (bits << 16u) | (bits >> 16u);
    bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
    bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
    bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
    bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
    return float(bits) * 2.3283064365386963e-10;
}
vec3 gfImportanceSampleGGX(vec2 xi, vec3 n, float alpha) {
    float phi = 2.0 * GF_BRDF_PI * xi.x;
    float cosTheta = sqrt((1.0 - xi.y) / (1.0 + (alpha * alpha - 1.0) * xi.y));
    float sinTheta = sqrt(max(1.0 - cosTheta * cosTheta, 0.0));
    vec3 h = vec3(sinTheta * cos(phi), sinTheta * sin(phi), cosTheta);
    vec3 up = abs(n.z) < 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
    vec3 tangentX = normalize(cross(up, n));
    vec3 tangentY = cross(n, tangentX);
    return normalize(tangentX * h.x + tangentY * h.y + n * h.z);
}
`;

/** BRDF integration LUT (RG16F): (A, B) at N.V = u, roughness = v (IblReference.IntegrateBrdf). */
export const IBL_LUT_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
out vec4 outColor;
uniform float uLutSize;
#include <gf_brdf>
${SAMPLING}
const uint SAMPLES = ${IBL_LUT_SAMPLES}u;
void main() {
    vec2 uv = gl_FragCoord.xy / uLutSize;
    float NoV = uv.x;
    float alpha = gfBrdfAlpha(uv.y);
    vec3 V = vec3(sqrt(max(1.0 - NoV * NoV, 0.0)), 0.0, NoV);
    const vec3 N = vec3(0.0, 0.0, 1.0);
    float a = 0.0, b = 0.0;
    for (uint i = 0u; i < SAMPLES; i++) {
        vec3 H = gfImportanceSampleGGX(vec2(float(i) / float(SAMPLES), gfRadicalInverse(i)), N, alpha);
        float VoH0 = dot(V, H);
        vec3 L = 2.0 * VoH0 * H - V;
        float NoL = clamp(L.z, 0.0, 1.0), NoH = clamp(H.z, 0.0, 1.0), VoH = clamp(VoH0, 0.0, 1.0);
        if (NoL > 0.0) {
            float gVis = 4.0 * gfVisibilitySmithGGXCorrelated(NoV, NoL, alpha) * NoL * VoH / max(NoH, 1e-7);
            float fc = pow(1.0 - VoH, 5.0);
            a += (1.0 - fc) * gVis;
            b += fc * gVis;
        }
    }
    outColor = vec4(a / float(SAMPLES), b / float(SAMPLES), 0.0, 1.0);
}`;

/**
 * GGX prefilter of one face and mip of the specular cube (N = V = R), by filtered importance
 * sampling of the mipmapped source cube. Roughness 0 copies the source (the mirror level).
 */
export const IBL_PREFILTER_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
in vec2 vNdc;
out vec4 outColor;
uniform mat3 uFaceRay;
uniform samplerCube uSource;
uniform float uRoughness;
uniform float uSourceSize;
uniform float uBaseLod;
uniform float uMaxLod;
#include <gf_brdf>
${SAMPLING}
const uint SAMPLES = ${IBL_PREFILTER_SAMPLES}u;
void main() {
    vec3 N = normalize(uFaceRay * vec3(vNdc, 1.0));
    if (uRoughness <= 0.0) {
        outColor = vec4(textureLod(uSource, N, uBaseLod).rgb, 1.0);
        return;
    }
    float alpha = gfBrdfAlpha(uRoughness);
    float saTexel = 4.0 * GF_BRDF_PI / (6.0 * uSourceSize * uSourceSize);
    vec3 sum = vec3(0.0);
    float weight = 0.0;
    for (uint i = 0u; i < SAMPLES; i++) {
        vec3 H = gfImportanceSampleGGX(vec2(float(i) / float(SAMPLES), gfRadicalInverse(i)), N, alpha);
        float VoH = dot(N, H);
        vec3 L = 2.0 * VoH * H - N;
        float NoL = dot(N, L);
        if (NoL > 0.0) {
            float pdf = gfDistributionGGX(clamp(VoH, 0.0, 1.0), alpha) * 0.25;
            float saSample = 1.0 / (float(SAMPLES) * pdf + 1e-4);
            float lod = clamp(0.5 * log2(saSample / saTexel), 0.0, uMaxLod);
            sum += textureLod(uSource, L, lod).rgb * NoL;
            weight += NoL;
        }
    }
    outColor = vec4(sum / max(weight, 1e-4), 1.0);
}`;
