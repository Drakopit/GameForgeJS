/**
 * GF_SPLAT (SC1-07): the terrain splat of a `TerrainMaterial`, derived from the built-in lit
 * fragment at compile time like GF_PBR / GF_IBL / GF_WET, so no other program changes.
 *
 * The weights are the vertex colour (GF_VERTEX_COLOR's COLOR_0, RGBA = layers 0-3), normalised;
 * each layer is a linear colour times an optional sRGB albedo map repeated every `tiling` world
 * units on x/z. The blend replaces the vertex-colour tint of the base colour and sets roughness
 * and metallic before the surface response, so GGX, IBL, shadows, wetness and fog apply as usual.
 */
export const SPLAT_EDITS = Object.freeze([
    Object.freeze({
        find: "    vec4 baseColor = uAlbedoColor * albedoSample * vInstanceColor;",
        replace: "    vec4 baseColor = uAlbedoColor * albedoSample * gfSplat(vInstanceColor);",
    }),
    Object.freeze({
        find: "    applySurface(baseColor.rgb,normal,roughness);",
        replace: "    roughness = clamp(gfSplatRoughness, 0.02, 1.0);\n    metallic = gfSplatMetallic;\n    applySurface(baseColor.rgb,normal,roughness);",
    }),
]);

/** Texture units of the four layer maps (free in the lit program: 7 shadow, 8 planar, 9-10 IBL, 15 joints). */
export const SPLAT_UNITS = Object.freeze([11, 12, 13, 14]);

const MAIN = "\nvoid main() {";
const SPLAT_HEADER = `
// GF_SPLAT: terrain splat layers (TerrainMaterial); weights in the vertex colour.
uniform vec4 uSplatColor[4];   // rgb: linear albedo, a: roughness
uniform vec4 uSplatMetallic;
uniform vec4 uSplatTiling;     // world units per map repeat; 0: the layer has no map
uniform sampler2D uSplatMap0;
uniform sampler2D uSplatMap1;
uniform sampler2D uSplatMap2;
uniform sampler2D uSplatMap3;
float gfSplatRoughness = 1.0;
float gfSplatMetallic = 0.0;
vec3 gfSplatLayer(int layer, sampler2D map, float tiling) {
    vec3 color = uSplatColor[layer].rgb;
    return tiling > 0.0 ? color * texture(map, vWorldPosition.xz / tiling).rgb : color;
}
vec4 gfSplat(vec4 weights) {
    weights = max(weights, vec4(0.0));
    float total = weights.r + weights.g + weights.b + weights.a;
    vec4 w = total > 0.0001 ? weights / total : vec4(1.0, 0.0, 0.0, 0.0);
    vec3 color = vec3(0.0);
    if (w.r > 0.0) color += w.r * gfSplatLayer(0, uSplatMap0, uSplatTiling.x);
    if (w.g > 0.0) color += w.g * gfSplatLayer(1, uSplatMap1, uSplatTiling.y);
    if (w.b > 0.0) color += w.b * gfSplatLayer(2, uSplatMap2, uSplatTiling.z);
    if (w.a > 0.0) color += w.a * gfSplatLayer(3, uSplatMap3, uSplatTiling.w);
    gfSplatRoughness = dot(w, vec4(uSplatColor[0].a, uSplatColor[1].a, uSplatColor[2].a, uSplatColor[3].a));
    gfSplatMetallic = dot(w, uSplatMetallic);
    return vec4(color, 1.0);
}
`;

/**
 * The GF_SPLAT form of a lit fragment (legacy, GF_PBR, GF_IBL or GF_WET), or null when the source
 * lacks an edit point (a project's own `standard_fs`): the renderer then draws without the splat.
 * @param {string} fragment - Lit fragment GLSL with includes expanded.
 * @returns {string|null}
 */
export function SplatFragment(fragment) {
    const text = String(fragment ?? "");
    const main = text.lastIndexOf(MAIN);
    if (main < 0 || text.includes("gfSplat(")) return null;
    let body = text.slice(main);
    for (const { find, replace } of SPLAT_EDITS) {
        const at = body.indexOf(find);
        if (at < 0 || body.indexOf(find, at + 1) >= 0) return null;
        body = body.slice(0, at) + replace + body.slice(at + find.length);
    }
    return text.slice(0, main) + "\n" + SPLAT_HEADER + body;
}
