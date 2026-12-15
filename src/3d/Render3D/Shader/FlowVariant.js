/**
 * GF_FLOW (AAA-10, G16 "flow map"): water whose flow varies over the surface, derived from the
 * GF_WATER lit fragment at compile time (after GF_SCENE_COPY), so no other program changes, not
 * even in source. A `WaterMaterial` with a `flowMap` or `vertexFlow` (River3D, Waterfall3D) draws it.
 *
 * - Flow: from the flow map (rg = flow, 0.5 still, times `speed`; b = painted foam) sampled at the
 *   surface UV, or from the geometry's COLOR_0 (rg = flow in pattern units per second, b = speed
 *   change along the flow in 1/s, a = width across in metres). Pattern space is world x/z, or with
 *   `flowSpace: "uv"` the strip's own: x = (u - 0.5) × width across, y = v (arc length, metres).
 * - Two-phase advection (Vlachos 2010): the ripple, tone and foam noise are sampled at
 *   `p − flow × phase × period` for two phases half a period apart (the second with a fixed offset,
 *   so the two never correlate) and cross-faded with triangle weights that are 0 when a phase
 *   restarts: the pattern follows the flow and never stretches by more than one period of travel.
 *   A small, slow spatial jitter of the phase keeps the restarts out of step.
 * - Energy (`flowEnergy`): the blend of two uncorrelated samples has variance (w0² + w1²) σ², half
 *   of it mid-blend, which reads as pulsing; dividing the deviations by √(w0² + w1²) keeps it σ²
 *   (`FlowBlend` in Water/WaterFlow.js is the CPU twin).
 * - Foam: the bank band (as GF_WATER), plus speed change along the flow × `foamAcceleration`
 *   (vertex: the CPU's |dv/ds|; map: the screen-space gradient of the speed projected on the flow),
 *   the map's painted foam, steep water (1 − |n.y| of the geometric normal, × `foamSteep`) and,
 *   with GF_SCENE_COPY, water shallower than `foamDepth` (shores and obstacles, from the depth).
 *
 * The uniforms are `uFlow*` (gf_lights is untouched).
 */

const MAIN = "\nvoid main() {";

/** The edits to main(): the flow water instead of applyWater, and COLOR_0 kept out of the base colour when it carries the flow. */
export const FLOW_EDITS = Object.freeze([
    Object.freeze({
        find: "    vec4 baseColor = uAlbedoColor * albedoSample * vInstanceColor;",
        replace: "    vec4 baseColor = uAlbedoColor * albedoSample * (uFlowParams.x > 1.5 ? vec4(1.0) : vInstanceColor);",
    }),
    Object.freeze({
        find: "    applyWater(baseColor.rgb, normal, roughness);",
        replace: "    gfFlowWater(baseColor.rgb, normal, roughness);",
    }),
]);

