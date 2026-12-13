/**
 * GF_SCENE_COPY (SC1-15, AAA-GAP G16): water that reads the scene behind it. A `WaterMaterial`
 * with `absorption` or `refraction` (its `readsScene`) is drawn after the opaque meshes over a copy
 * of them (colour and depth, see WebGL3DRenderer). Derived from the GF_WATER lit fragment at
 * compile time like GF_PBR / GF_IBL / GF_SPLAT, so no other program changes, not even in source.
 *
 * - Absorption: Beer-Lambert along the view ray through the water, `exp(-sigma * path)`, where
 *   `path` is the distance from the surface to the opaque scene behind it (both from depth,
 *   through the inverse projection) and `sigma = absorption * (1 - 0.9 * deepColor)` per channel
 *   (red goes first). The water's own lit colour fills in what is absorbed (in-scattering).
 * - The shoreline follows the scene depth instead of the UV edges: `path` is 0 where the ground
 *   meets the surface, so the shore is continuous whatever the mesh's UVs.
 * - Refraction: the ripple normal offsets the screen position the scene is read at, growing over
 *   the first metre of depth (0 at the waterline); a sample of something in front of the water
 *   falls back to the straight ray.
 * - Fresnel: Schlick with F0 from the IOR (`((ior - 1) / (ior + 1))²`, 0.0204 for 1.333) for both
 *   the transmitted light (`1 - F`) and the reflection term.
 *
 * The copy is fogged already, so fog applies to it once more on the water (small; noted in G16).
 */
export const WATER_DEPTH_EDITS = Object.freeze([
    Object.freeze({
        find: "vec3 surfaceReflection(vec3 normal,vec3 viewDirection,vec3 color,float roughness,float metallic) {",
        before: `// GF_SCENE_COPY: the opaque pass copied before the transparent meshes (colour, depth) and the
// inverse projection that takes depth back to view space.
uniform sampler2D uSceneColor;
uniform sampler2D uSceneDepth;
uniform mat4 uInverseProjection;
uniform vec4 uWaterOptics;  // x: absorption (1/m), y: refraction 0..1, z: Fresnel F0 of the IOR, w: unused
`,
    }),
    Object.freeze({
        find: "    vec3 f0=mix(vec3(0.04),color,metallic);",
        after: "\n    f0 = vec3(uWaterOptics.z);",
    }),
    Object.freeze({
        find: "void applyWater(inout vec3 color, inout vec3 normal, inout float roughness) {",
        before: `// GF_SCENE_COPY: what applyWater leaves for gfWaterVolume (foam cover, path through the water).
float gfWaterFoamCover = 0.0;
float gfWaterPath = 0.0;
// This fragment's position in the scene copy (0..1).
vec2 gfWaterScreenUv() {
    return gl_FragCoord.xy / vec2(textureSize(uSceneDepth, 0));
}
// A depth sample back to view space.
vec3 gfWaterViewPosition(vec2 uv, float depth) {
    vec4 position = uInverseProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
    return position.xyz / position.w;
}
// How far the view ray travels through the water to the opaque scene seen at uv (0 at the waterline).
float gfWaterPathTo(vec2 uv) {
    vec3 surface = gfWaterViewPosition(gfWaterScreenUv(), gl_FragCoord.z);
    vec3 behind = gfWaterViewPosition(uv, texture(uSceneDepth, uv).r);
    return distance(behind, surface);
}
`,
    }),
    Object.freeze({
        find: "    float shore = 1.0 - smoothstep(0.0, max(uWaterShore.a, 0.0001), bank);",
        before: `    // GF_SCENE_COPY: the shoreline follows the scene depth (optically thin water is "near the bank").
    gfWaterPath = gfWaterPathTo(gfWaterScreenUv());
    bank = 0.5 * (1.0 - exp(-max(uWaterOptics.x, 0.25) * gfWaterPath));
`,
    }),
    Object.freeze({
        find: "    color = mix(water, uWaterFoam.rgb, foam);",
        before: "    gfWaterFoamCover = foam;\n",
    }),
    Object.freeze({
        find: "    vec3 litColor = gfLighting(vWorldPosition, vShadowCoord, normal, viewDirection, baseColor.rgb, roughness, metallic, ao);",
        after: "\n    litColor = gfWaterVolume(litColor, normal, viewDirection);",
    }),
]);

const MAIN = "\nvoid main() {";
const VOLUME = `
// GF_SCENE_COPY: the light that comes up through the water. The scene behind (refracted by the
// ripples) dimmed by absorption along the path through the water, plus the water's own lit colour
// where that light is absorbed, all times the Fresnel transmission (1 - F). The reflection term
// is added after it.
vec3 gfWaterVolume(vec3 lit, vec3 normal, vec3 viewDirection) {
    vec2 uv = gfWaterScreenUv();
    float path = gfWaterPath;
    if (uWaterOptics.y > 0.0) {
        vec2 bent = clamp(uv + normal.xz * uWaterOptics.y * 0.05 * clamp(path, 0.0, 1.0), vec2(0.0), vec2(1.0));
        if (texture(uSceneDepth, bent).r > gl_FragCoord.z) {
            uv = bent;
            path = gfWaterPathTo(bent);
        }
    }
    vec3 behind = texture(uSceneColor, uv).rgb;
    vec3 sigma = uWaterOptics.x * (vec3(1.0) - 0.9 * uWaterDeep.rgb);
    vec3 transmittance = exp(-sigma * path) * (1.0 - gfWaterFoamCover);
    float fresnel = uWaterOptics.z + (1.0 - uWaterOptics.z) * pow(1.0 - clamp(dot(normal, viewDirection), 0.0, 1.0), 5.0);
    return (behind * transmittance + lit * (vec3(1.0) - transmittance)) * (1.0 - fresnel);
}
`;

/**
 * The GF_SCENE_COPY form of a GF_WATER lit fragment (defines applied), or null when the source
 * lacks an edit point (a project's own `standard_fs`): the renderer then draws the water as before.
 * @param {string} fragment - Lit fragment GLSL with includes expanded and GF_WATER defined.
 * @returns {string|null}
 */
export function WaterDepthFragment(fragment) {
    let text = String(fragment ?? "");
    if (!text.includes("#define GF_WATER") || text.includes("gfWaterVolume(")) return null;
    for (const { find, before = "", after = "" } of WATER_DEPTH_EDITS) {
        const at = text.indexOf(find);
        if (at < 0 || text.indexOf(find, at + 1) >= 0) return null;
        text = text.slice(0, at) + before + find + after + text.slice(at + find.length);
    }
    const main = text.lastIndexOf(MAIN);
    if (main < 0) return null;
    return text.slice(0, main) + "\n" + VOLUME + text.slice(main);
}
