/**
 * The GF_FLOW form of a GF_WATER lit fragment (GF_SCENE_COPY applied first when the frame has the
 * scene copy), or null when the source lacks an edit point (a project's own `standard_fs`): the
 * renderer then draws the water with its uniform flow.
 * @param {string} fragment
 * @returns {string|null}
 */
export function FlowFragment(fragment: string): string | null;
/**
 * The reactive form of the TAA velocity fragment, or null without its edit point.
 * @param {string} fragment
 * @returns {string|null}
 */
export function FlowVelocityFragment(fragment: string): string | null;
/**
 * The reactive form of the TAA resolve fragment, or null without its edit point.
 * @param {string} fragment
 * @returns {string|null}
 */
export function FlowResolveFragment(fragment: string): string | null;
/** The edits to main(): the flow water instead of applyWater, and COLOR_0 kept out of the base colour when it carries the flow. */
export const FLOW_EDITS: readonly (Readonly<{
    find: "    vec4 baseColor = uAlbedoColor * albedoSample * vInstanceColor;";
    replace: "    vec4 baseColor = uAlbedoColor * albedoSample * (uFlowParams.x > 1.5 ? vec4(1.0) : vInstanceColor);";
}> | Readonly<{
    find: "    applyWater(baseColor.rgb, normal, roughness);";
    replace: "    gfFlowWater(baseColor.rgb, normal, roughness);";
}>)[];
/** The GLSL GF_FLOW inserts before main(). */
export const FLOW_GLSL: "\n// GF_FLOW (AAA-10): two-phase flow-map water (see FlowVariant.js).\nuniform vec4 uFlowParams;   // x: source (1 map, 2 vertex), y: space (0 world x/z, 1 strip uv), z: period (s), w: 1 = energy-preserving blend\nuniform vec4 uFlowFoam;     // x: foam per speed change, y: foam depth (m, scene copy), z: steep foam, w: unused\nuniform sampler2D uFlowMap; // rg: flow (0.5 still), b: painted foam\n\n// One phase's noise at pattern point q (scaled): ripple slope, and tone = drift, streak, foam breakup, fine foam.\nvoid gfFlowLayer(vec2 q, float detail, out vec2 slope, out vec4 tone) {\n    slope = waterSlope(vec2(q.x * 1.3, q.y * 0.8)) * 0.5;\n    if (detail > 0.5) slope += waterSlope(vec2(q.x * 2.9 + 3.1, q.y * 2.1)) * 0.3;\n    if (detail > 1.5) slope += waterSlope(vec2(q.x * 6.3 - 1.7, q.y * 5.2)) * 0.15;\n    tone = vec4(waterNoise(vec2(q.x * 0.9, q.y * 0.45)), waterNoise(vec2(q.x * 4.5, q.y * 1.1)),\n                waterNoise(vec2(q.x * 3.0, q.y * 1.4)), waterNoise(q * 9.0));\n}\n\nvoid gfFlowWater(inout vec3 color, inout vec3 normal, inout float roughness) {\n    float t = uWaterState.x;\n    float detail = uWaterState.y;\n    bool strip = uFlowParams.y > 0.5;\n    vec2 flow;\n    float change = 0.0, painted = 0.0, width = 1.0;\n    if (uFlowParams.x > 1.5) {\n        flow = vInstanceColor.rg;\n        change = vInstanceColor.b;\n        width = max(vInstanceColor.a, 1e-3);\n    } else {\n        vec4 m = texture(uFlowMap, vUv);\n        flow = (m.rg * 2.0 - 1.0) * uWaterFlow.z;\n        painted = m.b;\n    }\n    vec2 p = strip ? vec2((vUv.x - 0.5) * width, vUv.y) : vWorldPosition.xz;\n    float speed = length(flow);\n    if (uFlowParams.x < 1.5) {\n        // The speed's gradient in pattern space from its screen derivatives, along the flow.\n        vec2 dx = dFdx(p), dy = dFdy(p);\n        float sx = dFdx(speed), sy = dFdy(speed), det = dx.x * dy.y - dx.y * dy.x;\n        vec2 gradient = abs(det) > 1e-10 ? vec2(dy.y * sx - dx.y * sy, dx.x * sy - dy.x * sx) / det : vec2(0.0);\n        change = abs(dot(gradient, flow)) / max(speed, 1e-4);\n    }\n\n    // Two phases half a period apart; the restart (weight 0) is jittered slowly in space.\n    float period = uFlowParams.z;\n    float phase0 = fract(t / period + 0.25 * waterNoise(p * 0.08 + 3.7));\n    float phase1 = fract(phase0 + 0.5);\n    float w0 = 1.0 - abs(2.0 * phase0 - 1.0);\n    float w1 = 1.0 - w0;\n    float scale = uWaterDeep.a;\n    vec2 s0, s1;\n    vec4 a0, a1;\n    gfFlowLayer((p - flow * (phase0 * period)) * scale, detail, s0, a0);\n    gfFlowLayer((p - flow * (phase1 * period)) * scale + vec2(17.31, 9.17), detail, s1, a1);\n    float norm = uFlowParams.w > 0.5 ? inversesqrt(w0 * w0 + w1 * w1) : 1.0;\n    vec2 slope = (s0 * w0 + s1 * w1) * norm;\n    vec4 tone = clamp(vec4(0.5) + ((a0 - 0.5) * w0 + (a1 - 0.5) * w1) * norm, 0.0, 1.0);\n\n    // Ripple normal: world x/z, or the strip's tangent frame (u across, v along).\n    float strength = uWaterFlow.w * (1.0 + 0.6 * uWaterState.w);\n    normal = normalize(strip ? vTbn * vec3(slope * strength, 1.0) : normal + vec3(slope.x, 0.0, slope.y) * strength);\n\n    // Shoreline from the UV edges (a strip: u only), or from the scene depth with the scene copy.\n    vec2 rim = min(vUv, 1.0 - vUv);\n    float edgeU = uWaterBanks.x > 0.0 ? rim.x / uWaterBanks.x : 1.0;\n    float bankDistance = strip ? edgeU : min(edgeU, uWaterBanks.y > 0.0 ? rim.y / uWaterBanks.y : 1.0);\n#ifdef GF_SCENE_COPY\n    gfWaterPath = gfWaterPathTo(gfWaterScreenUv());\n    bankDistance = 0.5 * (1.0 - exp(-max(uWaterOptics.x, 0.25) * gfWaterPath));\n#endif\n    float shoreBand = 1.0 - smoothstep(0.0, max(uWaterShore.a, 0.0001), bankDistance);\n    vec3 body = mix(uWaterDeep.rgb, color, 0.25 + 0.75 * smoothstep(0.0, 0.5, 1.0 - bankDistance * 2.0));\n    body *= 0.8 + 0.4 * tone.x;\n    if (detail > 0.5) body += uWaterShore.rgb * smoothstep(0.7, 0.97, tone.y) * 0.25;\n    body = mix(body, uWaterShore.rgb, shoreBand * 0.8);\n\n    // Foam: banks, speed change, painted, steep water and shallow water.\n    float froth = 0.0;\n    if (uWaterFoam.a > 0.0) {\n        float n = tone.z;\n        float banks = smoothstep(0.55, 0.95, shoreBand + n * 0.55 - 0.25) * (0.6 + 0.4 * n);\n        float churn = clamp(change * uFlowFoam.x, 0.0, 1.5);\n        float steep = smoothstep(0.35, 0.85, 1.0 - abs(normalize(vNormal).y)) * uFlowFoam.z * (0.45 + 0.8 * tone.y);\n        float shallow = 0.0;\n#ifdef GF_SCENE_COPY\n        if (uFlowFoam.y > 0.0) shallow = 1.0 - smoothstep(0.0, uFlowFoam.y, gfWaterPath);\n#endif\n        float source = max(max(churn, painted), shallow);\n        froth = max(max(banks, steep), smoothstep(0.2, 0.9, source * (0.55 + 0.9 * n)));\n        if (detail > 1.5) froth *= 0.75 + 0.5 * tone.w;\n        froth = clamp(froth * uWaterFoam.a, 0.0, 1.0);\n    }\n#ifdef GF_SCENE_COPY\n    gfWaterFoamCover = froth;\n#endif\n    color = mix(body, uWaterFoam.rgb, froth);\n    roughness = mix(roughness, 0.85, froth);\n}\n";
/**
 * AAA-10 under TAA: the velocity fragment of a flowing surface writes 1 + `uFlowReactive` in alpha
 * (other surfaces write 1, the camera pass 0), and the resolve weighs the new frame by at least
 * what lies above 1 there, so a pattern that moves over still geometry is not smeared by the history.
 */
export const FLOW_VELOCITY_EDIT: Readonly<{
    find: "    outColor = vec4((vVelNow.xy / vVelNow.w - vVelPrev.xy / vVelPrev.w) * 0.5, vVelPrevDepth, 1.0);";
    replace: "    outColor = vec4((vVelNow.xy / vVelNow.w - vVelPrev.xy / vVelPrev.w) * 0.5, vVelPrevDepth, 1.0 + uFlowReactive);";
    declare: "uniform float uFlowReactive;   // AAA-10: least weight of the new frame on this surface\n";
    before: "out vec4 outColor;";
}>;
export const FLOW_RESOLVE_EDIT: Readonly<{
    find: "    weight = max(weight, disoccluded);";
    replace: "    weight = max(weight, disoccluded);\n    // AAA-10: a flowing surface's reactive weight (velocity alpha above 1).\n    weight = max(weight, clamp(velocity.a - 1.0, 0.0, 1.0));";
}>;