/** The GLSL GF_FLOW inserts before main(). */
export const FLOW_GLSL = `
// GF_FLOW (AAA-10): two-phase flow-map water (see FlowVariant.js).
uniform vec4 uFlowParams;   // x: source (1 map, 2 vertex), y: space (0 world x/z, 1 strip uv), z: period (s), w: 1 = energy-preserving blend
uniform vec4 uFlowFoam;     // x: foam per speed change, y: foam depth (m, scene copy), z: steep foam, w: unused
uniform sampler2D uFlowMap; // rg: flow (0.5 still), b: painted foam

// One phase's noise at pattern point q (scaled): ripple slope, and tone = drift, streak, foam breakup, fine foam.
void gfFlowLayer(vec2 q, float detail, out vec2 slope, out vec4 tone) {
    slope = waterSlope(vec2(q.x * 1.3, q.y * 0.8)) * 0.5;
    if (detail > 0.5) slope += waterSlope(vec2(q.x * 2.9 + 3.1, q.y * 2.1)) * 0.3;
    if (detail > 1.5) slope += waterSlope(vec2(q.x * 6.3 - 1.7, q.y * 5.2)) * 0.15;
    tone = vec4(waterNoise(vec2(q.x * 0.9, q.y * 0.45)), waterNoise(vec2(q.x * 4.5, q.y * 1.1)),
                waterNoise(vec2(q.x * 3.0, q.y * 1.4)), waterNoise(q * 9.0));
}

void gfFlowWater(inout vec3 color, inout vec3 normal, inout float roughness) {
    float t = uWaterState.x;
    float detail = uWaterState.y;
    bool strip = uFlowParams.y > 0.5;
    vec2 flow;
    float change = 0.0, painted = 0.0, width = 1.0;
    if (uFlowParams.x > 1.5) {
        flow = vInstanceColor.rg;
        change = vInstanceColor.b;
        width = max(vInstanceColor.a, 1e-3);
    } else {
        vec4 m = texture(uFlowMap, vUv);
        flow = (m.rg * 2.0 - 1.0) * uWaterFlow.z;
        painted = m.b;
    }
    vec2 p = strip ? vec2((vUv.x - 0.5) * width, vUv.y) : vWorldPosition.xz;
    float speed = length(flow);
    if (uFlowParams.x < 1.5) {
        // The speed's gradient in pattern space from its screen derivatives, along the flow.
        vec2 dx = dFdx(p), dy = dFdy(p);
        float sx = dFdx(speed), sy = dFdy(speed), det = dx.x * dy.y - dx.y * dy.x;
        vec2 gradient = abs(det) > 1e-10 ? vec2(dy.y * sx - dx.y * sy, dx.x * sy - dy.x * sx) / det : vec2(0.0);
        change = abs(dot(gradient, flow)) / max(speed, 1e-4);
    }

    // Two phases half a period apart; the restart (weight 0) is jittered slowly in space.
    float period = uFlowParams.z;
    float phase0 = fract(t / period + 0.25 * waterNoise(p * 0.08 + 3.7));
    float phase1 = fract(phase0 + 0.5);
    float w0 = 1.0 - abs(2.0 * phase0 - 1.0);
    float w1 = 1.0 - w0;
    float scale = uWaterDeep.a;
    vec2 s0, s1;
    vec4 a0, a1;
    gfFlowLayer((p - flow * (phase0 * period)) * scale, detail, s0, a0);
    gfFlowLayer((p - flow * (phase1 * period)) * scale + vec2(17.31, 9.17), detail, s1, a1);
    float norm = uFlowParams.w > 0.5 ? inversesqrt(w0 * w0 + w1 * w1) : 1.0;
    vec2 slope = (s0 * w0 + s1 * w1) * norm;
    vec4 tone = clamp(vec4(0.5) + ((a0 - 0.5) * w0 + (a1 - 0.5) * w1) * norm, 0.0, 1.0);

    // Ripple normal: world x/z, or the strip's tangent frame (u across, v along).
    float strength = uWaterFlow.w * (1.0 + 0.6 * uWaterState.w);
    normal = normalize(strip ? vTbn * vec3(slope * strength, 1.0) : normal + vec3(slope.x, 0.0, slope.y) * strength);

    // Shoreline from the UV edges (a strip: u only), or from the scene depth with the scene copy.
    vec2 rim = min(vUv, 1.0 - vUv);
    float edgeU = uWaterBanks.x > 0.0 ? rim.x / uWaterBanks.x : 1.0;
    float bankDistance = strip ? edgeU : min(edgeU, uWaterBanks.y > 0.0 ? rim.y / uWaterBanks.y : 1.0);
#ifdef GF_SCENE_COPY
    gfWaterPath = gfWaterPathTo(gfWaterScreenUv());
    bankDistance = 0.5 * (1.0 - exp(-max(uWaterOptics.x, 0.25) * gfWaterPath));
#endif
    float shoreBand = 1.0 - smoothstep(0.0, max(uWaterShore.a, 0.0001), bankDistance);
    vec3 body = mix(uWaterDeep.rgb, color, 0.25 + 0.75 * smoothstep(0.0, 0.5, 1.0 - bankDistance * 2.0));
    body *= 0.8 + 0.4 * tone.x;
    if (detail > 0.5) body += uWaterShore.rgb * smoothstep(0.7, 0.97, tone.y) * 0.25;
    body = mix(body, uWaterShore.rgb, shoreBand * 0.8);

    // Foam: banks, speed change, painted, steep water and shallow water.
    float froth = 0.0;
    if (uWaterFoam.a > 0.0) {
        float n = tone.z;
        float banks = smoothstep(0.55, 0.95, shoreBand + n * 0.55 - 0.25) * (0.6 + 0.4 * n);
        float churn = clamp(change * uFlowFoam.x, 0.0, 1.5);
        float steep = smoothstep(0.35, 0.85, 1.0 - abs(normalize(vNormal).y)) * uFlowFoam.z * (0.45 + 0.8 * tone.y);
        float shallow = 0.0;
#ifdef GF_SCENE_COPY
        if (uFlowFoam.y > 0.0) shallow = 1.0 - smoothstep(0.0, uFlowFoam.y, gfWaterPath);
#endif
        float source = max(max(churn, painted), shallow);
        froth = max(max(banks, steep), smoothstep(0.2, 0.9, source * (0.55 + 0.9 * n)));
        if (detail > 1.5) froth *= 0.75 + 0.5 * tone.w;
        froth = clamp(froth * uWaterFoam.a, 0.0, 1.0);
    }
#ifdef GF_SCENE_COPY
    gfWaterFoamCover = froth;
#endif
    color = mix(body, uWaterFoam.rgb, froth);
    roughness = mix(roughness, 0.85, froth);
}
`;

