// @ts-check
/**
 * AAA-06: the GLSL of projected box decals (see Decal/Decal3D.js).
 *
 * - DECAL_PREPASS_FRAGMENT: the receivers' pre-pass with the standard vertex stage (RGB: the
 *   geometric world normal, A: the mesh's decal layers / 255; depth in the target's depth texture).
 * - DECAL_VERTEX / DECAL_FRAGMENT: one box per decal; each pixel reconstructs its world position
 *   from the pre-pass depth and blends three RGBA8 layers of the decal buffer (a 2D array texture,
 *   one sampler for the lit programs): 0 albedo, 1 normal (world, ×0.5 + 0.5), 2 roughness /
 *   metallic / emissive ÷ 16. Every layer is blended "over" with the coverage in alpha
 *   (rgb = src × a + dst × (1 − a), alpha = dst × (1 − a), cleared to (0, 0, 0, 1)): rgb holds the
 *   decals' premultiplied sum, alpha what is left of the surface.
 * - DecalFragment(): the GF_DECALS form of a built-in lit fragment: after the surface code (normal
 *   and ORM maps, SurfaceMaterial, splat and terrain layers), before the wet response, the lighting
 *   and GF_SSR_GBUFFER, the surface's albedo, normal, roughness and metallic are composited under
 *   the decal buffer's layers at the pixel; the emissive glow is added to the emissive term.
 * Uniforms use the uDecal* prefix.
 */

/** The receivers' pre-pass (geometric normal, decal layers), with the alpha test of the AO pre-pass. */
export const DECAL_PREPASS_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUv;
in vec4 vInstanceColor;
uniform float uDecalLayers;
#ifdef GF_ALPHA_TEST
uniform sampler2D uAlbedoMap;
uniform bool uHasAlbedoMap;
uniform vec4 uAlbedoColor;
uniform vec2 uUvScale;
uniform float uAlphaTest;
#endif
out vec4 outColor;
void main() {
#ifdef GF_ALPHA_TEST
    float alpha = uAlbedoColor.a * vInstanceColor.a * (uHasAlbedoMap ? texture(uAlbedoMap, vUv * uUvScale).a : 1.0);
    if (alpha < uAlphaTest) discard;
#endif
    vec3 normal = normalize(vNormal);
    if (!gl_FrontFacing) normal = -normal;
    outColor = vec4(normal * 0.5 + 0.5, uDecalLayers / 255.0);
}`;

/** A decal's box: the unit cube [−0.5, 0.5]³ from gl_VertexID (36 vertices, counter-clockwise outside). */
export const DECAL_VERTEX = `#version 300 es
precision highp float;
uniform mat4 uDecalViewProjection;
uniform mat4 uDecalBox;
const int GF_DECAL_INDICES[36] = int[36](
    0, 2, 1, 1, 2, 3,   4, 5, 6, 5, 7, 6,
    0, 1, 4, 1, 5, 4,   2, 6, 3, 3, 6, 7,
    0, 4, 2, 2, 4, 6,   1, 3, 5, 3, 7, 5);
