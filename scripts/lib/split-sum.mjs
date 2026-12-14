// The CPU split-sum of the IBL checks (scripts/ibl-check.mjs, scripts/wet-check.mjs), step for step
// with the GPU precompute: the source cube and its box mips, the filtered-importance-sampled GGX
// prefilter with the same Hammersley points and seamless trilinear lookups, half-float storage.
import {
    CubeFaceDirection, DirectionToCube, Hammersley, ImportanceSampleGGX, PrefilterSampleLod, IblMipRoughness, IBL_PREFILTER_SAMPLES,
} from "../../src/3d/Render3D/Light/IblReference.js";
import { BrdfAlpha } from "../../src/3d/Render3D/Material/Brdf.js";

/** Rounds to the nearest IEEE half (RGBA16F / RG16F storage). */
export function half(value) {
    if (value === 0 || !Number.isFinite(value)) return value;
    const a = Math.abs(value);
    if (a < 2 ** -14) return Math.sign(value) * Math.round(a * 2 ** 24) / 2 ** 24;
    const e = Math.floor(Math.log2(a));
    const step = 2 ** (e - 10);
    return Math.sign(value) * Math.round(a / step) * step;
}

/** A cube mip chain: levels[l][face] = Float64Array(size_l² x 3). */
export function sourceCube(size, radiance) {
    const level0 = [];
    for (let face = 0; face < 6; face++) {
        const texels = new Float64Array(size * size * 3);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const value = radiance(CubeFaceDirection(face, (x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1));
            for (let c = 0; c < 3; c++) texels[(y * size + x) * 3 + c] = half(value[c]);
        }
        level0.push(texels);
    }
    const levels = [level0];
    for (let s = size >> 1; s >= 1; s >>= 1) {
        const previous = levels.at(-1), next = [];
        for (let face = 0; face < 6; face++) {
            const from = previous[face], texels = new Float64Array(s * s * 3);
            for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) for (let c = 0; c < 3; c++) {
                const at = (dx, dy) => from[((2 * y + dy) * 2 * s + 2 * x + dx) * 3 + c];
                texels[(y * s + x) * 3 + c] = half((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4);
            }
            next.push(texels);
        }
        levels.push(next);
    }
    return levels;
}

/** Texel (x, y) of a face of a level, reaching into the neighbouring face past the edges (seamless). */
export function texel(level, size, face, x, y, out) {
    if (x < 0 || y < 0 || x >= size || y >= size) {
        const direction = CubeFaceDirection(face, (x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
        const hit = DirectionToCube(direction);
        face = hit.face;
        x = Math.min(size - 1, Math.max(0, Math.floor(hit.s * size)));
        y = Math.min(size - 1, Math.max(0, Math.floor(hit.t * size)));
    }
    const texels = level[face], i = (y * size + x) * 3;
    out[0] = texels[i]; out[1] = texels[i + 1]; out[2] = texels[i + 2];
    return out;
}

const TAP = [0, 0, 0];
export function bilinear(level, size, face, s, t, out) {
    const fx = s * size - 0.5, fy = t * size - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    out[0] = out[1] = out[2] = 0;
    for (const [dx, dy, w] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
        if (!w) continue;
        texel(level, size, face, x0 + dx, y0 + dy, TAP);
        out[0] += TAP[0] * w; out[1] += TAP[1] * w; out[2] += TAP[2] * w;
    }
    return out;
}

/** textureLod on a cube chain (LINEAR_MIPMAP_LINEAR, lod clamped to the chain). */
const LO = [0, 0, 0], HI = [0, 0, 0];
export function sampleCube(levels, size0, direction, lod, out = [0, 0, 0]) {
    const { face, s, t } = DirectionToCube(direction);
    const l = Math.min(Math.max(lod, 0), levels.length - 1), l0 = Math.floor(l), l1 = Math.min(l0 + 1, levels.length - 1), f = l - l0;
    bilinear(levels[l0], size0 >> l0, face, s, t, LO);
    if (f > 0) bilinear(levels[l1], size0 >> l1, face, s, t, HI);
    for (let c = 0; c < 3; c++) out[c] = f > 0 ? LO[c] * (1 - f) + HI[c] * f : LO[c];
    return out;
}

/** The prefiltered specular cube as IBL_PREFILTER_FRAGMENT computes it. */
export function prefilterCube(source, sourceSize, size, levels) {
    const out = [], maxLod = source.length - 1, baseLod = Math.log2(sourceSize / size), value = [0, 0, 0];
    for (let level = 0; level < levels; level++) {
        const s = size >> level, roughness = IblMipRoughness(level, levels), alpha = BrdfAlpha(roughness), faces = [];
        const samples = [];
        if (roughness > 0) for (let i = 0; i < IBL_PREFILTER_SAMPLES; i++) samples.push(Hammersley(i, IBL_PREFILTER_SAMPLES));
        for (let face = 0; face < 6; face++) {
            const texels = new Float64Array(s * s * 3);
            for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
                const N = CubeFaceDirection(face, (x + 0.5) / s * 2 - 1, (y + 0.5) / s * 2 - 1);
                const sum = [0, 0, 0];
                if (roughness <= 0) {
                    sampleCube(source, sourceSize, N, baseLod, sum);
                } else {
                    let weight = 0;
                    for (const xi of samples) {
                        const H = ImportanceSampleGGX(xi, N, alpha);
                        const VoH = N[0] * H[0] + N[1] * H[1] + N[2] * H[2];
                        const L = [2 * VoH * H[0] - N[0], 2 * VoH * H[1] - N[1], 2 * VoH * H[2] - N[2]];
                        const NoL = N[0] * L[0] + N[1] * L[1] + N[2] * L[2];
                        if (NoL <= 0) continue;
                        const lod = Math.min(PrefilterSampleLod(Math.min(Math.max(VoH, 0), 1), alpha, sourceSize), maxLod);
                        sampleCube(source, sourceSize, L, lod, value);
                        sum[0] += value[0] * NoL; sum[1] += value[1] * NoL; sum[2] += value[2] * NoL;
                        weight += NoL;
                    }
                    for (let c = 0; c < 3; c++) sum[c] /= Math.max(weight, 1e-4);
                }
                for (let c = 0; c < 3; c++) texels[(y * s + x) * 3 + c] = half(sum[c]);
            }
            faces.push(texels);
        }
        out.push(faces);
    }
    return out;
}
