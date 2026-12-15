/**
 * GF_TERRAIN_LAYERS (AAA-05): the layered terrain material of a `TerrainMaterial` with `layered`
 * set, derived from the built-in lit fragment at compile time (after GF_PBR / GF_IBL / GF_WET, in
 * place of GF_SPLAT), so no other program changes.
 *
 * Per fragment:
 * 1. Weights: the painted splat (vertex colour, normalised) with each layer's rules applied in order
 *    (slope / height / facing / noise bands, see `Terrain/TerrainLayers.js`, which mirrors them on
 *    the CPU).
 * 2. Each layer with weight is sampled from three TEXTURE_2D_ARRAYs (albedo sRGB, normal, packed
 *    AO / roughness / metallic / height): planar along world y, or triplanar (whiteout normals,
 *    Golus) where the slope passes the layer's `triplanar` threshold; with `antiTiling: "hex"` each
 *    projection is hex-tile stochastic sampling (Mikkelsen 2022: three randomly offset tiles per
 *    hex vertex, `textureGrad` with the unoffset gradients, blended by the barycentrics raised to a
 *    power and weighted by the layer's height); past `detailFade` the maps fade to their mean (the
 *    last mip) and the fetches stop.
 * 3. Height blend (`heightBlend` > 0): `v = weight + height`, layers within `1 / heightBlend` of the
 *    highest `v` share the pixel, so a transition follows the height maps instead of a linear fade.
 * The result sets the base colour, the shading normal, roughness, metallic and multiplies the
 * occlusion, before the surface response, so GGX, IBL, shadows, GTAO, wetness and fog apply as usual.
 */

/** Texture units of the albedo, normal and packed layer arrays (the GF_SPLAT map units: that variant is not in this program). */
export const TERRAIN_LAYER_UNITS = Object.freeze([11, 12, 13]);

const EDITS = Object.freeze([
    Object.freeze({
        find: "    vec4 baseColor = uAlbedoColor * albedoSample * vInstanceColor;",
        replace: "    gfTerrainLayers(vInstanceColor);\n    vec4 baseColor = uAlbedoColor * albedoSample * vec4(gfTerrainAlbedo, 1.0);",
    }),
    Object.freeze({
        find: "        normal = gfPerturbNormal(vTbn, texture(uNormalMap, surfaceUv).xyz, uNormalScale);\n    }",
        replace: "        normal = gfPerturbNormal(vTbn, texture(uNormalMap, surfaceUv).xyz, uNormalScale);\n    }\n    normal = gfTerrainNormal;",
    }),
    Object.freeze({
        find: "    applySurface(baseColor.rgb,normal,roughness);",
        replace: "    roughness = clamp(gfTerrainRoughness, 0.02, 1.0);\n    metallic = gfTerrainMetallic;\n    applySurface(baseColor.rgb,normal,roughness);",
    }),
]);
const AO_LINE = /\n    float ao = [^\n]*;/;

