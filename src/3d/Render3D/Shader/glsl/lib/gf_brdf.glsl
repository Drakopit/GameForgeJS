// Microfacet BRDF (M2, `brdf: "ggx"`): GGX distribution, Smith height-correlated visibility,
// Schlick Fresnel and Lambert diffuse, metallic/roughness workflow (Karis 2013, Heitz 2014).
// Pure functions of their arguments: any program may include it. The constants are Mesh Studio's
// surface expression (F0 = mix(0.04, albedo, metallic), Schlick power 5, diffuse x (1 - metallic)).
// CPU reference: Render3D/Material/Brdf.js.
//
// Light units follow the engine's lights: a light of colour x intensity E gives a white Lambert
// surface the radiance E x N.L (no 1/pi), so the specular lobe is scaled by pi to stay in step.
#define GF_BRDF_PI 3.14159265359
// Smallest perceptual roughness (alpha = 0.045^2): keeps the GGX peak finite in highp.
#define GF_BRDF_MIN_ROUGHNESS 0.045
// Largest radiance written (under the RGBA16F maximum, 65504).
#define GF_BRDF_MAX_RADIANCE 60000.0

// GGX alpha from perceptual roughness (alpha = roughness^2).
float gfBrdfAlpha(float roughness) {
    float r = clamp(roughness, GF_BRDF_MIN_ROUGHNESS, 1.0);
    return r * r;
}

// D: GGX / Trowbridge-Reitz normal distribution.
float gfDistributionGGX(float NoH, float alpha) {
    float a2 = alpha * alpha;
    float d = NoH * NoH * (a2 - 1.0) + 1.0;
    return a2 / (GF_BRDF_PI * d * d);
}

// V: Smith GGX height-correlated visibility, G / (4 N.L N.V).
float gfVisibilitySmithGGXCorrelated(float NoV, float NoL, float alpha) {
    float a2 = alpha * alpha;
    float lambdaV = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
    float lambdaL = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
    return 0.5 / max(lambdaV + lambdaL, 1e-7);
}

// F: Schlick's Fresnel approximation.
vec3 gfFresnelSchlick(vec3 f0, float cosTheta) {
    return f0 + (vec3(1.0) - f0) * pow(1.0 - clamp(cosTheta, 0.0, 1.0), 5.0);
}

// Specular reflectance at normal incidence (dielectrics 4%, metals their albedo).
vec3 gfBrdfF0(vec3 albedo, float metallic) {
    return mix(vec3(0.04), albedo, clamp(metallic, 0.0, 1.0));
}

// Lambert diffuse colour: metals have none.
vec3 gfBrdfDiffuseColor(vec3 albedo, float metallic) {
    return albedo * (1.0 - clamp(metallic, 0.0, 1.0));
}

// Radiance towards V from one light (light = colour x intensity x shadow x attenuation).
vec3 gfBrdfDirect(vec3 N, vec3 V, vec3 L, vec3 light, vec3 albedo, float roughness, float metallic) {
    float NoL = clamp(dot(N, L), 0.0, 1.0);
    if (NoL <= 0.0) return vec3(0.0);
    float NoV = max(dot(N, V), 1e-4);
    vec3 H = normalize(L + V);
    float NoH = clamp(dot(N, H), 0.0, 1.0);
    float VoH = clamp(dot(V, H), 0.0, 1.0);
    float alpha = gfBrdfAlpha(roughness);
    vec3 F = gfFresnelSchlick(gfBrdfF0(albedo, metallic), VoH);
    vec3 specular = gfDistributionGGX(NoH, alpha) * gfVisibilitySmithGGXCorrelated(NoV, NoL, alpha) * F;
    return (gfBrdfDiffuseColor(albedo, metallic) + GF_BRDF_PI * specular) * light * NoL;
}

// Ambient without IBL (M4): the irradiance lights the diffuse colour only, like the direct
// diffuse term (metals get no ambient), times ambient occlusion.
vec3 gfBrdfAmbient(vec3 irradiance, vec3 albedo, float metallic, float ao) {
    return irradiance * gfBrdfDiffuseColor(albedo, metallic) * ao;
}
