#version 300 es
precision highp float;

layout(location = 0) in vec3 aPosition;

uniform mat4 uModel;
uniform mat4 uLightViewProjection;

#include <gf_deform>

void main() {
#ifdef GF_WIND
    mat4 deform = gfModelMatrix(uModel) * gfSkinMatrix();
    vec4 worldPosition = deform * vec4(aPosition, 1.0);
    worldPosition.xyz += gfWindOffset(aPosition, deform);
    gl_Position = uLightViewProjection * worldPosition;
#else
    gl_Position = uLightViewProjection * gfModelMatrix(uModel) * gfSkinMatrix() * vec4(aPosition, 1.0);
#endif
}
