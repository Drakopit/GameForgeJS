/**
 * GF_FOLIAGE (AAA-04): the FoliageMaterial program variant, derived from the built-in lit program
 * at compile time like GF_PBR / GF_SPLAT, so every other program keeps its exact source.
 *
 * Vertex (the standard vertex stage, `FoliageVertex`): wind with trunk sway, branch bend and leaf
 * flutter (weights from COLOR_0 with GF_FOLIAGE_MASK, or from the height), travelling gusts, and
 * with GF_GRASS the Grass3D blade: per-blade density LOD (thinned blades shrink away, the others
 * widen to keep the coverage, never under a pixel), the distance fade-out as a dither over the
 * blades (each blade's rank is its threshold: the fade keeps fewer of them, shrinking the rest,
 * so it is stable under camera motion, unlike a per-pixel pattern), a colour variation, the
 * terrain colour at the root (per-instance tint rgb) and the bend away from up to
 * `GRASS_INTERACTORS` spheres. The same stage draws the shadow casters and the G7 normal
 * pre-pass, so shadows and ambient occlusion move with the leaves.
 *
 * Fragment (`FoliageFragment`): two-sided lighting (flipped normals on back faces), translucency
 * (back light through the leaf), the grass tip / root colours, and the anti-aliased cut-out:
 * the edge's coverage over one pixel (alpha / fwidth, alpha kept up through the mips) goes to
 * alpha-to-coverage with GF_ALPHA_COVERAGE (the renderer turns it on over MSAA targets) or, without
 * MSAA, to hashed alpha testing (Wyman & McGuire 2017: thresholds hashed from the undeformed
 * position at the pixel's scale, so they stick to the surface when the camera moves). Never a hard
 * alpha test.
 */

/** Spheres a Grass3D bends its blades away from (uGrassInteract). */
export const GRASS_INTERACTORS = 4;

