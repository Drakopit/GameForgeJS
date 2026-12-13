/**
 * CPU reference of the image-based lighting precompute and shading (M4, `EnvironmentLight`),
 * term for term with the GLSL the renderer runs (IblBake.js, gf_ibl). Used by the tests and the
 * chart check (scripts/ibl-check.mjs); the renderer itself only calls the SH9 helpers (the
 * irradiance is projected on the CPU from a small read-back of the environment cube).
 *
 * - Split-sum specular (Karis 2013): `prefiltered(R, roughness) x (F0 x A + B)`, with the
 *   environment prefiltered by GGX importance sampling into the mips of a cubemap (roughness
 *   `level / (levels - 1)`) and A, B from a 2D LUT over (N·V, roughness) integrated with the
 *   engine's own GGX D and Smith height-correlated V (gf_brdf).
 * - Diffuse: SH9 (L2) irradiance (Ramamoorthi & Hanrahan 2001), stored pre-convolved and divided
 *   by π, so `diffuseColor x Σ c·Y(N)` is the Lambert radiance (a uniform environment of radiance 1
 *   lights a white surface to 1, like the engine's ambient).
 *
 * Vectors are [x, y, z] arrays; colours are linear RGB arrays.
 */
import { BrdfAlpha, DistributionGGX, VisibilitySmithGGXCorrelated } from "../Material/Brdf.js";

/** Default face size of the prefiltered specular cube (texels). */
export const IBL_SPECULAR_SIZE = 128;
/** Default mip levels of the prefiltered specular cube (128 → 4 texels: roughness 0, 0.2 … 1). */
export const IBL_SPECULAR_LEVELS = 6;
/** BRDF integration LUT size (RG16F, N·V across, roughness up). */
export const IBL_LUT_SIZE = 128;
/** GGX samples per LUT texel. */
export const IBL_LUT_SAMPLES = 512;
/** GGX samples per prefiltered texel (mips 1 and up; mip 0 is the mirror, a copy). */
export const IBL_PREFILTER_SAMPLES = 512;
/** Face size of the environment cube the SH9 irradiance is projected from (read back once). */
export const IBL_SH_SIZE = 32;

/**
 * GL cubemap faces in order (+X, -X, +Y, -Y, +Z, -Z): the direction of texture coordinate
 * (sc, tc) in [-1, 1] (t = 0 is the first row) is `s x sc + t x tc + n` (OpenGL ES 3.0 §8.13).
 */
export const CUBE_FACES = Object.freeze([
    Object.freeze({ s: [0, 0, -1], t: [0, -1, 0], n: [1, 0, 0] }),
    Object.freeze({ s: [0, 0, 1], t: [0, -1, 0], n: [-1, 0, 0] }),
    Object.freeze({ s: [1, 0, 0], t: [0, 0, 1], n: [0, 1, 0] }),
    Object.freeze({ s: [1, 0, 0], t: [0, 0, -1], n: [0, -1, 0] }),
    Object.freeze({ s: [1, 0, 0], t: [0, -1, 0], n: [0, 0, 1] }),
    Object.freeze({ s: [-1, 0, 0], t: [0, -1, 0], n: [0, 0, -1] }),
]);

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * Unit direction of cube face `face` at texture coordinates (sc, tc) in [-1, 1].
 * @param {number} face
 * @param {number} sc
 * @param {number} tc
 * @returns {number[]}
 */
export function CubeFaceDirection(face, sc, tc) {
    const { s, t, n } = CUBE_FACES[face];
    return normalize([s[0] * sc + t[0] * tc + n[0], s[1] * sc + t[1] * tc + n[1], s[2] * sc + t[2] * tc + n[2]]);
}

/**
 * The face and texture coordinates (s, t in [0, 1]) a direction samples (major axis, x then y then z on ties).
 * @param {number[]} direction
 * @returns {{face: number, s: number, t: number}}
 */
