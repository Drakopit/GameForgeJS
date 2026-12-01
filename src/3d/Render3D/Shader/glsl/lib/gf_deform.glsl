// Optional vertex deformation of the built-in programs, enabled per draw by WebGL3DRenderer:
// GF_SKINNED (GPU linear blend skinning from a joint-matrix texture) and GF_INSTANCED (one
// draw for many copies, each with its own matrix and tint). Without them every helper is a no-op.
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