const VERTEX_CHUNK = `
// GF_FOLIAGE (AAA-04): FoliageMaterial wind and Grass3D blades (see FoliageVariant.js).
#ifndef GF_WIND
uniform vec4 uWindForce;        // xy: wind direction * strength (world x/z), z: gust, w: clock (s)
#endif
uniform vec4 uFoliageMotion;    // x trunk sway, y branch bend, z leaf flutter (world units, wind 1), w frequency (rad/s)
uniform vec4 uFoliageShape;     // x height (object units), y gust wavelength, z gust speed (world units), w unused
out vec4 vFoliage;              // x height fraction (0 root, 1 top), yzw unused
out vec3 vFoliageAnchor;        // the undeformed world position (hashed alpha thresholds)
#ifdef GF_GRASS
uniform vec4 uGrassCamera;      // xyz: the main camera, w: world size of a pixel at distance 1
uniform vec4 uGrassLod;         // x thinning distance, y fade start, z fade end, w widest blade (x its width)
uniform vec4 uGrassStyle;       // x colour variation, y narrowest blade (pixels), zw unused
uniform vec4 uGrassInteract[${GRASS_INTERACTORS}]; // xyz centre, w radius (0: unused)
out vec3 vGrassRoot;
#endif

float gfFoliageHash(vec2 p) {
    vec3 value = fract(vec3(p.xyx) * 0.1031);
    value += dot(value, value.yzx + 33.33);
    return fract((value.x + value.y) * value.z);
}

#ifdef GF_GRASS
// Blade LOD from the main camera (every pass): x density kept at this distance (thinning times the
// fade), y this blade's size (it shrinks away when its rank is past that density), z fade, w width scale.
vec4 gfGrassLod(mat4 model) {
    float d = distance(model[3].xyz, uGrassCamera.xyz);
    float thin = d > uGrassLod.x ? (uGrassLod.x / d) * (uGrassLod.x / d) : 1.0;
    float fade = 1.0 - smoothstep(uGrassLod.y, uGrassLod.z, d);
    float density = thin * fade;
    float keep = clamp((density - aInstanceColor.a) / max(0.25 * density, 1e-4), 0.0, 1.0);
    // Thinned grass widens to keep its coverage, and no blade is thinner than a pixel.
    float width = max(length(model[0].xyz), 1e-5);
    float widen = clamp(max(inversesqrt(thin), uGrassStyle.y * uGrassCamera.w * d / width), 1.0, uGrassLod.w);
    return vec4(density, keep, fade, widen);
}
#endif

// Object-space position before placement: the grass blade's LOD width and height (identity otherwise).
vec3 gfFoliageLocal(vec3 position, mat4 model) {
#ifdef GF_GRASS
    vec4 lod = gfGrassLod(model);
    return vec3(position.x * lod.w * lod.y, position.y * lod.y, position.z * lod.y);
#else
    return position;
#endif
}

// 0..1 envelope of the gusts at a world x/z: waves travelling downwind.
float gfFoliageGust(vec2 world, vec2 along) {
    float wavelength = max(uFoliageShape.y, 0.01);
    float x = (dot(world, along) - uWindForce.w * uFoliageShape.z) / wavelength;
    float wave = 0.5 + 0.5 * sin(6.2832 * x);
    float slow = 0.5 + 0.5 * sin(6.2832 * (x * 0.37 + 0.21) + dot(world, vec2(-along.y, along.x)) * 0.05);
    return wave * slow;
}

// World-space displacement of an object-space vertex placed by \`model\` (its world position \`world\`).
vec3 gfFoliageOffset(vec3 position, vec3 objectNormal, mat3 normalMatrix, mat4 model, vec3 world) {
    vec3 offset = vec3(0.0);
    vec3 base = model[3].xyz;
    float worldHeight = uFoliageShape.x * length(model[1].xyz);
    float h = clamp(position.y / max(uFoliageShape.x, 1e-4), 0.0, 1.0);
    float strength = length(uWindForce.xy);
    if (strength > 0.0) {
        vec2 along = uWindForce.xy / strength;
        float t = uWindForce.w * uFoliageMotion.w;
        float phase = dot(base.xz, vec2(0.731, 0.419));
        float gust = 1.0 + uWindForce.z * gfFoliageGust(base.xz, along);
#ifdef GF_FOLIAGE_MASK
        float flutterWeight = aColor.r, branchPhase = aColor.g, branchWeight = aColor.b;
#else
        float reach = clamp(length(position.xz) / max(0.35 * uFoliageShape.x, 1e-4), 0.0, 1.0);
        float branchWeight = reach * h, flutterWeight = branchWeight;
        float branchPhase = fract(dot(position, vec3(0.37, 0.21, 0.29)));
#endif
        // Trunk: pushed downwind (more in gusts), swaying about that pose, a little across.
        float trunk = uFoliageMotion.x * strength * gust * (0.75 + 0.25 * sin(t + phase)) * h * h;
        offset.xz = along * trunk + vec2(-along.y, along.x) * trunk * 0.15 * sin(t * 0.73 + phase * 1.3);
        // Branches: bob along the wind and up and down, out of phase with each other.
        float bend = uFoliageMotion.y * strength * gust * branchWeight * sin(t * 2.1 + phase + branchPhase * 6.2832);
        offset += vec3(along.x * 0.6, 0.8, along.y * 0.6) * bend;
        // Leaves: fast flutter along their normal.
        float flap = uFoliageMotion.z * strength * flutterWeight * (0.6 + 0.4 * gust)
            * sin(t * 7.3 + dot(world, vec3(2.1, 1.7, 2.9)) + branchPhase * 6.2832);
        offset += normalize(normalMatrix * objectNormal) * flap;
    }
#ifdef GF_GRASS
    // Bend away from the interaction spheres the blade's height reaches.
    vec2 push = vec2(0.0);
    for (int i = 0; i < ${GRASS_INTERACTORS}; i++) {
        vec4 s = uGrassInteract[i];
        if (s.w <= 0.0) continue;
        vec2 away = base.xz - s.xz;
        float d = length(away);
        float reach = clamp(1.0 - d / s.w, 0.0, 1.0) * step(s.y - s.w, base.y + worldHeight) * step(base.y - s.w, s.y);
        push += (d > 1e-4 ? away / d : vec2(1.0, 0.0)) * reach;
    }
    float pushed = min(length(push), 1.0);
    if (pushed > 0.0) offset.xz += normalize(push) * pushed * worldHeight * 0.9 * h;
    offset.y -= pushed * worldHeight * 0.55 * h;
    // A blade bends, it does not stretch: at most 0.9 of its height sideways.
    float side = length(offset.xz), most = 0.9 * worldHeight * h;
    if (side > most) offset.xz *= most / side;
#endif
    // Keep the length roughly: what moves sideways drops a little.
    float side2 = dot(offset.xz, offset.xz);
    offset.y -= 0.5 * side2 / max(worldHeight, 1e-3) * h;
    return offset;
}

// The foliage varyings (after the standard ones).
void gfFoliageVaryings(vec3 position, mat4 model) {
    vFoliage = vec4(clamp(position.y / max(uFoliageShape.x, 1e-4), 0.0, 1.0), 0.0, 0.0, 0.0);
    vFoliageAnchor = (model * vec4(position, 1.0)).xyz;
#ifdef GF_GRASS
    vGrassRoot = aInstanceColor.rgb;
    float a = gfFoliageHash(model[3].xz * 3.7), b = gfFoliageHash(model[3].zx * 5.3 + 1.7);
    vec3 tint = vec3(1.0) + uGrassStyle.x * ((a - 0.5) * vec3(0.5, 0.3, -0.2) + (b - 0.5) * vec3(0.4));
    vInstanceColor = vec4(max(tint, vec3(0.0)), 1.0);
#elif defined(GF_FOLIAGE_MASK)
    // COLOR_0 holds the wind weights: not a tint.
    vInstanceColor = gfInstanceTint();
#endif
}
`;