export function DirectionToCube(direction) {
    const [x, y, z] = direction, ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    let face, sc, tc, ma;
    if (ax >= ay && ax >= az) { face = x >= 0 ? 0 : 1; ma = ax; sc = x >= 0 ? -z : z; tc = -y; }
    else if (ay >= az) { face = y >= 0 ? 2 : 3; ma = ay; sc = x; tc = y >= 0 ? z : -z; }
    else { face = z >= 0 ? 4 : 5; ma = az; sc = z >= 0 ? x : -x; tc = -y; }
    return { face, s: (sc / ma + 1) / 2, t: (tc / ma + 1) / 2 };
}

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
export function CubeFaceRayMatrix(out, face, rotation = 0) {
    const { s, t, n } = CUBE_FACES[face];
    const c = Math.cos(-rotation), sn = Math.sin(-rotation);
    [s, t, n].forEach((v, column) => {
        out[column * 3] = c * v[0] + sn * v[2];
        out[column * 3 + 1] = v[1];
        out[column * 3 + 2] = -sn * v[0] + c * v[2];
    });
    return out;
}

/**
 * Roughness held by mip `level` of a prefiltered cube of `levels` mips: level / (levels - 1).
 * @param {number} level
 * @param {number} [levels]
 * @returns {number}
 */
export function IblMipRoughness(level, levels = IBL_SPECULAR_LEVELS) {
    return levels > 1 ? Math.min(Math.max(level, 0), levels - 1) / (levels - 1) : 0;
}

/**
 * The (fractional) mip a roughness samples: roughness x (levels - 1), as gf_ibl does.
 * @param {number} roughness
 * @param {number} [levels]
 * @returns {number}
 */
export function IblRoughnessLod(roughness, levels = IBL_SPECULAR_LEVELS) {
    return Math.min(Math.max(roughness, 0), 1) * Math.max(levels - 1, 0);
}

/**
 * Van der Corput radical inverse in base 2 (32-bit bit reversal / 2^32).
 * @param {number} index
 * @returns {number}
 */
export function RadicalInverse(index) {
    let bits = index >>> 0;
    bits = ((bits << 16) | (bits >>> 16)) >>> 0;
    bits = (((bits & 0x55555555) << 1) | ((bits & 0xAAAAAAAA) >>> 1)) >>> 0;
    bits = (((bits & 0x33333333) << 2) | ((bits & 0xCCCCCCCC) >>> 2)) >>> 0;
    bits = (((bits & 0x0F0F0F0F) << 4) | ((bits & 0xF0F0F0F0) >>> 4)) >>> 0;
    bits = (((bits & 0x00FF00FF) << 8) | ((bits & 0xFF00FF00) >>> 8)) >>> 0;
    return bits * 2.3283064365386963e-10;
}

/**
 * Point `index` of the `count`-point Hammersley set: [index / count, radical inverse].
 * @param {number} index
 * @param {number} count
 * @returns {[number, number]}
 */
export function Hammersley(index, count) {
    return [index / count, RadicalInverse(index)];
}

/**
 * A GGX half vector around `N` for the sample `xi` (GGX alpha `alpha`), in the tangent frame the
 * GLSL builds (up = +Z unless N is near it, then +X).
 * @param {number[]} xi
 * @param {number[]} N
 * @param {number} alpha
 * @returns {number[]}
 */
export function ImportanceSampleGGX(xi, N, alpha) {
    const phi = 2 * Math.PI * xi[0];
    const cosTheta = Math.sqrt((1 - xi[1]) / (1 + (alpha * alpha - 1) * xi[1]));
    const sinTheta = Math.sqrt(Math.max(1 - cosTheta * cosTheta, 0));
    const h = [sinTheta * Math.cos(phi), sinTheta * Math.sin(phi), cosTheta];
    const up = Math.abs(N[2]) < 0.999 ? [0, 0, 1] : [1, 0, 0];
    const tangentX = normalize(cross(up, N));
    const tangentY = cross(N, tangentX);
    return normalize([0, 1, 2].map(i => tangentX[i] * h[0] + tangentY[i] * h[1] + N[i] * h[2]));
}

/**
 * One BRDF LUT entry: [A, B] with ∫ f·(N·L) dω = F0·A + B for a white environment (Schlick F),
 * GGX D and Smith height-correlated V at roughness `roughness`, by `samples` Hammersley points.
 * @param {number} NoV
 * @param {number} roughness
 * @param {number} [samples]
 * @returns {[number, number]}
 */
