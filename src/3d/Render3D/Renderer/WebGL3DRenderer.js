import { CaptureSteps, ProbeFaceView, PROBE_STEPS } from "./ProbeCapture.js";
import { CUBE_FACE_TARGETS, AllocateProbe, ReleaseProbe, CreateProbeCube, ReadProbeIrradiance } from "./ProbeResources.js";
import { Mat4 } from "../../../core/Math/Mat4.js";
import { FrameStats } from "../../../core/Debug/FrameStats.js";
import { RenderQueue3D } from './RenderQueue3D.js';
import { FrustumPlanes, InstanceCuller } from "../Mesh/InstanceCulling.js";
import { Texture } from "../Texture/Texture.js";
import { BuiltinShaders } from "../Shader/BuiltinShaders.js";
import { SameUniformValue, Shader } from "../Shader/Shader.js";
import { ProgramPipeline } from "../Shader/ProgramPipeline.js";
import { ALL_MATERIAL_SAMPLERS, FragmentSamplerUnits, MaterialSamplerMask, ShareAbsentMaterialSamplers } from "../Shader/SamplerBudget.js";
import { ResolveShaderIncludes } from "../Shader/ShaderIncludes.js";
import { PbrFragment, RipplesFragment, SurfacePbrFragment, WetFragment } from "../Shader/PbrVariant.js";
import { SurfaceWetness } from "../Material/WetSurface.js";
import { IblFragment } from "../Shader/IblVariant.js";
import { SPLAT_UNITS, SplatFragment } from "../Shader/SplatVariant.js";
import { TERRAIN_LAYER_UNITS, TerrainLayersFragment } from "../Shader/TerrainLayerVariant.js";
import { WaterDepthFragment } from "../Shader/WaterDepthVariant.js";
import { FlowFragment, FlowResolveFragment, FlowVelocityFragment } from "../Shader/FlowVariant.js";
import { WET_BAND_ATTRIBUTE, WetBandFragment, WetBandVertex } from "../Shader/WetBandVariant.js";
import { ShadowFragment } from "../Shader/ShadowVariant.js";
import { FoliageFragment, FoliageVertex, FOLIAGE_DEPTH_FRAGMENT, GRASS_INTERACTORS } from "../Shader/FoliageVariant.js";
import { IBL_LUT_FRAGMENT, IBL_PREFILTER_FRAGMENT } from "./IblBake.js";
import { CubeFaceRayMatrix, IblMipRoughness, ProjectCubeSH9, SH9DiffuseCoefficients, IBL_LUT_SIZE, IBL_SH_SIZE } from "../Light/IblReference.js";
import { ClampHalfFloat } from "../Texture/Radiance.js";
import { AssetManager } from "../../../core/Assets/AssetManager.js";
import { Sky, SkyRayMatrix, SkyTypeOf, SKY_VERTEX, SKY_FRAGMENT_HEADER, SKY_FRAGMENT_MAIN, SkyLayersMain } from "../Sky/Sky.js";
import { ComposeSkyLayers, SkyLayersKey, SkyLayerTypeOf } from "../Sky/SkyLayers.js";
import { GRADING_VERTEX, GradingFragment, PackGrading } from "../Grading/ColorGrading.js";
import { OutputTransformDefines, OutputTransformFragment, OutputTransformInput } from "../Grading/OutputTransform.js";
import { RenderProfiler, ResourceLedger } from "./RenderProfiler.js";
import { BloomDownsampleFragment, BloomLevelSizes, BLOOM_COMPOSITE_FRAGMENT, BLOOM_UPSAMPLE_FRAGMENT, ResolveBloom } from "../Post/Bloom.js";
import { FXAA_DEFAULTS, FXAA_FRAGMENT } from "../Post/Fxaa.js";
import { AO_NORMAL_FRAGMENT, AoSize, GtaoFragment, GtaoLitFragment, GTAO_DENOISE_FRAGMENT, ResolveAo } from "../Post/Gtao.js";
import { ResolveVolumetric, VolumetricMarchFragment, VolumetricSize, VOLUMETRIC_BLUR_FRAGMENT, VOLUMETRIC_COMPOSITE_FRAGMENT, VOLUMETRIC_DEFAULTS,
    VOLUMETRIC_MAX_POINTS, VOLUMETRIC_MAX_SPOTS } from "../Post/Volumetric.js";
import { MAX_SHADOW_CASCADES } from "../Light/DirectionalLight.js";
import { ResolveSsr, SsrSize, SsrTraceFragment, SSR_MAX_WATER_REFINE, SSR_OPAQUE_FRAGMENT, SSR_RESOLVE_FRAGMENT } from "../Post/Ssr.js";
import { ReflectionFragment, SsrGbufferFragment, SurfaceSsrGbufferFragment } from "../Shader/ReflectionVariant.js";
import { WaterSsrFragment } from "../Shader/WaterSsrVariant.js";
import { CLIP_FLOATS, CLIP_WINDOW, CutoutClipVertex, CutoutFitCache } from "./CutoutClip.js";
import { SelectProbes } from "../Light/ReflectionProbe.js";
import { LightAssigner, LIGHT_SELECTION_MODES } from "../Light/LightAssignment.js";
import { ClusteredLightingFragment, CLUSTER_TEXTURE_WIDTH, LightClusters, ResolveClusteredLighting } from "../Light/ClusteredLights.js";
import { InteriorFragment, InteriorVertex } from "../Material/Interior.js";
import { OVERRIDABLE_PROGRAMS, ValidateBuiltinOverride } from "../Shader/BuiltinOverride.js";
import { DecalLayersOf, DecalAngleCosines, SortDecals, DECAL_EMISSIVE_RANGE } from "../Decal/Decal3D.js";
import { DecalFragment, DECAL_FRAGMENT, DECAL_PREPASS_FRAGMENT, DECAL_VERTEX } from "../Shader/DecalVariant.js";
import { AllocateLocalShadows, CubeGuard, CUBE_FACES, LocalShadowFragment, LocalShadowPriority, LOCAL_SHADOW_RECORD, MAX_LOCAL_SHADOWS,
    ResolveLocalShadows, ShadowProjection, ShadowViewMatrix, SpotUp } from "../Light/LocalShadows.js";
import { ContactShadowFragment, ContactShadowLitFragment, CONTACT_MAX_LOCAL, ResolveContactShadows } from "../Post/ContactShadows.js";
import { JitterProjection, ResolveTaa, TaaJitter, TaaNoise, TaaNoiseFragment, TAA_OUTPUT_FRAGMENT, TAA_RESOLVE_FRAGMENT, VELOCITY_CAMERA_FRAGMENT,
    VELOCITY_FRAGMENT, VelocityVertex } from "../Post/Taa.js";
import { MotionBlurTile, MOTION_BLUR_DEFAULTS, MOTION_BLUR_FIELDS, MOTION_BLUR_FRAGMENT, MOTION_BLUR_NEIGHBOR_FRAGMENT, MOTION_BLUR_TILE_X_FRAGMENT,
    MOTION_BLUR_TILE_Y_FRAGMENT, ResolveMotionBlur } from "../Post/MotionBlur.js";
import { DofLens, DOF_COMPOSITE_FRAGMENT, DOF_DEFAULTS, DOF_DILATE_FRAGMENT, DOF_FIELDS, DOF_FILL_FRAGMENT, DOF_FOCUS_FRAGMENT, DOF_GATHER_FRAGMENT, DOF_PREPARE_FRAGMENT,
    DOF_RINGS, DOF_TILE_X_FRAGMENT, DOF_TILE_Y_FRAGMENT, ResolveDof } from "../Post/DepthOfField.js";
import { BLOOM_DIRT_COMPOSITE_FRAGMENT, FLARE_COMPOSITE_FRAGMENT, FLARE_FEATURES_FRAGMENT, FLARE_PREFILTER_FRAGMENT, FLARE_MAX_LIGHTS, FLARE_SPRITES, FLARE_SPRITE_FRAGMENT,
    FLARE_SPRITE_VERTEX, LensDirtPixels, ResolveLensFlare } from "../Post/LensFlare.js";
import { OverrideFields } from "../Post/PostSettings.js";
/** @import { RenderProfilerOptions, RenderPassCounters, RenderPassStats, RenderTargetDescriptor } from "./RenderProfiler.js" */
/** @import { OutputTransform } from "../Grading/OutputTransform.js" */
/** @import { BloomSettings } from "../Post/Bloom.js" */
/** @import { AoSettings } from "../Post/Gtao.js" */
/** @import { VolumetricSettings } from "../Post/Volumetric.js" */
/** @import { SsrSettings } from "../Post/Ssr.js" */
/** @import { TaaSettings } from "../Post/Taa.js" */
/** @import { LocalShadowSettings } from "../Light/LocalShadows.js" */
/** @import { ClusteredLightingSettings, ClusterBuildStats } from "../Light/ClusteredLights.js" */
/** @import { ContactShadowSettings } from "../Post/ContactShadows.js" */
/** @import { MotionBlurSettings } from "../Post/MotionBlur.js" */
/** @import { DofSettings } from "../Post/DepthOfField.js" */
/** @import { LensFlareSettings } from "../Post/LensFlare.js" */
/** @import { EnvironmentLight, EnvironmentBake } from "../Light/EnvironmentLight.js" */
/** @import { Scene3D } from "../Scene/Scene3D.js" */

const ATTRIBUTE = Object.freeze({
    position: 0,
    normal: 1,
    uv: 2,
    tangent: 3,
    joints: 4,
    weights: 5,
    /** A mat4 attribute: locations 6 to 9, one column each. */
    instanceMatrix: 6,
    instanceColor: 10,
    /** COLOR_0 of geometries that have one (read only by GF_VERTEX_COLOR programs). */
    color: 11,
    /** AAA-10: a geometry's `wetDistances` (one float per vertex; read only by GF_WET_BAND programs). */
    wetDistance: WET_BAND_ATTRIBUTE,
});

/**
 * Program variants: GPU skinning and instancing (GLSL GF_SKINNED / GF_INSTANCED, see gf_deform),
 * and the opt-in material features of the built-in lit program: vertex colours, wind sway, alpha
 * test and water (GF_VERTEX_COLOR / GF_WIND / GF_ALPHA_TEST / GF_WATER), and the microfacet BRDF of
 * `brdf: "ggx"` (GF_PBR, see PbrVariant.js), with image-based lighting when the scene has a baked
 * EnvironmentLight (GF_IBL, see IblVariant.js), and a terrain's splat layers (GF_SPLAT, see
 * SplatVariant.js), and water that reads the scene behind it (GF_SCENE_COPY, G16: absorption and
 * refraction over a copy of the opaque pass). The shadow-casting light's opt-in filter and cascades
 * (G5 GF_SHADOW_POISSON / GF_SHADOW_PCSS, G4 GF_SHADOW_CSM, see gf_lights) apply to every lit
 * program of the frame, and G7's ambient occlusion (GF_GTAO, see Post/Gtao.js) to the opaque lit
 * meshes of the main pass while `ao` is on. AAA-04's FoliageMaterial draws GF_FOLIAGE (wind with
 * trunk, branch and leaf motion; GF_FOLIAGE_MASK when the weights come from COLOR_0), GF_GRASS for
 * the chunks of a Grass3D, and GF_ALPHA_COVERAGE when its cut-out goes to alpha-to-coverage (see
 * FoliageVariant.js). AAA-05's layered TerrainMaterial (`layered`: rules, PBR layer maps, triplanar,
 * height blend, hex tiling, detail fade) draws GF_TERRAIN_LAYERS in place of GF_SPLAT (see
 * TerrainLayerVariant.js). AAA-06's decals (GF_DECALS, see DecalVariant.js) go to the opaque lit
 * meshes of the main pass (and its SSR pre-pass) that receive a frame's decals. AAA-09's point and
 * spot light shadows (GF_LOCAL_SHADOWS, see Light/LocalShadows.js) go to every lit program of a frame
 * with a shadowed local light, and its contact shadows (GF_CONTACT_SHADOWS, see
 * Post/ContactShadows.js) to the opaque lit meshes of the main pass while `contactShadows` is on.
 * AAA-10's flowing water (a WaterMaterial with a flow map or vertex flow) draws GF_FLOW (see
 * FlowVariant.js), and a mesh whose geometry has `wetDistances` under a material with a `wetBand`
 * (a terrain along water) GF_WET_BAND (see WetBandVariant.js). A material without them draws with
 * exactly the program it drew with before.
 */
const VARIANT = Object.freeze({ skinned: 1, instanced: 2, vertexColor: 4, wind: 8, alphaTest: 16, water: 32, pbr: 64, ibl: 128, wet: 256, splat: 512, sceneCopy: 1024,
    shadowPoisson: 2048, shadowPcss: 4096, shadowCsm: 8192, gtao: 16384, foliage: 32768, foliageMask: 65536, grass: 131072, alphaCoverage: 262144,
    terrainLayers: 524288, probes: 1048576, ssr: 2097152, ssrGbuffer: 4194304, decals: 8388608, localShadows: 16777216, contact: 33554432,
    flow: 67108864, wetBand: 134217728, ripples: 268435456, clustered: 536870912, interior: 1073741824 });
const VARIANT_DEFINES = Object.freeze([
    [VARIANT.skinned, "GF_SKINNED"], [VARIANT.instanced, "GF_INSTANCED"], [VARIANT.vertexColor, "GF_VERTEX_COLOR"],
    [VARIANT.wind, "GF_WIND"], [VARIANT.alphaTest, "GF_ALPHA_TEST"], [VARIANT.water, "GF_WATER"], [VARIANT.pbr, "GF_PBR"],
    [VARIANT.ibl, "GF_IBL"], [VARIANT.wet, "GF_WET"], [VARIANT.splat, "GF_SPLAT"], [VARIANT.sceneCopy, "GF_SCENE_COPY"],
    [VARIANT.shadowPoisson, "GF_SHADOW_POISSON"], [VARIANT.shadowPcss, "GF_SHADOW_PCSS"], [VARIANT.shadowCsm, "GF_SHADOW_CSM"],
    [VARIANT.gtao, "GF_GTAO"], [VARIANT.foliage, "GF_FOLIAGE"], [VARIANT.foliageMask, "GF_FOLIAGE_MASK"], [VARIANT.grass, "GF_GRASS"],
    [VARIANT.alphaCoverage, "GF_ALPHA_COVERAGE"], [VARIANT.terrainLayers, "GF_TERRAIN_LAYERS"],
    [VARIANT.probes, "GF_PROBES"], [VARIANT.ssr, "GF_SSR"], [VARIANT.ssrGbuffer, "GF_SSR_GBUFFER"], [VARIANT.decals, "GF_DECALS"],
    [VARIANT.localShadows, "GF_LOCAL_SHADOWS"], [VARIANT.contact, "GF_CONTACT_SHADOWS"],
    [VARIANT.flow, "GF_FLOW"], [VARIANT.wetBand, "GF_WET_BAND"], [VARIANT.ripples, "GF_PUDDLE_RIPPLES"],
    [VARIANT.clustered, "GF_CLUSTERED"], [VARIANT.interior, "GF_INTERIOR"],
]);
/** Variants each program understands (others are dropped from its flags). */
const DEFORM_FLAGS = VARIANT.skinned | VARIANT.instanced;
const SHADOW_FLAGS = DEFORM_FLAGS | VARIANT.wind;
/** The frame's shadow variants (lit programs only; 0 for the default filter without cascades). */
const SHADOW_VARIANTS = VARIANT.shadowPoisson | VARIANT.shadowPcss | VARIANT.shadowCsm;
/** MF-05: NDC margin around the planar reflection's readers on screen (their waves move the lookups). */
const REFLECTION_RECT_MARGIN = 0.15;
/** MF-30: the stand-in for a frame with local shadows while the colour prewarm asks for their variants. */
const LOCAL_SHADOWS_PREWARM = Object.freeze({ prewarm: true });
/** MF-30: the material types whose colour programs are prewarmed (every lit or shader material; foliage and water were left out, and linked mid-run). */
const PREWARMED_TYPES = new Set(["standard", "shader", "foliage", "water", "toon"]);
/** MF-17: the material texture slots the draws bind (see PrepareTextures). */
const TEXTURE_SLOTS = Object.freeze(["albedoMap", "normalMap", "roughnessMap", "aoMap", "emissiveMap", "ormMap", "heightMap", "flowMap"]);
/** AAA-09: the local and contact shadow variants (lit programs only). */
const LOCAL_SHADOW_VARIANTS = VARIANT.localShadows | VARIANT.contact;
/** Flags of the G7 normal pre-pass programs (the standard vertex stage's deformation and the alpha test). */
const AO_NORMAL_FLAGS = DEFORM_FLAGS | VARIANT.wind | VARIANT.vertexColor | VARIANT.alphaTest | VARIANT.foliage | VARIANT.foliageMask | VARIANT.grass;
/** AAA-04: flags of the foliage depth programs (shadow casters: the standard vertex stage with GF_FOLIAGE). */
const FOLIAGE_DEPTH_FLAGS = DEFORM_FLAGS | VARIANT.vertexColor | VARIANT.alphaTest | VARIANT.foliage | VARIANT.foliageMask | VARIANT.grass;
/**
 * AAA-02: GF_IBL programs that never take probes or SSR (terrain splats and layers, foliage, water:
 * not mirrors, and the terrain programs already use all 16 fragment samplers WebGL2 guarantees).
 * Water takes GF_SSR its own way (WaterSsrVariant.js: it traces its own rays), not GF_IBL's.
 */
const NO_REFLECTION_FLAGS = VARIANT.splat | VARIANT.terrainLayers | VARIANT.foliage | VARIANT.water;
/** SHD-01: the variants a ShaderMaterial program understands (GF_PBR and the reflections: surface graphs with render.brdf "ggx"). */
const SHADER_MATERIAL_FLAGS = DEFORM_FLAGS | SHADOW_VARIANTS | VARIANT.gtao | LOCAL_SHADOW_VARIANTS | VARIANT.pbr | VARIANT.ibl | VARIANT.probes | VARIANT.ssr | VARIANT.clustered;
/** SHD-01: the reflection variants of a ShaderMaterial (dropped together when its fragment is not a gf_surface one). */
const SHADER_PBR_FLAGS = VARIANT.pbr | VARIANT.ibl | VARIANT.probes | VARIANT.ssr | VARIANT.ssrGbuffer;
/** AAA-07: the flags of the TAA velocity programs (the standard vertex stage's deformation, wind and the alpha test). */
const VELOCITY_FLAGS = AO_NORMAL_FLAGS;
/**
 * AAA-07: a velocity program key bit (not a VARIANT): CPU-deformed positions read their previous copy (GF_VEL_PREV_POSITION).
 * Velocity programs keep only VELOCITY_FLAGS, so these two bits never meet VARIANT.clustered and
 * VARIANT.interior (#181, the same 1 << 29 and 1 << 30) in a key.
 */
const VELOCITY_PREV_POSITION = 1 << 30;
/** AAA-10: a velocity program key bit (not a VARIANT): the fragment writes 1 + uFlowReactive in alpha (a flowing surface). */
const VELOCITY_REACTIVE = 1 << 29;
/** AAA-07: the vertex attributes of the previous instance matrix (a mat4, 12-15) or the previous CPU-deformed position (12). */
const VELOCITY_ATTRIBUTE = 12;
/** MF-29: taps of the local-shadow filters (uLocalShadowTaps; the Poisson disk's size). */
const LOCAL_SHADOW_TAPS = 16;
/** AAA-02: the flags an SSR pre-pass program keeps (its surface code; not its lighting). */
const SSR_GBUFFER_FLAGS = DEFORM_FLAGS | VARIANT.vertexColor | VARIANT.wind | VARIANT.alphaTest | VARIANT.pbr | VARIANT.wet | VARIANT.ripples
    | VARIANT.splat | VARIANT.terrainLayers | VARIANT.foliage | VARIANT.foliageMask | VARIANT.grass | VARIANT.decals;
/** MF-03: a geometry's vertex buffers, in the order the renderer keeps them (`Geometry3D.attributeVersions`). */
const GEOMETRY_ATTRIBUTES = Object.freeze(["positions", "normals", "uvs", "tangents"]);
/** `shadowFilter` -> its variant flag ("pcf3x3" is the original filter: none without cascades). */
const SHADOW_FILTER_FLAGS = Object.freeze({ pcf3x3: 0, poisson: VARIANT.shadowPoisson, pcss: VARIANT.shadowPcss });
/** The built-in programs a renderer keeps in its `<name>Shader` fields. */
const BASE_PROGRAMS = Object.freeze(["standard", "unlit", "shadow", "celestial"]);
/**
 * MF-25: the Poisson taps (PCSS blocker search and filter, Poisson) of each shadow cascade. The
 * first cascade, nearest the camera and with the smallest texels, takes all 16; the farther ones,
 * whose texels cover more ground (so a penumbra spans fewer of them) and which cover less of the
 * screen per texel, take 8: half the filter's cost there. The per-pixel rotation (and TAA when on)
 * spreads the taps; image diffs at fixed camera and time check the result.
 */
const SHADOW_CASCADE_TAPS = Object.freeze([16, 8, 8, 8]);

/**
 * What a lit program past the GPU's fragment sampler budget gives up, in this order, once its
 * absent material maps share one unit (#fitSamplerBudget): least visible first. Contact shadows
 * are a few pixels of darkening; SSR and probes leave the environment light's reflection; local
 * shadows let a point / spot light through its casters; clustered lighting falls back to the
 * 4 point + 2 spot lights per object; decals disappear; then ambient occlusion. Each drop warns once.
 */
const SAMPLER_BUDGET_DROPS = Object.freeze([
    [VARIANT.contact, "contact shadows"], [VARIANT.ssr, "screen-space reflections"], [VARIANT.probes, "reflection probes"],
    [VARIANT.localShadows, "local light shadows"], [VARIANT.clustered, "clustered lighting (4 point + 2 spot lights per object)"],
    [VARIANT.decals, "decals"], [VARIANT.gtao, "ambient occlusion"],
].map(entry => Object.freeze(entry)));
const WIND_DEFAULTS = Object.freeze({ amplitude: 0.06, frequency: 1.6, height: 1, flutter: 0.01 });

const MAX_POINT_LIGHTS = 4;
const MAX_SPOT_LIGHTS = 2;
/** Uniform names of each light slot, built once (no per-draw template strings). */
const POINT_UNIFORMS = Array.from({ length: MAX_POINT_LIGHTS }, (_, i) => Object.freeze({
    position: `uPointLightPositions[${i}]`, color: `uPointLightColors[${i}]`,
    intensity: `uPointLightIntensities[${i}]`, range: `uPointLightRanges[${i}]`,
}));
const SPOT_UNIFORMS = Array.from({ length: MAX_SPOT_LIGHTS }, (_, i) => Object.freeze({
    position: `uSpotLightPositions[${i}]`, direction: `uSpotLightDirections[${i}]`, color: `uSpotLightColors[${i}]`,
    intensity: `uSpotLightIntensities[${i}]`, range: `uSpotLightRanges[${i}]`,
    inner: `uSpotLightInnerCos[${i}]`, outer: `uSpotLightOuterCos[${i}]`,
}));
const ORIGIN = Object.freeze([0, 0, 0]);
/** SC2-09: LightAssignment fields -> the gf_lights uniform array they fill (from slot 0), its length, vec3 or float. */
const OBJECT_LIGHT_ARRAYS = Object.freeze([
    ["pointPositions", POINT_UNIFORMS[0].position, MAX_POINT_LIGHTS * 3, true], ["pointColors", POINT_UNIFORMS[0].color, MAX_POINT_LIGHTS * 3, true],
    ["pointIntensities", POINT_UNIFORMS[0].intensity, MAX_POINT_LIGHTS, false], ["pointRanges", POINT_UNIFORMS[0].range, MAX_POINT_LIGHTS, false],
    ["spotPositions", SPOT_UNIFORMS[0].position, MAX_SPOT_LIGHTS * 3, true], ["spotDirections", SPOT_UNIFORMS[0].direction, MAX_SPOT_LIGHTS * 3, true],
    ["spotColors", SPOT_UNIFORMS[0].color, MAX_SPOT_LIGHTS * 3, true], ["spotIntensities", SPOT_UNIFORMS[0].intensity, MAX_SPOT_LIGHTS, false],
    ["spotRanges", SPOT_UNIFORMS[0].range, MAX_SPOT_LIGHTS, false], ["spotInnerCos", SPOT_UNIFORMS[0].inner, MAX_SPOT_LIGHTS, false],
    ["spotOuterCos", SPOT_UNIFORMS[0].outer, MAX_SPOT_LIGHTS, false],
].map(entry => Object.freeze(entry)));
/** Phase 4: the per-slot uniform names (#bindLights) each OBJECT_LIGHT_ARRAYS entry overwrites. */
const OBJECT_LIGHT_ELEMENTS = Object.freeze(OBJECT_LIGHT_ARRAYS.map(([, uniform]) => {
    const table = uniform.startsWith("uPoint") ? POINT_UNIFORMS : SPOT_UNIFORMS;
    const key = Object.keys(table[0]).find(field => table[0][field] === uniform);
    return Object.freeze(table.map(entry => entry[key]));
}));
/**
 * SC2-09: what each program last received from a per-object light upload (the arrays of
 * #bindObjectLights), shared by the renderers of a context like the programs. An entry is dropped
 * whenever the frame-wide upload writes the program's light slots.
 * @type {WeakMap<object, {pointCount: number, spotCount: number, arrays: Float32Array[]}>}
 */
const ObjectLightUploads = new WeakMap();
/**
 * AAA-09: what each program last received as GF_LOCAL_SHADOWS slot records (per WebGL context,
 * like ObjectLightUploads): the uniforms are uploaded only when they change.
 * @type {WeakMap<object, {points: Int32Array, spots: Int32Array}>}
 */
const LocalShadowSlotUploads = new WeakMap();
/**
 * #181: the programs compiled with the GF_CLUSTERED edit (their point and spot lights come from the
 * cluster data, not from the 4 + 2 uniforms of a per-object selection).
 * @type {WeakSet<object>}
 */
const ClusteredPrograms = new WeakSet();
function SameInts(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
function CheckLightSelection(value) {
    if (!LIGHT_SELECTION_MODES.includes(value)) throw new TypeError(`WebGL3DRenderer: lightSelection must be one of ${LIGHT_SELECTION_MODES.map(mode => `"${mode}"`).join(", ")}, got ${JSON.stringify(value)}.`);
    return value;
}

/**
 * The emissive colour a lit material uploads: `emissiveColor` x `emissiveIntensity` (SC1-05). With
 * the default intensity (1) it is `emissiveColor` itself, so nothing changes for existing materials.
 */
function EmissiveRadiance(material, scratch) {
    const color = material.emissiveColor ?? ORIGIN;
    const intensity = material.emissiveIntensity ?? 1;
    if (intensity === 1) return color;
    for (let channel = 0; channel < 3; channel++) scratch[channel] = (color[channel] ?? 0) * intensity;
    return scratch;
}
const ONE3 = Object.freeze([1, 1, 1]);
const DOWN = Object.freeze([0, -1, 0]);
const AXIS_Y = Object.freeze([0, 1, 0]);
const AXIS_Z = Object.freeze([0, 0, 1]);
const WHITE4 = Object.freeze([1, 1, 1, 1]);
const UNIT_UV = Object.freeze([1, 1]);
const ZERO4 = Object.freeze([0, 0, 0, 0]);
/** Uniform prefixes of sky layers by index (no string building per frame). */
const SKY_LAYER_NAMES = Array.from({ length: 16 }, (_, index) => Object.freeze({ data: `gfSkyLayer${index}Data`, map: `gfSkyLayer${index}Map` }));
/** scene.fog.mode -> gf_fog uFogMode. */
const FOG_MODES = Object.freeze({ linear: 0, exp: 1, exp2: 2 });
/** G15: the ambient in-scattered colour of volumetric fog without a `color` or a scene fog. */
const VOLUMETRIC_FOG_COLOR = Object.freeze([0.6, 0.65, 0.7]);
/** Clip space -> texture space ([-1, 1] -> [0, 1] on x, y and z), column-major. */
const CLIP_TO_TEXTURE = Object.freeze([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);
/** G4: a directional light's cascade count, 1..MAX_SHADOW_CASCADES (1: the single fitted map). */
function ShadowCascadeCount(light) {
    const count = Math.floor(Number(light.shadowCascades ?? 1));
    return Number.isFinite(count) ? Math.min(Math.max(count, 1), MAX_SHADOW_CASCADES) : 1;
}
/** G4 "visible" fit: `value` rounded (down or up) to a step of 1/8 octave. */
function OctaveStep(value, round) {
    return Math.pow(2, round(Math.log2(value) * 8) / 8);
}
/** Texels kept around the visible part of the shadow map for the 3x3 PCF kernel. */
const SHADOW_MARGIN_TEXELS = 2;
/** The 12 edges of a frustum whose 8 corners are indexed x | y << 1 | z << 2 (NDC -1 / +1). */
const FRUSTUM_EDGES = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7]);
/**
 * Frame and pass serials shared by every renderer: per-program uniform state that is the same
 * for a whole frame (lights) or pass (camera, fog) is uploaded once per program, even when
 * renderers share programs on one WebGL context.
 */
let FrameSerial = 0;
let PassSerial = 0;
/** Full-screen triangle for post-process shaders without their own vertex stage. */
const POST_VERTEX = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
    vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    vUv = corner;
    gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;
/** AAA-05: largest side of a terrain layer array. */
const MAX_TERRAIN_LAYER_SIZE = 2048;
/** AAA-05: frames a layered terrain material's arrays outlive its last frame in a drawn scene. */
const TERRAIN_LAYER_KEEP = 300;
/**
 * AAA-05: draws a layer map into its array layer (POST_VERTEX). uMode 1 decodes sRGB (an albedo
 * map uploaded without colorSpace "srgb"), 2 encodes it back (a data map uploaded as sRGB);
 * uChannel >= 0 broadcasts the red channel (the colour mask picks the packed channel).
 */
const TERRAIN_LAYER_BLIT_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform int uMode;
uniform int uChannel;
out vec4 outColor;
vec3 decode(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 encode(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
    vec4 c = texture(uSource, vUv);
    if (uMode == 1) c.rgb = decode(c.rgb);
    else if (uMode == 2) c.rgb = encode(c.rgb);
    outColor = uChannel >= 0 ? vec4(c.r) : c;
}`;
/** Extensions that make RGBA16F colour-renderable on WebGL 2 (probed only for `hdr: true`). */
const HDR_EXTENSIONS = Object.freeze(["EXT_color_buffer_float", "EXT_color_buffer_half_float"]);
/** HDR resolve (container mode): the scene target clamped to [0, 1], texel for texel. */
const HDR_RESOLVE_FRAGMENT = `#version 300 es
precision highp float;
uniform highp sampler2D uSceneHdr;
out vec4 outColor;
void main() {
    outColor = clamp(texelFetch(uSceneHdr, ivec2(gl_FragCoord.xy), 0), 0.0, 1.0);
}`;
/** H6: the renderer-side anti-aliasing modes (`aa`); an explicit null keeps the pre-H6 behaviour of `antialias`. */
const AA_MODES = Object.freeze(["msaa", "fxaa", "none", "taa"]);
function CheckAaMode(value) {
    if (value !== null && !AA_MODES.includes(value)) throw new TypeError(`WebGL3DRenderer: aa must be null or one of ${AA_MODES.map(mode => `"${mode}"`).join(", ")}, got ${JSON.stringify(value)}.`);
    return value;
}
/** Clamped sampling with one filter for the bound 2D render-target texture. */
function SetTargetSampling(gl, filter) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}
/** Depth-only fragment stage paired with a ShaderMaterial's vertex stage in the shadow pass. */
const DEPTH_FRAGMENT = "#version 300 es\nprecision highp float;\nvoid main() {\n}";
/** Texture units free for ShaderMaterial properties (7 is the shadow map, 15 the joint palette). */
const PROPERTY_UNITS = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14];
/** Post-process property units (0 and 1 hold the scene colour and depth). */
const PLANAR_PROPERTY_UNITS = PROPERTY_UNITS.filter(unit => unit !== 8);
const POST_PROPERTY_UNITS = PROPERTY_UNITS.filter(unit => unit > 1);
/**
 * G16: the copy of the opaque pass a transparent material reads (`uSceneColor`, `uSceneDepth`).
 * The water program has no splat layers, so it uses their units; a ShaderMaterial that samples the
 * copy loses them for its own textures.
 */
const SCENE_COLOR_UNIT = 11;
const SCENE_DEPTH_UNIT = 12;
const SCENE_PROPERTY_UNITS = PROPERTY_UNITS.filter(unit => unit !== SCENE_COLOR_UNIT && unit !== SCENE_DEPTH_UNIT);
const SCENE_PLANAR_PROPERTY_UNITS = SCENE_PROPERTY_UNITS.filter(unit => unit !== 8);
/** A ShaderMaterial fragment stage that reads the scene copy. */
const SCENE_SAMPLERS = /\buScene(Color|Depth)\b/;
const JOINT_UNIT = 15;
/** GF_IBL samplers: the prefiltered specular cube and the BRDF LUT (also the precompute's units). */
const IBL_SPECULAR_UNIT = 9;
const IBL_LUT_UNIT = 10;
/** SC2-10: GF_WET's puddle mask (the lit program's units 0-15 are taken; WebGL2 has at least 32). */
const PUDDLE_UNIT = 16;
/** G7: GF_GTAO's half-resolution occlusion (the main pass's opaque lit programs). */
const GTAO_UNIT = 17;
/** AAA-02: GF_PROBES' two prefiltered probe cubes and GF_SSR's half-resolution reflections. */
const PROBE_UNITS = Object.freeze([18, 19]);
const SSR_UNIT = 20;
/** AAA-06: GF_DECALS' decal buffer (a 2D array: albedo, normal, surface). */
const DECAL_UNIT = 21;
/** AAA-06: flags of the decal pre-pass programs (as the AO normal pre-pass). */
const DECAL_PREPASS_FLAGS = AO_NORMAL_FLAGS;
/** AAA-09: GF_LOCAL_SHADOWS' depth atlas and GF_CONTACT_SHADOWS' mask. */
const LOCAL_SHADOW_UNIT = 22;
const CONTACT_UNIT = 23;
/** AAA-10: the flow map of a GF_FLOW water program. */
const FLOW_UNIT = 24;
/** #181: GF_CLUSTERED's light and cluster data (RGBA32UI), and GF_INTERIOR's room atlas. */
const CLUSTER_UNIT = 25;
const INTERIOR_UNIT = 26;
/** Water SSR over the SSR pre-pass (water without the scene copy): its depth and the colour history. */
const WATER_SSR_DEPTH_UNIT = 27;
const WATER_SSR_COLOR_UNIT = 28;
/** #181: materials that never take GF_INTERIOR (their own surface code replaces the edited lines). */
const NO_INTERIOR_FLAGS = VARIANT.foliage | VARIANT.water | VARIANT.splat | VARIANT.terrainLayers | VARIANT.flow;
/** AAA-06: programs that never read the decal buffer (foliage and water receive no decals). */
const NO_DECAL_FLAGS = VARIANT.foliage | VARIANT.water;
/** MF-04/MF-06: `#drawMesh` modes of an opaque cut-out in the colour pass: its depth pre-pass, then its colour over that depth. */
const CUTOUT_DEPTH = 1, CUTOUT_COLOUR = 2;


/**
 * Compiled programs per WebGL context, shared by every renderer drawing on it (a level change
 * keeps its canvas and context, see `Screen3D.Release`), so each program compiles once per
 * session. Maps of sources -> { shader } (or { error } for ShaderMaterials that do not compile).
 */
const ContextPrograms = new WeakMap();
/**
 * MF-13: what a renderer disposed after its context was lost deletes with: nothing (every call is
 * a no-op), so no object of the lost context reaches the restored one.
 */
const LOST_GL = new Proxy({}, { get: (target, key) => (key === "isContextLost" ? () => true : () => undefined) });

function ProgramsFor(gl) {
    let programs = ContextPrograms.get(gl);
    if (!programs) ContextPrograms.set(gl, programs = { builtin: new Map(), variants: new Map(), materials: new Map(), renderers: new Set() });
    return programs;
}

/**
 * AAA-04: `scene.wind` (`{ direction: [x, z], strength, gust, time }`, for a scene without an
 * Environment) as uWindForce: direction * strength on x/z, gust, clock (`time`, or the renderer's).
 */
function SceneWind(wind, out) {
    const [x, z] = Array.isArray(wind.direction) ? wind.direction : [1, 0];
    const length = Math.hypot(Number(x) || 0, Number(z) || 0) || 1, strength = Number(wind.strength) || 0;
    out[0] = ((Number(x) || 0) / length) * strength; out[1] = ((Number(z) || 0) / length) * strength;
    out[2] = Number(wind.gust) || 0;
    if (Number.isFinite(wind.time)) out[3] = wind.time;
    return out;
}

/** Adds the variant's #defines right after the #version line. */
function DefineVariant(source, flags) {
    if (!flags) return source;
    let defines = "";
    for (const [flag, name] of VARIANT_DEFINES) if (flags & flag) defines += `#define ${name}\n`;
    const newline = source.indexOf("\n");
    return newline < 0 ? source : source.slice(0, newline + 1) + defines + source.slice(newline + 1);
}

/**
 * True when a cached program can still be drawn with: not deleted (`Shader.Dispose`) by a tool or
 * another renderer of the same context. A deleted one would bind no program (`useProgram(null)`):
 * every uniform upload then fails with "location is not from the associated program" and the draw
 * with "no valid shader program in use". Caches treat a deleted program as missing and compile again.
 */
const Live = shader => Boolean(shader?.program);

/** The shared-cache key of a ShaderMaterial program (see `#compileMaterialProgram`). */
const MaterialProgramKey = (vertex, fragment, flags) => `${vertex}\u0000${fragment}\u0000${flags}`;

/**
 * WebGL2 renderer for `Scene3D`, including lit materials, skies and shadows.
 *
 * Meshes with a `GpuSkin` (`SkeletalAnimator` with `skinning: "gpu"`) are skinned in the vertex
 * shader and `InstancedMesh`es draw all their instances in one call; both use program variants
 * of the built-in shaders (and of ShaderMaterials built on `gfEmitVertex`). Shadow casters are
 * culled against the light's frustum.
 *
 * @param {HTMLCanvasElement|Screen3D} canvasOrScreen - Destination canvas or screen wrapper.
 * @param {Object} [options] - Renderer settings.
 * @param {number[]} [options.clearColor] - Default RGBA clear color.
 * @param {boolean} [options.antialias=true] - Without `aa`: false picks `aa: "none"` (no anti-aliasing,
 *   as before #113); true (the default) leaves FXAA. With `aa: null`: request browser multisampling
 *   (the pre-H6 behaviour). Ignored with an explicit `aa` mode.
 * @param {number} [options.pixelRatio=1] - Drawing-buffer pixels per CSS pixel (see `pixelRatio`).
 * @param {boolean} [options.hdr=false] - Opt-in HDR scene target (see `hdrActive`): the scene
 *   renders into an RGBA16F target when `EXT_color_buffer_float` (or `EXT_color_buffer_half_float`)
 *   exists, and is resolved to the output by the output transform below. Without the extension
 *   the renderer silently keeps the LDR path. Off: nothing is probed, allocated or drawn differently.
 * @param {number} [options.exposure=1] - Scene-linear multiplier applied in the HDR resolve, before
 *   the curve (see `exposure`). Needs `hdrActive`.
 * @param {OutputTransform} [options.outputTransform="none"] - Tone curve and
 *   display encode of the HDR resolve (see `outputTransform` and Grading/OutputTransform.js). "none"
 *   with exposure 1 is HDR-container mode (a clamp). Needs `hdrActive`: the LDR fallback ignores it.
 * @param {"msaa"|"fxaa"|"none"|"taa"|null} [options.aa="fxaa"] - H6 anti-aliasing (see `aa`). Left out it
 *   is "fxaa" (#113, the owner's default in AAA-GAP H6), or "none" when `antialias: false` is given;
 *   "msaa" also multisamples the HDR and post targets; "taa" (AAA-07) is temporal anti-aliasing
 *   (see `taa`); an explicit null keeps the pre-H6 behaviour of `antialias` (the canvas's
 *   multisampling; HDR and post frames single-sampled).
 * @param {boolean|Object|null} [options.taa=null] - AAA-07 TAA settings, used while `aa` is "taa"
 *   (see `taa` and Post/Taa.js).
 * @param {boolean|Object|null} [options.bloom=null] - H5 bloom (see `bloom` and Post/Bloom.js).
 * @param {boolean|Object|null} [options.ao=null] - G7 ambient occlusion (see `ao` and Post/Gtao.js).
 * @param {"auto"|"scene"} [options.lightSelection="auto"] - SC2-09 (see `lightSelection` and
 *   Light/LightAssignment.js): with more than 4 point or 2 spot lights, "auto" lights each mesh with
 *   its own most relevant 4 + 2; "scene" keeps the first 4 + 2 of the scene for every mesh. A scene
 *   within the limits draws the same either way.
 * @param {boolean|Object|null} [options.localShadows=true] - AAA-09 atlas and budget of the point /
 *   spot light shadows (see `localShadows` and Light/LocalShadows.js); only lights with `castShadow`
 *   get one. false / null: none.
 * @param {boolean|Object|null} [options.contactShadows=null] - AAA-09 screen-space contact shadows
 *   (see `contactShadows` and Post/ContactShadows.js).
 * @param {boolean|Object|null} [options.motionBlur=null] - AAA-08 per-pixel motion blur over the
 *   velocity buffer (see `motionBlur` and Post/MotionBlur.js).
 * @param {boolean|Object|null} [options.dof=null] - AAA-08 depth of field (see `dof` and Post/DepthOfField.js).
 * @param {boolean|Object|null} [options.lensFlare=null] - AAA-08 lens flare and lens dirt (see
 *   `lensFlare` and Post/LensFlare.js).
 * @param {boolean|Object|null} [options.clusteredLighting=null] - #181 clustered forward lighting:
 *   every point and spot light of a fragment's cluster, no 4 + 2 limit per mesh (see
 *   `clusteredLighting` and Light/ClusteredLights.js). Null / false: off.
 */
export class WebGL3DRenderer {
    /** HDR state when `hdr: true` was asked for ({ active, extension, reason }); null otherwise. */
    #hdr = null;
    #fragmentUnits = Infinity;
    /** Lit variant flags past the fragment sampler budget: built per material sampler mask (#variantOf). */
    #leanFlags = new Set();
    /**
     * MF-13: the WebGL context was lost (`webglcontextlost`): frames draw nothing and `readiness`
     * is not ready. A renderer does not come back by itself: its owner makes a new one on the
     * restored context (see `Level3D`, `ForgetContext`, `Options`).
     * @type {boolean}
     */
    contextLost = false;
    #onContextLost = event => {
        event?.preventDefault?.();
        this.contextLost = true;
    };

    /** The prewarm of the last frame: scene, object count and the frame's features (see #prewarmColour). */
    #prewarmed = { scene: null, count: -1, features: -1 };
    /** The velocity prewarm of the last frame: scene and object count (see #prewarmVelocity). */
    #prewarmedVelocity = { scene: null, count: -1 };
    /** The last PrepareTextures: scene, object count and decal count. */
    #preparedTextures = { scene: null, count: -1, decals: -1 };
    /** PrepareTextures' list of the scene's renderables (filled in place, MF-21). */
    #preparedObjects = [];
    /** Geometries whose vertex buffers this renderer created (`readiness.buffers`). */
    #geometryUploads = 0;
    /** The HDR resolve's output transform (see `outputTransform`). */
    #outputTransform = "none";
    /** Image-based lighting baked for an EnvironmentLight (see #bakeEnvironment), and the shared BRDF LUT. */
    #ibl = null;
    #iblLut = null;
    /** Reused by EmissiveRadiance when a material's emissiveIntensity is not 1. */
    #emissiveScratch = [0, 0, 0];
    /** The equirect Sky an HDR-data source is captured through; whether EXT_color_buffer_float exists (probed on first bake). */
    #iblDataSky = null;
    #iblFloat = null;
    /** H6: the `aa` mode (null: pre-H6 behaviour, only when asked for), and whether the canvas's context is multisampled. */
    #aa = null;
    #contextAntialias = false;
    #antialiasOption = true;
    /** H5: the bloom settings (null: off); whether its levels can be RGBA16F (probed on first use). */
    #bloom = null;
    #bloomFloat = null;
    /** G7: the ambient-occlusion settings (null: off). */
    #ao = null;
    /** G15: the renderer's volumetric-fog settings (null: the scene's `volumetric`, if any, decides). */
    #volumetric = null;
    /** SC2-09: the `lightSelection` mode. */
    #lightSelection = "auto";
    /** G14: the screen-space reflection settings (null: off). */
    #ssr = null;
    /** G12: each reflection probe's GPU state (capture and prefiltered cubes, last capture). */
    #probeStates = new WeakMap();
    /** AAA-07: the TAA settings (applied while `aa` is "taa"). */
    #taa = ResolveTaa(null);
    /** AAA-07: TAA state (jitter, the previous camera, history and velocity targets); null before the first TAA frame. */
    #taaState = null;
    /** AAA-07: true while a TAA frame draws: changed positions / instance matrices keep their previous copy when uploaded. */
    #taaRecording = false;
    /** AAA-07: each mesh's world matrix and TAA frame when last drawn, and each GPU skin's previous palette. */
    #velocityMeshes = new WeakMap();
    #velocitySkins = new WeakMap();
    /** AAA-09: the local-shadow settings (null: no local shadows) and the contact-shadow settings (null: off). */
    #localShadows = ResolveLocalShadows(true);
    #contactShadows = null;
    /** AAA-09: each shadowed light's tiles and cache (see #renderLocalShadows), and a stable id per light. */
    #localShadowStates = new WeakMap();
    #localShadowIds = new WeakMap();
    #localShadowNextId = 1;
    /** AAA-08: motion blur, depth of field and lens flare settings (null: off), and their per-frame state. */
    #motionBlur = null;
    #dof = null;
    #lensFlare = null;
    #postState = null;
    /** AAA-07: whether this TAA frame rotates the effects' noise (TAA itself runs, not only its velocity for motion blur). */
    #taaNoise = false;
    /** Frames this renderer drew (AAA-08: a velocity frame after a gap starts over). */
    #renders = 0;
    /** #181: the clustered-lighting settings (null: off) and the grid of the last pass camera. */
    #clusteredLighting = null;
    #clusters = null;

    /**
     * @param {any} canvasOrScreen - Destination canvas (HTMLCanvasElement) or Screen3D.
     * @param {WebGL3DRendererOptions} [options] - Renderer settings (see the class).
     */
    constructor(canvasOrScreen, {
        clearColor = [0.03, 0.04, 0.07, 1],
        antialias = true,
        pixelRatio = 1,
        autoResize = true,
        assets = AssetManager.instance,
        hdr = false,
        exposure = 1,
        outputTransform = "none",
        aa = undefined,
        bloom = null,
        ao = null,
        volumetric = null,
        ssr = null,
        taa = null,
        probeBudget = 6,
        lightSelection = "auto",
        localShadows = true,
        contactShadows = null,
        motionBlur = null,
        dof = null,
        lensFlare = null,
        clusteredLighting = null,
    } = {}) {
        CheckLightSelection(lightSelection);
        OutputTransformDefines(outputTransform); // throws on an unknown name, before any GL work
        // #113: FXAA by default (AAA-GAP H6); `antialias: false` without `aa` still means none.
        if (aa === undefined) aa = antialias === false ? "none" : "fxaa";
        CheckAaMode(aa);
        const bloomSettings = ResolveBloom(bloom);
        const aoSettings = ResolveAo(ao);
        const volumetricSettings = ResolveVolumetric(volumetric);
        const ssrSettings = ResolveSsr(ssr);
        const taaSettings = ResolveTaa(taa);
        const localShadowSettings = ResolveLocalShadows(localShadows);
        const contactSettings = ResolveContactShadows(contactShadows);
        const motionBlurSettings = ResolveMotionBlur(motionBlur);
        const dofSettings = ResolveDof(dof);
        const lensFlareSettings = ResolveLensFlare(lensFlare);
        const clusteredSettings = ResolveClusteredLighting(clusteredLighting);
        this.canvas = canvasOrScreen?.Canvas ?? canvasOrScreen;
        if (!this.canvas) {
            throw new Error("WebGL3DRenderer requires a canvas or Screen3D.");
        }

        // An `aa` other than "msaa" needs no multisampled canvas (asked for only when the context
        // does not exist yet; an existing context keeps its attributes).
        this.gl = this.canvas.getContext("webgl2", { antialias: aa ? aa === "msaa" : antialias });
        if (!this.gl) {
            throw new Error("GameForgeJS Render3D requires WebGL2.");
        }
        // MF-13: a lost context can come back (`webglcontextrestored`) only if the loss is handled;
        // until then nothing is drawn (`contextLost`; Level3D rebuilds its renderer on the restore).
        this.canvas.addEventListener?.("webglcontextlost", this.#onContextLost);
        this.#aa = aa ?? null;
        this.#antialiasOption = Boolean(antialias);
        if (this.#aa) this.#contextAntialias = Boolean(this.gl.getContextAttributes?.()?.antialias);
        /**
         * The frame is multisampled: with `aa: null`, the canvas (offscreen targets that replace it
         * are too, except the HDR and post targets); otherwise true for "msaa" only.
         */
        this.antialias = this.#aa ? this.#aa === "msaa" : Boolean(antialias && this.gl.getContextAttributes?.()?.antialias);
        this.#bloom = bloomSettings;
        this.#ao = aoSettings;
        this.#volumetric = volumetricSettings;
        this.#ssr = ssrSettings;
        this.#taa = taaSettings;
        this.#localShadows = localShadowSettings;
        this.#contactShadows = contactSettings;
        this.#motionBlur = motionBlurSettings;
        this.#dof = dofSettings;
        this.#lensFlare = lensFlareSettings;
        this.#clusteredLighting = clusteredSettings;
        /**
         * G12: update steps a frame may spend on `"realtime"` reflection probes, all of them together.
         * A probe update is 12 steps: its 6 cube faces drawn (the scene at the probe's resolution each),
         * then its 6 faces GGX-prefiltered; the new cube replaces the drawn one when complete (6: a
         * probe every 2 frames; 1: every 12). "once" / "onChange" captures are not budgeted.
         */
        this.probeBudget = probeBudget;
        this.#lightSelection = lightSelection;
        /**
         * SC2-09: the per-object light selection (see Light/LightAssignment.js), used in frames whose
         * scene has more than 4 point or 2 spot lights while `lightSelection` is "auto".
         * `lightAssigner.Get(mesh)` is a mesh's assignment of the last frame; `lightAssigner.stats` the frame's counters.
         */
        this.lightAssigner = new LightAssigner({ points: MAX_POINT_LIGHTS, spots: MAX_SPOT_LIGHTS });

        this.clearColor = [...clearColor];
        this.autoResize = autoResize;
        this.assets = assets;
        const programs = ProgramsFor(this.gl);
        programs.renderers.add(this);
        /** ShaderMaterial programs by stage sources: { shader } or { error } (shared per WebGL context). */
        this.materialPrograms = programs.materials;
        /** Built-in program variants by flags and sources (see VARIANT; shared per WebGL context). */
        this.variantPrograms = programs.variants;
        this.builtinPrograms = programs.builtin;
        this.subdivisionCache = new WeakMap();
        this.warnings = new Set();
        /** A ShaderMaterial of domain "post" applied to the finished frame (see SetPostProcess). */
        this.postProcess = null;
        /**
         * Drawing-buffer pixels per CSS pixel of the canvas: below 1 renders faster and softer,
         * above 1 sharper (e.g. `devicePixelRatio`). The canvas is resized to match every frame.
         */
        this.pixelRatio = pixelRatio;
        this.renderQueue = new RenderQueue3D();
        this.shadowQueue = new RenderQueue3D();
        /**
         * visible / culled / triangles / instances: main camera pass only. drawCalls: every mesh
         * draw of the frame (shadow, reflection and main passes). shadowCasters / shadowCulled:
         * the shadow pass. sky / grading: full-screen sky and colour-grading passes (0 or 1).
         */
        /** @type {RendererStats} */
        this.stats = { visible: 0, culled: 0, triangles: 0, instances: 0, drawCalls: 0, sky: 0, shadowCasters: 0, shadowCulled: 0, grading: 0 };
        this.drawCalls = 0;
        /** @type {RenderProfiler|null} The opt-in RenderProfiler (null: no profiling work at all; see EnableProfiling). */
        this.profiler = null;
        /** @type {RenderPassStats|null} Counters of the pass being drawn while pass counting is on (null otherwise). */
        this.passCounter = null;
        this.skinTextures = new WeakMap();
        this.instanceStates = new WeakMap();
        /**
         * Per-instance culling and LOD (opt-in on an InstancedMesh: `cullInstances`, `lod`): the
         * culler, the scratch stream each pass packs, the planes of the pass and what the main
         * pass drew (`instanceStats`: packed meshes' instances and triangles; `cullMs`: CPU time
         * of the frame's LOD selection and culling / packing, uploads excluded).
         */
        this.instanceCuller = new InstanceCuller();
        this.instancePack = { matrices: new Float32Array(0), colors: new Float32Array(0) };
        this.instancePlanes = { serial: -1, planes: new Float64Array(24), shadow: new Float64Array(24) };
        this.instanceStats = { meshes: 0, instances: 0, triangles: 0, cullMs: 0, counting: false };
        /**
         * Meshes with levels of detail (`Mesh.meshLod`) in the last frame, and how many of them
         * drew nothing at their size (left out of every pass). Their selection time is in `instanceStats.cullMs`.
         */
        this.meshLodStats = { meshes: 0, culled: 0 };
        /**
         * AAA-04: the frame's Grass3D selection (chunks drawn, blades in their draws, CPU ms of the
         * per-chunk LOD); `stats.grass` while the scene has grass.
         */
        this.grassStats = { fields: 0, chunks: 0, blades: 0, ms: 0 };
        this.geometryCache = new WeakMap();
        this.textureCache = new Map();
        this.shadowCache = new WeakMap();
        /** G4: the cascade texture arrays by light (see #getCascadeState). */
        this.cascadeCache = new WeakMap();
        /** Sky textures by image (panoramas, cubemap crosses) and cubemaps by their first face. */
        this.skyTextures = new WeakMap();
        this.skyCubes = new WeakMap();
        /** Sky programs by GLSL source. */
        this.skyPrograms = new Map();
        /** Sky-with-layers programs by sky GLSL, then by layer key; layer keys by Sky (see #skyLayerProgram). */
        this.skyLayerPrograms = new Map();
        this.skyLayerKeys = new WeakMap();
        /** Colour-grading LUT textures by image; the grading target (see #getGradeTarget). */
        this.lutTextures = new WeakMap();
        this.gradeTarget = null;
        /**
         * Named offscreen targets this renderer owns, by name ({ format, samples, scale, colorSpace,
         * width, height, bytes, ... }), mirrored into the context's ResourceLedger while one is
         * attached. Empty unless an opt-in path (e.g. `hdr: true`) allocates one.
         * @type {Map<string, RenderTargetDescriptor>}
         */
        this.renderTargets = new Map();
        /**
         * The HDR scene target (`hdr: true`) and its LDR intermediate for post shaders (see #getSceneHdrTarget).
         * @type {{framebuffer: any, color: any, depth: any, ownDepth: any, width: number, height: number}|null}
         */
        this.sceneHdrTarget = null;
        /** @type {{framebuffer: any, color: any, depth: any, width: number, height: number}|null} */
        this.ldrTarget = null;
        /**
         * HDR exposure: a scene-linear multiplier applied in the HDR resolve, before the output
         * transform's curve (only while `hdrActive`). `ColorGrading.exposure` stays display-referred.
         */
        this.exposure = exposure;
        this.#outputTransform = outputTransform;
        this.skyDraws = 0;
        this.ownedBuffers = new Set();
        this.ownedVertexArrays = new Set();
        this.ownedTextures = new Set();
        this.ownedFramebuffers = new Set();
        this.usedTextures = new Set();
        this.lightViewProjection = Mat4.create();
        /**
         * Per-frame state reused every frame: the scene's renderables and lights are gathered once
         * per Render (not once per pass or per draw), and the passes fill reused arrays.
         */
        this.frame = {
            serial: 0,
            objects: [], drawn: [], casters: [], shadowCasters: [], reflectable: [], reflected: [],
            ambient: null, hemisphere: null, directional: null, shadowLight: null, firstPoint: null,
            points: [], spots: [],
            /** SC2-09: every enabled point / spot light of the scene, and whether this frame assigns them per object. */
            allPoints: [], allSpots: [], perObject: false,
            /** #181: the point and spot lights in scene order, and the clustered-lighting settings of this frame (null: off). */
            localLights: [], clustered: null,
            environment: null, ibl: null,
            /** SC2-10: the scene Environment's `weather.wetness` (0 without one), for materials with `wetResponse`. */
            wetness: 0,
            /** G16: the copy of the opaque pass while the main pass draws its transparent meshes (null otherwise). */
            sceneCopy: null,
            /** G4 / G5: the shadow variants of this frame's lit programs (SHADOW_VARIANTS bits). */
            shadowFlags: 0,
            /** G7: the frame's AO while the main pass draws its opaque meshes (null otherwise). */
            gtao: null,
            /** AAA-04: the main camera (Grass3D LOD in every pass) and whether the pass draws into multisampled samples. */
            camera: null, coverage: { serial: -1, value: false },
            /** MF-04/MF-06: the opaque cut-outs whose depth the colour pass's pre-pass wrote this frame. */
            cutouts: new Set(),
            /** G12: the scene's captured reflection probes this frame draws with (null: none), and a draw's selection. */
            probes: null, probeSelection: [],
            /** G14: the frame's SSR while the main pass draws its opaque meshes (null otherwise); true while the SSR pre-pass draws. */
            ssr: null, ssrGbuffer: false,
            /** Water SSR: the frame's SSR settings while the main pass draws (opaque and transparent meshes), when water traces its own rays (null otherwise). */
            waterSsr: null,
            /** AAA-06: the frame's decal buffer while the main pass (and its SSR pre-pass) draws opaque meshes (null otherwise), and the sorted decals. */
            decals: null, decalList: [], decalReceivers: [],
            /**
             * AAA-09: the frame's local shadow records (null: none; `data` the uLocalShadowData rows,
             * `records` light -> record index), and its contact-shadow mask while the main pass draws
             * its opaque meshes (null otherwise); the shadowed light candidates and their order.
             */
            localShadows: null, contact: null, localShadowCandidates: [], localShadowEntries: [],
            /** G12: what a probe capture's face draws (RenderQueue output). */
            probeDrawn: [],
        };
        /** Scratch matrices (no Mat4 is created while rendering). */
        this.scratch = {
            model: Mat4.create(), normal: Mat4.create(), identity: Mat4.create(),
            lightView: Mat4.create(), lightProjection: Mat4.create(),
            viewProjection: Mat4.create(), inverse: Mat4.create(),
            mirror: Mat4.create(), reflectedView: Mat4.create(), reflectionMatrix: Mat4.create(),
            corners: new Float64Array(24), rect: new Float64Array(4), resolution: [0, 0],
            depthRange: { count: 0, near: Infinity, far: -Infinity },
            skyRay: new Float32Array(9), sunColor: [0, 0, 0], fogHeight: [0, 0, 1],
            windSway: new Float32Array(4), windForce: new Float32Array(4),
            /** AAA-04: FoliageMaterial and Grass3D uniforms (see #bindFoliage). */
            foliageMotion: new Float32Array(4), foliageShape: new Float32Array(4), foliageLight: new Float32Array(4),
            grassCamera: new Float32Array(4), grassInteract: new Float32Array(GRASS_INTERACTORS * 4),
            waterFlow: new Float32Array(4), waterDeep: new Float32Array(4), waterShore: new Float32Array(4),
            waterFoam: new Float32Array(4), waterState: new Float32Array(4), waterBanks: new Float32Array(2),
            waterOptics: new Float32Array(4), inverseProjection: Mat4.create(),
            flowParams: new Float32Array(4), flowFoam: new Float32Array(4), wetBand: new Float32Array(4),
            grade: new Float32Array(16), instanceClip: Mat4.create(),
            faceRay: new Float32Array(9), iblParams: new Float32Array(4),
            /** G7: the AO uniforms (see #drawGtao). */
            gtaoDepth: new Float32Array(4), gtaoUpsample: new Float32Array(4),
            /** G15: the volumetric pass's matrices and uniforms (see #drawVolumetric). */
            volumetric: {
                settings: { ...VOLUMETRIC_DEFAULTS }, viewProjection: Mat4.create(), inverse: Mat4.create(), shadow: Mat4.create(),
                inverseProjection: Mat4.create(), cascades: new Float32Array(16 * MAX_SHADOW_CASCADES), cascade: Mat4.create(),
                bias: new Float32Array(4), linear: new Float32Array(4), wind: new Float32Array(4),
                points: [], spots: [], scores: [],
                pointPosition: new Float32Array(VOLUMETRIC_MAX_POINTS * 3), pointColor: new Float32Array(VOLUMETRIC_MAX_POINTS * 3), pointRange: new Float32Array(VOLUMETRIC_MAX_POINTS),
                spotPosition: new Float32Array(VOLUMETRIC_MAX_SPOTS * 3), spotDirection: new Float32Array(VOLUMETRIC_MAX_SPOTS * 3), spotColor: new Float32Array(VOLUMETRIC_MAX_SPOTS * 3),
                spotRange: new Float32Array(VOLUMETRIC_MAX_SPOTS), spotCone: new Float32Array(VOLUMETRIC_MAX_SPOTS * 2),
            },
            /** SC2-09: a mesh's world bounding sphere (x, y, z, radius). */
            sphere: new Float64Array(4),
            /** AAA-02: SSR matrices and uniforms, probe uniforms. */
            ssr: { inverseProjection: Mat4.create(), inverseView: Mat4.create(), reproject: Mat4.create(), ray: new Float32Array(4), fade: new Float32Array(4), texel: new Float32Array(2),
                waterDepth: new Float32Array(4), waterRay: new Float32Array(4), waterMarch: new Float32Array(4) },
            /** AAA-06: the decal pass's matrices and uniforms (see #drawDecals). */
            decal: { viewProjection: Mat4.create(), inverse: Mat4.create(), box: Mat4.create(), toBox: Mat4.create(), sphere: [0, 0, 0, 0],
                axes: new Float32Array(9), color: new Float32Array(4), blend: new Float32Array(4), material: new Float32Array(4), fade: new Float32Array(4),
                uv: new Float32Array(4), scale: new Float32Array(2) },
            probe: { min: new Float32Array(6), max: new Float32Array(6), position: new Float32Array(6), params: new Float32Array(8), has: new Float32Array(2), box: { min: [0, 0, 0], max: [0, 0, 0] } },
        };
        this.reflectedCamera = { position: [0, 0, 0], projectionMatrix: null, viewMatrix: this.scratch.reflectedView };
        this.reflectionState = { texture: null, matrix: this.scratch.reflectionMatrix };
        /** G16: the scene-copy target (see #copyScene), its memo of ShaderMaterial sources, and how many copies were taken. */
        /** @type {{framebuffer: any, color: any, depth: any, width: number, height: number, format: "RGBA8"|"RGBA16F"|null}|null} */
        this.sceneCopyTarget = null;
        /** @type {WeakMap<object, {fragment: string, value: boolean}>} */
        this.sceneSamplers = new WeakMap();
        this.sceneCopies = 0;
        /**
         * H5 / H6 (opt-in): the bloom mip chain, the RGBA8 target FXAA reads, the linear sampler
         * both read through, renderbuffers of the `aa: "msaa"` twins, and the bloom levels drawn
         * by the last frame. Nothing is allocated without `bloom` or `aa`.
         */
        /** @type {{width: number, height: number, count: number, format: "RGBA8"|"RGBA16F", levels: {framebuffer: any, texture: any, width: number, height: number}[]}|null} */
        this.bloomTarget = null;
        /** @type {{framebuffer: any, color: any, width: number, height: number}|null} */
        this.fxaaTarget = null;
        this.linearSampler = null;
        this.ownedRenderbuffers = new Set();
        this.bloomLevels = 0;
        /**
         * G7 (opt-in): the half-resolution AO targets (normal pre-pass with its depth texture, raw
         * GTAO, denoised result). Nothing is allocated without `ao`.
         * @type {{width: number, height: number, prepass: any, normal: any, depth: any, raw: any, rawColor: any, result: any, resultColor: any, far?: number}|null}
         */
        this.aoTarget = null;
        /**
         * AAA-06 (opt-in): the decal targets (the receivers' pre-pass: normal + layers with a depth
         * texture; the decal buffer: an RGBA8 2D array of 3 layers). Nothing is allocated without decals.
         * @type {{width: number, height: number, prepass: any, surface: any, depth: any, framebuffer: any, buffer: any, mask?: number}|null}
         */
        this.decalTarget = null;
        /** AAA-06: the last frame's decal counts (`stats.decals`, present while the scene has decals). */
        this.decalStats = { decals: 0, visible: 0, receivers: 0, ms: 0 };
        /**
         * G15 (opt-in): the two half-resolution volumetric targets (march / vertical blur, and
         * horizontal blur). Nothing is allocated without volumetric fog.
         * @type {{width: number, height: number, format: "RGBA8"|"RGBA16F", framebuffers: any[], textures: any[]}|null}
         */
        this.volumetricTarget = null;
        /** G15: 1 when the last frame drew volumetric fog, 0 otherwise (`stats.volumetric`). */
        this.volumetricDrawn = 0;
        /**
         * G14 (opt-in): the half-resolution SSR targets (pre-pass normal + roughness with its depth
         * texture, the trace) and the previous frame's colour (half resolution, mip chain) with
         * its view-projection. Nothing is allocated without `ssr`.
         */
        this.ssrTarget = null;
        this.ssrHistory = null;
        /** G14: 1 when the last frame traced SSR, 0 otherwise (`stats.ssr`). */
        this.ssrDrawn = 0;
        /**
         * AAA-09 (opt-in, by `castShadow` on a point / spot light): the shared depth atlas of the
         * local lights' shadow maps, and the last frame's counters (`stats.localShadows`).
         * @type {{framebuffer: any, texture: any, size: number, layout: string}|null}
         */
        this.localShadowAtlas = null;
        this.localShadowStats = { lights: 0, candidates: 0, views: 0, rendered: 0, cached: 0, casters: 0, texels: 0, atlasSize: 0, ms: 0 };
        /**
         * AAA-09: the last frame's shadow records, for tools and tests (most important first): each
         * light's `type` ("spot", "point" or "contact" for a contact-shadow-only record), `position`,
         * `priority`, tile `size` (0 without a map), `tiles` ({x, y, size} in atlas texels) and
         * contact-mask `channel` (0: none).
         * @type {{type: string, position: number[], priority: number, size: number, tiles: {x: number, y: number, size: number}[], channel: number}[]}
         */
        this.localShadowLayout = [];
        /**
         * AAA-09 (opt-in, `contactShadows`): the full-resolution depth pre-pass and the mask, and the
         * last frame's counters (`stats.contactShadows`).
         * @type {{width: number, height: number, prepass: any, depth: any, framebuffer: any, mask: any}|null}
         */
        this.contactTarget = null;
        this.contactStats = { drawn: 0, casters: 0, lights: 0 };
        /** G12: the last frame's probe counters (`stats.probes`). */
        this.probeStats = { probes: 0, ready: 0, faces: 0, captures: 0, ms: 0 };
        this.shadowResult = { light: null, texture: null, matrix: this.lightViewProjection, casters: 0, culled: 0 };
        /** The fitted shadow box of the last frame (light-space width and height), for tools and tests. */
        this.shadowFit = { width: 0, height: 0, texels: 0, fitted: false };
        /** Shadow-map texels rasterized this frame: [x, y, width, height]. */
        this.shadowScissor = [0, 0, 0, 0];
        /**
         * G4: the cascades of the last frame, for tools and tests (count 0 without cascades): the
         * view-depth `splits` (count + 1, from the near plane), each cascade's bounding-sphere
         * `radius` and world size of one texel, the layer `size` and the texture array's `bytes`;
         * the `fit` and, with `"visible"`, the view-depth range the visible meshes cover.
         * @type {ShadowCascadeInfo}
         */
        this.shadowCascades = { count: 0, size: 0, bytes: 0, splits: [], radius: [0, 0, 0, 0], texelWorld: [0, 0, 0, 0], fit: "sphere", visibleDepth: [0, 0] };
        /** G4 / G5 uniforms of the frame (see gf_lights): cascade maps, scales, ends, view depth. */
        this.shadowExtState = {
            count: 1, size: 0, blend: 0.1, radius: 1.5, lightTan: 0.01,
            matrices: new Float32Array(16 * MAX_SHADOW_CASCADES), scales: new Float32Array(4 * MAX_SHADOW_CASCADES),
            ends: new Float32Array(4), viewDepth: new Float32Array(4),
            /** MF-25: Poisson taps per cascade (SHADOW_CASCADE_TAPS). */
            taps: new Float32Array(SHADOW_CASCADE_TAPS),
        };
        /** Cascade fitting scratch: double-precision matrices. */
        this.cascadeMatrices = {
            projection: Array.from({ length: MAX_SHADOW_CASCADES }, () => new Float64Array(16)),
            viewProjection: Array.from({ length: MAX_SHADOW_CASCADES }, () => new Float64Array(16)),
            inverse: new Float64Array(16), relative: new Float64Array(16),
        };
        /** Per program: the frame and pass whose shared uniforms it already holds. */
        this.programStamps = new WeakMap();
        /** Built-in variant programs by name and flags, and ShaderMaterial programs by asset (memoized lookups). */
        this.variantShaders = Object.create(null);
        this.assetPrograms = new WeakMap();

        // A project replaces any built-in shader with its own GLSL files by listing them in
        // resources.json "shaders" as <name>_vs / <name>_fs (e.g. "celestial_fs": "../shader/Celestial.fs.glsl").
        // MF-31: such an override keeps every edit point of the built-in stage (checked here, once;
        // the variants have no fallback to a lesser program).
        for (const name of OVERRIDABLE_PROGRAMS) {
            const vertex = assets?.shaders?.[`${name}_vs`] || null, fragment = assets?.shaders?.[`${name}_fs`] || null;
            if (vertex || fragment) ValidateBuiltinOverride(name, { vertex, fragment });
        }
        const source = name => {
            const { vertex, fragment } = BuiltinShaders[name];
            return [assets?.shaders?.[`${name}_vs`] || vertex, assets?.shaders?.[`${name}_fs`] || fragment].map(stage => ResolveShaderIncludes(stage));
        };

        this.builtinSources = Object.fromEntries(["standard", "unlit", "shadow", "celestial"].map(name => [name, source(name)]));
        // Keep the synchronous path for minimal GL adapters without WebGL capability enums.
        if (typeof this.gl.MAX_TEXTURE_IMAGE_UNITS === "number") {
            if (!assets?.shaders?.standard_fs && !assets?.shaders?.standard_vs) {
                const limit = this.gl.getParameter(this.gl.MAX_TEXTURE_IMAGE_UNITS);
                if (Number.isInteger(limit) && limit > 0) this.#fragmentUnits = limit;
            }
        }
        /**
         * Phase 1 (MF-01): the context's program pipeline. With KHR_parallel_shader_compile every
         * program is submitted without waiting and drawn with once linked (see ProgramPipeline).
         * @type {ProgramPipeline}
         */
        this.programPipeline = ProgramPipeline.For(this.gl);

        try {
        this.standardShader = this.#builtin(...source("standard"), "StandardShader");
        this.unlitShader = this.#builtin(...source("unlit"), "UnlitShader");
        this.shadowShader = this.#builtin(...source("shadow"), "ShadowShader");
        this.celestialShader = this.#builtin(...source("celestial"), "CelestialShader");

        this.#configureState();
        this.#createFallbackTextures();
        // HDR extensions are probed only when HDR is requested.
        if (hdr) this.#probeHdr();
        } catch (error) {
            this.Dispose();
            throw error;
        }
    }

    /**
     * Draws one scene from a supplied or scene-owned camera.
     * @param {Scene3D} scene - Scene to render.
     * @param {PerspectiveCamera} [camera] - Camera override.
     * @returns {void}
     */
    Render(scene, camera = scene?.camera) {
        if (this.#lost()) return;
        // Synchronous: every program the frame uses is linked first (blocking), as a capture needs,
        // and none is left linking afterwards.
        const pipeline = this.programPipeline;
        pipeline.Synchronous(() => this.#render(scene, camera));
        pipeline.CompleteAll();
    }

    /**
     * Game loop entry point. Never waits for a shader compile: with KHR_parallel_shader_compile the
     * programs the frame needs are submitted and the frame draws what is linked; a draw or pass
     * whose program is still linking is skipped and counted (`readiness`). Without the extension it
     * is `Render`. Returns nothing today; the loop still awaits a returned promise (the asynchronous
     * frame contract), so callers keep returning it.
     * @returns {void | Promise<void>}
     */
    RenderFrame(scene, camera = scene?.camera) {
        if (this.#lost()) return;
        const pipeline = this.programPipeline;
        if (!pipeline.deferring) return this.Render(scene, camera);
        pipeline.BeginFrame();
        this.drawCalls = 0;
        try {
            this.#render(scene, camera);
        } finally {
            pipeline.EndFrame(this.drawCalls);
        }
    }

    /**
     * Phase 1 (MF-24): what is ready to draw on this renderer's context. Programs (asked for, linked,
     * linking, failed), the last frame's skipped draws and passes, and the textures and geometry
     * buffers sent to the GPU. A load screen or an editor shows progress from it; `ready` is true
     * once a frame drew with nothing waiting and nothing is loading.
     * @returns {RendererReadiness}
     */
    get readiness() {
        const programs = this.programPipeline.readiness;
        const textures = Texture.Counters(this.gl);
        return {
            ...programs,
            textures: { loading: textures.loading, uploaded: textures.uploaded, failed: textures.failed },
            buffers: { geometries: this.#geometryUploads },
            frames: this.#renders,
            ready: this.#renders > 0 && programs.frame.complete && programs.programs.pending === 0 && textures.loading === 0 && !this.contextLost,
            contextLost: this.contextLost,
        };
    }

    /**
     * MF-17: sends to the GPU every texture the scene's renderable objects (all of them, not only
     * the visible ones) and its decals sample, so a level uploads them while its loading screen
     * covers (`Level3D`) instead of on the first draw of an object entering the view after the
     * reveal. The slots are the ones the draws bind: the material maps (`albedoMap` … `heightMap`,
     * water's `flowMap`), an interior's map, a wet material's puddle mask (while it is wet), a
     * terrain's layer maps, a ShaderMaterial's texture properties and the decals' maps. A texture
     * whose URL is still loading starts loading here (`readiness.textures.loading`). Does nothing
     * again until the scene, its object count or its decal count change. Frames never call it, so
     * `Render` and `RenderFrame` draw as before.
     * @param {import("../Scene/Scene3D.js").Scene3D} scene
     * @returns {number} Textures (and ShaderMaterial texture properties) this call asked for: sent,
     *   loading or already on the GPU (0 when nothing changed since the last call).
     */
    PrepareTextures(scene) {
        if (this.disposed || this.contextLost || !scene) return 0;
        const objects = scene.GetRenderableObjects(this.#preparedObjects), decals = scene.decals ?? [];
        const done = this.#preparedTextures;
        if (done.scene === scene && done.count === objects.length && done.decals === decals.length) return 0;
        done.scene = scene; done.count = objects.length; done.decals = decals.length;
        const gl = this.gl, seen = new Set(), wetness = scene.environment?.state?.wetness ?? 0;
        let count = 0;
        const upload = value => {
            if (!value || seen.has(value)) return;
            seen.add(value);
            const texture = this.#resolveTexture(value);
            if (!texture) return;
            texture.EnsureGPU(gl, null);
            count++;
        };
        for (const mesh of objects) {
            const material = mesh.material;
            if (!material || seen.has(material)) continue;
            seen.add(material);
            if (material.type === "shader") {
                for (const property of material.asset?.properties ?? []) {
                    if (property.type === "texture") { this.#propertyTexture(material.values.get(property.name), material); count++; }
                }
                continue;
            }
            for (const slot of TEXTURE_SLOTS) upload(material[slot]);
            upload(material.interior?.map);
            // As #drawMesh decides GF_WET: the mask is drawn only while the material is wet.
            if (material.puddleMask && SurfaceWetness(material, wetness) > 0 && !material.surface && !material.isFoliageMaterial) upload(material.puddleMask);
            for (const layer of material.splatLayers ?? []) {
                upload(layer?.map);
                for (const map of Object.values(layer?.maps ?? {})) upload(map);
            }
        }
        for (const decal of decals) {
            upload(decal.albedoMap); upload(decal.normalMap); upload(decal.ormMap);
        }
        return count;
    }

    #render(scene, camera) {
        if (this.disposed) throw new Error("Cannot render with a disposed renderer.");
        if (!scene) throw new Error("WebGL3DRenderer.Render requires a Scene3D.");
        if (!camera) throw new Error("WebGL3DRenderer.Render requires a PerspectiveCamera.");

        if (this.autoResize) this.#resize();
        this.#checkBasePrograms();
        camera.UpdateProjection(this.canvas.width / Math.max(1, this.canvas.height));
        camera.UpdateView();
        const profiler = this.profiler;
        if (profiler) { profiler.BeginFrame(); profiler.BeginCpu("render"); profiler.BeginCpu("scene"); }
        this.drawCalls = 0;
        this.frame.sceneCopy = null;
        this.#renders++;
        this.#beginFrame(scene);
        // AAA-07 (opt-in): a TAA frame (falls back to FXAA without a renderable RGBA16F). From here
        // on, uploads of changed positions and instance matrices keep their previous copy.
        const taa = this.#aa === "taa" && this.#bloomCanFloat() ? this.#taa : null;
        // AAA-08 (opt-in): motion blur (the camera's override over the renderer's settings) needs
        // the TAA velocity: without TAA the same previous-frame state is kept for it alone.
        const motionBlur = this.#frameMotionBlur(camera);
        if (taa || motionBlur) this.#beginTaa(scene, camera, Boolean(taa));
        // Image-based lighting (opt-in): baked on first use, then the GF_IBL variant of ggx materials.
        // Phase 1: a pass whose programs are still linking is skipped (ProgramPipeline.Ready counts
        // it). When it is one the lit programs read (IBL, AO, decals, contact shadows, SSR), the
        // meshes wait too: asked for without it, they would compile variants thrown away a few
        // frames later.
        const pipeline = this.programPipeline;
        let deferred = pipeline.frame.deferredPasses;
        this.frame.ibl = this.frame.environment ? this.#environmentLighting(this.frame.environment, scene) : null;
        let featuresWaiting = pipeline.frame.deferredPasses > deferred;

        // Per-instance LOD (opt-in): one level per instance for the main camera, for every pass.
        const instanceStats = this.instanceStats;
        instanceStats.meshes = instanceStats.instances = instanceStats.triangles = instanceStats.cullMs = 0;
        this.frame.camera = camera;
        this.#selectInstanceLods(this.frame.objects, camera);
        // The main view is culled first (CPU only): what it sees bounds the shadow map.
        const objects = this.renderQueue.Build(this.frame.objects, camera, this.frame.drawn, performance.now());
        const culled = this.renderQueue.culled;
        // AAA-05: the layer texture arrays of layered terrains, built (once, and when a map loads)
        // before any pass draws. Without a layered TerrainMaterial this is a property read per mesh.
        this.#prepareTerrainLayers(this.frame.objects);
        if (profiler) this.#beginPass(profiler, "shadow", this.frame.shadowLight, "scene");
        // MF-04/MF-09: the clip fits of new cut-out shadow casters, before the shadow pass draws them.
        if (this.frame.shadowLight) this.#prepareCutoutClips(this.frame.objects);
        const shadowState = this.#renderShadowPass(scene, camera, this.renderQueue.visibleBounds);
        // AAA-09 (opt-in, `castShadow` on point / spot lights): the local lights' shadow tiles that
        // are not still valid in the atlas; then every lit program of the frame reads them. Contact
        // shadows (opt-in) decide here which local lights get a mask channel.
        const contact = this.#contactShadows?.enabled && this.#contactShadows.intensity > 0 ? this.#contactShadows : null;
        const localShadows = this.#localShadows?.enabled && (this.frame.allPoints.length || this.frame.allSpots.length) ? this.#localShadows : null;
        if (profiler) this.#beginPass(profiler, "localShadows", Boolean(localShadows), "shadow");
        this.frame.localShadows = localShadows ? this.#renderLocalShadows(localShadows, contact, scene, camera) : null;
        // G12 (opt-in): the scene's reflection probes that need a capture (first use, Invalidate,
        // a change, or a realtime probe's share of the budget) are drawn now, with the frame's
        // shadow map. Without probes (or an EnvironmentLight to blend them over) nothing runs.
        const probes = this.frame.ibl && scene.reflectionProbes?.length ? scene.reflectionProbes : null;
        if (profiler) this.#beginPass(profiler, "probes", Boolean(probes), "localShadows");
        this.frame.probes = probes ? this.#updateProbes(probes, scene, shadowState) : null;
        // MF-05: the planar reflection is drawn only when a mesh of this view reads it.
        const reflection = this.#reflectionWanted(scene, camera, objects);
        if (profiler) this.#beginPass(profiler, "reflection", reflection, "probes");
        if (reflection && !featuresWaiting) this.#renderReflection(scene, camera, shadowState);
        else this.activeReflection = null;
        deferred = pipeline.frame.deferredPasses;
        // AAA-07: the main view (and its AO / SSR pre-passes) draws with this frame's sub-pixel jitter.
        if (taa) this.#jitterTaa(taa, camera);
        // G7 (opt-in): ambient occlusion of the opaque meshes, at half resolution, before the colour
        // pass (which reads it in its opaque lit programs). Without `ao` nothing runs.
        const ao = this.#ao?.enabled && this.#ao.intensity > 0 ? this.#ao : null;
        if (profiler) this.#beginPass(profiler, "ao", Boolean(ao), "reflection");
        const gtao = ao ? this.#drawGtao(ao, scene, camera, objects) : null;
        // AAA-06 (opt-in): the scene's decals into the decal buffer (a pre-pass of the receiving
        // meshes, then one box per visible decal), read before lighting by the opaque lit programs of
        // the SSR pre-pass and the colour pass. Without decals nothing runs.
        const decalList = scene.decals?.length ? SortDecals(scene.decals, this.frame.decalList) : null;
        if (profiler) this.#beginPass(profiler, "decals", Boolean(decalList?.length), "ao");
        this.frame.decals = decalList?.length ? this.#drawDecals(decalList, scene, camera, objects) : null;
        if (!decalList?.length) this.decalStats.decals = this.decalStats.visible = this.decalStats.receivers = 0;
        // AAA-09 (opt-in): contact shadows of the opaque meshes (a full-resolution depth pre-pass and
        // the mask), read by the opaque lit programs of the colour pass. Without them nothing runs.
        if (profiler) this.#beginPass(profiler, "contact", Boolean(contact), "decals");
        const contactMask = contact ? this.#drawContactShadows(contact, scene, camera, objects) : null;
        if (!contactMask) this.contactStats.drawn = this.contactStats.casters = this.contactStats.lights = 0;
        // G14 (opt-in): screen-space reflections of this view over the previous frame's colour (a
        // half-resolution pre-pass and trace), read by the opaque GF_IBL programs of the colour pass.
        const ssr = this.#ssr?.enabled && this.frame.ibl ? this.#ssr : null;
        if (profiler) this.#beginPass(profiler, "ssr", Boolean(ssr && this.ssrHistory?.valid), "contact");
        const ssrTrace = ssr ? this.#drawSsr(ssr, scene, camera, objects, shadowState) : null;
        if (!ssr) {
            this.ssrDrawn = 0;
            if (this.ssrHistory) this.ssrHistory.valid = false;
        }
        featuresWaiting ||= pipeline.frame.deferredPasses > deferred;
        if (profiler) this.#beginPass(profiler, "color", true, "ssr");
        const post = this.postProcess;
        // HDR (opt-in): the scene renders into an RGBA16F target, resolved below (null: the LDR path).
        // transform: the resolve's output transform, null in container mode (the plain clamp).
        const transform = this.#hdr?.active ? this.#activeTransform() : null;
        const hdrTarget = this.#hdr?.active ? this.#getSceneHdrTarget(transform) : null;
        const postTarget = post ? (hdrTarget ? this.#getLdrTarget(hdrTarget) : this.#getPostTarget()) : null;
        // Colour grading (opt-in): the frame goes to an offscreen target, graded onto the canvas.
        const grading = scene.grading?.isColorGrading && scene.grading.enabled !== false ? scene.grading : null;
        // With an output transform and no post shader, tone map and grading are one pass from the
        // HDR target to the canvas (no grade target). Otherwise grading runs as before, after it.
        const fused = Boolean(hdrTarget && grading && !post && transform);
        const gradeTarget = grading && !fused ? this.#getGradeTarget(!post && !hdrTarget) : null;
        const opaqueCount = this.renderQueue.opaqueCount;
        // G16 (opt-in): a transparent mesh that reads the scene behind it (WaterMaterial absorption
        // or refraction, a ShaderMaterial sampling uSceneColor / uSceneDepth) gets a copy of the
        // opaque pass, colour and depth, taken before the transparent meshes. The canvas depth
        // cannot be read back, so such a frame drawn straight to the canvas is drawn offscreen and
        // shown at the end. Without such a mesh none of this runs: the frame is the same as before.
        const copyScene = this.#readsScene(objects, opaqueCount);
        // H5 / H6 (opt-in): bloom over the scene colour and the explicit anti-aliasing mode. With
        // `aa: "msaa"` the HDR and post scene targets get a multisampled twin the main pass draws
        // into (resolved after it); without `aa` they stay single-sampled, as before.
        const bloom = this.#bloom?.enabled ? this.#bloom : null;
        // G15 (opt-in): volumetric fog over the opaque pass (the renderer's settings, else the
        // scene's, e.g. from its Environment). It reads the main pass's depth, so it needs a target.
        const volumetric = this.#frameVolumetric(scene);
        // AAA-08 (opt-in): depth of field (with the camera's override) and lens flare.
        const dof = this.#frameDof(camera);
        const lensFlare = this.#lensFlare?.enabled ? this.#lensFlare : null;
        // AAA-07: "taa" without a renderable RGBA16F draws as "fxaa".
        const aa = this.#aa === "taa" && !taa ? "fxaa" : this.#aa;
        const fxaa = aa === "fxaa";
        // The texture target the main pass draws into (HDR, or the LDR post target), if any.
        const sceneTarget = hdrTarget ?? postTarget ?? null;
        if (sceneTarget && aa) this.#syncMsaa(sceneTarget, hdrTarget ? "RGBA16F" : "RGBA8", hdrTarget ? "sceneHdrMsaa" : "postMsaa");
        let mainFramebuffer = sceneTarget ? sceneTarget.msaa?.framebuffer ?? sceneTarget.framebuffer : gradeTarget?.framebuffer ?? null;
        // A frame that would be drawn straight to the canvas is drawn offscreen and shown at the
        // end when something reads it (G16 its depth, bloom or FXAA its colour) or when an explicit
        // `aa` differs from the canvas's own multisampling.
        const offscreen = mainFramebuffer === null && (copyScene || Boolean(bloom) || fxaa || Boolean(volumetric) || Boolean(ssr) || Boolean(taa)
            || Boolean(motionBlur) || Boolean(dof) || Boolean(lensFlare) || (aa === "msaa" && !this.#contextAntialias) || (aa === "none" && this.#contextAntialias));
        const present = offscreen ? this.#getGradeTarget(true) : null;
        if (present) mainFramebuffer = present.framebuffer;
        // FXAA is the last pass, to the canvas: what would have written the canvas writes its
        // RGBA8 input instead (an offscreen frame is read by FXAA directly).
        const fxaaTarget = fxaa && !present ? this.#getFxaaTarget() : null;
        const output = fxaaTarget?.framebuffer ?? null;
        this.#beginMainPass(scene.backgroundColor ?? this.clearColor, mainFramebuffer);
        this.skyDraws = 0;

        let triangles = 0, instances = 0;
        for (const mesh of objects) {
            if (mesh.isInstancedMesh && (mesh.cullInstances || mesh.lod)) continue; // counted as drawn, below
            const geometry = this.#meshGeometry(mesh); // subdivided when the mesh or its shader asks for it
            const copies = mesh.isInstancedMesh ? mesh.count : 1;
            triangles += (geometry.indices?.length ?? geometry.vertexCount) / 3 * copies;
            if (mesh.isInstancedMesh) instances += copies;
        }
        FrameStats.global.Observe("meshes", objects.length, this);
        this.passSerial = ++PassSerial;
        // Opaque meshes, then the sky (only where nothing was drawn), then transparent meshes.
        instanceStats.counting = true;
        this.frame.gtao = gtao;
        this.frame.ssr = ssrTrace;
        // Water SSR: water traces its own rays while the frame traces SSR (opaque and transparent water alike).
        this.frame.waterSsr = ssrTrace && ssr.waterSteps > 0 ? ssr : null;
        this.frame.contact = contactMask;
        this.volumetricDrawn = 0;
        // Phase 1 (MF-02): the colour programs of every object of the scene (not only the visible
        // ones) are asked for before the first draw, so a camera cut never waits for one.
        if (pipeline.deferring && !featuresWaiting) this.#prewarmColour(scene, camera, shadowState);
        // MF-30: the velocity programs of every mesh that can move, before any of them does.
        if (pipeline.deferring && (taa || motionBlur)) this.#prewarmVelocity(scene);
        // MF-04/MF-06: the opaque cut-outs write their depth first, through their own lit program
        // stopped right after its alpha decision; their colour then draws with depth EQUAL, so each
        // pixel is shaded once, by the fragment in front, with the very same decision and lighting.
        const cutouts = this.frame.cutouts;
        cutouts.clear();
        if (!featuresWaiting) {
            for (let index = 0; index < opaqueCount; index++) if (this.#drawMesh(objects[index], scene, camera, shadowState, false, CUTOUT_DEPTH)) cutouts.add(objects[index]);
        }
        for (let index = 0; index < objects.length; index++) {
            if (index === opaqueCount) {
                this.frame.gtao = null;
                this.frame.contact = null;
                this.frame.ssr = null;
                this.frame.decals = null;
                this.#drawSky(scene, camera);
                if (volumetric) this.#volumetricPass(volumetric, scene, camera, mainFramebuffer, Boolean(hdrTarget), shadowState);
                if (copyScene) this.#copyScene(mainFramebuffer, Boolean(hdrTarget));
            }
            if (!featuresWaiting) this.#drawMesh(objects[index], scene, camera, shadowState, false, cutouts.has(objects[index]) ? CUTOUT_COLOUR : 0);
        }
        cutouts.clear();
        instanceStats.counting = false;
        triangles += instanceStats.triangles; instances += instanceStats.instances;
        this.frame.gtao = null;
        this.frame.contact = null;
        this.frame.ssr = null;
        this.frame.waterSsr = null;
        this.frame.decals = null;
        if (opaqueCount >= objects.length) {
            this.#drawSky(scene, camera);
            if (volumetric) this.#volumetricPass(volumetric, scene, camera, mainFramebuffer, Boolean(hdrTarget), shadowState);
        }
        this.frame.sceneCopy = null;
        if (sceneTarget?.msaa) this.#resolveMsaa(sceneTarget);
        // AAA-07: the TAA resolve in the scene's colour space (scene-linear in HDR): before SSR's
        // history, bloom, the tone map, post and grading. Then the projection loses its jitter.
        if (profiler) this.#beginPass(profiler, "taa", Boolean(taa), "color");
        // AAA-08: the frame's depth (a copy), once, for TAA, depth of field, motion blur and sprite flares.
        let depthCopy = null;
        if (taa) {
            depthCopy = this.#drawTaa(taa, scene, camera, objects, opaqueCount, mainFramebuffer, sceneTarget ?? gradeTarget ?? present, Boolean(hdrTarget));
            this.#endTaa(camera);
        }
        // AAA-08: the velocity for motion blur alone (no jitter, no resolve).
        let velocity = taa && depthCopy ? this.#taaState.velocity.texture : null;
        if (motionBlur && !taa) {
            depthCopy = this.#drawVelocity(scene, camera, objects, opaqueCount, mainFramebuffer, Boolean(hdrTarget));
            velocity = depthCopy ? this.#taaState.velocity.texture : null;
            this.#endTaa(camera);
        }
        // G14: this frame's colour (before bloom and the tone map) for the next frame's reflections.
        if (ssr) {
            const target = sceneTarget ?? gradeTarget ?? present;
            if (target !== sceneTarget) this.#resolveGradeTarget(target);
            this.#copySsrHistory(target === sceneTarget ? target.framebuffer : target.resolveFramebuffer, Boolean(hdrTarget), camera);
        }
        // AAA-08: depth of field, then motion blur, in the scene's colour space (scene-linear in HDR).
        const effectTarget = sceneTarget ?? gradeTarget ?? present;
        const effectOutput = effectTarget === sceneTarget ? effectTarget?.framebuffer : effectTarget?.resolveFramebuffer;
        if ((dof || motionBlur || lensFlare?.sprites) && effectTarget) {
            if (effectTarget !== sceneTarget) this.#resolveGradeTarget(effectTarget);
            depthCopy ??= this.#copyScene(mainFramebuffer, Boolean(hdrTarget), true);
        }
        if (profiler) this.#beginPass(profiler, "dof", Boolean(dof), "taa");
        const dofDrawn = dof && effectTarget ? this.#drawDof(dof, effectTarget, effectOutput, depthCopy.depth, camera, Boolean(hdrTarget)) : false;
        if (profiler) this.#beginPass(profiler, "motionBlur", Boolean(motionBlur && velocity), "dof");
        const motionBlurDrawn = motionBlur && velocity && effectTarget ? this.#drawMotionBlur(motionBlur, effectTarget, effectOutput, velocity, depthCopy.depth, Boolean(hdrTarget)) : false;
        // H5: bloom in the scene's colour space (scene-linear in HDR), before the output transform.
        if (profiler) this.#beginPass(profiler, "bloom", Boolean(bloom), "motionBlur");
        if (bloom) {
            const target = sceneTarget ?? gradeTarget ?? present;
            if (target !== sceneTarget) this.#resolveGradeTarget(target);
            this.#drawBloom(bloom, target.color, target === sceneTarget ? target.framebuffer : target.resolveFramebuffer, Boolean(hdrTarget), hdrTarget && transform ? this.exposure : 1,
                lensFlare && lensFlare.dirt > 0 ? lensFlare : null);
        }
        // AAA-08: lens flare (screen-space ghosts and halo, sprite flares) after bloom.
        if (profiler) this.#beginPass(profiler, "lensFlare", Boolean(lensFlare), "bloom");
        const flareDrawn = lensFlare && effectTarget ? this.#drawLensFlare(lensFlare, effectTarget, effectOutput, depthCopy?.depth ?? null, scene, camera, Boolean(hdrTarget),
            hdrTarget && transform ? this.exposure : 1) : null;
        // The HDR resolve is a full-screen pass: it is counted and GPU-timed in the `post` scope.
        // The fused pass is counted and timed in the `grading` scope (the G16 offscreen frame's
        // copy to the canvas is counted in `post`).
        if (profiler) this.#beginPass(profiler, "post", Boolean(postTarget || (hdrTarget && !fused) || (present && !fxaa)), "lensFlare");
        if (present && !fxaa) this.#presentTarget(present, output);
        if (hdrTarget && !fused) this.#resolveHdr(hdrTarget, postTarget?.framebuffer ?? gradeTarget?.resolveFramebuffer ?? output, transform);
        if (postTarget) this.#drawPostProcess(post, postTarget, camera, gradeTarget?.resolveFramebuffer ?? output);
        if (profiler) this.#beginPass(profiler, "grading", Boolean(gradeTarget || fused), "post");
        if (fused) this.#drawToneMappedGrading(grading, hdrTarget, transform, output);
        else if (gradeTarget) this.#drawGrading(grading, gradeTarget, output);
        // H6: FXAA over the finished display-referred frame, to the canvas.
        if (profiler) this.#beginPass(profiler, "aa", fxaa, "grading");
        if (fxaa) this.#drawFxaa(present ?? fxaaTarget);
        const stats = this.stats;
        stats.grading = gradeTarget || fused ? 1 : 0;
        stats.visible = objects.length; stats.culled = culled; stats.triangles = triangles; stats.instances = instances;
        stats.drawCalls = this.drawCalls; stats.sky = this.skyDraws; stats.shadowCasters = shadowState.casters ?? 0; stats.shadowCulled = shadowState.culled ?? 0;
        if (this.meshLodStats.meshes) stats.lod = { ...this.meshLodStats };
        else if (stats.lod !== undefined) delete stats.lod;
        if (this.#bloom) stats.bloom = bloom ? this.bloomLevels : 0;
        if (this.#ao) stats.ao = gtao ? 1 : 0;
        // AAA-02: present while the renderer has SSR settings / the scene has reflection probes.
        if (this.#ssr) stats.ssr = this.ssrDrawn;
        else if (stats.ssr !== undefined) delete stats.ssr;
        if (scene.reflectionProbes?.length) stats.probes = { ...this.probeStats };
        else if (stats.probes !== undefined) delete stats.probes;
        // AAA-09: present while the scene has a shadowed local light / while contact shadows are set.
        if (this.frame.localShadowCandidates.length) stats.localShadows = { ...this.localShadowStats };
        else if (stats.localShadows !== undefined) delete stats.localShadows;
        // #181: present while clustered lighting drew this frame (the main camera's grid, and the builds of every pass).
        if (this.frame.clustered && this.#clusters?.frame === this.frame.serial) stats.clusteredLighting = { ...this.#clusters.main, builds: this.#clusters.builds };
        else if (stats.clusteredLighting !== undefined) delete stats.clusteredLighting;
        if (this.#contactShadows) stats.contactShadows = { ...this.contactStats };
        else if (stats.contactShadows !== undefined) delete stats.contactShadows;
        // AAA-06: present while the scene has decals.
        if (scene.decals?.length) stats.decals = { ...this.decalStats };
        else if (stats.decals !== undefined) delete stats.decals;
        // G15: present while the renderer or the scene has volumetric settings.
        if (this.#volumetric || scene.volumetric) stats.volumetric = this.volumetricDrawn;
        else if (stats.volumetric !== undefined) delete stats.volumetric;
        if (aa) stats.aa = aa;
        // AAA-07: present while `aa` is "taa".
        if (this.#aa === "taa") {
            const state = this.#taaState;
            stats.taa = { active: Boolean(taa), reset: Boolean(taa && state?.reset), moving: taa ? state?.moving ?? 0 : 0, jitter: taa && state ? [...state.jitter] : [0, 0] };
        } else if (stats.taa !== undefined) delete stats.taa;
        // AAA-08: present while the effect is set.
        if (this.#motionBlur || camera.motionBlur) stats.motionBlur = motionBlurDrawn ? 1 : 0;
        else if (stats.motionBlur !== undefined) delete stats.motionBlur;
        if (this.#dof || camera.dof) stats.dof = { drawn: dofDrawn ? 1 : 0, focus: dofDrawn ? this.#postState.dofFocus : 0, focalLength: dofDrawn ? this.#postState.dofFocalLength : 0 };
        else if (stats.dof !== undefined) delete stats.dof;
        if (this.#lensFlare) stats.lensFlare = { drawn: flareDrawn ? 1 : 0, sprites: flareDrawn?.sprites ?? 0 };
        else if (stats.lensFlare !== undefined) delete stats.lensFlare;
        // AAA-04: present only in frames with grass.
        if (this.grassStats.fields) stats.grass = { ...this.grassStats };
        else if (stats.grass) delete stats.grass;
        // SC2-09: present only in frames that assigned lights per mesh.
        if (this.frame.perObject) {
            const assigned = this.lightAssigner.stats;
            const lights = stats.lights ??= { points: 0, spots: 0, objects: 0, changes: 0, maxPoints: 0, maxSpots: 0, ms: 0 };
            lights.points = this.frame.allPoints.length; lights.spots = this.frame.allSpots.length;
            lights.objects = assigned.objects; lights.changes = assigned.changes;
            lights.maxPoints = assigned.maxPoints; lights.maxSpots = assigned.maxSpots; lights.ms = assigned.ms;
        } else if (stats.lights) delete stats.lights;
        if (profiler) {
            this.#endPass(profiler, "aa");
            profiler.EndCpu("render");
            profiler.EndFrame();
        }
    }

    /**
     * Read-only: true when the scene renders into the RGBA16F HDR target. False by default, and
     * when `hdr: true` was asked for but the GPU cannot render to half floats (the LDR path then
     * draws, silently; `stats.hdr` is "unavailable").
     * @returns {boolean}
     */
    get hdrActive() {
        return this.#hdr?.active === true;
    }

    /**
     * Read-only: the HDR state when `hdr: true` was asked for, null otherwise (a copy):
     * `{ active, extension, reason }`. `reason` says why the renderer fell back to LDR
     * ("no-extension", or on the first frame "resolve-program" / "incomplete-framebuffer"); null while active.
     * @returns {{active: boolean, extension: string|null, reason: string|null}|null}
     */
    get hdrStatus() {
        return this.#hdr ? { ...this.#hdr } : null;
    }

    /**
     * The HDR resolve's tone curve and display encode: "none" (a clamp; with `exposure` 1 this is
     * HDR-container mode, byte-identical to `hdr: true` without the option), "aces-fit-gamma22"
     * (the #49 pilot's ACES fit and pow 1/2.2), "aces-fit-srgb" (the same curve, exact sRGB
     * OETF), or (#181) curves that keep saturated colour: "agx-srgb" / "agx-punchy-srgb" (AgX, the
     * punchy look) and "pbr-neutral-srgb" (Khronos PBR Neutral), all three with the sRGB OETF. See
     * Grading/OutputTransform.js. Applied only while `hdrActive`; the LDR fallback draws without it.
     * @returns {OutputTransform}
     */
    get outputTransform() {
        return /** @type {OutputTransform} */ (this.#outputTransform);
    }

    set outputTransform(value) {
        OutputTransformDefines(value);
        this.#outputTransform = value;
    }

    /**
     * H6: the anti-aliasing mode: "fxaa" by default (#113; "none" for `antialias: false` without
     * `aa`), or null, only when set, for the pre-H6 behaviour of `antialias` (the canvas's
     * multisampling; HDR and post frames single-sampled). Writable; read every frame.
     * - "msaa": every main-pass target is multisampled (4×): the canvas, or the HDR / post / grade
     *   targets (resolved after the main pass), so `post` and `hdr` frames keep their AA. On a
     *   context created without antialias the frame is drawn into a multisampled offscreen target.
     * - "fxaa": single-sampled scene, FXAA 3.11 over the finished LDR frame as the last pass.
     * - "none": single-sampled everywhere (an antialiased canvas is bypassed with an offscreen frame).
     * - "taa" (AAA-07): temporal anti-aliasing, single-sampled with a sub-pixel jitter, resolved
     *   into a history before bloom and the tone map (see `taa`); it replaces FXAA and MSAA. Without
     *   `EXT_color_buffer_float` (RGBA16F history) the frame falls back to FXAA (`stats.aa`).
     * @returns {AntiAliasMode|null}
     */
    get aa() {
        return /** @type {AntiAliasMode|null} */ (this.#aa);
    }

    /** @param {AntiAliasMode|null} value */
    set aa(value) {
        value = CheckAaMode(value ?? null);
        if (value === this.#aa) return;
        if (value && this.#aa === null) this.#contextAntialias = Boolean(this.gl.getContextAttributes?.()?.antialias);
        this.antialias = value ? value === "msaa" : Boolean(this.#antialiasOption && this.#contextAntialias);
        this.#aa = value;
    }

    /**
     * AAA-07: the TAA settings (`{ blend, motionBlend, sharpness, samples, effects }`, read every
     * frame, so they can be changed in place), applied while `aa` is "taa". Set `true` / null for
     * the defaults or an object to override them. See Post/Taa.js.
     * @returns {TaaSettings}
     */
    get taa() {
        return this.#taa;
    }

    /** @param {boolean|Partial<TaaSettings>|null} value */
    set taa(value) {
        this.#taa = ResolveTaa(value);
    }

    /**
     * AAA-07: drops the TAA history (a camera cut): the next frame starts again from itself. The
     * history also restarts by itself when the camera object, the size or the HDR state changes.
     * @returns {void}
     */
    ResetTaaHistory() {
        if (this.#taaState) this.#taaState.valid = false;
    }

    /**
     * SC2-09: how meshes get their point and spot lights when the scene has more than gf_lights'
     * 4 point / 2 spot slots. "auto" (default): each drawn mesh its own most relevant 4 + 2 (see
     * `lightAssigner` and Light/LightAssignment.js); "scene": the first 4 + 2 of the scene, for
     * every mesh (the behaviour before SC2-09). Scenes within the limits draw the same either way.
     * @returns {"auto"|"scene"}
     */
    get lightSelection() {
        return /** @type {"auto"|"scene"} */ (this.#lightSelection);
    }

    /** @param {"auto"|"scene"} value */
    set lightSelection(value) {
        this.#lightSelection = CheckLightSelection(value);
    }

    /**
     * H5: the bloom settings (`{ enabled, threshold, knee, intensity, radius, levels }`, read every
     * frame, so they can be changed in place), or null when off. Set `true` for the defaults, an
     * object to override them, or `false` / null to turn bloom off. See Post/Bloom.js.
     * @returns {BloomSettings|null}
     */
    get bloom() {
        return this.#bloom;
    }

    /** @param {boolean|Partial<BloomSettings>|null} value */
    set bloom(value) {
        this.#bloom = ResolveBloom(value);
    }

    /**
     * G7: the ambient-occlusion settings (`{ enabled, intensity, radius, falloff, quality }`, read
     * every frame, so they can be changed in place), or null when off. Set `true` for the defaults,
     * an object to override them, or `false` / null to turn it off. GTAO at half resolution over a
     * normal pre-pass of the opaque meshes; it darkens only the ambient, hemisphere and image-based
     * light of opaque lit materials (direct light is not occluded). See Post/Gtao.js.
     * @returns {AoSettings|null}
     */
    get ao() {
        return this.#ao;
    }

    /** @param {boolean|Partial<AoSettings>|null} value */
    set ao(value) {
        this.#ao = ResolveAo(value);
    }

    /**
     * G15: the renderer's volumetric-fog settings (`{ enabled, density, heightDensity, height,
     * heightFalloff, anisotropy, lightScattering, color, noise, noiseScale, noiseSpeed, steps,
     * maxDistance, localLights }`, read every frame, so they can be changed in place), or null.
     * Set `true` for the defaults, an object to override them, or `false` / null to clear it.
     * While null, a scene's own `scene.volumetric` (an Environment's `atmosphere.volumetric`, or one
     * set by the game) is drawn; a renderer value wins over it (`{ enabled: false }` turns the
     * scene's off). Raymarched at half resolution through the directional light's shadow map and
     * composited over the opaque meshes, before the transparent ones. See Post/Volumetric.js.
     * @returns {VolumetricSettings|null}
     */
    get volumetric() {
        return this.#volumetric;
    }

    /** @param {boolean|Partial<VolumetricSettings>|null} value */
    set volumetric(value) {
        this.#volumetric = ResolveVolumetric(value);
    }

    /**
     * G14: the screen-space reflection settings (`{ enabled, intensity, maxRoughness, fadeStart,
     * maxDistance, thickness, steps, refine, edgeFade }`, read every frame, so they can be changed in
     * place), or null when off. Set `true` for the defaults, an object to override them, or `false` /
     * null to turn it off. Rays marched at half resolution over the previous frame's colour, read
     * by the opaque `brdf: "ggx"` materials of an EnvironmentLight scene in place of the probe / IBL
     * specular where they hit. See Post/Ssr.js.
     * @returns {SsrSettings|null}
     */
    get ssr() {
        return this.#ssr;
    }

    /** @param {boolean|Partial<SsrSettings>|null} value */
    set ssr(value) {
        this.#ssr = ResolveSsr(value);
    }

    /**
     * AAA-09: the local-shadow settings (`{ enabled, atlasSize, maxLights, minResolution }`, read
     * every frame), or null when local shadows are off. On by default: only point and spot lights
     * with `castShadow: true` get a shadow map, so a scene without one draws as before. Set `true`
     * for the defaults, an object to override them, or `false` / null to turn every local shadow
     * off. See Light/LocalShadows.js.
     * @returns {LocalShadowSettings|null}
     */
    get localShadows() {
        return this.#localShadows;
    }

    /** @param {boolean|Partial<LocalShadowSettings>|null} value */
    set localShadows(value) {
        this.#localShadows = ResolveLocalShadows(value);
    }

    /**
     * #181: the clustered-lighting settings (`{ enabled, gridX, gridY, gridZ, near, maxLights }`,
     * read every frame), or null when off (the default: the 4 point + 2 spot lights per mesh of
     * gf_lights, see `lightSelection`). Set `true` for the defaults, an object to override them, or
     * `false` / null to turn it off. While on, lit programs loop over the point and spot lights of
     * their fragment's cluster, and lights with `falloff: "physical"` use the inverse-square law.
     * See Light/ClusteredLights.js.
     * @returns {ClusteredLightingSettings|null}
     */
    get clusteredLighting() {
        return this.#clusteredLighting;
    }

    /** @param {boolean|Partial<ClusteredLightingSettings>|null} value */
    set clusteredLighting(value) {
        this.#clusteredLighting = ResolveClusteredLighting(value);
    }

    /**
     * AAA-09: the screen-space contact-shadow settings (`{ enabled, length, thickness, steps,
     * intensity, maxDistance, localLights }`, read every frame), or null when off (the default). Set
     * `true` for the defaults, an object to override them, or `false` / null to turn them off. A full-
     * resolution depth pre-pass and a mask the opaque lit meshes of the main pass read for the
     * directional light (and up to three local lights with `contactShadows`). See Post/ContactShadows.js.
     * @returns {ContactShadowSettings|null}
     */
    get contactShadows() {
        return this.#contactShadows;
    }

    /** @param {boolean|Partial<ContactShadowSettings>|null} value */
    set contactShadows(value) {
        this.#contactShadows = ResolveContactShadows(value);
    }

    /**
     * AAA-08: the motion-blur settings (`{ enabled, shutterAngle, samples, maxBlur }`, read every
     * frame), or null when off (the default). A camera's `motionBlur` object overrides them for its
     * frames (see `PerspectiveCamera.motionBlur`). Needs RGBA16F (`EXT_color_buffer_float`); uses the
     * TAA velocity, drawn for motion blur alone when `aa` is not "taa". See Post/MotionBlur.js.
     * @returns {MotionBlurSettings|null}
     */
    get motionBlur() {
        return this.#motionBlur;
    }

    /** @param {boolean|Partial<MotionBlurSettings>|null} value */
    set motionBlur(value) {
        this.#motionBlur = ResolveMotionBlur(value);
    }

    /**
     * AAA-08: the depth-of-field settings (`{ enabled, focusDistance, fStop, focalLength, autoFocus,
     * shape, maxRadius, quality, tiltShift, … }`, read every frame), or null when off (the default).
     * A camera's `dof` object overrides them for its frames (see `PerspectiveCamera.dof`). Needs
     * RGBA16F. See Post/DepthOfField.js.
     * @returns {DofSettings|null}
     */
    get dof() {
        return this.#dof;
    }

    /** @param {boolean|Partial<DofSettings>|null} value */
    set dof(value) {
        this.#dof = ResolveDof(value);
    }

    /**
     * AAA-08: the lens-flare settings (`{ enabled, intensity, threshold, ghosts, ghostSpacing, halo,
     * haloRadius, chromatic, starburst, dirt, dirtTexture, sprites }`, read every frame), or null when
     * off (the default). `dirt` also dirties the bloom. See Post/LensFlare.js.
     * @returns {LensFlareSettings|null}
     */
    get lensFlare() {
        return this.#lensFlare;
    }

    /** @param {boolean|Partial<LensFlareSettings>|null} value */
    set lensFlare(value) {
        this.#lensFlare = ResolveLensFlare(value);
    }

    /**
     * G12: captures every reflection probe of `scene` again (an editor's "Bake"): each one is
     * invalidated and, with a camera (the scene's by default), one frame is drawn, which captures them
     * with the frame's lights and shadow map. Returns each probe's `bake` (null where the scene has
     * no EnvironmentLight yet: probes are captured only in scenes that can draw them).
     * @param {Scene3D} scene
     * @param {PerspectiveCamera} [camera]
     * @returns {(import("../Light/ReflectionProbe.js").ReflectionProbeBake|null)[]}
     */
    BakeReflectionProbes(scene, camera = scene?.camera) {
        const probes = scene?.reflectionProbes ?? [];
        for (const probe of probes) probe.Invalidate?.();
        if (camera && probes.length) this.Render(scene, camera);
        return probes.map(probe => probe.bake ?? null);
    }

    /**
     * Turns on opt-in profiling (see RenderProfiler): per-pass draw / triangle / vertex counters in
     * `stats.passes`, CPU phase timings, GPU timer queries per pass where
     * `EXT_disjoint_timer_query_webgl2` exists, and the context's resource ledger. Calling it again
     * replaces the profiler. Off by default; a renderer without a profiler does none of this work.
     * @param {RenderProfilerOptions} [options]
     * @returns {RenderProfiler}
     */
    EnableProfiling(options = {}) {
        this.DisableProfiling();
        this.profiler = new RenderProfiler(this.gl, options);
        if (this.profiler.passes) this.stats.passes = this.profiler.passes;
        if (this.profiler.ledger) for (const [name, descriptor] of this.renderTargets) this.profiler.ledger.SetTarget(name, descriptor);
        return this.profiler;
    }

    /** Turns profiling off: deletes its queries, detaches the ledger and removes `stats.passes`. */
    DisableProfiling() {
        if (!this.profiler) return;
        this.profiler.Dispose();
        this.profiler = null;
        this.passCounter = null;
        delete this.stats.passes;
    }

    /** Closes the previous pass's CPU phase and GPU scope, and opens the next pass (GPU-timed when it runs). */
    #beginPass(profiler, name, runs, previous) {
        this.#endPass(profiler, previous);
        profiler.BeginCpu(name);
        if (runs) profiler.BeginGpu(name);
        this.passCounter = profiler.Pass(name);
    }

    #endPass(profiler, name) {
        profiler.EndGpu();
        profiler.EndCpu(name);
        this.passCounter = null;
    }

    /** Gathers the scene's renderables and enabled lights once for every pass of this frame. */
    #beginFrame(scene) {
        const frame = this.frame;
        frame.serial = ++FrameSerial;
        // MF-21: one array for every frame (filled in place, not a new one each frame).
        scene.GetRenderableObjects(frame.objects);
        frame.ambient = frame.hemisphere = frame.directional = frame.shadowLight = frame.firstPoint = frame.environment = null;
        frame.wetness = scene.environment?.state?.wetness ?? 0;
        frame.points.length = 0;
        frame.spots.length = 0;
        frame.allPoints.length = 0;
        frame.allSpots.length = 0;
        frame.localLights.length = 0;
        frame.localShadowCandidates.length = 0;
        // Scene order decides, as before: the first light of each kind, the first point/spot lights up to the limits.
        for (const light of scene.lights) {
            if (light.enabled === false) continue;
            // Lights on a scene node follow it (Light.Follow); unmoved ones are not written.
            if (light.follow) light.UpdateFollow();
            switch (light.type) {
                case "ambient": frame.ambient ??= light; break;
                case "hemisphere": frame.hemisphere ??= light; break;
                case "directional":
                    frame.directional ??= light;
                    if (!frame.shadowLight && light.castShadow) frame.shadowLight = light;
                    break;
                case "point":
                    frame.firstPoint ??= light;
                    if (frame.points.length < MAX_POINT_LIGHTS) frame.points.push(light);
                    frame.allPoints.push(light);
                    frame.localLights.push(light);
                    break;
                case "spot":
                    if (frame.spots.length < MAX_SPOT_LIGHTS) frame.spots.push(light);
                    frame.allSpots.push(light);
                    frame.localLights.push(light);
                    break;
                case "environment": frame.environment ??= light; break;
            }
        }
        // SC2-09: past the limits, each mesh gets its own lights (within them nothing changes).
        frame.perObject = this.#lightSelection === "auto" && (frame.allPoints.length > MAX_POINT_LIGHTS || frame.allSpots.length > MAX_SPOT_LIGHTS);
        if (frame.perObject) this.lightAssigner.BeginFrame(frame.allPoints, frame.allSpots);
        // #181: clustered lighting while it is on and the scene has a point or spot light.
        const clustered = this.#clusteredLighting;
        frame.clustered = clustered?.enabled && frame.localLights.length ? clustered : null;
        if (!frame.clustered && frame.localLights.length) {
            for (const light of frame.localLights) {
                if (light.falloff !== "physical") continue;
                this.#warnOnce("physical-falloff", "Render3D: a light with falloff \"physical\" needs clusteredLighting; it draws with the legacy falloff.");
                break;
            }
        }
    }

    /** The frame / pass stamps of a program's shared uniforms. */
    #stampOf(shader) {
        let stamp = this.programStamps.get(shader);
        if (!stamp) this.programStamps.set(shader, stamp = { frame: -1, pass: -1 });
        return stamp;
    }

    /**
     * Applies a full-screen `post` ShaderMaterial to every rendered frame, or removes it (null).
     * Its fragment stage reads `uSceneColor` / `uSceneDepth` (sampler2D), `vUv`, `uResolution`,
     * `uTime`, `uCameraNear` / `uCameraFar` and its own properties, and writes `outColor`.
     * @param {ShaderMaterial|null} material
     * @returns {void}
     */
    SetPostProcess(material) {
        if (material && (material.type !== "shader" || material.domain !== "post")) {
            throw new Error('SetPostProcess needs a ShaderMaterial whose shader domain is "post".');
        }
        this.postProcess = material ?? null;
    }

    /**
     * The compile or link error of a ShaderMaterial asset's program, compiling it now if needed
     * (the renderer otherwise compiles lazily on the first draw and logs the error once). Null when
     * it compiles. For editors that report errors as the user types.
     * @param {import("../Shader/ShaderAsset.js").ShaderAsset} asset
     * @returns {string|null}
     */
    ShaderAssetError(asset) {
        const pipeline = this.programPipeline;
        // The answer is needed now: the program is completed (blocking) through the pipeline.
        const ready = pipeline.Synchronous(() => {
            const shader = this.#getMaterialProgram(asset, "main", 0);
            if (shader && pipeline.Await(shader)) return true;
            // A failed link: asking again records its error (see #compileMaterialProgram).
            if (shader) this.#getMaterialProgram(asset, "main", 0);
            return false;
        });
        if (ready) return null;
        const vertex = asset.vertex ?? (asset.domain === "post" ? POST_VERTEX : BuiltinShaders.standard.vertex);
        const entry = this.materialPrograms.get(MaterialProgramKey(vertex, asset.fragment, 0));
        return entry?.error?.message ?? entry?.shader?.error?.message ?? `ShaderMaterial "${asset.name}" has no program.`;
    }

    /**
     * Deletes the ShaderMaterial programs of this WebGL context (every variant, main and shadow)
     * except those the assets in `keep` draw with, e.g. a live shader preview dropping the programs
     * of earlier revisions of a graph. Sky, grading and built-in programs are not touched. A renderer
     * that draws a deleted program again compiles it again (nothing breaks, it only costs a compile).
     * @param {{keep?: Iterable<import("../Shader/ShaderAsset.js").ShaderAsset>}} [options]
     * @returns {number} The number of programs deleted.
     */
    ReleaseMaterialPrograms({ keep = [] } = {}) {
        const kept = new Set();
        for (const asset of keep ?? []) {
            if (!asset) continue;
            const vertex = asset.vertex ?? (asset.domain === "post" ? POST_VERTEX : BuiltinShaders.standard.vertex);
            kept.add(`${vertex}\u0000${asset.fragment}`);
            kept.add(`${vertex}\u0000${DEPTH_FRAGMENT}`);
        }
        let released = 0;
        for (const [key, entry] of this.materialPrograms) {
            const parts = key.split("\u0000");
            // ShaderMaterial programs only: "<vertex>\0<fragment>\0<flags>" (not "sky\0..." or "grading...").
            if (parts.length !== 3 || parts[0] === "sky" || !/^\d+$/.test(parts[2])) continue;
            if (kept.has(`${parts[0]}\u0000${parts[1]}`)) continue;
            entry.shader?.Dispose();
            this.materialPrograms.delete(key);
            released++;
        }
        this.assetPrograms = new WeakMap();
        return released;
    }

    /**
     * Drop per-item GPU data after removal from a scene. Other meshes may still use the geometry.
     * Renderer-wide programs, textures and asset data retain their normal ownership.
     * @param {any} item
     * @param {any} scene
     */
    ReleaseSceneItem(item, scene) {
        if (this.disposed || !item) return;
        const probe = this.#probeStates.get(item);
        if (probe && !scene.reflectionProbes.includes(item)) {
            if (!probe.unavailable) this.#releaseProbeState(probe);
            this.#probeStates.delete(item);
        }
        if (!item.geometry || scene.objects.includes(item)) return;
        const release = (state, buffers) => {
            if (this.ownedVertexArrays.delete(state.vao)) this.gl.deleteVertexArray(state.vao);
            for (const buffer of buffers) {
                if (buffer && this.ownedBuffers.delete(buffer)) this.gl.deleteBuffer(buffer);
            }
        };
        const instance = this.instanceStates.get(item);
        if (instance) {
            release(instance, [instance.matrixBuffer, instance.colorBuffer, instance.velocityBuffer]);
            this.instanceStates.delete(item);
        }
        const geometry = this.geometryCache.get(item.geometry);
        if (geometry && !scene.objects.some(other => other.geometry === item.geometry)) {
            release(geometry, [...geometry.buffers, ...(geometry.skinBuffers ?? []), geometry.indexBuffer,
                geometry.colorBuffer, geometry.wetBuffer, geometry.velocityBuffer]);
            this.geometryCache.delete(item.geometry);
        }
    }

    /** MF-13: the context is lost (`webglcontextlost` seen; no GL call is made to ask). */
    #lost() {
        return this.contextLost;
    }

    /**
     * MF-13: the options a new renderer on this canvas needs to draw as this one does (what
     * `new WebGL3DRenderer(canvas, options)` takes): clear colour, pixel ratio, resize mode, assets,
     * HDR, anti-aliasing and every render feature's current settings. The post process is not an
     * option: pass `postProcess` to `SetPostProcess`.
     * @returns {Record<string, any>}
     */
    Options() {
        return {
            clearColor: [...this.clearColor], pixelRatio: this.pixelRatio, autoResize: this.autoResize, assets: this.assets,
            hdr: this.#hdr !== null, exposure: this.exposure, outputTransform: this.outputTransform,
            antialias: this.#antialiasOption, aa: this.aa, bloom: this.bloom, ao: this.ao, volumetric: this.volumetric, ssr: this.ssr,
            taa: this.taa, localShadows: this.localShadows, contactShadows: this.contactShadows, motionBlur: this.motionBlur,
            dof: this.dof, lensFlare: this.lensFlare, clusteredLighting: this.clusteredLighting, probeBudget: this.probeBudget,
            lightSelection: this.lightSelection,
        };
    }

    /**
     * MF-13: forgets everything kept per WebGL context for a context that was lost: the shared
     * programs (`ContextPrograms`), the program pipeline and every Texture's upload (they upload
     * again on their next use). Nothing is deleted: the objects of a lost context are already
     * invalid. Call it before drawing on the restored context with new renderers.
     * @param {WebGL2RenderingContext} gl
     * @returns {void}
     */
    static ForgetContext(gl) {
        if (!gl) return;
        ContextPrograms.delete(gl);
        ProgramPipeline.Forget(gl);
        Texture.InvalidateContext(gl);
    }

    /**
     * Releases shader programs, caches and GPU-owned resources. On a lost context nothing is
     * deleted (its objects are already gone, and deleting them on the restored context would
     * be an error); the caches are dropped all the same.
     * @returns {void}
     */
    Dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.canvas?.removeEventListener?.("webglcontextlost", this.#onContextLost);
        if (this.#lost()) this.gl = LOST_GL;
        ContextPrograms.get(this.gl)?.renderers.delete(this);
        // Resources are deleted below while the ledger is still attached, so it sees them go.
        const profiler = this.profiler;
        // Programs stay compiled for the next renderer on this WebGL context (see ContextPrograms).
        this.postTarget = null;
        this.sceneHdrTarget = null;
        this.ldrTarget = null;
        this.sceneCopyTarget = null;
        this.bloomTarget = null;
        this.fxaaTarget = null;
        this.aoTarget = null;
        this.decalTarget = null;
        this.volumetricTarget = null;
        this.ssrTarget = null;
        this.ssrHistory = null;
        this.localShadowAtlas = null;
        this.contactTarget = null;
        this.#localShadowStates = new WeakMap();
        this.#probeStates = new WeakMap();
        this.#taaState = null;
        this.#velocityMeshes = new WeakMap();
        this.#velocitySkins = new WeakMap();
        // MF-04/MF-09: the fits' buffers go with ownedBuffers; the extension is looked up again.
        this.#cutoutFits = new WeakMap();
        this.clipDistance = undefined;
        this.ownedRenderbuffers.forEach(buffer => this.gl.deleteRenderbuffer(buffer));
        this.ownedRenderbuffers.clear();
        if (this.linearSampler) this.gl.deleteSampler(this.linearSampler);
        this.linearSampler = null;
        for (const name of [...this.renderTargets.keys()]) this.#releaseTarget(name);
        if (this.gradeTarget) for (const buffer of [this.gradeTarget.depth, this.gradeTarget.msaa?.color, this.gradeTarget.msaa?.depth]) if (buffer) this.gl.deleteRenderbuffer(buffer);
        this.gradeTarget = null;
        this.ownedBuffers.forEach(buffer => this.gl.deleteBuffer(buffer));
        this.ownedVertexArrays.forEach(vao => this.gl.deleteVertexArray(vao));
        this.ownedTextures.forEach(texture => this.gl.deleteTexture(texture));
        if (this.reflectionTarget) this.gl.deleteRenderbuffer(this.reflectionTarget.depth);
        this.ownedFramebuffers.forEach(framebuffer => this.gl.deleteFramebuffer(framebuffer));
        this.usedTextures.forEach(texture => texture.Dispose(this.gl));
        this.ownedBuffers.clear(); this.ownedVertexArrays.clear();
        this.ownedTextures.clear(); this.ownedFramebuffers.clear(); this.usedTextures.clear();
        this.cascadeCache = new WeakMap();
        this.geometryCache = new WeakMap();
        this.textureCache.clear();
        this.shadowCache = new WeakMap();
        this.skyTextures = new WeakMap();
        this.skyCubes = new WeakMap();
        this.skyPrograms.clear();
        this.skyLayerPrograms.clear();
        this.lutTextures = new WeakMap();
        this.#ibl = null;
        this.#iblLut = null;
        this.#terrainLayerTextures.forEach(entry => this.#deleteTerrainLayers(entry));
        this.#terrainLayerTextures.clear();
        this.#terrainLayerDefaults = null;
        this.renderQueue.bounds = new WeakMap();
        if (profiler) this.DisableProfiling();
    }

    /**
     * Deletes the shader programs compiled for a WebGL context. Programs outlive renderers on
     * purpose (a level change keeps its canvas and context and does not recompile, see
     * `Screen3D.Release`); call this when the context will not be drawn with again, e.g. when
     * the game that owns the canvas is disposed (`module3D` does). Nothing is deleted while a
     * renderer that is not disposed still draws on the context.
     * @param {WebGL2RenderingContext} gl
     * @returns {boolean} True when the context's programs were deleted (or there were none).
     */
    static ReleaseContext(gl) {
        const programs = gl && ContextPrograms.get(gl);
        if (!programs) return true;
        if (programs.renderers.size) return false;
        const deleted = new Set();
        const release = shader => { if (shader && !deleted.has(shader)) { deleted.add(shader); shader.Dispose(); } };
        programs.builtin.forEach(release);
        programs.variants.forEach(entry => release(entry.shader));
        programs.materials.forEach(entry => release(entry.shader));
        ContextPrograms.delete(gl);
        // The pipeline's own records (links still pending, the placeholder) go with them.
        ProgramPipeline.For(gl).Release();
        return true;
    }

    #configureState() {
        const gl = this.gl;
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.frontFace(gl.CCW);
        gl.clearColor(...this.clearColor);
    }

    #createFallbackTextures() {
        this.whiteTexture = this.#createSolidTexture([255, 255, 255, 255]);
        this.normalTexture = this.#createSolidTexture([128, 128, 255, 255]);
        this.blackTexture = this.#createSolidTexture([0, 0, 0, 255]);
        this.grayTexture = this.#createSolidTexture([128, 128, 128, 255]);
        this.clearTexture = this.#createSolidTexture([0, 0, 0, 0]);
        this.emptyVertexArray = this.gl.createVertexArray();
        this.ownedVertexArrays.add(this.emptyVertexArray);
    }

    #createSolidTexture(color) {
        const gl = this.gl;
        const texture = gl.createTexture();
        this.ownedTextures.add(texture);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(color));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        return texture;
    }

    #resize() {
        // A canvas on the page draws at its CSS size times pixelRatio; one off the page keeps its size.
        const shown = this.canvas.clientWidth > 0 && this.canvas.clientHeight > 0;
        const ratio = shown && Number.isFinite(this.pixelRatio) && this.pixelRatio > 0 ? this.pixelRatio : 1;
        const displayWidth = shown ? Math.max(1, Math.round(this.canvas.clientWidth * ratio)) : this.canvas.width || 1;
        const displayHeight = shown ? Math.max(1, Math.round(this.canvas.clientHeight * ratio)) : this.canvas.height || 1;

        if (this.canvas.width !== displayWidth || this.canvas.height !== displayHeight) {
            this.canvas.width = displayWidth;
            this.canvas.height = displayHeight;
        }
    }

    #beginMainPass(clearColor, framebuffer = null) {
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        gl.colorMask(true, true, true, true);
        gl.clearColor(clearColor[0], clearColor[1], clearColor[2], clearColor[3] ?? 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    /**
     * MF-05: whether this frame needs the scene's planar reflection: the scene has a plane, the
     * camera is above it, and one of the meshes the main view draws (`objects`, after culling)
     * reads it: a material with `planarReflection` (water, a ShaderMaterial sampling uPlanarMap)
     * or a wet material with a puddle mask. Without such a mesh in view the pass, a whole second
     * view of the scene, is not drawn.
     *
     * It also keeps (`frame.reflectionRect`) the part of the screen those readers cover, in NDC,
     * grown by REFLECTION_RECT_MARGIN (the waves move their lookups): a reader samples the
     * reflection where it is on screen (a point of the plane projects to the same place in both
     * views), so the reflected view is culled to that rectangle and drawn inside it only.
     */
    #reflectionWanted(scene, camera, objects) {
        const elevation = scene.planarReflection?.height;
        if (!Number.isFinite(elevation) || camera.position[1] <= elevation) return false;
        const wetness = this.frame.wetness;
        const clip = Mat4.multiply(this.scratch.reflectionClip ??= Mat4.create(), camera.projectionMatrix, camera.viewMatrix);
        const rect = this.frame.reflectionRect ??= new Float64Array(4);
        rect[0] = rect[1] = Infinity; rect[2] = rect[3] = -Infinity;
        let wanted = false, full = false;
        for (let index = 0; index < objects.length; index++) {
            const mesh = objects[index], material = mesh.material;
            if (!material) continue;
            if (!material.planarReflection && !(material.puddleMask && SurfaceWetness(material, wetness) > 0)) continue;
            wanted = true;
            if (full) continue;
            // The reader's bounds (as the queue culls it), projected: any corner behind the eye makes it the whole screen.
            const geometryBounds = this.renderQueue.GetBounds(mesh.geometry);
            const bounds = mesh.isInstancedMesh ? mesh.GetLocalBounds(geometryBounds) : geometryBounds;
            const m = mesh.transform.GetMatrix(this.scratch.model);
            for (let corner = 0; corner < 8 && !full; corner++) {
                const lx = bounds.x + (corner & 1 ? bounds.ex : -bounds.ex), ly = bounds.y + (corner & 2 ? bounds.ey : -bounds.ey), lz = bounds.z + (corner & 4 ? bounds.ez : -bounds.ez);
                const x = m[0] * lx + m[4] * ly + m[8] * lz + m[12], y = m[1] * lx + m[5] * ly + m[9] * lz + m[13], z = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
                const w = clip[3] * x + clip[7] * y + clip[11] * z + clip[15];
                if (!(w > 1e-6)) { full = true; break; }
                const nx = (clip[0] * x + clip[4] * y + clip[8] * z + clip[12]) / w, ny = (clip[1] * x + clip[5] * y + clip[9] * z + clip[13]) / w;
                if (nx < rect[0]) rect[0] = nx; if (ny < rect[1]) rect[1] = ny;
                if (nx > rect[2]) rect[2] = nx; if (ny > rect[3]) rect[3] = ny;
            }
        }
        if (!wanted) return false;
        const margin = REFLECTION_RECT_MARGIN;
        if (full) { rect[0] = rect[1] = -1; rect[2] = rect[3] = 1; }
        else {
            rect[0] = Math.max(-1, rect[0] - margin); rect[1] = Math.max(-1, rect[1] - margin);
            rect[2] = Math.min(1, rect[2] + margin); rect[3] = Math.min(1, rect[3] + margin);
        }
        return rect[2] > rect[0] && rect[3] > rect[1];
    }

    #renderReflection(scene, camera, shadows) {
        this.activeReflection = null;
        const elevation = scene.planarReflection?.height;
        if (!Number.isFinite(elevation) || camera.position[1] <= elevation) return;

        const gl = this.gl;
        if (!this.reflectionTarget) {
            const framebuffer = gl.createFramebuffer();
            const color = gl.createTexture();
            const depth = gl.createRenderbuffer();
            this.ownedFramebuffers.add(framebuffer);
            this.ownedTextures.add(color);
            this.reflectionTarget = { framebuffer, color, depth };
        }
        const target = this.reflectionTarget;
        // settings.planarReflection.resolution: the target's size as a share of the canvas (half by default).
        const resolution = scene.planarReflection.resolution;
        const share = Number.isFinite(resolution) ? Math.min(1, Math.max(0.1, resolution)) : 0.5;
        const width = Math.max(1, Math.floor(this.canvas.width * share));
        const height = Math.max(1, Math.floor(this.canvas.height * share));
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        if (target.width !== width || target.height !== height) {
            gl.bindTexture(gl.TEXTURE_2D, target.color);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.color, 0);
            gl.bindRenderbuffer(gl.RENDERBUFFER, target.depth);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, target.depth);
            gl.bindRenderbuffer(gl.RENDERBUFFER, null);
            // MF-05: checked once per (re)allocation, not per frame: checkFramebufferStatus is a
            // round trip to the GPU process that waits for every command queued before it (in a
            // GPU-bound frame the CPU stalled here, mid-frame, and the GPU then idled).
            Object.assign(target, { width, height, complete: gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE });
        }
        if (!target.complete) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); return; }

        const mirror = Mat4.identity(this.scratch.mirror);
        mirror[5] = -1;
        mirror[13] = 2 * elevation;
        const reflected = this.reflectedCamera;
        reflected.position[0] = camera.position[0];
        reflected.position[1] = 2 * elevation - camera.position[1];
        reflected.position[2] = camera.position[2];
        reflected.projectionMatrix = camera.projectionMatrix;
        Mat4.multiply(reflected.viewMatrix, camera.viewMatrix, mirror);
        gl.viewport(0, 0, width, height);
        const background = scene.backgroundColor ?? this.clearColor;
        gl.clearColor(background[0], background[1], background[2], background[3]);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        // MF-05: only the part of the screen the readers cover (see #reflectionWanted): the
        // reflected view is culled with that part of its frustum and drawn inside it.
        const rect = this.frame.reflectionRect;
        const cropped = rect && (rect[0] > -1 || rect[1] > -1 || rect[2] < 1 || rect[3] < 1);
        let cullCamera = reflected;
        if (cropped) {
            const sx = 2 / (rect[2] - rect[0]), sy = 2 / (rect[3] - rect[1]);
            const crop = Mat4.identity(this.scratch.reflectionCrop ??= Mat4.create());
            crop[0] = sx; crop[5] = sy; crop[12] = -sx * (rect[0] + rect[2]) / 2; crop[13] = -sy * (rect[1] + rect[3]) / 2;
            const cullCam = this.reflectionCullCamera ??= { projectionMatrix: Mat4.create(), viewMatrix: null };
            Mat4.multiply(cullCam.projectionMatrix, crop, reflected.projectionMatrix);
            cullCam.viewMatrix = reflected.viewMatrix;
            cullCamera = cullCam;
            const x0 = Math.floor((rect[0] * 0.5 + 0.5) * width), y0 = Math.floor((rect[1] * 0.5 + 0.5) * height);
            const x1 = Math.ceil((rect[2] * 0.5 + 0.5) * width), y1 = Math.ceil((rect[3] * 0.5 + 0.5) * height);
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        }
        // MF-05: the reflected view (seen through moving water, at a share of the resolution) reads
        // the sun's cascades through their 3x3 PCF, not PCSS / Poisson.
        const shadowFlags = this.frame.shadowFlags;
        this.frame.shadowFlags = shadowFlags & ~(VARIANT.shadowPcss | VARIANT.shadowPoisson);
        gl.frontFace(gl.CW);
        this.reflectionClip = elevation;
        // The mirrored view rebuilds the shared render queue; the main view's counters (its sky /
        // G16 copy / transparent split, the contact-shadow casters) are put back below.
        const queue = this.renderQueue, mainOpaqueCount = queue.opaqueCount, mainCulled = queue.culled;
        try {
            const objects = this.frame.reflectable;
            objects.length = 0;
            for (const mesh of this.frame.objects) {
                if (!mesh.material?.planarReflection && mesh.reflect !== false && mesh.material?.type !== 'celestial' && !this.#reflectsInPuddles(mesh.material)) objects.push(mesh);
            }
            this.passSerial = ++PassSerial;
            const drawn = this.renderQueue.Build(objects, cullCamera, this.frame.reflected);
            const opaqueCount = this.renderQueue.opaqueCount;
            for (let index = 0; index < drawn.length; index++) {
                if (index === opaqueCount) this.#drawSky(scene, reflected);
                this.#drawMesh(drawn[index], scene, reflected, shadows);
            }
            if (opaqueCount >= drawn.length) this.#drawSky(scene, reflected);
        } finally {
            queue.opaqueCount = mainOpaqueCount;
            queue.culled = mainCulled;
            this.reflectionClip = undefined;
            this.frame.shadowFlags = shadowFlags;
            if (cropped) gl.disable(gl.SCISSOR_TEST);
            gl.frontFace(gl.CCW);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }
        const state = this.reflectionState;
        state.texture = target.color;
        Mat4.multiply(state.matrix, reflected.projectionMatrix, reflected.viewMatrix);
        this.activeReflection = state;
    }

    /**
     * G16: whether a transparent mesh of this view reads the scene behind it: a WaterMaterial with
     * absorption or refraction (`readsScene`), or a transparent ShaderMaterial whose fragment stage
     * samples `uSceneColor` / `uSceneDepth`. Only the meshes after the opaque ones are looked at.
     */
    #readsScene(objects, opaqueCount) {
        for (let index = opaqueCount; index < objects.length; index++) {
            const material = objects[index].material;
            if (!material) continue;
            if (material.readsScene === true) return true;
            if (material.type === "shader" && material.transparent && material.domain !== "post" && this.#samplesScene(material.asset)) return true;
        }
        return false;
    }

    /** Whether a ShaderMaterial asset's fragment stage names `uSceneColor` or `uSceneDepth` (memoized per source). */
    #samplesScene(asset) {
        if (!asset?.fragment) return false;
        let memo = this.sceneSamplers.get(asset);
        if (!memo || memo.fragment !== asset.fragment) this.sceneSamplers.set(asset, memo = { fragment: asset.fragment, value: SCENE_SAMPLERS.test(asset.fragment) });
        return memo.value;
    }

    /**
     * G16: copies the opaque pass drawn so far (colour and depth of `source`) into the scene-copy
     * target with one blit, and keeps the main pass drawing into `source`. The copy is canvas-sized,
     * single-sampled (a multisampled source is resolved by the blit), RGBA16F when the scene is
     * drawn in HDR and RGBA8 otherwise, with a DEPTH_COMPONENT24 depth texture: every main-pass
     * target has that depth format, which a depth blit needs.
     */
    #copyScene(source, hdr, depthOnly = false) {
        const gl = this.gl;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        const format = hdr ? "RGBA16F" : "RGBA8";
        let copy = this.sceneCopyTarget;
        if (!copy) {
            copy = this.sceneCopyTarget = { framebuffer: gl.createFramebuffer(), color: gl.createTexture(), depth: gl.createTexture(), width: 0, height: 0, format: null };
            this.ownedFramebuffers.add(copy.framebuffer);
            this.ownedTextures.add(copy.color);
            this.ownedTextures.add(copy.depth);
        }
        if (copy.width !== width || copy.height !== height || copy.format !== format) {
            gl.bindTexture(gl.TEXTURE_2D, copy.color);
            if (hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
            else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            // Refraction samples between texels; depth is read texel by texel.
            SetTargetSampling(gl, gl.LINEAR);
            gl.bindTexture(gl.TEXTURE_2D, copy.depth);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, width, height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
            SetTargetSampling(gl, gl.NEAREST);
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, copy.framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, copy.color, 0);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, copy.depth, 0);
            Object.assign(copy, { width, height, format });
            const colorBytes = width * height * (hdr ? 8 : 4), depthBytes = width * height * 4;
            this.#registerTarget("sceneCopy", { format, depthFormat: "DEPTH_COMPONENT24", samples: 0, scale: 1, colorSpace: hdr ? "scene" : "display",
                width, height, colorBytes, depthBytes, bytes: colorBytes + depthBytes });
        }
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy.framebuffer);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, depthOnly ? gl.DEPTH_BUFFER_BIT : gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, source);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        // G15 reads the depth only: the copy is not offered to the transparent meshes.
        if (depthOnly) return copy;
        this.frame.sceneCopy = copy;
        this.sceneCopies++;
        return copy;
    }

    /**
     * Shows a G16 offscreen frame on the canvas: resolves its multisampled colour (a blit) and
     * copies it texel by texel with the HDR container program (a clamp, the identity on RGBA8).
     */
    #presentTarget(target, output = null) {
        const gl = this.gl;
        if (target.framebuffer !== target.resolveFramebuffer && target.resolved !== this.frame.serial) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.resolveFramebuffer);
            gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        }
        this.#resolveHdr({ color: target.color }, output, null);
    }

    /**
     * The sky pass: one full-screen triangle at the far plane, drawn after the opaque meshes so
     * it only shades uncovered pixels (depth LEQUAL against the cleared 1.0, no depth write).
     * `scene.sky` (a Sky, usually from an Environment). Works with orthographic cameras (virtual
     * perspective, see Sky.js).
     */
    #drawSky(scene, camera) {
        const sky = scene.sky?.isSky ? scene.sky : null;
        if (!sky) return;
        const bound = this.#bindSky(scene, sky, camera.position ?? ORIGIN);
        if (!bound) return;
        const { shader, units } = bound;
        const gl = this.gl;
        const ray = SkyRayMatrix(this.scratch.skyRay, camera.projectionMatrix, camera.viewMatrix,
            { rotation: sky.rotation ?? 0, fov: sky.orthographic?.fov ?? 60, pitch: sky.orthographic?.pitch ?? 12 });
        gl.uniformMatrix3fv(shader.GetUniform("uSkyRay"), false, ray);
        this.#set1f(shader, "uSkyExposure", sky.exposure ?? 1);
        this.#bindEnvironment(shader, scene);
        gl.bindVertexArray(this.emptyVertexArray);
        gl.depthMask(false);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.BLEND);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("sky");
        gl.enable(gl.CULL_FACE);
        gl.depthMask(true);
        gl.bindVertexArray(null);
        this.#unbindSkyUnits(units);
        this.skyDraws++;
    }

    /**
     * Selects a sky's program, uses it and binds its uniforms and textures (units 0 and up): the
     * part of the sky pass shared with the environment capture (EnvironmentLight). Null when the
     * type is unknown, the program does not compile or an image is still loading.
     * @returns {{shader: Shader, units: number}|null}
     */
    #bindSky(scene, sky, cameraPosition) {
        const type = SkyTypeOf(sky);
        if (!type) {
            this.#warnOnce(`sky:${sky.type}`, `Render3D: unknown sky type "${sky.type}" (register it with RegisterSkyType).`);
            return null;
        }
        const layers = sky.layers?.length ? sky.layers : null;
        const shader = layers ? this.#skyLayerProgram(type, sky, layers) : this.#skyProgram(type, sky);
        if (!shader || !this.programPipeline.Ready(shader)) return null;
        const gl = this.gl;
        shader.Use();
        let unit = 0;
        let ready = true;
        const binder = {
            Uniform: (name, value) => { shader.SetUniform(name, value); },
            Texture2D: (name, image) => {
                const texture = this.#skyPanorama(image);
                if (!texture) return (ready = false);
                gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.uniform1i(shader.GetUniform(name), unit++);
                return true;
            },
            Cube: (name, source) => {
                const texture = this.#skyCube(source);
                if (!texture) return (ready = false);
                gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
                gl.uniform1i(shader.GetUniform(name), unit++);
                return true;
            },
        };
        if (type.Bind?.(binder, sky) === false || !ready) return null;
        if (layers) {
            for (let index = 0; index < layers.length; index++) {
                const layer = layers[index], layerType = SkyLayerTypeOf(layer.type);
                if (!layerType) continue;
                const names = SKY_LAYER_NAMES[index] ?? { data: `gfSkyLayer${index}Data`, map: `gfSkyLayer${index}Map` };
                const location = shader.GetUniform(names.data);
                if (location && layer.data) gl.uniform4fv(location, layer.data);
                if (layerType.usesImage && layer.image) {
                    // An image still loading draws nothing (a transparent texel), not a missing sky.
                    const texture = this.#skyPanorama(layer.image) ?? this.clearTexture;
                    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, texture);
                    gl.uniform1i(shader.GetUniform(names.map), unit++);
                }
            }
            this.#setVec3(shader, "uSkyCamera", cameraPosition);
        }
        return { shader, units: unit };
    }

    /** Unbinds the units a sky bound (2D and cube targets). */
    #unbindSkyUnits(units) {
        const gl = this.gl;
        for (let index = 0; index < units; index++) {
            gl.activeTexture(gl.TEXTURE0 + index);
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        }
    }

    /** The program of a sky type (compiled once per GLSL source and WebGL context). */
    #skyProgram(type, sky) {
        const known = this.skyPrograms.get(type.fragment);
        if (known === null || Live(known)) return known;
        const fragment = SKY_FRAGMENT_HEADER + type.fragment + SKY_FRAGMENT_MAIN;
        const key = `sky\u0000${fragment}`;
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                entry = { shader: this.#program(SKY_VERTEX, ResolveShaderIncludes(fragment), `Sky (${sky.type})`) };
            } catch (error) {
                entry = { error };
                console.error(`Sky "${sky.type}": ${error.message}`);
            }
            this.materialPrograms.set(key, entry);
        }
        this.skyPrograms.set(type.fragment, entry.shader ?? null);
        return entry.shader ?? null;
    }

    /**
     * The program of a sky type with layers (compiled once per sky source, layer list and quality;
     * see SkyLayers.js). The layer key is rebuilt only when the list changes.
     */
    #skyLayerProgram(type, sky, layers) {
        const quality = Math.min(3, Math.max(0, Math.round(sky.quality ?? 3)));
        let memo = this.skyLayerKeys.get(sky);
        if (!memo) this.skyLayerKeys.set(sky, memo = { key: "", quality: -1, types: [], images: [] });
        let changed = memo.quality !== quality || memo.types.length !== layers.length;
        for (let index = 0; !changed && index < layers.length; index++)
            changed = memo.types[index] !== layers[index].type || memo.images[index] !== Boolean(layers[index].image);
        if (changed) {
            memo.quality = quality;
            memo.types = layers.map(layer => layer.type);
            memo.images = layers.map(layer => Boolean(layer.image));
            memo.key = SkyLayersKey(layers, quality);
        }
        let programs = this.skyLayerPrograms.get(type.fragment);
        if (!programs) this.skyLayerPrograms.set(type.fragment, programs = new Map());
        const known = programs.get(memo.key);
        if (known === null || Live(known)) return known;
        const { declarations, calls } = ComposeSkyLayers(layers, quality);
        const fragment = SKY_FRAGMENT_HEADER + type.fragment + declarations + SkyLayersMain(calls);
        const key = `sky\u0000${fragment}`;
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                entry = { shader: this.#program(SKY_VERTEX, ResolveShaderIncludes(fragment), `Sky (${sky.type}, ${memo.key})`) };
            } catch (error) {
                entry = { error };
                console.error(`Sky "${sky.type}" with layers ${memo.key}: ${error.message}`);
            }
            this.materialPrograms.set(key, entry);
        }
        programs.set(memo.key, entry.shader ?? null);
        return entry.shader ?? null;
    }

    /** An image (or its resources.json name, or a Texture) as a sky image; null while not loaded. */
    #skyImage(image) {
        if (typeof image === "string") image = this.assets?.images?.[image] ?? null;
        if (image instanceof Texture) image = image.image ?? image.source ?? null;
        return image && (image.width > 0 || image.naturalWidth > 0) ? image : null;
    }

    /**
     * A 2D panorama texture (clamped vertically, repeating around, no mipmaps: no seam). HDR data
     * (`{ width, height, data }`, linear RGBA or RGB floats, or half floats in a Uint16Array, e.g.
     * from DecodeRadiance) is stored as RGBA16F / RGB16F, clamped to HALF_FLOAT_SAFE_MAX (a copy
     * only when a texel is brighter: the sun of a real HDRI).
     */
    #skyPanorama(source) {
        const image = this.#skyImage(source);
        if (!image) return null;
        const cached = this.skyTextures.get(image);
        if (cached) return cached;
        const gl = this.gl;
        const texture = gl.createTexture();
        this.ownedTextures.add(texture);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        if (ArrayBuffer.isView(image.data)) {
            const rgb = image.data.length === image.width * image.height * 3;
            // Clamped under the half-float maximum: a brighter texel (an HDRI's sun) would become Infinity.
            gl.texImage2D(gl.TEXTURE_2D, 0, rgb ? gl.RGB16F : gl.RGBA16F, image.width, image.height, 0, rgb ? gl.RGB : gl.RGBA,
                image.data instanceof Uint16Array ? gl.HALF_FLOAT : gl.FLOAT, ClampHalfFloat(image.data));
        } else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        this.skyTextures.set(image, texture);
        return texture;
    }

    /**
     * A cubemap from `{ cross }` (4x3 cross image) or
     * `{ faces: [px, nx, py, ny, pz, nz] }`; null while an image is not loaded.
     */
    #skyCube(source) {
        const gl = this.gl;
        const targets = [gl.TEXTURE_CUBE_MAP_POSITIVE_X, gl.TEXTURE_CUBE_MAP_NEGATIVE_X, gl.TEXTURE_CUBE_MAP_POSITIVE_Y,
            gl.TEXTURE_CUBE_MAP_NEGATIVE_Y, gl.TEXTURE_CUBE_MAP_POSITIVE_Z, gl.TEXTURE_CUBE_MAP_NEGATIVE_Z];
        let faces, key;
        if (source?.cross) {
            const image = this.#skyImage(source.cross);
            if (!image) return null;
            key = image;
            if (this.skyTextures.has(key)) return this.skyTextures.get(key);
            const faceSize = Math.floor(Math.min(image.width / 4, image.height / 3));
            // Columns / rows of +X, -X, +Y, -Y, +Z, -Z in the cross.
            const cells = [[2, 1], [0, 1], [1, 0], [1, 2], [1, 1], [3, 1]];
            const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
            // Extracting the six cube faces reads this temporary canvas once per face.
            const context = canvas?.getContext("2d", { willReadFrequently: true });
            if (!context) return null;
            canvas.width = faceSize; canvas.height = faceSize;
            faces = cells.map(([col, row]) => {
                context.clearRect(0, 0, faceSize, faceSize);
                context.drawImage(image, col * faceSize, row * faceSize, faceSize, faceSize, 0, 0, faceSize, faceSize);
                return context.getImageData(0, 0, faceSize, faceSize);
            });
        } else if (Array.isArray(source?.faces) && source.faces.length === 6) {
            faces = source.faces.map(face => this.#skyImage(face));
            if (faces.some(face => !face)) return null;
            key = faces[0];
            const cached = this.skyCubes.get(key);
            if (cached && cached.faces.every((face, index) => face === faces[index])) return cached.texture;
        } else {
            return null;
        }
        const texture = gl.createTexture();
        this.ownedTextures.add(texture);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        faces.forEach((face, index) => gl.texImage2D(targets[index], 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, face));
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        if (source.cross) this.skyTextures.set(key, texture);
        else {
            const previous = this.skyCubes.get(key);
            if (previous) { gl.deleteTexture(previous.texture); this.ownedTextures.delete(previous.texture); }
            this.skyCubes.set(key, { faces, texture });
        }
        return texture;
    }

    /**
     * Read-only: the image-based lighting baked for the last EnvironmentLight drawn (null without
     * one): `{ state, light, size, levels, sourceSize, specular, brdfLut, lutSize, irradiance,
     * bytes, ms }`. `specular` (cube) and `brdfLut` (2D) are this renderer's textures, for tools.
     * @returns {EnvironmentLighting|null}
     */
    get environmentLighting() {
        const ibl = this.#ibl;
        return ibl ? { ...ibl, brdfLut: this.#iblLut?.texture ?? null, lutSize: this.#iblLut?.size ?? 0 } : null;
    }

    /**
     * Precomputes an EnvironmentLight now (at load time) instead of on the first frame that draws
     * it: source capture, GGX prefilter, SH9 irradiance and, once per renderer, the BRDF LUT.
     * @param {EnvironmentLight} light
     * @param {Scene3D|null} [scene] - Needed for `source: "sky"` (its `sky` is captured).
     * @returns {EnvironmentBake|null} `light.bake`, or null while the source is not ready (images loading, no sky).
     */
    BakeEnvironment(light, scene = null) {
        if (!light?.isEnvironmentLight) throw new TypeError("BakeEnvironment needs an EnvironmentLight.");
        this.#environmentLighting(light, scene ?? {});
        return light.bake;
    }

    /** The baked state of `light` (baking it when new or invalidated); null when unavailable or pending. */
    #environmentLighting(light, scene) {
        const ibl = this.#ibl;
        if (ibl && ibl.light === light && ibl.version === light.version) return ibl.state === "ready" ? ibl : null;
        return this.#bakeEnvironment(light, scene);
    }

    /** The Sky an EnvironmentLight's source is captured from (null: not available yet). */
    #environmentSky(light, scene) {
        const source = light.source;
        if (source?.isSky) return source;
        if (source === "sky" || source == null) return scene?.sky?.isSky ? scene.sky : null;
        if (ArrayBuffer.isView(source?.data) && source.width > 0 && source.height > 0) {
            const sky = this.#iblDataSky ??= new Sky({ type: "equirect" });
            sky.params.image = source;
            return sky;
        }
        throw new TypeError('EnvironmentLight source must be "sky", a Sky or { width, height, data } HDR data.');
    }

    /**
     * Bakes an EnvironmentLight on the GPU: the source sky (or HDR panorama, through the equirect
     * sky) is drawn into the six faces of an RGBA16F cube, mipmapped, GGX-prefiltered into the
     * specular cube (roughness level / (levels - 1)), and read back at 32² per face for the SH9
     * irradiance (CPU). The BRDF LUT is drawn once per renderer. Timed in the profiler's `ibl`
     * phase and GPU scope; the read-back synchronises, so `ms` covers the GPU work.
     */
    #bakeEnvironment(light, scene) {
        const gl = this.gl;
        const record = state => { this.#ibl = state; return state.state === "ready" ? state : null; };
        const unavailable = reason => {
            this.#warnOnce(`ibl:${reason}`, `Render3D: environment lighting unavailable (${reason}); brdf: "ggx" draws without it.`);
            light.bake = { state: "unavailable", reason };
            this.stats.ibl = "unavailable";
            return record({ state: "unavailable", reason, light, version: light.version });
        };
        if (!(this.#iblFloat ??= Boolean(gl.getExtension?.("EXT_color_buffer_float")))) return unavailable("no-extension");
        const sky = this.#environmentSky(light, scene);
        if (!sky) { this.#warnOnce("ibl:no-sky", 'Render3D: EnvironmentLight source "sky" needs a scene sky; waiting for one.'); return null; }
        const prefilter = this.#iblProgram("prefilter", IBL_PREFILTER_FRAGMENT);
        const lutProgram = this.#iblLut ? null : this.#iblProgram("lut", IBL_LUT_FRAGMENT);
        if (!prefilter || (!this.#iblLut && !lutProgram)) return unavailable("program");
        // Phase 1: a bake is kept, so it waits for its programs instead of baking with a placeholder.
        if (!this.programPipeline.Ready(prefilter, lutProgram)) return null;

        const profiler = this.profiler;
        profiler?.BeginCpu("ibl");
        profiler?.BeginGpu("ibl");
        const start = performance.now();
        const data = sky === this.#iblDataSky ? sky.params.image : null;
        const size = light.size, levels = light.levels;
        const sourceSize = 2 ** Math.round(Math.log2(Math.max(4, light.sourceSize
            ?? (data ? Math.min(512, Math.max(size, 2 ** Math.ceil(Math.log2(data.width / 4)))) : size))));
        const sourceLevels = Math.log2(sourceSize) + 1;
        const faces = [gl.TEXTURE_CUBE_MAP_POSITIVE_X, gl.TEXTURE_CUBE_MAP_NEGATIVE_X, gl.TEXTURE_CUBE_MAP_POSITIVE_Y,
            gl.TEXTURE_CUBE_MAP_NEGATIVE_Y, gl.TEXTURE_CUBE_MAP_POSITIVE_Z, gl.TEXTURE_CUBE_MAP_NEGATIVE_Z];
        const ray = this.scratch.faceRay;
        const framebuffer = gl.createFramebuffer();
        let source = null, specular = null;
        const finish = () => {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.deleteFramebuffer(framebuffer);
            if (source) gl.deleteTexture(source);
            // A panorama only captured (not the scene's sky) is not kept.
            const panorama = data && scene?.sky?.params?.image !== data ? this.skyTextures.get(data) : null;
            if (panorama) { gl.deleteTexture(panorama); this.ownedTextures.delete(panorama); this.skyTextures.delete(data); }
            gl.bindVertexArray(null);
            gl.enable(gl.DEPTH_TEST);
            gl.enable(gl.CULL_FACE);
            gl.depthMask(true);
            for (const unit of [IBL_SPECULAR_UNIT, IBL_LUT_UNIT]) {
                gl.activeTexture(gl.TEXTURE0 + unit);
                gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
                gl.bindTexture(gl.TEXTURE_2D, null);
            }
            gl.activeTexture(gl.TEXTURE0);
            profiler?.EndGpu();
            profiler?.EndCpu("ibl");
        };

        // 1. The source sky into an RGBA16F cube (level 0), then its mips.
        const bound = this.#bindSky(scene, sky, scene?.camera?.position ?? ORIGIN);
        if (!bound) { finish(); return null; }
        gl.activeTexture(gl.TEXTURE0 + IBL_SPECULAR_UNIT);
        source = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, source);
        gl.texStorage2D(gl.TEXTURE_CUBE_MAP, sourceLevels, gl.RGBA16F, sourceSize, sourceSize);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.viewport(0, 0, sourceSize, sourceSize);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.BLEND);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        const { shader: skyShader, units } = bound;
        this.#set1f(skyShader, "uSkyExposure", sky.exposure ?? 1);
        this.#bindEnvironment(skyShader, scene ?? {});
        for (let face = 0; face < 6; face++) {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, faces[face], source, 0);
            if (face === 0 && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                this.#unbindSkyUnits(units); finish(); return unavailable("incomplete-framebuffer");
            }
            gl.uniformMatrix3fv(skyShader.GetUniform("uSkyRay"), false, CubeFaceRayMatrix(ray, face, sky.rotation ?? 0));
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        this.#unbindSkyUnits(units);
        gl.activeTexture(gl.TEXTURE0 + IBL_SPECULAR_UNIT);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, source);
        gl.generateMipmap(gl.TEXTURE_CUBE_MAP);

        // 2. The prefiltered specular cube: mip m holds roughness m / (levels - 1).
        gl.activeTexture(gl.TEXTURE0 + IBL_LUT_UNIT);
        specular = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, specular);
        gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels, gl.RGBA16F, size, size);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        prefilter.Use();
        this.#set1i(prefilter, "uSource", IBL_SPECULAR_UNIT);
        this.#set1f(prefilter, "uSourceSize", sourceSize);
        this.#set1f(prefilter, "uBaseLod", Math.log2(sourceSize / size));
        this.#set1f(prefilter, "uMaxLod", sourceLevels - 1);
        for (let level = 0; level < levels; level++) {
            gl.viewport(0, 0, size >> level, size >> level);
            this.#set1f(prefilter, "uRoughness", IblMipRoughness(level, levels));
            for (let face = 0; face < 6; face++) {
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, faces[face], specular, level);
                gl.uniformMatrix3fv(prefilter.GetUniform("uFaceRay"), false, CubeFaceRayMatrix(ray, face, 0));
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            }
        }

        // 3. The BRDF LUT (environment-independent: once per renderer).
        if (!this.#iblLut) {
            const lutSize = IBL_LUT_SIZE;
            const texture = gl.createTexture();
            this.ownedTextures.add(texture);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG16F, lutSize, lutSize);
            SetTargetSampling(gl, gl.LINEAR);
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                gl.deleteTexture(texture); this.ownedTextures.delete(texture); gl.deleteTexture(specular);
                finish(); return unavailable("incomplete-framebuffer");
            }
            gl.viewport(0, 0, lutSize, lutSize);
            lutProgram.Use();
            this.#set1f(lutProgram, "uLutSize", lutSize);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            this.#iblLut = { texture, size: lutSize, bytes: lutSize * lutSize * 4 };
            this.#registerTarget("iblBrdfLut", { format: "RG16F", colorSpace: "data", width: lutSize, height: lutSize, levels: 1, bytes: lutSize * lutSize * 4 });
        }

        // 4. SH9 irradiance from a 32² level of the source cube (the read-back waits for the GPU).
        const shSize = Math.min(IBL_SH_SIZE, sourceSize), shLevel = Math.log2(sourceSize / shSize);
        const pixels = [];
        for (let face = 0; face < 6; face++) {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, faces[face], source, shLevel);
            const buffer = new Float32Array(shSize * shSize * 4);
            gl.readPixels(0, 0, shSize, shSize, gl.RGBA, gl.FLOAT, buffer);
            pixels.push(buffer);
        }
        const irradiance = SH9DiffuseCoefficients(ProjectCubeSH9(pixels, shSize));
        const ms = performance.now() - start;
        finish();

        if (this.#ibl?.specular) { gl.deleteTexture(this.#ibl.specular); this.ownedTextures.delete(this.#ibl.specular); }
        this.ownedTextures.add(specular);
        let bytes = 0;
        for (let level = 0; level < levels; level++) bytes += 6 * (size >> level) ** 2 * 8;
        this.#registerTarget("iblSpecular", { format: "RGBA16F", colorSpace: "scene", cube: true, width: size, height: size, levels, bytes });
        light.bake = { state: "ready", ms, bytes: bytes + this.#iblLut.bytes, size, levels, sourceSize, lutSize: this.#iblLut.size, irradiance: Array.from(irradiance) };
        this.stats.ibl = "ready";
        return record({ state: "ready", light, version: light.version, specular, size, levels, sourceSize, irradiance, bytes, ms });
    }

    /** A precompute program (full-screen triangle), compiled once per WebGL context; null when it does not compile. */
    #iblProgram(name, fragment) {
        const key = `ibl:${name}`;
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                entry = { shader: this.#program(SKY_VERTEX, ResolveShaderIncludes(fragment), `Ibl (${name})`) };
            } catch (error) {
                entry = { error };
                console.error(`Environment lighting (${name}): ${error.message}`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /** GF_IBL textures of a draw: the specular cube and the BRDF LUT. */
    #bindIblTextures(shader) {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0 + IBL_SPECULAR_UNIT);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.frame.ibl.specular);
        this.#set1i(shader, "uIblSpecular", IBL_SPECULAR_UNIT);
        this.#bindTextureObject(shader, IBL_LUT_UNIT, "uIblBrdfLut", this.#iblLut.texture);
    }

    /** GF_IBL uniforms of a program for the frame: SH9 irradiance, intensity, levels and rotation. */
    #bindIblLighting(shader) {
        const ibl = this.frame.ibl, light = ibl.light, params = this.scratch.iblParams;
        const rotation = light.rotation ?? 0;
        params[0] = light.intensity ?? 1; params[1] = ibl.levels - 1;
        params[2] = Math.cos(-rotation); params[3] = Math.sin(-rotation);
        this.gl.uniform3fv(shader.GetUniform("uIblIrradiance[0]"), ibl.irradiance);
        this.#setVec4(shader, "uIblParams", params);
    }

    /**
     * Shared environment uniforms (gf_env) and scene fog (gf_fog) of a program, from the scene's
     * Environment state or, without one, from the scene's first directional light.
     */
    #bindEnvironment(shader, scene) {
        const state = scene.environment?.state;
        const sun = this.frame.directional;
        const sunColor = this.scratch.sunColor;
        if (state) {
            this.#set1f(shader, "uEnvTime", state.time);
            this.#set1f(shader, "uEnvDayPhase", state.phase);
            this.#setVec3(shader, "uEnvSunDirection", state.sunDirection);
            this.#setVec3(shader, "uEnvSunColor", state.sunLight);
            this.#setVec4(shader, "uEnvWind", state.wind);
        } else {
            const intensity = sun?.intensity ?? 0, color = sun?.color ?? ONE3;
            sunColor[0] = color[0] * intensity; sunColor[1] = color[1] * intensity; sunColor[2] = color[2] * intensity;
            this.#set1f(shader, "uEnvTime", performance.now() / 1000);
            this.#set1f(shader, "uEnvDayPhase", 0.5);
            this.#setVec3(shader, "uEnvSunDirection", sun?.direction ?? DOWN);
            this.#setVec3(shader, "uEnvSunColor", sunColor);
            this.#setVec4(shader, "uEnvWind", ZERO4);
        }
    }

    /** Scene fog uniforms: linear (default), exp or exp2 distance fog plus optional height fog. */
    #bindFog(shader, fog) {
        this.#setVec3(shader, 'uFogColor', fog?.color ?? ORIGIN);
        this.#set1f(shader, 'uFogNear', fog?.near ?? 0);
        this.#set1f(shader, 'uFogFar', fog?.far ?? 0);
        this.#set1i(shader, 'uFogMode', FOG_MODES[fog?.mode] ?? 0);
        this.#set1f(shader, 'uFogDensity', fog?.density ?? 0);
        const height = this.scratch.fogHeight, h = fog?.height;
        height[0] = h?.density ?? 0; height[1] = h?.base ?? 0; height[2] = h?.falloff ?? 1;
        this.#setVec3(shader, 'uFogHeight', height);
    }

    /**
     * Phase 1 (MF-02): asks for the colour-pass program of every object of the frame (all of them,
     * not only the visible ones) with the frame's features, so a camera cut or an object entering
     * the view finds its program linked. Runs again only when the scene, its object count or the
     * frame's features change. The pipeline submits these links without waiting.
     */
    #prewarmColour(scene, camera, shadowState) {
        const frame = this.frame;
        // MF-30: with shadowed (or contact) local lights in the scene, the lit programs are asked
        // for with and without GF_LOCAL_SHADOWS: frame.localShadows is null in the frames where
        // none of those lights is in view, and a light leaving or entering the view would
        // otherwise switch every lit mesh to a variant never linked (Mistfen's cinematic: 6
        // links at 24 s, when the lantern leaves the view). Their presence, not the frame's
        // state, keys the prewarm.
        const contactLights = Boolean(this.#contactShadows?.enabled && this.#contactShadows.intensity > 0 && this.#contactShadows.localLights);
        const shadowedLocals = Boolean(this.#localShadows?.enabled) && [frame.allPoints, frame.allSpots].some(list => list.some(light => light.castShadow || (contactLights && light.contactShadows)));
        // The shadow flags (VARIANT bits, below 2^31) times 2^9, plus one bit per feature.
        const features = (frame.shadowFlags ?? 0) * 512 + (frame.gtao ? 1 : 0) + (frame.decals ? 2 : 0) + (frame.contact ? 4 : 0)
            + (frame.ssr ? 8 : 0) + (frame.waterSsr ? 16 : 0) + (shadowedLocals || frame.localShadows ? 32 : 0) + (frame.clustered ? 64 : 0)
            + (frame.probes ? 128 : 0) + (frame.ibl ? 256 : 0);
        const done = this.#prewarmed, objects = frame.objects;
        if (done.scene === scene && done.count === objects.length && done.features === features) return;
        done.scene = scene; done.count = objects.length; done.features = features;
        const { gtao, contact, ssr, decals, localShadows } = frame;
        try {
            // Program requests only (#drawMesh prepare mode binds nothing): a truthy stand-in is enough.
            for (const local of shadowedLocals ? [localShadows, localShadows ? null : LOCAL_SHADOWS_PREWARM] : [localShadows]) {
                frame.localShadows = local;
                for (const mesh of objects) {
                    const material = mesh.material;
                    if (!PREWARMED_TYPES.has(material?.type)) continue;
                    // Transparent meshes draw after the opaque ones, without the opaque pass's inputs.
                    const transparent = Boolean(material.transparent);
                    frame.gtao = transparent ? null : gtao; frame.contact = transparent ? null : contact;
                    frame.ssr = transparent ? null : ssr; frame.decals = transparent ? null : decals;
                    this.#drawMesh(mesh, scene, camera, shadowState, true);
                }
                // MF-05: the planar reflection's programs (no AO, contact, SSR or decals; the sun's
                // cascades through 3x3 PCF), for the meshes it reflects.
                if (Number.isFinite(scene.planarReflection?.height)) {
                    const shadowFlags = frame.shadowFlags;
                    frame.gtao = frame.contact = frame.ssr = frame.decals = null;
                    frame.shadowFlags = shadowFlags & ~(VARIANT.shadowPcss | VARIANT.shadowPoisson);
                    try {
                        for (const mesh of objects) {
                            const material = mesh.material;
                            if (!PREWARMED_TYPES.has(material?.type)) continue;
                            if (material.planarReflection || mesh.reflect === false || this.#reflectsInPuddles(material)) continue;
                            this.#drawMesh(mesh, scene, camera, shadowState, true);
                        }
                    } finally {
                        frame.shadowFlags = shadowFlags;
                    }
                }
            }
        } finally {
            Object.assign(frame, { gtao, contact, ssr, decals, localShadows });
        }
    }

    /**
     * MF-30: asks for the TAA / motion-blur velocity program of every opaque mesh of the frame (all
     * of them, not only the visible ones) that #drawTaaVelocity would draw once it moves, and the
     * previous-position variant for geometry already rewritten on the CPU (skinning, morphs, cloth,
     * hair). A mesh's velocity program is otherwise asked for in the first frame it moves, which is
     * the first frame of gameplay (nothing moves while the loading screen holds it). Runs again only
     * when the scene or its object count changes; the pipeline submits these links without waiting.
     */
    #prewarmVelocity(scene) {
        const done = this.#prewarmedVelocity, objects = this.frame.objects;
        if (done.scene === scene && done.count === objects.length) return;
        done.scene = scene; done.count = objects.length;
        for (const mesh of objects) {
            const material = mesh.material ?? {};
            if (material.type === "celestial" || material.transparent || (material.type === "shader" && material.domain === "post")) continue;
            if (material.asset?.render.depthWrite === false) continue;
            if (mesh.isInstancedMesh && !mesh.count) continue;
            const geometryData = this.#meshGeometry(mesh);
            const flags = this.#meshVariant(mesh, geometryData) & VELOCITY_FLAGS;
            this.#velocityProgram(flags);
            const deformed = !mesh.isInstancedMesh && (geometryData.version > 0 || Boolean(mesh.modelPart?.morphTargets?.length));
            if (deformed) this.#velocityProgram(flags | VELOCITY_PREV_POSITION);
        }
    }

    /**
     * MF-04/MF-06: whether a lit draw goes through the colour pass's cut-out depth pre-pass: an
     * opaque, depth-writing built-in material with an alpha test, drawn without alpha-to-coverage
     * (whose coverage is per sample) and outside the SSR pre-pass.
     */
    #cutsOut(material, flags) {
        if (!(flags & VARIANT.alphaTest) || (flags & (VARIANT.alphaCoverage | VARIANT.ssrGbuffer))) return false;
        if (material.transparent || material.type === "shader" || material.type === "unlit" || material.type === "celestial") return false;
        return material.asset?.render.depthWrite !== false;
    }

    /**
     * `cutout`: 0 a plain draw; CUTOUT_DEPTH the cut-out's depth (its program with `uCutoutDepth`,
     * colour writes off; false when the mesh is no cut-out or its program is not linked yet, so it
     * draws plainly in the colour pass); CUTOUT_COLOUR its colour over that depth (depth EQUAL, no
     * depth write). Returns true when it drew.
     */
    #drawMesh(mesh, scene, camera, shadowState, prepare = false, cutout = 0) {
        let material = mesh.material ?? {};
        if (material.type === "shader" && material.domain === "post") return;
        if (mesh.isInstancedMesh && !mesh.count) return;
        const geometryData = this.#meshGeometry(mesh);
        let flags = this.#meshVariant(mesh, geometryData);
        // G14: the SSR pre-pass draws the surface code of the mesh's own program (see #drawSsr).
        if (this.frame.ssrGbuffer) {
            // AAA-06: the decals' roughness and normals reach the reflections too.
            if (this.frame.decals && !(flags & NO_DECAL_FLAGS) && (DecalLayersOf(mesh) & this.frame.decals.mask)) flags |= VARIANT.decals;
            return this.#drawSsrGbufferMesh(mesh, material, geometryData, flags, scene, camera, shadowState);
        }
        let probes = null;
        if (material.type !== "unlit" && material.type !== "celestial") {
            flags |= this.frame.shadowFlags;
            // G7: opaque lit meshes of the main pass read the frame's ambient occlusion.
            if (this.frame.gtao && !material.transparent) flags |= VARIANT.gtao;
            // AAA-04: a foliage cut-out over multisampled samples goes to alpha-to-coverage.
            if ((flags & VARIANT.foliage) && material.alphaTest > 0 && this.#passMultisampled()) flags |= VARIANT.alphaCoverage;
            // AAA-02: GF_IBL meshes take the probes around them and (opaque, main pass) the frame's SSR.
            if ((flags & VARIANT.ibl) && !(flags & NO_REFLECTION_FLAGS)) {
                if (this.frame.probes) {
                    probes = SelectProbes(this.frame.probes, this.renderQueue.WorldSphere(mesh, this.scratch.sphere), this.#probeReady, this.frame.probeSelection);
                    if (probes.length) flags |= VARIANT.probes;
                }
                if (this.frame.ssr && !material.transparent) flags |= VARIANT.ssr;
            }
            // Water SSR: a WaterMaterial with `ssr` traces its own rays (see WaterSsrVariant.js).
            if ((flags & VARIANT.water) && this.frame.waterSsr && material.ssr !== false) flags |= VARIANT.ssr;
            // AAA-06: the receivers of this frame's decals read the decal buffer.
            if (this.frame.decals && !(flags & NO_DECAL_FLAGS) && (DecalLayersOf(mesh) & this.frame.decals.mask)) flags |= VARIANT.decals;
            // AAA-09: shadows of the frame's local lights (every pass) and contact shadows (opaque, main pass).
            if ((this.frame.localShadows || this.frame.contact) && material.receiveShadow !== false && mesh.receiveShadow !== false) {
                if (this.frame.localShadows) flags |= VARIANT.localShadows;
                if (this.frame.contact && !material.transparent) flags |= VARIANT.contact;
            }
            // #181: the point and spot lights of the fragment's cluster.
            if (this.frame.clustered) flags |= VARIANT.clustered;
        }
        if (prepare) {
            this.#getShaderForMaterial(material, flags);
            return;
        }
        if (cutout === CUTOUT_DEPTH && !this.#cutsOut(material, flags)) return false;
        let shader = this.#getShaderForMaterial(material, flags);
        // The pre-pass never waits nor counts a skipped draw: the colour pass draws the mesh plainly.
        if (cutout === CUTOUT_DEPTH && !shader?.ready) return false;
        if (!shader) {
            // The ShaderMaterial's program failed to compile (reported once): draw it magenta.
            shader = this.#variantOf("standard", this.standardShader, flags);
            material = { type: "standard", albedoColor: [1, 0, 1, 1], roughness: 1 };
        }
        // Phase 1 (MF-01): a program still linking is not waited for: the mesh is skipped (counted).
        if (!shader?.ready && !(shader && this.programPipeline.Settle(shader))) return false;
        if (cutout !== CUTOUT_DEPTH) this.programPipeline.frame.objects++;
        const gl = this.gl;
        const geometry = this.#getGeometryState(geometryData);
        const model = mesh.transform.GetMatrix(this.scratch.model);
        const packs = mesh.isInstancedMesh && (mesh.cullInstances || mesh.lod);
        let copies = mesh.isInstancedMesh ? mesh.count : 0;
        if (packs) {
            copies = this.#packInstances(mesh, geometry, model, mesh.cullInstances ? this.#passPlanes(camera) : null, cutout !== CUTOUT_DEPTH);
            if (this.instanceStats.counting && cutout !== CUTOUT_DEPTH) {
                this.instanceStats.instances += copies;
                this.instanceStats.triangles += geometry.count / 3 * copies;
            }
            if (!copies) return false;
        }

        shader.Use();
        gl.bindVertexArray(mesh.isInstancedMesh ? this.#getInstanceState(mesh, geometry, packs).vao : geometry.vao);
        if (flags & VARIANT.skinned) this.#bindSkin(shader, mesh.skin);

        this.#setMatrix(shader, "uModel", model);
        // Camera, fog, clip plane and light matrix are the same for the whole pass: once per program.
        const stamp = this.#stampOf(shader);
        if (stamp.pass !== this.passSerial) {
            stamp.pass = this.passSerial;
            this.#setMatrix(shader, "uView", camera.viewMatrix);
            this.#setMatrix(shader, "uProjection", camera.projectionMatrix);
            this.#bindFog(shader, scene.fog);
            this.#bindEnvironment(shader, scene);
            this.#setVec3(shader, 'uCameraPosition', camera.position);
            this.#set1i(shader, 'uReflectionClip', this.reflectionClip === undefined ? 0 : 1);
            this.#set1f(shader, 'uReflectionClipHeight', this.reflectionClip ?? 0);
            this.#setMatrix(shader, "uLightViewProjection", shadowState?.matrix ?? this.lightViewProjection);
            if (flags & (VARIANT.wind | VARIANT.foliage)) this.#bindWindForce(shader, scene);
            if (flags & VARIANT.grass) this.#bindGrassCamera(shader);
            if (flags & VARIANT.gtao) this.#bindGtao(shader);
            if (flags & VARIANT.ssr) {
                if (flags & VARIANT.water) this.#bindWaterSsr(shader, flags, camera);
                else this.#bindSsr(shader);
            }
            if (flags & VARIANT.decals) this.#bindDecals(shader);
            if (flags & VARIANT.localShadows) this.#bindLocalShadows(shader);
            if (flags & VARIANT.contact) this.#bindTextureObject(shader, CONTACT_UNIT, "uContactShadowMap", this.frame.contact.mask);
            if (ClusteredPrograms.has(shader)) this.#bindClusters(shader, camera);
        }
        gl.depthMask(!material.transparent && material.asset?.render.depthWrite !== false && cutout !== CUTOUT_COLOUR);
        if (flags & VARIANT.alphaTest) this.#set1i(shader, "uCutoutDepth", cutout === CUTOUT_DEPTH ? 1 : 0);
        if (cutout === CUTOUT_DEPTH) gl.colorMask(false, false, false, false);
        else if (cutout === CUTOUT_COLOUR) gl.depthFunc(gl.EQUAL);
        // AAA-04: two-sided foliage draws its back faces too (lit with flipped normals).
        const cull = material.twoSided ? "none" : material.asset?.render.cull ?? "back";
        if (cull === "none") gl.disable(gl.CULL_FACE);
        else if (cull === "front") gl.cullFace(gl.FRONT);

        if (material.transparent) {
            gl.enable(gl.BLEND);
            // Additive blending (glows, sparks) adds light instead of covering what is behind.
            if ((material.blend ?? material.asset?.render.blend) === "additive") gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
            else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        } else {
            gl.disable(gl.BLEND);
        }

        if (material.type === "shader") {
            this.#setMatrix(shader, "uNormalMatrix", this.#normalMatrix(model));
            this.#bindShaderMaterial(shader, material, mesh, scene, shadowState, camera, flags);
            // SHD-01: a ggx surface graph reads the environment light, the probes around it and the SSR map.
            if (flags & VARIANT.ibl) this.#bindIblTextures(shader);
            if (flags & VARIANT.probes) this.#bindProbes(shader, probes);
        } else if (material.type === "unlit") {
            this.#bindUnlitMaterial(shader, material);
        } else if (material.type === "celestial") {
            this.#setMatrix(shader, "uNormalMatrix", this.#normalMatrix(model));
            this.#bindCelestialMaterial(shader, material, scene);
        } else {
            this.#setMatrix(shader, "uNormalMatrix", this.#normalMatrix(model));
            this.#bindStandardMaterial(shader, material, mesh, shadowState);
            if (flags & VARIANT.wet) this.#bindWet(shader, material);
            if (flags & VARIANT.ripples) this.#bindRipples(shader, material);
            if (flags & (VARIANT.wind | VARIANT.alphaTest | VARIANT.water)) this.#bindMaterialVariant(shader, material, scene, flags, camera);
            if (flags & VARIANT.wetBand) this.#bindWetBand(shader, material);
            if (flags & VARIANT.interior) this.#bindInterior(shader, material);
            if (flags & VARIANT.pbr) this.#set1i(shader, "uOrmOcclusion", material.ormOcclusion === false ? 0 : 1);
            if (flags & VARIANT.ibl) this.#bindIblTextures(shader);
            if (flags & VARIANT.probes) this.#bindProbes(shader, probes);
            if (flags & VARIANT.terrainLayers) this.#bindTerrainLayers(shader, material, model);
            else if (flags & VARIANT.splat) this.#bindSplat(shader, material);
            if (flags & VARIANT.foliage) this.#bindFoliage(shader, material, mesh, flags, true);
            this.#bindLights(shader, scene, shadowState, flags);
            if (this.frame.perObject && !ClusteredPrograms.has(shader)) this.#bindObjectLights(shader, mesh);
        }
        if (flags & VARIANT.localShadows) this.#bindLocalShadowSlots(shader, mesh);

        const coverage = (flags & VARIANT.alphaCoverage) !== 0;
        if (coverage) {
            // The coverage is the written alpha: keep the target's own alpha.
            gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
            gl.colorMask(true, true, true, false);
        }
        this.#drawGeometry(geometry, mesh, copies);
        if (coverage) {
            gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
            gl.colorMask(true, true, true, true);
        }

        gl.bindVertexArray(null);
        gl.depthMask(true);
        if (cutout === CUTOUT_DEPTH) gl.colorMask(true, true, true, true);
        else if (cutout === CUTOUT_COLOUR) gl.depthFunc(gl.LEQUAL);
        if (cull === "none") gl.enable(gl.CULL_FACE);
        else if (cull === "front") gl.cullFace(gl.BACK);
        return true;
    }

    /** Inverse-transpose of a model matrix, in the scratch normal matrix. */
    #normalMatrix(model) {
        const normal = Mat4.copy(this.scratch.normal, model);
        if (Mat4.invert(normal, normal)) Mat4.transpose(normal, normal);
        return normal;
    }

    #getShaderForMaterial(material, flags = 0) {
        if (material.type === "shader") return this.#getMaterialProgram(material.asset, "main", flags & SHADER_MATERIAL_FLAGS);
        if (material.type === "unlit") return this.#variantOf("unlit", this.unlitShader, flags & DEFORM_FLAGS);
        if (material.type === "celestial") return this.celestialShader;
        return this.#variantOf("standard", this.standardShader, flags, MaterialSamplerMask(material));
    }

    /**
     * The fragment sampler budget of a composed lit program (MAX_TEXTURE_IMAGE_UNITS, 16 on ANGLE /
     * D3D11): its fragment when it fits; past it, first the lossless packing (the material maps
     * absent from `maps` share uAlbedoMap's unit: the program is then built per mask), then
     * SAMPLER_BUDGET_DROPS in order, with a warning. Returns the fragment to link, or the program
     * drawn in its place.
     */
    #fitSamplerBudget(name, base, flags, maps, lean, memo, fragment) {
        const limit = this.#fragmentUnits;
        let units = FragmentSamplerUnits(fragment);
        if (units <= limit) return fragment;
        if (lean === ALL_MATERIAL_SAMPLERS && maps !== ALL_MATERIAL_SAMPLERS) {
            this.#leanFlags.add(flags);
            return this.#variantOf(name, base, flags, maps);
        }
        if (lean !== ALL_MATERIAL_SAMPLERS) {
            const shared = ShareAbsentMaterialSamplers(fragment, lean);
            if (shared !== null) {
                fragment = shared;
                units = FragmentSamplerUnits(fragment);
                if (units <= limit) return fragment;
            }
        }
        const drop = SAMPLER_BUDGET_DROPS.find(([flag]) => flags & flag);
        // Nothing left to drop: the link decides (and its own fallback warns).
        if (!drop) return fragment;
        this.#warnOnce(`sampler-budget:${name}:${memo}`, `Render3D: the ${name} program (variant ${memo}) needs ${units} fragment texture units, more than this GPU's MAX_TEXTURE_IMAGE_UNITS (${limit}) even with its absent material maps sharing one unit; it draws without ${drop[1]}.`);
        return this.variantShaders[name][memo] = this.#variantOf(name, base, flags & ~drop[0], maps);
    }

    /**
     * The VARIANT flags a mesh draws with: skinned (a GpuSkin and skin attributes), instanced, and
     * the opt-in features of its lit material (`vertexColors` with a COLOR_0, `wind`, `alphaTest`,
     * a WaterMaterial, `brdf: "ggx"` on a StandardMaterial). Each program keeps only the flags it understands.
     */
    #meshVariant(mesh, geometry) {
        let flags = (mesh.skin && geometry?.skinJoints ? VARIANT.skinned : 0) | (mesh.isInstancedMesh ? VARIANT.instanced : 0);
        const material = mesh.material;
        // SHD-01: a surface graph with render.brdf "ggx" is lit like a ggx StandardMaterial (IBL, probes, SSR).
        if (material?.type === "shader" && material.domain === "surface" && material.asset?.render.brdf === "ggx") {
            flags |= this.frame.ibl ? VARIANT.pbr | VARIANT.ibl : VARIANT.pbr;
        }
        if (material && material.type !== "shader" && material.type !== "unlit" && material.type !== "celestial") {
            if (material.vertexColors && geometry?.colors?.length) flags |= VARIANT.vertexColor;
            if (material.isFoliageMaterial) {
                // AAA-04: COLOR_0 holds the wind weights (windMask "auto" with colours, or "vertexColor").
                flags |= VARIANT.foliage;
                if (material.windMask !== "height" && geometry?.colors?.length) flags |= VARIANT.vertexColor | VARIANT.foliageMask;
                if (mesh.grass && mesh.isInstancedMesh) flags |= VARIANT.grass;
            } else if (material.wind) flags |= VARIANT.wind;
            if (material.alphaTest > 0) flags |= VARIANT.alphaTest;
            if (material.isWaterMaterial) {
                flags |= VARIANT.water;
                // G16: absorption and refraction while the main pass has the scene copy.
                if (material.readsScene === true && this.frame.sceneCopy) flags |= VARIANT.sceneCopy;
                // AAA-10: flow that varies over the surface (a flow map, or the vertex flow of a river).
                if (material.flowActive === true && (!material.vertexFlow || material.flowMap || (flags & VARIANT.vertexColor))) flags |= VARIANT.flow;
            }
            // AAA-10: a wet band along the water (a terrain's baked distances).
            if (material.wetBand && !mesh.isInstancedMesh && geometry?.wetDistances?.length === geometry.vertexCount) flags |= VARIANT.wetBand;
            if (material.brdf === "ggx" && (material.type === "standard" || material.isFoliageMaterial)) {
                flags |= this.frame.ibl ? VARIANT.pbr | VARIANT.ibl : VARIANT.pbr;
                // SC1-05 / SC2-10: wetness (its own or the weather's) on a ggx StandardMaterial (SurfaceMaterial applies its own).
                if (SurfaceWetness(material, this.frame.wetness) > 0 && !material.surface && !material.isFoliageMaterial) {
                    flags |= VARIANT.wet;
                    // DEM-02: rain ripples on its puddles.
                    if (material.puddleMask && material.puddleRipples > 0) flags |= VARIANT.ripples;
                }
            }
            // SC1-07: a TerrainMaterial blends its splat layers by the RGBA vertex colour.
            if (material.isTerrainMaterial && (flags & VARIANT.vertexColor) && geometry.colors.length === geometry.vertexCount * 4) {
                flags |= VARIANT.splat;
                // AAA-05: rules, layer maps, triplanar, height blend, hex tiling or detail fade.
                if (material.layered) flags |= VARIANT.terrainLayers;
            }
            // #181: rooms behind a window pane (interior mapping).
            if (material.interior && material.type === "standard" && !(flags & NO_INTERIOR_FLAGS)) flags |= VARIANT.interior;
        }
        return flags;
    }

    /**
     * Every program of the renderer comes from the context's ProgramPipeline (the one compile path):
     * pending until linked, unless the frame is synchronous. A known compile or link error throws, so
     * the caller's fallback runs. `kind` "object" marks per-mesh programs (see ProgramPipeline).
     */
    #program(vertex, fragment, label, kind = "pass") {
        return this.programPipeline.Request(vertex, fragment, label, kind);
    }

    /** A built-in program, compiled once per WebGL context (compile errors throw). */
    #builtin(vertex, fragment, label) {
        const key = `${vertex}\u0000${fragment}`;
        let shader = this.builtinPrograms.get(key);
        if (!Live(shader)) this.builtinPrograms.set(key, shader = this.#program(vertex, fragment, label));
        return shader;
    }

    /**
     * The base programs (`standardShader`, `unlitShader`, `shadowShader`, `celestialShader`), compiled
     * again when something deleted them: a tool that swapped in its own program and disposed the
     * shared one, or a release of the context's programs while this renderer still draws.
     */
    #checkBasePrograms() {
        for (const name of BASE_PROGRAMS) {
            const field = `${name}Shader`;
            if (!Live(this[field])) this[field] = this.#builtin(...this.builtinSources[name], `${name[0].toUpperCase()}${name.slice(1)}Shader`);
        }
    }

    /**
     * A built-in program ("standard", "unlit", "shadow") compiled with variant defines (base when
     * flags is 0). `maps` is the MaterialSamplerMask of the drawn material: a lit program past the
     * GPU's fragment sampler budget is built once per mask, its absent material maps sharing one
     * unit (see #fitSamplerBudget); every other program ignores it.
     */
    #variantOf(name, base, flags, maps = ALL_MATERIAL_SAMPLERS) {
        if (!flags) return base;
        const lean = maps !== ALL_MATERIAL_SAMPLERS && this.#leanFlags.has(flags) ? maps : ALL_MATERIAL_SAMPLERS;
        const memo = lean === ALL_MATERIAL_SAMPLERS ? flags : `${flags}/${lean}`;
        // Memoized per renderer: the shared key below spans the whole shader sources.
        const known = (this.variantShaders[name] ??= [])[memo];
        if (Live(known)) return known;
        const [vertex, fragment] = this.builtinSources[name];
        const key = `${memo}\u0000${vertex}\u0000${fragment}`;
        let entry = this.variantPrograms.get(key);
        if (entry?.failed) return null;
        if (!entry || !Live(entry.shader)) {
            try {
                let variantFragment = DefineVariant(fragment, flags);
                let variantVertex = DefineVariant(vertex, flags);
                if (flags & VARIANT.foliage) {
                    // AAA-04: first, so the later edits find their own lines unchanged.
                    const foliageVertex = FoliageVertex(variantVertex), foliageFragment = FoliageFragment(variantFragment);
                    if (foliageVertex === null || foliageFragment === null) return this.#noEditPoint(name, key, "GF_FOLIAGE");
                    variantVertex = foliageVertex; variantFragment = foliageFragment;
                }
                if (flags & VARIANT.interior) {
                    // #181: before GF_PBR and the later edits (it rewrites the base colour and emissive lines).
                    const interiorVertex = InteriorVertex(variantVertex), interiorFragment = InteriorFragment(variantFragment);
                    if (interiorVertex === null || interiorFragment === null) return this.#noEditPoint(name, key, "GF_INTERIOR");
                    variantVertex = interiorVertex; variantFragment = interiorFragment;
                }
                if (flags & VARIANT.pbr) {
                    variantFragment = PbrFragment(variantFragment);
                    if (variantFragment === null) return this.#noEditPoint(name, key, "GF_PBR");
                    if (flags & VARIANT.ibl) variantFragment = IblFragment(variantFragment);
                    if (flags & VARIANT.wet) {
                        const wet = WetFragment(variantFragment);
                        if (wet === null) return this.#noEditPoint(name, key, "GF_WET");
                        variantFragment = wet;
                        if (flags & VARIANT.ripples) {
                            const ripples = RipplesFragment(variantFragment);
                            if (ripples === null) return this.#noEditPoint(name, key, "GF_PUDDLE_RIPPLES");
                            variantFragment = ripples;
                        }
                    }
                }
                if (flags & VARIANT.terrainLayers) {
                    const layers = TerrainLayersFragment(variantFragment);
                    if (layers === null) return this.#noEditPoint(name, key, "GF_TERRAIN_LAYERS");
                    variantFragment = layers;
                } else if (flags & VARIANT.splat) {
                    const splat = SplatFragment(variantFragment);
                    if (splat === null) return this.#noEditPoint(name, key, "GF_SPLAT");
                    variantFragment = splat;
                }
                if (flags & VARIANT.wetBand) {
                    // AAA-10: before decals (a puddle decal composes over the wet ground).
                    const bandVertex = WetBandVertex(variantVertex), bandFragment = WetBandFragment(variantFragment);
                    if (bandVertex === null || bandFragment === null) return this.#noEditPoint(name, key, "GF_WET_BAND");
                    variantVertex = bandVertex; variantFragment = bandFragment;
                }
                if (flags & VARIANT.sceneCopy) {
                    const water = WaterDepthFragment(variantFragment);
                    if (water === null) return this.#noEditPoint(name, key, "GF_SCENE_COPY");
                    variantFragment = water;
                }
                if (flags & VARIANT.flow) {
                    // AAA-10: after GF_SCENE_COPY (its depth path and foam cover are set by the flow water).
                    const flow = FlowFragment(variantFragment);
                    if (flow === null) return this.#noEditPoint(name, key, "GF_FLOW");
                    variantFragment = flow;
                }
                if (flags & VARIANT.decals) {
                    // AAA-06: after the surface code (splat / terrain layers), before GF_SSR_GBUFFER.
                    const decals = DecalFragment(variantFragment);
                    if (decals === null) return this.#noEditPoint(name, key, "GF_DECALS");
                    variantFragment = decals;
                }
                if (flags & SHADOW_VARIANTS) {
                    const shadow = ShadowFragment(variantFragment);
                    if (shadow === null) return this.#noEditPoint(name, key, "GF_SHADOW");
                    variantFragment = shadow;
                }
                if (flags & VARIANT.gtao) {
                    const gtao = GtaoLitFragment(variantFragment);
                    if (gtao === null) return this.#noEditPoint(name, key, "GF_GTAO");
                    variantFragment = gtao;
                }
                if (flags & VARIANT.clustered) {
                    // #181: before AAA-09's edits (they shadow the cluster loop's lights by their records).
                    const clustered = ClusteredLightingFragment(variantFragment);
                    if (clustered === null) return this.#noEditPoint(name, key, "GF_CLUSTERED");
                    variantFragment = clustered;
                }
                if (flags & LOCAL_SHADOW_VARIANTS) {
                    // AAA-09: the local lights' shadow lookups and the contact mask in gfLighting().
                    const edited = this.#localShadowEdits(variantFragment, flags);
                    if (edited === null) return this.#noEditPoint(name, key, "GF_LOCAL_SHADOWS / GF_CONTACT_SHADOWS");
                    variantFragment = edited;
                }
                if ((flags & VARIANT.ssr) && (flags & VARIANT.water)) {
                    // Water SSR: the water's own rays (after GF_SCENE_COPY and GF_FLOW, whose sources it reads).
                    const reflection = WaterSsrFragment(variantFragment);
                    if (reflection === null) return this.#noEditPoint(name, key, "GF_SSR (water)");
                    variantFragment = reflection;
                } else if (flags & (VARIANT.probes | VARIANT.ssr)) {
                    // AAA-02: after GF_WET, so the puddle's subtraction is rewritten too.
                    const reflection = ReflectionFragment(variantFragment);
                    if (reflection === null) return this.#noEditPoint(name, key, "GF_PROBES / GF_SSR");
                    variantFragment = reflection;
                }
                if (flags & VARIANT.ssrGbuffer) {
                    const gbuffer = SsrGbufferFragment(variantFragment);
                    if (gbuffer === null) {
                        // The caller draws the mesh with the plain SSR occluder program instead.
                        this.variantPrograms.set(key, { shader: null, failed: true });
                        return null;
                    }
                    variantFragment = gbuffer;
                }
                if (name === "standard" && this.#fragmentUnits !== Infinity) {
                    const fit = this.#fitSamplerBudget(name, base, flags, maps, lean, memo, variantFragment);
                    if (typeof fit !== "string") return fit;
                    variantFragment = fit;
                }
                const label = `${name} variant ${memo}`;
                entry = { shader: this.#program(variantVertex, variantFragment, label, "object") };
                if (flags & VARIANT.clustered) ClusteredPrograms.add(entry.shader);
            } catch (error) {
                if ((flags & VARIANT.ssr) && (flags & VARIANT.water)) {
                    // Water SSR first (its uniforms, or its two samplers without the scene copy, past the GPU's fragment limit).
                    this.#warnOnce(`water-ssr-link:${key}`, `Render3D: the ${name} water program does not compile with screen-space reflections (${error.message}); it draws without them.`);
                    const fallback = this.#variantOf(name, base, flags & ~VARIANT.ssr, maps);
                    if (fallback) this.variantPrograms.set(key, { shader: fallback });
                    return this.variantShaders[name][memo] = fallback;
                }
                // AAA-09: one sampler (or uniform vector) past the GPU's fragment limit (e.g. layered
                // terrain with IBL, AO and decals): contact shadows go first, then local shadows.
                const drop = flags & VARIANT.contact ? VARIANT.contact : flags & VARIANT.localShadows ? VARIANT.localShadows : 0;
                if (drop) {
                    this.#warnOnce(`local-shadows-link:${key}`, `Render3D: the ${name} program does not compile with ${drop === VARIANT.contact ? "contact" : "local"} shadows (${error.message}); it draws without them.`);
                    const fallback = this.#variantOf(name, base, flags & ~drop, maps);
                    if (fallback) this.variantPrograms.set(key, { shader: fallback });
                    return this.variantShaders[name][memo] = fallback;
                }
                if (flags & VARIANT.clustered) {
                    // #181: likewise, after the local and contact shadows: the 4 + 2 light uniforms.
                    this.#warnOnce(`clustered-link:${key}`, `Render3D: the ${name} program does not compile with clustered lighting (${error.message}); it draws with 4 point + 2 spot lights.`);
                    const fallback = this.#variantOf(name, base, flags & ~VARIANT.clustered, maps);
                    if (fallback) this.variantPrograms.set(key, { shader: fallback });
                    return this.variantShaders[name][memo] = fallback;
                }
                if (flags & VARIANT.decals) {
                    // AAA-06: e.g. one sampler past the GPU's fragment limit (layered terrain with everything on).
                    this.#warnOnce(`decals-link:${key}`, `Render3D: the ${name} program does not compile with decals (${error.message}); it draws without them.`);
                    const fallback = this.#variantOf(name, base, flags & ~VARIANT.decals, maps);
                    if (fallback) this.variantPrograms.set(key, { shader: fallback });
                    return this.variantShaders[name][memo] = fallback;
                }
                // A variant that does not compile (overrides are checked for gf_deform at start): the base program, logged.
                this.#warnOnce(`variant:${key}`, `Render3D: the ${name} shader has no skinning/instancing variant (${error.message}).`);
                entry = { shader: base };
            }
            this.variantPrograms.set(key, entry);
        }
        this.variantShaders[name][memo] = entry.shader;
        return entry.shader;
    }

    /**
     * One draw of a geometry state: `instances` copies of an InstancedMesh (all of them unless it
     * packs its visible instances), otherwise one copy.
     */
    #drawGeometry(geometry, mesh, instances = mesh?.isInstancedMesh ? mesh.count : 0) {
        const gl = this.gl;
        if (instances) {
            if (geometry.indexed) gl.drawElementsInstanced(gl.TRIANGLES, geometry.count, geometry.indexType, 0, instances);
            else gl.drawArraysInstanced(gl.TRIANGLES, 0, geometry.count, instances);
        } else if (geometry.indexed) {
            gl.drawElements(gl.TRIANGLES, geometry.count, geometry.indexType, 0);
        } else {
            gl.drawArrays(gl.TRIANGLES, 0, geometry.count);
        }
        this.drawCalls++;
        const pass = this.passCounter;
        if (pass) {
            const copies = instances || 1;
            pass.drawCalls++;
            pass.triangles += geometry.count / 3 * copies;
            pass.vertices += geometry.count * copies;
        }
    }

    /** Counts a full-screen triangle in a pass's counters (profiling only). */
    #countFullScreen(name) {
        const pass = this.profiler?.passes?.[name];
        if (pass) { pass.drawCalls++; pass.triangles++; pass.vertices += 3; }
    }

    /** Uploads a GpuSkin's joint palette (once per pose) and binds it to the program. */
    #bindSkin(shader, skin) {
        const gl = this.gl;
        let state = this.skinTextures.get(skin);
        if (!state) {
            const texture = gl.createTexture();
            this.ownedTextures.add(texture);
            state = { texture, version: -1, rows: 0 };
            this.skinTextures.set(skin, state);
        }
        gl.activeTexture(gl.TEXTURE0 + JOINT_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, state.texture);
        if (state.version !== skin.version) {
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            if (state.rows !== skin.jointCount) {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, skin.jointCount, 0, gl.RGBA, gl.FLOAT, skin.palette);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                state.rows = skin.jointCount;
            } else {
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, skin.jointCount, gl.RGBA, gl.FLOAT, skin.palette);
            }
            state.version = skin.version;
        }
        this.#set1i(shader, "uJointMatrices", JOINT_UNIT);
    }

    /**
     * Picks the level of every instance of the frame's LOD-grouped InstancedMeshes (`mesh.lod`)
     * for the main camera, once per group, before any pass (shadow and reflection draw the levels
     * the camera sees, as the WebGPU pilot of PR #49 does). Meshes with a `meshLod` get the
     * geometry of their level the same way, and leave the frame's objects (every pass) when their
     * level draws nothing.
     */
    #selectInstanceLods(objects, camera) {
        const serial = this.frame.serial;
        let start = 0;
        const grass = this.grassStats;
        grass.fields = grass.chunks = grass.blades = grass.ms = 0;
        let meshLods = 0, lodCulled = 0, kept = 0;
        for (const mesh of objects) {
            const chain = mesh.isInstancedMesh ? null : mesh.meshLod;
            if (chain) {
                if (!start) start = performance.now();
                meshLods++;
                if (chain.frame !== serial) {
                    chain.frame = serial;
                    chain.Select(mesh.transform.GetMatrix(this.scratch.model), camera.position, camera.projectionMatrix);
                }
                const geometry = chain.geometry;
                if (!geometry) { lodCulled++; continue; }
                mesh.geometry = geometry;
            }
            objects[kept++] = mesh;
            // AAA-04: a Grass3D picks its chunks' blade counts and detail once per frame, for the main camera.
            const field = mesh.isInstancedMesh ? mesh.grass : null;
            if (field && field.frame !== serial) {
                const begin = performance.now();
                field.frame = serial;
                field.Select(camera);
                grass.fields++; grass.chunks += field.stats.chunks; grass.blades += field.stats.blades;
                grass.ms += performance.now() - begin;
            }
            const lod = mesh.isInstancedMesh ? mesh.lod : null;
            if (!lod || lod.frame === serial) continue;
            if (!start) start = performance.now();
            lod.frame = serial;
            lod.Select(mesh.transform.GetMatrix(this.scratch.model), camera.position, camera.projectionMatrix);
        }
        objects.length = kept;
        if (start) this.instanceStats.cullMs += performance.now() - start;
        const stats = this.meshLodStats;
        stats.meshes = meshLods; stats.culled = lodCulled;
    }

    /** Normalised planes of a pass camera's frustum (once per pass). */
    #passPlanes(camera) {
        const cache = this.instancePlanes;
        if (cache.serial !== this.passSerial) {
            cache.serial = this.passSerial;
            FrustumPlanes(Mat4.multiply(this.scratch.instanceClip, camera.projectionMatrix, camera.viewMatrix), cache.planes);
        }
        return cache.planes;
    }

    /**
     * Packs the instances a pass draws of a culling / LOD InstancedMesh and uploads them to its
     * instance buffers (streamed: each pass sends its own). Returns how many.
     */
    #packInstances(mesh, geometry, model, planes, counted = true) {
        const start = performance.now();
        const pack = this.instancePack;
        const count = this.instanceCuller.Compact(mesh, model, planes, pack);
        this.instanceStats.cullMs += performance.now() - start;
        const gl = this.gl, state = this.#getInstanceState(mesh, geometry, true);
        if (count) {
            gl.bindBuffer(gl.ARRAY_BUFFER, state.matrixBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, pack.matrices.subarray(0, count * 16), gl.STREAM_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, state.colorBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, pack.colors.subarray(0, count * 4), gl.STREAM_DRAW);
        }
        // The buffers hold a packed subset now: a mesh that stops packing uploads everything again.
        state.version = -1; state.capacity = -1;
        if (counted) this.instanceStats.meshes++;
        return count;
    }

    /**
     * The vertex array of an InstancedMesh: its geometry's attributes plus per-instance matrix and
     * tint. `packed`: the pass already uploaded its packed instances (`#packInstances`), so the
     * whole storage is not uploaded (and is again once the mesh stops packing).
     */
    #getInstanceState(mesh, geometry, packed = false) {
        const gl = this.gl;
        let state = this.instanceStates.get(mesh);
        if (!state || state.geometry !== geometry) {
            if (state) {
                gl.deleteVertexArray(state.vao);
                this.ownedVertexArrays.delete(state.vao);
            }
            const vao = gl.createVertexArray();
            this.ownedVertexArrays.add(vao);
            gl.bindVertexArray(vao);
            [[ATTRIBUTE.position, 3], [ATTRIBUTE.normal, 3], [ATTRIBUTE.uv, 2], [ATTRIBUTE.tangent, 4]].forEach(([location, size], index) => {
                gl.bindBuffer(gl.ARRAY_BUFFER, geometry.buffers[index]);
                gl.enableVertexAttribArray(location);
                gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
            });
            if (geometry.colorBuffer) {
                gl.bindBuffer(gl.ARRAY_BUFFER, geometry.colorBuffer);
                gl.enableVertexAttribArray(ATTRIBUTE.color);
                gl.vertexAttribPointer(ATTRIBUTE.color, geometry.colorSize, gl.FLOAT, false, 0, 0);
            }
            const matrixBuffer = state?.matrixBuffer ?? gl.createBuffer();
            const colorBuffer = state?.colorBuffer ?? gl.createBuffer();
            this.ownedBuffers.add(matrixBuffer);
            this.ownedBuffers.add(colorBuffer);
            gl.bindBuffer(gl.ARRAY_BUFFER, matrixBuffer);
            for (let column = 0; column < 4; column++) {
                const location = ATTRIBUTE.instanceMatrix + column;
                gl.enableVertexAttribArray(location);
                gl.vertexAttribPointer(location, 4, gl.FLOAT, false, 64, column * 16);
                gl.vertexAttribDivisor(location, 1);
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
            gl.enableVertexAttribArray(ATTRIBUTE.instanceColor);
            gl.vertexAttribPointer(ATTRIBUTE.instanceColor, 4, gl.FLOAT, false, 0, 0);
            gl.vertexAttribDivisor(ATTRIBUTE.instanceColor, 1);
            if (geometry.indexBuffer) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, geometry.indexBuffer);
            gl.bindVertexArray(null);
            state = { vao, geometry, matrixBuffer, colorBuffer, capacity: state?.capacity ?? 0, version: -1, velocityBuffer: state?.velocityBuffer ?? null, velocityFrame: -1 };
            this.instanceStates.set(mesh, state);
        }
        if (!packed && state.version !== mesh.version) {
            if (state.capacity !== mesh.capacity) {
                gl.bindBuffer(gl.ARRAY_BUFFER, state.matrixBuffer);
                gl.bufferData(gl.ARRAY_BUFFER, mesh.matrices, gl.DYNAMIC_DRAW);
                gl.bindBuffer(gl.ARRAY_BUFFER, state.colorBuffer);
                gl.bufferData(gl.ARRAY_BUFFER, mesh.colors, gl.DYNAMIC_DRAW);
                state.capacity = mesh.capacity;
                // AAA-07: no previous instance matrices across a reallocation.
                state.velocityFrame = -1;
            } else if (mesh.count > 0) {
                // AAA-07: a TAA frame keeps the instance matrices being replaced.
                if (this.#taaRecording) state.velocityBuffer = this.#keepPrevious(state.matrixBuffer, state.velocityBuffer, mesh.capacity * 64, state);
                gl.bindBuffer(gl.ARRAY_BUFFER, state.matrixBuffer);
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.matrices, 0, mesh.count * 16);
                gl.bindBuffer(gl.ARRAY_BUFFER, state.colorBuffer);
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.colors, 0, mesh.count * 4);
            }
            state.version = mesh.version;
        }
        return state;
    }

    /**
     * The compiled program of a shader asset: "main" draws it, "shadow" pairs its vertex stage with a
     * depth-only fragment. Programs are shared by every asset with the same sources. Null when the
     * sources do not compile (logged once).
     */
    #getMaterialProgram(asset, kind, flags = 0) {
        // Memoized per asset while its sources stay the same (the shared key spans whole sources).
        let memo = this.assetPrograms.get(asset);
        if (!memo || memo.vertex !== asset.vertex || memo.fragment !== asset.fragment || memo.domain !== asset.domain) {
            this.assetPrograms.set(asset, memo = { vertex: asset.vertex, fragment: asset.fragment, domain: asset.domain, main: [], shadow: [] });
        }
        const slot = kind === "shadow" ? memo.shadow : memo.main;
        if (slot[flags] === null || Live(slot[flags])) return slot[flags];
        return slot[flags] = this.#compileMaterialProgram(asset, kind, flags);
    }

    #compileMaterialProgram(asset, kind, flags) {
        const vertex = asset.vertex ?? (asset.domain === "post" ? POST_VERTEX : BuiltinShaders.standard.vertex);
        const fragment = kind === "shadow" ? DEPTH_FRAGMENT : asset.fragment;
        // Skinning / instancing variants need the shared vertex interface (gfEmitVertex / gf_deform).
        if ((flags & DEFORM_FLAGS) && !/gf_vertex|gf_deform|gfEmitVertex/.test(vertex)) {
            this.#warnOnce(`variant:${asset.name}`, `ShaderMaterial "${asset.name}": its vertex stage does not use gfEmitVertex, so it is drawn without skinning or instancing.`);
            flags &= ~DEFORM_FLAGS;
        }
        // G4 / G5 apply to a fragment that includes gf_lights; another one keeps its own shadow code.
        let source = ResolveShaderIncludes(fragment);
        // SHD-01: GF_PBR first (as for the built-in lit program), so the later edits find gfLightingPbr().
        if (kind === "main" && (flags & SHADER_PBR_FLAGS)) {
            const pbr = SurfacePbrFragment(source);
            if (pbr === null) {
                this.#warnOnce(`pbr:${asset.name}`, `ShaderMaterial "${asset.name}": render.brdf "ggx" needs a gf_surface fragment (gfShade); it draws with its own lighting.`);
                return this.#getMaterialProgram(asset, kind, flags & ~SHADER_PBR_FLAGS);
            }
            source = flags & VARIANT.ibl ? IblFragment(pbr) : pbr;
            if (flags & VARIANT.ssrGbuffer) {
                const gbuffer = SurfaceSsrGbufferFragment(source);
                if (gbuffer === null) return null;
                source = gbuffer;
            }
        }
        if (flags & SHADOW_VARIANTS) {
            const shadow = ShadowFragment(DefineVariant(source, flags));
            if (shadow === null) flags &= ~SHADOW_VARIANTS;
            else source = shadow;
        }
        if (!(flags & SHADOW_VARIANTS)) source = DefineVariant(source, flags);
        // G7 applies to a fragment that includes gf_lights (its gfLighting()); another one draws without it.
        if (flags & VARIANT.gtao) {
            const gtao = GtaoLitFragment(source);
            if (gtao === null) return this.#getMaterialProgram(asset, kind, flags & ~VARIANT.gtao);
            source = gtao;
        }
        // #181: likewise for the clustered light loop (before AAA-09's edits, which shadow its lights).
        if (flags & VARIANT.clustered) {
            const clustered = ClusteredLightingFragment(source);
            if (clustered === null) return this.#getMaterialProgram(asset, kind, flags & ~VARIANT.clustered);
            source = clustered;
        }
        // AAA-09: likewise for the local and contact shadows.
        if (flags & LOCAL_SHADOW_VARIANTS) {
            const edited = this.#localShadowEdits(source, flags);
            if (edited === null) return this.#getMaterialProgram(asset, kind, flags & ~LOCAL_SHADOW_VARIANTS);
            source = edited;
        }
        // SHD-01: the probes and SSR around a GF_IBL graph (AAA-02's lookups, after the other edits).
        if (kind === "main" && (flags & (VARIANT.probes | VARIANT.ssr)) && (flags & VARIANT.ibl)) {
            const reflection = ReflectionFragment(source);
            if (reflection === null) return this.#getMaterialProgram(asset, kind, flags & ~(VARIANT.probes | VARIANT.ssr));
            source = reflection;
        }
        const key = MaterialProgramKey(vertex, fragment, flags);
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                const label = `${asset.name} (${kind})`;
                entry = { shader: this.#program(DefineVariant(ResolveShaderIncludes(vertex), flags), source, label, "object") };
                if (flags & VARIANT.clustered) ClusteredPrograms.add(entry.shader);
            } catch (error) {
                if (flags & VARIANT.clustered) {
                    // #181: e.g. one sampler past the GPU's limit: the 4 + 2 light uniforms instead.
                    this.#warnOnce(`clustered-link:${asset.name}`, `ShaderMaterial "${asset.name}" does not compile with clustered lighting (${error.message}); it draws with 4 point + 2 spot lights.`);
                    return this.#getMaterialProgram(asset, kind, flags & ~VARIANT.clustered);
                }
                entry = { error };
                console.error(`ShaderMaterial "${asset.name}": ${error.message}`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    #bindShaderMaterial(shader, material, mesh, scene, shadowState, camera, flags = 0) {
        // Surface and unlit graphs may read the lights (unlit: e.g. a toon ramp from the key light).
        if (material.domain !== "post") {
            this.#set1f(shader, "uToonBands", material.domain === "surface" ? material.toonBands ?? 0 : 0);
            this.#bindLights(shader, scene, shadowState, flags & VARIANT.ibl);
            if (this.frame.perObject && !ClusteredPrograms.has(shader)) this.#bindObjectLights(shader, mesh);
            const useShadow = Boolean(shadowState?.texture && material.receiveShadow !== false && mesh.receiveShadow !== false);
            this.#set1i(shader, "uUseShadowMap", useShadow ? 1 : 0);
            this.#bindShadowMap(shader, shadowState);
        }
        const samplesPlanar = material.domain !== "post" && material.planarReflection === true && shader.IsSampler2D("uPlanarMap");
        if (samplesPlanar) {
            const planar = material.planarReflection ? this.activeReflection : null;
            this.#set1i(shader, "uHasPlanarReflection", planar ? 1 : 0);
            if (planar) this.#setMatrix(shader, "uPlanarMatrix", planar.matrix);
            this.#bindTextureObject(shader, 8, "uPlanarMap", planar?.texture ?? this.blackTexture);
        }
        // G16: a surface or unlit graph that samples uSceneColor / uSceneDepth reads the copy of the
        // opaque pass (black and the far plane outside the main pass's transparent meshes).
        const samplesScene = material.domain !== "post" && (shader.IsSampler2D("uSceneColor") || shader.IsSampler2D("uSceneDepth"));
        if (samplesScene) {
            this.#bindSceneCopy(shader, camera);
            shader.SetUniform("uCameraNear", camera?.near ?? 0.1);
            shader.SetUniform("uCameraFar", camera?.far ?? 1000);
        }
        let units = samplesScene ? (samplesPlanar ? SCENE_PLANAR_PROPERTY_UNITS : SCENE_PROPERTY_UNITS)
            : samplesPlanar ? PLANAR_PROPERTY_UNITS : PROPERTY_UNITS;
        // SHD-01: GF_IBL holds units 9 and 10 (the specular cube and the BRDF LUT).
        if (flags & VARIANT.ibl) units = units.filter(unit => unit !== IBL_SPECULAR_UNIT && unit !== IBL_LUT_UNIT);
        this.#bindShaderProperties(shader, material, units);
    }

    /**
     * G16: binds the scene copy (`uSceneColor`, `uSceneDepth`) and the camera's inverse projection
     * (`uInverseProjection`: depth back to view space). Without a copy (the reflection pass, or a
     * mesh drawn outside the main pass) the colour is black and the depth the far plane.
     */
    #bindSceneCopy(shader, camera) {
        const copy = this.frame.sceneCopy;
        this.#bindTextureObject(shader, SCENE_COLOR_UNIT, "uSceneColor", copy?.color ?? this.blackTexture);
        this.#bindTextureObject(shader, SCENE_DEPTH_UNIT, "uSceneDepth", copy?.depth ?? this.whiteTexture);
        if (camera?.projectionMatrix) {
            const inverse = this.scratch.inverseProjection;
            if (Mat4.invert(inverse, camera.projectionMatrix)) this.#setMatrix(shader, "uInverseProjection", inverse);
        }
    }

    /** Time, resolution and the material's property values (numbers by GLSL type, textures on free units). */
    #bindShaderProperties(shader, material, units) {
        shader.SetUniform("uTime", material.time ?? performance.now() / 1000);
        const resolution = this.scratch.resolution;
        resolution[0] = this.canvas.width; resolution[1] = this.canvas.height;
        shader.SetUniform("uResolution", resolution);
        let unit = 0;
        for (const property of material.asset.properties) {
            const value = material.values.get(property.name);
            if (property.type !== "texture") {
                shader.SetUniform(property.name, value);
                continue;
            }
            if (!shader.IsSampler2D(property.name)) continue;
            if (unit >= units.length) {
                this.#warnOnce(`units:${material.asset.name}`, `ShaderMaterial "${material.asset.name}": more than ${units.length} textures; the rest are not bound.`);
                break;
            }
            this.#bindTextureObject(shader, units[unit++], property.name, this.#propertyTexture(value, material));
        }
    }

    #propertyTexture(value, material) {
        if (value == null) return this.whiteTexture;
        if (typeof value === "string") {
            const builtin = value === "white" ? this.whiteTexture : value === "black" ? this.blackTexture
                : value === "gray" ? this.grayTexture : value === "normal" ? this.normalTexture : null;
            if (builtin) return builtin;
            const image = this.assets?.images?.[value];
            if (!image) {
                this.#warnOnce(`image:${value}`, `ShaderMaterial "${material.name}": image "${value}" is not loaded; using white.`);
                return this.whiteTexture;
            }
            value = image;
        }
        if (typeof WebGLTexture !== "undefined" && value instanceof WebGLTexture) return value;
        return this.#resolveTexture(value)?.EnsureGPU(this.gl, this.whiteTexture) ?? this.whiteTexture;
    }

    /**
     * MF-31: a variant edit found no edit point. Built-in stages have them all and a project override
     * is checked when the renderer starts (ValidateBuiltinOverride), so this is an engine defect: the
     * program fails (logged once, the mesh is not drawn) instead of a lesser variant standing in.
     */
    #noEditPoint(name, key, variant) {
        if (!this.variantPrograms.get(key)?.failed) console.error(`Render3D: the ${name} program has no ${variant} edit point; the variant is not built (an engine defect: please report it).`);
        this.variantPrograms.set(key, { shader: null, failed: true });
        return null;
    }

    #warnOnce(key, message) {
        if (this.warnings.has(key)) return;
        this.warnings.add(key);
        console.warn(message);
    }

    /** The geometry a mesh draws with: subdivided when the mesh or its shader asks for it. */
    #meshGeometry(mesh) {
        const level = mesh.subdivision ?? mesh.material?.asset?.render.subdivision ?? 0;
        if (!level) return mesh.geometry;
        let levels = this.subdivisionCache.get(mesh.geometry);
        if (!levels) this.subdivisionCache.set(mesh.geometry, levels = new Map());
        if (!levels.has(level)) levels.set(level, mesh.geometry.Subdivide(level));
        return levels.get(level);
    }

    #getPostTarget() {
        const gl = this.gl;
        const width = this.canvas.width || 1;
        const height = this.canvas.height || 1;
        if (!this.postTarget) {
            const framebuffer = gl.createFramebuffer();
            const color = gl.createTexture();
            const depth = gl.createTexture();
            this.ownedFramebuffers.add(framebuffer);
            this.ownedTextures.add(color);
            this.ownedTextures.add(depth);
            this.postTarget = { framebuffer, color, depth };
        }
        const target = this.postTarget;
        if (target.width !== width || target.height !== height) {
            gl.bindTexture(gl.TEXTURE_2D, target.color);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.bindTexture(gl.TEXTURE_2D, target.depth);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, width, height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.color, 0);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, target.depth, 0);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            Object.assign(target, { width, height });
        }
        return target;
    }

    #drawPostProcess(material, target, camera, output = null) {
        const gl = this.gl;
        const shader = this.#getMaterialProgram(material.asset, "main");
        gl.bindFramebuffer(gl.FRAMEBUFFER, output);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        if (!shader) {
            // Show the frame unprocessed when the post shader does not compile.
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, output);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
            gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, this.canvas.width, this.canvas.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
            return;
        }
        shader.Use();
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        this.#bindTextureObject(shader, 0, "uSceneColor", target.color);
        this.#bindTextureObject(shader, 1, "uSceneDepth", target.depth);
        shader.SetUniform("uCameraNear", camera.near ?? 0.1);
        shader.SetUniform("uCameraFar", camera.far ?? 1000);
        this.#bindShaderProperties(shader, material, POST_PROPERTY_UNITS);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("post");
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        for (const unit of [0, 1]) {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, null);
        }
    }

    /** H6: samples of the multisampled targets of `aa: "msaa"` (4, or fewer where the GPU has fewer). */
    #msaaSamples() {
        return Math.min(4, Number(this.gl.getParameter(this.gl.MAX_SAMPLES)) || 0);
    }

    /**
     * H6 `aa: "msaa"`: gives a texture scene target (HDR or LDR post) a multisampled twin of the
     * same size and format, with a DEPTH_COMPONENT24 buffer; the main pass draws into it and
     * #resolveMsaa blits colour and depth back. Other modes drop the twin. A format the GPU cannot
     * multisample (an incomplete framebuffer) leaves the target single-sampled, with one warning.
     */
    #syncMsaa(target, format, name) {
        const gl = this.gl;
        const samples = this.#aa === "msaa" ? this.#msaaSamples() : 0;
        const current = target.msaa;
        if (current && current.samples === samples && current.width === target.width && current.height === target.height && current.format === format) return;
        if (current) {
            gl.deleteFramebuffer(current.framebuffer); this.ownedFramebuffers.delete(current.framebuffer);
            for (const buffer of [current.color, current.depth]) { gl.deleteRenderbuffer(buffer); this.ownedRenderbuffers.delete(buffer); }
            target.msaa = null;
            this.#releaseTarget(name);
        }
        if (samples < 2 || target.msaaUnsupported === format) return;
        const { width, height } = target;
        const msaa = { framebuffer: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer(), samples, width, height, format };
        this.ownedFramebuffers.add(msaa.framebuffer);
        this.ownedRenderbuffers.add(msaa.color); this.ownedRenderbuffers.add(msaa.depth);
        gl.bindFramebuffer(gl.FRAMEBUFFER, msaa.framebuffer);
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaa.color);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format === "RGBA16F" ? gl.RGBA16F : gl.RGBA8, width, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaa.color);
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaa.depth);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, width, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msaa.depth);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (!complete) {
            gl.deleteFramebuffer(msaa.framebuffer); this.ownedFramebuffers.delete(msaa.framebuffer);
            for (const buffer of [msaa.color, msaa.depth]) { gl.deleteRenderbuffer(buffer); this.ownedRenderbuffers.delete(buffer); }
            target.msaaUnsupported = format;
            this.#warnOnce(`msaa:${format}`, `WebGL3DRenderer: ${format} cannot be multisampled on this GPU; aa "msaa" draws this target single-sampled.`);
            return;
        }
        target.msaa = msaa;
        const colorBytes = width * height * (format === "RGBA16F" ? 8 : 4) * samples, depthBytes = width * height * 4 * samples;
        this.#registerTarget(name, { format, depthFormat: "DEPTH_COMPONENT24", samples, scale: 1, colorSpace: format === "RGBA16F" ? "scene" : "display",
            width, height, colorBytes, depthBytes, bytes: colorBytes + depthBytes });
    }

    /** Resolves a target's multisampled twin into its textures (colour and depth: post shaders read both). */
    #resolveMsaa(target) {
        const gl = this.gl;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.msaa.framebuffer);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.framebuffer);
        gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    /** Resolves a grade / offscreen target's multisampled colour once this frame (bloom reads it before grading or presenting). */
    #resolveGradeTarget(target) {
        if (target.framebuffer === target.resolveFramebuffer || target.resolved === this.frame.serial) return;
        const gl = this.gl;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.resolveFramebuffer);
        gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        target.resolved = this.frame.serial;
    }

    /** A sampler object with linear filtering and clamping: bloom and FXAA read render targets through it without changing their texture state. */
    #linearSampler() {
        const gl = this.gl;
        if (!this.linearSampler) {
            const sampler = this.linearSampler = gl.createSampler();
            gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        return this.linearSampler;
    }

    /** A full-screen program (POST_VERTEX + `fragment`), compiled once per WebGL context; null when it does not compile (logged once). */
    #fullScreenProgram(key, fragment, label) {
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                entry = { shader: this.#program(POST_VERTEX, fragment, label) };
            } catch (error) {
                entry = { error };
                console.error(`${label}: ${error.message}`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /** Whether bloom levels can be RGBA16F: with HDR active, or (LDR) when a half-float colour-buffer extension exists. */
    #bloomCanFloat() {
        if (this.#hdr?.extension) return true;
        this.#bloomFloat ??= HDR_EXTENSIONS.some(name => this.gl.getExtension?.(name));
        return this.#bloomFloat;
    }

    /** H5: the bloom mip chain for a frame (textures with their framebuffers), reallocated when the size, level count or format changes. */
    #getBloomLevels(width, height, levels, float) {
        const gl = this.gl;
        const sizes = BloomLevelSizes(width, height, levels);
        const format = float ? "RGBA16F" : "RGBA8";
        let chain = this.bloomTarget;
        if (chain && chain.width === width && chain.height === height && chain.count === sizes.length && chain.format === format) return chain.levels;
        if (chain) for (const level of chain.levels) {
            gl.deleteFramebuffer(level.framebuffer); this.ownedFramebuffers.delete(level.framebuffer);
            gl.deleteTexture(level.texture); this.ownedTextures.delete(level.texture);
        }
        chain = this.bloomTarget = { width, height, count: sizes.length, format, levels: [] };
        let bytes = 0;
        for (const [w, h] of sizes) {
            const level = { framebuffer: gl.createFramebuffer(), texture: gl.createTexture(), width: w, height: h };
            this.ownedFramebuffers.add(level.framebuffer);
            this.ownedTextures.add(level.texture);
            gl.bindTexture(gl.TEXTURE_2D, level.texture);
            if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
            else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            SetTargetSampling(gl, gl.LINEAR);
            gl.bindFramebuffer(gl.FRAMEBUFFER, level.framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, level.texture, 0);
            chain.levels.push(level);
            bytes += w * h * (float ? 8 : 4);
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.#registerTarget("bloom", { format, samples: 0, scale: 0.5, colorSpace: float ? "scene" : "display", width: sizes[0]?.[0] ?? 0, height: sizes[0]?.[1] ?? 0,
            levels: sizes.length, colorBytes: bytes, bytes });
        return chain.levels;
    }

    /**
     * H5: the bloom chain over `source` (the scene colour, resolved), composited additively into
     * `framebuffer` (the same image's framebuffer): prefilter + downsamples, upsamples, composite.
     * See Post/Bloom.js. `exposure`: the threshold is compared against exposed values.
     */
    #drawBloom(bloom, source, framebuffer, hdr, exposure, dirt = null) {
        const gl = this.gl;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        const prefilter = this.#fullScreenProgram("bloom:prefilter", BloomDownsampleFragment(true), "BloomPrefilter");
        const downsample = this.#fullScreenProgram("bloom:downsample", BloomDownsampleFragment(false), "BloomDownsample");
        const upsample = this.#fullScreenProgram("bloom:upsample", BLOOM_UPSAMPLE_FRAGMENT, "BloomUpsample");
        // AAA-08: with lens dirt the composite brightens where the dirt texture lies (the plain program otherwise).
        const composite = dirt ? this.#fullScreenProgram("bloom:composite:dirt", BLOOM_DIRT_COMPOSITE_FRAGMENT, "BloomDirtComposite")
            : this.#fullScreenProgram("bloom:composite", BLOOM_COMPOSITE_FRAGMENT, "BloomComposite");
        this.bloomLevels = 0;
        if (!prefilter || !downsample || !upsample || !composite || !this.programPipeline.Ready(prefilter, downsample, upsample, composite)) return;
        const levels = this.#getBloomLevels(width, height, bloom.levels, hdr || this.#bloomCanFloat());
        if (!levels.length) return;
        const sampler = this.#linearSampler();
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        gl.bindSampler(0, sampler);
        const draw = (shader, input, inputWidth, inputHeight) => {
            this.#bindTextureObject(shader, 0, "uSource", input);
            gl.uniform2f(shader.GetUniform("uTexel"), 1 / inputWidth, 1 / inputHeight);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            if (this.profiler) this.#countFullScreen("bloom");
        };
        // Prefilter (threshold) into level 0, then each level from the one above.
        const threshold = bloom.threshold / exposure, knee = Math.max(bloom.knee / exposure, 1e-5);
        let input = source, inputWidth = width, inputHeight = height;
        for (let index = 0; index < levels.length; index++) {
            const level = levels[index], shader = index === 0 ? prefilter : downsample;
            gl.bindFramebuffer(gl.FRAMEBUFFER, level.framebuffer);
            gl.viewport(0, 0, level.width, level.height);
            shader.Use();
            if (index === 0) gl.uniform4f(shader.GetUniform("uThreshold"), threshold, threshold - knee, 2 * knee, 0.25 / knee);
            draw(shader, input, inputWidth, inputHeight);
            input = level.texture; inputWidth = level.width; inputHeight = level.height;
        }
        // Upsample: each level adds the tent-filtered level below it.
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        upsample.Use();
        gl.uniform1f(upsample.GetUniform("uRadius"), bloom.radius);
        gl.uniform1f(upsample.GetUniform("uScale"), 1);
        for (let index = levels.length - 2; index >= 0; index--) {
            const level = levels[index], below = levels[index + 1];
            gl.bindFramebuffer(gl.FRAMEBUFFER, level.framebuffer);
            gl.viewport(0, 0, level.width, level.height);
            draw(upsample, below.texture, below.width, below.height);
        }
        // Composite: the average of the levels, times intensity, added to the scene (alpha kept).
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.viewport(0, 0, width, height);
        gl.colorMask(true, true, true, false);
        composite.Use();
        gl.uniform1f(composite.GetUniform("uScale"), bloom.intensity / levels.length);
        if (dirt) {
            const texture = this.#flareDirt(dirt);
            gl.bindSampler(1, sampler);
            this.#bindTextureObject(composite, 1, "uFlareDirt", texture);
            gl.uniform1f(composite.GetUniform("uFlareDirtAmount"), dirt.dirt);
        }
        draw(composite, levels[0].texture, levels[0].width, levels[0].height);
        if (dirt) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.bindSampler(1, null);
            gl.activeTexture(gl.TEXTURE0);
        }
        gl.colorMask(true, true, true, true);
        gl.disable(gl.BLEND);
        gl.bindSampler(0, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        this.bloomLevels = levels.length;
    }

    /** H6: the RGBA8 target FXAA reads when the frame ends in a resolve, post or grading pass (no depth). */
    #getFxaaTarget() {
        const gl = this.gl;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        let target = this.fxaaTarget;
        if (!target) {
            target = this.fxaaTarget = { framebuffer: gl.createFramebuffer(), color: gl.createTexture(), width: 0, height: 0 };
            this.ownedFramebuffers.add(target.framebuffer);
            this.ownedTextures.add(target.color);
        }
        if (target.width === width && target.height === height) return target;
        gl.bindTexture(gl.TEXTURE_2D, target.color);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        SetTargetSampling(gl, gl.LINEAR);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.color, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Object.assign(target, { width, height });
        this.#registerTarget("fxaa", { format: "RGBA8", samples: 0, scale: 1, colorSpace: "display", width, height, colorBytes: width * height * 4, bytes: width * height * 4 });
        return target;
    }

    /** H6: FXAA 3.11 quality from `target.color` (the finished LDR frame) to the canvas. Without the program the frame is copied as is. */
    #drawFxaa(target) {
        const gl = this.gl;
        const shader = this.#fullScreenProgram("fxaa", FXAA_FRAGMENT, "Fxaa");
        if (!shader) { this.#resolveHdr({ color: target.color }, null, null); return; }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        shader.Use();
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        gl.bindSampler(0, this.#linearSampler());
        this.#bindTextureObject(shader, 0, "uSource", target.color);
        gl.uniform2f(shader.GetUniform("uTexel"), 1 / (target.width || 1), 1 / (target.height || 1));
        gl.uniform3f(shader.GetUniform("uFxaa"), FXAA_DEFAULTS.subpix, FXAA_DEFAULTS.edgeThreshold, FXAA_DEFAULTS.edgeThresholdMin);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("aa");
        gl.bindSampler(0, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
    }

    /**
     * G7: the half-resolution AO targets, reallocated when the size changes: the normal pre-pass
     * (RGBA8 view normal + DEPTH_COMPONENT32F depth texture), the raw GTAO and the denoised result
     * (RGBA8 each, read texel by texel).
     */
    #getGtaoTargets(width, height) {
        const gl = this.gl;
        let target = this.aoTarget;
        if (!target) {
            target = this.aoTarget = { width: 0, height: 0, prepass: gl.createFramebuffer(), normal: gl.createTexture(), depth: gl.createTexture(),
                raw: gl.createFramebuffer(), rawColor: gl.createTexture(), result: gl.createFramebuffer(), resultColor: gl.createTexture() };
            for (const framebuffer of [target.prepass, target.raw, target.result]) this.ownedFramebuffers.add(framebuffer);
            for (const texture of [target.normal, target.depth, target.rawColor, target.resultColor]) this.ownedTextures.add(texture);
        }
        if (target.width === width && target.height === height) return target;
        for (const [framebuffer, color] of [[target.prepass, target.normal], [target.raw, target.rawColor], [target.result, target.resultColor]]) {
            gl.bindTexture(gl.TEXTURE_2D, color);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            SetTargetSampling(gl, gl.NEAREST);
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
        }
        gl.bindTexture(gl.TEXTURE_2D, target.depth);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, width, height, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
        SetTargetSampling(gl, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.prepass);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, target.depth, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Object.assign(target, { width, height });
        const colorBytes = width * height * 4 * 3, depthBytes = width * height * 4;
        this.#registerTarget("ao", { format: "RGBA8", depthFormat: "DEPTH_COMPONENT32F", samples: 0, scale: 0.5, colorSpace: "data",
            width, height, colorBytes, depthBytes, bytes: colorBytes + depthBytes });
        return target;
    }

    /**
     * AAA-07: starts a TAA frame: its serial, and the wind force of this frame and the last (the
     * velocity of wind-swayed vertices). Changed positions / instance matrices uploaded from here
     * on keep their previous copy (see #keepPrevious).
     */
    #beginTaa(scene, camera, noise = true) {
        let state = this.#taaState;
        if (!state) {
            state = this.#taaState = {
                frame: 0, valid: false, camera: null, width: 0, height: 0, hdr: false, current: 0, moving: 0, reset: true, historyFrame: -1, lastRender: -1,
                projection: Mat4.create(), viewProjection: Mat4.create(), previousViewProjection: Mat4.create(), previousView: Mat4.create(),
                inverse: Mat4.create(), inverseProjection: Mat4.create(), reproject: Mat4.create(), reprojectView: Mat4.create(), previousModel: Mat4.create(),
                jitter: [0, 0], ndc: [0, 0], wind: new Float32Array(8), depthRows: new Float32Array(4), blend: new Float32Array(4),
                history: null, velocity: null, width2: 0, height2: 0, jittered: false,
            };
        }
        state.frame++;
        // AAA-08: after frames without TAA or motion blur, nothing recorded is the previous frame's
        // (every per-mesh record and the camera start over).
        if (state.lastRender >= 0 && state.lastRender !== this.#renders - 1) { state.frame++; state.valid = false; }
        state.lastRender = this.#renders;
        // uVelWind[0] now, [1] the previous frame's.
        state.wind.copyWithin(4, 0, 4);
        this.#windForceOf(scene, state.wind);
        this.#taaRecording = true;
        this.#taaNoise = noise;
        // Motion blur alone: the projection is not jittered (#jitterTaa does not run).
        if (!noise) {
            state.projection.set(camera.projectionMatrix);
            state.jitter[0] = state.jitter[1] = state.ndc[0] = state.ndc[1] = 0;
        }
    }

    /** AAA-07: offsets the camera's projection by this frame's Halton(2, 3) jitter (kept unjittered in the TAA state). */
    #jitterTaa(taa, camera) {
        const state = this.#taaState;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        state.projection.set(camera.projectionMatrix);
        TaaJitter(state.frame, taa.samples, state.jitter);
        state.ndc[0] = state.jitter[0] * 2 / width; state.ndc[1] = state.jitter[1] * 2 / height;
        JitterProjection(camera.projectionMatrix, state.projection, state.ndc[0], state.ndc[1]);
        state.jittered = true;
    }

    /** AAA-07: the camera's projection without the jitter again; the end of the TAA frame's uploads. */
    #endTaa(camera) {
        const state = this.#taaState;
        if (state?.jittered) camera.projectionMatrix.set(state.projection);
        if (state) state.jittered = false;
        this.#taaRecording = false;
        this.#taaNoise = false;
    }

    /**
     * AAA-07: copies `source` (a vertex buffer about to be overwritten) into `copy` (created with
     * `bytes` when null) and stamps `owner.velocityFrame` with the TAA frame: what the buffer held
     * before this frame's upload, for the velocity pass.
     */
    #keepPrevious(source, copy, bytes, owner) {
        const gl = this.gl;
        if (!copy || owner.velocityBytes !== bytes) {
            if (copy) { gl.deleteBuffer(copy); this.ownedBuffers.delete(copy); }
            copy = gl.createBuffer();
            this.ownedBuffers.add(copy);
            gl.bindBuffer(gl.COPY_WRITE_BUFFER, copy);
            gl.bufferData(gl.COPY_WRITE_BUFFER, bytes, gl.DYNAMIC_COPY);
            owner.velocityBytes = bytes;
        }
        gl.bindBuffer(gl.COPY_READ_BUFFER, source);
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, copy);
        gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, bytes);
        gl.bindBuffer(gl.COPY_READ_BUFFER, null);
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
        owner.velocityFrame = this.#taaState.frame;
        return copy;
    }

    /**
     * AAA-07: the full-resolution TAA targets: the RGBA16F velocity and (`history`, TAA itself) two
     * RGBA16F histories (ping-pong), reallocated with the size. A new or resized history starts over.
     */
    #getTaaTargets(width, height, history = true) {
        const gl = this.gl, state = this.#taaState;
        const resized = state.width2 !== width || state.height2 !== height;
        if (state.velocity && !resized && (!history || state.history)) return state;
        const make = () => {
            const target = { framebuffer: gl.createFramebuffer(), texture: gl.createTexture() };
            this.ownedFramebuffers.add(target.framebuffer); this.ownedTextures.add(target.texture);
            return target;
        };
        const fresh = [];
        if (!state.velocity) fresh.push(state.velocity = make());
        if (history && !state.history) fresh.push(...(state.history = [make(), make()]));
        const targets = resized ? [state.velocity, ...(state.history ?? [])] : fresh;
        for (const target of targets) {
            gl.bindTexture(gl.TEXTURE_2D, target.texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
            // The history is read between texels (the Catmull-Rom taps), the velocity texel by texel.
            SetTargetSampling(gl, target === state.velocity ? gl.NEAREST : gl.LINEAR);
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (resized) state.valid = false;
        state.historyFrame = -1;
        state.width2 = width; state.height2 = height;
        const bytes = width * height * 8;
        if (state.history) this.#registerTarget("taaHistory", { format: "RGBA16F", samples: 0, scale: 1, colorSpace: "scene", width, height, count: 2, colorBytes: bytes * 2, bytes: bytes * 2 });
        this.#registerTarget("taaVelocity", { format: "RGBA16F", samples: 0, scale: 1, colorSpace: "data", width, height, colorBytes: bytes, bytes });
        return state;
    }

    /** AAA-07: the velocity program of a mesh's variant flags (the standard vertex stage drawn twice, see Post/Taa.js); null when it does not compile. */
    #velocityProgram(flags) {
        const vertex = this.builtinSources.standard[0];
        const key = `taa:velocity\u0000${flags}\u0000${vertex}`;
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                let source = DefineVariant(vertex, flags & ~(VELOCITY_PREV_POSITION | VELOCITY_REACTIVE));
                if (flags & VELOCITY_PREV_POSITION) source = source.replace("\n", "\n#define GF_VEL_PREV_POSITION\n");
                if (flags & VARIANT.foliage) source = FoliageVertex(source);
                source = source === null ? null : VelocityVertex(source);
                if (source === null) throw new Error("the standard vertex stage has no velocity edit points");
                let fragment = DefineVariant(VELOCITY_FRAGMENT, flags & VARIANT.alphaTest);
                if (flags & VELOCITY_REACTIVE) fragment = FlowVelocityFragment(fragment);
                if (fragment === null) throw new Error("the velocity fragment has no reactive edit point");
                entry = { shader: this.#program(source, fragment, `TaaVelocity ${flags}`, "object") };
            } catch (error) {
                entry = { error };
                this.#warnOnce(`taa-velocity:${flags}`, `Render3D: the TAA velocity program does not compile for variant ${flags} (${error.message}); those meshes keep the camera's motion.`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /**
     * AAA-07: the previous palette of a GPU skin for this TAA frame (once per skin and frame):
     * `texture` (the current palette's when the pose did not change) and whether it `moved`.
     */
    #velocitySkin(skin, frame) {
        let state = this.#velocitySkins.get(skin);
        if (!state) this.#velocitySkins.set(skin, state = { frame: -1, version: -1, palette: null, previous: null, texture: null, moved: false, rows: 0 });
        if (state.frame === frame) return state;
        const gl = this.gl;
        const current = this.skinTextures.get(skin)?.texture ?? null;
        state.moved = state.frame === frame - 1 && state.version !== skin.version && Boolean(state.palette);
        if (state.moved) {
            if (!state.previous) { state.previous = gl.createTexture(); this.ownedTextures.add(state.previous); }
            gl.activeTexture(gl.TEXTURE0 + JOINT_UNIT - 1);
            gl.bindTexture(gl.TEXTURE_2D, state.previous);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, skin.jointCount, 0, gl.RGBA, gl.FLOAT, state.palette);
            SetTargetSampling(gl, gl.NEAREST);
            state.texture = state.previous;
        } else state.texture = current;
        if (state.version !== skin.version || !state.palette) {
            if (state.palette?.length !== skin.palette.length) state.palette = new Float32Array(skin.palette.length);
            state.palette.set(skin.palette);
            state.version = skin.version;
        }
        state.frame = frame;
        return state;
    }

    /**
     * AAA-07: the frame's velocity (see Post/Taa.js): the camera's motion of every pixel from its
     * depth, then the meshes that moved since the last TAA frame drawn over it (their fragments on
     * the visible surface only). Every opaque mesh's world matrix is recorded for the next frame.
     */
    #drawTaaVelocity(scene, camera, objects, opaqueCount, depth, state) {
        const gl = this.gl;
        const program = this.#fullScreenProgram("taa:velocity", VELOCITY_CAMERA_FRAGMENT, "TaaCameraVelocity");
        gl.bindFramebuffer(gl.FRAMEBUFFER, state.velocity.framebuffer);
        gl.viewport(0, 0, state.width2, state.height2);
        gl.colorMask(true, true, true, true);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.depthMask(false);
        state.moving = 0;
        if (!program) {
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
        } else {
            program.Use();
            gl.bindVertexArray(this.emptyVertexArray);
            this.#bindTextureObject(program, 0, "uVelDepth", depth);
            this.#setMatrix(program, "uVelReproject", Mat4.multiply(state.reproject, state.previousViewProjection, state.inverse));
            this.#setMatrix(program, "uVelReprojectView", Mat4.multiply(state.reprojectView, state.previousView, state.inverse));
            this.#setVec2(program, "uVelJitter", state.ndc);
            gl.disable(gl.CULL_FACE);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.enable(gl.CULL_FACE);
            if (this.profiler) this.#countFullScreen("taa");
        }

        // The meshes that moved: drawn with their previous and current state, kept on the visible surface.
        const wind = state.wind;
        const windMoves = wind[0] !== wind[4] || wind[1] !== wind[5] || wind[2] !== wind[6] || wind[3] !== wind[7];
        this.passSerial = ++PassSerial;
        const planes = this.#passPlanes(camera);
        for (let index = 0; index < opaqueCount; index++) {
            const mesh = objects[index], material = mesh.material ?? {};
            if (material.type === "celestial" || material.transparent || (material.type === "shader" && material.domain === "post")) continue;
            if (material.asset?.render.depthWrite === false) continue;
            if (mesh.isInstancedMesh && !mesh.count) continue;
            const geometryData = this.#meshGeometry(mesh);
            const model = mesh.transform.GetMatrix(this.scratch.model);
            let record = this.#velocityMeshes.get(mesh);
            if (!record) this.#velocityMeshes.set(mesh, record = { model: new Float32Array(16), frame: -1 });
            const seen = record.frame === state.frame - 1;
            const previousModel = state.previousModel;
            previousModel.set(seen ? record.model : model);
            let moved = false;
            if (seen) for (let k = 0; k < 16; k++) if (record.model[k] !== model[k]) { moved = true; break; }
            record.model.set(model);
            record.frame = state.frame;
            let flags = this.#meshVariant(mesh, geometryData) & VELOCITY_FLAGS;
            const geometry = this.#getGeometryState(geometryData);
            const skin = flags & VARIANT.skinned ? this.#velocitySkin(mesh.skin, state.frame) : null;
            if (skin?.moved && seen) moved = true;
            const packs = mesh.isInstancedMesh && (mesh.cullInstances || mesh.lod);
            const instanceState = mesh.isInstancedMesh ? this.#getInstanceState(mesh, geometry, packs) : null;
            const previousPositions = seen && !mesh.isInstancedMesh && geometry.velocityFrame === state.frame ? geometry.velocityBuffer : null;
            const previousInstances = seen && instanceState && !packs && instanceState.velocityFrame === state.frame ? instanceState.velocityBuffer : null;
            if (previousPositions || previousInstances) moved = true;
            if ((flags & (VARIANT.wind | VARIANT.foliage)) && windMoves) moved = true;
            if ((flags & VARIANT.grass) && mesh.grass?.interactors?.length) moved = true;
            if (!moved) continue;
            const prevFlag = previousPositions ? VELOCITY_PREV_POSITION : 0;
            let program = this.#velocityProgram(flags | prevFlag);
            if (!program && (flags & VARIANT.foliage)) program = this.#velocityProgram((flags &= ~(VARIANT.foliage | VARIANT.foliageMask | VARIANT.grass)) | prevFlag);
            if (!program) continue;
            let copies = mesh.isInstancedMesh ? mesh.count : 0;
            if (packs) {
                copies = this.#packInstances(mesh, geometry, model, mesh.cullInstances ? planes : null);
                if (!copies) continue;
            }
            program.Use();
            gl.bindVertexArray(mesh.isInstancedMesh ? instanceState.vao : geometry.vao);
            if (flags & VARIANT.skinned) {
                this.#bindSkin(program, mesh.skin);
                this.#bindTextureObject(program, JOINT_UNIT - 1, "uVelPrevJoints", skin.texture ?? this.skinTextures.get(mesh.skin).texture);
            }
            this.#setMatrix(program, "uModel", model);
            this.#setMatrix(program, "uVelPrevModel", previousModel);
            this.#setMatrix(program, "uNormalMatrix", this.#normalMatrix(model));
            const stamp = this.#stampOf(program);
            if (stamp.pass !== this.passSerial) {
                stamp.pass = this.passSerial;
                this.#setMatrix(program, "uView", camera.viewMatrix);
                this.#setMatrix(program, "uProjection", camera.projectionMatrix);
                this.#setMatrix(program, "uVelViewProjection", state.viewProjection);
                this.#setMatrix(program, "uVelPrevViewProjection", state.previousViewProjection);
                this.#setMatrix(program, "uVelPrevView", state.previousView);
                this.gl.uniform4fv(program.GetUniform("uVelWind[0]"), wind);
                this.#bindTextureObject(program, 1, "uVelDepth", depth);
                this.#setVec4(program, "uVelDepthParams", state.depthRows);
                if (flags & VARIANT.grass) this.#bindGrassCamera(program);
            }
            if (flags & VARIANT.wind) this.#setVec4(program, "uWindSway", this.#windSway(material.wind));
            if (flags & VARIANT.foliage) this.#bindFoliage(program, material, mesh, flags, false);
            if (flags & VARIANT.alphaTest) this.#bindAlphaCutout(program, material);
            // The previous instance matrices (the current ones when they did not change) or CPU-deformed positions.
            if (mesh.isInstancedMesh) {
                gl.bindBuffer(gl.ARRAY_BUFFER, previousInstances ?? instanceState.matrixBuffer);
                for (let column = 0; column < 4; column++) {
                    gl.enableVertexAttribArray(VELOCITY_ATTRIBUTE + column);
                    gl.vertexAttribPointer(VELOCITY_ATTRIBUTE + column, 4, gl.FLOAT, false, 64, column * 16);
                    gl.vertexAttribDivisor(VELOCITY_ATTRIBUTE + column, 1);
                }
            } else if (previousPositions) {
                gl.bindBuffer(gl.ARRAY_BUFFER, previousPositions);
                gl.enableVertexAttribArray(VELOCITY_ATTRIBUTE);
                gl.vertexAttribPointer(VELOCITY_ATTRIBUTE, 3, gl.FLOAT, false, 0, 0);
                gl.vertexAttribDivisor(VELOCITY_ATTRIBUTE, 0);
            }
            const cull = material.twoSided ? "none" : material.asset?.render.cull ?? "back";
            if (cull === "none") gl.disable(gl.CULL_FACE);
            else if (cull === "front") gl.cullFace(gl.FRONT);
            this.#drawGeometry(geometry, mesh, copies);
            if (cull === "none") gl.enable(gl.CULL_FACE);
            else if (cull === "front") gl.cullFace(gl.BACK);
            if (mesh.isInstancedMesh) for (let column = 0; column < 4; column++) gl.disableVertexAttribArray(VELOCITY_ATTRIBUTE + column);
            else if (previousPositions) gl.disableVertexAttribArray(VELOCITY_ATTRIBUTE);
            state.moving++;
        }
        // AAA-10: flowing water marks itself reactive (its pattern moves over still geometry).
        state.reactive = 0;
        for (const mesh of objects) {
            const material = mesh.material;
            if (!material?.isWaterMaterial || !(material.flowReactive > 0) || mesh.isInstancedMesh || mesh.visible === false) continue;
            const geometryData = this.#meshGeometry(mesh);
            const variant = this.#meshVariant(mesh, geometryData);
            if (!(variant & VARIANT.flow)) continue;
            const program = this.#velocityProgram((variant & VELOCITY_FLAGS) | VELOCITY_REACTIVE);
            if (!program) continue;
            const geometry = this.#getGeometryState(geometryData);
            const model = mesh.transform.GetMatrix(this.scratch.model);
            program.Use();
            gl.bindVertexArray(geometry.vao);
            this.#setMatrix(program, "uModel", model);
            this.#setMatrix(program, "uVelPrevModel", model);
            this.#setMatrix(program, "uNormalMatrix", this.#normalMatrix(model));
            this.#setMatrix(program, "uView", camera.viewMatrix);
            this.#setMatrix(program, "uProjection", camera.projectionMatrix);
            this.#setMatrix(program, "uVelViewProjection", state.viewProjection);
            this.#setMatrix(program, "uVelPrevViewProjection", state.previousViewProjection);
            this.#setMatrix(program, "uVelPrevView", state.previousView);
            this.gl.uniform4fv(program.GetUniform("uVelWind[0]"), wind);
            this.#bindTextureObject(program, 1, "uVelDepth", depth);
            this.#setVec4(program, "uVelDepthParams", state.depthRows);
            this.#set1f(program, "uFlowReactive", material.flowReactive);
            const cull = material.twoSided ? "none" : "back";
            if (cull === "none") gl.disable(gl.CULL_FACE);
            this.#drawGeometry(geometry, mesh, 0);
            if (cull === "none") gl.enable(gl.CULL_FACE);
            state.reactive++;
        }
        gl.bindVertexArray(null);
        for (const unit of [0, 1, JOINT_UNIT - 1]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, null); }
    }

    /**
     * AAA-07: the TAA resolve of the frame drawn into `target` (a texture target, single-sampled:
     * HDR, post, grade or offscreen): its depth copied (one blit), the velocity, the resolve into the
     * next history and the history (sharpened) back into the target. Returns false when a program
     * does not compile (the frame stays as drawn and the history restarts).
     */
    #drawTaa(taa, scene, camera, objects, opaqueCount, framebuffer, target, hdr) {
        const gl = this.gl, state = this.#taaState;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        // AAA-10: the reactive resolve only while flowing water is in view (otherwise the program of before).
        const reactive = objects.some(mesh => mesh.material?.isWaterMaterial && mesh.material.flowActive && mesh.material.flowReactive > 0);
        const resolve = reactive ? this.#fullScreenProgram("taa:resolve:reactive", FlowResolveFragment(TAA_RESOLVE_FRAGMENT) ?? TAA_RESOLVE_FRAGMENT, "TaaResolveReactive")
            : this.#fullScreenProgram("taa:resolve", TAA_RESOLVE_FRAGMENT, "TaaResolve");
        const output = this.#fullScreenProgram("taa:output", TAA_OUTPUT_FRAGMENT, "TaaOutput");
        if (!resolve || !output || !target?.color || !this.programPipeline.Ready(resolve, output)) { state.valid = false; return null; }
        this.#getTaaTargets(width, height, true);
        const copy = this.#drawVelocity(scene, camera, objects, opaqueCount, framebuffer, hdr);
        if (!copy) return null;
        // The history restarts with the velocity, and when the last TAA frame was not the previous one.
        const reset = state.reset || state.historyFrame !== state.frame - 1;
        const rows = state.depthRows;

        // The resolve, into the other history.
        const previous = state.history[state.current], next = state.history[1 - state.current];
        gl.bindFramebuffer(gl.FRAMEBUFFER, next.framebuffer);
        gl.viewport(0, 0, width, height);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.colorMask(true, true, true, true);
        gl.bindVertexArray(this.emptyVertexArray);
        resolve.Use();
        this.#bindTextureObject(resolve, 0, "uTaaColor", target.color);
        this.#bindTextureObject(resolve, 1, "uTaaHistory", previous.texture);
        this.#bindTextureObject(resolve, 2, "uTaaVelocity", state.velocity.texture);
        this.#bindTextureObject(resolve, 3, "uTaaDepth", copy.depth);
        this.#setVec4(resolve, "uTaaDepthParams", rows);
        const blend = state.blend;
        blend[0] = taa.blend; blend[1] = Math.max(taa.blend, taa.motionBlend); blend[2] = reset ? 1 : 0; blend[3] = hdr ? 1 : 0;
        this.#setVec4(resolve, "uTaaBlend", blend);
        this.#setVec2(resolve, "uTaaJitter", state.jitter);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("taa");

        // The resolved frame back into the scene target (colour only), sharpened.
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.resolveFramebuffer ?? target.framebuffer);
        output.Use();
        this.#bindTextureObject(output, 0, "uTaaResolved", next.texture);
        this.#set1f(output, "uTaaSharpness", taa.sharpness);
        gl.colorMask(true, true, true, false);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("taa");
        gl.colorMask(true, true, true, true);
        for (const unit of [0, 1, 2, 3]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, null); }
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        state.current = 1 - state.current;
        state.historyFrame = state.frame;
        state.reset = reset;
        return copy;
    }

    /**
     * AAA-07 / AAA-08: the frame's velocity into the TAA velocity target (see #drawTaaVelocity),
     * after the frame's depth is copied (one blit; returned, null when the matrices do not invert):
     * the matrices of this frame, then the previous frame's become this one's.
     */
    #drawVelocity(scene, camera, objects, opaqueCount, framebuffer, hdr) {
        const state = this.#taaState;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        this.#getTaaTargets(width, height, false);
        const reset = !state.valid || state.camera !== camera || state.width !== width || state.height !== height || state.hdr !== hdr;
        // This frame's view-projection without the jitter (velocities and the next frame's
        // reprojection), and the inverse of the jittered one (the depth buffer's).
        Mat4.multiply(state.viewProjection, state.projection, camera.viewMatrix);
        if (!Mat4.invert(state.inverse, Mat4.multiply(state.inverse, camera.projectionMatrix, camera.viewMatrix))
            || !Mat4.invert(state.inverseProjection, camera.projectionMatrix)) { state.valid = false; return null; }
        if (reset) { state.previousViewProjection.set(state.viewProjection); state.previousView.set(camera.viewMatrix); }
        const ip = state.inverseProjection, rows = state.depthRows;
        rows[0] = ip[10]; rows[1] = ip[14]; rows[2] = ip[11]; rows[3] = ip[15];
        const copy = this.#copyScene(framebuffer, hdr, true);
        this.#drawTaaVelocity(scene, camera, objects, opaqueCount, copy.depth, state);
        state.previousViewProjection.set(state.viewProjection);
        state.previousView.set(camera.viewMatrix);
        state.camera = camera; state.width = width; state.height = height; state.hdr = hdr;
        state.valid = true; state.reset = reset;
        return copy;
    }

    /** AAA-08: the per-frame state of motion blur, depth of field and lens flare (created on first use). */
    #post() {
        return this.#postState ??= {
            motionBlur: /** @type {any} */ ({}), dof: /** @type {any} */ ({}), targets: new Map(), dirt: null,
            dofFocus: 0, dofFocalLength: 0, inverseProjection: Mat4.create(), viewProjection: Mat4.create(),
            rows: new Float32Array(4), lens: new Float32Array(4), tilt: new Float32Array(4), shape: new Float32Array(4), scale: new Float32Array(4),
            ghosts: new Float32Array(4), flareShape: new Float32Array(4), composite: new Float32Array(4), light: new Float32Array(4), view: new Float32Array(4),
            elements: new Float32Array(FLARE_SPRITES.length * 4), tints: new Float32Array(FLARE_SPRITES.length * 3), clip: [0, 0, 0, 0], point: [0, 0, 0],
            matrix: Mat4.create(),
        };
    }

    /** AAA-08: the frame's motion blur: the renderer's settings with the camera's `motionBlur` override; null when off or without RGBA16F. */
    #frameMotionBlur(camera) {
        if (!this.#motionBlur && !camera?.motionBlur) return null;
        const settings = OverrideFields(MOTION_BLUR_FIELDS, MOTION_BLUR_DEFAULTS, this.#motionBlur, camera?.motionBlur, this.#post().motionBlur);
        return settings?.enabled && settings.shutterAngle > 0 && this.#bloomCanFloat() ? settings : null;
    }

    /** AAA-08: the frame's depth of field: the renderer's settings with the camera's `dof` override; null when off, without RGBA16F, or orthographic without tilt-shift. */
    #frameDof(camera) {
        if (!this.#dof && !camera?.dof) return null;
        const settings = OverrideFields(DOF_FIELDS, DOF_DEFAULTS, this.#dof, camera?.dof, this.#post().dof);
        if (!settings?.enabled) return null;
        if (camera.projectionMatrix[11] === 0 && !(settings.tiltShift > 0)) return null;
        return this.#bloomCanFloat() ? settings : null;
    }

    /**
     * AAA-08: a post-effect target (`attachments` textures on one framebuffer, drawn together),
     * reallocated with its size or format, in the resource ledger under `name`.
     */
    #postTarget(name, width, height, format = "RGBA16F", filter = "nearest", attachments = 1) {
        const gl = this.gl, targets = this.#post().targets;
        let target = targets.get(name);
        if (target && target.width === width && target.height === height && target.format === format) return target;
        if (!target) {
            target = { framebuffer: gl.createFramebuffer(), textures: [], texture: null, width: 0, height: 0, format: null };
            this.ownedFramebuffers.add(target.framebuffer);
            for (let k = 0; k < attachments; k++) { const texture = gl.createTexture(); this.ownedTextures.add(texture); target.textures.push(texture); }
            target.texture = target.textures[0];
            targets.set(name, target);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        target.textures.forEach((texture, k) => {
            gl.bindTexture(gl.TEXTURE_2D, texture);
            if (format === "RGBA16F") gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
            else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            SetTargetSampling(gl, filter === "linear" ? gl.LINEAR : gl.NEAREST);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, texture, 0);
        });
        if (attachments > 1) gl.drawBuffers(target.textures.map((_, k) => gl.COLOR_ATTACHMENT0 + k));
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Object.assign(target, { width, height, format });
        const bytes = width * height * (format === "RGBA16F" ? 8 : 4) * attachments;
        this.#registerTarget(name, { format, samples: 0, scale: width / Math.max(1, this.canvas.width || 1), colorSpace: "scene", width, height,
            ...(attachments > 1 ? { count: attachments } : {}), colorBytes: bytes, bytes });
        return target;
    }

    /** AAA-08: a copy of the frame's colour (one blit from `source`), the input of an effect that writes the frame. */
    #postCopy(source, hdr) {
        const gl = this.gl;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        const chain = this.#postTarget("postCopy", width, height, hdr ? "RGBA16F" : "RGBA8");
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, chain.framebuffer);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return chain;
    }

    /** AAA-08: full-screen pass state (no depth, no blending, no culling, the empty vertex array). */
    #beginEffect() {
        const gl = this.gl;
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.colorMask(true, true, true, true);
        gl.bindVertexArray(this.emptyVertexArray);
    }

    /** AAA-08: back to the renderer's default state after full-screen passes (texture units 0..units-1 cleared). */
    #endEffect(units) {
        const gl = this.gl;
        for (let unit = 0; unit < units; unit++) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, null); gl.bindSampler(unit, null); }
        gl.disable(gl.BLEND);
        gl.colorMask(true, true, true, true);
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    /** AAA-08: one full-screen triangle into `framebuffer` (`width` × `height`), counted in `scope`. */
    #effectPass(framebuffer, width, height, scope) {
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.viewport(0, 0, width, height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen(scope);
    }

    /** AAA-08: the world point `autoFocus: "target"` focuses on (a point, an object with a transform or a position), or null. */
    #focusPoint(target) {
        if (!target || typeof target === "string") return null;
        if (Array.isArray(target) || ArrayBuffer.isView(target)) return target.length >= 3 ? target : null;
        const transform = target.root ?? target.transform ?? target;
        if (typeof transform?.GetMatrix === "function") {
            const m = transform.GetMatrix(this.#post().matrix), point = this.#post().point;
            point[0] = m[12]; point[1] = m[13]; point[2] = m[14];
            return point;
        }
        return Array.isArray(target.position) ? target.position : null;
    }

    /**
     * AAA-08: depth of field over the frame in `target` (see Post/DepthOfField.js): auto-focus (1×1),
     * half-resolution prepare, CoC tiles (two passes and the dilation), the gather into the far and
     * near fields, and the composite from a copy of the frame back into `output`.
     */
    #drawDof(dof, target, output, depth, camera, hdr) {
        const gl = this.gl, state = this.#post();
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        const programs = {
            focus: this.#fullScreenProgram("dof:focus", DOF_FOCUS_FRAGMENT, "DofFocus"),
            prepare: this.#fullScreenProgram("dof:prepare", DOF_PREPARE_FRAGMENT, "DofPrepare"),
            tileX: this.#fullScreenProgram("dof:tileX", DOF_TILE_X_FRAGMENT, "DofTileX"),
            tileY: this.#fullScreenProgram("dof:tileY", DOF_TILE_Y_FRAGMENT, "DofTileY"),
            dilate: this.#fullScreenProgram("dof:dilate", DOF_DILATE_FRAGMENT, "DofDilate"),
            gather: this.#fullScreenProgram("dof:gather", DOF_GATHER_FRAGMENT, "DofGather"),
            fill: this.#fullScreenProgram("dof:fill", DOF_FILL_FRAGMENT, "DofFill"),
            composite: this.#fullScreenProgram("dof:composite", DOF_COMPOSITE_FRAGMENT, "DofComposite"),
        };
        if (Object.values(programs).some(program => !program) || !target?.color || !this.programPipeline.Ready(...Object.values(programs))) return false;
        const orthographic = camera.projectionMatrix[11] === 0;
        const fov = Number.isFinite(camera.fov) ? camera.fov : 60;
        let focus = dof.focusDistance;
        if (dof.autoFocus === "target") {
            const point = this.#focusPoint(dof.focusTarget);
            const v = camera.viewMatrix;
            if (point) focus = Math.max(0.01, -(v[2] * point[0] + v[6] * point[1] + v[10] * point[2] + v[14]));
        }
        const center = dof.autoFocus === "center" && !orthographic;
        const [scale, f] = DofLens(dof, fov, height);
        const lens = state.lens, tilt = state.tilt, rows = state.rows, shape = state.shape;
        lens[0] = orthographic ? 0 : scale; lens[1] = f; lens[2] = center ? -1 : Math.max(focus, f + 1e-3); lens[3] = dof.maxRadius;
        tilt[0] = dof.tiltShift; tilt[1] = dof.tiltShiftCenter; tilt[2] = dof.tiltShiftWidth; tilt[3] = dof.tiltShift > 0 ? 1 : 0;
        if (!Mat4.invert(state.inverseProjection, camera.projectionMatrix)) return false;
        const ip = state.inverseProjection;
        rows[0] = ip[10]; rows[1] = ip[14]; rows[2] = ip[11]; rows[3] = ip[15];
        state.dofFocus = center ? -1 : lens[2];
        state.dofFocalLength = f * 1000;
        const halfWidth = Math.ceil(width / 2), halfHeight = Math.ceil(height / 2);
        const tile = Math.max(1, Math.ceil(dof.maxRadius / 2));
        const tilesWidth = Math.ceil(halfWidth / tile), tilesHeight = Math.ceil(halfHeight / tile);
        const copy = this.#postCopy(output, hdr);
        const focusTarget = this.#postTarget("dofFocus", 1, 1);
        const prepared = this.#postTarget("dofPrepare", halfWidth, halfHeight);
        const tilesX = this.#postTarget("dofTilesX", tilesWidth, halfHeight);
        const tilesY = this.#postTarget("dofTilesY", tilesWidth, tilesHeight);
        const dilated = this.#postTarget("dofTiles", tilesWidth, tilesHeight);
        const layers = this.#postTarget("dofLayers", halfWidth, halfHeight, "RGBA16F", "linear", 2);
        const filled = this.#postTarget("dofFilled", halfWidth, halfHeight, "RGBA16F", "linear", 2);
        this.#beginEffect();
        const coc = program => {
            this.#bindTextureObject(program, 1, "uDofDepth", depth);
            this.#bindTextureObject(program, 2, "uDofFocus", focusTarget.texture);
            this.#setVec4(program, "uDofDepthParams", rows);
            this.#setVec4(program, "uDofLens", lens);
            this.#setVec4(program, "uDofTilt", tilt);
        };
        if (center) {
            programs.focus.Use();
            this.#bindTextureObject(programs.focus, 1, "uDofDepth", depth);
            this.#setVec4(programs.focus, "uDofDepthParams", rows);
            this.#effectPass(focusTarget.framebuffer, 1, 1, "dof");
        }
        programs.prepare.Use();
        this.#bindTextureObject(programs.prepare, 0, "uDofColor", copy.texture);
        coc(programs.prepare);
        this.#effectPass(prepared.framebuffer, halfWidth, halfHeight, "dof");
        programs.tileX.Use();
        this.#bindTextureObject(programs.tileX, 0, "uDofSource", prepared.texture);
        this.#set1f(programs.tileX, "uDofTile", tile);
        this.#effectPass(tilesX.framebuffer, tilesWidth, halfHeight, "dof");
        programs.tileY.Use();
        this.#bindTextureObject(programs.tileY, 0, "uDofSource", tilesX.texture);
        this.#set1f(programs.tileY, "uDofTile", tile);
        this.#effectPass(tilesY.framebuffer, tilesWidth, tilesHeight, "dof");
        programs.dilate.Use();
        this.#bindTextureObject(programs.dilate, 0, "uDofSource", tilesY.texture);
        this.#effectPass(dilated.framebuffer, tilesWidth, tilesHeight, "dof");
        programs.gather.Use();
        this.#bindTextureObject(programs.gather, 0, "uDofSource", prepared.texture);
        this.#bindTextureObject(programs.gather, 1, "uDofTiles", dilated.texture);
        shape[0] = DOF_RINGS[dof.quality] ?? DOF_RINGS.medium; shape[1] = dof.shape === "hexagon" ? 1 : 0; shape[2] = dof.rotation * Math.PI / 180; shape[3] = tile;
        this.#setVec4(programs.gather, "uDofShape", shape);
        this.#effectPass(layers.framebuffer, halfWidth, halfHeight, "dof");
        programs.fill.Use();
        this.#bindTextureObject(programs.fill, 0, "uDofFar", layers.textures[0]);
        this.#bindTextureObject(programs.fill, 1, "uDofNear", layers.textures[1]);
        this.#effectPass(filled.framebuffer, halfWidth, halfHeight, "dof");
        programs.composite.Use();
        this.#bindTextureObject(programs.composite, 0, "uDofColor", copy.texture);
        coc(programs.composite);
        this.#bindTextureObject(programs.composite, 3, "uDofFar", filled.textures[0]);
        this.#bindTextureObject(programs.composite, 4, "uDofNear", filled.textures[1]);
        gl.colorMask(true, true, true, false);
        this.#effectPass(output, width, height, "dof");
        this.#endEffect(5);
        return true;
    }

    /**
     * AAA-08: motion blur over the frame in `target` (see Post/MotionBlur.js): tile max (two
     * passes), neighbour max, and the reconstruction from a copy of the frame back into `output`.
     */
    #drawMotionBlur(mb, target, output, velocity, depth, hdr) {
        const state = this.#post();
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        const tileX = this.#fullScreenProgram("mb:tileX", MOTION_BLUR_TILE_X_FRAGMENT, "MotionBlurTileX");
        const tileY = this.#fullScreenProgram("mb:tileY", MOTION_BLUR_TILE_Y_FRAGMENT, "MotionBlurTileY");
        const neighbor = this.#fullScreenProgram("mb:neighbor", MOTION_BLUR_NEIGHBOR_FRAGMENT, "MotionBlurNeighbor");
        const gather = this.#fullScreenProgram("mb:gather", MOTION_BLUR_FRAGMENT, "MotionBlur");
        if (!tileX || !tileY || !neighbor || !gather || !target?.color || !this.programPipeline.Ready(tileX, tileY, neighbor, gather)) return false;
        const tile = MotionBlurTile(mb.maxBlur);
        const tilesWidth = Math.ceil(width / tile), tilesHeight = Math.ceil(height / tile);
        const scale = state.scale;
        scale[0] = 0.5 * mb.shutterAngle / 360; scale[1] = mb.maxBlur; scale[2] = tile; scale[3] = mb.samples;
        const copy = this.#postCopy(output, hdr);
        const tilesX = this.#postTarget("motionBlurTilesX", tilesWidth, height);
        const tilesY = this.#postTarget("motionBlurTilesY", tilesWidth, tilesHeight);
        const neighbors = this.#postTarget("motionBlurTiles", tilesWidth, tilesHeight);
        this.#beginEffect();
        tileX.Use();
        this.#bindTextureObject(tileX, 1, "uMbVelocity", velocity);
        this.#setVec4(tileX, "uMbScale", scale);
        this.#effectPass(tilesX.framebuffer, tilesWidth, height, "motionBlur");
        tileY.Use();
        this.#bindTextureObject(tileY, 0, "uMbTiles", tilesX.texture);
        this.#setVec4(tileY, "uMbScale", scale);
        this.#effectPass(tilesY.framebuffer, tilesWidth, tilesHeight, "motionBlur");
        neighbor.Use();
        this.#bindTextureObject(neighbor, 0, "uMbTiles", tilesY.texture);
        this.#effectPass(neighbors.framebuffer, tilesWidth, tilesHeight, "motionBlur");
        gather.Use();
        this.#bindTextureObject(gather, 0, "uMbColor", copy.texture);
        this.#bindTextureObject(gather, 1, "uMbVelocity", velocity);
        this.#bindTextureObject(gather, 2, "uMbNeighbor", neighbors.texture);
        this.#bindTextureObject(gather, 3, "uMbDepth", depth);
        this.#setVec4(gather, "uMbScale", scale);
        this.#setVec4(gather, "uMbDepthParams", this.#taaState.depthRows);
        this.gl.colorMask(true, true, true, false);
        this.#effectPass(output, width, height, "motionBlur");
        this.#endEffect(4);
        return true;
    }

    /** AAA-08: the lens-dirt texture of the settings (an image, a Texture, or the generated one). */
    #flareDirt(flare) {
        const gl = this.gl, state = this.#post();
        let source = flare.dirtTexture;
        if (typeof source === "string" && source) {
            const image = this.assets?.images?.[source];
            if (!image) this.#warnOnce(`flare-dirt:${source}`, `Render3D: lensFlare.dirtTexture "${source}" is not loaded; using the generated dirt.`);
            source = image ?? null;
        }
        if (source && typeof source === "object") {
            if (typeof WebGLTexture !== "undefined" && source instanceof WebGLTexture) return source;
            const texture = this.#resolveTexture(source)?.EnsureGPU(this.gl, null);
            if (texture) return texture;
        }
        if (!state.dirt) {
            const size = 256;
            state.dirt = gl.createTexture();
            this.ownedTextures.add(state.dirt);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, state.dirt);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, LensDirtPixels(size));
            SetTargetSampling(gl, gl.LINEAR);
            gl.bindTexture(gl.TEXTURE_2D, null);
        }
        return state.dirt;
    }

    /**
     * AAA-08: the lens flare over the frame in `target` (see Post/LensFlare.js): the screen-space
     * flare (threshold and downsample, ghosts and halo at a quarter resolution, a tent, the additive
     * composite with starburst and dirt), then the sprite flares of the lights with `flare` > 0.
     * Returns `{ sprites }`, or null when nothing could be drawn.
     */
    #drawLensFlare(flare, target, output, depth, scene, camera, hdr, exposure) {
        const gl = this.gl, state = this.#post();
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        if (!target?.color) return null;
        const float = hdr || this.#bloomCanFloat();
        const format = float ? "RGBA16F" : "RGBA8";
        const sampler = this.#linearSampler();
        let sprites = 0;
        this.#beginEffect();
        if (flare.intensity > 0 && (flare.ghosts > 0 || flare.halo > 0)) {
            const prefilter = this.#fullScreenProgram("flare:prefilter", FLARE_PREFILTER_FRAGMENT, "FlarePrefilter");
            const downsample = this.#fullScreenProgram("bloom:downsample", BloomDownsampleFragment(false), "BloomDownsample");
            const upsample = this.#fullScreenProgram("bloom:upsample", BLOOM_UPSAMPLE_FRAGMENT, "BloomUpsample");
            const features = this.#fullScreenProgram("flare:features", FLARE_FEATURES_FRAGMENT, "FlareFeatures");
            const composite = this.#fullScreenProgram("flare:composite", FLARE_COMPOSITE_FRAGMENT, "FlareComposite");
            if (prefilter && downsample && upsample && features && composite && this.programPipeline.Ready(prefilter, downsample, upsample, features, composite)) {
                const halfWidth = Math.max(1, Math.floor(width / 2)), halfHeight = Math.max(1, Math.floor(height / 2));
                const quarterWidth = Math.max(1, Math.floor(width / 4)), quarterHeight = Math.max(1, Math.floor(height / 4));
                const bright = this.#postTarget("flareBright", halfWidth, halfHeight, format, "linear");
                const small = this.#postTarget("flareQuarter", quarterWidth, quarterHeight, format, "linear");
                const ghosts = this.#postTarget("flareGhosts", quarterWidth, quarterHeight, format, "linear");
                const blurred = this.#postTarget("flare", halfWidth, halfHeight, format, "linear");
                gl.bindSampler(0, sampler);
                gl.bindSampler(1, sampler);
                const threshold = flare.threshold / exposure, knee = Math.max(0.5 / exposure, 1e-5);
                prefilter.Use();
                gl.uniform4f(prefilter.GetUniform("uThreshold"), threshold, threshold - knee, 2 * knee, 0.25 / knee);
                this.#bindTextureObject(prefilter, 0, "uSource", target.color);
                this.#effectPass(bright.framebuffer, halfWidth, halfHeight, "lensFlare");
                downsample.Use();
                this.#bindTextureObject(downsample, 0, "uSource", bright.texture);
                gl.uniform2f(downsample.GetUniform("uTexel"), 1 / halfWidth, 1 / halfHeight);
                this.#effectPass(small.framebuffer, quarterWidth, quarterHeight, "lensFlare");
                features.Use();
                this.#bindTextureObject(features, 0, "uFlareSource", small.texture);
                const g = state.ghosts, sh = state.flareShape;
                g[0] = flare.ghosts; g[1] = flare.ghostSpacing; g[2] = flare.halo; g[3] = flare.haloRadius;
                sh[0] = flare.chromatic; sh[1] = width / height; sh[2] = 0; sh[3] = 0;
                this.#setVec4(features, "uFlareGhosts", g);
                this.#setVec4(features, "uFlareShape", sh);
                this.#effectPass(ghosts.framebuffer, quarterWidth, quarterHeight, "lensFlare");
                upsample.Use();
                this.#bindTextureObject(upsample, 0, "uSource", ghosts.texture);
                gl.uniform2f(upsample.GetUniform("uTexel"), 1 / quarterWidth, 1 / quarterHeight);
                gl.uniform1f(upsample.GetUniform("uRadius"), 1);
                gl.uniform1f(upsample.GetUniform("uScale"), 1);
                this.#effectPass(blurred.framebuffer, halfWidth, halfHeight, "lensFlare");
                const dirt = this.#flareDirt(flare);
                composite.Use();
                this.#bindTextureObject(composite, 0, "uFlareSource", blurred.texture);
                this.#bindTextureObject(composite, 1, "uFlareDirt", dirt);
                const v = camera.viewMatrix, c = state.composite;
                // The starburst turns with the camera's heading and pitch.
                c[0] = flare.intensity; c[1] = flare.starburst; c[2] = flare.dirt; c[3] = Math.atan2(v[2], v[10]) * 2 + v[6] * 3;
                this.#setVec4(composite, "uFlareComposite", c);
                this.#set1f(composite, "uFlareAspect", width / height);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.ONE, gl.ONE);
                gl.colorMask(true, true, true, false);
                this.#effectPass(output, width, height, "lensFlare");
                gl.colorMask(true, true, true, true);
                gl.disable(gl.BLEND);
            }
        }
        if (flare.sprites && depth) sprites = this.#drawFlareSprites(scene, camera, output, depth);
        this.#endEffect(2);
        return { sprites };
    }

    /** AAA-08: the sprite flares of the lights with `flare` > 0 (additive, into `output`); returns how many lights drew. */
    #drawFlareSprites(scene, camera, output, depth) {
        const gl = this.gl, state = this.#post();
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        let entry = this.materialPrograms.get("flare:sprite");
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try { entry = { shader: this.#program(FLARE_SPRITE_VERTEX, FLARE_SPRITE_FRAGMENT, "FlareSprite") }; } catch (error) { entry = { error }; console.error(`FlareSprite: ${error.message}`); }
            this.materialPrograms.set("flare:sprite", entry);
        }
        const program = entry.shader;
        if (!program) return 0;
        const vp = Mat4.multiply(state.viewProjection, camera.projectionMatrix, camera.viewMatrix);
        const clip = state.clip, light = state.light, view = state.view, elements = state.elements, tints = state.tints;
        program.Use();
        this.#bindTextureObject(program, 0, "uFlareDepth", depth);
        view[0] = width / height; view[1] = 0; view[2] = 0.012; view[3] = 0;
        this.#setVec4(program, "uFlareView", view);
        FLARE_SPRITES.forEach((sprite, k) => { elements[k * 4] = sprite.t; elements[k * 4 + 1] = sprite.size; elements[k * 4 + 2] = sprite.shape; elements[k * 4 + 3] = sprite.alpha; });
        gl.uniform4fv(program.GetUniform("uFlareElements[0]"), elements);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.colorMask(true, true, true, false);
        gl.bindFramebuffer(gl.FRAMEBUFFER, output);
        gl.viewport(0, 0, width, height);
        let drawn = 0;
        const project = (x, y, z, w) => {
            for (let r = 0; r < 4; r++) clip[r] = vp[r] * x + vp[4 + r] * y + vp[8 + r] * z + vp[12 + r] * w;
            return clip[3] > 1e-6;
        };
        for (const item of scene.lights) {
            if (drawn >= FLARE_MAX_LIGHTS) break;
            if (!(item.flare > 0) || item.enabled === false || !(item.type === "directional" || item.type === "point" || item.type === "spot")) continue;
            let depthAt = 1;
            if (item.type === "directional") {
                const d = item.direction;
                if (!project(-d[0], -d[1], -d[2], 0)) continue;
            } else {
                // Moved towards the camera a little, so the light's own bulb mesh does not hide it.
                const p = item.position, e = camera.position;
                const dx = e[0] - p[0], dy = e[1] - p[1], dz = e[2] - p[2], distance = Math.hypot(dx, dy, dz) || 1;
                const push = Math.min(0.5 * distance, Math.max(0.3, 0.05 * distance)) / distance;
                if (!project(p[0] + dx * push, p[1] + dy * push, p[2] + dz * push, 1)) continue;
                depthAt = Math.min(1, (clip[2] / clip[3]) * 0.5 + 0.5);
            }
            light[0] = (clip[0] / clip[3]) * 0.5 + 0.5; light[1] = (clip[1] / clip[3]) * 0.5 + 0.5; light[2] = depthAt; light[3] = 1;
            if (light[0] < -0.25 || light[0] > 1.25 || light[1] < -0.25 || light[1] > 1.25) continue;
            const color = item.color ?? [1, 1, 1], strength = item.flare;
            FLARE_SPRITES.forEach((sprite, k) => { for (let c = 0; c < 3; c++) tints[k * 3 + c] = sprite.color[c] * color[c] * strength; });
            this.#setVec4(program, "uFlareLight", light);
            gl.uniform3fv(program.GetUniform("uFlareTints[0]"), tints);
            gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, FLARE_SPRITES.length);
            if (this.profiler) this.#countFullScreen("lensFlare");
            drawn++;
        }
        gl.colorMask(true, true, true, true);
        gl.disable(gl.BLEND);
        return drawn;
    }

    /**
     * AAA-07: an effect's full-screen program, with its noise rotated every frame while TAA runs
     * with `effects` (see TaaNoiseFragment; `key` + ":taa"), and its uTaaNoise set; the plain
     * program otherwise (or when the edit point is missing).
     */
    #effectProgram(key, fragment, label, effect) {
        const noise = this.#taaRecording && this.#taaNoise && this.#taa.effects;
        const edited = noise ? TaaNoiseFragment(fragment, effect) : null;
        const program = edited ? this.#fullScreenProgram(`${key}:taa`, edited, label) : this.#fullScreenProgram(key, fragment, label);
        if (program && edited) {
            program.Use();
            this.#set1f(program, "uTaaNoise", TaaNoise(this.#taaState.frame));
        }
        return program;
    }

    /** G7: the normal pre-pass program of a mesh's variant flags (the standard vertex stage, see AO_NORMAL_FRAGMENT); null when it does not compile. */
    #gtaoNormalProgram(flags) {
        const vertex = this.builtinSources.standard[0];
        const key = `gtao:normal\u0000${flags}\u0000${vertex}`;
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                // AAA-04: foliage's vertex stage (wind, grass LOD), so the occlusion moves with the leaves.
                const source = flags & VARIANT.foliage ? FoliageVertex(DefineVariant(vertex, flags)) : DefineVariant(vertex, flags);
                if (source === null) throw new Error("the standard vertex stage has no GF_FOLIAGE edit points");
                entry = { shader: this.#program(source, DefineVariant(AO_NORMAL_FRAGMENT, flags), `GtaoNormal ${flags}`, "object") };
            } catch (error) {
                entry = { error };
                this.#warnOnce(`gtao-normal:${flags}`, `Render3D: the AO normal pre-pass does not compile for variant ${flags} (${error.message}).`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /**
     * G7: ambient occlusion of the main view, before its colour pass. A half-resolution pre-pass
     * of the opaque meshes (normals and depth), GTAO, a depth-aware denoise; returns the result for
     * the GF_GTAO lit programs (see Post/Gtao.js), or null when nothing could be drawn.
     */
    #drawGtao(ao, scene, camera, objects) {
        const gl = this.gl;
        const fullWidth = this.canvas.width || 1, fullHeight = this.canvas.height || 1;
        const [width, height] = AoSize(fullWidth, fullHeight);
        const gtaoProgram = this.#effectProgram(`gtao:${ao.quality}`, GtaoFragment(ao.quality), "Gtao", "gtao");
        const denoise = this.#fullScreenProgram("gtao:denoise", GTAO_DENOISE_FRAGMENT, "GtaoDenoise");
        if (!gtaoProgram || !denoise || !this.programPipeline.Ready(gtaoProgram, denoise)) return null;
        const target = this.#getGtaoTargets(width, height);
        const inverse = this.scratch.inverseProjection;
        if (!Mat4.invert(inverse, camera.projectionMatrix)) return null;

        // Pre-pass: the opaque meshes of the main view (as the colour pass will draw them).
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.prepass);
        gl.viewport(0, 0, width, height);
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.BLEND);
        this.passSerial = ++PassSerial;
        const planes = this.#passPlanes(camera);
        for (const mesh of objects) {
            const material = mesh.material ?? {};
            if (material.type === "celestial" || material.transparent || (material.type === "shader" && material.domain === "post")) continue;
            if (material.asset?.render.depthWrite === false) continue;
            if (mesh.isInstancedMesh && !mesh.count) continue;
            const geometryData = this.#meshGeometry(mesh);
            let flags = this.#meshVariant(mesh, geometryData) & AO_NORMAL_FLAGS;
            let program = this.#gtaoNormalProgram(flags);
            // AAA-04: a foliage stage that does not compile here draws without its wind.
            if (!program && (flags & VARIANT.foliage)) program = this.#gtaoNormalProgram(flags &= ~(VARIANT.foliage | VARIANT.foliageMask | VARIANT.grass));
            if (!program) continue;
            const geometry = this.#getGeometryState(geometryData);
            const model = mesh.transform.GetMatrix(this.scratch.model);
            const packs = mesh.isInstancedMesh && (mesh.cullInstances || mesh.lod);
            let copies = mesh.isInstancedMesh ? mesh.count : 0;
            if (packs) {
                copies = this.#packInstances(mesh, geometry, model, mesh.cullInstances ? planes : null);
                if (!copies) continue;
            }
            program.Use();
            gl.bindVertexArray(mesh.isInstancedMesh ? this.#getInstanceState(mesh, geometry, packs).vao : geometry.vao);
            if (flags & VARIANT.skinned) this.#bindSkin(program, mesh.skin);
            this.#setMatrix(program, "uModel", model);
            this.#setMatrix(program, "uNormalMatrix", this.#normalMatrix(model));
            const stamp = this.#stampOf(program);
            if (stamp.pass !== this.passSerial) {
                stamp.pass = this.passSerial;
                this.#setMatrix(program, "uView", camera.viewMatrix);
                this.#setMatrix(program, "uProjection", camera.projectionMatrix);
                if (flags & (VARIANT.wind | VARIANT.foliage)) this.#bindWindForce(program, scene);
                if (flags & VARIANT.grass) this.#bindGrassCamera(program);
            }
            if (flags & VARIANT.wind) this.#setVec4(program, "uWindSway", this.#windSway(material.wind));
            if (flags & VARIANT.foliage) this.#bindFoliage(program, material, mesh, flags, false);
            if (flags & VARIANT.alphaTest) this.#bindAlphaCutout(program, material);
            const cull = material.twoSided ? "none" : material.asset?.render.cull ?? "back";
            if (cull === "none") gl.disable(gl.CULL_FACE);
            else if (cull === "front") gl.cullFace(gl.FRONT);
            this.#drawGeometry(geometry, mesh, copies);
            if (cull === "none") gl.enable(gl.CULL_FACE);
            else if (cull === "front") gl.cullFace(gl.BACK);
        }
        gl.bindVertexArray(null);

        // GTAO and the denoise: full-screen at half resolution, read texel by texel.
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        const projection = camera.projectionMatrix;
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.raw);
        gtaoProgram.Use();
        this.#bindTextureObject(gtaoProgram, 0, "uDepth", target.depth);
        this.#bindTextureObject(gtaoProgram, 1, "uNormal", target.normal);
        this.#setMatrix(gtaoProgram, "uInverseProjection", inverse);
        gl.uniform3f(gtaoProgram.GetUniform("uProjection"), projection[5], projection[11], projection[15]);
        const radius = ao.radius, falloffRange = Math.max(ao.falloff, 0.01) * radius;
        gl.uniform4f(gtaoProgram.GetUniform("uAo"), radius, -1 / falloffRange, (radius - falloffRange) / falloffRange + 1, height * 0.5);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("ao");
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.result);
        denoise.Use();
        this.#bindTextureObject(denoise, 0, "uDepth", target.depth);
        this.#bindTextureObject(denoise, 1, "uNormal", target.normal);
        this.#bindTextureObject(denoise, 2, "uRaw", target.rawColor);
        this.#setMatrix(denoise, "uInverseProjection", inverse);
        // The packed distances' unit: the far plane's view distance (its NDC depth is 1).
        const far = Math.abs((inverse[10] + inverse[14]) / (inverse[11] + inverse[15])) || 1;
        gl.uniform3f(denoise.GetUniform("uDenoise"), radius * 0.1, ao.intensity, far);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("ao");
        for (const unit of [0, 1, 2]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, null); }
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, fullWidth, fullHeight);

        // The lit programs' upsample: window depth to view depth (inverse projection, rows z and w).
        const depth = this.scratch.gtaoDepth, upsample = this.scratch.gtaoUpsample;
        depth[0] = inverse[10]; depth[1] = inverse[14]; depth[2] = inverse[11]; depth[3] = inverse[15];
        upsample[0] = width / fullWidth; upsample[1] = height / fullHeight; upsample[2] = radius * 0.1; upsample[3] = 0.02;
        target.far = far;
        return target;
    }

    /** G7: a GF_GTAO program's occlusion map and upsample uniforms (once per program and pass). */
    #bindGtao(shader) {
        const target = this.frame.gtao;
        if (!target) return;
        this.#bindTextureObject(shader, GTAO_UNIT, "uGtaoMap", target.resultColor);
        this.#setVec4(shader, "uGtaoDepth", this.scratch.gtaoDepth);
        this.#setVec4(shader, "uGtaoUpsample", this.scratch.gtaoUpsample);
        this.#set1f(shader, "uGtaoFar", target.far);
    }

    /** AAA-06: the decal pre-pass program of a mesh's variant flags (the standard vertex stage, see DECAL_PREPASS_FRAGMENT); null when it does not compile. */
    #decalPrepassProgram(flags) {
        const vertex = this.builtinSources.standard[0];
        const key = `decal:prepass\u0000${flags}\u0000${vertex}`;
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                entry = { shader: this.#program(DefineVariant(vertex, flags), DefineVariant(DECAL_PREPASS_FRAGMENT, flags), `DecalPrepass ${flags}`, "object") };
            } catch (error) {
                entry = { error };
                this.#warnOnce(`decal-prepass:${flags}`, `Render3D: the decal pre-pass does not compile for variant ${flags} (${error.message}).`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /** AAA-06: the decal box program (DECAL_VERTEX / DECAL_FRAGMENT); null when it does not compile. */
    #decalBoxProgram() {
        const key = "decal:box";
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                entry = { shader: this.#program(DECAL_VERTEX, DECAL_FRAGMENT, "DecalBox") };
            } catch (error) {
                entry = { error };
                this.#warnOnce("decal-box", `Render3D: the decal program does not compile (${error.message}); decals are not drawn.`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /**
     * AAA-06: the full-resolution decal targets, reallocated when the size changes: the receivers'
     * pre-pass (RGBA8 normal + layers, DEPTH_COMPONENT32F depth texture) and the decal buffer (an
     * RGBA8 2D array of 3 layers, each a colour attachment of one framebuffer). All read texel by texel.
     */
    #getDecalTargets(width, height) {
        const gl = this.gl;
        let target = this.decalTarget;
        if (!target) {
            target = this.decalTarget = { width: 0, height: 0, prepass: gl.createFramebuffer(), surface: gl.createTexture(), depth: gl.createTexture(),
                framebuffer: gl.createFramebuffer(), buffer: gl.createTexture() };
            for (const framebuffer of [target.prepass, target.framebuffer]) this.ownedFramebuffers.add(framebuffer);
            for (const texture of [target.surface, target.depth, target.buffer]) this.ownedTextures.add(texture);
        }
        if (target.width === width && target.height === height) return target;
        gl.bindTexture(gl.TEXTURE_2D, target.surface);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        SetTargetSampling(gl, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, target.depth);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, width, height, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
        SetTargetSampling(gl, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.prepass);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.surface, 0);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, target.depth, 0);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, target.buffer);
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, width, height, 3, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        for (const [name, value] of [["TEXTURE_MIN_FILTER", gl.NEAREST], ["TEXTURE_MAG_FILTER", gl.NEAREST], ["TEXTURE_WRAP_S", gl.CLAMP_TO_EDGE], ["TEXTURE_WRAP_T", gl.CLAMP_TO_EDGE]])
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl[name], value);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        for (let layer = 0; layer < 3; layer++) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + layer, target.buffer, 0, layer);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT0 + 1, gl.COLOR_ATTACHMENT0 + 2]);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Object.assign(target, { width, height });
        const colorBytes = width * height * 4 * 4, depthBytes = width * height * 4;
        this.#registerTarget("decals", { format: "RGBA8", depthFormat: "DEPTH_COMPONENT32F", samples: 0, scale: 1, colorSpace: "data",
            width, height, colorBytes, depthBytes, bytes: colorBytes + depthBytes });
        return target;
    }

    /**
     * AAA-06: the frame's decal buffer, before the SSR pre-pass and the colour pass. A pre-pass of
     * the opaque meshes that receive decals (depth, geometric normal, decal layers), then the box of
     * every decal in view, in order, blended into the three layers (see DecalVariant.js). Returns
     * the target the GF_DECALS programs read, or null when nothing receives a decal in view.
     * @param {readonly import("../Decal/Decal3D.js").Decal3D[]} decals - Sorted (SortDecals).
     */
    #drawDecals(decals, scene, camera, objects) {
        const gl = this.gl;
        const start = performance.now();
        const stats = this.decalStats;
        stats.decals = decals.length; stats.visible = stats.receivers = 0; stats.ms = 0;
        const s = this.scratch.decal;
        Mat4.multiply(s.viewProjection, camera.projectionMatrix, camera.viewMatrix);
        if (!Mat4.invert(s.inverse, s.viewProjection)) return null;
        this.passSerial = ++PassSerial;
        const planes = this.#passPlanes(camera);
        // The decals in view (bounding sphere of the box against the frustum).
        const visible = [];
        let mask = 0;
        for (const decal of decals) {
            const sphere = decal.Sphere(s.sphere);
            let inside = true;
            for (let p = 0; p < 24 && inside; p += 4) inside = planes[p] * sphere[0] + planes[p + 1] * sphere[1] + planes[p + 2] * sphere[2] + planes[p + 3] >= -sphere[3];
            if (inside) { visible.push(decal); mask |= decal.layerMask; }
        }
        stats.visible = visible.length;
        // The opaque meshes that receive their layers (none: nothing is drawn, nothing allocated).
        const receivers = this.frame.decalReceivers;
        receivers.length = 0;
        if (visible.length) {
            for (const mesh of objects) {
                if (mesh.material?.asset?.render.depthWrite === false || (mesh.isInstancedMesh && !mesh.count)) continue;
                if (DecalLayersOf(mesh) & mask) receivers.push(mesh);
            }
        }
        if (!receivers.length) { stats.ms = performance.now() - start; return null; }
        const program = this.#decalBoxProgram();
        if (!program || !this.programPipeline.Ready(program)) return null;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        const target = this.#getDecalTargets(width, height);

        // Pre-pass: the opaque meshes that receive the visible decals' layers (as the colour pass draws them).
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.prepass);
        gl.viewport(0, 0, width, height);
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.BLEND);
        for (const mesh of receivers) {
            const material = mesh.material ?? {};
            const layers = DecalLayersOf(mesh);
            const geometryData = this.#meshGeometry(mesh);
            const flags = this.#meshVariant(mesh, geometryData) & DECAL_PREPASS_FLAGS;
            const prepass = this.#decalPrepassProgram(flags);
            if (!prepass) continue;
            const geometry = this.#getGeometryState(geometryData);
            const model = mesh.transform.GetMatrix(this.scratch.model);
            const packs = mesh.isInstancedMesh && (mesh.cullInstances || mesh.lod);
            let copies = mesh.isInstancedMesh ? mesh.count : 0;
            if (packs) {
                copies = this.#packInstances(mesh, geometry, model, mesh.cullInstances ? planes : null);
                if (!copies) continue;
            }
            prepass.Use();
            gl.bindVertexArray(mesh.isInstancedMesh ? this.#getInstanceState(mesh, geometry, packs).vao : geometry.vao);
            if (flags & VARIANT.skinned) this.#bindSkin(prepass, mesh.skin);
            this.#setMatrix(prepass, "uModel", model);
            this.#setMatrix(prepass, "uNormalMatrix", this.#normalMatrix(model));
            const stamp = this.#stampOf(prepass);
            if (stamp.pass !== this.passSerial) {
                stamp.pass = this.passSerial;
                this.#setMatrix(prepass, "uView", camera.viewMatrix);
                this.#setMatrix(prepass, "uProjection", camera.projectionMatrix);
                if (flags & VARIANT.wind) this.#bindWindForce(prepass, scene);
            }
            this.#set1f(prepass, "uDecalLayers", layers);
            if (flags & VARIANT.wind) this.#setVec4(prepass, "uWindSway", this.#windSway(material.wind));
            if (flags & VARIANT.alphaTest) this.#bindAlphaCutout(prepass, material);
            const cull = material.twoSided ? "none" : material.asset?.render.cull ?? "back";
            if (cull === "none") gl.disable(gl.CULL_FACE);
            else if (cull === "front") gl.cullFace(gl.FRONT);
            this.#drawGeometry(geometry, mesh, copies);
            if (cull === "none") gl.enable(gl.CULL_FACE);
            else if (cull === "front") gl.cullFace(gl.BACK);
            stats.receivers++;
        }
        gl.bindVertexArray(null);
        if (!stats.receivers) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            stats.ms = performance.now() - start;
            return null;
        }

        // The decals: back faces of each box (the camera may be inside), no depth test, blended "over".
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.CULL_FACE);
        gl.bindVertexArray(this.emptyVertexArray);
        program.Use();
        this.#bindTextureObject(program, 0, "uDecalDepth", target.depth);
        this.#bindTextureObject(program, 1, "uDecalSurface", target.surface);
        this.#setMatrix(program, "uDecalViewProjection", s.viewProjection);
        this.#setMatrix(program, "uDecalInverseViewProjection", s.inverse);
        const flagsLocation = program.GetUniform("uDecalFlags");
        for (const decal of visible) {
            const box = decal.BoxMatrix(s.box);
            if (!Mat4.invert(s.toBox, box)) continue;
            const axes = s.axes;
            for (let axis = 0; axis < 3; axis++) {
                const x = box[axis * 4], y = box[axis * 4 + 1], z = box[axis * 4 + 2], length = Math.hypot(x, y, z) || 1;
                axes[axis * 3] = x / length; axes[axis * 3 + 1] = y / length; axes[axis * 3 + 2] = z / length;
            }
            // A mirrored box (negative determinant) turns its faces inside out.
            const determinant = box[0] * (box[5] * box[10] - box[6] * box[9]) - box[4] * (box[1] * box[10] - box[2] * box[9]) + box[8] * (box[1] * box[6] - box[2] * box[5]);
            gl.cullFace(determinant < 0 ? gl.BACK : gl.FRONT);
            this.#setMatrix(program, "uDecalBox", box);
            this.#setMatrix(program, "uDecalWorldToBox", s.toBox);
            gl.uniform3f(program.GetUniform("uDecalAxisX"), axes[0], axes[1], axes[2]);
            gl.uniform3f(program.GetUniform("uDecalAxisY"), axes[3], axes[4], axes[5]);
            gl.uniform3f(program.GetUniform("uDecalAxisZ"), axes[6], axes[7], axes[8]);
            const clamp01 = value => Math.min(1, Math.max(0, Number(value) || 0));
            const color = s.color;
            color[0] = decal.color[0]; color[1] = decal.color[1]; color[2] = decal.color[2]; color[3] = clamp01(decal.color[3]) * clamp01(decal.opacity);
            const hasNormal = Boolean(decal.normalMap);
            s.blend[0] = clamp01(decal.albedoBlend); s.blend[1] = clamp01(hasNormal ? decal.normalBlend : decal.flatten);
            s.blend[2] = clamp01(decal.surfaceBlend); s.blend[3] = Math.max(0, Number(decal.normalScale) || 0);
            s.material[0] = clamp01(decal.roughness); s.material[1] = clamp01(decal.metallic);
            s.material[2] = clamp01((Number(decal.emissive) || 0) / DECAL_EMISSIVE_RANGE); s.material[3] = 0;
            const [cosStart, cosEnd] = DecalAngleCosines(decal.angleFade);
            s.fade[0] = cosStart; s.fade[1] = cosEnd; s.fade[2] = clamp01(decal.edgeFade); s.fade[3] = clamp01(decal.depthFade);
            s.uv[0] = decal.uvOffset[0]; s.uv[1] = decal.uvOffset[1]; s.uv[2] = decal.uvScale[0]; s.uv[3] = decal.uvScale[1];
            this.#setVec4(program, "uDecalColor", color);
            this.#setVec4(program, "uDecalBlend", s.blend);
            this.#setVec4(program, "uDecalMaterial", s.material);
            this.#setVec4(program, "uDecalFade", s.fade);
            this.#setVec4(program, "uDecalUv", s.uv);
            const albedo = this.#resolveTexture(decal.albedoMap), normal = this.#resolveTexture(decal.normalMap), orm = this.#resolveTexture(decal.ormMap);
            this.#bindTextureObject(program, 2, "uDecalAlbedoMap", albedo?.EnsureGPU(gl, this.whiteTexture) ?? this.whiteTexture);
            this.#bindTextureObject(program, 3, "uDecalNormalMap", normal?.EnsureGPU(gl, this.whiteTexture) ?? this.whiteTexture);
            this.#bindTextureObject(program, 4, "uDecalOrmMap", orm?.EnsureGPU(gl, this.whiteTexture) ?? this.whiteTexture);
            gl.uniform4i(flagsLocation, albedo ? 1 : 0, normal ? 1 : 0, orm ? 1 : 0, decal.layerMask & 255);
            gl.drawArrays(gl.TRIANGLES, 0, 36);
            this.drawCalls++;
            const pass = this.passCounter;
            if (pass) { pass.drawCalls++; pass.triangles += 12; pass.vertices += 36; }
        }
        for (const unit of [0, 1, 2, 3, 4]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, null); }
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);
        gl.cullFace(gl.BACK);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        stats.ms = performance.now() - start;
        // Only the meshes of the pre-pass read the buffer: another mesh in front of a receiver would show its decals.
        target.mask = mask;
        return target;
    }

    /** AAA-06: a GF_DECALS program's decal buffer and its scale to the pass's pixels (once per program and pass). */
    #bindDecals(shader) {
        const target = this.frame.decals;
        if (!target) return;
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0 + DECAL_UNIT);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, target.buffer);
        this.#set1i(shader, "uDecalBuffer", DECAL_UNIT);
        const fullWidth = this.canvas.width || 1, fullHeight = this.canvas.height || 1;
        const [width, height] = this.frame.ssrGbuffer ? SsrSize(fullWidth, fullHeight) : [fullWidth, fullHeight];
        const scale = this.scratch.decal.scale;
        scale[0] = target.width / width; scale[1] = target.height / height;
        this.#setVec2(shader, "uDecalScale", scale);
    }

    /**
     * G14: screen-space reflections of the main view (see Post/Ssr.js): a half-resolution pre-pass
     * of the opaque meshes (their own programs' surface code: normal and roughness, and depth),
     * then the trace over the previous frame's colour. Returns what the GF_SSR programs read, or
     * null (no previous frame of this size yet, or the trace does not compile).
     */
    #drawSsr(ssr, scene, camera, objects, shadowState) {
        const gl = this.gl;
        this.ssrDrawn = 0;
        const fullWidth = this.canvas.width || 1, fullHeight = this.canvas.height || 1;
        const history = this.ssrHistory;
        if (!history?.valid || history.fullWidth !== fullWidth || history.fullHeight !== fullHeight) return null;
        const [width, height] = SsrSize(fullWidth, fullHeight);
        const trace = this.#effectProgram(`ssr:trace:${ssr.steps}:${ssr.refine}`, SsrTraceFragment(ssr.steps, ssr.refine), "SsrTrace", "ssr");
        const resolve = this.#fullScreenProgram("ssr:resolve", SSR_RESOLVE_FRAGMENT, "SsrResolve");
        if (!trace || !resolve || !this.programPipeline.Ready(trace, resolve)) return null;
        const s = this.scratch.ssr;
        if (!Mat4.invert(s.inverseProjection, camera.projectionMatrix) || !Mat4.invert(s.inverseView, camera.viewMatrix)) return null;
        const target = this.#getSsrTargets(width, height);

        // Pre-pass: the opaque meshes of the main view (as the colour pass will draw them).
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.prepass);
        gl.viewport(0, 0, width, height);
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.BLEND);
        this.passSerial = ++PassSerial;
        this.frame.ssrGbuffer = true;
        try {
            for (const mesh of objects) {
                const material = mesh.material ?? {};
                if (material.type === "celestial" || material.transparent || (material.type === "shader" && material.domain === "post")) continue;
                if (material.asset?.render.depthWrite === false) continue;
                this.#drawMesh(mesh, scene, camera, shadowState);
            }
        } finally {
            this.frame.ssrGbuffer = false;
        }
        gl.bindVertexArray(null);

        // The trace: full-screen at half resolution.
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.trace);
        trace.Use();
        this.#bindTextureObject(trace, 0, "uSsrDepth", target.depth);
        this.#bindTextureObject(trace, 1, "uSsrGbuffer", target.gbuffer);
        this.#bindTextureObject(trace, 2, "uSsrHistory", history.texture);
        this.#setMatrix(trace, "uSsrProjection", camera.projectionMatrix);
        this.#setMatrix(trace, "uSsrInverseProjection", s.inverseProjection);
        this.#setMatrix(trace, "uSsrView", camera.viewMatrix);
        this.#setMatrix(trace, "uSsrReproject", Mat4.multiply(s.reproject, history.viewProjection, s.inverseView));
        // The near plane's view distance: the inverse projection of NDC z = -1.
        const ip = s.inverseProjection;
        const near = Math.abs((ip[14] - ip[10]) / (ip[15] - ip[11])) || 0.1;
        s.ray[0] = ssr.maxDistance; s.ray[1] = ssr.thickness; s.ray[2] = near; s.ray[3] = history.levels - 1;
        s.fade[0] = Math.min(ssr.fadeStart, ssr.maxRoughness); s.fade[1] = ssr.maxRoughness; s.fade[2] = ssr.edgeFade; s.fade[3] = ssr.intensity;
        this.#setVec4(trace, "uSsrRay", s.ray);
        this.#setVec4(trace, "uSsrFade", s.fade);
        this.#setVec2(trace, "uSsrSize", [width, height]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("ssr");
        // The resolve: a depth-aware 3×3 tent into the texture the lit programs read.
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.resolve);
        resolve.Use();
        this.#bindTextureObject(resolve, 0, "uSsrDepth", target.depth);
        this.#bindTextureObject(resolve, 1, "uSsrTrace", target.traceColor);
        gl.uniform4f(resolve.GetUniform("uSsrDepthParams"), ip[10], ip[14], ip[11], ip[15]);
        this.#setVec2(resolve, "uSsrSize", [width, height]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("ssr");
        for (const unit of [0, 1, 2]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, null); }
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, fullWidth, fullHeight);
        s.texel[0] = 1 / fullWidth; s.texel[1] = 1 / fullHeight;
        this.ssrDrawn = 1;
        target.texel = s.texel;
        return target;
    }

    /**
     * G14: one mesh of the SSR pre-pass. A built-in lit material draws its program's GF_SSR_GBUFFER
     * form (its own surface code: normal maps, wet puddles, terrain layers); unlit materials and
     * ShaderMaterials (and an override without the edit point) draw the plain occluder program
     * (geometric normal, roughness 1) with the standard vertex stage.
     */
    #drawSsrGbufferMesh(mesh, material, geometryData, flags, scene, camera, shadowState) {
        const gl = this.gl;
        const standard = material.type !== "shader" && material.type !== "unlit" && material.type !== "celestial";
        // SHD-01: a ggx surface graph writes its own shading normal and roughness (its GF_SSR_GBUFFER program).
        const graph = material.type === "shader" && (flags & VARIANT.pbr) !== 0;
        let programFlags = graph ? (flags & DEFORM_FLAGS) | VARIANT.pbr | VARIANT.ssrGbuffer : (flags & SSR_GBUFFER_FLAGS) | VARIANT.ssrGbuffer;
        let shader = standard ? this.#variantOf("standard", this.standardShader, programFlags)
            : graph ? this.#getMaterialProgram(material.asset, "main", programFlags) : null;
        let lit = standard && Boolean(shader);
        if (!shader) {
            programFlags = flags & AO_NORMAL_FLAGS;
            shader = this.#ssrOpaqueProgram(programFlags);
            if (!shader && (programFlags & VARIANT.foliage)) shader = this.#ssrOpaqueProgram(programFlags &= ~(VARIANT.foliage | VARIANT.foliageMask | VARIANT.grass));
            if (!shader) return;
        }
        const geometry = this.#getGeometryState(geometryData);
        const model = mesh.transform.GetMatrix(this.scratch.model);
        const packs = mesh.isInstancedMesh && (mesh.cullInstances || mesh.lod);
        let copies = mesh.isInstancedMesh ? mesh.count : 0;
        if (packs) {
            copies = this.#packInstances(mesh, geometry, model, mesh.cullInstances ? this.#passPlanes(camera) : null);
            if (!copies) return;
        }
        shader.Use();
        gl.bindVertexArray(mesh.isInstancedMesh ? this.#getInstanceState(mesh, geometry, packs).vao : geometry.vao);
        if (programFlags & VARIANT.skinned) this.#bindSkin(shader, mesh.skin);
        this.#setMatrix(shader, "uModel", model);
        this.#setMatrix(shader, "uNormalMatrix", this.#normalMatrix(model));
        const stamp = this.#stampOf(shader);
        if (stamp.pass !== this.passSerial) {
            stamp.pass = this.passSerial;
            this.#setMatrix(shader, "uView", camera.viewMatrix);
            this.#setMatrix(shader, "uProjection", camera.projectionMatrix);
            if (lit) {
                this.#bindEnvironment(shader, scene);
                this.#setVec3(shader, "uCameraPosition", camera.position);
                this.#set1i(shader, "uReflectionClip", 0);
            }
            if (programFlags & (VARIANT.wind | VARIANT.foliage)) this.#bindWindForce(shader, scene);
            if (programFlags & VARIANT.grass) this.#bindGrassCamera(shader);
            if (programFlags & VARIANT.decals) this.#bindDecals(shader);
        }
        if (graph && (programFlags & VARIANT.ssrGbuffer)) {
            this.#setVec3(shader, "uCameraPosition", camera.position);
            this.#set1i(shader, "uReflectionClip", 0);
            this.#bindShaderMaterial(shader, material, mesh, scene, shadowState, camera, 0);
        } else if (lit) {
            this.#bindStandardMaterial(shader, material, mesh, shadowState);
            if (programFlags & VARIANT.wet) this.#bindWet(shader, material);
            if (programFlags & VARIANT.ripples) this.#bindRipples(shader, material);
            if (programFlags & (VARIANT.wind | VARIANT.alphaTest | VARIANT.water)) this.#bindMaterialVariant(shader, material, scene, programFlags, camera);
            if (programFlags & VARIANT.pbr) this.#set1i(shader, "uOrmOcclusion", material.ormOcclusion === false ? 0 : 1);
            if (programFlags & VARIANT.terrainLayers) this.#bindTerrainLayers(shader, material, model);
            else if (programFlags & VARIANT.splat) this.#bindSplat(shader, material);
            if (programFlags & VARIANT.foliage) this.#bindFoliage(shader, material, mesh, programFlags, true);
        } else {
            if (programFlags & VARIANT.wind) this.#setVec4(shader, "uWindSway", this.#windSway(material.wind));
            if (programFlags & VARIANT.foliage) this.#bindFoliage(shader, material, mesh, programFlags, false);
            if (programFlags & VARIANT.alphaTest) this.#bindAlphaCutout(shader, material);
        }
        const cull = material.twoSided ? "none" : material.asset?.render.cull ?? "back";
        if (cull === "none") gl.disable(gl.CULL_FACE);
        else if (cull === "front") gl.cullFace(gl.FRONT);
        this.#drawGeometry(geometry, mesh, copies);
        if (cull === "none") gl.enable(gl.CULL_FACE);
        else if (cull === "front") gl.cullFace(gl.BACK);
        gl.bindVertexArray(null);
    }

    /** G14: the SSR occluder program of a mesh's variant flags (the standard vertex stage, see SSR_OPAQUE_FRAGMENT); null when it does not compile. */
    #ssrOpaqueProgram(flags) {
        const vertex = this.builtinSources.standard[0];
        const key = `ssr:opaque\u0000${flags}\u0000${vertex}`;
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                const source = flags & VARIANT.foliage ? FoliageVertex(DefineVariant(vertex, flags)) : DefineVariant(vertex, flags);
                if (source === null) throw new Error("the standard vertex stage has no GF_FOLIAGE edit points");
                entry = { shader: this.#program(source, DefineVariant(SSR_OPAQUE_FRAGMENT, flags), `SsrOpaque ${flags}`, "object") };
            } catch (error) {
                entry = { error };
                this.#warnOnce(`ssr-opaque:${flags}`, `Render3D: the SSR pre-pass does not compile for variant ${flags} (${error.message}).`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /**
     * G14: the half-resolution SSR targets, reallocated when the size changes: the pre-pass
     * (RGBA16F normal + roughness, DEPTH_COMPONENT32F depth texture; read texel by texel), the
     * trace (RGBA16F) and its resolve (RGBA16F, read bilinearly by the lit programs).
     */
    #getSsrTargets(width, height) {
        const gl = this.gl;
        let target = this.ssrTarget;
        if (!target) {
            target = this.ssrTarget = { width: 0, height: 0, prepass: gl.createFramebuffer(), gbuffer: gl.createTexture(), depth: gl.createTexture(),
                trace: gl.createFramebuffer(), traceColor: gl.createTexture(), resolve: gl.createFramebuffer(), color: gl.createTexture(), texel: null };
            for (const framebuffer of [target.prepass, target.trace, target.resolve]) this.ownedFramebuffers.add(framebuffer);
            for (const texture of [target.gbuffer, target.depth, target.traceColor, target.color]) this.ownedTextures.add(texture);
        }
        if (target.width === width && target.height === height) return target;
        for (const [framebuffer, color, filter] of [[target.prepass, target.gbuffer, gl.NEAREST], [target.trace, target.traceColor, gl.NEAREST], [target.resolve, target.color, gl.LINEAR]]) {
            gl.bindTexture(gl.TEXTURE_2D, color);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
            SetTargetSampling(gl, filter);
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
        }
        gl.bindTexture(gl.TEXTURE_2D, target.depth);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, width, height, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
        SetTargetSampling(gl, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.prepass);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, target.depth, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Object.assign(target, { width, height });
        const colorBytes = width * height * 8 * 3, depthBytes = width * height * 4;
        this.#registerTarget("ssr", { format: "RGBA16F", depthFormat: "DEPTH_COMPONENT32F", samples: 0, scale: 0.5, colorSpace: "scene",
            width, height, colorBytes, depthBytes, bytes: colorBytes + depthBytes });
        return target;
    }

    /**
     * G14: keeps this frame's colour (single-sampled `source`, before bloom and the tone map) for
     * the next frame's trace: a linear blit to half resolution and a mip chain (the cone levels),
     * with this view-projection (the reprojection).
     */
    #copySsrHistory(source, hdr, camera) {
        const gl = this.gl;
        const fullWidth = this.canvas.width || 1, fullHeight = this.canvas.height || 1;
        const [width, height] = SsrSize(fullWidth, fullHeight);
        const format = hdr ? "RGBA16F" : "RGBA8";
        let history = this.ssrHistory;
        if (!history) {
            history = this.ssrHistory = { framebuffer: gl.createFramebuffer(), texture: null, width: 0, height: 0, fullWidth: 0, fullHeight: 0,
                format: null, levels: 1, viewProjection: Mat4.create(), valid: false };
            this.ownedFramebuffers.add(history.framebuffer);
        }
        gl.activeTexture(gl.TEXTURE0);
        if (history.width !== width || history.height !== height || history.format !== format) {
            if (history.texture) { gl.deleteTexture(history.texture); this.ownedTextures.delete(history.texture); }
            const texture = gl.createTexture();
            this.ownedTextures.add(texture);
            const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texStorage2D(gl.TEXTURE_2D, levels, hdr ? gl.RGBA16F : gl.RGBA8, width, height);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.bindFramebuffer(gl.FRAMEBUFFER, history.framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
            Object.assign(history, { texture, width, height, format, levels, valid: false });
            let bytes = 0;
            for (let level = 0; level < levels; level++) bytes += Math.max(1, width >> level) * Math.max(1, height >> level) * (hdr ? 8 : 4);
            this.#registerTarget("ssrHistory", { format, samples: 0, scale: 0.5, colorSpace: hdr ? "scene" : "display", width, height, levels, colorBytes: bytes, bytes });
        }
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, history.framebuffer);
        gl.blitFramebuffer(0, 0, fullWidth, fullHeight, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, history.texture);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.bindTexture(gl.TEXTURE_2D, null);
        Mat4.multiply(history.viewProjection, camera.projectionMatrix, camera.viewMatrix);
        Object.assign(history, { fullWidth, fullHeight, valid: true });
    }

    /**
     * Water SSR: a water GF_SSR program's ray (once per program and pass, see WaterSsrVariant.js):
     * the matrices and fades of the frame's SSR, and, without the scene copy, the SSR pre-pass depth
     * and the previous frame's colour (its reprojection from #drawSsr).
     */
    #bindWaterSsr(shader, flags, camera) {
        const ssr = this.frame.waterSsr, s = this.scratch.ssr;
        if (!ssr) return;
        const ip = s.inverseProjection;
        this.#setMatrix(shader, "uWaterSsrView", camera.viewMatrix);
        this.#setMatrix(shader, "uWaterSsrProjection", camera.projectionMatrix);
        s.waterDepth[0] = ip[10]; s.waterDepth[1] = ip[14]; s.waterDepth[2] = ip[11]; s.waterDepth[3] = ip[15];
        this.#setVec4(shader, "uWaterSsrDepthParams", s.waterDepth);
        const sceneCopy = (flags & VARIANT.sceneCopy) !== 0;
        s.waterRay[0] = ssr.maxDistance; s.waterRay[1] = ssr.thickness; s.waterRay[2] = s.ray[2]; s.waterRay[3] = sceneCopy ? 0 : s.ray[3];
        this.#setVec4(shader, "uWaterSsrRay", s.waterRay);
        this.#setVec4(shader, "uWaterSsrFade", s.fade);
        // The march's jitter turns by the golden ratio each TAA frame (TAA resolves the stepping); fixed without TAA.
        const taa = this.#taaState?.jittered ? this.#taaState : null;
        s.waterMarch[0] = ssr.waterSteps; s.waterMarch[1] = Math.min(ssr.refine, SSR_MAX_WATER_REFINE);
        s.waterMarch[2] = taa ? (taa.frame * 0.6180339887) % 1 : 0; s.waterMarch[3] = 0;
        this.#setVec4(shader, "uWaterSsrMarch", s.waterMarch);
        if (!sceneCopy) {
            this.#bindTextureObject(shader, WATER_SSR_DEPTH_UNIT, "uWaterSsrDepth", this.ssrTarget.depth);
            this.#bindTextureObject(shader, WATER_SSR_COLOR_UNIT, "uWaterSsrColor", this.ssrHistory.texture);
            this.#setMatrix(shader, "uWaterSsrReproject", s.reproject);
        }
    }

    /** G14: a GF_SSR program's reflection map (once per program and pass). */
    #bindSsr(shader) {
        const target = this.frame.ssr;
        if (!target) return;
        this.#bindTextureObject(shader, SSR_UNIT, "uSsrMap", target.color);
        this.#setVec2(shader, "uSsrTexel", target.texel);
    }

    /** G12: whether a probe has a prefiltered cube to draw with. */
    #probeReady = probe => this.#probeStates.get(probe)?.ready === true;

    /**
     * G12: captures what the frame's probes need (see Light/ReflectionProbe.js) and returns those
     * ready to draw with (null: none). Leaves the render queue's main-view counters as they were.
     */
    #updateProbes(probes, scene, shadowState) {
        const stats = this.probeStats;
        stats.probes = 0; stats.ready = 0; stats.faces = 0; stats.captures = 0; stats.ms = 0;
        const queue = this.renderQueue, opaqueCount = queue.opaqueCount, culled = queue.culled;
        let budget = Math.max(0, Math.floor(Number(this.probeBudget) || 0));
        let ready = null;
        // Phase 1: a capture is kept, so it waits while programs are still linking (it would bake
        // the meshes those programs draw as missing). Probes already captured keep reflecting.
        const pipeline = this.programPipeline;
        const waiting = pipeline.deferring && pipeline.pendingCount > 0;
        if (waiting) pipeline.frame.deferredPasses++;
        try {
            for (const probe of probes) {
                if (!probe?.isReflectionProbe || probe.enabled === false) continue;
                stats.probes++;
                let state = this.#probeStates.get(probe);
                if (state?.unavailable) continue;
                if (waiting) { if (state?.ready) (ready ??= []).push(probe); continue; }
                if (!state || state.resolution !== probe.resolution || state.levels !== probe.Levels()) state = this.#probeState(probe, state);
                if (!state) continue;
                const { faces, restart } = CaptureSteps(probe, state, budget);
                if (restart) state.cursor = 0;
                else budget -= faces;
                if (faces > 0) this.#captureProbe(probe, state, faces, scene, shadowState);
                if (state.ready) (ready ??= []).push(probe);
            }
        } finally {
            queue.opaqueCount = opaqueCount;
            queue.culled = culled;
        }
        stats.ready = ready?.length ?? 0;
        return ready;
    }

    /** G12: a probe's GPU state (capture cube with its depth, prefiltered cube), (re)allocated for its resolution. */
    #probeState(probe, previous = null) {
        const gl = this.gl;
        if (previous) this.#releaseProbeState(previous);
        if (!(this.#iblFloat ??= Boolean(gl.getExtension?.("EXT_color_buffer_float")))) {
            this.#warnOnce("probes:no-extension", "Render3D: reflection probes need EXT_color_buffer_float; they are not drawn.");
            probe.bake = { state: "unavailable", reason: "no-extension" };
            this.#probeStates.set(probe, { unavailable: true });
            return null;
        }
        const state = AllocateProbe(this.gl, probe, this.ownedTextures, this.ownedFramebuffers, this.ownedRenderbuffers, IBL_SPECULAR_UNIT);
        const { resolution: size, levels } = state;
        this.#registerTarget(`reflectionProbe${state.id}`, { format: "RGBA16F", depthFormat: "DEPTH_COMPONENT24", samples: 0, colorSpace: "scene", cube: true,
            width: size, height: size, levels, bytes: state.bytes });
        this.#probeStates.set(probe, state);
        return state;
    }

    /** G12: frees a probe state's GPU objects. */
    #releaseProbeState(state) {
        ReleaseProbe(this.gl, state, this.ownedTextures, this.ownedFramebuffers, this.ownedRenderbuffers);
        if (state.id) this.#releaseTarget(`reflectionProbe${state.id}`);
    }

    /**
     * G12: advances a probe's update by `count` steps from its cursor: steps 0-5 draw the six cube
     * faces of the capture, steps 6-11 GGX-prefilter one face each (every mip level, with the
     * EnvironmentLight's prefilter program) and the last one projects the SH9 irradiance. A first
     * capture, Invalidate, "once" and "onChange" run all 12 at once into the drawn cube; a realtime
     * probe spreads them over frames (`probeBudget` steps each) and prefilters into a second cube
     * that replaces the drawn one only when it is complete (no half-updated reflections).
     */
    #captureProbe(probe, state, count, scene, shadowState) {
        const gl = this.gl;
        const start = performance.now();
        const size = state.resolution;
        const stats = this.probeStats;
        // A realtime probe that already has a cube keeps drawing it while the next one is built.
        const buffered = probe.mode === "realtime" && state.ready && count < PROBE_STEPS;
        let end = Math.min(PROBE_STEPS, state.cursor + count);
        if (state.cursor < 6) {
            const camera = this.probeCamera ??= { position: [0, 0, 0], viewMatrix: Mat4.create(), projectionMatrix: Mat4.create(), isCamera3D: true };
            camera.position[0] = probe.position[0]; camera.position[1] = probe.position[1]; camera.position[2] = probe.position[2];
            Mat4.perspective(camera.projectionMatrix, Math.PI / 2, 1, probe.near, probe.FarPlane());
            const objects = this.frame.reflectable;
            objects.length = 0;
            for (const mesh of this.frame.objects) if (mesh.reflect !== false) objects.push(mesh);
            const background = scene.backgroundColor ?? this.clearColor;
            gl.bindFramebuffer(gl.FRAMEBUFFER, state.framebuffer);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, state.depth);
            gl.viewport(0, 0, size, size);
            gl.colorMask(true, true, true, true);
            const faces = Math.min(6, end);
            for (let face = state.cursor; face < faces; face++) {
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl[CUBE_FACE_TARGETS[face]], state.source, 0);
                if (face === state.cursor && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                    this.#warnOnce("probes:incomplete-framebuffer", "Render3D: a reflection probe's capture target is incomplete; it is not drawn.");
                    probe.bake = { state: "unavailable", reason: "incomplete-framebuffer" };
                    state.unavailable = true;
                    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                    return;
                }
                gl.depthMask(true);
                gl.clearColor(background[0], background[1], background[2], background[3] ?? 1);
                gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
                ProbeFaceView(camera.viewMatrix, face, probe.position, this.scratch.faceRay);
                this.passSerial = ++PassSerial;
                const drawn = this.renderQueue.Build(objects, camera, this.frame.probeDrawn);
                const opaqueCount = this.renderQueue.opaqueCount;
                for (let index = 0; index < drawn.length; index++) {
                    if (index === opaqueCount) this.#drawSky(scene, camera);
                    this.#drawMesh(drawn[index], scene, camera, shadowState);
                }
                if (opaqueCount >= drawn.length) this.#drawSky(scene, camera);
                stats.faces++;
            }
            state.cursor = faces;
        }
        if (state.cursor >= 6 && state.cursor < end) {
            // The prefilter: mips of the capture, then one face (every level) per step.
            const prefilter = this.#iblProgram("prefilter", IBL_PREFILTER_FRAGMENT);
            if (!prefilter) {
                probe.bake = { state: "unavailable", reason: "program" };
                state.unavailable = true;
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                return;
            }
            let target = state.specular;
            if (buffered) target = state.pending ??= CreateProbeCube(gl, this.ownedTextures, state.levels, size);
            gl.bindFramebuffer(gl.FRAMEBUFFER, state.framebuffer);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null);
            gl.activeTexture(gl.TEXTURE0 + IBL_SPECULAR_UNIT);
            gl.bindTexture(gl.TEXTURE_CUBE_MAP, state.source);
            if (state.cursor === 6) gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.CULL_FACE);
            gl.disable(gl.BLEND);
            gl.depthMask(false);
            gl.bindVertexArray(this.emptyVertexArray);
            prefilter.Use();
            this.#set1i(prefilter, "uSource", IBL_SPECULAR_UNIT);
            this.#set1f(prefilter, "uSourceSize", size);
            this.#set1f(prefilter, "uBaseLod", 0);
            this.#set1f(prefilter, "uMaxLod", state.sourceLevels - 1);
            for (let step = state.cursor; step < end; step++) {
                const face = step - 6;
                gl.uniformMatrix3fv(prefilter.GetUniform("uFaceRay"), false, CubeFaceRayMatrix(this.scratch.faceRay, face, 0));
                for (let level = 0; level < state.levels; level++) {
                    gl.viewport(0, 0, size >> level, size >> level);
                    this.#set1f(prefilter, "uRoughness", IblMipRoughness(level, state.levels));
                    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl[CUBE_FACE_TARGETS[face]], target, level);
                    gl.drawArrays(gl.TRIANGLES, 0, 3);
                }
            }
            state.cursor = end;
            if (end === PROBE_STEPS) {
                state.irradiance = null;
                if (probe.irradiance) {
                    state.irradiance = ReadProbeIrradiance(gl, state.source, size);
                }
                if (target !== state.specular) [state.specular, state.pending] = [state.pending, state.specular];
            }
            gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindVertexArray(null);
            gl.depthMask(true);
            gl.enable(gl.DEPTH_TEST);
            gl.enable(gl.CULL_FACE);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        state.ms += performance.now() - start;
        if (state.cursor < PROBE_STEPS) return;
        state.cursor = 0;
        state.ready = true;
        state.version = probe.version;
        state.captures++;
        for (const key of ["position", "size", "center"]) for (let i = 0; i < 3; i++) state.placement[key][i] = probe[key]?.[i] ?? 0;
        stats.captures++;
        stats.ms += state.ms;
        const bytes = state.bytes + (state.pending ? state.cubeBytes : 0);
        probe.bake = { state: "ready", ms: state.ms, bytes, resolution: size, levels: state.levels, captures: state.captures, irradiance: state.irradiance ? Array.from(state.irradiance) : null };
        state.ms = 0;
    }

    /** G12: a GF_PROBES draw's probes (1 or 2, the more specific first): cubes and uniforms. */
    #bindProbes(shader, probes) {
        const gl = this.gl, s = this.scratch.probe, count = probes.length;
        for (let i = 0; i < 2; i++) {
            const probe = probes[Math.min(i, count - 1)], state = this.#probeStates.get(probe);
            const { min, max } = probe.Bounds(s.box);
            for (let c = 0; c < 3; c++) { s.min[i * 3 + c] = min[c]; s.max[i * 3 + c] = max[c]; s.position[i * 3 + c] = probe.position[c]; }
            s.params[i * 4] = Math.max(0, probe.blendDistance); s.params[i * 4 + 1] = state.levels - 1;
            s.params[i * 4 + 2] = probe.intensity ?? 1; s.params[i * 4 + 3] = probe.boxProjection === false ? 0 : 1;
            s.has[i] = i < count && state.irradiance ? 1 : 0;
            gl.activeTexture(gl.TEXTURE0 + PROBE_UNITS[i]);
            gl.bindTexture(gl.TEXTURE_CUBE_MAP, state.specular);
            this.#set1i(shader, `uProbeCube${i}`, PROBE_UNITS[i]);
            if (state.irradiance && i < count) gl.uniform3fv(shader.GetUniform(`uProbeIrradiance${i}[0]`), state.irradiance);
        }
        this.#set1i(shader, "uProbeCount", count);
        gl.uniform3fv(shader.GetUniform("uProbeBoxMin[0]"), s.min);
        gl.uniform3fv(shader.GetUniform("uProbeBoxMax[0]"), s.max);
        gl.uniform3fv(shader.GetUniform("uProbePosition[0]"), s.position);
        gl.uniform4fv(shader.GetUniform("uProbeParams[0]"), s.params);
        this.#setVec2(shader, "uProbeHasIrradiance", s.has);
    }

    /**
     * G15: the frame's volumetric settings, or null: the renderer's own when set, else the scene's
     * `volumetric` (not validated: missing keys take the defaults). Off when disabled or when the
     * medium has no density. The result is a scratch object overwritten every frame.
     * @returns {VolumetricSettings|null}
     */
    #frameVolumetric(scene) {
        let source = this.#volumetric;
        if (!source) {
            const own = scene.volumetric;
            if (!own) return null;
            source = own === true ? VOLUMETRIC_DEFAULTS : own;
        }
        if (source.enabled === false) return null;
        const settings = this.scratch.volumetric.settings;
        for (const key in VOLUMETRIC_DEFAULTS) settings[key] = source[key] ?? VOLUMETRIC_DEFAULTS[key];
        if (!(settings.density > 0 || settings.heightDensity > 0) || !(settings.maxDistance > 0)) return null;
        return settings;
    }

    /** G15: the volumetric fog between the opaque and transparent meshes, in its own profiler pass. */
    #volumetricPass(volumetric, scene, camera, framebuffer, hdr, shadowState) {
        const profiler = this.profiler;
        if (profiler) this.#beginPass(profiler, "volumetric", true, "color");
        if (this.#drawVolumetric(volumetric, scene, camera, framebuffer, hdr, shadowState)) this.volumetricDrawn = 1;
        if (profiler) this.#beginPass(profiler, "color", true, "volumetric");
    }

    /** G15: the two half-resolution targets (RGBA16F when the GPU renders half floats), reallocated when the size or format changes. */
    #getVolumetricTargets(width, height, float) {
        const gl = this.gl;
        const format = float ? "RGBA16F" : "RGBA8";
        let target = this.volumetricTarget;
        if (target && target.width === width && target.height === height && target.format === format) return target;
        if (!target) {
            target = this.volumetricTarget = { width: 0, height: 0, format, framebuffers: [gl.createFramebuffer(), gl.createFramebuffer()], textures: [gl.createTexture(), gl.createTexture()] };
            for (const framebuffer of target.framebuffers) this.ownedFramebuffers.add(framebuffer);
            for (const texture of target.textures) this.ownedTextures.add(texture);
        }
        for (let index = 0; index < 2; index++) {
            gl.bindTexture(gl.TEXTURE_2D, target.textures[index]);
            if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
            else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            SetTargetSampling(gl, gl.NEAREST);
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffers[index]);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.textures[index], 0);
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Object.assign(target, { width, height, format });
        const colorBytes = width * height * (float ? 8 : 4) * 2;
        this.#registerTarget("volumetric", { format, samples: 0, scale: 0.5, colorSpace: float ? "scene" : "display", width, height, colorBytes, bytes: colorBytes });
        return target;
    }

    /**
     * G15: the `max` lights of `lights` that matter most at the eye (intensity × range² / (range² +
     * distance²)), most relevant first, into `out` (no allocation past the first frames).
     */
    #volumetricLights(lights, max, eye, out, scores) {
        out.length = 0;
        scores.length = 0;
        for (const light of lights) {
            const range = Math.max(Number(light.range) || 0, 1e-3), p = light.position ?? ORIGIN;
            const d2 = (p[0] - eye[0]) ** 2 + (p[1] - eye[1]) ** 2 + (p[2] - eye[2]) ** 2;
            const score = (Number(light.intensity) || 0) * range * range / (range * range + d2);
            if (!(score > 0)) continue;
            let at = out.length;
            while (at > 0 && scores[at - 1] < score) at--;
            if (at >= max) continue;
            out.splice(at, 0, light);
            scores.splice(at, 0, score);
            if (out.length > max) { out.length = max; scores.length = max; }
        }
        return out;
    }

    /**
     * G15: volumetric fog over the opaque pass drawn so far into `framebuffer` (see
     * Post/Volumetric.js): its depth copied (one blit), the half-resolution march, two bilateral
     * blur passes, and the full-resolution composite blended into `framebuffer`. Returns false
     * when nothing could be drawn (a program that does not compile, a singular camera).
     */
    #drawVolumetric(v, scene, camera, framebuffer, hdr, shadowState) {
        const gl = this.gl;
        const fullWidth = this.canvas.width || 1, fullHeight = this.canvas.height || 1;
        const [width, height] = VolumetricSize(fullWidth, fullHeight);
        const scratch = this.scratch.volumetric;
        const sunLight = this.frame.directional;
        const shadowed = Boolean(sunLight && shadowState?.texture && shadowState.light === sunLight);
        const cascades = shadowed && Boolean(shadowState.array && shadowState.ext);
        const noise = v.noise > 0;
        const eye = camera.position ?? ORIGIN;
        // #181: with clustered lighting the march reads every light of its march point's cluster.
        const clustered = Boolean(v.localLights && this.frame.clustered);
        const points = v.localLights && !clustered ? this.#volumetricLights(this.frame.allPoints, VOLUMETRIC_MAX_POINTS, eye, scratch.points, scratch.scores) : null;
        const spots = v.localLights && !clustered ? this.#volumetricLights(this.frame.allSpots, VOLUMETRIC_MAX_SPOTS, eye, scratch.spots, scratch.scores) : null;
        const lights = clustered || Boolean(points?.length || spots?.length);
        // AAA-09: shafts of local lights with a shadow map are shadowed (a frame without one: as before).
        const localShadows = lights && Boolean(this.frame.localShadows?.texture);
        const steps = Math.min(Math.max(Math.round(v.steps) || VOLUMETRIC_DEFAULTS.steps, 4), 128);
        const marchKey = `volumetric:march:${steps}:${cascades ? 1 : 0}${noise ? 1 : 0}${lights ? 1 : 0}${localShadows ? ":ls" : ""}${clustered ? ":cl" : ""}`;
        const march = this.#effectProgram(marchKey, VolumetricMarchFragment({ steps, csm: cascades, noise, lights, localShadows, clustered }), "VolumetricMarch", "volumetric");
        const blur = this.#fullScreenProgram("volumetric:blur", VOLUMETRIC_BLUR_FRAGMENT, "VolumetricBlur");
        const composite = this.#fullScreenProgram("volumetric:composite", VOLUMETRIC_COMPOSITE_FRAGMENT, "VolumetricComposite");
        if (!march || !blur || !composite || !this.programPipeline.Ready(march, blur, composite)) return false;
        const view = camera.viewMatrix, projection = camera.projectionMatrix;
        Mat4.multiply(scratch.viewProjection, projection, view);
        if (!Mat4.invert(scratch.inverse, scratch.viewProjection) || !Mat4.invert(scratch.inverseProjection, projection)) return false;
        const ip = scratch.inverseProjection, linear = scratch.linear;
        linear[0] = ip[10]; linear[1] = ip[14]; linear[2] = ip[11]; linear[3] = ip[15];

        const copy = this.#copyScene(framebuffer, hdr, true);
        const target = this.#getVolumetricTargets(width, height, this.#bloomCanFloat());
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.BLEND);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        const count = this.profiler ? () => this.#countFullScreen("volumetric") : null;

        // The march (half resolution).
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffers[0]);
        gl.viewport(0, 0, width, height);
        march.Use();
        this.#bindTextureObject(march, 0, "uDepth", copy.depth);
        this.#setVec4(march, "uLinear", linear);
        this.#setMatrix(march, "uInverseViewProjection", scratch.inverse);
        // The eye and forward axis from the view matrix (rows of its rotation, and its translation).
        const ex = -(view[0] * view[12] + view[1] * view[13] + view[2] * view[14]);
        const ey = -(view[4] * view[12] + view[5] * view[13] + view[6] * view[14]);
        const ez = -(view[8] * view[12] + view[9] * view[13] + view[10] * view[14]);
        gl.uniform4f(march.GetUniform("uCamera"), ex, ey, ez, projection[11] !== 0 ? 1 : 0);
        gl.uniform3f(march.GetUniform("uForward"), -view[2], -view[6], -view[10]);
        gl.uniform4f(march.GetUniform("uMedium"), v.density, v.heightDensity, v.height, Math.max(v.heightFalloff, 1e-4));
        gl.uniform4f(march.GetUniform("uMarch"), v.maxDistance, Math.min(Math.max(v.anisotropy, -0.95), 0.95), Math.min(Math.max(v.noise, 0), 1), v.noiseScale);
        if (noise) {
            // The noise scrolls with the wind (the Environment's, else scene.wind), as FoliageMaterial sways.
            const state = scene.environment?.state, wind = scratch.wind;
            wind[0] = state?.wind?.[0] ?? 0; wind[1] = state?.wind?.[2] ?? 0; wind[2] = 0;
            wind[3] = state ? state.time : performance.now() / 1000;
            if (!state && scene.wind) SceneWind(scene.wind, wind);
            const travel = wind[3] * v.noiseSpeed;
            gl.uniform3f(march.GetUniform("uNoiseOffset"), wind[0] * travel, 0, wind[1] * travel);
        }
        const ambient = v.color ?? scene.fog?.color ?? VOLUMETRIC_FOG_COLOR;
        gl.uniform3f(march.GetUniform("uVolAmbient"), ambient[0], ambient[1], ambient[2]);
        const sunColor = sunLight?.color ?? ONE3, sunScale = sunLight ? (Number(sunLight.intensity) || 0) * v.lightScattering : 0;
        gl.uniform3f(march.GetUniform("uVolSun"), sunColor[0] * sunScale, sunColor[1] * sunScale, sunColor[2] * sunScale);
        const direction = sunLight?.direction ?? DOWN, length = Math.hypot(direction[0], direction[1], direction[2]) || 1;
        gl.uniform3f(march.GetUniform("uVolSunDirection"), direction[0] / length, direction[1] / length, direction[2] / length);
        this.#set1i(march, "uVolUseShadow", shadowed ? 1 : 0);
        if (cascades) {
            const ext = shadowState.ext;
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, shadowState.texture);
            this.#set1i(march, "uVolShadowMap", 1);
            for (let c = 0; c < ext.count; c++) {
                Mat4.multiply(scratch.cascade, ext.matrices.subarray(c * 16, c * 16 + 16), shadowState.matrix);
                scratch.cascades.set(scratch.cascade, c * 16);
                scratch.bias[c] = ext.scales[c * 4 + 3];
            }
            gl.uniformMatrix4fv(march.GetUniform("uVolCascadeWorld"), false, scratch.cascades);
            this.#setVec4(march, "uVolCascadeEnd", ext.ends);
            this.#setVec4(march, "uVolCascadeBias", scratch.bias);
            this.#set1i(march, "uVolCascadeCount", ext.count);
        } else {
            this.#bindTextureObject(march, 1, "uVolShadowMap", shadowed ? shadowState.texture : this.whiteTexture);
            this.#setMatrix(march, "uVolShadowWorld", Mat4.multiply(scratch.shadow, CLIP_TO_TEXTURE, shadowState?.matrix ?? this.lightViewProjection));
            this.#set1f(march, "uVolShadowBias", shadowState?.light?.shadowBias ?? 0.0012);
        }
        if (clustered) {
            this.#bindClusters(march, camera);
            this.#set1f(march, "uVolLightScattering", v.lightScattering);
        } else if (lights) this.#bindVolumetricLights(march, v, points, spots);
        if (localShadows) {
            const shadows = this.frame.localShadows, slots = this.localShadowSlots ??= { points: new Int32Array(MAX_POINT_LIGHTS), spots: new Int32Array(MAX_SPOT_LIGHTS) };
            for (let i = 0; i < MAX_POINT_LIGHTS; i++) slots.points[i] = i < (points?.length ?? 0) ? shadows.records.get(points[i]) ?? -1 : -1;
            for (let i = 0; i < MAX_SPOT_LIGHTS; i++) slots.spots[i] = i < (spots?.length ?? 0) ? shadows.records.get(spots[i]) ?? -1 : -1;
            this.#bindTextureObject(march, 3, "uLocalShadowAtlas", shadows.texture);
            gl.uniform4fv(march.GetUniform("uLocalShadowData"), shadows.data);
            gl.uniform1iv(march.GetUniform("uVolPointShadow"), slots.points);
            gl.uniform1iv(march.GetUniform("uVolSpotShadow"), slots.spots);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        count?.();

        // Bilateral blur: horizontal into the second target, vertical back into the first.
        blur.Use();
        this.#bindTextureObject(blur, 0, "uDepth", copy.depth);
        this.#setVec4(blur, "uLinear", linear);
        for (let pass = 0; pass < 2; pass++) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffers[1 - pass]);
            this.#bindTextureObject(blur, 2, "uSource", target.textures[pass]);
            gl.uniform2i(blur.GetUniform("uAxis"), 1 - pass, pass);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            count?.();
        }

        // Composite: colour · transmittance + scatter (the destination's alpha is kept).
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.viewport(0, 0, fullWidth, fullHeight);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE);
        composite.Use();
        this.#bindTextureObject(composite, 0, "uDepth", copy.depth);
        this.#bindTextureObject(composite, 2, "uFog", target.textures[0]);
        this.#setVec4(composite, "uLinear", linear);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        count?.();

        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        for (const unit of localShadows ? [0, 1, 2, 3] : [0, 1, 2]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, null); }
        if (cascades) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, null); }
        gl.bindVertexArray(null);
        return true;
    }

    /** G15: the march's point and spot lights (colour × intensity × lightScattering). */
    #bindVolumetricLights(shader, v, points, spots) {
        const gl = this.gl, s = this.scratch.volumetric;
        for (let i = 0; i < points.length; i++) {
            const light = points[i], color = light.color ?? ONE3, scale = (Number(light.intensity) || 0) * v.lightScattering, p = light.position ?? ORIGIN;
            for (let k = 0; k < 3; k++) { s.pointPosition[i * 3 + k] = p[k]; s.pointColor[i * 3 + k] = color[k] * scale; }
            s.pointRange[i] = Math.max(Number(light.range) || 0, 1e-3);
        }
        for (let i = 0; i < spots.length; i++) {
            const light = spots[i], color = light.color ?? ONE3, scale = (Number(light.intensity) || 0) * v.lightScattering;
            const p = light.position ?? ORIGIN, d = light.direction ?? DOWN;
            for (let k = 0; k < 3; k++) { s.spotPosition[i * 3 + k] = p[k]; s.spotDirection[i * 3 + k] = d[k]; s.spotColor[i * 3 + k] = color[k] * scale; }
            s.spotRange[i] = Math.max(Number(light.range) || 0, 1e-3);
            s.spotCone[i * 2] = Math.cos(light.outerAngle); s.spotCone[i * 2 + 1] = Math.cos(light.innerAngle);
        }
        this.#set1i(shader, "uPointCount", points.length);
        this.#set1i(shader, "uSpotCount", spots.length);
        gl.uniform3fv(shader.GetUniform("uPointPosition"), s.pointPosition);
        gl.uniform3fv(shader.GetUniform("uPointColor"), s.pointColor);
        gl.uniform1fv(shader.GetUniform("uPointRange"), s.pointRange);
        gl.uniform3fv(shader.GetUniform("uSpotPosition"), s.spotPosition);
        gl.uniform3fv(shader.GetUniform("uSpotDirection"), s.spotDirection);
        gl.uniform3fv(shader.GetUniform("uSpotColor"), s.spotColor);
        gl.uniform1fv(shader.GetUniform("uSpotRange"), s.spotRange);
        gl.uniform2fv(shader.GetUniform("uSpotCone"), s.spotCone);
    }

    /** `hdr: true`: finds an extension that makes RGBA16F colour-renderable, else falls back to LDR. */
    #probeHdr() {
        const gl = this.gl;
        const extension = HDR_EXTENSIONS.find(name => gl.getExtension?.(name)) ?? null;
        this.#hdr = { active: false, extension, reason: null };
        if (extension) {
            this.#hdr.active = true;
            this.stats.hdr = "rgba16f";
        } else this.#hdrFallback("no-extension");
    }

    /** Switches `hdr: true` to the LDR path for good (silently) and frees the HDR targets. */
    #hdrFallback(reason) {
        const gl = this.gl;
        Object.assign(this.#hdr, { active: false, reason });
        this.stats.hdr = "unavailable";
        for (const target of [this.sceneHdrTarget, this.ldrTarget]) {
            if (!target) continue;
            if (target.msaa) {
                gl.deleteFramebuffer(target.msaa.framebuffer); this.ownedFramebuffers.delete(target.msaa.framebuffer);
                for (const buffer of [target.msaa.color, target.msaa.depth]) { gl.deleteRenderbuffer(buffer); this.ownedRenderbuffers.delete(buffer); }
                this.#releaseTarget("sceneHdrMsaa");
            }
            gl.deleteFramebuffer(target.framebuffer); this.ownedFramebuffers.delete(target.framebuffer);
            for (const texture of [target.color, target.ownDepth]) if (texture) { gl.deleteTexture(texture); this.ownedTextures.delete(texture); }
        }
        this.sceneHdrTarget = null;
        this.ldrTarget = null;
        this.#releaseTarget("sceneHdr");
        this.#releaseTarget("ldr");
        return null;
    }

    /** The resolve's transform this frame: null in container mode ("none" at exposure 1, the plain clamp). */
    #activeTransform() {
        const transform = this.#outputTransform;
        return transform === "none" && this.exposure === 1 ? null : transform;
    }

    /**
     * The HDR scene target: an RGBA16F colour texture and a DEPTH_COMPONENT24 depth texture (read
     * by post shaders as `uSceneDepth`), single-sampled, canvas-sized. Null (and the LDR path from
     * then on) when the framebuffer is incomplete or the resolve program does not compile.
     */
    #getSceneHdrTarget(transform = null) {
        const gl = this.gl;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        let target = this.sceneHdrTarget;
        if (!target) {
            // Compiled before anything is drawn into the target: without it the frame could not be shown.
            if (!this.#hdrResolveProgram(transform)) return this.#hdrFallback("resolve-program");
            target = this.sceneHdrTarget = { framebuffer: gl.createFramebuffer(), color: gl.createTexture(), depth: gl.createTexture(), ownDepth: null, width: 0, height: 0 };
            target.ownDepth = target.depth;
            this.ownedFramebuffers.add(target.framebuffer);
            this.ownedTextures.add(target.color);
            this.ownedTextures.add(target.depth);
        }
        if (target.width === width && target.height === height) return target;
        gl.bindTexture(gl.TEXTURE_2D, target.color);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
        SetTargetSampling(gl, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, target.depth);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, width, height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        SetTargetSampling(gl, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.color, 0);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, target.depth, 0);
        const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (!complete) return this.#hdrFallback("incomplete-framebuffer");
        Object.assign(target, { width, height });
        this.#registerTarget("sceneHdr", {
            format: "RGBA16F", depthFormat: "DEPTH_COMPONENT24", samples: 0, scale: 1, colorSpace: "scene",
            width, height, colorBytes: width * height * 8, depthBytes: width * height * 4, bytes: width * height * 12,
        });
        return target;
    }

    /**
     * `hdr: true` with a post shader: the RGBA8 target the HDR frame is resolved into, read by the
     * post shader as `uSceneColor` (display-referred, as without HDR); its depth is the HDR target's.
     */
    #getLdrTarget(hdrTarget) {
        const gl = this.gl;
        const { width, height } = hdrTarget;
        let target = this.ldrTarget;
        if (!target) {
            target = this.ldrTarget = { framebuffer: gl.createFramebuffer(), color: gl.createTexture(), depth: null, width: 0, height: 0 };
            this.ownedFramebuffers.add(target.framebuffer);
            this.ownedTextures.add(target.color);
        }
        target.depth = hdrTarget.depth;
        if (target.width === width && target.height === height) return target;
        gl.bindTexture(gl.TEXTURE_2D, target.color);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        SetTargetSampling(gl, gl.LINEAR);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.color, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Object.assign(target, { width, height });
        this.#registerTarget("ldr", { format: "RGBA8", samples: 0, scale: 1, colorSpace: "display", width, height, colorBytes: width * height * 4, bytes: width * height * 4 });
        return target;
    }

    /**
     * Resolves the HDR target into `output` (the canvas when null) with one full-screen triangle:
     * exposure, curve and encode of `transform`, or in container mode (null) a clamp to [0, 1].
     */
    #resolveHdr(target, output, transform = null) {
        const gl = this.gl;
        // A transform program that does not compile (logged once) leaves the container clamp.
        if (transform && !this.#hdrResolveProgram(transform)) transform = null;
        const shader = this.#hdrResolveProgram(transform);
        gl.bindFramebuffer(gl.FRAMEBUFFER, output);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        if (!shader) return;
        shader.Use();
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        this.#bindTextureObject(shader, 0, "uSceneHdr", target.color);
        if (transform) gl.uniform1f(shader.GetUniform("uExposure"), this.exposure);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("post");
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
    }

    /**
     * The HDR resolve program: the container clamp (no transform), a transform, or a transform
     * fused with grading (`grade`: { lut }). Compiled once per WebGL context; null when it does
     * not compile.
     */
    #hdrResolveProgram(transform = null, grade = null) {
        const key = !transform ? "hdr-resolve" : `hdr-output:${transform}${grade ? (grade.lut ? ":grading:lut" : ":grading") : ""}`;
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                entry = !transform ? { shader: this.#program(POST_VERTEX, HDR_RESOLVE_FRAGMENT, "HdrResolve") }
                    : grade ? { shader: this.#program(GRADING_VERTEX, GradingFragment({ lut: grade.lut, input: OutputTransformInput(transform) }), `HdrOutput (${transform}, graded)`) }
                    : { shader: this.#program(POST_VERTEX, OutputTransformFragment(transform), `HdrOutput (${transform})`) };
            } catch (error) {
                entry = { error };
                console.error(`HDR resolve: ${error.message}`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /** Records a named target (and mirrors it into the context's ledger when one is attached). */
    #registerTarget(name, descriptor) {
        const entry = Object.freeze({ ...descriptor });
        this.renderTargets.set(name, entry);
        ResourceLedger.Of(this.gl)?.SetTarget(name, entry);
    }

    #releaseTarget(name) {
        if (!this.renderTargets.delete(name)) return;
        ResourceLedger.Of(this.gl)?.DeleteTarget(name);
    }

    /**
     * The colour-grading target: a resolve framebuffer with a colour texture (what the grading pass
     * reads) and, when the scene is drawn straight into it, a depth buffer; multisampled colour and
     * depth (resolved by a blit) when the canvas is antialiased.
     */
    #getGradeTarget(direct) {
        const gl = this.gl;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        const samples = direct && this.antialias ? Math.min(4, Number(gl.getParameter(gl.MAX_SAMPLES)) || 0) : 0;
        let target = this.gradeTarget;
        if (!target) {
            target = this.gradeTarget = { framebuffer: null, resolveFramebuffer: gl.createFramebuffer(), color: gl.createTexture(), depth: null, msaa: null, width: 0, height: 0, samples: -1, direct: null };
            this.ownedFramebuffers.add(target.resolveFramebuffer);
            this.ownedTextures.add(target.color);
        }
        if (target.width === width && target.height === height && target.samples === samples && target.direct === direct) return target;
        const release = () => {
            for (const buffer of [target.depth, target.msaa?.color, target.msaa?.depth]) if (buffer) gl.deleteRenderbuffer(buffer);
            if (target.msaa) { gl.deleteFramebuffer(target.msaa.framebuffer); this.ownedFramebuffers.delete(target.msaa.framebuffer); }
            target.depth = null; target.msaa = null;
        };
        release();
        gl.bindTexture(gl.TEXTURE_2D, target.color);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.resolveFramebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.color, 0);
        if (direct && samples <= 1) {
            target.depth = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, target.depth);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, target.depth);
        }
        target.framebuffer = target.resolveFramebuffer;
        if (direct && samples > 1) {
            const msaa = target.msaa = { framebuffer: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer() };
            this.ownedFramebuffers.add(msaa.framebuffer);
            gl.bindFramebuffer(gl.FRAMEBUFFER, msaa.framebuffer);
            gl.bindRenderbuffer(gl.RENDERBUFFER, msaa.color);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, width, height);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaa.color);
            gl.bindRenderbuffer(gl.RENDERBUFFER, msaa.depth);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, width, height);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msaa.depth);
            target.framebuffer = msaa.framebuffer;
        }
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Object.assign(target, { width, height, samples, direct });
        return target;
    }

    /** Grades the target onto the canvas (one full-screen triangle; see ColorGrading.js). */
    #drawGrading(grading, target, output = null) {
        const gl = this.gl;
        if (target.framebuffer !== target.resolveFramebuffer && target.resolved !== this.frame.serial) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.resolveFramebuffer);
            gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, output);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        const lut = grading.lut ? this.#lutTexture(grading.lut) : null;
        const shader = this.#gradingProgram(Boolean(lut));
        if (!shader) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.resolveFramebuffer);
            gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, this.canvas.width, this.canvas.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
            return;
        }
        shader.Use();
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        this.#bindTextureObject(shader, 0, "uSceneColor", target.color);
        if (lut) this.#bindTextureObject(shader, 1, "uGradeLut", lut.texture);
        gl.uniform4fv(shader.GetUniform("uGrade"), PackGrading(grading, this.scratch.grade, lut?.size ?? 0));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("grading");
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        for (const unit of [0, 1]) {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, null);
        }
    }

    /**
     * The fused HDR output pass: exposure, curve and encode of `transform`, then the grade (same
     * maths as the grading program), from the HDR target to the canvas in one full-screen triangle.
     * If that program does not compile, the frame is resolved ungraded (as #drawGrading shows the
     * ungraded frame when the grading program fails).
     */
    #drawToneMappedGrading(grading, target, transform, output = null) {
        const gl = this.gl;
        const lut = grading.lut ? this.#lutTexture(grading.lut) : null;
        const shader = this.#hdrResolveProgram(transform, { lut: Boolean(lut) });
        if (!shader) { this.#resolveHdr(target, output, transform); return; }
        gl.bindFramebuffer(gl.FRAMEBUFFER, output);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        shader.Use();
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        this.#bindTextureObject(shader, 0, "uSceneHdr", target.color);
        if (lut) this.#bindTextureObject(shader, 1, "uGradeLut", lut.texture);
        gl.uniform1f(shader.GetUniform("uExposure"), this.exposure);
        gl.uniform4fv(shader.GetUniform("uGrade"), PackGrading(grading, this.scratch.grade, lut?.size ?? 0));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("grading");
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        for (const unit of [0, 1]) {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, null);
        }
    }

    /** The grading program, with or without a LUT (compiled once per WebGL context). */
    #gradingProgram(lut) {
        const key = lut ? "grading\u0000lut" : "grading";
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                entry = { shader: this.#program(GRADING_VERTEX, GradingFragment({ lut }), "ColorGrading") };
            } catch (error) {
                entry = { error };
                console.error(`Colour grading: ${error.message}`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /** A LUT strip texture (clamped, linear, no mipmaps) and its size; null while not loaded. */
    #lutTexture(source) {
        const image = this.#skyImage(source);
        if (!image) return null;
        const cached = this.lutTextures.get(image);
        if (cached) return cached;
        const gl = this.gl;
        const texture = gl.createTexture();
        this.ownedTextures.add(texture);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        const entry = { texture, size: image.height || image.naturalHeight || 16 };
        this.lutTextures.set(image, entry);
        return entry;
    }

    #bindUnlitMaterial(shader, material) {
        this.#setVec4(shader, "uAlbedoColor", material.albedoColor ?? WHITE4);
        this.#bindTexture(shader, 0, "uAlbedoMap", "uHasAlbedoMap", material.albedoMap, this.whiteTexture);
    }

    #bindStandardMaterial(shader, material, mesh, shadowState) {
        // Set for every draw: Standard surfaces must not inherit Toon uniforms.
        this.#set1f(shader, "uToonBands", material.type === "toon" ? material.bands : 0);
        this.#setVec4(shader, "uAlbedoColor", material.albedoColor ?? WHITE4);
        this.#setVec3(shader, "uEmissiveColor", EmissiveRadiance(material, this.#emissiveScratch));
        this.#setVec2(shader, "uUvScale", material.uvScale ?? UNIT_UV);
        this.#set1f(shader, "uNormalScale", material.normalScale ?? 1);
        this.#set1f(shader, "uHeightScale", material.heightScale ?? 0);
        this.#set1f(shader, "uRoughness", material.roughness ?? 0.72);
        this.#set1f(shader, "uMetallic", material.metallic ?? 0);
        this.#set1f(shader, 'uSurface', material.surface ?? 0);
        this.#set1f(shader, 'uSurfaceTime', material.time ?? 0);
        this.#set1f(shader, 'uSurfaceScale', material.surfaceScale ?? 1);
        this.#set1f(shader, 'uWetness', SurfaceWetness(material, this.frame.wetness));
        this.#set1f(shader, 'uReflection', material.reflection ?? 0);
        this.#set1f(shader, 'uWaterDepth', material.waterDepth ?? 0);
        const planar = material.planarReflection ? this.activeReflection : null;
        this.#set1i(shader, 'uHasPlanarReflection', planar ? 1 : 0);
        if (planar) this.#setMatrix(shader, 'uPlanarMatrix', planar.matrix);
        this.#bindTextureObject(shader, 8, 'uPlanarMap', planar?.texture ?? this.blackTexture);
        this.#set1i(shader, 'uRippleCount', material.ripples?.length ?? 0);
        if (material.rippleUniforms) this.gl.uniform4fv(shader.GetUniform('uRipples[0]'),material.rippleUniforms);

        this.#bindTexture(shader, 0, "uAlbedoMap", "uHasAlbedoMap", material.albedoMap, this.whiteTexture);
        this.#bindTexture(shader, 1, "uNormalMap", "uHasNormalMap", material.normalMap, this.normalTexture);
        this.#bindTexture(shader, 2, "uRoughnessMap", "uHasRoughnessMap", material.roughnessMap, this.whiteTexture);
        this.#bindTexture(shader, 3, "uAoMap", "uHasAoMap", material.aoMap, this.whiteTexture);
        this.#bindTexture(shader, 4, "uEmissiveMap", "uHasEmissiveMap", material.emissiveMap, this.blackTexture);
        this.#bindTexture(shader, 5, "uOrmMap", "uHasOrmMap", material.ormMap, this.whiteTexture);
        this.#bindTexture(shader, 6, "uHeightMap", "uHasHeightMap", material.heightMap, this.blackTexture);

        const useShadow = Boolean(shadowState?.texture && material.receiveShadow !== false && mesh.receiveShadow !== false);
        this.#set1i(shader, "uUseShadowMap", useShadow ? 1 : 0);
        this.#bindShadowMap(shader, shadowState);
    }

    /** #181: GF_INTERIOR's room atlas and its layout (Material/Interior.js). */
    #bindInterior(shader, material) {
        const interior = material.interior, s = this.scratch.interior ??= { atlas: new Float32Array(4), room: new Float32Array(4) };
        s.atlas[0] = interior.cells[0]; s.atlas[1] = interior.cells[1]; s.atlas[2] = interior.roomSize[0]; s.atlas[3] = interior.roomSize[1];
        s.room[0] = interior.depth; s.room[1] = interior.backWall; s.room[2] = interior.intensity; s.room[3] = interior.transmission;
        this.#setVec4(shader, "uInteriorAtlas", s.atlas);
        this.#setVec4(shader, "uInteriorRoom", s.room);
        this.#set1f(shader, "uInteriorSeed", interior.seed);
        this.#bindTexture(shader, INTERIOR_UNIT, "uInteriorMap", "uHasInteriorMap", interior.map, this.whiteTexture);
    }

    /** DEM-02: GF_PUDDLE_RIPPLES' strength, cells per metre and clock (the material's `time`, else the renderer's). */
    #bindRipples(shader, material) {
        const ripples = this.#rippleScratch;
        ripples[0] = material.puddleRipples;
        ripples[1] = material.puddleRippleScale ?? 3;
        ripples[2] = material.time ?? performance.now() / 1000;
        this.#setVec3(shader, "uRainRipples", ripples);
    }

    /** uRainRipples' values (one scratch: no allocation per draw). */
    #rippleScratch = new Float32Array(3);

    /**
     * SC2-10: GF_WET's puddle mask and its repeats; a material with puddles also reads the
     * scene's planar reflection when the frame has one (see gf_wet).
     */
    #bindWet(shader, material) {
        this.#bindTexture(shader, PUDDLE_UNIT, "uPuddleMap", "uHasPuddleMap", material.puddleMask, this.blackTexture);
        this.#setVec2(shader, "uPuddleScale", material.puddleScale ?? UNIT_UV);
        const planar = material.puddleMask && !material.planarReflection ? this.activeReflection : null;
        if (planar) {
            this.#set1i(shader, "uHasPlanarReflection", 1);
            this.#setMatrix(shader, "uPlanarMatrix", planar.matrix);
            this.#bindTextureObject(shader, 8, "uPlanarMap", planar.texture);
        }
    }

    /**
     * SC2-10: whether a material shows puddles (a wet ggx StandardMaterial with a puddle mask): it
     * reflects the planar reflection, so, like a reflecting water surface, it is not drawn into it.
     */
    #reflectsInPuddles(material) {
        return Boolean(material?.puddleMask) && material.brdf === "ggx" && material.type === "standard" && !material.surface
            && SurfaceWetness(material, this.frame.wetness) > 0;
    }

    /**
     * Unit 7: the shadow map. With cascades (G4) it is a depth texture array, bound to the unit's
     * TEXTURE_2D_ARRAY target for gf_lights' GF_SHADOW_CSM programs; the unit's TEXTURE_2D target
     * then holds white, so a ShaderMaterial with its own `sampler2D uShadowMap` reads no shadow.
     */
    #bindShadowMap(shader, shadowState) {
        if (!shadowState?.array) {
            this.#bindTextureObject(shader, 7, "uShadowMap", shadowState?.texture ?? this.whiteTexture);
            return;
        }
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE7);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, shadowState.texture);
        gl.bindTexture(gl.TEXTURE_2D, this.whiteTexture);
        this.#set1i(shader, "uShadowMap", 7);
    }

    /**
     * The environment's wind and clock for wind-sway programs (once per program and pass):
     * direction * strength on x/z, gust, seconds. Without an Environment: no wind, renderer clock.
     */
    #bindWindForce(shader, scene) {
        this.#setVec4(shader, "uWindForce", this.#windForceOf(scene, this.scratch.windForce));
    }

    /** The scene's wind force (see #bindWindForce) into `force`. */
    #windForceOf(scene, force) {
        const state = scene.environment?.state;
        force[0] = state?.wind?.[0] ?? 0; force[1] = state?.wind?.[2] ?? 0; force[2] = state?.wind?.[3] ?? 0;
        force[3] = state ? state.time : performance.now() / 1000;
        // AAA-04: a scene without an Environment may set its own wind (`scene.wind`).
        if (!state && scene.wind) SceneWind(scene.wind, force);
        return force;
    }

    /** AAA-04: whether the pass being drawn writes multisampled samples (alpha-to-coverage works), once per pass. */
    #passMultisampled() {
        const cache = this.frame.coverage;
        if (cache.serial !== this.passSerial) {
            cache.serial = this.passSerial;
            cache.value = (Number(this.gl.getParameter(this.gl.SAMPLES)) || 0) > 1;
        }
        return cache.value;
    }

    /**
     * AAA-04: the main camera for a GF_GRASS program's blade LOD (the same in the shadow and AO
     * passes, so they draw the blades the camera sees), and the world size of a pixel at distance
     * 1 (0 for an orthographic camera: no minimum width).
     */
    #bindGrassCamera(shader) {
        const camera = this.frame.camera, out = this.scratch.grassCamera;
        out[0] = camera.position[0]; out[1] = camera.position[1]; out[2] = camera.position[2];
        const projection = camera.projectionMatrix;
        out[3] = projection[11] !== 0 ? 2 / (Math.abs(projection[5]) * Math.max(1, this.canvas.height)) : 0;
        this.#setVec4(shader, "uGrassCamera", out);
    }

    /**
     * AAA-04: a FoliageMaterial's vertex uniforms (wind motion and shape; with GF_GRASS the
     * Grass3D's LOD, style and interaction spheres) and, for the lit programs (`lit`), its
     * translucency and grass colours.
     */
    #bindFoliage(shader, material, mesh, flags, lit) {
        const s = this.scratch;
        const motion = s.foliageMotion, shape = s.foliageShape;
        motion[0] = material.trunkSway; motion[1] = material.branchBend; motion[2] = material.leafFlutter; motion[3] = material.frequency;
        shape[0] = material.height; shape[1] = material.gustScale; shape[2] = material.gustSpeed; shape[3] = 0;
        this.#setVec4(shader, "uFoliageMotion", motion);
        this.#setVec4(shader, "uFoliageShape", shape);
        const grass = flags & VARIANT.grass ? mesh.grass : null;
        if (grass) {
            this.#setVec4(shader, "uGrassLod", grass.lodUniform);
            this.#setVec4(shader, "uGrassStyle", grass.styleUniform);
            this.gl.uniform4fv(shader.GetUniform("uGrassInteract[0]"), grass.InteractUniforms(s.grassInteract, this.frame.serial));
        }
        if (!lit) return;
        const light = s.foliageLight, color = material.translucencyColor;
        for (let c = 0; c < 3; c++) light[c] = color[c] * material.translucency;
        light[3] = 0;
        this.#setVec4(shader, "uFoliageLight", light);
        if (grass) {
            this.#setVec4(shader, "uGrassTip", grass.tipUniform);
            this.#set1f(shader, "uGrassUp", grass.normalUp);
        }
    }

    /** AAA-04: the depth program of foliage shadow casters (standard vertex stage, see FOLIAGE_DEPTH_FRAGMENT); null when it does not compile. */
    #foliageDepthProgram(flags, clip = false) {
        const vertex = this.builtinSources.standard[0];
        const key = `foliage:depth${clip ? ":clip" : ""}\u0000${flags}\u0000${vertex}`;
        let entry = this.materialPrograms.get(key);
        if (!entry || (entry.shader && !Live(entry.shader))) {
            try {
                let source = FoliageVertex(DefineVariant(vertex, flags));
                if (source === null) throw new Error("the standard vertex stage has no GF_FOLIAGE edit points");
                if (clip && (source = CutoutClipVertex(source)) === null) throw new Error("the standard vertex stage has no cut-out clip edit points");
                entry = { shader: this.#program(source, DefineVariant(FOLIAGE_DEPTH_FRAGMENT, flags), `FoliageDepth ${flags}${clip ? " clip" : ""}`, "object") };
            } catch (error) {
                entry = { error };
                this.#warnOnce(`foliage-depth:${flags}`, `Render3D: the foliage shadow program does not compile for variant ${flags} (${error.message}); it casts without wind.`);
            }
            this.materialPrograms.set(key, entry);
        }
        return entry.shader ?? null;
    }

    /** A material's `wind` as the uWindSway uniform (amplitude, frequency, height, flutter). */
    #windSway(wind) {
        const sway = this.scratch.windSway, values = typeof wind === "object" && wind ? wind : WIND_DEFAULTS;
        sway[0] = values.amplitude ?? WIND_DEFAULTS.amplitude; sway[1] = values.frequency ?? WIND_DEFAULTS.frequency;
        sway[2] = values.height ?? WIND_DEFAULTS.height; sway[3] = values.flutter ?? WIND_DEFAULTS.flutter;
        return sway;
    }

    /** GF_SPLAT: a TerrainMaterial's layer colours, roughness, metallic, tiling and maps (units 11-14). */
    #bindSplat(shader, material) {
        this.gl.uniform4fv(shader.GetUniform("uSplatColor[0]"), material.splatColors);
        this.#setVec4(shader, "uSplatMetallic", material.splatMetallic);
        this.#setVec4(shader, "uSplatTiling", material.splatTiling);
        for (let layer = 0; layer < SPLAT_UNITS.length; layer++) {
            const map = this.#resolveTexture(material.splatLayers[layer]?.map ?? null);
            this.#bindTextureObject(shader, SPLAT_UNITS[layer], `uSplatMap${layer}`, map?.EnsureGPU(this.gl, this.whiteTexture) ?? this.whiteTexture);
        }
    }

    /**
     * AAA-05 GF_TERRAIN_LAYERS: a layered TerrainMaterial's uniforms (see TerrainLayerVariant.js)
     * and its three layer arrays (units 11-13; 1×1 defaults until they are built).
     */
    #bindTerrainLayers(shader, material, model) {
        const gl = this.gl, u = material.layerUniforms;
        gl.uniform4fv(shader.GetUniform("uSplatColor[0]"), material.splatColors);
        this.#setVec4(shader, "uSplatMetallic", material.splatMetallic);
        this.#setVec4(shader, "uLayerTiling", u.tiling);
        gl.uniform4fv(shader.GetUniform("uLayerMaps[0]"), u.maps);
        gl.uniform4fv(shader.GetUniform("uRuleSlope[0]"), u.slope);
        gl.uniform4fv(shader.GetUniform("uRuleHeight[0]"), u.height);
        gl.uniform4fv(shader.GetUniform("uRuleFacing[0]"), u.facing);
        gl.uniform4fv(shader.GetUniform("uRuleNoise[0]"), u.noise);
        this.#setVec4(shader, "uTerrainBlend", u.blend);
        // Height rules are in terrain units: the node's origin and y scale.
        u.frame[2] = model[13];
        u.frame[3] = 1 / (Math.hypot(model[4], model[5], model[6]) || 1);
        this.#setVec4(shader, "uTerrainFrame", u.frame);
        const entry = this.#terrainLayerTextures.get(material);
        const defaults = this.#terrainDefaults();
        ["uLayerAlbedo", "uLayerNormal", "uLayerPacked"].forEach((name, index) => {
            gl.activeTexture(gl.TEXTURE0 + TERRAIN_LAYER_UNITS[index]);
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, entry?.arrays[index]?.texture ?? defaults[index]);
            this.#set1i(shader, name, TERRAIN_LAYER_UNITS[index]);
        });
    }

    /** @type {Map<Object, { key: string, frame: number, arrays: ({ texture: WebGLTexture, bytes: number }|null)[], name: string }>} */
    #terrainLayerTextures = new Map();
    /** @type {WebGLTexture[]|null} */
    #terrainLayerDefaults = null;

    /** 1×1 single-layer arrays for a kind with no map: white albedo, a flat normal, neutral packed data. */
    #terrainDefaults() {
        if (this.#terrainLayerDefaults) return this.#terrainLayerDefaults;
        const gl = this.gl;
        // 3D uploads refuse UNPACK_FLIP_Y / PREMULTIPLY_ALPHA (Texture.Upload sets the flip per upload).
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        this.#terrainLayerDefaults = [[255, 255, 255, 255], [128, 128, 255, 255], [255, 255, 255, 128]].map(texel => {
            const texture = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
            gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(texel));
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            this.ownedTextures.add(texture);
            return texture;
        });
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
        return this.#terrainLayerDefaults;
    }

    /**
     * Builds the layer arrays of every layered TerrainMaterial among `objects` that needs it, and
     * deletes those of materials no scene drawn by this renderer has had for TERRAIN_LAYER_KEEP
     * frames (a terrain rebuilt by an editor gets a new material).
     */
    #prepareTerrainLayers(objects) {
        let last = null;
        const frame = ++this.#terrainLayerFrame;
        for (const mesh of objects) {
            const material = mesh.material;
            if (material === last || !material?.isTerrainMaterial || !material.layered) continue;
            last = material;
            this.#terrainLayers(material).frame = frame;
        }
        if (!this.#terrainLayerTextures.size) return;
        for (const [material, entry] of this.#terrainLayerTextures) {
            if (frame - entry.frame <= TERRAIN_LAYER_KEEP) continue;
            this.#deleteTerrainLayers(entry);
            this.#terrainLayerTextures.delete(material);
        }
    }

    #terrainLayerFrame = 0;
    #terrainLayerSerial = 0;

    /**
     * A layered material's arrays (albedo SRGB8_ALPHA8, normal RGBA8, packed RGBA8: one layer per
     * terrain layer, the size of that kind's largest map, full mip chain), rebuilt when one of its
     * maps finishes loading. Each layer is drawn from the map's own 2D texture by a full-screen
     * pass into that array layer (resampled to the array size; separate roughness / AO / height
     * maps go to their channel of the packed array), then the mips are generated.
     */
    #terrainLayers(material) {
        const gl = this.gl;
        const layers = material.splatLayers;
        // Sources per kind and layer: [{ texture, channel (-1: rgba), mode (0 copy, 1 sRGB decode, 2 sRGB encode) }].
        const kinds = [[], [], []];
        let key = "";
        const source = (list, value, channel, linear) => {
            const texture = this.#resolveTexture(value);
            if (!texture) return;
            const gpu = texture.EnsureGPU(gl, null);
            key += gpu ? "1" : "0";
            if (!gpu) return;
            const srgb = texture.colorSpace === "srgb";
            list.push({ texture, gpu, channel, mode: linear ? (srgb ? 2 : 0) : (srgb ? 0 : 1) });
        };
        layers.forEach((layer, index) => {
            for (const list of kinds) list[index] = [];
            source(kinds[0][index], layer.map, -1, false);
            source(kinds[1][index], layer.maps.normal, -1, true);
            source(kinds[2][index], layer.maps.packed, -1, true);
            source(kinds[2][index], layer.maps.ao, 0, true);
            source(kinds[2][index], layer.maps.roughness, 1, true);
            source(kinds[2][index], layer.maps.height, 3, true);
            key += "|";
        });
        const known = this.#terrainLayerTextures.get(material);
        if (known && known.key === key) return known;
        const program = this.#fullScreenProgram("terrainLayerBlit", TERRAIN_LAYER_BLIT_FRAGMENT, "TerrainLayerBlit");
        // Phase 1: the arrays are kept, so they wait for the blit program (the old ones, if any, stay meanwhile).
        if (program && !this.programPipeline.Ready(program)) return known ?? { key: null, frame: 0, arrays: [null, null, null], name: "" };
        if (known) this.#deleteTerrainLayers(known);
        const entry = { key, frame: this.#terrainLayerFrame, arrays: [null, null, null], name: known?.name ?? `terrainLayers${++this.#terrainLayerSerial > 1 ? this.#terrainLayerSerial : ""}` };
        this.#terrainLayerTextures.set(material, entry);
        if (!program) return entry;
        const formats = [gl.SRGB8_ALPHA8, gl.RGBA8, gl.RGBA8];
        const clears = [[1, 1, 1, 1], [0.5, 0.5, 1, 1], [1, 1, 1, 0.5]];
        const framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.depthMask(false);
        program.Use();
        gl.bindVertexArray(this.emptyVertexArray);
        gl.bindSampler(0, null);
        let bytes = 0, largest = [0, 0];
        kinds.forEach((perLayer, kind) => {
            if (!perLayer.some(list => list?.length)) return;
            let width = 1, height = 1;
            for (const list of perLayer) for (const { texture } of list ?? []) {
                const [w, h] = texture.size ?? Texture.ImageSize(texture.source);
                width = Math.max(width, Math.min(MAX_TERRAIN_LAYER_SIZE, w || 1)); height = Math.max(height, Math.min(MAX_TERRAIN_LAYER_SIZE, h || 1));
            }
            const levels = Texture.MipLevels(width, height, "auto");
            const texture = gl.createTexture();
            gl.activeTexture(gl.TEXTURE0 + TERRAIN_LAYER_UNITS[kind]);
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
            gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, formats[kind], width, height, 4);
            gl.viewport(0, 0, width, height);
            for (let layer = 0; layer < 4; layer++) {
                gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, 0, layer);
                gl.colorMask(true, true, true, true);
                gl.clearBufferfv(gl.COLOR, 0, clears[kind]);
                for (const { gpu, channel, mode } of perLayer[layer] ?? []) {
                    gl.colorMask(channel < 0 || channel === 0, channel < 0 || channel === 1, channel < 0 || channel === 2, channel < 0 || channel === 3);
                    gl.activeTexture(gl.TEXTURE0);
                    gl.bindTexture(gl.TEXTURE_2D, gpu);
                    this.#set1i(program, "uSource", 0);
                    this.#set1i(program, "uMode", mode);
                    this.#set1i(program, "uChannel", channel);
                    gl.drawArrays(gl.TRIANGLES, 0, 3);
                }
            }
            gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, null, 0, 0);
            gl.activeTexture(gl.TEXTURE0 + TERRAIN_LAYER_UNITS[kind]);
            if (levels > 1) gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            const anisotropic = material.layerAnisotropy > 1 ? gl.getExtension?.("EXT_texture_filter_anisotropic") : null;
            if (anisotropic) gl.texParameterf(gl.TEXTURE_2D_ARRAY, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(material.layerAnisotropy, gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1));
            const size = Math.round(width * height * 4 * 4 * 4 / 3);
            bytes += size;
            if (width * height > largest[0] * largest[1]) largest = [width, height];
            entry.arrays[kind] = { texture, bytes: size };
        });
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindVertexArray(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(framebuffer);
        gl.colorMask(true, true, true, true);
        gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        if (bytes) this.#registerTarget(entry.name, { format: "SRGB8_ALPHA8+RGBA8", samples: 0, scale: 0, colorSpace: "data", width: largest[0], height: largest[1], bytes });
        return entry;
    }

    #deleteTerrainLayers(entry) {
        for (const array of entry.arrays) if (array) this.gl.deleteTexture(array.texture);
        entry.arrays = [null, null, null];
        this.#releaseTarget(entry.name);
    }

    /** Uniforms of the opt-in material variants (wind sway, alpha test, water). */
    #bindMaterialVariant(shader, material, scene, flags, camera) {
        if (flags & VARIANT.wind) this.#setVec4(shader, "uWindSway", this.#windSway(material.wind));
        if (flags & VARIANT.alphaTest) this.#set1f(shader, "uAlphaTest", material.alphaTest);
        if (flags & VARIANT.water) {
            const s = this.scratch, environment = scene.environment, flow = material.flow ?? ORIGIN;
            const length = Math.hypot(flow[0], flow[1]) || 1;
            s.waterFlow[0] = flow[0] / length; s.waterFlow[1] = flow[1] / length;
            s.waterFlow[2] = material.speed ?? 0; s.waterFlow[3] = material.ripple ?? 0;
            const deep = material.deepColor ?? ORIGIN, shore = material.shoreColor ?? ORIGIN, foam = material.foamColor ?? ONE3;
            s.waterDeep[0] = deep[0]; s.waterDeep[1] = deep[1]; s.waterDeep[2] = deep[2]; s.waterDeep[3] = material.scale ?? 1;
            s.waterShore[0] = shore[0]; s.waterShore[1] = shore[1]; s.waterShore[2] = shore[2]; s.waterShore[3] = material.shoreWidth ?? 0;
            s.waterFoam[0] = foam[0]; s.waterFoam[1] = foam[1]; s.waterFoam[2] = foam[2]; s.waterFoam[3] = material.foam ?? 0;
            const state = environment?.state, wind = state?.wind;
            s.waterState[0] = state ? state.time : material.time ?? performance.now() / 1000;
            s.waterState[1] = environment ? environment.quality : 3;
            s.waterState[2] = material.style === "waterfall" ? 1 : 0;
            s.waterState[3] = wind ? Math.hypot(wind[0], wind[2]) : 0;
            const banks = material.banks ?? UNIT_UV;
            s.waterBanks[0] = banks[0]; s.waterBanks[1] = banks[1];
            this.#setVec4(shader, "uWaterFlow", s.waterFlow);
            this.#setVec4(shader, "uWaterDeep", s.waterDeep);
            this.#setVec4(shader, "uWaterShore", s.waterShore);
            this.#setVec4(shader, "uWaterFoam", s.waterFoam);
            this.#setVec4(shader, "uWaterState", s.waterState);
            this.#setVec2(shader, "uWaterBanks", s.waterBanks);
            if (flags & VARIANT.sceneCopy) {
                // G16: x absorption (1/m), y refraction, z Fresnel F0 of the IOR (Schlick), w unused.
                const ior = material.ior ?? 1.333, f0 = ((ior - 1) / (ior + 1)) ** 2;
                s.waterOptics[0] = material.absorption ?? 0; s.waterOptics[1] = material.refraction ?? 0; s.waterOptics[2] = f0; s.waterOptics[3] = 0;
                this.#setVec4(shader, "uWaterOptics", s.waterOptics);
                this.#bindSceneCopy(shader, camera);
            }
            if (flags & VARIANT.flow) {
                // AAA-10: x source (1 map, 2 vertex), y space (0 world, 1 strip), z period, w energy blend.
                s.flowParams[0] = material.flowMap ? 1 : 2; s.flowParams[1] = material.flowSpace === "uv" ? 1 : 0;
                s.flowParams[2] = material.flowPhase ?? 1.5; s.flowParams[3] = material.flowEnergy === false ? 0 : 1;
                s.flowFoam[0] = material.foamAcceleration ?? 1; s.flowFoam[1] = material.foamDepth ?? 0; s.flowFoam[2] = material.foamSteep ?? 1; s.flowFoam[3] = 0;
                this.#setVec4(shader, "uFlowParams", s.flowParams);
                this.#setVec4(shader, "uFlowFoam", s.flowFoam);
                this.#bindTextureObject(shader, FLOW_UNIT, "uFlowMap", this.#resolveTexture(material.flowMap)?.EnsureGPU(this.gl, this.blackTexture) ?? this.blackTexture);
            }
        }
    }

    /** AAA-10: GF_WET_BAND's band (width, darkening, roughness, edge breakup). */
    #bindWetBand(shader, material) {
        const band = material.wetBand, s = this.scratch.wetBand;
        s[0] = band.width; s[1] = band.darken; s[2] = band.roughness; s[3] = band.breakup;
        this.#setVec4(shader, "uWetBand", s);
    }

    #bindCelestialMaterial(shader, material, scene) {
        const pointLight = this.frame.firstPoint;
        this.#setVec3(shader, "uLightPosition", pointLight?.position ?? ORIGIN);
        this.#setVec3(shader, "uBaseColor", material.baseColor ?? [0.25, 0.46, 1.0]);
        this.#setVec3(shader, "uSecondaryColor", material.secondaryColor ?? [0.95, 0.88, 0.55]);
        this.#setVec3(shader, "uAtmosphereColor", material.atmosphereColor ?? [0.45, 0.74, 1.0]);
        this.#setVec3(shader, "uNightColor", material.nightColor ?? [0.02, 0.025, 0.06]);
        this.#setVec3(shader, "uEmissiveColor", material.emissiveColor ?? [0, 0, 0]);
        this.#set1f(shader, "uRoughness", material.roughness ?? 0.62);
        this.#set1f(shader, "uSeed", material.seed ?? 1);
        this.#set1f(shader, "uCloudStrength", material.cloudStrength ?? 0.35);
        this.#set1f(shader, "uAtmosphereStrength", material.atmosphereStrength ?? 0.55);
        this.#set1f(shader, "uEmissiveStrength", material.emissiveStrength ?? 0);
        this.#set1f(shader, "uTime", performance.now() / 1000);
        this.#bindTexture(shader, 0, "uAlbedoMap", "uHasAlbedoMap", material.albedoMap, this.whiteTexture);
    }

    #bindLights(shader, scene, shadowState, flags = 0) {
        // Lights and shadow settings are the same for the whole frame: uploaded once per program.
        const stamp = this.#stampOf(shader);
        if (stamp.frame === this.frame.serial) return;
        stamp.frame = this.frame.serial;
        const { ambient, hemisphere, directional, points, spots } = this.frame;

        this.#setVec3(shader, "uAmbientColor", ambient?.color ?? ONE3);
        // The implicit ambient (no AmbientLight in the scene) is the environment's in GF_IBL programs.
        this.#set1f(shader, "uAmbientIntensity", ambient?.intensity ?? (flags & VARIANT.ibl ? 0 : 0.12));
        if (flags & VARIANT.ibl) this.#bindIblLighting(shader);
        this.#setVec3(shader, "uHemisphereSkyColor", hemisphere?.skyColor ?? ORIGIN);
        this.#setVec3(shader, "uHemisphereGroundColor", hemisphere?.groundColor ?? ORIGIN);
        this.#set1f(shader, "uHemisphereIntensity", hemisphere?.intensity ?? 0);

        this.#set1i(shader, "uHasDirectionalLight", directional ? 1 : 0);
        this.#setVec3(shader, "uDirectionalDirection", directional?.direction ?? DOWN);
        this.#setVec3(shader, "uDirectionalColor", directional?.color ?? ONE3);
        this.#set1f(shader, "uDirectionalIntensity", directional?.intensity ?? 0);
        this.#set1f(shader, "uShadowBias", shadowState?.light?.shadowBias ?? 0.0012);
        this.#set1f(shader, "uShadowStrength", shadowState?.light?.shadowStrength ?? 0.55);
        if (shadowState?.ext) this.#bindShadowFilter(shader, shadowState.ext);
        // SC2-09: point and spot slots are uploaded per mesh (#bindObjectLights); a GF_CLUSTERED
        // program (#181) still gets the frame's first 4 + 2 (gfKeyLightDirection / gfKeyLightColor).
        if (this.frame.perObject && !ClusteredPrograms.has(shader)) return;
        ObjectLightUploads.delete(shader);

        this.#set1i(shader, "uPointLightCount", points.length);
        for (let index = 0; index < points.length; index++) {
            const light = points[index], names = POINT_UNIFORMS[index];
            this.#setVec3(shader, names.position, light.position);
            this.#setVec3(shader, names.color, light.color);
            this.#set1f(shader, names.intensity, light.intensity);
            this.#set1f(shader, names.range, light.range);
        }

        this.#set1i(shader, "uSpotLightCount", spots.length);
        for (let index = 0; index < spots.length; index++) {
            const light = spots[index], names = SPOT_UNIFORMS[index];
            this.#setVec3(shader, names.position, light.position);
            this.#setVec3(shader, names.direction, light.direction);
            this.#setVec3(shader, names.color, light.color);
            this.#set1f(shader, names.intensity, light.intensity);
            this.#set1f(shader, names.range, light.range);
            this.#set1f(shader, names.inner, Math.cos(light.innerAngle));
            this.#set1f(shader, names.outer, Math.cos(light.outerAngle));
        }
    }

    /**
     * SC2-09: the mesh's own point and spot lights (LightAssigner, from its world bounding sphere),
     * uploaded as whole uniform arrays, each only when it differs from what the program holds.
     */
    #bindObjectLights(shader, mesh) {
        const sphere = this.renderQueue.WorldSphere(mesh, this.scratch.sphere);
        const assigned = this.lightAssigner.Assign(mesh, sphere[0], sphere[1], sphere[2], sphere[3]);
        let held = ObjectLightUploads.get(shader);
        if (!held) {
            ObjectLightUploads.set(shader, held = { pointCount: -1, spotCount: -1, arrays: [] });
            for (const [, , size] of OBJECT_LIGHT_ARRAYS) held.arrays.push(new Float32Array(size).fill(NaN));
        }
        if (held.pointCount !== assigned.pointCount) { held.pointCount = assigned.pointCount; this.#set1i(shader, "uPointLightCount", assigned.pointCount); }
        if (held.spotCount !== assigned.spotCount) { held.spotCount = assigned.spotCount; this.#set1i(shader, "uSpotLightCount", assigned.spotCount); }
        const gl = this.gl;
        for (let index = 0; index < OBJECT_LIGHT_ARRAYS.length; index++) {
            // MF-21: indexed reads (array destructuring runs the iterator protocol: two objects per
            // entry, per mesh, per frame).
            const entry = OBJECT_LIGHT_ARRAYS[index];
            const field = entry[0], uniform = entry[1], vector = entry[3];
            const values = assigned[field], last = held.arrays[index];
            let same = true;
            for (let k = 0; k < values.length; k++) if (values[k] !== last[k]) { same = false; break; }
            if (same) continue;
            last.set(values);
            // The whole array is written here: the per-slot values #bindLights remembered no longer hold.
            const elements = OBJECT_LIGHT_ELEMENTS[index];
            for (let k = 0; k < elements.length; k++) shader.ForgetUniformValue(elements[k]);
            if (vector) gl.uniform3fv(shader.GetUniform(uniform), values);
            else gl.uniform1fv(shader.GetUniform(uniform), values);
        }
    }

    /**
     * AAA-09: the GF_CONTACT_SHADOWS and GF_LOCAL_SHADOWS edits of a lit fragment (includes
     * expanded, #defines added), or null when its gfLighting() lacks the edit points.
     */
    #localShadowEdits(fragment, flags) {
        let out = fragment;
        if (flags & VARIANT.contact) out = ContactShadowLitFragment(out);
        if (out !== null && (flags & VARIANT.localShadows)) out = LocalShadowFragment(out);
        return out;
    }

    /** AAA-09: a stable id per light (the atlas layout key). */
    #localShadowId(light) {
        let id = this.#localShadowIds.get(light);
        if (!id) this.#localShadowIds.set(light, id = this.#localShadowNextId++);
        return id;
    }

    /**
     * AAA-09: whether a caster's depth can change while its world matrix stays: GPU / CPU skinning,
     * wind, foliage and grass, a ShaderMaterial's own vertex stage, per-instance LOD (it follows the
     * camera). A shadow tile it falls in is drawn every frame.
     */
    #casterAnimates(mesh) {
        const material = mesh.material;
        return Boolean(mesh.skin || mesh.lod || mesh.meshLod?.changed || mesh.grass || material?.wind || material?.isFoliageMaterial
            || (material?.type === "shader" && material.asset?.vertex));
    }

    /**
     * AAA-09: the local lights' shadows of this frame (see Light/LocalShadows.js). Picks the
     * `maxLights` most important lights with `castShadow` (or with `contactShadows` while contact
     * shadows are on) whose range touches the view, sizes and packs their tiles, draws the tiles
     * that are not still valid in the atlas, and fills the records the GF_LOCAL_SHADOWS programs read.
     * Returns null when no light gets a record.
     */
    #renderLocalShadows(settings, contact, scene, camera) {
        const start = performance.now();
        const frame = this.frame, stats = this.localShadowStats;
        stats.lights = stats.candidates = stats.views = stats.rendered = stats.cached = stats.casters = stats.texels = 0;
        stats.atlasSize = this.localShadowAtlas?.size ?? 0;
        const contactLights = Boolean(contact?.localLights);
        const candidates = frame.localShadowCandidates;
        if (this.localShadowLayout.length) this.localShadowLayout = [];
        for (const light of frame.allPoints) if (light.castShadow || (contactLights && light.contactShadows)) candidates.push(light);
        for (const light of frame.allSpots) if (light.castShadow || (contactLights && light.contactShadows)) candidates.push(light);
        if (!candidates.length) { stats.ms = performance.now() - start; return null; }

        const scratch = this.localShadowScratch ??= {
            planes: new Float64Array(24), clip: Mat4.create(), view: new Float64Array(16), projection: new Float64Array(16), matrix: Mat4.create(),
            list: [], casters: [], records: new Map(), contact: [], data: new Float32Array(MAX_LOCAL_SHADOWS * LOCAL_SHADOW_RECORD * 4), key: new Float64Array(14),
        };
        const planes = FrustumPlanes(Mat4.multiply(scratch.clip, camera.projectionMatrix, camera.viewMatrix), scratch.planes);
        const eye = camera.position ?? ORIGIN;
        const projection = camera.projectionMatrix, perspective = projection[11] !== 0;
        const halfHeight = (this.canvas.height || 1) * 0.5;
        // Every candidate in view, by priority (screen size × shadowPriority); ties keep scene order.
        const entries = frame.localShadowEntries;
        let used = 0;
        for (const light of candidates) {
            const priority = LocalShadowPriority(light, eye, planes);
            if (!(priority > 0)) continue;
            const entry = entries[used] ??= { light: null, priority: 0, pixels: 0, requested: 0, faces: 1, previous: 0, wanted: 0, size: 0, tiles: null, mapped: false, order: 0 };
            used++;
            const p = light.position ?? ORIGIN, range = Number(light.range) || 0;
            const distance = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
            entry.light = light; entry.priority = priority; entry.order = used;
            entry.mapped = Boolean(light.castShadow);
            entry.faces = light.type === "point" ? 6 : 1;
            entry.requested = Math.max(Number(light.shadowMapSize) || 512, 1);
            // Texels the light's range covers on screen (its diameter in pixels).
            entry.pixels = 2 * range * Math.abs(projection[5]) * halfHeight / (perspective ? Math.max(distance, range * 0.25, 1e-3) : 1);
            entry.previous = this.#localShadowStates.get(light)?.wanted ?? 0;
            entry.size = 0; entry.tiles = null;
        }
        stats.candidates = used;
        const ordered = entries.slice(0, used).sort((a, b) => b.priority - a.priority || a.order - b.order);
        if (ordered.length > settings.maxLights) ordered.length = settings.maxLights;
        const mapped = ordered.filter(entry => entry.mapped);
        stats.texels = mapped.length ? AllocateLocalShadows(mapped, settings) : 0;

        // Records: lights with a map first-come in priority order, contact-only lights after them.
        const records = scratch.records, data = scratch.data, contactList = scratch.contact;
        records.clear(); contactList.length = 0;
        data.fill(0);
        const layoutInfo = this.localShadowLayout = [];
        let layout = "";
        const placed = [];
        for (const entry of ordered) {
            const light = entry.light;
            const hasMap = entry.mapped && entry.size > 0;
            const hasContact = contactLights && light.contactShadows && contactList.length < CONTACT_MAX_LOCAL;
            if (!hasMap && !hasContact) continue;
            const index = records.size;
            records.set(light, index);
            const b = index * LOCAL_SHADOW_RECORD * 4;
            const range = Math.max(Number(light.range) || 0, 1e-3);
            const near = Math.min(Math.max(Number(light.shadowNear) || 0.1, 1e-3), range * 0.5);
            const pcss = light.shadowFilter === "pcss";
            data[b + 20] = Math.max(Number(light.shadowBias ?? 0.5) || 0, 0);
            data[b + 21] = Math.max(Number(light.shadowNormalBias ?? 0.5) || 0, 0);
            data[b + 22] = pcss ? Math.max(Number(light.shadowLightSize ?? 0.1) || 0, 0) : 0;
            data[b + 23] = Math.min(Math.max(Number(light.shadowStrength ?? 1), 0), 1);
            data[b + 24] = near; data[b + 25] = range;
            data[b + 26] = hasMap ? (light.type === "point" ? 1 : 0) : 2;
            if (hasContact) { contactList.push(light); data[b + 27] = contactList.length; }
            layoutInfo.push({ type: hasMap ? light.type : "contact", position: [...(light.position ?? ORIGIN)], priority: entry.priority, size: hasMap ? entry.size : 0,
                tiles: hasMap ? entry.tiles.map(tile => ({ x: tile.x, y: tile.y, size: tile.size })) : [], channel: hasContact ? contactList.length : 0 });
            if (hasMap) {
                placed.push(entry);
                const state = this.#localShadowStates.get(light);
                if (state) { state.size = entry.size; state.wanted = entry.wanted; }
                else this.#localShadowStates.set(light, { size: entry.size, wanted: entry.wanted, views: [] });
                for (let face = 0; face < entry.tiles.length; face++) {
                    const tile = entry.tiles[face];
                    layout += `${this.#localShadowId(light)}.${face}:${tile.x},${tile.y},${tile.size};`;
                }
            }
        }
        if (!records.size) { stats.ms = performance.now() - start; return null; }

        const result = this.localShadowFrame ??= { data, records, texture: null, contactLights: contactList };
        result.texture = null;
        if (placed.length) {
            const atlas = this.#getLocalShadowAtlas(settings.atlasSize);
            result.texture = atlas.texture;
            stats.atlasSize = atlas.size;
            // A different layout may have drawn over any tile: every tile is drawn again.
            const relayout = atlas.layout !== layout;
            atlas.layout = layout;
            this.#drawLocalShadowTiles(placed, scene, relayout, scratch);
        }
        stats.lights = records.size;
        stats.ms = performance.now() - start;
        return result;
    }

    /**
     * AAA-09: each placed light's views (one per tile): matrices and record rows; a tile is drawn
     * when its light, its place or its casters changed (or `shadowUpdate: "always"`).
     */
    #drawLocalShadowTiles(placed, scene, relayout, scratch) {
        const gl = this.gl, stats = this.localShadowStats, data = scratch.data, records = scratch.records;
        const casters = scratch.casters;
        casters.length = 0;
        for (const mesh of this.frame.objects) {
            if (mesh.castShadow === false) continue;
            const material = mesh.material;
            if (material?.type === "shader" && material.domain === "post") continue;
            casters.push(mesh);
        }
        let bound = false;
        for (const entry of placed) {
            const light = entry.light, state = this.#localShadowStates.get(light);
            const b = records.get(light) * LOCAL_SHADOW_RECORD * 4;
            const point = light.type === "point";
            const size = entry.size;
            const range = data[b + 25], near = data[b + 24];
            const p = light.position ?? ORIGIN;
            let tanHalf;
            if (point) {
                tanHalf = size / (size - 2 * CubeGuard(light.shadowFilter));
                data[b] = p[0]; data[b + 1] = p[1]; data[b + 2] = p[2];
                data[b + 4] = tanHalf; data[b + 5] = size; data[b + 6] = CubeGuard(light.shadowFilter) - 0.5;
                for (let face = 0; face < 6; face++) {
                    data[b + 8 + face * 2] = entry.tiles[face].x;
                    data[b + 9 + face * 2] = entry.tiles[face].y;
                }
            } else {
                // The cone (outer angle, at most ~80°) and a 2-texel margin.
                tanHalf = Math.tan(Math.min(Math.max(Number(light.outerAngle) || 0.5, 0.01), 1.4)) * (1 + 4 / size);
                data[b + 16] = entry.tiles[0].x; data[b + 17] = entry.tiles[0].y; data[b + 18] = size; data[b + 19] = tanHalf;
            }
            const always = light.shadowUpdate === "always";
            for (let face = 0; face < entry.tiles.length; face++) {
                stats.views++;
                const tile = entry.tiles[face];
                const view = state.views[face] ??= { valid: false, key: new Float64Array(14), casters: [], matrices: new Float32Array(0), versions: [] };
                const forward = point ? CUBE_FACES[face].forward : light.direction ?? [0, -1, 0];
                const up = point ? CUBE_FACES[face].up : SpotUp(forward);
                ShadowViewMatrix(scratch.view, p, forward, up);
                ShadowProjection(scratch.projection, tanHalf, near, range);
                const matrix = Mat4.multiply(scratch.matrix, scratch.projection, scratch.view);
                if (!point) data.set(matrix, b);
                const key = scratch.key;
                key[0] = p[0]; key[1] = p[1]; key[2] = p[2]; key[3] = forward[0]; key[4] = forward[1]; key[5] = forward[2];
                key[6] = range; key[7] = near; key[8] = tanHalf; key[9] = tile.x; key[10] = tile.y; key[11] = size; key[12] = face; key[13] = point ? 1 : 0;
                let same = view.valid && !relayout && !always;
                for (let i = 0; same && i < 14; i++) if (key[i] !== view.key[i]) same = false;
                const objects = this.shadowQueue.Build(casters, { projectionMatrix: scratch.projection, viewMatrix: scratch.view }, scratch.list);
                if (same && this.#localShadowCastersSame(view, objects)) { stats.cached++; continue; }
                if (!bound) {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, this.localShadowAtlas.framebuffer);
                    gl.colorMask(false, false, false, false);
                    gl.enable(gl.SCISSOR_TEST);
                    bound = true;
                }
                gl.viewport(tile.x, tile.y, size, size);
                gl.scissor(tile.x, tile.y, size, size);
                gl.clear(gl.DEPTH_BUFFER_BIT);
                const skipped = this.programPipeline.frame.skippedDraws;
                if (objects.length) this.#drawShadowCasters(scene, objects, matrix, scratch.projection, scratch.view);
                view.key.set(key);
                // A tile drawn while a caster's program was linking is drawn again next frame.
                view.valid = this.programPipeline.frame.skippedDraws === skipped;
                this.#keepLocalShadowCasters(view, objects);
                stats.rendered++;
                stats.casters += objects.length;
            }
        }
        if (bound) {
            gl.bindVertexArray(null);
            gl.disable(gl.SCISSOR_TEST);
            gl.colorMask(true, true, true, true);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, this.canvas.width || 1, this.canvas.height || 1);
        }
        scratch.list.length = 0;
    }

    /** AAA-09: whether a view's casters are the ones it was drawn with, unmoved and not animating. */
    #localShadowCastersSame(view, objects) {
        if (view.casters.length !== objects.length) return false;
        const model = this.scratch.model, matrices = view.matrices;
        for (let index = 0; index < objects.length; index++) {
            const mesh = objects[index];
            if (view.casters[index] !== mesh || this.#casterAnimates(mesh)) return false;
            if (view.versions[index * 2] !== (mesh.geometry?.version ?? 0) || view.versions[index * 2 + 1] !== (mesh.version ?? 0)) return false;
            const m = mesh.transform.GetMatrix(model);
            for (let k = 0; k < 16; k++) if (m[k] !== matrices[index * 16 + k]) return false;
        }
        return true;
    }

    /** AAA-09: what a view was drawn with (its casters, their world matrices and versions). */
    #keepLocalShadowCasters(view, objects) {
        const count = objects.length;
        if (view.matrices.length < count * 16) view.matrices = new Float32Array(count * 32);
        view.casters.length = count;
        view.versions.length = count * 2;
        const model = this.scratch.model;
        for (let index = 0; index < count; index++) {
            const mesh = objects[index];
            view.casters[index] = mesh;
            view.versions[index * 2] = mesh.geometry?.version ?? 0;
            view.versions[index * 2 + 1] = mesh.version ?? 0;
            view.matrices.set(mesh.transform.GetMatrix(model), index * 16);
        }
    }

    /** AAA-09: the local-shadow depth atlas (`size`², DEPTH_COMPONENT24, cleared to the far plane when made). */
    #getLocalShadowAtlas(size) {
        const gl = this.gl;
        let atlas = this.localShadowAtlas;
        if (atlas && atlas.size === size) return atlas;
        if (!atlas) {
            atlas = this.localShadowAtlas = { framebuffer: gl.createFramebuffer(), texture: null, size: 0, layout: "" };
            this.ownedFramebuffers.add(atlas.framebuffer);
        }
        if (atlas.texture) { gl.deleteTexture(atlas.texture); this.ownedTextures.delete(atlas.texture); }
        atlas.texture = gl.createTexture();
        this.ownedTextures.add(atlas.texture);
        gl.bindTexture(gl.TEXTURE_2D, atlas.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        SetTargetSampling(gl, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, atlas.framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, atlas.texture, 0);
        gl.drawBuffers([gl.NONE]);
        gl.readBuffer(gl.NONE);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        atlas.size = size;
        // Every light's tiles are gone with the old texture: an empty layout redraws them all.
        atlas.layout = "";
        const depthBytes = size * size * 4;
        this.#registerTarget("localShadowAtlas", { format: "none", depthFormat: "DEPTH_COMPONENT24", samples: 0, scale: 0, colorSpace: "data",
            width: size, height: size, colorBytes: 0, depthBytes, bytes: depthBytes });
        return atlas;
    }

    /**
     * #181: the cluster grid of a pass camera, built (and its texture uploaded) when the frame or the
     * camera's matrices changed since the last build: once per frame for the main view, again for a
     * planar reflection or probe face. The first build of a frame is its `stats.clusteredLighting`.
     */
    #ensureClusters(camera) {
        const settings = this.frame.clustered;
        const state = this.#clusters ??= { grid: new LightClusters(), texture: null, height: 0, frame: -1, builds: 0, main: null,
            key: new Float64Array(32), settings: "" };
        const view = camera.viewMatrix, projection = camera.projectionMatrix, key = state.key;
        const settingsKey = `${settings.gridX},${settings.gridY},${settings.gridZ},${settings.near},${settings.maxLights}`;
        let same = state.frame === this.frame.serial && state.settings === settingsKey;
        for (let i = 0; same && i < 16; i++) if (key[i] !== view[i] || key[16 + i] !== projection[i]) same = false;
        if (same) return state;
        for (let i = 0; i < 16; i++) { key[i] = view[i]; key[16 + i] = projection[i]; }
        const records = this.frame.localShadows?.records ?? null;
        const grid = state.grid.Build(camera, this.frame.localLights, settings, records ? light => records.get(light) ?? -1 : undefined);
        if (state.frame !== this.frame.serial) { state.builds = 0; state.main = { ...grid.stats }; }
        state.frame = this.frame.serial;
        state.settings = settingsKey;
        state.builds++;
        const gl = this.gl;
        if (!state.texture || state.height < grid.rows) {
            if (state.texture) { gl.deleteTexture(state.texture); this.ownedTextures.delete(state.texture); }
            state.height = Math.max(grid.data.length / (CLUSTER_TEXTURE_WIDTH * 4), grid.rows);
            state.texture = gl.createTexture();
            this.ownedTextures.add(state.texture);
            gl.activeTexture(gl.TEXTURE0 + CLUSTER_UNIT);
            gl.bindTexture(gl.TEXTURE_2D, state.texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, CLUSTER_TEXTURE_WIDTH, state.height, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, null);
            SetTargetSampling(gl, gl.NEAREST);
            const bytes = CLUSTER_TEXTURE_WIDTH * state.height * 16;
            this.#registerTarget("clusteredLights", { format: "RGBA32UI", samples: 0, scale: 0, colorSpace: "data", width: CLUSTER_TEXTURE_WIDTH, height: state.height, colorBytes: bytes, bytes });
        } else {
            gl.activeTexture(gl.TEXTURE0 + CLUSTER_UNIT);
            gl.bindTexture(gl.TEXTURE_2D, state.texture);
        }
        // Texture.Upload leaves UNPACK_FLIP_Y as its texture wanted it.
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CLUSTER_TEXTURE_WIDTH, grid.rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, grid.data, 0);
        return state;
    }

    /** #181: a GF_CLUSTERED program's cluster data and grid uniforms (once per program and pass). */
    #bindClusters(shader, camera) {
        const state = this.#ensureClusters(camera), grid = state.grid, gl = this.gl;
        this.#bindTextureObject(shader, CLUSTER_UNIT, "uClusterData", state.texture);
        this.#setMatrix(shader, "uClusterViewProjection", grid.viewProjection);
        this.#setVec4(shader, "uClusterDepth", grid.depthRow);
        gl.uniform4iv(shader.GetUniform("uClusterGrid"), grid.grid);
        gl.uniform2iv(shader.GetUniform("uClusterStart"), grid.start);
        gl.uniform2fv(shader.GetUniform("uClusterSlice"), grid.slice);
    }

    /** AAA-09: a GF_LOCAL_SHADOWS program's atlas and records (once per program and pass). */
    #bindLocalShadows(shader) {
        const shadows = this.frame.localShadows;
        this.#bindTextureObject(shader, LOCAL_SHADOW_UNIT, "uLocalShadowAtlas", shadows.texture ?? this.whiteTexture);
        this.gl.uniform4fv(shader.GetUniform("uLocalShadowData"), shadows.data);
        // MF-29: the filters' tap count, a uniform so the compiler keeps their loops as loops.
        this.#set1i(shader, "uLocalShadowTaps", LOCAL_SHADOW_TAPS);
    }

    /**
     * AAA-09: the record of each point / spot slot a mesh is lit by (its own lights with the
     * per-object selection, else the frame's), uploaded only when it differs from what the program holds.
     */
    #bindLocalShadowSlots(shader, mesh) {
        const shadows = this.frame.localShadows;
        const slots = this.localShadowSlots ??= { points: new Int32Array(MAX_POINT_LIGHTS), spots: new Int32Array(MAX_SPOT_LIGHTS) };
        const assigned = this.frame.perObject ? this.lightAssigner.Get(mesh) : null;
        const points = assigned ? assigned.points : this.frame.points, spots = assigned ? assigned.spots : this.frame.spots;
        const pointCount = assigned ? assigned.pointCount : points.length, spotCount = assigned ? assigned.spotCount : spots.length;
        for (let slot = 0; slot < MAX_POINT_LIGHTS; slot++) slots.points[slot] = slot < pointCount ? shadows.records.get(points[slot]) ?? -1 : -1;
        for (let slot = 0; slot < MAX_SPOT_LIGHTS; slot++) slots.spots[slot] = slot < spotCount ? shadows.records.get(spots[slot]) ?? -1 : -1;
        let held = LocalShadowSlotUploads.get(shader);
        if (!held) LocalShadowSlotUploads.set(shader, held = { points: new Int32Array(MAX_POINT_LIGHTS).fill(-2), spots: new Int32Array(MAX_SPOT_LIGHTS).fill(-2) });
        const gl = this.gl;
        if (!SameInts(held.points, slots.points)) { held.points.set(slots.points); gl.uniform1iv(shader.GetUniform("uLocalShadowPoint"), slots.points); }
        if (!SameInts(held.spots, slots.spots)) { held.spots.set(slots.spots); gl.uniform1iv(shader.GetUniform("uLocalShadowSpot"), slots.spots); }
    }

    /** AAA-09: the contact-shadow targets: the full-resolution depth pre-pass and the RGBA8 mask. */
    #getContactTargets(width, height) {
        const gl = this.gl;
        let target = this.contactTarget;
        if (!target) {
            target = this.contactTarget = { width: 0, height: 0, prepass: gl.createFramebuffer(), depth: gl.createTexture(), framebuffer: gl.createFramebuffer(), mask: gl.createTexture() };
            for (const framebuffer of [target.prepass, target.framebuffer]) this.ownedFramebuffers.add(framebuffer);
            for (const texture of [target.depth, target.mask]) this.ownedTextures.add(texture);
        }
        if (target.width === width && target.height === height) return target;
        gl.bindTexture(gl.TEXTURE_2D, target.depth);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, width, height, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
        SetTargetSampling(gl, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.prepass);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, target.depth, 0);
        gl.drawBuffers([gl.NONE]);
        gl.readBuffer(gl.NONE);
        gl.bindTexture(gl.TEXTURE_2D, target.mask);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        SetTargetSampling(gl, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.mask, 0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Object.assign(target, { width, height });
        const colorBytes = width * height * 4, depthBytes = width * height * 4;
        this.#registerTarget("contactShadows", { format: "RGBA8", depthFormat: "DEPTH_COMPONENT32F", samples: 0, scale: 1, colorSpace: "data",
            width, height, colorBytes, depthBytes, bytes: colorBytes + depthBytes });
        return target;
    }

    /**
     * AAA-09: the contact-shadow mask of the main view, before its colour pass: a depth pre-pass of
     * the opaque meshes (the shadow casters' depth programs, with the main camera and its jitter),
     * then the march (see Post/ContactShadows.js). Returns `{ mask }`, or null when nothing was drawn.
     */
    #drawContactShadows(contact, scene, camera, objects) {
        const gl = this.gl;
        const width = this.canvas.width || 1, height = this.canvas.height || 1;
        const steps = Math.round(contact.steps);
        const program = this.#effectProgram(`contact:${steps}`, ContactShadowFragment(steps), "ContactShadows", "contact");
        if (!program || !this.programPipeline.Ready(program)) return null;
        const scratch = this.contactScratch ??= { inverse: Mat4.create(), matrix: Mat4.create(), casters: [], sun: new Float32Array(4), lights: new Float32Array(CONTACT_MAX_LOCAL * 4) };
        if (!Mat4.invert(scratch.inverse, camera.projectionMatrix)) return null;
        const target = this.#getContactTargets(width, height);
        const casters = scratch.casters;
        casters.length = 0;
        const opaqueCount = this.renderQueue.opaqueCount;
        for (let index = 0; index < opaqueCount; index++) {
            const mesh = objects[index], material = mesh.material ?? {};
            if (material.type === "celestial" || (material.type === "shader" && material.domain === "post") || material.asset?.render.depthWrite === false) continue;
            casters.push(mesh);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.prepass);
        gl.viewport(0, 0, width, height);
        gl.colorMask(false, false, false, false);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        this.passSerial = ++PassSerial;
        if (casters.length) this.#drawShadowCasters(scene, casters, Mat4.multiply(scratch.matrix, camera.projectionMatrix, camera.viewMatrix), camera.projectionMatrix, camera.viewMatrix);
        gl.bindVertexArray(null);
        gl.colorMask(true, true, true, true);

        // The mask: r the directional light, g / b / a the local lights the records gave a channel.
        const view = camera.viewMatrix;
        const sun = scratch.sun, lights = scratch.lights;
        const directional = this.frame.directional;
        sun.fill(0);
        if (directional && directional.contactShadows !== false) {
            const d = directional.direction ?? DOWN;
            const x = -(view[0] * d[0] + view[4] * d[1] + view[8] * d[2]), y = -(view[1] * d[0] + view[5] * d[1] + view[9] * d[2]), z = -(view[2] * d[0] + view[6] * d[1] + view[10] * d[2]);
            const length = Math.hypot(x, y, z) || 1;
            sun[0] = x / length; sun[1] = y / length; sun[2] = z / length; sun[3] = 1;
        }
        lights.fill(0);
        const local = this.frame.localShadows?.contactLights ?? [];
        for (let i = 0; i < Math.min(local.length, CONTACT_MAX_LOCAL); i++) {
            const p = local[i].position ?? ORIGIN;
            for (let r = 0; r < 3; r++) lights[i * 4 + r] = view[r] * p[0] + view[4 + r] * p[1] + view[8 + r] * p[2] + view[12 + r];
            lights[i * 4 + 3] = Math.max(Number(local[i].range) || 0, 0);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.bindVertexArray(this.emptyVertexArray);
        program.Use();
        this.#bindTextureObject(program, 0, "uDepth", target.depth);
        this.#setMatrix(program, "uProjection", camera.projectionMatrix);
        this.#setMatrix(program, "uInverseProjection", scratch.inverse);
        gl.uniform4f(program.GetUniform("uContact"), contact.length, contact.thickness, contact.intensity, contact.maxDistance);
        this.#setVec4(program, "uContactSun", sun);
        gl.uniform4fv(program.GetUniform("uContactLights"), lights);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (this.profiler) this.#countFullScreen("contact");
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindVertexArray(null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const stats = this.contactStats;
        stats.drawn = 1; stats.casters = casters.length; stats.lights = Math.min(local.length, CONTACT_MAX_LOCAL);
        return target;
    }

    #renderShadowPass(scene, camera, visible) {
        const light = this.frame.shadowLight;
        const result = this.shadowResult;
        Mat4.identity(this.lightViewProjection);
        result.light = light; result.texture = null; result.matrix = this.lightViewProjection;
        result.casters = 0; result.culled = 0; result.array = false; result.ext = null;
        this.shadowFit.fitted = false;
        this.shadowFit.texels = 0;
        this.frame.shadowFlags = 0;
        this.shadowCascades.count = 0;

        if (!light) return result;
        const cascades = ShadowCascadeCount(light);
        if (cascades > 1) return this.#renderShadowCascades(scene, camera, light, cascades, result);

        const shadow = this.#getShadowState(light);
        const { matrix, view, cull, scissor } = this.#calculateDirectionalLightMatrix(light, camera, visible, shadow.size);
        const gl = this.gl;
        // Only casters inside the light's orthographic box can shade the visible area.
        const casters = this.frame.casters;
        casters.length = 0;
        for (const mesh of this.frame.objects) if (mesh.castShadow !== false) casters.push(mesh);
        const objects = this.shadowQueue.Build(casters, { projectionMatrix: cull, viewMatrix: view }, this.frame.shadowCasters);

        gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.framebuffer);
        gl.viewport(0, 0, shadow.size, shadow.size);
        gl.colorMask(false, false, false, false);
        // The whole map is cleared (texels outside the visible part read as lit), then only the
        // visible part is rasterized.
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(scissor[0], scissor[1], scissor[2], scissor[3]);

        this.#cutoutTarget = this.#cutoutUniform[0] = shadow.size / 2;
        this.#drawShadowCasters(scene, objects, matrix, cull, view);
        this.#cutoutTarget = 0;

        gl.bindVertexArray(null);
        gl.disable(gl.SCISSOR_TEST);
        gl.colorMask(true, true, true, true);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        result.texture = shadow.depthTexture;
        result.casters = objects.length;
        result.culled = this.shadowQueue.culled;
        const filterFlag = SHADOW_FILTER_FLAGS[light.shadowFilter] ?? 0;
        if (filterFlag) {
            // G5 on the single fitted map: its box is `shadowDistance * 1.44` wide and
            // `shadowDistance * 3` deep (see #calculateDirectionalLightMatrix).
            const distance = light.shadowDistance ?? 16;
            result.ext = this.#shadowExt(light, 1, shadow.size);
            const ext = result.ext;
            ext.matrices.set(CLIP_TO_TEXTURE);
            this.#setCascadeScale(ext, 0, light, shadow.size, 1 / (2 * distance * 0.72), 1 / (distance * 3));
            this.frame.shadowFlags = filterFlag;
        }
        return result;
    }

    /**
     * The depth draws of one shadow map (or cascade): the casters in draw order with the light's
     * view-projection `matrix` (`cull` x `view` bounds the instance culling).
     */
    #drawShadowCasters(scene, objects, matrix, cull, view) {
        const gl = this.gl;
        this.shadowShader.Use();
        this.#setMatrix(this.shadowShader, "uLightViewProjection", matrix);

        const identity = this.scratch.identity;
        let shadowPlanes = null;
        for (const mesh of objects) {
            const material = mesh.material;
            if (material?.type === "shader" && material.domain === "post") continue;
            // A ShaderMaterial with its own vertex stage casts its displaced shape: that stage runs
            // with view = identity and projection = the light's view-projection.
            const geometryData = material?.type === "shader" && material.asset.vertex ? this.#meshGeometry(mesh) : mesh.geometry;
            const variant = this.#meshVariant(mesh, geometryData);
            // AAA-04: foliage casts through the standard vertex stage (its wind and grass LOD) and its cut-out.
            const clip = variant & VARIANT.foliage ? this.#cutoutClip(mesh, material, variant) : null;
            // The clipped program draws once linked; until then (or if it fails) the plain one does.
            const clipProgram = clip ? this.#foliageDepthProgram(variant & FOLIAGE_DEPTH_FLAGS, true) : null;
            const clipped = Boolean(clipProgram?.ready);
            const foliage = variant & VARIANT.foliage ? (clipped ? clipProgram : this.#foliageDepthProgram(variant & FOLIAGE_DEPTH_FLAGS)) : null;
            const flags = foliage ? variant & FOLIAGE_DEPTH_FLAGS : variant & SHADOW_FLAGS;
            const custom = material?.type === "shader" && material.asset.vertex ? this.#getMaterialProgram(material.asset, "shadow", flags & DEFORM_FLAGS) : null;
            const program = foliage ?? custom ?? this.#variantOf("shadow", this.shadowShader, flags);
            // Phase 1 (MF-01): a caster whose program is still linking is skipped (counted), not waited for.
            if (!program.ready && !this.programPipeline.Settle(program)) continue;
            const geometry = this.#getGeometryState(geometryData);
            const model = mesh.transform.GetMatrix(this.scratch.model);
            program.Use();
            this.#setMatrix(program, "uModel", model);
            if (flags & VARIANT.skinned) this.#bindSkin(program, mesh.skin);
            if (foliage) {
                this.#setMatrix(program, "uNormalMatrix", this.#normalMatrix(model));
                this.#setMatrix(program, "uView", identity);
                this.#setMatrix(program, "uProjection", matrix);
                this.#setMatrix(program, "uLightViewProjection", matrix);
                this.#bindWindForce(program, scene);
                if (flags & VARIANT.grass) this.#bindGrassCamera(program);
                this.#bindFoliage(program, material, mesh, flags, false);
                if (flags & VARIANT.alphaTest) this.#bindAlphaCutout(program, material);
                if (clipped) this.#setVec4(program, "uCutout", this.#cutoutUniform);
            } else if (custom) {
                const normalMatrix = this.scratch.normal;
                if (Mat4.invert(normalMatrix, model)) Mat4.transpose(normalMatrix, normalMatrix);
                else Mat4.identity(normalMatrix);
                this.#setMatrix(program, "uNormalMatrix", normalMatrix);
                this.#setMatrix(program, "uView", identity);
                this.#setMatrix(program, "uProjection", matrix);
                this.#setMatrix(program, "uLightViewProjection", matrix);
                this.#bindShaderProperties(program, material, PROPERTY_UNITS);
            } else {
                this.#setMatrix(program, "uLightViewProjection", matrix);
                if (flags & VARIANT.wind) {
                    this.#bindWindForce(program, scene);
                    this.#setVec4(program, "uWindSway", this.#windSway(material.wind));
                }
            }
            let copies = mesh.isInstancedMesh ? mesh.count : 0;
            const packs = mesh.isInstancedMesh && (mesh.cullInstances || mesh.lod);
            if (packs) {
                // The light's cull box, as planes (once per frame, for the first caster that needs them).
                if (mesh.cullInstances && !shadowPlanes) shadowPlanes = FrustumPlanes(Mat4.multiply(this.scratch.instanceClip, cull, view), this.instancePlanes.shadow);
                copies = this.#packInstances(mesh, geometry, model, mesh.cullInstances ? shadowPlanes : null);
                if (!copies) continue;
            }
            const vao = mesh.isInstancedMesh ? this.#getInstanceState(mesh, geometry, packs).vao : geometry.vao;
            gl.bindVertexArray(vao);
            if (clipped) this.#bindCutoutClip(clip, true);
            if (foliage && material.twoSided) gl.disable(gl.CULL_FACE);
            this.#drawGeometry(geometry, mesh, copies);
            if (foliage && material.twoSided) gl.enable(gl.CULL_FACE);
            if (clipped) this.#bindCutoutClip(clip, false);
        }
    }

    /** MF-04/MF-09: uCutout of the clipped foliage casters (x half the shadow map's size, y the fitted window, z 1). */
    #cutoutUniform = new Float32Array([0, CLIP_WINDOW, 1, 0]);
    /** MF-04/MF-09: half the size of the orthographic shadow map being drawn (0: no clipping in this pass). */
    #cutoutTarget = 0;
    /** MF-04/MF-09: per geometry, its clip fit and buffer for this context. */
    #cutoutFits = new WeakMap();

    /**
     * MF-04/MF-09: WEBGL_clip_cull_distance with 8 planes, looked up once (null without it: cut-out
     * shadow casters draw unclipped, logged once). Setting it to null draws them unclipped.
     * @type {any}
     */
    clipDistance = undefined;

    /** MF-04/MF-09: clip fits made by this renderer (`fits`, ms spent) and taken from the shared cache (`cached`). */
    cutoutClipStats = { fits: 0, cached: 0, ms: 0, fitted: 0 };

    /** The cut-out fit key of a foliage caster, or null when it cannot be clipped. */
    #cutoutKey(mesh, material) {
        if (!material?.isFoliageMaterial || !(material.alphaTest > 0) || mesh.grass || mesh.skin || !mesh.geometry) return null;
        const texture = this.#resolveTexture(material.albedoMap);
        if (!texture?.ready || !texture.Context(this.gl).texture) return null;
        const alphaScale = (material.albedoColor ?? WHITE4)[3];
        const uvScale = material.uvScale ?? UNIT_UV;
        return { texture, key: `${material.alphaTest}/${alphaScale}/${uvScale[0]},${uvScale[1]}/${texture.version}/${texture.wrapS ?? 0}/${texture.wrapT ?? 0}`, alphaScale, uvScale };
    }

    /**
     * MF-04/MF-09: the clip-plane fit of a cut-out foliage caster in an orthographic shadow pass
     * (see CutoutClip.js), or null: draw it unclipped. Fits are made before the shadow pass
     * (#prepareCutoutClips), never here.
     */
    #cutoutClip(mesh, material, variant) {
        if (!this.#cutoutTarget || !this.clipDistance || !(variant & VARIANT.alphaTest)) return null;
        const fit = this.#cutoutFits.get(mesh.geometry);
        return fit?.buffer && fit.materials.has(material) ? fit : null;
    }

    /**
     * MF-04/MF-09: fits the cut-out foliage casters of the frame that have none yet (each geometry
     * once per texture; a fit made by any renderer is shared through CutoutFitCache, so a Play /
     * Stop or a second view does not fit again). A texture still loading is fitted on a later
     * frame; until then the caster draws unclipped. The loading screen holds the reveal until
     * textures are loaded, so the fits happen under it.
     */
    #prepareCutoutClips(objects) {
        const gl = this.gl;
        if (this.clipDistance === null) return;
        for (const mesh of objects) {
            if (mesh.castShadow === false) continue;
            const material = mesh.material;
            if (!material?.isFoliageMaterial || !(material.alphaTest > 0)) continue;
            if (this.clipDistance === undefined) {
                // Looked up with the first cut-out caster (a scene without one makes no call).
                const ext = gl.getExtension("WEBGL_clip_cull_distance");
                this.clipDistance = ext && Number(gl.getParameter(ext.MAX_CLIP_DISTANCES_WEBGL)) >= 8 ? ext : null;
                if (!this.clipDistance) {
                    console.info("Render3D: WEBGL_clip_cull_distance (8 planes) is not available; cut-out shadow casters draw unclipped.");
                    return;
                }
            }
            if (!this.clipDistance) return;
            const known = this.#cutoutFits.get(mesh.geometry);
            if (known?.materials.has(material)) continue;
            const info = this.#cutoutKey(mesh, material);
            if (!info) continue;
            if (known) {
                // One fit per geometry: a material with another texture or cut-out keeps its casters unclipped.
                if (known.key === info.key && known.texture === info.texture) known.materials.add(material);
                continue;
            }
            const fit = { materials: new Set([material]), texture: info.texture, key: info.key, buffer: null };
            this.#cutoutFits.set(mesh.geometry, fit);
            const start = performance.now();
            const result = this.#fitCutout(mesh.geometry, material, info);
            if (!result) continue;
            fit.buffer = gl.createBuffer();
            this.ownedBuffers.add(fit.buffer);
            gl.bindBuffer(gl.ARRAY_BUFFER, fit.buffer);
            gl.bufferData(gl.ARRAY_BUFFER, result.data, gl.STATIC_DRAW);
            this.cutoutClipStats.ms += performance.now() - start;
            this.cutoutClipStats.fitted++;
        }
    }

    /** The shared fit of `geometry` under a cut-out texture (CutoutFitCache), made on a miss. */
    #fitCutout(geometry, material, { texture, alphaScale, uvScale }) {
        const colors = geometry.colors;
        if (colors) for (let i = 0; i < colors.length; i++) if (!(colors[i] <= 1)) return null;
        if (!(alphaScale > 0)) return null;
        const gl = this.gl;
        const wrap = value => value === gl.CLAMP_TO_EDGE ? "clamp" : value === gl.MIRRORED_REPEAT ? "mirror" : "repeat";
        const alpha = CutoutFitCache.Alpha(texture, () => this.#textureAlpha(texture));
        if (!alpha) return null;
        const options = { uvScale, wrapS: wrap(texture.wrapS), wrapT: wrap(texture.wrapT) };
        const limit = Math.min(material.alphaTest / alphaScale, 1);
        return CutoutFitCache.Fit(geometry, alpha, limit, options, made => { if (made) this.cutoutClipStats.fits++; else this.cutoutClipStats.cached++; });
    }

    /** Level 0 alpha of a 2D texture as the GPU holds it (rows as uploaded), or null. */
    #textureAlpha(texture) {
        const gl = this.gl;
        const [width, height] = texture.size ?? [0, 0];
        if (!(width > 0 && height > 0)) return null;
        const framebuffer = gl.createFramebuffer();
        const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.Context(gl).texture, 0);
        let entry = null;
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
            const pixels = new Uint8Array(width * height * 4);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            const data = new Uint8Array(width * height);
            for (let i = 0; i < data.length; i++) data[i] = pixels[4 * i + 3];
            entry = { width, height, data };
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
        gl.deleteFramebuffer(framebuffer);
        return entry;
    }

    /**
     * Turns a fit's clip planes and attributes on or off around a draw. Locations 12-15 are shared
     * with the TAA velocity pass (VELOCITY_ATTRIBUTE, set per draw in the same vertex arrays), so
     * they are set for every draw and disabled after it.
     */
    #bindCutoutClip(fit, on) {
        const gl = this.gl, ext = this.clipDistance;
        if (on) gl.bindBuffer(gl.ARRAY_BUFFER, fit.buffer);
        for (let slot = 0; slot < 4; slot++) {
            const location = VELOCITY_ATTRIBUTE + slot;
            if (!on) { gl.disableVertexAttribArray(location); continue; }
            gl.enableVertexAttribArray(location);
            gl.vertexAttribPointer(location, 4, gl.FLOAT, false, CLIP_FLOATS * 4, slot * 16);
            gl.vertexAttribDivisor(location, 0);
        }
        for (let plane = 0; plane < 8; plane++) on ? gl.enable(ext.CLIP_DISTANCE0_WEBGL + plane) : gl.disable(ext.CLIP_DISTANCE0_WEBGL + plane);
    }

    /** The alpha cut-out uniforms of the depth-only programs (G7 normal pre-pass, foliage shadows). */
    #bindAlphaCutout(program, material) {
        this.#set1f(program, "uAlphaTest", material.alphaTest);
        this.#setVec4(program, "uAlbedoColor", material.albedoColor ?? WHITE4);
        this.#setVec2(program, "uUvScale", material.uvScale ?? UNIT_UV);
        this.#bindTexture(program, 0, "uAlbedoMap", "uHasAlbedoMap", material.albedoMap, this.whiteTexture);
    }

    /** The G4/G5 uniform block of the frame (reused), for `count` cascades of `size` texels. */
    #shadowExt(light, count, size) {
        const ext = this.shadowExtState;
        ext.count = count;
        ext.size = size;
        ext.blend = Math.min(Math.max(Number(light.shadowCascadeBlend ?? 0.1) || 0, 0), 0.5);
        ext.radius = Math.max(Number(light.shadowRadius ?? 1.5) || 0, 0);
        ext.lightTan = Math.tan(Math.min(Math.max(Number(light.shadowLightAngle ?? 0.02) || 0, 0), 1) / 2);
        ext.ends.fill(Infinity);
        return ext;
    }

    /**
     * One cascade's scale row: texture units per world unit across (s) and along (a) the light, one
     * texel, and `shadowBias` as a depth bias of the same size in texels as on the original map
     * (a box `shadowDistance * 1.44` wide and `* 3` deep), so the bias keeps its meaning.
     */
    #setCascadeScale(ext, cascade, light, size, across, along) {
        const distance = light.shadowDistance ?? 16;
        const bias = light.shadowBias ?? 0.0012;
        const reference = (distance * 1.44 / size) / (distance * 3);
        ext.scales[cascade * 4] = across;
        ext.scales[cascade * 4 + 1] = along;
        ext.scales[cascade * 4 + 2] = 1 / size;
        ext.scales[cascade * 4 + 3] = bias * ((1 / (across * size)) * along) / reference;
    }

    /**
     * The G4 / G5 variant's uniforms (uCascade*, uSoftShadow*): declared by gf_shadow, not by
     * gf_lights, whose light interface (and the default programs) stay as they were.
     */
    #bindShadowFilter(shader, ext) {
        const gl = this.gl;
        this.#set1i(shader, "uCascadeCount", ext.count);
        gl.uniformMatrix4fv(shader.GetUniform("uCascadeMaps"), false, ext.matrices);
        gl.uniform4fv(shader.GetUniform("uCascadeScale"), ext.scales);
        this.#setVec4(shader, "uCascadeEnd", ext.ends);
        this.#setVec4(shader, "uCascadeViewDepth", ext.viewDepth);
        this.#set1f(shader, "uCascadeBlend", ext.blend);
        this.#set1f(shader, "uSoftShadowRadius", ext.radius);
        this.#set1f(shader, "uSoftShadowLightTan", ext.lightTan);
        this.#setVec4(shader, "uCascadeTaps", ext.taps);
    }

    /**
     * G4: cascaded shadow maps. The view depth from the camera's near plane to `shadowDistance` is
     * split (`shadowCascadeSplit` lambda between uniform and logarithmic) into `count` slices; each
     * cascade is a light-space orthographic box around its slice's bounding sphere, so its size does
     * not change as the camera turns or moves, with its origin snapped to whole texels (no shimmer).
     * Every cascade is one layer (`shadowMapSize`²) of a DEPTH_COMPONENT24 texture array, drawn with
     * the casters its box touches. The box reaches `shadowDistance` towards the light for casters
     * outside the view.
     */
    #renderShadowCascades(scene, camera, light, count, result) {
        const gl = this.gl;
        const state = this.#getCascadeState(light, count);
        const size = state.size;
        const ext = this.#shadowExt(light, count, size);
        const info = this.shadowCascades;
        const scratch = this.scratch;
        const view = scratch.lightView;
        const direction = light.direction ?? DOWN;
        Mat4.lookAt(view, ORIGIN, direction, Math.abs(direction[1]) > 0.92 ? AXIS_Z : AXIS_Y);

        // The camera's eye, forward axis and frustum half-extents (per unit of depth in perspective).
        // Each slice's bounding sphere is computed from these alone, so its radius does not change
        // as the camera moves or turns (no float noise from transformed corners).
        const near = camera.near ?? 0.1, far = camera.far ?? 1000;
        const v = camera.viewMatrix, projection0 = camera.projectionMatrix;
        const perspective = projection0[11] !== 0;
        const tanX = 1 / projection0[0], tanY = 1 / projection0[5];
        const fx = -v[2], fy = -v[6], fz = -v[10];
        const ex = -(v[0] * v[12] + v[1] * v[13] + v[2] * v[14]);
        const ey = -(v[4] * v[12] + v[5] * v[13] + v[6] * v[14]);
        const ez = -(v[8] * v[12] + v[9] * v[13] + v[10] * v[14]);
        const distance = Math.max(light.shadowDistance ?? 16, near * 2);
        const end = Math.min(distance, far);
        const lambda = Math.min(Math.max(Number(light.shadowCascadeSplit ?? 0.75) || 0, 0), 1);
        // "visible": the split range is the view depth the visible meshes cover (in 1/8 octave steps,
        // so it only moves when that range changes by more than ~9%).
        const visibleFit = light.shadowCascadeFit === "visible";
        let rangeNear = near, rangeFar = end;
        info.fit = visibleFit ? "visible" : "sphere";
        info.visibleDepth[0] = info.visibleDepth[1] = 0;
        if (visibleFit) {
            const range = this.renderQueue.DepthRange(this.frame.drawn, camera, near, end, scratch.depthRange);
            if (range.count) {
                info.visibleDepth[0] = range.near; info.visibleDepth[1] = range.far;
                rangeNear = Math.min(Math.max(OctaveStep(range.near, Math.floor), near), end);
                rangeFar = Math.min(Math.max(OctaveStep(range.far, Math.ceil), rangeNear * 1.25), end);
                if (!(rangeFar > rangeNear)) { rangeNear = near; rangeFar = end; }
            }
        }
        const splits = info.splits;
        splits.length = count + 1;
        splits[0] = rangeNear;
        for (let index = 1; index <= count; index++) {
            const t = index / count;
            splits[index] = lambda * rangeNear * Math.pow(rangeFar / rangeNear, t) + (1 - lambda) * (rangeNear + (rangeFar - rangeNear) * t);
        }
        splits[count] = rangeFar;
        const visible = this.renderQueue.visibleBounds;
        // Light-space margin of a fitted cascade, in texels: the filter's reach.
        const filter = light.shadowFilter;
        const margin = filter === "pcss" ? 34 : filter === "poisson" ? Math.ceil(Math.max(Number(light.shadowRadius ?? 1.5) || 0, 0)) + 2 : SHADOW_MARGIN_TEXELS;

        const casters = this.frame.casters;
        casters.length = 0;
        for (const mesh of this.frame.objects) if (mesh.castShadow !== false) casters.push(mesh);
        gl.colorMask(false, false, false, false);
        gl.viewport(0, 0, size, size);
        const matrices = this.cascadeMatrices;
        let drawn = 0, culled = 0;
        for (let cascade = 0; cascade < count; cascade++) {
            // The slice's bounding sphere: centred on the view axis halfway through the slice, out to
            // its farthest corner.
            const d0 = splits[cascade], d1 = splits[cascade + 1], mid = (d0 + d1) / 2;
            const s0 = perspective ? d0 : 1, s1 = perspective ? d1 : 1;
            const reach = Math.max(Math.hypot(s0 * tanX, s0 * tanY, d0 - mid), Math.hypot(s1 * tanX, s1 * tanY, d1 - mid));
            const radius = Math.ceil(reach * 64) / 64;
            const cx = ex + fx * mid, cy = ey + fy * mid, cz = ez + fz * mid;
            const lx = view[0] * cx + view[4] * cy + view[8] * cz;
            const ly = view[1] * cx + view[5] * cy + view[9] * cz;
            const lz = view[2] * cx + view[6] * cy + view[10] * cz;
            let full = 2 * radius, texel = full / size;
            let left = Math.floor((lx - radius) / texel) * texel;
            let bottom = Math.floor((ly - radius) / texel) * texel;
            if (visibleFit) {
                // The visible part of the slice (from where the previous cascade starts blending into
                // this one), in light space: a square box around it, in steps of 1/64 of the sphere's
                // (whole texels of a size that only changes with the view's direction or the visible
                // bounds), never larger than the sphere's box. Its origin snaps to whole texels.
                const from = cascade > 0 ? d0 - (d0 - splits[cascade - 1]) * ext.blend : d0;
                const rect = this.#sliceShadowRect(camera, from, d1, visible, view);
                if (rect) {
                    const step = full / 64;
                    const needed = Math.max(rect[1] - rect[0], rect[3] - rect[2]) * size / Math.max(size - 2 * margin, 1);
                    const fitted = Math.ceil(needed / step) * step;
                    if (fitted < full) {
                        full = fitted; texel = full / size;
                        left = Math.floor(((rect[0] + rect[1]) / 2 - full / 2) / texel) * texel;
                        bottom = Math.floor(((rect[2] + rect[3]) / 2 - full / 2) / texel) * texel;
                    }
                }
            }
            const depth = full + distance + 2 * texel;
            const zNear = Math.floor((-lz - radius - distance) / texel) * texel;
            const projection = matrices.projection[cascade];
            Mat4.orthographic(projection, left, left + full, bottom, bottom + full, zNear, zNear + depth);
            const matrix = Mat4.multiply(matrices.viewProjection[cascade], projection, view);
            info.radius[cascade] = radius;
            info.texelWorld[cascade] = texel;
            ext.ends[cascade] = d1;
            this.#setCascadeScale(ext, cascade, light, size, 1 / full, 1 / depth);

            const objects = this.shadowQueue.Build(casters, { projectionMatrix: projection, viewMatrix: view }, this.frame.shadowCasters);
            gl.bindFramebuffer(gl.FRAMEBUFFER, state.framebuffers[cascade]);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            this.#cutoutTarget = this.#cutoutUniform[0] = size / 2;
            this.#drawShadowCasters(scene, objects, matrix, projection, view);
            this.#cutoutTarget = 0;
            drawn += objects.length;
            culled += this.shadowQueue.culled;
        }
        gl.bindVertexArray(null);
        gl.colorMask(true, true, true, true);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        // Every cascade as an affine map of the clip position under cascade 0 (what vShadowCoord
        // holds), and the camera's view depth from it, in double precision.
        const first = matrices.viewProjection[0];
        Mat4.copy(this.lightViewProjection, first);
        const back = Mat4.invert(matrices.inverse, first);
        for (let cascade = 0; cascade < count; cascade++) {
            Mat4.multiply(matrices.relative, matrices.viewProjection[cascade], back);
            Mat4.multiply(matrices.relative, CLIP_TO_TEXTURE, matrices.relative);
            ext.matrices.set(matrices.relative, cascade * 16);
        }
        Mat4.multiply(matrices.relative, camera.viewMatrix, back);
        const row = matrices.relative;
        ext.viewDepth[0] = -row[2]; ext.viewDepth[1] = -row[6]; ext.viewDepth[2] = -row[10]; ext.viewDepth[3] = -row[14];

        info.count = count;
        info.size = size;
        info.bytes = state.bytes;
        result.texture = state.depthTexture;
        result.array = true;
        result.matrix = this.lightViewProjection;
        result.casters = drawn;
        result.culled = culled;
        result.ext = ext;
        this.frame.shadowFlags = VARIANT.shadowCsm | (SHADOW_FILTER_FLAGS[light.shadowFilter] ?? 0);
        return result;
    }

    /** The cascades' DEPTH_COMPONENT24 texture array and one framebuffer per layer (per light). */
    #getCascadeState(light, count) {
        const size = light.shadowMapSize ?? 1024;
        const cached = this.cascadeCache.get(light);
        if (cached && cached.size === size && cached.count === count) return cached;
        const gl = this.gl;
        if (cached) this.#deleteCascadeState(cached);
        const depthTexture = gl.createTexture();
        this.ownedTextures.add(depthTexture);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, depthTexture);
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.DEPTH_COMPONENT24, size, size, count, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
        const framebuffers = [];
        for (let layer = 0; layer < count; layer++) {
            const framebuffer = gl.createFramebuffer();
            this.ownedFramebuffers.add(framebuffer);
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, depthTexture, 0, layer);
            gl.drawBuffers([gl.NONE]);
            gl.readBuffer(gl.NONE);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                console.warn("Render3D: shadow cascade framebuffer is incomplete; shadows will be disabled.");
            }
            framebuffers.push(framebuffer);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        // DEPTH_COMPONENT24 is stored in 4 bytes per texel.
        const state = { depthTexture, framebuffers, size, count, bytes: size * size * count * 4 };
        this.cascadeCache.set(light, state);
        this.#registerTarget("shadowCascades", { format: "DEPTH_COMPONENT24", depthFormat: "DEPTH_COMPONENT24", samples: 0, scale: 1, colorSpace: "data",
            width: size, height: size, layers: count, bytes: state.bytes });
        return state;
    }

    #deleteCascadeState(state) {
        const gl = this.gl;
        gl.deleteTexture(state.depthTexture);
        this.ownedTextures.delete(state.depthTexture);
        for (const framebuffer of state.framebuffers) {
            gl.deleteFramebuffer(framebuffer);
            this.ownedFramebuffers.delete(framebuffer);
        }
        this.#releaseTarget("shadowCascades");
    }

    /**
     * The directional light's view-projection for this frame (in `lightViewProjection`), and the
     * part of the shadow map the camera can see.
     *
     * The light looks along its direction with a rotation-only view, so light-space coordinates
     * are fixed in the world. Its orthographic box keeps the legacy size (`shadowDistance * 0.72`
     * around `camera.target`, hence the same texel size and look) but its origin snaps to whole
     * shadow-map texels, so panning the camera never moves the texel grid (no shimmer). The depth
     * range is the legacy one (same length and placement), so `shadowBias` keeps its meaning.
     *
     * What the camera sees (its frustum clipped to the height band of the visible meshes, and
     * their bounds) gives the `scissor` rectangle of texels to rasterize and the `cull` box that
     * casters must touch: casters and texels the camera cannot see are skipped.
     */
    #calculateDirectionalLightMatrix(light, camera, visible, size) {
        const scratch = this.scratch;
        const view = scratch.lightView, cull = scratch.lightProjection;
        const direction = light.direction ?? DOWN;
        const length = Math.hypot(direction[0], direction[1], direction[2]) || 1;
        const distance = light.shadowDistance ?? 16;
        const radius = distance * 0.72;
        const up = Math.abs(direction[1]) > 0.92 ? AXIS_Z : AXIS_Y;
        Mat4.lookAt(view, ORIGIN, direction, up);

        const center = camera.target ?? ORIGIN;
        const cx = view[0] * center[0] + view[4] * center[1] + view[8] * center[2];
        const cy = view[1] * center[0] + view[5] * center[1] + view[9] * center[2];
        const cz = view[2] * center[0] + view[6] * center[1] + view[10] * center[2];
        const full = 2 * radius, texel = full / size;
        const left = Math.floor((cx - radius) / texel) * texel;
        const bottom = Math.floor((cy - radius) / texel) * texel;
        const near = Math.floor((-cz - length * distance) / texel) * texel + 0.1;
        const far = near - 0.1 + distance * 3;
        Mat4.orthographic(scratch.viewProjection, left, left + full, bottom, bottom + full, near, far);
        Mat4.multiply(this.lightViewProjection, scratch.viewProjection, view);

        // The visible part, in whole texels (plus a margin for the 3x3 PCF kernel).
        const fit = this.shadowFit, scissor = this.shadowScissor;
        scissor[0] = 0; scissor[1] = 0; scissor[2] = size; scissor[3] = size;
        fit.fitted = false;
        const rect = this.#visibleShadowRect(camera, visible, view);
        if (rect) {
            const x0 = Math.max(0, Math.floor((rect[0] - left) / texel) - SHADOW_MARGIN_TEXELS);
            const x1 = Math.min(size, Math.ceil((rect[1] - left) / texel) + SHADOW_MARGIN_TEXELS);
            const y0 = Math.max(0, Math.floor((rect[2] - bottom) / texel) - SHADOW_MARGIN_TEXELS);
            const y1 = Math.min(size, Math.ceil((rect[3] - bottom) / texel) + SHADOW_MARGIN_TEXELS);
            if (x1 > x0 && y1 > y0) {
                scissor[0] = x0; scissor[1] = y0; scissor[2] = x1 - x0; scissor[3] = y1 - y0;
                fit.fitted = true;
            }
        }
        fit.width = scissor[2] * texel;
        fit.height = scissor[3] * texel;
        fit.texels = scissor[2] * scissor[3];
        Mat4.orthographic(cull, left + scissor[0] * texel, left + (scissor[0] + scissor[2]) * texel,
            bottom + scissor[1] * texel, bottom + (scissor[1] + scissor[3]) * texel, near, far);
        return { matrix: this.lightViewProjection, view, cull, scissor };
    }

    /**
     * Light-space [minX, maxX, minY, maxY] of what the camera can see: its frustum clipped to the
     * height band of the visible meshes, intersected with their bounds. Null when nothing is visible.
     */
    #visibleShadowRect(camera, visible, view) {
        if (!visible?.count) return null;
        const scratch = this.scratch;
        const inverse = Mat4.invert(scratch.inverse, Mat4.multiply(scratch.viewProjection, camera.projectionMatrix, camera.viewMatrix));
        if (!inverse) return null;
        const corners = scratch.corners;
        for (let index = 0; index < 8; index++) {
            const x = index & 1 ? 1 : -1, y = index & 2 ? 1 : -1, z = index & 4 ? 1 : -1;
            const w = inverse[3] * x + inverse[7] * y + inverse[11] * z + inverse[15];
            if (!(Math.abs(w) > 1e-12)) return null;
            corners[index * 3] = (inverse[0] * x + inverse[4] * y + inverse[8] * z + inverse[12]) / w;
            corners[index * 3 + 1] = (inverse[1] * x + inverse[5] * y + inverse[9] * z + inverse[13]) / w;
            corners[index * 3 + 2] = (inverse[2] * x + inverse[6] * y + inverse[10] * z + inverse[14]) / w;
        }
        return this.#cornersShadowRect(corners, visible, view);
    }

    /**
     * G4 `shadowCascadeFit: "visible"`: the light-space [minX, maxX, minY, maxY] of what the camera
     * can see between view depths d0 and d1 (as #visibleShadowRect; null when nothing is visible).
     */
    #sliceShadowRect(camera, d0, d1, visible, view) {
        if (!visible?.count) return null;
        const v = camera.viewMatrix, projection = camera.projectionMatrix;
        const perspective = projection[11] !== 0;
        const tanX = 1 / projection[0], tanY = 1 / projection[5];
        const corners = this.scratch.corners;
        for (let index = 0; index < 8; index++) {
            const depth = index & 4 ? d1 : d0, scale = perspective ? depth : 1;
            const x = (index & 1 ? 1 : -1) * tanX * scale, y = (index & 2 ? 1 : -1) * tanY * scale;
            // World = transpose(rotation) (view-space point - translation); view-space z = -depth.
            const tx = x - v[12], ty = y - v[13], tz = -depth - v[14];
            corners[index * 3] = v[0] * tx + v[1] * ty + v[2] * tz;
            corners[index * 3 + 1] = v[4] * tx + v[5] * ty + v[6] * tz;
            corners[index * 3 + 2] = v[8] * tx + v[9] * ty + v[10] * tz;
        }
        return this.#cornersShadowRect(corners, visible, view);
    }

    /** The light-space rectangle of a frustum (8 world corners, NDC order) ∩ the visible meshes. */
    #cornersShadowRect(corners, visible, view) {
        const rect = this.scratch.rect;
        rect[0] = rect[2] = Infinity; rect[1] = rect[3] = -Infinity;
        const add = (x, y, z) => {
            const lx = view[0] * x + view[4] * y + view[8] * z, ly = view[1] * x + view[5] * y + view[9] * z;
            if (lx < rect[0]) rect[0] = lx; if (lx > rect[1]) rect[1] = lx;
            if (ly < rect[2]) rect[2] = ly; if (ly > rect[3]) rect[3] = ly;
        };
        // Frustum ∩ height band: its vertices are the frustum edges clipped to the band.
        const low = visible.minY, high = visible.maxY;
        for (let edge = 0; edge < FRUSTUM_EDGES.length; edge += 2) {
            const a = FRUSTUM_EDGES[edge] * 3, b = FRUSTUM_EDGES[edge + 1] * 3;
            const ax = corners[a], ay = corners[a + 1], az = corners[a + 2];
            const dx = corners[b] - ax, dy = corners[b + 1] - ay, dz = corners[b + 2] - az;
            let t0 = 0, t1 = 1;
            if (Math.abs(dy) < 1e-9) {
                if (ay < low || ay > high) continue;
            } else {
                const ta = (low - ay) / dy, tb = (high - ay) / dy;
                t0 = Math.max(0, Math.min(ta, tb)); t1 = Math.min(1, Math.max(ta, tb));
                if (t0 > t1) continue;
            }
            add(ax + dx * t0, ay + dy * t0, az + dz * t0);
            add(ax + dx * t1, ay + dy * t1, az + dz * t1);
        }
        if (!(rect[0] <= rect[1] && rect[2] <= rect[3])) return null;
        // ∩ the light-space rectangle of the visible meshes' bounds.
        const bx0 = rect[0], bx1 = rect[1], by0 = rect[2], by1 = rect[3];
        rect[0] = rect[2] = Infinity; rect[1] = rect[3] = -Infinity;
        for (let index = 0; index < 8; index++) {
            add(index & 1 ? visible.maxX : visible.minX, index & 2 ? visible.maxY : visible.minY, index & 4 ? visible.maxZ : visible.minZ);
        }
        rect[0] = Math.max(rect[0], bx0); rect[1] = Math.min(rect[1], bx1);
        rect[2] = Math.max(rect[2], by0); rect[3] = Math.min(rect[3], by1);
        return rect[0] < rect[1] && rect[2] < rect[3] ? rect : null;
    }

    #getShadowState(light) {
        const cached = this.shadowCache.get(light);
        if (cached && cached.size === light.shadowMapSize) return cached;

        const gl = this.gl;
        const size = light.shadowMapSize ?? 1024;
        const framebuffer = gl.createFramebuffer();
        const depthTexture = gl.createTexture();
        this.ownedFramebuffers.add(framebuffer);
        this.ownedTextures.add(depthTexture);
        if (cached) {
            gl.deleteFramebuffer(cached.framebuffer);
            gl.deleteTexture(cached.depthTexture);
            this.ownedFramebuffers.delete(cached.framebuffer);
            this.ownedTextures.delete(cached.depthTexture);
        }

        gl.bindTexture(gl.TEXTURE_2D, depthTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTexture, 0);
        gl.drawBuffers([gl.NONE]);
        gl.readBuffer(gl.NONE);

        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            console.warn("Render3D: shadow framebuffer is incomplete; shadows will be disabled.");
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        const state = { framebuffer, depthTexture, size };
        this.shadowCache.set(light, state);
        return state;
    }

    #getGeometryState(geometry) {
        if (!geometry) throw new Error("Render3D mesh requires geometry.");
        const cached = this.geometryCache.get(geometry);
        if (cached && !cached.skinBuffers && this.#hasSkinAttributes(geometry)) {
            // GpuSkin attached its attributes after the geometry was first drawn.
            this.gl.bindVertexArray(cached.vao);
            cached.skinBuffers = this.#uploadSkinAttributes(geometry);
            this.gl.bindVertexArray(null);
        }
        if (cached) {
            if (cached.version !== geometry.version) {
                // AAA-07: a TAA frame keeps the positions being replaced (the previous pose of CPU skinning / morphs).
                if (this.#taaRecording) cached.velocityBuffer = this.#keepPrevious(cached.buffers[0], cached.velocityBuffer, cached.byteLengths[0], cached);
                // MF-03: only the attributes marked since this copy was sent (MarkUpdated(attributes));
                // a geometry-like object without attribute versions re-sends them all.
                const versions = geometry.attributeVersions ?? null;
                for (let index = 0; index < GEOMETRY_ATTRIBUTES.length; index++) {
                    const key = GEOMETRY_ATTRIBUTES[index], data = geometry[key];
                    if (data.byteLength !== cached.byteLengths[index]) {
                        throw new Error('Geometry updates must preserve vertex buffer sizes.');
                    }
                    if (versions && versions[key] <= cached.version) continue;
                    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, cached.buffers[index]);
                    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, data);
                }
                if (cached.colorBuffer && (!versions || versions.colors > cached.version) && geometry.colors?.length === cached.colorSize * geometry.vertexCount) {
                    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, cached.colorBuffer);
                    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, geometry.colors);
                }
                this.#syncWetBuffer(geometry, cached);
                cached.version = geometry.version;
            }
            return cached;
        }

        const gl = this.gl;
        geometry.EnsureNormals();
        geometry.EnsureUvs();
        geometry.EnsureTangents();
        this.#geometryUploads++;

        const vao = gl.createVertexArray();
        this.ownedVertexArrays.add(vao);
        gl.bindVertexArray(vao);

        const buffers = [
            this.#uploadAttribute(ATTRIBUTE.position, 3, geometry.positions),
            this.#uploadAttribute(ATTRIBUTE.normal, 3, geometry.normals),
            this.#uploadAttribute(ATTRIBUTE.uv, 2, geometry.uvs),
            this.#uploadAttribute(ATTRIBUTE.tangent, 4, geometry.tangents),
        ];
        const skinBuffers = this.#hasSkinAttributes(geometry) ? this.#uploadSkinAttributes(geometry) : null;
        const colorSize = this.#colorSize(geometry);
        const colorBuffer = colorSize ? this.#uploadAttribute(ATTRIBUTE.color, colorSize, geometry.colors) : null;
        // AAA-10: a terrain's wet band distances (only geometries that have them).
        const wetBuffer = geometry.wetDistances?.length === geometry.vertexCount ? this.#uploadAttribute(ATTRIBUTE.wetDistance, 1, geometry.wetDistances) : null;

        let indexed = false;
        let indexBuffer = null;
        let indexType = gl.UNSIGNED_SHORT;
        let count = geometry.vertexCount;

        if (geometry.indices) {
            indexBuffer = gl.createBuffer();
            this.ownedBuffers.add(indexBuffer);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);
            indexed = true;
            count = geometry.indices.length;
            indexType = geometry.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
        }

        gl.bindVertexArray(null);

        const byteLengths = [geometry.positions, geometry.normals, geometry.uvs, geometry.tangents].map(data => data.byteLength);
        const state = { vao, indexed, indexType, count, buffers, skinBuffers, colorBuffer, colorSize, indexBuffer, byteLengths, version: geometry.version, ...(wetBuffer ? { wetBuffer } : {}) };
        this.geometryCache.set(geometry, state);
        return state;
    }

    /**
     * AAA-10: a geometry's wet band distances after an update: written in place, created on the
     * geometry's vertex array when they first appear (a band baked after the first draw), or the
     * attribute disabled when they were removed.
     */
    #syncWetBuffer(geometry, cached) {
        const gl = this.gl, distances = geometry.wetDistances?.length === geometry.vertexCount ? geometry.wetDistances : null;
        if (distances && cached.wetBuffer) {
            gl.bindBuffer(gl.ARRAY_BUFFER, cached.wetBuffer);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, distances);
        } else if (distances) {
            gl.bindVertexArray(cached.vao);
            cached.wetBuffer = this.#uploadAttribute(ATTRIBUTE.wetDistance, 1, distances);
            gl.bindVertexArray(null);
        } else if (cached.wetBuffer) {
            gl.bindVertexArray(cached.vao);
            gl.disableVertexAttribArray(ATTRIBUTE.wetDistance);
            gl.bindVertexArray(null);
            gl.deleteBuffer(cached.wetBuffer);
            this.ownedBuffers.delete(cached.wetBuffer);
            cached.wetBuffer = null;
        }
    }

    /** Components per vertex of a geometry's COLOR_0 (3 or 4), or 0 without one. */
    #colorSize(geometry) {
        const length = geometry.colors?.length ?? 0, count = geometry.vertexCount;
        if (!length || !count) return 0;
        return length === count * 4 ? 4 : length === count * 3 ? 3 : 0;
    }

    #hasSkinAttributes(geometry) {
        const size = geometry.vertexCount * 4;
        return geometry.skinJoints?.length === size && geometry.skinWeights?.length === size;
    }

    /** Joint indices and weights (as floats) on the bound vertex array. */
    #uploadSkinAttributes(geometry) {
        return [this.#uploadAttribute(ATTRIBUTE.joints, 4, geometry.skinJoints), this.#uploadAttribute(ATTRIBUTE.weights, 4, geometry.skinWeights)];
    }

    #uploadAttribute(location, size, data) {
        const gl = this.gl;
        const buffer = gl.createBuffer();
        this.ownedBuffers.add(buffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
        return buffer;
    }

    #bindTexture(shader, unit, samplerName, hasName, textureLike, fallbackTexture) {
        const texture = this.#resolveTexture(textureLike);
        this.#set1i(shader, hasName, texture ? 1 : 0);
        this.#bindTextureObject(shader, unit, samplerName, texture?.EnsureGPU(this.gl, fallbackTexture) ?? fallbackTexture);
    }

    #bindTextureObject(shader, unit, samplerName, texture) {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        this.#set1i(shader, samplerName, unit);
    }

    #resolveTexture(textureLike) {
        if (!textureLike) return null;
        if (textureLike instanceof Texture) {
            this.usedTextures.add(textureLike);
            return textureLike;
        }
        if (this.textureCache.has(textureLike)) return this.textureCache.get(textureLike);

        const texture = new Texture(textureLike);
        this.usedTextures.add(texture);
        this.textureCache.set(textureLike, texture);
        return texture;
    }

    // Phase 4 (MF-07): uniforms are uploaded only when their value changed for that program (GL
    // keeps them per program): the per-pass and per-material values that every draw used to send
    // again (a pass's matrices, the wind, a shared material's parameters) cost one compare.
    #setMatrix(shader, name, value) {
        const slot = shader.UniformSlot(name);
        if (slot?.location && !SameUniformValue(slot, value)) this.gl.uniformMatrix4fv(slot.location, false, value);
    }

    #setVec3(shader, name, value) {
        const slot = shader.UniformSlot(name);
        if (slot?.location && !SameUniformValue(slot, value)) this.gl.uniform3fv(slot.location, value);
    }

    #setVec2(shader, name, value) {
        const slot = shader.UniformSlot(name);
        if (slot?.location && !SameUniformValue(slot, value)) this.gl.uniform2fv(slot.location, value);
    }

    #setVec4(shader, name, value) {
        const slot = shader.UniformSlot(name);
        if (slot?.location && !SameUniformValue(slot, value)) this.gl.uniform4fv(slot.location, value);
    }

    #set1f(shader, name, value) {
        const slot = shader.UniformSlot(name);
        if (slot?.location && !SameUniformValue(slot, value)) this.gl.uniform1f(slot.location, value);
    }

    #set1i(shader, name, value) {
        const slot = shader.UniformSlot(name);
        if (slot?.location && !SameUniformValue(slot, value, true)) this.gl.uniform1i(slot.location, value);
    }
}

/**
 * Phase 1 (MF-24): `WebGL3DRenderer.readiness`, what is ready to draw (see ProgramPipeline).
 * @typedef {import("../Shader/ProgramPipeline.js").ProgramReadiness & {
 *   textures: { loading: number, uploaded: number, failed: number },
 *   buffers: { geometries: number },
 *   frames: number,
 *   ready: boolean,
 * }} RendererReadiness
 */
/** @typedef {"msaa"|"fxaa"|"none"|"taa"} AntiAliasMode An explicit `aa` mode (H6, AAA-07 "taa"; see `WebGL3DRenderer.aa`). */
/**
 * `WebGL3DRenderer.stats`: visible / culled / triangles / instances: main camera pass only.
 * drawCalls: every mesh draw of the frame (shadow, reflection and main passes). shadowCasters /
 * shadowCulled: the shadow pass. sky / grading: full-screen sky and colour-grading passes (0 or 1).
 * @typedef {Object} RendererStats
 * @property {number} visible
 * @property {number} culled
 * @property {number} triangles
 * @property {number} instances
 * @property {number} drawCalls
 * @property {number} sky
 * @property {number} shadowCasters
 * @property {number} shadowCulled
 * @property {number} grading
 * @property {"rgba16f"|"unavailable"} [hdr] - Present only with `hdr: true`: "rgba16f" when active, "unavailable" after the silent LDR fallback.
 * @property {number} [bloom] - Present only with `bloom` set: the mip levels the bloom drew this frame (0 while disabled).
 * @property {number} [ao] - Present only with `ao` set: 1 when the frame drew its ambient occlusion, 0 while disabled.
 * @property {number} [volumetric] - Present only while the renderer or the scene has volumetric settings: 1 when the frame drew the fog, 0 otherwise.
 * @property {number} [ssr] - Present only with `ssr` set: 1 when the frame traced screen-space reflections, 0 otherwise (off, no EnvironmentLight, or the first frame: no previous colour yet).
 * @property {ReflectionProbeStats} [probes] - Present only while the scene has reflection probes.
 * @property {AntiAliasMode} [aa] - The mode the frame was drawn with (absent only with `aa: null`; "fxaa" for "taa" without RGBA16F).
 * @property {TaaStats} [taa] - AAA-07: present only while `aa` is "taa".
 * @property {RenderPassCounters} [passes] - Per-pass counters, present only while profiling with pass counters (see EnableProfiling).
 * @property {"ready"|"unavailable"} [ibl] - Present only once an EnvironmentLight was baked: "ready", or "unavailable" (no EXT_color_buffer_float).
 * @property {ObjectLightStats} [lights] - SC2-09: present only in frames that assigned lights per mesh (more than 4 point or 2 spot lights, `lightSelection: "auto"`).
 * @property {LocalShadowStats} [localShadows] - AAA-09: present only in frames whose scene has a point / spot light with `castShadow` (or contact shadows for one).
 * @property {ClusterBuildStats & {builds: number}} [clusteredLighting] - #181: present only in frames drawn with clustered lighting: the main camera's grid, and how many grids the frame built (one per pass camera).
 * @property {ContactShadowStats} [contactShadows] - AAA-09: present only while `contactShadows` is set.
 * @property {number} [motionBlur] - AAA-08: present only while `motionBlur` is set: 1 when the frame drew it, 0 otherwise.
 * @property {DofStats} [dof] - AAA-08: present only while `dof` is set.
 * @property {LensFlareStats} [lensFlare] - AAA-08: present only while `lensFlare` is set.
 * @property {{meshes: number, culled: number}} [lod] - Present only in frames with meshes that have levels of detail (`Mesh.meshLod`): how many, and how many drew nothing at their size.
 */
/**
 * `WebGL3DRenderer.stats.dof` (AAA-08): the frame's depth of field.
 * @typedef {Object} DofStats
 * @property {number} drawn - 1 when the frame drew it, 0 otherwise.
 * @property {number} focus - The focus distance used (m; -1: auto-focus on the GPU, "center").
 * @property {number} focalLength - The focal length used (mm).
 */
/**
 * `WebGL3DRenderer.stats.lensFlare` (AAA-08): the frame's lens flare.
 * @typedef {Object} LensFlareStats
 * @property {number} drawn - 1 when the screen-space flare was drawn, 0 otherwise.
 * @property {number} sprites - Lights that drew sprite flares.
 */
/**
 * `WebGL3DRenderer.stats.localShadows` (AAA-09): the frame's point and spot light shadows.
 * @typedef {Object} LocalShadowStats
 * @property {number} lights - Lights with a shadow record this frame (within `maxLights`).
 * @property {number} candidates - Lights with `castShadow` whose range touches the view.
 * @property {number} views - Tiles in use (1 per spot, 6 per point light).
 * @property {number} rendered - Tiles drawn this frame (the others were still valid: cached).
 * @property {number} cached - Tiles reused without drawing.
 * @property {number} casters - Caster draws of the drawn tiles.
 * @property {number} texels - Atlas texels in use.
 * @property {number} atlasSize - Side of the atlas (0: none allocated).
 * @property {number} ms - CPU time of the selection, cache checks and submission (ms).
 */
/**
 * `WebGL3DRenderer.stats.contactShadows` (AAA-09): the frame's contact shadows.
 * @typedef {Object} ContactShadowStats
 * @property {number} drawn - 1 when the mask was drawn, 0 otherwise.
 * @property {number} casters - Meshes of the depth pre-pass.
 * @property {number} lights - Local lights in the mask (0..3).
 */
/**
 * `WebGL3DRenderer.stats.lights` (SC2-09): the frame's per-mesh light assignment.
 * @typedef {Object} ObjectLightStats
 * @property {number} points - Enabled point lights in the scene.
 * @property {number} spots - Enabled spot lights in the scene.
 * @property {number} objects - Meshes assigned (lit meshes drawn, once per frame each).
 * @property {number} changes - Meshes whose light set changed since the previous frame.
 * @property {number} maxPoints - The most point lights a mesh received (≤ 4).
 * @property {number} maxSpots - The most spot lights a mesh received (≤ 2).
 * @property {number} ms - CPU time of the assignment (ms).
 */
/**
 * `WebGL3DRenderer.shadowCascades`: the G4 cascades of the last frame (`count` 0 without cascades).
 * @typedef {Object} ShadowCascadeInfo
 * @property {number} count - Cascades drawn (2..4), 0 with a single shadow map.
 * @property {number} size - Texels per side of each cascade (`shadowMapSize`).
 * @property {number} bytes - Bytes of the depth texture array (4 per texel per layer).
 * @property {number[]} splits - View depths of the splits, `count + 1` values from the near plane.
 * @property {number[]} radius - World radius of each cascade's bounding sphere (half its box).
 * @property {number[]} texelWorld - World size of one texel of each cascade.
 * @property {"sphere"|"visible"} fit - The light's `shadowCascadeFit`.
 * @property {number[]} visibleDepth - `"visible"`: the [near, far] view depth the visible meshes
 *   cover, before rounding to the split range (`splits[0]`, `splits[count]`); [0, 0] otherwise.
 */
/**
 * `WebGL3DRenderer.environmentLighting`: the image-based lighting baked for the last EnvironmentLight drawn.
 * @typedef {Object} EnvironmentLighting
 * @property {"ready"|"unavailable"} state
 * @property {string} [reason]
 * @property {EnvironmentLight} light
 * @property {number} version
 * @property {WebGLTexture} [specular]
 * @property {WebGLTexture|null} brdfLut
 * @property {number} lutSize
 * @property {number} [size]
 * @property {number} [levels]
 * @property {number} [sourceSize]
 * @property {Float32Array} [irradiance]
 * @property {number} [bytes]
 * @property {number} [ms]
 */
/**
 * The options of `new WebGL3DRenderer(canvas, options)` (see the class).
 * @typedef {Object} WebGL3DRendererOptions
 * @property {number[]} [clearColor] - Default RGBA clear color.
 * @property {boolean} [antialias=true] - Without `aa`: false picks `aa: "none"`; with `aa: null`:
 *   request browser multisampling (pre-H6). Ignored with an explicit `aa` mode.
 * @property {number} [pixelRatio=1] - Drawing-buffer pixels per CSS pixel.
 * @property {boolean} [autoResize=true]
 * @property {any} [assets] - Asset manager (default: `AssetManager.instance`).
 * @property {boolean} [hdr=false] - Opt-in HDR scene target (see `hdrActive`).
 * @property {number} [exposure=1] - Scene-linear multiplier applied in the HDR resolve.
 * @property {OutputTransform} [outputTransform="none"] - Tone curve and display encode of the HDR resolve.
 * @property {AntiAliasMode|null} [aa="fxaa"] - H6 anti-aliasing; left out: "fxaa", or "none" with
 *   `antialias: false` (#113); null: the pre-H6 behaviour of `antialias`.
 * @property {boolean|Partial<BloomSettings>|null} [bloom=null] - H5 bloom (see Post/Bloom.js).
 * @property {boolean|Partial<AoSettings>|null} [ao=null] - G7 ambient occlusion (see Post/Gtao.js).
 * @property {boolean|Partial<VolumetricSettings>|null} [volumetric=null] - G15 volumetric fog (see Post/Volumetric.js and `volumetric`).
 * @property {boolean|Partial<SsrSettings>|null} [ssr=null] - G14 screen-space reflections (see Post/Ssr.js and `ssr`).
 * @property {boolean|Partial<TaaSettings>|null} [taa=null] - AAA-07 TAA settings, used while `aa` is "taa" (see Post/Taa.js and `taa`).
 * @property {number} [probeBudget=6] - G12 update steps per frame for `"realtime"` reflection probes (a face drawn or prefiltered; see `probeBudget`).
 * @property {boolean|Partial<LocalShadowSettings>|null} [localShadows=true] - AAA-09 point / spot light shadow atlas and budget (see Light/LocalShadows.js and `localShadows`).
 * @property {boolean|Partial<ClusteredLightingSettings>|null} [clusteredLighting=null] - #181 clustered forward lighting (see Light/ClusteredLights.js and `clusteredLighting`).
 * @property {boolean|Partial<ContactShadowSettings>|null} [contactShadows=null] - AAA-09 screen-space contact shadows (see Post/ContactShadows.js and `contactShadows`).
 * @property {boolean|Partial<MotionBlurSettings>|null} [motionBlur=null] - AAA-08 per-pixel motion blur (see Post/MotionBlur.js and `motionBlur`).
 * @property {boolean|Partial<DofSettings>|null} [dof=null] - AAA-08 depth of field (see Post/DepthOfField.js and `dof`).
 * @property {boolean|Partial<LensFlareSettings>|null} [lensFlare=null] - AAA-08 lens flare and lens dirt (see Post/LensFlare.js and `lensFlare`).
 */
/**
 * `WebGL3DRenderer.stats.taa` (AAA-07): the frame's temporal anti-aliasing.
 * @typedef {Object} TaaStats
 * @property {boolean} active - The frame was resolved with TAA (false: the FXAA fallback, no RGBA16F).
 * @property {boolean} reset - The history restarted this frame (first frame, a camera / size / HDR change, ResetTaaHistory).
 * @property {number} moving - Meshes drawn in the velocity pass (moved since the last frame).
 * @property {number[]} jitter - The frame's sub-pixel jitter (pixels, x and y).
 */
/**
 * `WebGL3DRenderer.stats.probes` (G12): the frame's reflection probes.
 * @typedef {Object} ReflectionProbeStats
 * @property {number} probes - Enabled probes in the scene.
 * @property {number} ready - Probes the frame drew with (captured and prefiltered).
 * @property {number} faces - Cube faces captured this frame.
 * @property {number} captures - Captures completed this frame (prefiltered).
 * @property {number} ms - CPU time of the completed captures (ms).
 */
