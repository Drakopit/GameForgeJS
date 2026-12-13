// GF_PBR lighting (M2, `brdf: "ggx"`): the scene lights of gf_lights through the gf_brdf
// microfacet model. gfLightingPbr() takes gfLighting()'s arguments; the built-in lit program's
// GF_PBR variant calls it in place of gfLighting(). Ambient and hemisphere light are diffuse
// irradiance (gfBrdfAmbient); IBL (specular ambient) is M4. Toon bands do not apply.
#include <gf_lights>
#include <gf_brdf>

vec3 gfLightingPbr(vec3 worldPosition, vec4 shadowCoord, vec3 normal, vec3 viewDirection, vec3 albedo, float roughness, float metallic, float ao) {
    vec3 hemisphere = mix(uHemisphereGroundColor, uHemisphereSkyColor, normal.y * 0.5 + 0.5);
    vec3 irradiance = uAmbientColor * uAmbientIntensity + hemisphere * uHemisphereIntensity;
    vec3 color = gfBrdfAmbient(irradiance, albedo, metallic, ao);

    if (uHasDirectionalLight) {
        vec3 light = uDirectionalColor * uDirectionalIntensity * readShadow(shadowCoord);
        color += gfBrdfDirect(normal, viewDirection, normalize(-uDirectionalDirection), light, albedo, roughness, metallic);
    }

    for (int i = 0; i < MAX_POINT_LIGHTS; i++) {
        if (i >= uPointLightCount) break;
        vec3 toLight = uPointLightPositions[i] - worldPosition;
        float distanceToLight = length(toLight);
        float attenuation = clamp(1.0 - distanceToLight / uPointLightRanges[i], 0.0, 1.0);
        attenuation *= attenuation;
        color += gfBrdfDirect(normal, viewDirection, toLight / max(distanceToLight, 0.0001),
            uPointLightColors[i] * uPointLightIntensities[i] * attenuation, albedo, roughness, metallic);
    }

    for (int i = 0; i < MAX_SPOT_LIGHTS; i++) {
        if (i >= uSpotLightCount) break;
        vec3 toLight = uSpotLightPositions[i] - worldPosition;
        float distanceToLight = length(toLight);
        vec3 lightDirection = toLight / max(distanceToLight, 0.0001);
        float cone = dot(normalize(-uSpotLightDirections[i]), lightDirection);
        float coneFade = smoothstep(uSpotLightOuterCos[i], uSpotLightInnerCos[i], cone);
        float attenuation = clamp(1.0 - distanceToLight / uSpotLightRanges[i], 0.0, 1.0);
        attenuation *= attenuation * coneFade;
        color += gfBrdfDirect(normal, viewDirection, lightDirection,
            uSpotLightColors[i] * uSpotLightIntensities[i] * attenuation, albedo, roughness, metallic);
    }

    return min(color, vec3(GF_BRDF_MAX_RADIANCE));
}