const MAIN = "\nvoid main() {";
export const TERRAIN_LAYERS_HEADER = `
// GF_TERRAIN_LAYERS (AAA-05): rule-driven, height-blended, triplanar, hex-tiled terrain layers.
uniform vec4 uSplatColor[4];   // rgb: linear albedo, a: roughness
uniform vec4 uSplatMetallic;
uniform vec4 uLayerTiling;     // world units per map repeat
uniform vec4 uLayerMaps[4];    // x: albedo map, y: normal scale (0: no normal map), z: packed map, w: triplanar slope (deg; > 90: planar)
uniform vec4 uRuleSlope[4];    // min, max (deg; +-1e9: open), softness, strength (0: no rules)
uniform vec4 uRuleHeight[4];   // min, max (terrain units; +-1e9: open), softness, facing softness
uniform vec4 uRuleFacing[4];   // xyz: direction (0: none), w: minimum dot
uniform vec4 uRuleNoise[4];    // x: scale (world units; 0: none), y: threshold, z: softness, w: seed
uniform vec4 uTerrainBlend;    // x: height-blend sharpness (0: linear), y: triplanar sharpness, z: hex tiles per repeat (0: off)
uniform vec4 uTerrainFrame;    // x, y: detail fade start, end (end 0: off), z: terrain origin y, w: 1 / terrain y scale
uniform mediump sampler2DArray uLayerAlbedo;
uniform mediump sampler2DArray uLayerNormal;
uniform mediump sampler2DArray uLayerPacked;

vec3 gfTerrainAlbedo = vec3(1.0);
vec3 gfTerrainNormal = vec3(0.0, 1.0, 0.0);
float gfTerrainRoughness = 1.0;
float gfTerrainMetallic = 0.0;
float gfTerrainAo = 1.0;
vec4 gfTerrainWeights = vec4(1.0, 0.0, 0.0, 0.0);

float gfTerrainHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float gfTerrainValue(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(gfTerrainHash(i), gfTerrainHash(i + vec2(1.0, 0.0)), f.x),
               mix(gfTerrainHash(i + vec2(0.0, 1.0)), gfTerrainHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float gfTerrainFbm(vec2 p) {
    return 0.6 * gfTerrainValue(p) + 0.4 * gfTerrainValue(p * 2.13 + vec2(19.7, 7.3));
}
float gfTerrainBand(float value, float lo, float hi, float soft) {
    float low = lo > -1e8 ? smoothstep(lo - soft, lo + soft, value) : 1.0;
    float high = hi < 1e8 ? 1.0 - smoothstep(hi - soft, hi + soft, value) : 1.0;
    return low * high;
}
// A layer's rule coverage, or -1 without rules.
float gfTerrainCoverage(int i, vec3 n, float slope, float height, vec2 world) {
    vec4 s = uRuleSlope[i];
    if (s.w <= 0.0) return -1.0;
    vec4 h = uRuleHeight[i];
    float c = s.w * gfTerrainBand(slope, s.x, s.y, s.z) * gfTerrainBand(height, h.x, h.y, h.z);
    vec4 f = uRuleFacing[i];
    if (dot(f.xyz, f.xyz) > 0.0) c *= smoothstep(f.w - h.w, f.w + h.w, dot(n, f.xyz));
    vec4 m = uRuleNoise[i];
    if (m.x > 0.0 && c > 0.0) c *= smoothstep(m.y - m.z, m.y + m.z, gfTerrainFbm(world / m.x + m.w * 17.13));
    return c;
}

// Hex-tile stochastic sampling (Mikkelsen, "Practical Real-Time Hex-Tiling", JCGT 2022): the three
// hex vertices around uv, their barycentric weights and a random offset per vertex.
void gfHexTiles(vec2 uv, out vec2 uv1, out vec2 uv2, out vec2 uv3, out vec3 weights) {
    vec2 skewed = mat2(1.0, -0.57735027, 0.0, 1.15470054) * (uv * uTerrainBlend.z * 3.46410162);
    vec2 base = floor(skewed);
    vec3 t = vec3(fract(skewed), 0.0);
    t.z = 1.0 - t.x - t.y;
    float s = step(0.0, -t.z), s2 = 2.0 * s - 1.0;
    weights = vec3(-t.z * s2, s - t.y * s2, s - t.x * s2);
    vec2 v1 = base + vec2(s, s), v2 = base + vec2(s, 1.0 - s), v3 = base + vec2(1.0 - s, s);
    uv1 = uv + vec2(gfTerrainHash(v1), gfTerrainHash(v1 + 71.3));
    uv2 = uv + vec2(gfTerrainHash(v2), gfTerrainHash(v2 + 71.3));
    uv3 = uv + vec2(gfTerrainHash(v3), gfTerrainHash(v3 + 71.3));
}

// One projection of a layer: albedo (rgb), tangent-space normal and packed maps at uv.
void gfTerrainProject(float layer, vec4 maps, vec2 uv, vec2 dx, vec2 dy, out vec3 albedo, out vec3 tangent, out vec4 orm) {
    albedo = vec3(1.0); tangent = vec3(0.0, 0.0, 1.0); orm = vec4(1.0, 1.0, 1.0, 0.5);
    if (uTerrainBlend.z > 0.0) {
        vec2 uv1, uv2, uv3; vec3 w;
        gfHexTiles(uv, uv1, uv2, uv3, w);
        vec4 p1 = orm, p2 = orm, p3 = orm;
        if (maps.z > 0.0) {
            p1 = textureGrad(uLayerPacked, vec3(uv1, layer), dx, dy);
            p2 = textureGrad(uLayerPacked, vec3(uv2, layer), dx, dy);
            p3 = textureGrad(uLayerPacked, vec3(uv3, layer), dx, dy);
        }
        // Mikkelsen's blend: sharpened barycentrics, the higher tile wins (height in place of luminance).
        w = pow(w, vec3(6.0)) * mix(vec3(1.0), vec3(p1.a, p2.a, p3.a) + 0.05, 0.6);
        w /= max(w.x + w.y + w.z, 1e-6);
        orm = p1 * w.x + p2 * w.y + p3 * w.z;
        // Tiles under 2% of the blend are not fetched for albedo and normal (most pixels: one tile).
        w *= step(vec3(0.02), w);
        w /= max(w.x + w.y + w.z, 1e-6);
        if (maps.x > 0.0) {
            albedo = vec3(0.0);
            if (w.x > 0.0) albedo += textureGrad(uLayerAlbedo, vec3(uv1, layer), dx, dy).rgb * w.x;
            if (w.y > 0.0) albedo += textureGrad(uLayerAlbedo, vec3(uv2, layer), dx, dy).rgb * w.y;
            if (w.z > 0.0) albedo += textureGrad(uLayerAlbedo, vec3(uv3, layer), dx, dy).rgb * w.z;
        }
        if (maps.y > 0.0) {
            tangent = vec3(0.0);
            if (w.x > 0.0) tangent += textureGrad(uLayerNormal, vec3(uv1, layer), dx, dy).xyz * w.x;
            if (w.y > 0.0) tangent += textureGrad(uLayerNormal, vec3(uv2, layer), dx, dy).xyz * w.y;
            if (w.z > 0.0) tangent += textureGrad(uLayerNormal, vec3(uv3, layer), dx, dy).xyz * w.z;
            tangent = tangent * 2.0 - 1.0;
        }
    } else {
        if (maps.z > 0.0) orm = textureGrad(uLayerPacked, vec3(uv, layer), dx, dy);
        if (maps.x > 0.0) albedo = textureGrad(uLayerAlbedo, vec3(uv, layer), dx, dy).rgb;
        if (maps.y > 0.0) tangent = textureGrad(uLayerNormal, vec3(uv, layer), dx, dy).xyz * 2.0 - 1.0;
    }
    tangent.xy *= maps.y;
}

// A layer at this fragment: albedo, world normal and orm maps; detail 0..1 (distance fade).
void gfTerrainLayer(int i, vec3 n, float slope, vec3 dpdx, vec3 dpdy, float detail, out vec3 albedo, out vec3 normal, out vec4 orm) {
    float layer = float(i);
    vec4 maps = uLayerMaps[i];
    // The maps' mean (their last mip) where the detail fades out.
    vec3 meanAlbedo = vec3(1.0);
    vec4 meanOrm = vec4(1.0, 1.0, 1.0, 0.5);
    if (detail < 1.0) {
        if (maps.x > 0.0) meanAlbedo = textureLod(uLayerAlbedo, vec3(0.5, 0.5, layer), 16.0).rgb;
        if (maps.z > 0.0) meanOrm = textureLod(uLayerPacked, vec3(0.5, 0.5, layer), 16.0);
    }
    albedo = meanAlbedo; normal = n; orm = meanOrm;
    if (detail <= 0.0) return;
    float scale = 1.0 / uLayerTiling[i];
    vec3 p = vWorldPosition * scale, gx = dpdx * scale, gy = dpdy * scale;
    // Axis weights: planar (y) below the triplanar slope, blending to all three axes over 10 degrees.
    vec3 axes = vec3(0.0, 1.0, 0.0);
    if (maps.w <= 90.0) {
        vec3 tri = pow(abs(n), vec3(uTerrainBlend.y));
        tri /= max(tri.x + tri.y + tri.z, 1e-6);
        axes = mix(axes, tri, smoothstep(maps.w - 5.0, maps.w + 5.0, slope));
    }
    vec3 signs = vec3(n.x < 0.0 ? -1.0 : 1.0, n.y < 0.0 ? -1.0 : 1.0, n.z < 0.0 ? -1.0 : 1.0);
    vec3 color = vec3(0.0), world = vec3(0.0); vec4 data = vec4(0.0);
    vec3 a; vec3 t; vec4 d;
    if (axes.x > 0.001) {
        gfTerrainProject(layer, maps, vec2(p.z * signs.x, p.y), vec2(gx.z * signs.x, gx.y), vec2(gy.z * signs.x, gy.y), a, t, d);
        t.x *= signs.x;
        color += a * axes.x; data += d * axes.x;
        world += vec3(abs(t.z) * n.x, t.y + n.y, t.x + n.z) * axes.x;
    }
    if (axes.y > 0.001) {
        gfTerrainProject(layer, maps, vec2(p.x * signs.y, p.z), vec2(gx.x * signs.y, gx.z), vec2(gy.x * signs.y, gy.z), a, t, d);
        t.x *= signs.y;
        color += a * axes.y; data += d * axes.y;
        world += vec3(t.x + n.x, abs(t.z) * n.y, t.y + n.z) * axes.y;
    }
    if (axes.z > 0.001) {
        gfTerrainProject(layer, maps, vec2(-p.x * signs.z, p.y), vec2(-gx.x * signs.z, gx.y), vec2(-gy.x * signs.z, gy.y), a, t, d);
        t.x *= -signs.z;
        color += a * axes.z; data += d * axes.z;
        world += vec3(t.x + n.x, t.y + n.y, abs(t.z) * n.z) * axes.z;
    }
    float total = axes.x * step(0.001, axes.x) + axes.y * step(0.001, axes.y) + axes.z * step(0.001, axes.z);
    color /= total; data /= total;
    albedo = mix(meanAlbedo, color, detail);
    orm = mix(meanOrm, data, detail);
    normal = normalize(mix(n, normalize(world), detail));
}

void gfTerrainLayers(vec4 painted) {
    vec3 n = normalize(vNormal);
    // Derivatives in uniform control flow, before any branch.
    vec3 dpdx = dFdx(vWorldPosition), dpdy = dFdy(vWorldPosition);
    float slope = degrees(acos(clamp(n.y, -1.0, 1.0)));
    float height = (vWorldPosition.y - uTerrainFrame.z) * uTerrainFrame.w;
    vec4 w = max(painted, vec4(0.0));
    float sum = w.x + w.y + w.z + w.w;
    w = sum > 0.0001 ? w / sum : vec4(1.0, 0.0, 0.0, 0.0);
    for (int i = 0; i < 4; i++) {
        float c = gfTerrainCoverage(i, n, slope, height, vWorldPosition.xz);
        if (c >= 0.0) w = w * (1.0 - c) + c * vec4(equal(ivec4(i), ivec4(0, 1, 2, 3)));
    }
    float detail = uTerrainFrame.y > 0.0 ? 1.0 - smoothstep(uTerrainFrame.x, uTerrainFrame.y, distance(uCameraPosition, vWorldPosition)) : 1.0;
    vec3 albedo[4]; vec3 normals[4]; vec4 orm[4];
    vec4 heights = vec4(0.0);
    for (int i = 0; i < 4; i++) {
        albedo[i] = vec3(1.0); normals[i] = n; orm[i] = vec4(1.0, 1.0, 1.0, 0.5);
        if (w[i] > 0.0005) gfTerrainLayer(i, n, slope, dpdx, dpdy, detail, albedo[i], normals[i], orm[i]);
        heights[i] = orm[i].a;
    }
    if (uTerrainBlend.x > 0.0) {
        vec4 present = step(vec4(0.0005), w);
        vec4 v = (w + heights) * present - (1.0 - present) * 1e3;
        float top = max(max(v.x, v.y), max(v.z, v.w));
        vec4 b = max(v - top + 1.0 / uTerrainBlend.x, vec4(0.0)) * present;
        w = b / max(b.x + b.y + b.z + b.w, 1e-6);
    }
    gfTerrainWeights = w;
    vec3 color = vec3(0.0), normal = vec3(0.0);
    float roughness = 0.0, metallic = 0.0, ao = 0.0;
    for (int i = 0; i < 4; i++) {
        if (w[i] <= 0.0) continue;
        color += w[i] * uSplatColor[i].rgb * albedo[i];
        normal += w[i] * normals[i];
        roughness += w[i] * uSplatColor[i].a * orm[i].g;
        metallic += w[i] * uSplatMetallic[i] * orm[i].b;
        ao += w[i] * orm[i].r;
    }
    gfTerrainAlbedo = color;
    gfTerrainNormal = dot(normal, normal) > 1e-8 ? normalize(normal) : n;
    gfTerrainRoughness = roughness;
    gfTerrainMetallic = metallic;
    gfTerrainAo = ao;
}
`;

/**
 * The GF_TERRAIN_LAYERS form of a lit fragment (legacy, GF_PBR, GF_IBL or GF_WET), or null when the
 * source lacks an edit point (a project's own `standard_fs`): the renderer then draws GF_SPLAT.
 * @param {string} fragment - Lit fragment GLSL with includes expanded.
 * @returns {string|null}
 */
export function TerrainLayersFragment(fragment) {
    const text = String(fragment ?? "");
    const main = text.lastIndexOf(MAIN);
    if (main < 0 || text.includes("gfTerrainLayers(") || text.includes("gfSplat(")) return null;
    let body = text.slice(main);
    for (const { find, replace } of EDITS) {
        const at = body.indexOf(find);
        if (at < 0 || body.indexOf(find, at + 1) >= 0) return null;
        body = body.slice(0, at) + replace + body.slice(at + find.length);
    }
    const ao = AO_LINE.exec(body);
    if (!ao) return null;
    body = body.slice(0, ao.index + ao[0].length) + "\n    ao *= gfTerrainAo;" + body.slice(ao.index + ao[0].length);
    return text.slice(0, main) + "\n" + TERRAIN_LAYERS_HEADER + body;
}
