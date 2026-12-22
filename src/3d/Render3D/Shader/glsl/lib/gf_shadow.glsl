// G4 / G5 shadow filtering and cascades: the GF_SHADOW_* variants' readShadow(), which replaces
// gf_lights' 3x3 PCF in those programs only (ShadowVariant.js; the default program is unchanged).
// Needs gf_lights' uniforms; GF_SHADOW_CSM programs declare uShadowMap as a sampler2DArray.
// vShadowCoord is the clip position under cascade 0 (the whole map without cascades); every cascade
// is an affine map of it, since they share the light's rotation. Depths are compared by hand
// (NEAREST, no comparison sampler: H4 is not done), with a receiver-plane depth bias so wide
// kernels do not self-shadow.
#define GF_SHADOW_MAX_CASCADES 4
uniform int uCascadeCount;
// Clip under cascade 0 -> texture space [0, 1]^3 (and the layer) of each cascade.
uniform mat4 uCascadeMaps[GF_SHADOW_MAX_CASCADES];
// Per cascade: texture-space units per world unit across (x) and along (y) the light, one texel
// in texture space (z) and the depth bias (w, `shadowBias` scaled to the cascade's texel size).
uniform vec4 uCascadeScale[GF_SHADOW_MAX_CASCADES];
// View depth (along the camera's forward axis) where each cascade ends.
uniform vec4 uCascadeEnd;
// View depth of a point from its clip position under cascade 0: dot(uCascadeViewDepth, vec4(clip.xyz, 1)).
uniform vec4 uCascadeViewDepth;
// Fraction of each cascade blended into the next (the last one fades out to lit).
uniform float uCascadeBlend;
// Poisson radius in texels of cascade 0; PCSS: tan(half the light's angular diameter).
uniform float uSoftShadowRadius;
uniform float uSoftShadowLightTan;
// MF-25: Poisson taps of each cascade (4..16; the farther cascades, whose texels are larger, need fewer).
uniform vec4 uCascadeTaps;

const vec2 GF_POISSON[16] = vec2[16](
    vec2(-0.94201624, -0.39906216), vec2(0.94558609, -0.76890725), vec2(-0.09418410, -0.92938870), vec2(0.34495938, 0.29387760),
    vec2(-0.91588581, 0.45771432), vec2(-0.81544232, -0.87912464), vec2(-0.38277543, 0.27676845), vec2(0.97484398, 0.75648379),
    vec2(0.44323325, -0.97511554), vec2(0.53742981, -0.47373420), vec2(-0.26496911, -0.41893023), vec2(0.79197514, 0.19090188),
    vec2(-0.24188840, 0.99706507), vec2(-0.81409955, 0.91437590), vec2(0.19984126, 0.78641367), vec2(0.14383161, -0.14100790)
);

float gfShadowDepth(vec2 uv, int cascade) {
#ifdef GF_SHADOW_CSM
    return texture(uShadowMap, vec3(uv, float(cascade))).r;
#else
    return texture(uShadowMap, uv).r;
#endif
}

// 1 when the depth map at uv + offset is not in front of the receiver plane there.
float gfShadowTap(vec3 p, vec2 offset, vec2 slope, float bias, int cascade) {
    float receiver = p.z + dot(slope, offset) - bias;
    return receiver > gfShadowDepth(p.xy + offset, cascade) ? 0.0 : 1.0;
}

// Per-pixel rotation of the Poisson disk (interleaved gradient noise).
mat2 gfShadowRotation() {
    float angle = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float c = cos(angle), s = sin(angle);
    return mat2(c, s, -s, c);
}

float gfShadowPoisson(vec3 p, vec2 slope, float bias, float radius, int cascade, mat2 rotation, int taps) {
    float sum = 0.0;
    for (int i = 0; i < 16; i++) {
        if (i >= taps) break;
        sum += gfShadowTap(p, rotation * GF_POISSON[i] * radius, slope, bias, cascade);
    }
    return sum / float(taps);
}

// Visibility (1 = lit) of one cascade. slopeWorld: receiver depth change per world unit across the light.
float gfShadowCascade(vec4 clip, int cascade, vec2 slopeWorld, mat2 rotation) {
    vec3 p = (uCascadeMaps[cascade] * clip).xyz;
    if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z < 0.0 || p.z > 1.0) return 1.0;
    vec4 scale = uCascadeScale[cascade];
    vec2 slope = slopeWorld * (scale.y / scale.x);
    float texel = scale.z;
    // NEAREST reads the depth at a texel centre, up to half a texel (per axis) from the tap, and
    // the map was rasterized at texel centres too: bias the slope over one texel.
    scale.w += (abs(slope.x) + abs(slope.y)) * texel;
    int taps = int(uCascadeTaps[cascade]);
