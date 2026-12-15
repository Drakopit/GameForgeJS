import { ShaderMaterial } from "../Render3D/Material/ShaderMaterial.js";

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
export const HAIR_FRAGMENT = `#version 300 es
precision highp float;
#include <gf_surface>
uniform vec4 uRootColor;
uniform vec4 uTipColor;
uniform vec4 uSpecularColor;
uniform float uSpecular;
uniform float uPrimaryShift;
uniform float uSecondaryShift;
uniform float uPrimaryPower;
uniform float uSecondaryPower;
uniform float uVariation;

// Kajiya-Kay: sin(T, H)^power, the highlight on the cone of directions a fibre reflects into.
float hairLobe(vec3 T, vec3 H, float power) {
    float th = dot(T, H);
    float s = sqrt(max(1.0 - th * th, 0.0));
    return smoothstep(-1.0, 0.0, th) * pow(s, power);
}

float hairHash(float n) {
    return fract(sin(n * 12.9898) * 43758.5453);
}

void main() {
    gfClipReflection();
    vec3 N = normalize(vNormal);
    if (!gl_FrontFacing) N = -N;
    vec3 T = normalize(vTbn[0]);
    vec3 V = gfViewDirection();
    float along = clamp(vUv.y, 0.0, 1.0);
    // vUv.x: 2 × strand + 0..1 across the ribbon.
    float strand = floor(vUv.x * 0.5);
    float across = abs((vUv.x - strand * 2.0) * 2.0 - 1.0);
    // Strands thin out towards the tip and across the ribbon's edges (alpha-tested coverage).
    float coverage = 1.0 - smoothstep(mix(0.85, 0.3, along * along), 1.0, across);
    if (coverage < 0.5) discard;
    float tint = 1.0 + uVariation * (hairHash(strand + 1.0) - 0.5);

    GFSurface s = gfDefaultSurface();
    s.albedo = mix(uRootColor.rgb, uTipColor.rgb, along) * tint;
    s.normal = N;
    s.roughness = 1.0;
    s.metallic = 0.0;
    s.ao = mix(0.6, 1.0, along);
    vec3 color = gfShade(s);

    vec3 L = gfKeyLightDirection(vWorldPosition, N);
    vec3 light = gfKeyLightColor(vWorldPosition, vShadowCoord);
    vec3 H = normalize(L + V);
    // The two lobes of a fibre's tilted cuticle: a white one shifted towards the tip and a
    // tinted, broader one (light through the fibre) shifted towards the root.
    vec3 T1 = normalize(T + N * (uPrimaryShift + 0.1 * (hairHash(strand + 7.0) - 0.5)));
    vec3 T2 = normalize(T + N * uSecondaryShift);
    float wrap = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
    vec3 specular = uSpecularColor.rgb * hairLobe(T1, H, uPrimaryPower)
        + s.albedo * hairLobe(T2, H, uSecondaryPower) * 0.35;
    color += specular * light * uSpecular * wrap * s.ao;
    outColor = vec4(gfFog(color, vWorldPosition, uCameraPosition), 1.0);
}
`;

/** The hair `.gfshader` document (surface domain, two-sided). */
export const HAIR_SHADER = Object.freeze({
    format: "gameforge.shader", version: 1, name: "Hair (Kajiya-Kay)", domain: "surface",
    description: "PHY-01 hair strands: Kajiya-Kay with two shifted lobes, root-to-tip colour, alpha-tested strand coverage.",
    properties: [
        { name: "uRootColor", type: "color", default: [0.16, 0.09, 0.05, 1] },
        { name: "uTipColor", type: "color", default: [0.42, 0.27, 0.15, 1] },
        { name: "uSpecularColor", type: "color", default: [1, 0.95, 0.85, 1] },
        { name: "uSpecular", type: "float", default: 0.35 },
        { name: "uPrimaryShift", type: "float", default: 0.15 },
        { name: "uSecondaryShift", type: "float", default: -0.15 },
        { name: "uPrimaryPower", type: "float", default: 120 },
        { name: "uSecondaryPower", type: "float", default: 24 },
        { name: "uVariation", type: "float", default: 0.35 },
    ],
    render: { transparent: false, cull: "none" },
    glsl: { fragment: HAIR_FRAGMENT },
});

/**
 * The material of `HairStrands` ribbons (PHY-01): a `ShaderMaterial` of `HAIR_SHADER`.
 * @param {Object} [properties] - Overrides: `uRootColor`, `uTipColor`, `uSpecularColor`, `uSpecular`,
 *   `uPrimaryShift`, `uSecondaryShift`, `uPrimaryPower`, `uSecondaryPower`, `uVariation`.
 * @returns {ShaderMaterial}
 */
export function HairMaterial(properties = {}) {
    return new ShaderMaterial({ shader: HAIR_SHADER, properties, name: "Hair" });
}