const FRAGMENT_CHUNK = `
// GF_FOLIAGE (AAA-04): two-sided lighting, translucency, grass colours, anti-aliased cut-out.
in vec4 vFoliage;
in vec3 vFoliageAnchor;
uniform vec4 uFoliageLight;     // rgb: translucency colour * strength, a unused
#ifdef GF_GRASS
in vec3 vGrassRoot;
uniform vec4 uGrassTip;         // rgb: tip colour (times the variation), a: root blend (height fraction)
uniform float uGrassUp;         // how far the shading normal leans to world up (0 blade .. 1 ground)
#endif

float gfFoliageHash3(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
}

// Hashed alpha threshold (Wyman & McGuire 2017), in (0, 1]: a hash of the undeformed position on a
// grid about one pixel wide (blended between the two nearest power-of-two scales, with the CDF
// correction), so a pixel's threshold sticks to the surface while the camera moves.
float gfFoliageThreshold() {
    vec3 anchor = vFoliageAnchor;
    float derivative = max(length(dFdx(anchor)), length(dFdy(anchor)));
    float level = log2(1.0 / max(derivative, 1e-7));
    vec2 scales = vec2(exp2(floor(level)), exp2(ceil(level)));
    float t = fract(level);
    float x = mix(gfFoliageHash3(floor(scales.x * anchor)), gfFoliageHash3(floor(scales.y * anchor)), t);
    float k = min(t, 1.0 - t), norm = max(2.0 * k * (1.0 - k), 1e-6);
    float threshold = x < 1.0 - k ? (x < k ? x * x / norm : (x - 0.5 * k) / max(1.0 - k, 1e-6)) : 1.0 - (1.0 - x) * (1.0 - x) / norm;
    return clamp(threshold, 1e-6, 1.0);
}

// Grass: tip colour up the blade, the terrain colour at the root.
void gfFoliageColor(inout vec4 color) {
#ifdef GF_GRASS
    color.rgb = mix(color.rgb, uGrassTip.rgb * vInstanceColor.rgb, vFoliage.x * vFoliage.x);
    color.rgb = mix(vGrassRoot, color.rgb, smoothstep(0.0, max(uGrassTip.a, 1e-4), vFoliage.x));
#endif
}

// The written alpha: the coverage of the cut-out edge over about a pixel; alpha-to-coverage turns
// it into samples (GF_ALPHA_COVERAGE), else hashed alpha testing keeps or drops the pixel.
float gfFoliageAlpha(float alpha, vec2 uv) {
#ifdef GF_ALPHA_TEST
    float coverage = 1.0, mip = 0.0;
    if (uHasAlbedoMap) {
        // Mips average the alpha down: scale it up with the mip level so cards keep their coverage.
        vec2 texel = uv * vec2(textureSize(uAlbedoMap, 0));
        vec2 dx = dFdx(texel), dy = dFdy(texel);
        mip = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
        alpha *= 1.0 + mip * 0.25;
    }
    coverage *= clamp((alpha - uAlphaTest) / max(fwidth(alpha), 0.0001) + 0.5, 0.0, 1.0);
#ifdef GF_ALPHA_COVERAGE
    if (coverage <= 0.0) discard;
    return coverage;
#else
    // Magnified cut-outs have a clean one-pixel edge (the coverage's midpoint); minified ones, whose
    // detail is under a pixel, take the hashed threshold, which keeps their average coverage.
    if (coverage < mix(0.5, gfFoliageThreshold(), clamp(mip - 0.5, 0.0, 1.0))) discard;
    return 1.0;
#endif
#else
    return alpha;
#endif
}

// Two-sided shading normal (back faces flipped); grass leans it towards world up.
vec3 gfFoliageNormal(vec3 normal) {
    if (!gl_FrontFacing) normal = -normal;
#ifdef GF_GRASS
    normal = normalize(mix(normal, vec3(0.0, 1.0, 0.0), uGrassUp));
#endif
    return normal;
}

// Light from the key light passing through the leaf from its other side.
vec3 gfFoliageTranslucency(vec3 normal, vec3 viewDirection, vec3 albedo) {
    if (uFoliageLight.r + uFoliageLight.g + uFoliageLight.b <= 0.0) return vec3(0.0);
    vec3 toLight = gfKeyLightDirection(vWorldPosition, normal);
    float back = max(dot(-normal, toLight), 0.0);
    float forward = pow(clamp(dot(viewDirection, -toLight), 0.0, 1.0), 4.0);
    return uFoliageLight.rgb * albedo * gfKeyLightColor(vWorldPosition, vShadowCoord) * back * (0.35 + 0.65 * forward);
}
`;

