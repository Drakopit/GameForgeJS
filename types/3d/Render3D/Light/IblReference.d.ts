/**
 * Unit direction of cube face `face` at texture coordinates (sc, tc) in [-1, 1].
 * @param {number} face
 * @param {number} sc
 * @param {number} tc
 * @returns {number[]}
 */
export function CubeFaceDirection(face: number, sc: number, tc: number): number[];
/**
 * The face and texture coordinates (s, t in [0, 1]) a direction samples (major axis, x then y then z on ties).
 * @param {number[]} direction
 * @returns {{face: number, s: number, t: number}}
 */
export function DirectionToCube(direction: number[]): {
    face: number;
    s: number;
    t: number;
};
/**
 * The 3x3 matrix (column-major) taking `vec3(ndc.x, ndc.y, 1)` of a face's render target to the
 * world direction its texel holds, turned like `SkyRayMatrix` (a sky turned by +rotation is
 * sampled at the direction turned by -rotation).
 * @param {T} out
 * @param {number} face
 * @param {number} [rotation=0]
 * @template {Float32Array|Float64Array|number[]} T
 * @returns {T}
 */
export function CubeFaceRayMatrix<T extends Float32Array | Float64Array | number[]>(out: T, face: number, rotation?: number): T;
/**
 * Roughness held by mip `level` of a prefiltered cube of `levels` mips: level / (levels - 1).
 * @param {number} level
 * @param {number} [levels]
 * @returns {number}
 */
export function IblMipRoughness(level: number, levels?: number): number;
/**
 * The (fractional) mip a roughness samples: roughness x (levels - 1), as gf_ibl does.
 * @param {number} roughness
 * @param {number} [levels]
 * @returns {number}
 */
export function IblRoughnessLod(roughness: number, levels?: number): number;
/**
 * Van der Corput radical inverse in base 2 (32-bit bit reversal / 2^32).
 * @param {number} index
 * @returns {number}
 */
export function RadicalInverse(index: number): number;
/**
 * Point `index` of the `count`-point Hammersley set: [index / count, radical inverse].
 * @param {number} index
 * @param {number} count
 * @returns {[number, number]}
 */
export function Hammersley(index: number, count: number): [number, number];
/**
 * A GGX half vector around `N` for the sample `xi` (GGX alpha `alpha`), in the tangent frame the
 * GLSL builds (up = +Z unless N is near it, then +X).
 * @param {number[]} xi
 * @param {number[]} N
 * @param {number} alpha
 * @returns {number[]}
 */
export function ImportanceSampleGGX(xi: number[], N: number[], alpha: number): number[];
/**
 * One BRDF LUT entry: [A, B] with ∫ f·(N·L) dω = F0·A + B for a white environment (Schlick F),
 * GGX D and Smith height-correlated V at roughness `roughness`, by `samples` Hammersley points.
 * @param {number} NoV
 * @param {number} roughness
 * @param {number} [samples]
 * @returns {[number, number]}
 */
export function IntegrateBrdf(NoV: number, roughness: number, samples?: number): [number, number];
/**
 * The BRDF LUT as the GPU builds it: `size` x `size` RG pairs, texel (x, y) at N·V = (x + 0.5) /
 * size and roughness (y + 0.5) / size, row 0 first.
 * @returns {Float32Array} size x size x 2.
 */
export function BuildBrdfLut(size?: number, samples?: number): Float32Array;
/**
 * Bilinear LUT read at (N·V, roughness), clamped to the edge texels (GL LINEAR + CLAMP_TO_EDGE).
 * @param {ArrayLike<number>} lut
 * @param {number} size
 * @param {number} NoV
 * @param {number} roughness
 * @returns {number[]}
 */
export function SampleBrdfLut(lut: ArrayLike<number>, size: number, NoV: number, roughness: number): number[];
/**
 * GGX-prefiltered radiance around `R` (N = V = R) by importance sampling, without the source
 * mips: the ideal value the prefiltered cube approximates. `radiance(direction)` gives RGB.
 * @param {(direction: number[]) => number[]} radiance
 * @param {number[]} R
 * @param {number} roughness
 * @param {number} [samples=1024]
 * @returns {number[]}
 */
