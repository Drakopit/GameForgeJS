// Standard vertex interface: attributes, transforms and the varyings every surface reads.
// A program calls gfEmitVertex() from main(), optionally with a displaced position.
// Skinning and instancing (gf_deform) apply inside gfEmitVertex when the renderer enables them.
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aTangent;

uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProjection;
uniform mat4 uNormalMatrix;
uniform mat4 uLightViewProjection;

out vec3 vWorldPosition;
out vec3 vNormal;
out vec2 vUv;
out mat3 vTbn;
out vec4 vShadowCoord;
out vec4 vInstanceColor;

#include <gf_deform>

// Object-space position, normal and tangent (xyz, w = bitangent sign) in; world-space TBN out.
void gfEmitVertex(vec3 position, vec3 objectNormal, vec4 objectTangent, vec2 uv) {
#if defined(GF_SKINNED) || defined(GF_INSTANCED)
    mat4 deform = gfModelMatrix(uModel) * gfSkinMatrix();
    mat3 normalMatrix = transpose(inverse(mat3(deform)));
#else
    mat4 deform = uModel;
    mat3 normalMatrix = mat3(uNormalMatrix);
#endif
    vec4 worldPosition = deform * vec4(position, 1.0);
#ifdef GF_WIND
    worldPosition.xyz += gfWindOffset(position, deform);
#endif
    vec3 normal = normalize(normalMatrix * objectNormal);
    vec3 tangent = normalize(mat3(deform) * objectTangent.xyz);
    tangent = normalize(tangent - normal * dot(normal, tangent));
    vec3 bitangent = cross(normal, tangent) * objectTangent.w;

    vWorldPosition = worldPosition.xyz;
    vNormal = normal;
    vUv = uv;
    vTbn = mat3(tangent, bitangent, normal);
    vShadowCoord = uLightViewProjection * worldPosition;
#ifdef GF_VERTEX_COLOR
    vInstanceColor = gfInstanceTint() * gfVertexColor();
#else
    vInstanceColor = gfInstanceTint();
#endif
    gl_Position = uProjection * uView * worldPosition;
}
