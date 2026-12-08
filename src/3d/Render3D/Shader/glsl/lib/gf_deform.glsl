// Optional vertex deformation of the built-in programs, enabled per draw by WebGL3DRenderer:
// GF_SKINNED (GPU linear blend skinning from a joint-matrix texture) and GF_INSTANCED (one
// draw for many copies, each with its own matrix and tint). Without them every helper is a no-op.
// Opt-in material variants of the lit programs: GF_VERTEX_COLOR (the geometry's COLOR_0 tints
// the surface) and GF_WIND (vegetation sway driven by the environment's wind and clock).
#ifdef GF_SKINNED
layout(location = 4) in vec4 aJoints;
layout(location = 5) in vec4 aWeights;
// Joint palette: row j holds joint j's matrix as four RGBA32F texels (its columns).
uniform highp sampler2D uJointMatrices;
mat4 gfJointMatrix(float joint) {
    int row = int(joint + 0.5);
    return mat4(texelFetch(uJointMatrices, ivec2(0, row), 0), texelFetch(uJointMatrices, ivec2(1, row), 0),
                texelFetch(uJointMatrices, ivec2(2, row), 0), texelFetch(uJointMatrices, ivec2(3, row), 0));
}
#endif
#ifdef GF_INSTANCED
layout(location = 6) in mat4 aInstanceMatrix;
layout(location = 10) in vec4 aInstanceColor;
#endif
#ifdef GF_VERTEX_COLOR
layout(location = 11) in vec4 aColor;
#endif
#ifdef GF_WIND
// StandardMaterial.wind: x amplitude (world units), y frequency (rad/s), z height over which the
// sway ramps in (object units, from y = 0), w leaf flutter (world units).
uniform vec4 uWindSway;
// The environment's wind: xy = direction * strength (world x/z), z = gust, w = clock (seconds).
uniform vec4 uWindForce;

// World-space sway of an object-space vertex placed by `model`: grows with height, bends along
// the wind and flutters; the phase comes from the object's (or instance's) position, so copies
// of one model never sway in step.
vec3 gfWindOffset(vec3 position, mat4 model) {
    float weight = clamp(position.y / max(uWindSway.z, 0.0001), 0.0, 1.0);
    weight *= weight;
    float phase = dot(model[3].xz, vec2(0.731, 0.419));
    float t = uWindForce.w * uWindSway.y;
    float strength = length(uWindForce.xy);
    vec2 along = strength > 0.0001 ? uWindForce.xy / strength : vec2(0.7071, 0.7071);
    float sway = 0.6 + 0.4 * (sin(t + phase) * 0.7 + sin(t * 2.3 + phase * 1.7) * 0.3);
    float gust = 1.0 + uWindForce.z * (0.5 + 0.5 * sin(t * 0.31 + phase * 0.5));
    float bend = uWindSway.x * (0.35 + strength) * sway * gust;
    float flutter = uWindSway.w * sin(t * 3.7 + dot(position, vec3(5.1, 3.3, 4.7)) + phase);
    vec2 offset = along * bend + vec2(-along.y, along.x) * flutter;
    return vec3(offset.x, -0.25 * bend * bend, offset.y) * weight;
}
#endif

// This vertex's blended skin matrix (identity without GF_SKINNED).
mat4 gfSkinMatrix() {
#ifdef GF_SKINNED
    float total = aWeights.x + aWeights.y + aWeights.z + aWeights.w;
    if (total <= 0.0) return mat4(1.0);
    return (gfJointMatrix(aJoints.x) * aWeights.x + gfJointMatrix(aJoints.y) * aWeights.y
          + gfJointMatrix(aJoints.z) * aWeights.z + gfJointMatrix(aJoints.w) * aWeights.w) / total;
#else
    return mat4(1.0);
#endif
}

// Object-to-world: the mesh matrix, times this instance's matrix with GF_INSTANCED.
mat4 gfModelMatrix(mat4 model) {
#ifdef GF_INSTANCED
    return model * aInstanceMatrix;
#else
    return model;
#endif
}

// This instance's tint (white without GF_INSTANCED).
vec4 gfInstanceTint() {
#ifdef GF_INSTANCED
    return aInstanceColor;
#else
    return vec4(1.0);
#endif
}
#ifdef GF_VERTEX_COLOR

// This vertex's COLOR_0 (RGBA; RGB geometry has alpha 1).
vec4 gfVertexColor() {
    return aColor;
}
#endif