/**
 * The GF_FLOW form of a GF_WATER lit fragment (GF_SCENE_COPY applied first when the frame has the
 * scene copy), or null when the source lacks an edit point (a project's own `standard_fs`): the
 * renderer then draws the water with its uniform flow.
 * @param {string} fragment
 * @returns {string|null}
 */
export function FlowFragment(fragment) {
    let text = String(fragment ?? "");
    if (!text.includes("#define GF_WATER") || text.includes("gfFlowWater(") || !text.includes("float waterNoise(vec2 p)")) return null;
    const main = text.lastIndexOf(MAIN);
    if (main < 0) return null;
    let body = text.slice(main);
    for (const { find, replace } of FLOW_EDITS) {
        const at = body.indexOf(find);
        if (at < 0 || body.indexOf(find, at + 1) >= 0) return null;
        body = body.slice(0, at) + replace + body.slice(at + find.length);
    }
    return text.slice(0, main) + "\n" + FLOW_GLSL + body;
}

/**
 * AAA-10 under TAA: the velocity fragment of a flowing surface writes 1 + `uFlowReactive` in alpha
 * (other surfaces write 1, the camera pass 0), and the resolve weighs the new frame by at least
 * what lies above 1 there, so a pattern that moves over still geometry is not smeared by the history.
 */
export const FLOW_VELOCITY_EDIT = Object.freeze({
    find: "    outColor = vec4((vVelNow.xy / vVelNow.w - vVelPrev.xy / vVelPrev.w) * 0.5, vVelPrevDepth, 1.0);",
    replace: "    outColor = vec4((vVelNow.xy / vVelNow.w - vVelPrev.xy / vVelPrev.w) * 0.5, vVelPrevDepth, 1.0 + uFlowReactive);",
    declare: "uniform float uFlowReactive;   // AAA-10: least weight of the new frame on this surface\n",
    before: "out vec4 outColor;",
});
export const FLOW_RESOLVE_EDIT = Object.freeze({
    find: "    weight = max(weight, disoccluded);",
    replace: "    weight = max(weight, disoccluded);\n    // AAA-10: a flowing surface's reactive weight (velocity alpha above 1).\n    weight = max(weight, clamp(velocity.a - 1.0, 0.0, 1.0));",
});

/**
 * The reactive form of the TAA velocity fragment, or null without its edit point.
 * @param {string} fragment
 * @returns {string|null}
 */
export function FlowVelocityFragment(fragment) {
    const text = String(fragment ?? "");
    const { find, replace, declare, before } = FLOW_VELOCITY_EDIT;
    const at = text.indexOf(find), decl = text.indexOf(before);
    if (at < 0 || decl < 0 || text.indexOf(find, at + 1) >= 0) return null;
    const edited = text.slice(0, at) + replace + text.slice(at + find.length);
    return edited.slice(0, decl) + declare + edited.slice(decl);
}

/**
 * The reactive form of the TAA resolve fragment, or null without its edit point.
 * @param {string} fragment
 * @returns {string|null}
 */
export function FlowResolveFragment(fragment) {
    const text = String(fragment ?? "");
    const at = text.indexOf(FLOW_RESOLVE_EDIT.find);
    if (at < 0 || text.indexOf(FLOW_RESOLVE_EDIT.find, at + 1) >= 0) return null;
    return text.slice(0, at) + FLOW_RESOLVE_EDIT.replace + text.slice(at + FLOW_RESOLVE_EDIT.find.length);
}
