// @ts-check
/**
 * MF-14: who owns every program the engine compiles, so a tool can show where its GLSL lives.
 *
 * Every program goes through the context's `ProgramPipeline` with a label (`Request(vertex,
 * fragment, label)`). This table maps those labels to the engine source files that hold their GLSL
 * (paths from the runtime root) and to the rendering system they belong to. Built-in programs live
 * in `glsl/` (generated into BuiltinShaders.js by GameForgeJS.Tools); their variants are the same
 * sources with GF_* defines and the edits of the `*Variant.js` modules; the full-screen passes keep
 * their GLSL in their own modules (`Post/`, `Grading/`, `Sky/`...). A ShaderMaterial's programs
 * belong to its `.gfshader` asset (`asset`): a project file, or one of the engine's own assets.
 *
 * `ProgramPipeline.Programs()` lists the programs of a context with their owner (null for a label
 * this table does not know; GameForgeJS.Tools tests that the engine's own labels are all known).
 */

const SHADER_DIR = "src/3d/Render3D/Shader";
const POST_DIR = "src/3d/Render3D/Post";
const RENDERER = "src/3d/Render3D/Renderer/WebGL3DRenderer.js";
/** The modules that edit the built-in sources for a variant (GF_* defines). */
const VARIANT_EDITS = Object.freeze([
    "DecalVariant", "FlowVariant", "FoliageVariant", "IblVariant", "PbrVariant", "ReflectionVariant", "ShadowVariant",
    "SplatVariant", "TerrainLayerVariant", "WaterDepthVariant", "WaterSsrVariant", "WetBandVariant",
].map(name => `${SHADER_DIR}/${name}.js`));

const builtin = name => [`${SHADER_DIR}/glsl/${name}.vs.glsl`, `${SHADER_DIR}/glsl/${name}.fs.glsl`, `${SHADER_DIR}/glsl/lib/*.glsl`];

/**
 * @typedef {Object} ShaderOwner
 * @property {string} system - The rendering system ("Built-in program", "TAA", "Depth of field"...).
 * @property {string[]} files - Engine files holding the program's GLSL, from the runtime root (empty for a project asset).
 * @property {string} [asset] - For a ShaderMaterial program: the `.gfshader` asset's name.
 * @property {boolean} [engineAsset] - The asset is one of the engine's own (not a project file).
 */

/** @type {ReadonlyArray<{ match: RegExp, owner: (match: RegExpMatchArray) => ShaderOwner }>} */
export const SHADER_OWNERS = Object.freeze([
    { match: /^ProgramPipeline placeholder$/, owner: () => ({ system: "Program pipeline (placeholder)", files: [`${SHADER_DIR}/ProgramPipeline.js`] }) },
    { match: /^(Standard|Unlit|Shadow|Celestial)Shader$/, owner: m => ({ system: "Built-in program", files: builtin(m[1].toLowerCase()) }) },
    { match: /^(standard|unlit|shadow|celestial) variant /, owner: m => ({ system: "Built-in program variant", files: [...builtin(m[1]), ...VARIANT_EDITS] }) },
    { match: /^Ibl \(/, owner: () => ({ system: "Image-based lighting bake", files: ["src/3d/Render3D/Renderer/IblBake.js", "src/3d/Render3D/Sky/Sky.js"] }) },
    { match: /^Sky \(/, owner: () => ({ system: "Sky", files: ["src/3d/Render3D/Sky/Sky.js", "src/3d/Render3D/Sky/SkyLayers.js"] }) },
    { match: /^TerrainLayerBlit$/, owner: () => ({ system: "Terrain layers", files: [RENDERER] }) },
    { match: /^HdrResolve$/, owner: () => ({ system: "HDR resolve", files: [RENDERER] }) },
    { match: /^HdrOutput \(.*graded\)$/, owner: () => ({ system: "Output transform + colour grading", files: ["src/3d/Render3D/Grading/OutputTransform.js", "src/3d/Render3D/Grading/ColorGrading.js"] }) },
    { match: /^HdrOutput \(/, owner: () => ({ system: "Output transform", files: ["src/3d/Render3D/Grading/OutputTransform.js", RENDERER] }) },
    { match: /^ColorGrading$/, owner: () => ({ system: "Colour grading", files: ["src/3d/Render3D/Grading/ColorGrading.js"] }) },
    { match: /^FoliageDepth /, owner: () => ({ system: "Foliage shadow", files: [`${SHADER_DIR}/FoliageVariant.js`, ...builtin("standard")] }) },
    { match: /^(GtaoNormal |Gtao$|GtaoDenoise$)/, owner: () => ({ system: "Ambient occlusion (GTAO)", files: [`${POST_DIR}/Gtao.js`, ...builtin("standard")] }) },
    { match: /^(DecalBox$|DecalPrepass )/, owner: () => ({ system: "Decals", files: [`${SHADER_DIR}/DecalVariant.js`, ...builtin("standard")] }) },
    { match: /^ContactShadows$/, owner: () => ({ system: "Contact shadows", files: [`${POST_DIR}/ContactShadows.js`] }) },
    { match: /^Ssr(Trace|Resolve)$|^SsrOpaque /, owner: () => ({ system: "Screen-space reflections", files: [`${POST_DIR}/Ssr.js`, ...builtin("standard")] }) },
    { match: /^Taa/, owner: () => ({ system: "TAA", files: [`${POST_DIR}/Taa.js`, ...builtin("standard")] }) },
    { match: /^Dof/, owner: () => ({ system: "Depth of field", files: [`${POST_DIR}/DepthOfField.js`] }) },
    { match: /^MotionBlur/, owner: () => ({ system: "Motion blur", files: [`${POST_DIR}/MotionBlur.js`] }) },
    { match: /^Bloom/, owner: () => ({ system: "Bloom", files: [`${POST_DIR}/Bloom.js`] }) },
    { match: /^Flare/, owner: () => ({ system: "Lens flare", files: [`${POST_DIR}/LensFlare.js`, `${POST_DIR}/Bloom.js`] }) },
    { match: /^Volumetric/, owner: () => ({ system: "Volumetric fog", files: [`${POST_DIR}/Volumetric.js`] }) },
    { match: /^Fxaa$/, owner: () => ({ system: "FXAA", files: [`${POST_DIR}/Fxaa.js`] }) },
    // Engine ShaderMaterial assets (their .gfshader lives in code), then any project asset.
    { match: /^(Particles[^(]*) \((\w+)\)$/, owner: m => ({ system: "Particles", files: ["src/3d/Effects/ParticleRenderer3D.js"], asset: m[1], engineAsset: true }) },
    { match: /^(Hair \(Kajiya-Kay\)) \((\w+)\)$/, owner: m => ({ system: "Hair strands", files: ["src/3d/Pbd/HairMaterial.js"], asset: m[1], engineAsset: true }) },
    { match: /^(.+) \((main|shadow|shader)\)$/, owner: m => ({ system: "ShaderMaterial", files: [], asset: m[1] }) },
]);

/**
 * The owner of a program label (see SHADER_OWNERS), or null when no entry matches.
 * @param {string} label
 * @returns {ShaderOwner|null}
 */
export function ShaderOwnerOf(label) {
    const text = String(label ?? "");
    for (const entry of SHADER_OWNERS) {
        const match = text.match(entry.match);
        if (match) return entry.owner(match);
    }
    return null;
}