const VERTEX_EDITS = Object.freeze([
    Object.freeze({
        find: "\nvoid gfEmitVertex(",
        replace: VERTEX_CHUNK + "\nvoid gfEmitVertex(",
    }),
    Object.freeze({
        find: "    vec4 worldPosition = deform * vec4(position, 1.0);",
        replace: "    vec4 worldPosition = deform * vec4(gfFoliageLocal(position, deform), 1.0);\n"
            + "    worldPosition.xyz += gfFoliageOffset(position, objectNormal, normalMatrix, deform, worldPosition.xyz);",
    }),
    Object.freeze({
        find: "    gl_Position = uProjection * uView * worldPosition;\n}",
        replace: "    gfFoliageVaryings(position, deform);\n    gl_Position = uProjection * uView * worldPosition;\n}",
    }),
]);

const FRAGMENT_EDITS = Object.freeze([
    Object.freeze({
        find: "\nvoid main() {",
        replace: FRAGMENT_CHUNK + "\nvoid main() {",
    }),
    Object.freeze({
        find: "    vec4 baseColor = uAlbedoColor * albedoSample * vInstanceColor;\n#ifdef GF_ALPHA_TEST\n    if (baseColor.a < uAlphaTest) discard;\n#endif",
        replace: "    vec4 baseColor = uAlbedoColor * albedoSample * vInstanceColor;\n    gfFoliageColor(baseColor);\n    baseColor.a = gfFoliageAlpha(baseColor.a, surfaceUv);",
    }),
    Object.freeze({
        find: "        normal = gfPerturbNormal(vTbn, texture(uNormalMap, surfaceUv).xyz, uNormalScale);\n    }",
        replace: "        normal = gfPerturbNormal(vTbn, texture(uNormalMap, surfaceUv).xyz, uNormalScale);\n    }\n    normal = gfFoliageNormal(normal);",
    }),
    Object.freeze({
        find: "\n    litColor += surfaceReflection(",
        replace: "\n    litColor += gfFoliageTranslucency(normal, viewDirection, baseColor.rgb);\n    litColor += surfaceReflection(",
    }),
]);

/** Applies `edits` (each `find` exactly once), or null when one is missing or repeated. */
function Edit(source, edits, marker) {
    let text = String(source ?? "");
    if (text.includes(marker)) return null;
    for (const { find, replace } of edits) {
        const at = text.indexOf(find);
        if (at < 0 || text.indexOf(find, at + 1) >= 0) return null;
        text = text.slice(0, at) + replace + text.slice(at + find.length);
    }
    return text;
}

/**
 * The GF_FOLIAGE form of a standard vertex stage (includes expanded, variant defines in place):
 * the foliage chunk before gfEmitVertex(), the LOD and wind around its world position and the
 * foliage varyings before gl_Position. Null when the source is not the built-in stage (a
 * project's own override): the mesh then draws without the variant.
 * @param {string} vertex
 * @returns {string|null}
 */
export function FoliageVertex(vertex) {
    return Edit(vertex, VERTEX_EDITS, "gfFoliageOffset(");
}

/**
 * The GF_FOLIAGE form of the built-in lit fragment (before the GF_PBR / GF_SHADOW / GF_GTAO
 * edits, which find their own lines unchanged). Null when the source is not the built-in one.
 * @param {string} fragment
 * @returns {string|null}
 */
export function FoliageFragment(fragment) {
    return Edit(fragment, FRAGMENT_EDITS, "gfFoliageAlpha(");
}

/**
 * Depth-only fragment of foliage shadow casters (the standard vertex stage with GF_FOLIAGE): the
 * cut-out as a hard test at `alphaTest` (shadow texels are larger than pixels; the grass fade is
 * geometric, in the vertex stage).
 */
export const FOLIAGE_DEPTH_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vInstanceColor;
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
    float alpha = uAlbedoColor.a * vInstanceColor.a * (uHasAlbedoMap ? texture(uAlbedoMap, vUv * uUvScale, 1.0).a : 1.0);
    if (alpha < uAlphaTest) discard;
#endif
    outColor = vec4(0.0);
}`;