void main() {
    int corner = GF_DECAL_INDICES[gl_VertexID];
    vec3 p = vec3(float(corner & 1), float((corner >> 1) & 1), float((corner >> 2) & 1)) - 0.5;
    gl_Position = uDecalViewProjection * uDecalBox * vec4(p, 1.0);
}`;

/** One decal into the three layers of the decal buffer (multiple render targets). */
export const DECAL_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uDecalDepth;   // receivers' window depth (DEPTH_COMPONENT32F)
uniform sampler2D uDecalSurface;       // rgb: geometric normal x 0.5 + 0.5, a: decal layers / 255
uniform sampler2D uDecalAlbedoMap;
uniform sampler2D uDecalNormalMap;
uniform sampler2D uDecalOrmMap;
uniform mat4 uDecalInverseViewProjection;
uniform mat4 uDecalWorldToBox;
uniform vec3 uDecalAxisX;              // the box's axes in world space (unit)
uniform vec3 uDecalAxisY;
uniform vec3 uDecalAxisZ;
uniform vec4 uDecalColor;              // rgb tint, a: colour alpha x opacity
uniform vec4 uDecalBlend;              // albedo, normal (or flatten), surface weights, normal scale
uniform vec4 uDecalMaterial;           // roughness, metallic, emissive / 16, 0
uniform vec4 uDecalFade;               // cos(angle start), cos(angle end), edge fade, depth fade
uniform vec4 uDecalUv;                 // atlas offset xy, scale zw
uniform ivec4 uDecalFlags;             // albedo map, normal map, ORM map, layer mask
layout(location = 0) out vec4 outAlbedo;
layout(location = 1) out vec4 outNormal;
layout(location = 2) out vec4 outSurface;

vec3 gfDecalWorld(ivec2 texel, float depth) {
    vec2 ndc = (vec2(texel) + 0.5) / vec2(textureSize(uDecalDepth, 0)) * 2.0 - 1.0;
    vec4 world = uDecalInverseViewProjection * vec4(ndc, depth * 2.0 - 1.0, 1.0);
    return world.xyz / world.w;
}
vec2 gfDecalUv(vec3 world) {
    vec3 local = (uDecalWorldToBox * vec4(world, 1.0)).xyz;
    return vec2(local.x + 0.5, 0.5 - local.z) * uDecalUv.zw + uDecalUv.xy;
}
// The UV step to the neighbour on the same surface (of the two along an axis, the one nearer in depth),
// so the mip level does not jump at depth edges (as screen derivatives of a projected UV would).
vec2 gfDecalStep(ivec2 texel, float depth, vec2 uv, ivec2 axis) {
    ivec2 size = textureSize(uDecalDepth, 0) - 1;
    ivec2 a = clamp(texel + axis, ivec2(0), size), b = clamp(texel - axis, ivec2(0), size);
    float da = texelFetch(uDecalDepth, a, 0).r, db = texelFetch(uDecalDepth, b, 0).r;
    bool first = abs(da - depth) <= abs(db - depth);
    vec2 other = gfDecalUv(gfDecalWorld(first ? a : b, first ? da : db));
    return first ? other - uv : uv - other;
}

void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    float depth = texelFetch(uDecalDepth, texel, 0).r;
    if (depth >= 1.0) discard;
    vec4 surface = texelFetch(uDecalSurface, texel, 0);
    int layers = int(surface.a * 255.0 + 0.5);
    if ((layers & uDecalFlags.w) == 0) discard;
    vec3 world = gfDecalWorld(texel, depth);
    vec3 local = (uDecalWorldToBox * vec4(world, 1.0)).xyz;
    vec3 inside = 0.5 - abs(local);
    if (min(inside.x, min(inside.y, inside.z)) < 0.0) discard;
    vec3 N = normalize(surface.rgb * 2.0 - 1.0);
    // Angle fade: the surface normal against the projection axis (no stretching down the sides).
    float fade = smoothstep(uDecalFade.y, uDecalFade.x, dot(N, uDecalAxisY));
    if (uDecalFade.z > 0.0) fade *= smoothstep(0.0, uDecalFade.z * 0.5, inside.x) * smoothstep(0.0, uDecalFade.z * 0.5, inside.z);
    if (uDecalFade.w > 0.0) fade *= smoothstep(0.0, uDecalFade.w * 0.5, inside.y);
    if (fade <= 0.0) discard;
    vec2 uv = vec2(local.x + 0.5, 0.5 - local.z) * uDecalUv.zw + uDecalUv.xy;
    vec2 dx = gfDecalStep(texel, depth, uv, ivec2(1, 0)), dy = gfDecalStep(texel, depth, uv, ivec2(0, 1));
    vec4 albedo = uDecalFlags.x != 0 ? textureGrad(uDecalAlbedoMap, uv, dx, dy) : vec4(1.0);
    albedo *= uDecalColor;
    float coverage = clamp(albedo.a * fade, 0.0, 1.0);
    if (coverage <= 0.0) discard;
    outAlbedo = vec4(albedo.rgb, coverage * uDecalBlend.x);
    vec3 normal = N;
    if (uDecalFlags.y != 0) {
        vec3 t = textureGrad(uDecalNormalMap, uv, dx, dy).xyz * 2.0 - 1.0;
        t.xy *= uDecalBlend.w;
        // The box's axes bent onto the surface: u along +X, v along -Z.
        vec3 T = normalize(uDecalAxisX - N * dot(N, uDecalAxisX));
        vec3 B = -uDecalAxisZ;
        B = normalize(B - N * dot(N, B) - T * dot(T, B));
        normal = normalize(T * t.x + B * t.y + N * max(t.z, 1e-3));
    }
    outNormal = vec4(normal * 0.5 + 0.5, coverage * uDecalBlend.y);
    vec3 orm = uDecalFlags.z != 0 ? textureGrad(uDecalOrmMap, uv, dx, dy).rgb : vec3(1.0);
    outSurface = vec4(uDecalMaterial.x * orm.g, uDecalMaterial.y * orm.b, uDecalMaterial.z, coverage * uDecalBlend.z);
}`;

