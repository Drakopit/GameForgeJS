/**
 * The variants whose edit points the built-in `program` has and the given stages lack (empty: the
 * override keeps them all). Stages are the sources as written (includes are resolved here).
 * @param {string} program - "standard", "unlit", "shadow" or "celestial".
 * @param {{ vertex?: string|null, fragment?: string|null }} stages - The override's stages (a missing one is the built-in's).
 * @returns {string[]}
 */
export function MissingEditPoints(program: string, { vertex, fragment }?: {
    vertex?: string | null;
    fragment?: string | null;
}): string[];
/**
 * Throws when an override drops edit points of its built-in program, naming them and the supported
 * way to write one (the renderer calls it for every `<program>_vs` / `<program>_fs` it is given).
 * @param {string} program
 * @param {{ vertex?: string|null, fragment?: string|null }} stages
 * @returns {void}
 */
export function ValidateBuiltinOverride(program: string, stages: {
    vertex?: string | null;
    fragment?: string | null;
}): void;
/** MF-04/MF-06: the line of the standard fragment where the cut-out depth pre-pass stops (WebGL3DRenderer). */
export const CUTOUT_DEPTH_EDIT_POINT: "#ifdef GF_ALPHA_TEST\n    if (uCutoutDepth) return;\n#endif";
/** The program names whose stages a project may override. */
export const OVERRIDABLE_PROGRAMS: readonly string[];
