// Image-based lighting (M4, GF_IBL): split-sum specular (Karis 2013) and SH9 diffuse irradiance
// from an EnvironmentLight, for the GF_PBR lit program. WebGL3DRenderer bakes the textures and
// binds them; the GF_IBL variant adds gfIblLighting() to gfLightingPbr(). CPU reference:
// Render3D/Light/IblReference.js.
//
// The environment is radiance: a uniform environment of 1 lights a white Lambert surface to 1
// (the engine's ambient units), and its specular is prefiltered x (F0 x A + B).
#include <gf_brdf>

uniform samplerCube uIblSpecular;   // GGX-prefiltered radiance, roughness = lod / (levels - 1)
uniform sampler2D uIblBrdfLut;      // (A, B) over (N.V, roughness)
uniform vec3 uIblIrradiance[9];     // SH9 irradiance / pi (cosine-convolved)
uniform vec4 uIblParams;            // x: intensity, y: levels - 1, z / w: cos / sin of -rotation

// World direction to the environment's own frame (its rotation about +Y).
vec3 gfIblDirection(vec3 d) {
    return vec3(uIblParams.z * d.x + uIblParams.w * d.z, d.y, -uIblParams.w * d.x + uIblParams.z * d.z);
}

// Lambert radiance per unit diffuse colour: SH9 irradiance / pi at the normal.
vec3 gfIblIrradiance(vec3 n) {
    vec3 e = uIblIrradiance[0] * 0.282095
        + uIblIrradiance[1] * (0.488603 * n.y) + uIblIrradiance[2] * (0.488603 * n.z) + uIblIrradiance[3] * (0.488603 * n.x)
        + uIblIrradiance[4] * (1.092548 * n.x * n.y) + uIblIrradiance[5] * (1.092548 * n.y * n.z)
        + uIblIrradiance[6] * (0.315392 * (3.0 * n.z * n.z - 1.0)) + uIblIrradiance[7] * (1.092548 * n.x * n.z)
        + uIblIrradiance[8] * (0.546274 * (n.x * n.x - n.y * n.y));
    return max(e, vec3(0.0));
}

// Environment light reflected towards V: diffuse irradiance plus split-sum specular, times ambient
// occlusion and the light's intensity.
vec3 gfIblLighting(vec3 N, vec3 V, vec3 albedo, float roughness, float metallic, float ao) {
    float NoV = clamp(dot(N, V), 1e-4, 1.0);
    float r = clamp(roughness, 0.0, 1.0);
    vec3 R = reflect(-V, N);
    vec3 prefiltered = textureLod(uIblSpecular, gfIblDirection(R), r * uIblParams.y).rgb;
    vec2 ab = texture(uIblBrdfLut, vec2(NoV, r)).rg;
    vec3 specular = prefiltered * (gfBrdfF0(albedo, metallic) * ab.x + ab.y);
    vec3 diffuse = gfBrdfDiffuseColor(albedo, metallic) * gfIblIrradiance(gfIblDirection(N));
    return (diffuse + specular) * ao * uIblParams.x;
}
