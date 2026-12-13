/** CPU reference of the IBL precompute and of gf_ibl (M4). Vectors are [x, y, z]; colours linear RGB. */
export const IBL_SPECULAR_SIZE: number;
export const IBL_SPECULAR_LEVELS: number;
export const IBL_LUT_SIZE: number;
export const IBL_LUT_SAMPLES: number;
export const IBL_PREFILTER_SAMPLES: number;
export const IBL_SH_SIZE: number;
/** GL cube faces (+X, -X, +Y, -Y, +Z, -Z): direction = s·sc + t·tc + n. */
export const CUBE_FACES: readonly { readonly s: number[]; readonly t: number[]; readonly n: number[] }[];
export function CubeFaceDirection(face: number, sc: number, tc: number): number[];
export function DirectionToCube(direction: number[]): { face: number; s: number; t: number };
/** Column-major 3x3: (ndc.x, ndc.y, 1) of a face's target to its world direction, turned like SkyRayMatrix. */
export function CubeFaceRayMatrix<T extends Float32Array | Float64Array | number[]>(out: T, face: number, rotation?: number): T;
/** Roughness of mip `level`: level / (levels - 1). */
export function IblMipRoughness(level: number, levels?: number): number;
/** Mip sampled for a roughness: roughness x (levels - 1). */
export function IblRoughnessLod(roughness: number, levels?: number): number;
export function RadicalInverse(index: number): number;
export function Hammersley(index: number, count: number): [number, number];
export function ImportanceSampleGGX(xi: number[], N: number[], alpha: number): number[];
/** [A, B] of the split-sum BRDF integral (engine's GGX D and Smith height-correlated V). */
export function IntegrateBrdf(NoV: number, roughness: number, samples?: number): [number, number];
/** The LUT as the GPU builds it: size x size RG pairs, row 0 first. */
export function BuildBrdfLut(size?: number, samples?: number): Float32Array;
export function SampleBrdfLut(lut: ArrayLike<number>, size: number, NoV: number, roughness: number): number[];
/** The ideal GGX-prefiltered radiance around R (N = V = R). */
export function PrefilterGGX(radiance: (direction: number[]) => number[], R: number[], roughness: number, samples?: number): number[];
/** Source mip of one prefilter sample (filtered importance sampling). */
export function PrefilterSampleLod(NoH: number, alpha: number, sourceSize: number, samples?: number): number;
export function SH9Basis(direction: number[]): number[];
export const SH9_COSINE: readonly number[];
/** SH9 radiance coefficients of six RGBA float faces (GL order). */
export function ProjectCubeSH9(faces: ArrayLike<number>[], size: number): number[][];
export function ProjectSH9(radiance: (direction: number[]) => number[], size?: number): number[][];
/** The 27 numbers gf_ibl reads: cosine-convolved coefficients / π. */
export function SH9DiffuseCoefficients(coefficients: number[][]): Float32Array;
/** Irradiance E(n) = ∫ L (n·l)+ dω. */
export function SH9Irradiance(coefficients: number[][], normal: number[]): number[];
/** gf_ibl's diffuse term (E / π, not below 0). */
export function SH9Diffuse(diffuseCoefficients: ArrayLike<number>, normal: number[]): number[];
