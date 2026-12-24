// @ts-check
import { BuiltinShaders } from "./BuiltinShaders.js";
import { ResolveShaderIncludes } from "./ShaderIncludes.js";
import { FoliageFragment, FoliageVertex } from "./FoliageVariant.js";
import { InteriorFragment, InteriorVertex } from "../Material/Interior.js";
import { PbrFragment, WetFragment, RipplesFragment } from "./PbrVariant.js";
import { IblFragment } from "./IblVariant.js";
import { TerrainLayersFragment } from "./TerrainLayerVariant.js";
import { SplatFragment } from "./SplatVariant.js";
import { WetBandFragment, WetBandVertex } from "./WetBandVariant.js";
import { WaterDepthFragment } from "./WaterDepthVariant.js";
import { FlowFragment } from "./FlowVariant.js";
import { DecalFragment } from "./DecalVariant.js";
import { ShadowFragment } from "./ShadowVariant.js";
import { GtaoLitFragment } from "../Post/Gtao.js";
import { ClusteredLightingFragment } from "../Light/ClusteredLights.js";
import { LocalShadowFragment } from "../Light/LocalShadows.js";
import { ContactShadowLitFragment } from "../Post/ContactShadows.js";
import { WaterSsrFragment } from "./WaterSsrVariant.js";
import { ReflectionFragment, SsrGbufferFragment } from "./ReflectionVariant.js";

/**
 * MF-31: a project may replace a built-in program's stage (resources.json `shaders`:
 * `<program>_vs` / `<program>_fs`, e.g. `standard_fs`). The renderer builds every variant (GF_PBR,
 * foliage, decals, shadows, ...) by editing the stage at fixed edit points, so an override must keep
 * every edit point the engine's own stage has. One check, when the renderer starts (it throws, naming
 * what is missing); there is no per-variant fallback to a lesser program.
 *
 * The supported way to write one: start from the current built-in stage (Editor: Shader view ›
 * Open GLSL › Engine stages, which saves a copy and registers it), keep its `gf_*` includes and edit
 * points, and change the shading around them; or write a ShaderMaterial (`.gfshader`) for a material
 * of its own.
 */

const id = source => source;
/** MF-04/MF-06: the line of the standard fragment where the cut-out depth pre-pass stops (WebGL3DRenderer). */
export const CUTOUT_DEPTH_EDIT_POINT = "#ifdef GF_ALPHA_TEST\n    if (uCutoutDepth) return;\n#endif";
/** Each check: the variant it serves and the edits (as #variantOf applies them) on the vertex and fragment stages. */
const EDIT_CHECKS = Object.freeze([
    { variant: "GF_SKINNED / GF_INSTANCED (gf_deform)", vertex: source => (/\bGF_SKINNED\b/.test(source) && /\bGF_INSTANCED\b/.test(source) ? source : null) },
    { variant: "GF_FOLIAGE", vertex: FoliageVertex, fragment: FoliageFragment },
    { variant: "GF_INTERIOR", vertex: InteriorVertex, fragment: InteriorFragment },
    { variant: "GF_PBR", fragment: PbrFragment },
    { variant: "GF_IBL", fragment: source => Then(PbrFragment(source), IblFragment) },
    { variant: "GF_WET", fragment: source => Then(PbrFragment(source), WetFragment) },
    { variant: "GF_PUDDLE_RIPPLES", fragment: source => Then(Then(PbrFragment(source), WetFragment), RipplesFragment) },
    { variant: "GF_TERRAIN_LAYERS", fragment: TerrainLayersFragment },
    { variant: "GF_SPLAT", fragment: SplatFragment },
    { variant: "GF_WET_BAND", vertex: WetBandVertex, fragment: WetBandFragment },
    { variant: "GF_SCENE_COPY", fragment: source => WaterDepthFragment(Water(source)) },
    { variant: "GF_FLOW", fragment: source => Then(WaterDepthFragment(Water(source)), FlowFragment) },
    { variant: "GF_DECALS", fragment: DecalFragment },
    { variant: "GF_SHADOW_*", fragment: ShadowFragment },
    { variant: "GF_GTAO", fragment: GtaoLitFragment },
    { variant: "GF_CLUSTERED", fragment: ClusteredLightingFragment },
    { variant: "GF_LOCAL_SHADOWS", fragment: LocalShadowFragment },
    { variant: "GF_CONTACT_SHADOWS", fragment: ContactShadowLitFragment },
    { variant: "GF_SSR (water)", fragment: source => Then(Then(WaterDepthFragment(Water(source)), FlowFragment), WaterSsrFragment) },
    { variant: "GF_PROBES / GF_SSR", fragment: source => Then(Then(PbrFragment(source), IblFragment), ReflectionFragment) },
    { variant: "GF_SSR_GBUFFER", fragment: SsrGbufferFragment },
    // MF-04/MF-06: the cut-out depth pre-pass runs the lit program itself up to its alpha decision.
    { variant: "the cut-out depth pre-pass (uCutoutDepth)", fragment: source => (source.includes(CUTOUT_DEPTH_EDIT_POINT) ? source : null) },
].map(check => Object.freeze({ vertex: id, fragment: id, ...check })));

