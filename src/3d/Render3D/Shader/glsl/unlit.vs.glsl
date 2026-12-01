#version 300 es
precision highp float;

layout(location = 0) in vec3 aPosition;
layout(location = 2) in vec2 aUv;

uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProjection;

out vec2 vUv;
out vec3 vWorldPosition;
out vec4 vInstanceColor;

#include <gf_deform>

void main() {
    vec4 worldPosition = gfModelMatrix(uModel) * gfSkinMatrix() * vec4(aPosition, 1.0);
    vUv = aUv;
    vWorldPosition = worldPosition.xyz;
    vInstanceColor = gfInstanceTint();
    gl_Position = uProjection * uView * worldPosition;
}
