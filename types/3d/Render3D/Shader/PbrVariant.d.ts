/** A StandardMaterial lighting model. */
export type BrdfModel = "legacy" | "ggx";
/** The accepted `brdf` values. */
export const BRDF_MODELS: readonly BrdfModel[];
/** The source edits that derive the GF_PBR lit fragment from the built-in one. */
export const PBR_EDITS: readonly { readonly find: string; readonly replace: string }[];
/**
 * The GF_PBR form of a built-in lit fragment (defines already added), or null when the source lacks
 * an edit point (a project's own `standard_fs`): the renderer then draws with the legacy lighting.
 */
export function PbrFragment(fragment: string): string | null;