export function IntegrateBrdf(NoV, roughness, samples = IBL_LUT_SAMPLES) {
    const alpha = BrdfAlpha(roughness);
    const V = [Math.sqrt(Math.max(1 - NoV * NoV, 0)), 0, NoV], N = [0, 0, 1];
    let a = 0, b = 0;
    for (let i = 0; i < samples; i++) {
        const H = ImportanceSampleGGX(Hammersley(i, samples), N, alpha);
        const VoH0 = dot(V, H);
        const L = [2 * VoH0 * H[0] - V[0], 2 * VoH0 * H[1] - V[1], 2 * VoH0 * H[2] - V[2]];
        const NoL = Math.min(Math.max(L[2], 0), 1), NoH = Math.min(Math.max(H[2], 0), 1), VoH = Math.min(Math.max(VoH0, 0), 1);
        if (NoL <= 0) continue;
        // f·NoL / pdf with pdf = D·NoH / (4·VoH): 4·V·NoL·VoH / NoH (D cancels).
        const gVis = 4 * VisibilitySmithGGXCorrelated(NoV, NoL, alpha) * NoL * VoH / Math.max(NoH, 1e-7);
        const fc = Math.pow(1 - VoH, 5);
        a += (1 - fc) * gVis;
        b += fc * gVis;
    }
    return [a / samples, b / samples];
}

/**
 * The BRDF LUT as the GPU builds it: `size` x `size` RG pairs, texel (x, y) at N·V = (x + 0.5) /
 * size and roughness (y + 0.5) / size, row 0 first.
 * @returns {Float32Array} size x size x 2.
 */
export function BuildBrdfLut(size = IBL_LUT_SIZE, samples = IBL_LUT_SAMPLES) {
    const lut = new Float32Array(size * size * 2);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const [a, b] = IntegrateBrdf((x + 0.5) / size, (y + 0.5) / size, samples);
        lut[(y * size + x) * 2] = a;
        lut[(y * size + x) * 2 + 1] = b;
    }
    return lut;
}

/**
 * Bilinear LUT read at (N·V, roughness), clamped to the edge texels (GL LINEAR + CLAMP_TO_EDGE).
 * @param {ArrayLike<number>} lut
 * @param {number} size
 * @param {number} NoV
 * @param {number} roughness
 * @returns {number[]}
 */
export function SampleBrdfLut(lut, size, NoV, roughness) {
    const fx = Math.min(Math.max(NoV * size - 0.5, 0), size - 1), fy = Math.min(Math.max(roughness * size - 0.5, 0), size - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(x0 + 1, size - 1), y1 = Math.min(y0 + 1, size - 1);
    const tx = fx - x0, ty = fy - y0;
    const at = (x, y, c) => lut[(y * size + x) * 2 + c];
    return [0, 1].map(c => (at(x0, y0, c) * (1 - tx) + at(x1, y0, c) * tx) * (1 - ty) + (at(x0, y1, c) * (1 - tx) + at(x1, y1, c) * tx) * ty);
}

/**
 * GGX-prefiltered radiance around `R` (N = V = R) by importance sampling, without the source
 * mips: the ideal value the prefiltered cube approximates. `radiance(direction)` gives RGB.
 * @param {(direction: number[]) => number[]} radiance
 * @param {number[]} R
 * @param {number} roughness
 * @param {number} [samples=1024]
 * @returns {number[]}
 */
export function PrefilterGGX(radiance, R, roughness, samples = 1024) {
    const N = normalize(R), alpha = BrdfAlpha(roughness), sum = [0, 0, 0];
    let weight = 0;
    for (let i = 0; i < samples; i++) {
        const H = ImportanceSampleGGX(Hammersley(i, samples), N, alpha);
        const VoH = dot(N, H);
        const L = [2 * VoH * H[0] - N[0], 2 * VoH * H[1] - N[1], 2 * VoH * H[2] - N[2]];
        const NoL = dot(N, L);
        if (NoL <= 0) continue;
        const value = radiance(L);
        for (let c = 0; c < 3; c++) sum[c] += value[c] * NoL;
        weight += NoL;
    }
    return sum.map(value => value / Math.max(weight, 1e-7));
}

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
export function PrefilterSampleLod(NoH, alpha, sourceSize, samples = IBL_PREFILTER_SAMPLES) {
    const pdf = DistributionGGX(NoH, alpha) * 0.25;
    const saTexel = 4 * Math.PI / (6 * sourceSize * sourceSize);
    const saSample = 1 / (samples * pdf + 1e-4);
    return Math.max(0.5 * Math.log2(saSample / saTexel), 0);
}

/**
 * The nine real SH basis functions (bands 0–2) at a unit direction.
 * @param {number[]} direction
 * @returns {number[]}
 */
export function SH9Basis([x, y, z]) {
    return [
        0.282095,
        0.488603 * y, 0.488603 * z, 0.488603 * x,
        1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y),
    ];
}