/** The GLSL GF_DECALS inserts before main(). */
export const DECAL_GLSL = `
// GF_DECALS (AAA-06): the decal buffer of this frame, composited under the surface before lighting.
uniform highp sampler2DArray uDecalBuffer;  // 0 albedo, 1 normal, 2 roughness / metallic / emissive (rgb premultiplied, a: what remains)
uniform vec2 uDecalScale;                   // decal buffer texels per pixel of this pass
void gfApplyDecals(inout vec3 albedo, inout vec3 normal, inout float roughness, inout float metallic, out vec3 emissive) {
    ivec3 texel = ivec3(ivec2(gl_FragCoord.xy * uDecalScale), 0);
    vec4 a = texelFetch(uDecalBuffer, texel, 0);
    vec4 n = texelFetch(uDecalBuffer, ivec3(texel.xy, 1), 0);
    vec4 s = texelFetch(uDecalBuffer, ivec3(texel.xy, 2), 0);
    albedo = albedo * a.a + a.rgb;
    if (n.a < 1.0) normal = normalize(normal * n.a + (n.rgb * 2.0 - (1.0 - n.a)));
    roughness = clamp(roughness * s.a + s.r, 0.02, 1.0);
    metallic = metallic * s.a + s.g;
    emissive = a.rgb * (s.b * 16.0);
}
`;

const MAIN = "\nvoid main() {";
/** The edit points: after the surface code (before GF_WET's lines), and the final colour. */
const SURFACE_LINE = "    applySurface(baseColor.rgb,normal,roughness);\n";
const OUTPUT_LINE = "    outColor = vec4(gfFog(litColor + emissive, vWorldPosition, uCameraPosition), baseColor.a);";

/**
 * The GF_DECALS form of a built-in lit fragment (any of its variants), or null when the source
 * lacks an edit point (a project's own `standard_fs`) or already has it.
 * @param {string} fragment
 * @returns {string|null}
 */
export function DecalFragment(fragment) {
    const text = String(fragment ?? "");
    const main = text.lastIndexOf(MAIN);
    if (main < 0 || text.includes("gfApplyDecals(")) return null;
    let body = text.slice(main);
    const edits = [
        [SURFACE_LINE, SURFACE_LINE + "    // GF_DECALS: decals over the surface, before the lighting (see DecalVariant.js).\n"
            + "    vec3 gfDecalEmissive;\n    gfApplyDecals(baseColor.rgb, normal, roughness, metallic, gfDecalEmissive);\n"],
        [OUTPUT_LINE, "    emissive += gfDecalEmissive;\n" + OUTPUT_LINE],
    ];
    for (const [find, replace] of edits) {
        const at = body.indexOf(find);
        if (at < 0 || body.indexOf(find, at + 1) >= 0) return null;
        body = body.slice(0, at) + replace + body.slice(at + find.length);
    }
    return text.slice(0, main) + "\n" + DECAL_GLSL + body;
}
