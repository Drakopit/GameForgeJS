// Wet surfaces and puddles (SC1-05, SC2-10): the GF_WET variant of a `brdf: "ggx"` StandardMaterial,
// drawn when its wetness is above 0 (its own `wetness`, or the scene Environment's
// `weather.wetness` through `wetResponse`). Only that variant includes this chunk, so the default
// programs and gf_lights are unchanged. CPU reference: Render3D/Material/WetSurface.js.
//
// A wet film darkens the albedo and lowers the roughness (SurfaceMaterial's response). Where the
// puddle mask (red channel, 1 = deepest) lies below the water level 1 - wetness, there is standing
// water: a flat (geometric normal), dielectric mirror (roughness 0) over a darker base, so it
// reflects the image-based light (GF_IBL) and, when the scene has one, the planar reflection.
// The lit program declares what this reads before it: uWetness, vWorldPosition, vNormal, vUv,
// uHasPlanarReflection, uPlanarMatrix, uPlanarMap (and, in GF_IBL, gf_ibl).
#include <gf_brdf>

uniform sampler2D uPuddleMap;   // red: where puddles form (1 = deepest)
uniform bool uHasPuddleMap;
uniform vec2 uPuddleScale;      // mask repeats along U and V

// The water level rises through the mask over this band (soft puddle edges).
#define GF_PUDDLE_EDGE 0.15
// Share of the base colour a puddle absorbs.
#define GF_PUDDLE_DARKEN 0.45

// Puddle coverage 0..1 of a mask value at a wetness: rain fills the mask from its deepest points.
float gfPuddleCoverage(float mask, float wetness) {
    if (wetness <= 0.0) return 0.0;
    float level = 1.0 - wetness;
    return smoothstep(level, level + GF_PUDDLE_EDGE, mask);
}

// The wet response of the surface; returns the puddle coverage at this fragment.
float gfWetSurface(inout vec3 albedo, inout vec3 normal, inout float roughness, inout float metallic) {
    albedo *= 1.0 - uWetness * 0.22;
    roughness = mix(roughness, 0.1, uWetness * 0.75);
    float puddle = uHasPuddleMap ? gfPuddleCoverage(texture(uPuddleMap, vUv * uPuddleScale).r, uWetness) : 0.0;
    albedo *= 1.0 - puddle * GF_PUDDLE_DARKEN;
    roughness = mix(roughness, 0.0, puddle);
    metallic = mix(metallic, 0.0, puddle);
    normal = normalize(mix(normal, normalize(vNormal), puddle));
    return puddle;
}

// The planar reflection seen in a puddle (zero without one): it takes the place of the
// environment's mirror reflection there (GF_IBL's lod-0 specular, which is subtracted).
vec3 gfPuddleReflection(float puddle, vec3 N, vec3 V, vec3 albedo, float metallic, float ao) {
    if (puddle <= 0.0 || !uHasPlanarReflection) return vec3(0.0);
    vec4 projected = uPlanarMatrix * vec4(vWorldPosition, 1.0);
    vec2 uv = projected.xy / projected.w * 0.5 + 0.5;
    vec2 edge = smoothstep(vec2(0.0), vec2(0.06), uv) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - uv);
    vec3 reflected = texture(uPlanarMap, uv).rgb;
    float NoV = clamp(dot(N, V), 1e-4, 1.0);
    vec3 f0 = gfBrdfF0(albedo, metallic);
#ifdef GF_IBL
    vec2 ab = texture(uIblBrdfLut, vec2(NoV, 0.0)).rg;
    vec3 specular = f0 * ab.x + ab.y;
    reflected -= textureLod(uIblSpecular, gfIblDirection(reflect(-V, N)), 0.0).rgb * uIblParams.x * ao;
#else
    vec3 specular = gfFresnelSchlick(f0, NoV);
#endif
    return reflected * specular * (puddle * edge.x * edge.y);
}
