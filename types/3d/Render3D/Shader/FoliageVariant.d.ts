/**
 * The GF_FOLIAGE form of a standard vertex stage (includes expanded, variant defines in place):
 * the foliage chunk before gfEmitVertex(), the LOD and wind around its world position and the
 * foliage varyings before gl_Position. Null when the source is not the built-in stage (a
 * project's own override): the mesh then draws without the variant.
 * @param {string} vertex
 * @returns {string|null}
 */
export function FoliageVertex(vertex: string): string | null;
/**
 * The GF_FOLIAGE form of the built-in lit fragment (before the GF_PBR / GF_SHADOW / GF_GTAO
 * edits, which find their own lines unchanged). Null when the source is not the built-in one.
 * @param {string} fragment
 * @returns {string|null}
 */
export function FoliageFragment(fragment: string): string | null;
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
export const GRASS_INTERACTORS: 4;
/**
 * Depth-only fragment of foliage shadow casters (the standard vertex stage with GF_FOLIAGE): the
 * cut-out as a hard test at `alphaTest` (shadow texels are larger than pixels; the grass fade is
 * geometric, in the vertex stage).
 */
export const FOLIAGE_DEPTH_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nin vec4 vInstanceColor;\n#ifdef GF_ALPHA_TEST\nuniform sampler2D uAlbedoMap;\nuniform bool uHasAlbedoMap;\nuniform vec4 uAlbedoColor;\nuniform vec2 uUvScale;\nuniform float uAlphaTest;\n#endif\nout vec4 outColor;\nvoid main() {\n#ifdef GF_ALPHA_TEST\n    float alpha = uAlbedoColor.a * vInstanceColor.a * (uHasAlbedoMap ? texture(uAlbedoMap, vUv * uUvScale).a : 1.0);\n    if (alpha < uAlphaTest) discard;\n#endif\n    outColor = vec4(0.0);\n}";
