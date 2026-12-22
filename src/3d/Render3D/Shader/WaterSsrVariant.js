// @ts-check
/**
 * Water SSR (GF_WATER + GF_SSR; DEM-02 gap "SSR doesn't reach water"): screen-space reflections
 * traced by the water program itself. Water is not in the SSR pre-pass G-buffer (its normal is
 * animated per fragment, and water that reads the scene is drawn after the opaque meshes), so each
 * water fragment reflects the view ray about its rippled normal and marches it on the screen like
 * the SSR trace (Post/Ssr.js: 2D segment clipped to the screen and the near plane, depth
 * interpolated perspective-correctly), at full resolution, `waterSteps` + min(`refine`, 4) steps.
 *
 * Built for the thin geometry water stands in (reeds, stems, roots) and its grazing rays, at the
 * few steps a per-water-pixel trace can afford:
 * - **Full-step jitter**: each step's sample is jittered over the whole step (interleaved-gradient
 *   noise per pixel, turned by the golden ratio each TAA frame), so no part of a step is never
 *   sampled (a quarter of every step was, which TAA could not fill in: bands on thin stems).
 * - **Refinement at the crossing**: a candidate (the ray behind the depth by less than `thickness`
 *   or the step's own depth span) is bisected, then a secant step between the last point in front
 *   and the first behind estimates the crossing, and the **thickness test is made there**, one
 *   more depth read. A surface the ray really crosses passes at any step count; a thin one the ray
 *   only passed behind fails it and the march **goes on** (up to three candidates). The hit's
 *   depth gap no longer carries the bisection's leftover error, which faded real hits per pixel
 *   (the dithered hatching on trunks and banks at 16 steps).
 * - **Recovery of surfaces crossed between samples**: when a sample lands behind a surface it
 *   already passed (behind it by more than the step's depth span: a stem between two samples), the
 *   point where the ray reached that surface's depth is computed in closed form and read once; if
 *   the surface is there (within `thickness`) it is the hit. Thin stems are found whenever any
 *   later sample lands on them, not only the first one past the crossing.
 * * - **Scene copy** (water with absorption or refraction, GF_SCENE_COPY): the ray is marched over
 *   the copy of this frame's opaque pass (`uSceneDepth`, full resolution) and the colour is read
 *   from `uSceneColor` at the hit: no reprojection, no lag, no extra sampler.
 * - **Otherwise** (water drawn with the opaque meshes): over the SSR pre-pass depth (half
 *   resolution, `uWaterSsrDepth`) and the previous frame's colour (`uWaterSsrColor`, mip chain)
 *   reprojected, with the cone footprint of the roughness as SSR's trace does: two samplers.
 *
 * Confidence fades as SSR's: roughness (`fadeStart` → `maxRoughness`; foam is rough, so it does not
 * mirror), screen edges (`edgeFade`) of the hit and of where its colour is read, the last quarter
 * of `maxDistance`, rays turned towards the camera, the depth gap at the hit (`thickness`), and 0
 * for rays into the water, for hits on the water's own plane and on the sky. The result replaces
 * the water's environment term (the analytic sky and the planar reflection) by confidence, so where
 * a ray misses the planar / sky reflection remains (**fallback**); the Fresnel, `reflection` and
 * roughness weights apply to both as before.
 *
 * Derived at compile time from the GF_WATER lit fragment (after GF_SCENE_COPY and GF_FLOW), so
 * every other program keeps its exact GLSL. Only drawn while the frame traces SSR.
 */
import { SSR_MAX_WATER_REFINE, SSR_MAX_WATER_STEPS } from "../Post/Ssr.js";

/** The water's reflection term, where SSR blends into the environment (planar / sky). */
const SURFACE_REFLECTION = "vec3 surfaceReflection(vec3 normal,vec3 viewDirection,vec3 color,float roughness,float metallic) {";
const FRESNEL = "    vec3 f0=mix(vec3(0.04),color,metallic);";
/** GF_SCENE_COPY's sampler: the water reads this frame's opaque pass. */
const SCENE_COPY = "uniform sampler2D uSceneDepth;";

/**
 * The GLSL of the water's ray (inserted before surfaceReflection()).
 * @param {boolean} sceneCopy - March over the scene copy (else the SSR pre-pass depth and the colour history).
 * @returns {string}
 */
