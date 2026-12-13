import { ShaderLibrary } from "./ShaderLibrary.js";
import { ResolveShaderIncludes } from "./ShaderIncludes.js";

/** The function GF_IBL extends: gf_pbr's lighting, whose last line gets the environment term. */
const LIGHTING = "\nvec3 gfLightingPbr(";
const RETURN = "\n    return min(color, vec3(GF_BRDF_MAX_RADIANCE));\n}";
const ADD = "\n    color += gfIblLighting(normal, viewDirection, albedo, roughness, metallic, ao);";
/** gf_ibl's dependency the GF_PBR program already holds. */
const PRESENT = Object.freeze({ gf_brdf: "" });

/**
 * The GF_IBL form of a GF_PBR lit fragment (see PbrVariant.js): gf_ibl's uniforms and functions
 * before gfLightingPbr(), which then adds gfIblLighting() to the scene lights. Derived at compile
 * time, so the GF_PBR program without an environment keeps its exact source. Null when the source
 * is not a GF_PBR fragment.
 * @param {string} fragment - A GF_PBR fragment (PbrFragment's output).
 * @returns {string|null}
 */
export function IblFragment(fragment) {
    const text = String(fragment ?? "");
    const at = text.indexOf(LIGHTING);
    if (at < 0 || text.indexOf(LIGHTING, at + 1) >= 0 || text.includes("gfIblLighting")) return null;
    const end = text.indexOf(RETURN, at);
    if (end < 0) return null;
    const chunk = ResolveShaderIncludes(ShaderLibrary.gf_ibl, { ...ShaderLibrary, ...PRESENT });
    return text.slice(0, at) + "\n// GF_IBL: environment lighting (EnvironmentLight), see gf_ibl.\n" + chunk + "\n"
        + text.slice(at, end) + ADD + text.slice(end);
}
