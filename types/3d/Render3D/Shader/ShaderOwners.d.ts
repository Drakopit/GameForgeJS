/**
 * The owner of a program label (see SHADER_OWNERS), or null when no entry matches.
 * @param {string} label
 * @returns {ShaderOwner|null}
 */
export function ShaderOwnerOf(label: string): ShaderOwner | null;
/**
 * @typedef {Object} ShaderOwner
 * @property {string} system - The rendering system ("Built-in program", "TAA", "Depth of field"...).
 * @property {string[]} files - Engine files holding the program's GLSL, from the runtime root (empty for a project asset).
 * @property {string} [asset] - For a ShaderMaterial program: the `.gfshader` asset's name.
 * @property {boolean} [engineAsset] - The asset is one of the engine's own (not a project file).
 */
/** @type {ReadonlyArray<{ match: RegExp, owner: (match: RegExpMatchArray) => ShaderOwner }>} */
export const SHADER_OWNERS: ReadonlyArray<{
    match: RegExp;
    owner: (match: RegExpMatchArray) => ShaderOwner;
}>;
export type ShaderOwner = {
    /**
     * - The rendering system ("Built-in program", "TAA", "Depth of field"...).
     */
    system: string;
    /**
     * - Engine files holding the program's GLSL, from the runtime root (empty for a project asset).
     */
    files: string[];
    /**
     * - For a ShaderMaterial program: the `.gfshader` asset's name.
     */
    asset?: string;
    /**
     * - The asset is one of the engine's own (not a project file).
     */
    engineAsset?: boolean;
};