/** Cosine-lobe convolution per band (π, 2π/3, π/4), as indexed by the nine coefficients. */
export const SH9_COSINE = Object.freeze([Math.PI, 2 * Math.PI / 3, 2 * Math.PI / 3, 2 * Math.PI / 3,
    Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4]);

/**
 * SH9 radiance coefficients of a cubemap: `faces` are six RGBA float arrays of `size` x `size`
 * texels (GL face order, row 0 at t = 0), weighted by each texel's solid angle.
 * @param {ArrayLike<number>[]} faces
 * @param {number} size
 * @returns {number[][]} Nine [r, g, b].
 */
export function ProjectCubeSH9(faces, size) {
    const coefficients = Array.from({ length: 9 }, () => [0, 0, 0]);
    let total = 0;
    for (let face = 0; face < 6; face++) {
        const pixels = faces[face];
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const sc = (x + 0.5) / size * 2 - 1, tc = (y + 0.5) / size * 2 - 1;
            const weight = 4 / (size * size * Math.pow(1 + sc * sc + tc * tc, 1.5));
            const basis = SH9Basis(CubeFaceDirection(face, sc, tc));
            const i = (y * size + x) * 4;
            for (let k = 0; k < 9; k++) {
                const w = basis[k] * weight;
                coefficients[k][0] += pixels[i] * w; coefficients[k][1] += pixels[i + 1] * w; coefficients[k][2] += pixels[i + 2] * w;
            }
            total += weight;
        }
    }
    // The texel solid angles add up to 4π up to discretisation: normalise to it.
    const scale = 4 * Math.PI / total;
    return coefficients.map(c => c.map(value => value * scale));
}

/**
 * SH9 coefficients of a radiance function, by projecting it on a `size` cube.
 * @param {(direction: number[]) => number[]} radiance
 * @param {number} [size]
 * @returns {number[][]}
 */
export function ProjectSH9(radiance, size = IBL_SH_SIZE) {
    const faces = [];
    for (let face = 0; face < 6; face++) {
        const pixels = new Float32Array(size * size * 4);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const value = radiance(CubeFaceDirection(face, (x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1));
            pixels.set([value[0], value[1], value[2], 1], (y * size + x) * 4);
        }
        faces.push(pixels);
    }
    return ProjectCubeSH9(faces, size);
}

/**
 * The coefficients gf_ibl reads (`uIblIrradiance`): radiance coefficients convolved with the
 * cosine lobe and divided by π, flattened to 27 numbers.
 * @param {number[][]} coefficients
 * @returns {Float32Array}
 */
export function SH9DiffuseCoefficients(coefficients) {
    const out = new Float32Array(27);
    coefficients.forEach((c, k) => { for (let i = 0; i < 3; i++) out[k * 3 + i] = c[i] * SH9_COSINE[k] / Math.PI; });
    return out;
}

/**
 * Irradiance E(n) = ∫ L (n·l)+ dω from SH9 radiance coefficients.
 * @param {number[][]} coefficients
 * @param {number[]} normal
 * @returns {number[]}
 */
export function SH9Irradiance(coefficients, normal) {
    const basis = SH9Basis(normal), out = [0, 0, 0];
    for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) out[c] += coefficients[k][c] * SH9_COSINE[k] * basis[k];
    return out;
}

/**
 * gf_ibl's diffuse term: Σ c·Y(n) of the SH9DiffuseCoefficients (irradiance / π), not below 0.
 * @param {ArrayLike<number>} diffuseCoefficients
 * @param {number[]} normal
 * @returns {number[]}
 */
export function SH9Diffuse(diffuseCoefficients, normal) {
    const basis = SH9Basis(normal), out = [0, 0, 0];
    for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) out[c] += diffuseCoefficients[k * 3 + c] * basis[k];
    return out.map(value => Math.max(value, 0));
}