/** The stage with GF_WATER defined after its #version line, as the renderer's variants define it (the water edits look for it). */
function Water(source) {
    const newline = source.indexOf("\n");
    return newline < 0 ? source : `${source.slice(0, newline + 1)}#define GF_WATER\n${source.slice(newline + 1)}`;
}

/** `edit(source)` unless `source` is already null. */
function Then(source, edit) {
    return source === null ? null : edit(source);
}

/** The program names whose stages a project may override. */
export const OVERRIDABLE_PROGRAMS = Object.freeze(["standard", "unlit", "shadow", "celestial"]);

/**
 * The variants whose edit points the built-in `program` has and the given stages lack (empty: the
 * override keeps them all). Stages are the sources as written (includes are resolved here).
 * @param {string} program - "standard", "unlit", "shadow" or "celestial".
 * @param {{ vertex?: string|null, fragment?: string|null }} stages - The override's stages (a missing one is the built-in's).
 * @returns {string[]}
 */
export function MissingEditPoints(program, { vertex = null, fragment = null } = {}) {
    const builtin = BuiltinShaders[program];
    if (!builtin) throw new RangeError(`No built-in program "${program}" (${OVERRIDABLE_PROGRAMS.join(", ")}).`);
    const ownVertex = ResolveShaderIncludes(builtin.vertex), ownFragment = ResolveShaderIncludes(builtin.fragment);
    const newVertex = vertex ? ResolveShaderIncludes(vertex) : ownVertex, newFragment = fragment ? ResolveShaderIncludes(fragment) : ownFragment;
    const missing = [];
    for (const check of EDIT_CHECKS) {
        /** @type {[(source: string) => (string|null), string, string][]} */
        const stages = [[check.vertex, ownVertex, newVertex], [check.fragment, ownFragment, newFragment]];
        for (const [edit, own, other] of stages) {
            if (edit === id || own === other) continue;
            if (edit(own) !== null && edit(other) === null) { missing.push(check.variant); break; }
        }
    }
    return missing;
}

/**
 * Throws when an override drops edit points of its built-in program, naming them and the supported
 * way to write one (the renderer calls it for every `<program>_vs` / `<program>_fs` it is given).
 * @param {string} program
 * @param {{ vertex?: string|null, fragment?: string|null }} stages
 * @returns {void}
 */
export function ValidateBuiltinOverride(program, stages) {
    const missing = MissingEditPoints(program, stages);
    if (!missing.length) return;
    const names = [stages.vertex ? `${program}_vs` : null, stages.fragment ? `${program}_fs` : null].filter(Boolean).join(" / ");
    throw new Error(`Render3D: the ${names} shader override lacks the engine's edit points for ${missing.join(", ")}. `
        + `Start from the current built-in stage (Editor: Shader › Open GLSL › Engine stages) and keep its gf_* includes and edit points, `
        + `or write a ShaderMaterial (.gfshader); \`gameforge doctor\` lists the overrides to update.`);
}