export function WaterSsrGlsl(sceneCopy) {
    const depth = sceneCopy ? "uSceneDepth" : "uWaterSsrDepth";
    const color = sceneCopy ? "uSceneColor" : "uWaterSsrColor";
    return `// GF_SSR (water): rays traced from the rippled water surface, see WaterSsrVariant.js.
${sceneCopy ? "// Over the scene copy of this frame (uSceneDepth, uSceneColor)." : `uniform sampler2D uWaterSsrDepth;   // SSR pre-pass window depth (half resolution)
uniform sampler2D uWaterSsrColor;   // the previous frame's colour (half resolution, mip chain)
uniform mat4 uWaterSsrReproject;    // view of this frame -> clip of the previous one`}
uniform mat4 uWaterSsrView;         // world -> view
uniform mat4 uWaterSsrProjection;   // this frame's projection (the one the depth was drawn with)
uniform vec4 uWaterSsrDepthParams;  // inverse projection's z and w rows (window depth -> view depth)
uniform vec4 uWaterSsrRay;          // x: max distance, y: thickness, z: near plane distance, w: last colour mip
uniform vec4 uWaterSsrFade;         // x: fade-start roughness, y: max roughness, z: edge fade, w: intensity
uniform vec4 uWaterSsrMarch;        // x: march steps, y: bisection steps, z: jitter offset (TAA frame), w: unused
float gfWaterSsrDepth(vec2 uv) {
    float z = textureLod(${depth}, uv, 0.0).r * 2.0 - 1.0;
    return (uWaterSsrDepthParams.x * z + uWaterSsrDepthParams.y) / (uWaterSsrDepthParams.z * z + uWaterSsrDepthParams.w);
}
float gfWaterSsrEdge(vec2 uv) {
    vec2 m = min(uv, 1.0 - uv);
    return uWaterSsrFade.z > 0.0 ? smoothstep(0.0, uWaterSsrFade.z, min(m.x, m.y)) : step(0.0, min(m.x, m.y));
}
// The ray's view depth at t along its screen segment (perspective-correct).
float gfWaterSsrRayZ(float t, float z0, float z1, float k0, float k1) {
    return mix(z0, z1, t) / mix(k0, k1, t);
}
// The reflected scene along the water's normal: rgb radiance, a confidence (0 where the ray missed).
vec4 gfWaterSsr(vec3 normal, float roughness) {
    if (uWaterSsrMarch.x < 0.5 || roughness >= uWaterSsrFade.y) return vec4(0.0);
    vec3 P = (uWaterSsrView * vec4(vWorldPosition, 1.0)).xyz;
    vec3 N = normalize(mat3(uWaterSsrView) * normal);
    vec3 plane = normalize(mat3(uWaterSsrView) * normalize(vNormal));
    if (!gl_FrontFacing) plane = -plane;
    vec3 R = reflect(normalize(P), N);
    // A ripple steep enough to send the ray into the water: no reflection of it here.
    if (dot(R, plane) <= 0.0) return vec4(0.0);
    vec3 origin = P + plane * (0.002 * -P.z);
    float rayLength = uWaterSsrRay.x;
    if (R.z > 1e-4) rayLength = min(rayLength, (-uWaterSsrRay.z - origin.z) / R.z * 0.999);
    if (rayLength <= 0.0) return vec4(0.0);
    vec3 end = origin + R * rayLength;
    vec4 h0 = uWaterSsrProjection * vec4(origin, 1.0), h1 = uWaterSsrProjection * vec4(end, 1.0);
    float k0 = 1.0 / h0.w, k1 = 1.0 / h1.w;
    vec2 s0 = h0.xy * k0 * 0.5 + 0.5, s1 = h1.xy * k1 * 0.5 + 0.5;
    float z0 = origin.z * k0, z1 = end.z * k1;
    vec2 d = s1 - s0;
    float tEnd = 1.0;
    if (d.x > 0.0) tEnd = min(tEnd, (1.0 - s0.x) / d.x); else if (d.x < 0.0) tEnd = min(tEnd, -s0.x / d.x);
    if (d.y > 0.0) tEnd = min(tEnd, (1.0 - s0.y) / d.y); else if (d.y < 0.0) tEnd = min(tEnd, -s0.y / d.y);
    vec2 size = vec2(textureSize(${depth}, 0));
    if (length(d * tEnd * size) < 1.0) return vec4(0.0);
    // Interleaved gradient noise per pixel over the whole step, turned by the golden ratio each TAA frame (fixed without TAA).
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uWaterSsrMarch.z);
    float thickness = uWaterSsrRay.y, stepT = tEnd / uWaterSsrMarch.x;
    float previousT = 0.0, previousZ = origin.z, previousGap = -1e6, hitT = -1.0, hitGap = 0.0;
    int candidates = 0;
    for (int i = 0; i < ${SSR_MAX_WATER_STEPS}; i++) {
        if (float(i) >= uWaterSsrMarch.x || candidates >= 3) break;
        float t = stepT * (float(i) + jitter);
        float rayZ = gfWaterSsrRayZ(t, z0, z1, k0, k1);
        float gap = gfWaterSsrDepth(s0 + d * t) - rayZ;
        if (gap > 0.0 && gap < max(thickness, abs(rayZ - previousZ))) {
            // Crossed a surface in this step: bisect, then a secant step to the crossing and the thickness test there.
            float lo = previousT, hi = t, gapLo = previousGap, gapHi = gap;
            for (int i = 0; i < ${SSR_MAX_WATER_REFINE}; i++) {   // (hides the march's i)
                if (float(i) >= uWaterSsrMarch.y) break;
                float mid = 0.5 * (lo + hi);
                float g = gfWaterSsrDepth(s0 + d * mid) - gfWaterSsrRayZ(mid, z0, z1, k0, k1);
                if (g > 0.0) { hi = mid; gapHi = g; } else { lo = mid; gapLo = g; }
            }
            float crossing = mix(lo, hi, clamp(-gapLo / max(gapHi - gapLo, 1e-6), 0.0, 1.0));
            float crossingGap = gfWaterSsrDepth(s0 + d * crossing) - gfWaterSsrRayZ(crossing, z0, z1, k0, k1);
            if (abs(crossingGap) < thickness) { hitT = crossing; hitGap = crossingGap; break; }
            candidates++;
        } else if (gap > 0.0) {
            // Behind a surface it reached before the previous sample (a stem between samples): where the
            // ray had that surface's depth (rayZ(t) = surface, solved for t), kept if the surface is there.
            float surface = rayZ + gap;
            float denominator = (z1 - z0) - surface * (k1 - k0);
            float reached = abs(denominator) > 1e-12 ? (surface * k0 - z0) / denominator : -1.0;
            if (reached > 0.0 && reached < t) {
                float reachedGap = gfWaterSsrDepth(s0 + d * reached) - surface;
                if (abs(reachedGap) < thickness) { hitT = reached; hitGap = reachedGap; break; }
            }
            candidates++;
        }
        previousT = t; previousZ = rayZ; previousGap = gap;
    }
    if (hitT < 0.0) return vec4(0.0);
    vec2 hitUv = s0 + d * hitT;
    if (textureLod(${depth}, hitUv, 0.0).r >= 1.0) return vec4(0.0);
    // The ray's point at the hit (perspective-correct), and the depth buffer's there.
    vec3 hit = mix(origin * k0, end * k1, hitT) / mix(k0, k1, hitT);
    float hitZ = hit.z + hitGap;
    // The water's own plane (the bed or the banks at the waterline): no reflection of it.
    if (abs(dot(vec3(hit.xy, hitZ) - P, plane)) < 0.03 + 0.004 * -P.z) return vec4(0.0);
    float travelled = distance(hit, origin);
    float fade = gfWaterSsrEdge(hitUv)
        * (1.0 - smoothstep(uWaterSsrFade.x, uWaterSsrFade.y, roughness))
        * (1.0 - smoothstep(0.75, 1.0, travelled / uWaterSsrRay.x))
        * (1.0 - smoothstep(0.5, 0.95, R.z))
        * (1.0 - smoothstep(0.5, 1.0, abs(hitGap) / max(thickness, 1e-4)));
${sceneCopy ? `    // This frame's opaque colour at the hit.
    float alpha = clamp(fade * uWaterSsrFade.w, 0.0, 1.0);
    if (alpha <= 0.0) return vec4(0.0);
    return vec4(textureLod(${color}, hitUv, 0.0).rgb, alpha);` : `    // The hit in the previous frame, read at the cone's footprint (GGX alpha x hit distance, in pixels).
    vec4 clip = uWaterSsrReproject * vec4(hit, 1.0);
    if (clip.w <= 1e-6) return vec4(0.0);
    vec2 previousUv = clip.xy / clip.w * 0.5 + 0.5;
    float alpha = clamp(fade * gfWaterSsrEdge(previousUv) * uWaterSsrFade.w, 0.0, 1.0);
    if (alpha <= 0.0) return vec4(0.0);
    float radius = roughness * roughness * travelled / max(-hit.z, 1e-3) * uWaterSsrProjection[1][1] * 0.5 * size.y;
    float lod = clamp(log2(max(radius, 1.0)), 0.0, uWaterSsrRay.w);
    return vec4(textureLod(${color}, previousUv, lod).rgb, alpha);`}
}
`;
}

/** The edit in surfaceReflection(): the environment (sky, planar) gives way to the SSR hit by its confidence. */
const BLEND = `    // GF_SSR (water): the traced reflection over the sky / planar one, by its confidence.
    vec4 gfWaterReflection = gfWaterSsr(normal, roughness);
    environment = mix(environment, gfWaterReflection.rgb, gfWaterReflection.a);
`;

/**
 * The GF_SSR form of a GF_WATER lit fragment (after GF_SCENE_COPY / GF_FLOW when drawn with them),
 * or null when the source lacks an edit point (a project's own `standard_fs`) or already has it:
 * the renderer then draws the water without SSR.
 * @param {string} fragment - Lit fragment GLSL with includes expanded and GF_WATER defined.
 * @returns {string|null}
 */
export function WaterSsrFragment(fragment) {
    let text = String(fragment ?? "");
    if (!text.includes("#define GF_WATER") || text.includes("gfWaterSsr(")) return null;
    for (const find of [SURFACE_REFLECTION, FRESNEL]) {
        const at = text.indexOf(find);
        if (at < 0 || text.indexOf(find, at + 1) >= 0) return null;
    }
    const sceneCopy = text.includes(SCENE_COPY);
    const head = text.indexOf(SURFACE_REFLECTION);
    text = text.slice(0, head) + WaterSsrGlsl(sceneCopy) + text.slice(head);
    const fresnel = text.indexOf(FRESNEL);
    return text.slice(0, fresnel) + BLEND + text.slice(fresnel);
}