export function PrefilterGGX(radiance: (direction: number[]) => number[], R: number[], roughness: number, samples?: number): number[];
/**
 * Source mip of one prefilter sample (filtered importance sampling, Křivánek & Colbert 2008):
 * half the log2 of the sample's solid angle over a source texel's. Without the paper's +1 bias:
 * with 512 samples that keeps the blur of a smooth environment within ~1% of the ideal GGX
 * integral (+1 gave up to 3.5% at roughness 1).
 * @param {number} NoH - N·H of the sample (= V·H, since N = V).
 * @param {number} alpha - GGX alpha.
 * @param {number} sourceSize - Face size of the source cube's level 0.
 * @param {number} samples - Samples per texel.
 */
export function PrefilterSampleLod(NoH: number, alpha: number, sourceSize: number, samples?: number): number;
/**
 * The nine real SH basis functions (bands 0–2) at a unit direction.
 * @param {number[]} direction
 * @returns {number[]}
 */
export function SH9Basis([x, y, z]: number[]): number[];
/**
 * SH9 radiance coefficients of a cubemap: `faces` are six RGBA float arrays of `size` x `size`
 * texels (GL face order, row 0 at t = 0), weighted by each texel's solid angle.
 * @param {ArrayLike<number>[]} faces
 * @param {number} size
 * @returns {number[][]} Nine [r, g, b].
 */
export function ProjectCubeSH9(faces: ArrayLike<number>[], size: number): number[][];
/**
 * SH9 coefficients of a radiance function, by projecting it on a `size` cube.
 * @param {(direction: number[]) => number[]} radiance
 * @param {number} [size]
 * @returns {number[][]}
 */
export function ProjectSH9(radiance: (direction: number[]) => number[], size?: number): number[][];
/**
 * The coefficients gf_ibl reads (`uIblIrradiance`): radiance coefficients convolved with the
 * cosine lobe and divided by π, flattened to 27 numbers.
 * @param {number[][]} coefficients
 * @returns {Float32Array}
 */
export function SH9DiffuseCoefficients(coefficients: number[][]): Float32Array;
/**
 * Irradiance E(n) = ∫ L (n·l)+ dω from SH9 radiance coefficients.
 * @param {number[][]} coefficients
 * @param {number[]} normal
 * @returns {number[]}
 */
export function SH9Irradiance(coefficients: number[][], normal: number[]): number[];
/**
 * gf_ibl's diffuse term: Σ c·Y(n) of the SH9DiffuseCoefficients (irradiance / π), not below 0.
 * @param {ArrayLike<number>} diffuseCoefficients
 * @param {number[]} normal
 * @returns {number[]}
 */
export function SH9Diffuse(diffuseCoefficients: ArrayLike<number>, normal: number[]): number[];
/** Default face size of the prefiltered specular cube (texels). */
export const IBL_SPECULAR_SIZE: 128;
/** Default mip levels of the prefiltered specular cube (128 → 4 texels: roughness 0, 0.2 … 1). */
export const IBL_SPECULAR_LEVELS: 6;
/** BRDF integration LUT size (RG16F, N·V across, roughness up). */
export const IBL_LUT_SIZE: 128;
/** GGX samples per LUT texel. */
export const IBL_LUT_SAMPLES: 512;
/** GGX samples per prefiltered texel (mips 1 and up; mip 0 is the mirror, a copy). */
export const IBL_PREFILTER_SAMPLES: 512;
/** Face size of the environment cube the SH9 irradiance is projected from (read back once). */
export const IBL_SH_SIZE: 32;
/**
 * GL cubemap faces in order (+X, -X, +Y, -Y, +Z, -Z): the direction of texture coordinate
 * (sc, tc) in [-1, 1] (t = 0 is the first row) is `s x sc + t x tc + n` (OpenGL ES 3.0 §8.13).
 */
export const CUBE_FACES: readonly Readonly<{
    s: number[];
    t: number[];
    n: number[];
}>[];
/** Cosine-lobe convolution per band (π, 2π/3, π/4), as indexed by the nine coefficients. */
export const SH9_COSINE: readonly number[];
