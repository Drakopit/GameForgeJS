/**
 * The material samplers a lit material can read: bit i set when MATERIAL_SAMPLERS[i] may hold
 * one of its textures (the renderer sets `uHas<Map>` exactly for these). `uAlbedoMap` is always
 * set (the host); the planar reflection when the material has `planarReflection` or a puddle mask.
 * @param {object} material - A StandardMaterial (or a subclass: terrain, foliage, water, toon).
 * @returns {number}
 */
export function MaterialSamplerMask(material: object): number;
/**
 * The lines of a GLSL stage in its active preprocessor branches (`#define`s applied in order).
 * @param {string} source - A stage with includes expanded.
 * @returns {string[]}
 */
export function ActiveLines(source: string): string[];
/**
 * The samplers of a fragment stage that cost a texture unit: declared in an active branch and read
 * by code the stage runs (main, the functions it calls, global initializers): what the GLSL
 * linker reports as active. Each entry is `{ name, type, units }` (an array of samplers takes one
 * unit per element).
 * @param {string} source - A fragment stage with includes expanded.
 * @returns {{ name: string, type: string, units: number }[]}
 */
export function FragmentSamplers(source: string): {
    name: string;
    type: string;
    units: number;
}[];
/**
 * The texture units a fragment stage needs (see FragmentSamplers).
 * @param {string} source - A fragment stage with includes expanded.
 * @returns {number}
 */
export function FragmentSamplerUnits(source: string): number;
/**
 * A lit fragment where the material samplers missing from `mask` alias `uAlbedoMap` (one
 * `#define` each, declarations removed; `uAlbedoMap` is declared first, before any read). The
 * program then needs one unit for all of them. Exact for every material with that mask: an absent
 * map's `uHas<Map>` (or `uHasPlanarReflection`) is false, so its texture is never read.
 * Null when nothing is absent or the stage lacks a declaration (a project's own `standard_fs`).
 * @param {string} fragment - A composed lit fragment stage.
 * @param {number} mask - MaterialSamplerMask of the materials that draw with it.
 * @returns {string|null}
 */
export function ShareAbsentMaterialSamplers(fragment: string, mask: number): string | null;
/**
 * The fragment sampler budget of the built-in lit programs (WebGL2 guarantees 16 texture image
 * units per stage: MAX_TEXTURE_IMAGE_UNITS; ANGLE on D3D11 reports exactly 16).
 *
 * `FragmentSamplers` lists the samplers a composed fragment stage declares in its active
 * preprocessor branches (`#ifdef` / `#if defined(...)` / `#else` / `#elif` / `#endif`, with the
 * stage's own `#define`s) and that its code reads, so the renderer can size a program before it
 * links. `ShareAbsentMaterialSamplers` is the lossless packing the renderer applies to a lit
 * program past the budget: the material maps the drawn material does not have (their `uHas*Map`
 * is false, so the program never samples them) stop being samplers of their own and become
 * aliases of `uAlbedoMap`, which every lit program keeps (white when the material has no albedo
 * map). A terrain with no base maps frees 7 units; nothing it draws changes.
 */
/**
 * The material samplers of the built-in lit fragment, in mask bit order: the seven
 * StandardMaterial maps and the planar reflection (`uPlanarMap`, read with `planarReflection` or
 * by a wet material's puddles). Bit 0 (`uAlbedoMap`) is the host the absent ones alias.
 */
export const MATERIAL_SAMPLERS: readonly string[];
/** A material sampler mask with every map present (no sharing: the program as master built it). */
export const ALL_MATERIAL_SAMPLERS: number;
