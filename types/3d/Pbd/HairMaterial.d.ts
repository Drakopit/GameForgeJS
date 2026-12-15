/**
 * The material of `HairStrands` ribbons (PHY-01): a `ShaderMaterial` of `HAIR_SHADER`.
 * @param {Object} [properties] - Overrides: `uRootColor`, `uTipColor`, `uSpecularColor`, `uSpecular`,
 *   `uPrimaryShift`, `uSecondaryShift`, `uPrimaryPower`, `uSecondaryPower`, `uVariation`.
 * @returns {ShaderMaterial}
 */
export function HairMaterial(properties?: any): ShaderMaterial;
/**
 * Fragment stage of the hair shader: a Kajiya-Kay strand model with two shifted specular lobes
 * (Scheuermann 2004, a "Marschner-lite": a white primary highlight shifted towards the tip and a
 * tinted secondary one shifted towards the root), over the scene's diffuse lighting (`gf_surface`,
 * so lights, shadows and fog are the ones every lit material gets). The strand direction is the
 * mesh's tangent (`vTbn[0]`), written per vertex by `HairStrands`; `vUv.y` runs from the root (0)
 * to the tip (1) and `vUv.x` across the ribbon. Both faces are drawn (`cull: none`): a back face
 * flips its normal. `vUv.x` is `2 × strand + 0..1`, so each strand gets its own shade
 * (`uVariation`) and highlight shift.
 */
export const HAIR_FRAGMENT: "#version 300 es\nprecision highp float;\n#include <gf_surface>\nuniform vec4 uRootColor;\nuniform vec4 uTipColor;\nuniform vec4 uSpecularColor;\nuniform float uSpecular;\nuniform float uPrimaryShift;\nuniform float uSecondaryShift;\nuniform float uPrimaryPower;\nuniform float uSecondaryPower;\nuniform float uVariation;\n\n// Kajiya-Kay: sin(T, H)^power, the highlight on the cone of directions a fibre reflects into.\nfloat hairLobe(vec3 T, vec3 H, float power) {\n    float th = dot(T, H);\n    float s = sqrt(max(1.0 - th * th, 0.0));\n    return smoothstep(-1.0, 0.0, th) * pow(s, power);\n}\n\nfloat hairHash(float n) {\n    return fract(sin(n * 12.9898) * 43758.5453);\n}\n\nvoid main() {\n    gfClipReflection();\n    vec3 N = normalize(vNormal);\n    if (!gl_FrontFacing) N = -N;\n    vec3 T = normalize(vTbn[0]);\n    vec3 V = gfViewDirection();\n    float along = clamp(vUv.y, 0.0, 1.0);\n    // vUv.x: 2 \u00D7 strand + 0..1 across the ribbon.\n    float strand = floor(vUv.x * 0.5);\n    float across = abs((vUv.x - strand * 2.0) * 2.0 - 1.0);\n    // Strands thin out towards the tip and across the ribbon's edges (alpha-tested coverage).\n    float coverage = 1.0 - smoothstep(mix(0.85, 0.3, along * along), 1.0, across);\n    if (coverage < 0.5) discard;\n    float tint = 1.0 + uVariation * (hairHash(strand + 1.0) - 0.5);\n\n    GFSurface s = gfDefaultSurface();\n    s.albedo = mix(uRootColor.rgb, uTipColor.rgb, along) * tint;\n    s.normal = N;\n    s.roughness = 1.0;\n    s.metallic = 0.0;\n    s.ao = mix(0.6, 1.0, along);\n    vec3 color = gfShade(s);\n\n    vec3 L = gfKeyLightDirection(vWorldPosition, N);\n    vec3 light = gfKeyLightColor(vWorldPosition, vShadowCoord);\n    vec3 H = normalize(L + V);\n    // The two lobes of a fibre's tilted cuticle: a white one shifted towards the tip and a\n    // tinted, broader one (light through the fibre) shifted towards the root.\n    vec3 T1 = normalize(T + N * (uPrimaryShift + 0.1 * (hairHash(strand + 7.0) - 0.5)));\n    vec3 T2 = normalize(T + N * uSecondaryShift);\n    float wrap = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);\n    vec3 specular = uSpecularColor.rgb * hairLobe(T1, H, uPrimaryPower)\n        + s.albedo * hairLobe(T2, H, uSecondaryPower) * 0.35;\n    color += specular * light * uSpecular * wrap * s.ao;\n    outColor = vec4(gfFog(color, vWorldPosition, uCameraPosition), 1.0);\n}\n";
/** The hair `.gfshader` document (surface domain, two-sided). */
export const HAIR_SHADER: Readonly<{
    format: "gameforge.shader";
    version: 1;
    name: "Hair (Kajiya-Kay)";
    domain: "surface";
    description: "PHY-01 hair strands: Kajiya-Kay with two shifted lobes, root-to-tip colour, alpha-tested strand coverage.";
    properties: ({
        name: string;
        type: string;
        default: number[];
    } | {
        name: string;
        type: string;
        default: number;
    })[];
    render: {
        transparent: boolean;
        cull: string;
    };
    glsl: {
        fragment: string;
    };
}>;
import { ShaderMaterial } from "../Render3D/Material/ShaderMaterial.js";