#if defined(GF_SHADOW_PCSS)
    // Blocker search over the region the light can see the receiver through, then a penumbra that
    // grows with the receiver-blocker distance (penumbra = distance * tan(angle / 2)), both capped
    // at 32 texels of this cascade.
    float search = clamp(uSoftShadowLightTan * (p.z / scale.y) * scale.x, texel, 32.0 * texel);
    float blockers = 0.0, blockerDepth = 0.0;
    for (int i = 0; i < 16; i++) {
        if (i >= taps) break;
        vec2 offset = rotation * GF_POISSON[i] * search;
        float depth = gfShadowDepth(p.xy + offset, cascade);
        if (depth < p.z + dot(slope, offset) - scale.w) { blockers += 1.0; blockerDepth += depth; }
    }
    if (blockers < 0.5) return 1.0;
    // Every search tap is a blocker: the receiver is inside the umbra (the filter's disk lies within
    // the search's, and a tap is lit exactly when it is not a blocker), so it reads 0 without
    // filtering again.
    if (blockers > float(taps) - 0.5) return 0.0;
    blockerDepth /= blockers;
    float penumbra = (p.z - blockerDepth) / scale.y * uSoftShadowLightTan * scale.x;
    return gfShadowPoisson(p, slope, scale.w, clamp(penumbra, 0.5 * texel, 32.0 * texel), cascade, rotation, taps);
#elif defined(GF_SHADOW_POISSON)
    // uSoftShadowRadius texels of cascade 0, the same world radius in every cascade (at least one texel).
    float radius = max(uSoftShadowRadius * uCascadeScale[0].z * scale.x / uCascadeScale[0].x, texel);
    return gfShadowPoisson(p, slope, scale.w, radius, cascade, rotation, taps);
#else
    float sum = 0.0;
    for (int x = -1; x <= 1; x++) {
        for (int y = -1; y <= 1; y++) sum += gfShadowTap(p, vec2(x, y) * texel, slope, scale.w, cascade);
    }
    return sum / 9.0;
#endif
}

// MF-25: one evaluation per fragment. The lit terms (gfLighting / gfLightingPbr) and the key-light
// terms (gfKeyLightColor: foliage translucency, surface rim and subsurface, hair) read the same
// visibility at the same shadowCoord; the second read returns the first's.
vec4 gfShadowMemoCoord = vec4(-3.0e38);
float gfShadowMemo = 1.0;

// Filtered (and, with cascades, cascade-blended) visibility of the directional light (1 = lit).
float readShadow(vec4 shadowCoord) {
    if (!uUseShadowMap) {
        return 1.0;
    }
    if (shadowCoord == gfShadowMemoCoord) return gfShadowMemo;
    // Receiver plane from screen derivatives (before any non-uniform branch), as a world-space
    // slope; steep and silhouette pixels are clamped.
    vec3 base = (uCascadeMaps[0] * shadowCoord).xyz;
    vec3 dx = dFdx(base), dy = dFdy(base);
    float det = dx.x * dy.y - dx.y * dy.x;
    vec2 slope = abs(det) > 1e-12 ? vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det : vec2(0.0);
    vec2 slopeWorld = slope * (uCascadeScale[0].x / uCascadeScale[0].y);
    float steep = length(slopeWorld);
    if (steep > 8.0) slopeWorld *= 8.0 / steep;
    mat2 rotation = gfShadowRotation();
    float visibility = 1.0;
#ifdef GF_SHADOW_CSM
    // The cascade and the share blended into the next are found first; the filter is then written
    // out twice (not once per possible cascade), which keeps the program small.
    float depth = dot(uCascadeViewDepth, vec4(shadowCoord.xyz / shadowCoord.w, 1.0));
    float start = 0.0, t = -1.0;
    int cascade = -1;
    for (int index = 0; index < GF_SHADOW_MAX_CASCADES; index++) {
        if (index >= uCascadeCount) break;
        float end = uCascadeEnd[index];
        if (depth < end) {
            float band = (end - start) * uCascadeBlend;
            t = band > 0.0 ? (depth - (end - band)) / band : -1.0;
            cascade = index;
            break;
        }
        start = end;
    }
    if (cascade >= 0) {
        visibility = gfShadowCascade(shadowCoord, cascade, slopeWorld, rotation);
        if (t > 0.0) {
            float next = cascade + 1 < uCascadeCount ? gfShadowCascade(shadowCoord, cascade + 1, slopeWorld, rotation) : 1.0;
            visibility = mix(visibility, next, t);
        }
    }
#else
    visibility = gfShadowCascade(shadowCoord, 0, slopeWorld, rotation);
#endif
    gfShadowMemoCoord = shadowCoord;
    gfShadowMemo = mix(1.0 - uShadowStrength, 1.0, visibility);
    return gfShadowMemo;
}
