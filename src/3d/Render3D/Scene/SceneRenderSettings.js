// @ts-check
import { OUTPUT_TRANSFORMS } from "../Grading/OutputTransform.js";
import { WebGL3DRenderer } from "../Renderer/WebGL3DRenderer.js";
import { BLOOM_FIELDS, ValidateBloom } from "../Post/Bloom.js";
import { AO_FIELDS, ValidateAo } from "../Post/Gtao.js";
import { VOLUMETRIC_FIELDS, ValidateVolumetric } from "../Post/Volumetric.js";
import { SSR_FIELDS, ValidateSsr } from "../Post/Ssr.js";
import { TAA_FIELDS, ValidateTaa } from "../Post/Taa.js";
import { LOCAL_SHADOW_FIELDS, ValidateLocalShadows } from "../Light/LocalShadows.js";
import { CONTACT_SHADOW_FIELDS, ValidateContactShadows } from "../Post/ContactShadows.js";
import { MOTION_BLUR_FIELDS, ValidateMotionBlur } from "../Post/MotionBlur.js";
import { DOF_FIELDS, ValidateDof } from "../Post/DepthOfField.js";
import { LENS_FLARE_FIELDS, ValidateLensFlare } from "../Post/LensFlare.js";
import { CLUSTERED_LIGHTING_FIELDS, ValidateClusteredLighting } from "../Light/ClusteredLights.js";
import { ShaderAsset } from "../Shader/ShaderAsset.js";
import { ShaderMaterial } from "../Material/ShaderMaterial.js";
import { SceneManifest3D } from "./SceneManifest3D.js";

/**
 * A scene's render settings: `settings.render` of a `.gfscene` (SC1-02), read by
 * `Level3D.BuildFromScene`.
 *
 * ```json
 * "settings": { "render": { "hdr": true, "exposure": 1.2, "outputTransform": "aces-fit-srgb", "batch": true, "aa": "fxaa", "bloom": { "intensity": 0.4 }, "ao": { "radius": 0.8 } } }
 * ```
 *
 * | Field             | Values                                        | Today                                                                 |
 * | ----------------- | --------------------------------------------- | --------------------------------------------------------------------- |
 * | `hdr`             | boolean                                       | `WebGL3DRenderer({ hdr })`; a change recreates the renderer           |
 * | `exposure`        | number > 0                                    | writable `renderer.exposure` (HDR resolve only)                       |
 * | `outputTransform` | `"none"`, `"aces-fit-gamma22"`, `"aces-fit-srgb"`, `"agx-srgb"`, `"agx-punchy-srgb"`, `"pbr-neutral-srgb"` | writable `renderer.outputTransform` (HDR resolve only) |
 * | `batch`           | boolean or `{ layers?: string[], chunkSize?: number, instanceTints?: boolean }` | `SceneManifest3D.Create({ batch })` (instanced static primitives) |
 * | `aa`              | `"msaa"`, `"none"`, `"fxaa"`, `"taa"`         | writable `renderer.aa` (H6, AAA-07 `"taa"`; no recreate)              |
 * | `bloom`           | boolean or `{ enabled?, threshold?, knee?, intensity?, radius?, levels? }` | writable `renderer.bloom` (H5; no recreate) |
 * | `ao`              | boolean or `{ enabled?, intensity?, radius?, falloff?, quality? }` | writable `renderer.ao` (G7; no recreate)  |
 * | `volumetric`      | boolean or `{ enabled?, density?, heightDensity?, height?, heightFalloff?, anisotropy?, lightScattering?, color?, noise?, noiseScale?, noiseSpeed?, steps?, maxDistance?, localLights? }` | writable `renderer.volumetric` (G15; no recreate) |
 * | `ssr`             | boolean or `{ enabled?, intensity?, maxRoughness?, fadeStart?, maxDistance?, thickness?, steps?, refine?, edgeFade? }` | writable `renderer.ssr` (G14; no recreate) |
 * | `taa`             | true or `{ blend?, motionBlend?, sharpness?, samples?, effects? }` | writable `renderer.taa` (AAA-07, used with `aa: "taa"`; no recreate) |
 * | `localShadows`    | boolean or `{ enabled?, atlasSize?, maxLights?, minResolution? }` | writable `renderer.localShadows` (AAA-09; no recreate) |
 * | `contactShadows`  | boolean or `{ enabled?, length?, thickness?, steps?, intensity?, maxDistance?, localLights? }` | writable `renderer.contactShadows` (AAA-09; no recreate) |
 * | `motionBlur`      | boolean or `{ enabled?, shutterAngle?, samples?, maxBlur? }` | writable `renderer.motionBlur` (AAA-08; no recreate) |
 * | `dof`             | boolean or `{ enabled?, focusDistance?, fStop?, focalLength?, sensorHeight?, autoFocus?, focusTarget?, shape?, rotation?, maxRadius?, quality?, tiltShift?, tiltShiftCenter?, tiltShiftWidth? }` | writable `renderer.dof` (AAA-08; no recreate; `focusTarget` a node id, resolved by `Level3D`) |
 * | `lensFlare`       | boolean or `{ enabled?, intensity?, threshold?, ghosts?, ghostSpacing?, halo?, haloRadius?, chromatic?, starburst?, dirt?, dirtTexture?, sprites? }` | writable `renderer.lensFlare` (AAA-08; no recreate) |
 * | `clusteredLighting` | boolean or `{ enabled?, gridX?, gridY?, gridZ?, near?, maxLights? }` | writable `renderer.clusteredLighting` (#181; no recreate) |
 *
 * A field left out keeps what the level's renderer already has; a scene without `render` changes
 * nothing at all. Unknown keys are kept and reported as warnings (forward compatible).
 *
 * The scene's custom post process sits next to it, in `settings.post` (SC1-23, `ScenePostSettings`
 * below): `{ "shader": "<.gfshader of domain post>", "properties": { … } }`.
 */

/** The accepted `aa` values (H6, see `WebGL3DRenderer.aa`). */
export const RENDER_AA_MODES = Object.freeze(/** @type {const} */ (["msaa", "none", "fxaa", "taa"]));
/** The keys of `settings.render`. */
export const RENDER_SETTINGS_KEYS = Object.freeze(/** @type {const} */ (["hdr", "exposure", "outputTransform", "batch", "aa", "bloom", "ao", "volumetric", "ssr", "taa", "localShadows", "contactShadows", "motionBlur", "dof", "lensFlare", "clusteredLighting"]));
/** Where `settings.render` sits in a scene document (the prefix of every issue path). */
export const RENDER_SETTINGS_PATH = "settings.render";
/** Where the scene's post process sits in a scene document (SC1-23, see `ScenePostSettings`). */
export const POST_SETTINGS_PATH = "settings.post";

/**
 * The fields of `settings.post`'s object form (SC1-23): the `.gfshader` (a resources.json `shaders`
 * name whose domain is `post`) and values for its declared properties.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const POST_SETTINGS_FIELDS = Object.freeze([
    { key: "shader", type: "string", resource: "shader", domain: "post", required: true, default: "", description: "resources.json `shaders` name of a .gfshader whose domain is \"post\" (a full-screen pass over the finished frame)." },
    { key: "properties", type: "json", default: {}, description: "Values for the shader's declared properties, by name (the others keep the shader's defaults)." },
].map(field => Object.freeze(field)));

/**
 * The schema of `settings.render` (CAN-02), in the `SceneComponents` field format, for editors to
 * build the scene's Render section from. The defaults are what a `WebGL3DRenderer` draws with when
 * the key is left out (`hdr` off, exposure 1, no output transform, FXAA (#113), no batching, no
 * bloom, no ambient occlusion, no volumetric fog of its own, no screen-space reflections, the TAA defaults, the local-shadow
 * defaults (only lights with `castShadow` cast), no contact shadows): writing a default changes nothing. (A renderer created with `antialias: false` and no `aa`
 * has `aa: "none"`, and one created with `aa: null` the pre-H6 multisampling; a scene without `aa`
 * keeps whatever its renderer has.)
 * `bloom`, `ao`, `volumetric`, `ssr`, `taa`, `localShadows`, `contactShadows`, `motionBlur`, `dof`, `lensFlare` and `clusteredLighting` are `json` fields whose object form has its own fields (`fields`: BLOOM_FIELDS,
 * AO_FIELDS, VOLUMETRIC_FIELDS, SSR_FIELDS, TAA_FIELDS, LOCAL_SHADOW_FIELDS, CONTACT_SHADOW_FIELDS, MOTION_BLUR_FIELDS, DOF_FIELDS, LENS_FLARE_FIELDS, CLUSTERED_LIGHTING_FIELDS), for an editor to show as a sub-group. `post` (SC1-23) is listed last with `path: "settings.post"`: it is
 * not a `settings.render` key but the scene's post process, which belongs to the same Render node
 * (its sub-fields are POST_SETTINGS_FIELDS; `ScenePostSettings` validates and applies it).
 * `Validate` stays the authority on what is accepted.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const RENDER_SETTINGS_FIELDS = Object.freeze([
    { key: "hdr", type: "boolean", default: false, description: "Render into a half-float HDR target (falls back to LDR when the GPU lacks it). A change recreates the renderer." },
    { key: "exposure", type: "number", min: 0.01, step: 0.05, default: 1, description: "Scene-linear multiplier applied before the output transform (> 0). HDR only." },
    { key: "outputTransform", type: "select", options: OUTPUT_TRANSFORMS, default: "none", description: "Tone curve and display encode of the HDR resolve. HDR only." },
    { key: "aa", type: "select", options: RENDER_AA_MODES, default: "fxaa", description: "Anti-aliasing: \"fxaa\" (the default) smooths the finished frame, \"msaa\" multisamples every scene target (post and HDR included), \"taa\" accumulates jittered frames (temporal, see taa), \"none\" turns it off." },
    { key: "batch", type: "json", default: false, description: "Instance static primitives that share mesh and material: true, false or { layers, chunkSize, instanceTints } (instanceTints, #181: interior materials that differ only in emissive share a batch, their emissive as instance colours)." },
    { key: "bloom", type: "json", default: false, fields: BLOOM_FIELDS, description: "Glow around bright pixels (H5): true, false or { enabled, threshold, knee, intensity, radius, levels }. Scene-linear with HDR; LDR frames need threshold < 1." },
    { key: "ao", type: "json", default: false, fields: AO_FIELDS, description: "Ambient occlusion (G7, GTAO at half resolution): true, false or { enabled, intensity, radius, falloff, quality }. Darkens only ambient and image-based light of opaque lit materials." },
    { key: "volumetric", type: "json", default: false, fields: VOLUMETRIC_FIELDS, description: "Volumetric fog with light shafts (G15, raymarched at half resolution through the sun's shadow map): true, false or { density, heightDensity, anisotropy, steps, … }. Null / false: none of its own, the scene's is drawn (an environment's atmosphere.volumetric); { enabled: false } turns that off too." },
    { key: "ssr", type: "json", default: false, fields: SSR_FIELDS, description: "Screen-space reflections (G14, traced at half resolution over the previous frame's HDR colour): true, false or { maxRoughness, maxDistance, thickness, steps, … }. Opaque brdf: \"ggx\" materials of a scene with environment lighting (IBL); where a ray misses, the reflection probes / IBL remain. WaterMaterial surfaces (ssr, default on) trace their own rays (waterSteps) over their planar / sky reflection." },
    { key: "taa", type: "json", default: true, fields: TAA_FIELDS, description: "Temporal anti-aliasing settings (AAA-07), used while aa is \"taa\": true (the defaults) or { blend, motionBlend, sharpness, samples, effects }." },
    { key: "localShadows", type: "json", default: true, fields: LOCAL_SHADOW_FIELDS, description: "Shadows of point and spot lights with castShadow (AAA-09, one depth atlas): true (the defaults), false (none) or { atlasSize, maxLights, minResolution }." },
    { key: "contactShadows", type: "json", default: false, fields: CONTACT_SHADOW_FIELDS, description: "Screen-space contact shadows (AAA-09): short rays towards the sun (and up to three local lights with contactShadows) through the depth, for small-scale grounding: true, false or { length, thickness, steps, intensity, maxDistance, localLights }." },
    { key: "motionBlur", type: "json", default: false, fields: MOTION_BLUR_FIELDS, description: "Per-pixel motion blur (AAA-08) from the velocity buffer (camera and moving meshes): true, false or { shutterAngle, samples, maxBlur }. A camera's motionBlur overrides it." },
    { key: "dof", type: "json", default: false, fields: DOF_FIELDS, description: "Depth of field (AAA-08): thin-lens circle of confusion, half-resolution bokeh with near and far fields: true, false or { focusDistance, fStop, focalLength, autoFocus, focusTarget, shape, maxRadius, quality, tiltShift, … }. A camera's dof (CameraLens) overrides it." },
    { key: "lensFlare", type: "json", default: false, fields: LENS_FLARE_FIELDS, description: "Lens flare (AAA-08): screen-space ghosts, halo and starburst from bright pixels, lens dirt over bloom and flare, optional sprite flares on lights with a flare value: true, false or { intensity, threshold, ghosts, halo, dirt, sprites, … }." },
    { key: "clusteredLighting", type: "json", default: false, fields: CLUSTERED_LIGHTING_FIELDS, description: "Clustered forward lighting (#181): every point and spot light of a fragment's cluster lights it (hundreds per view, no 4 point + 2 spot limit per mesh), and lights with falloff \"physical\" use the inverse-square law: true, false or { gridX, gridY, gridZ, near, maxLights }." },
    { key: "post", type: "json", path: POST_SETTINGS_PATH, default: null, fields: POST_SETTINGS_FIELDS, description: "Custom post process (settings.post): { shader, properties }, a .gfshader of domain \"post\" drawn after the tone map, before grading and FXAA. Null: none." },
].map(field => Object.freeze(field)));

/** @typedef {{path: string, message: string}} RenderSettingsIssue */

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const quoted = names => names.map(name => `"${name}"`).join(", ");

/** Thrown by `SceneRenderSettings.Parse` and `ScenePostSettings.Parse` / `Create`; `errors` lists every problem with its path. */
export class SceneRenderSettingsError extends TypeError {
    /**
     * @param {RenderSettingsIssue[]} errors
     * @param {string} [path="settings.render"] - The settings the errors are about (`settings.post` for the post process).
     */
    constructor(errors, path = RENDER_SETTINGS_PATH) {
        super(`Invalid ${path}: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
        this.name = "SceneRenderSettingsError";
        this.errors = errors;
    }
}

/**
 * A scene's render settings: `settings.render` of a `.gfscene`, read by `Level3D.BuildFromScene`
 * (see the module comment above).
 */
export class SceneRenderSettings {
    /** The `RenderSettings` node's schema (CAN-02), as the engine classes' `static schema`: `settings.render`'s fields. */
    static schema = Object.freeze({ label: /** @type {const} */ ("Render"), fields: RENDER_SETTINGS_FIELDS });

    /**
     * The Render node's fields (see RENDER_SETTINGS_FIELDS), in inspector order: the `settings.render`
     * keys, then `post` (its `path` says it lives at `settings.post`).
     */
    static Fields() {
        return RENDER_SETTINGS_FIELDS;
    }

    /**
     * The values a renderer has when `settings.render` leaves a key out (fresh copies). Fields with
     * a `path` of their own (`post`) are not `settings.render` keys and are left out.
     * @returns {Required<RenderSettings>}
     */
    static Defaults() {
        return /** @type {Required<RenderSettings>} */ (Object.fromEntries(RENDER_SETTINGS_FIELDS.filter(field => !field.path).map(field => [field.key, structuredClone(field.default)])));
    }

    /**
     * Checks `settings.render`. Never throws. `undefined` (no `render`) is valid.
     * @param {unknown} value
     * @param {string} [path="settings.render"] - Prefix of the issue paths.
     * @returns {{valid: boolean, errors: RenderSettingsIssue[], warnings: RenderSettingsIssue[]}}
     */
    static Validate(value, path = RENDER_SETTINGS_PATH) {
        /** @type {RenderSettingsIssue[]} */
        const errors = [], warnings = [];
        const report = () => ({ valid: errors.length === 0, errors, warnings });
        if (value === undefined) return report();
        if (!isObject(value)) {
            errors.push({ path, message: "expected an object" });
            return report();
        }
        const render = /** @type {Record<string, unknown>} */ (value);
        const at = key => `${path}.${key}`;
        for (const key of Object.keys(render)) if (!/** @type {readonly string[]} */ (RENDER_SETTINGS_KEYS).includes(key)) warnings.push({ path: at(key), message: "unknown key (kept, ignored)" });
        if ("hdr" in render && typeof render.hdr !== "boolean") errors.push({ path: at("hdr"), message: "expected true or false" });
        if ("exposure" in render && !(typeof render.exposure === "number" && Number.isFinite(render.exposure) && render.exposure > 0))
            errors.push({ path: at("exposure"), message: "expected a finite number > 0" });
        if ("outputTransform" in render && !/** @type {readonly unknown[]} */ (OUTPUT_TRANSFORMS).includes(render.outputTransform))
            errors.push({ path: at("outputTransform"), message: `expected one of ${quoted([...OUTPUT_TRANSFORMS])}, got ${JSON.stringify(render.outputTransform)}` });
        if ("aa" in render && !/** @type {readonly unknown[]} */ (RENDER_AA_MODES).includes(render.aa))
            errors.push({ path: at("aa"), message: `expected one of ${quoted([...RENDER_AA_MODES])}, got ${JSON.stringify(render.aa)}` });
        if ("bloom" in render) {
            const bloom = ValidateBloom(render.bloom, at("bloom"));
            errors.push(...bloom.errors); warnings.push(...bloom.warnings);
        }
        if ("ao" in render) {
            const ao = ValidateAo(render.ao, at("ao"));
            errors.push(...ao.errors); warnings.push(...ao.warnings);
        }
        if ("volumetric" in render) {
            const volumetric = ValidateVolumetric(render.volumetric, at("volumetric"));
            errors.push(...volumetric.errors); warnings.push(...volumetric.warnings);
        }
        if ("ssr" in render) {
            const ssr = ValidateSsr(render.ssr, at("ssr"));
            errors.push(...ssr.errors); warnings.push(...ssr.warnings);
        }
        if ("taa" in render) {
            const taa = ValidateTaa(render.taa, at("taa"));
            errors.push(...taa.errors); warnings.push(...taa.warnings);
        }
        if ("localShadows" in render) {
            const local = ValidateLocalShadows(render.localShadows, at("localShadows"));
            errors.push(...local.errors); warnings.push(...local.warnings);
        }
        if ("contactShadows" in render) {
            const contact = ValidateContactShadows(render.contactShadows, at("contactShadows"));
            errors.push(...contact.errors); warnings.push(...contact.warnings);
        }
        for (const [key, validate] of /** @type {const} */ ([["motionBlur", ValidateMotionBlur], ["dof", ValidateDof], ["lensFlare", ValidateLensFlare], ["clusteredLighting", ValidateClusteredLighting]])) {
            if (!(key in render)) continue;
            const result = validate(render[key], at(key));
            errors.push(...result.errors); warnings.push(...result.warnings);
        }
        if ("batch" in render) this.#checkBatch(render.batch, at("batch"), errors, warnings);
        return report();
    }

    static #checkBatch(batch, path, errors, warnings) {
        if (typeof batch === "boolean") return;
        if (!isObject(batch)) return errors.push({ path, message: "expected true, false or { layers, chunkSize, instanceTints }" });
        for (const key of Object.keys(batch)) if (key !== "layers" && key !== "chunkSize" && key !== "instanceTints") warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
        if ("instanceTints" in batch && typeof batch.instanceTints !== "boolean") errors.push({ path: `${path}.instanceTints`, message: "expected true or false" });
        if ("layers" in batch && !(Array.isArray(batch.layers) && batch.layers.every(layer => typeof layer === "string" && layer)))
            errors.push({ path: `${path}.layers`, message: "expected an array of layer ids" });
        if ("chunkSize" in batch && !(typeof batch.chunkSize === "number" && Number.isFinite(batch.chunkSize) && batch.chunkSize > 0))
            errors.push({ path: `${path}.chunkSize`, message: "expected a finite number > 0" });
    }

    /**
     * Validates `settings.render` and returns its known fields (a copy), plus the warnings.
     * @param {unknown} value
     * @param {string} [path="settings.render"]
     * @returns {{settings: RenderSettings, warnings: RenderSettingsIssue[]}}
     * @throws {SceneRenderSettingsError} With every error and its path (e.g. `settings.render.outputTransform`).
     */
    static Parse(value, path = RENDER_SETTINGS_PATH) {
        const { errors, warnings } = this.Validate(value, path);
        if (errors.length) throw new SceneRenderSettingsError(errors);
        /** @type {Record<string, any>} */
        const settings = {};
        const render = /** @type {Record<string, any>} */ (value ?? {});
        for (const key of RENDER_SETTINGS_KEYS) if (key in render) settings[key] = structuredClone(render[key]);
        return { settings: /** @type {RenderSettings} */ (settings), warnings };
    }

    /**
     * Applies parsed settings to a renderer: `exposure`, `outputTransform`, `aa`, `bloom`, `ao`,
     * `volumetric`, `ssr`, `taa`, `localShadows`, `contactShadows`, `motionBlur`, `dof` and `lensFlare` are written in place; a different `hdr` needs a new renderer on the same canvas (the old one is
     * disposed; its clear colour, pixel ratio, resize mode, assets, anti-aliasing, bloom, ambient
     * occlusion, volumetric fog, screen-space reflections, TAA settings, local and contact shadows, probe budget and post process carry over). `batch` is not a renderer setting (see `Level3D.BuildFromScene`).
     * @param {WebGL3DRenderer} renderer
     * @param {RenderSettings} settings - From `Parse`.
     * @returns {{renderer: WebGL3DRenderer, recreated: boolean, status: RenderSettingsStatus}}
     */
    static Apply(renderer, settings) {
        /** @type {RenderSettingsIssue[]} */
        const warnings = [];
        const hadHdr = renderer.hdrStatus !== null;
        const hdrChanged = settings.hdr !== undefined && settings.hdr !== hadHdr;
        let next = renderer;
        if (hdrChanged) {
            next = new WebGL3DRenderer(renderer.canvas, {
                clearColor: renderer.clearColor,
                pixelRatio: renderer.pixelRatio,
                autoResize: renderer.autoResize,
                assets: renderer.assets,
                hdr: settings.hdr ?? hadHdr,
                antialias: renderer.antialias,
                aa: settings.aa ?? renderer.aa,
                bloom: settings.bloom !== undefined ? settings.bloom : renderer.bloom,
                ao: settings.ao !== undefined ? settings.ao : renderer.ao,
                volumetric: settings.volumetric !== undefined ? settings.volumetric : renderer.volumetric,
                ssr: settings.ssr !== undefined ? settings.ssr : renderer.ssr,
                taa: settings.taa !== undefined ? settings.taa : renderer.taa,
                localShadows: settings.localShadows !== undefined ? settings.localShadows : renderer.localShadows,
                contactShadows: settings.contactShadows !== undefined ? settings.contactShadows : renderer.contactShadows,
                motionBlur: settings.motionBlur !== undefined ? settings.motionBlur : renderer.motionBlur,
                dof: settings.dof !== undefined ? settings.dof : renderer.dof,
                lensFlare: settings.lensFlare !== undefined ? settings.lensFlare : renderer.lensFlare,
                clusteredLighting: settings.clusteredLighting !== undefined ? settings.clusteredLighting : renderer.clusteredLighting,
                probeBudget: renderer.probeBudget,
                exposure: settings.exposure ?? renderer.exposure,
                outputTransform: settings.outputTransform ?? renderer.outputTransform,
            });
            if (renderer.postProcess) next.SetPostProcess(renderer.postProcess);
            renderer.Dispose();
        } else {
            if (settings.exposure !== undefined) renderer.exposure = settings.exposure;
            if (settings.outputTransform !== undefined) renderer.outputTransform = settings.outputTransform;
            if (settings.aa !== undefined) renderer.aa = settings.aa;
            if (settings.bloom !== undefined) renderer.bloom = settings.bloom;
            if (settings.ao !== undefined) renderer.ao = settings.ao;
            if (settings.volumetric !== undefined) renderer.volumetric = settings.volumetric;
            if (settings.ssr !== undefined) renderer.ssr = settings.ssr;
            if (settings.taa !== undefined) renderer.taa = settings.taa;
            if (settings.localShadows !== undefined) renderer.localShadows = settings.localShadows;
            if (settings.contactShadows !== undefined) renderer.contactShadows = settings.contactShadows;
            if (settings.motionBlur !== undefined) renderer.motionBlur = settings.motionBlur;
            if (settings.dof !== undefined) renderer.dof = settings.dof;
            if (settings.lensFlare !== undefined) renderer.lensFlare = settings.lensFlare;
            if (settings.clusteredLighting !== undefined) renderer.clusteredLighting = settings.clusteredLighting;
        }

        const hdr = next.hdrStatus;
        if (settings.hdr && !next.hdrActive) warnings.push({ path: `${RENDER_SETTINGS_PATH}.hdr`, message: `HDR is unavailable (${hdr?.reason ?? "unknown"}); drawing LDR` });
        if (!next.hdrActive) for (const key of ["exposure", "outputTransform"])
            if (settings[key] !== undefined) warnings.push({ path: `${RENDER_SETTINGS_PATH}.${key}`, message: "applies only while HDR is active (kept on the renderer)" });
        const bloom = next.bloom;
        if (settings.bloom !== undefined && bloom?.enabled && !next.hdrActive && bloom.threshold >= 1)
            warnings.push({ path: `${RENDER_SETTINGS_PATH}.bloom`, message: "without HDR the frame never exceeds 1: a threshold ≥ 1 blooms nothing (use hdr: true or a lower threshold)" });
        return {
            renderer: next,
            recreated: next !== renderer,
            status: {
                hdr: settings.hdr === undefined ? null : { requested: settings.hdr, active: next.hdrActive, reason: hdr?.reason ?? null },
                exposure: next.exposure,
                outputTransform: next.outputTransform,
                aa: settings.aa === undefined ? null : { requested: settings.aa, mode: next.aa, canvas: Boolean(next.gl.getContextAttributes?.()?.antialias) },
                bloom: settings.bloom === undefined ? null : { requested: settings.bloom, active: Boolean(bloom?.enabled), hdr: Boolean(bloom?.enabled && next.hdrActive) },
                ao: settings.ao === undefined ? null : { requested: settings.ao, active: Boolean(next.ao?.enabled && next.ao.intensity > 0) },
                volumetric: settings.volumetric === undefined ? null
                    : { requested: settings.volumetric, active: Boolean(next.volumetric?.enabled && (next.volumetric.density > 0 || next.volumetric.heightDensity > 0)) },
                ssr: settings.ssr === undefined ? null : { requested: settings.ssr, active: Boolean(next.ssr?.enabled) },
                taa: settings.taa === undefined ? null : { requested: settings.taa, active: next.aa === "taa" },
                localShadows: settings.localShadows === undefined ? null : { requested: settings.localShadows, active: Boolean(next.localShadows?.enabled) },
                contactShadows: settings.contactShadows === undefined ? null : { requested: settings.contactShadows, active: Boolean(next.contactShadows?.enabled && next.contactShadows.intensity > 0) },
                motionBlur: settings.motionBlur === undefined ? null : { requested: settings.motionBlur, active: Boolean(next.motionBlur?.enabled && next.motionBlur.shutterAngle > 0) },
                dof: settings.dof === undefined ? null : { requested: settings.dof, active: Boolean(next.dof?.enabled) },
                lensFlare: settings.lensFlare === undefined ? null : { requested: settings.lensFlare, active: Boolean(next.lensFlare?.enabled) },
                clusteredLighting: settings.clusteredLighting === undefined ? null : { requested: settings.clusteredLighting, active: Boolean(next.clusteredLighting?.enabled) },
                warnings,
            },
        };
    }
}

/**
 * A scene's post process: `settings.post` of a `.gfscene` (SC1-23), read by `Level3D.BuildFromScene`
 * and applied with `WebGL3DRenderer.SetPostProcess`.
 *
 * ```json
 * "settings": { "post": { "shader": "invert", "properties": { "uAmount": 1 } } }
 * ```
 *
 * `shader` names a `.gfshader` in resources.json `shaders` whose domain is `post`; `properties` sets
 * its declared properties (a texture property may name a resources.json image). Left out, the
 * renderer's post process stays as it is (a game's own `SetPostProcess` included) and the frame is
 * unchanged; `null` removes it. The pass runs after the tone map, before grading and FXAA (see
 * docs/rendering/hdr-output.md, Pass order).
 */
export class ScenePostSettings {
    /**
     * Checks `settings.post` without the shader (its domain and properties are checked by `Create`).
     * Never throws. `undefined` (no `post`) and `null` (none) are valid.
     * @param {unknown} value
     * @param {string} [path="settings.post"] - Prefix of the issue paths.
     * @returns {{valid: boolean, errors: RenderSettingsIssue[], warnings: RenderSettingsIssue[]}}
     */
    static Validate(value, path = POST_SETTINGS_PATH) {
        /** @type {RenderSettingsIssue[]} */
        const errors = [], warnings = [];
        const report = () => ({ valid: errors.length === 0, errors, warnings });
        if (value === undefined || value === null) return report();
        if (!isObject(value)) {
            errors.push({ path, message: "expected null or { shader, properties }" });
            return report();
        }
        const post = /** @type {Record<string, unknown>} */ (value);
        const keys = POST_SETTINGS_FIELDS.map(field => field.key);
        for (const key of Object.keys(post)) if (!keys.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
        if (!(typeof post.shader === "string" && post.shader)) errors.push({ path: `${path}.shader`, message: "expected the name of a .gfshader of domain \"post\"" });
        if ("properties" in post && !isObject(post.properties)) errors.push({ path: `${path}.properties`, message: "expected an object of property values" });
        return report();
    }

    /**
     * Validates `settings.post` and returns a copy of it (null for `null`), plus the warnings.
     * @param {unknown} value
     * @param {string} [path="settings.post"]
     * @returns {{settings: PostSettings|null|undefined, warnings: RenderSettingsIssue[]}} `settings` is undefined without `post`.
     * @throws {SceneRenderSettingsError} With every error and its path (e.g. `settings.post.shader`).
     */
    static Parse(value, path = POST_SETTINGS_PATH) {
        const { errors, warnings } = this.Validate(value, path);
        if (errors.length) throw new SceneRenderSettingsError(errors, POST_SETTINGS_PATH);
        if (value === undefined || value === null) return { settings: /** @type {null|undefined} */ (value), warnings };
        const post = /** @type {Record<string, any>} */ (value);
        return { settings: { shader: post.shader, ...("properties" in post ? { properties: structuredClone(post.properties) } : {}) }, warnings };
    }

    /**
     * The post material of parsed settings: a `ShaderMaterial` of the named `.gfshader` with the
     * properties set (a texture property naming an image gets that image). A property the shader
     * does not declare is a warning (kept in the file, ignored).
     * @param {PostSettings|null} settings - From `Parse`.
     * @param {Object} [assets] - Asset resolver or AssetManager (resources.json `shaders`, `images`).
     * @param {string} [path="settings.post"]
     * @returns {{material: ShaderMaterial|null, warnings: RenderSettingsIssue[]}}
     * @throws {SceneRenderSettingsError} The shader is not loaded, not valid, not of domain `post`, or a value is wrong for its property.
     */
    static Create(settings, assets = null, path = POST_SETTINGS_PATH) {
        /** @type {RenderSettingsIssue[]} */
        const errors = [], warnings = [];
        if (!settings) return { material: null, warnings };
        const resolver = SceneManifest3D.Assets(assets);
        /** @type {(at: string, message: string) => never} */
        const fail = (at, message) => { errors.push({ path: at, message }); throw new SceneRenderSettingsError(errors, POST_SETTINGS_PATH); };
        const source = resolver.shader(settings.shader);
        if (source == null) fail(`${path}.shader`, `shader "${settings.shader}" is not loaded (list it in resources.json shaders)`);
        let asset;
        try { asset = ShaderAsset.Parse(source, { name: settings.shader }); } catch (error) { fail(`${path}.shader`, error.message); }
        if (asset.domain !== "post") fail(`${path}.shader`, `expected a shader of domain "post", "${settings.shader}" is "${asset.domain}"`);
        const material = new ShaderMaterial(/** @type {any} */ ({ shader: asset }));
        for (const [name, value] of Object.entries(settings.properties ?? {})) {
            const property = asset.GetProperty(name);
            if (!property) {
                warnings.push({ path: `${path}.properties.${name}`, message: `"${settings.shader}" declares no such property (kept, ignored)` });
                continue;
            }
            try {
                const texture = property.type === "texture" && typeof value === "string" ? resolver.texture(value) : null;
                material.SetProperty(name, texture ?? value);
            } catch (error) {
                errors.push({ path: `${path}.properties.${name}`, message: error.message });
            }
        }
        if (errors.length) throw new SceneRenderSettingsError(errors, POST_SETTINGS_PATH);
        return { material, warnings };
    }
}

/**
 * A scene's `settings.post` (SC1-23).
 * @typedef {Object} PostSettings
 * @property {string} shader - resources.json `shaders` name of a `.gfshader` whose domain is `post`.
 * @property {Object<string, unknown>} [properties] - Values for its declared properties, by name.
 */

/**
 * What `Level3D.BuildFromScene` applied from `settings.post` (`level.postStatus`).
 * @typedef {Object} PostSettingsStatus
 * @property {string|null} shader - The shader drawn, null for `post: null`.
 * @property {string[]} properties - The properties set from the scene.
 * @property {RenderSettingsIssue[]} warnings
 */

/**
 * @typedef {Object} RenderSettingsStatus
 * @property {{requested: boolean, active: boolean, reason: string|null}|null} hdr - Null when `hdr` was not set.
 *   `reason` names the LDR fallback ("no-extension"; later, on the first frame, "resolve-program"
 *   or "incomplete-framebuffer": read `renderer.hdrStatus` for the live state).
 * @property {number} exposure - The renderer's exposure after Apply.
 * @property {import("../Grading/OutputTransform.js").OutputTransform} outputTransform - The renderer's transform after Apply.
 * @property {{requested: string, mode: "msaa"|"none"|"fxaa"|"taa"|null, canvas: boolean}|null} aa - Null when `aa` was not set.
 *   `mode`: the renderer's `aa` after Apply; `canvas`: the context's antialias attribute (with "msaa"
 *   on a context without it, the frame is multisampled offscreen; "fxaa" and "none" do not use it).
 * @property {{requested: unknown, active: boolean, hdr: boolean}|null} bloom - Null when `bloom` was not set.
 *   `hdr`: the bloom runs on the scene-linear HDR frame (false: on the LDR frame, see Post/Bloom.js).
 * @property {{requested: unknown, active: boolean}|null} ao - Null when `ao` was not set. `active`: enabled with an intensity above 0.
 * @property {{requested: unknown, active: boolean}|null} [volumetric] - Null when `volumetric` was not set. `active`: the
 *   renderer's own fog is enabled with some density (false for `false` / null, which leave the scene's own to decide or turn it off).
 * @property {{requested: unknown, active: boolean}|null} [ssr] - Null when `ssr` was not set. `active`: enabled (it draws
 *   only in scenes with environment lighting, on opaque `brdf: "ggx"` materials).
 * @property {{requested: unknown, active: boolean}|null} [taa] - Null when `taa` was not set. `active`: the renderer's `aa` is "taa"
 *   (the settings are kept either way).
 * @property {{requested: unknown, active: boolean}|null} [localShadows] - Null when `localShadows` was not set. `active`: enabled
 *   (lights with `castShadow` cast).
 * @property {{requested: unknown, active: boolean}|null} [contactShadows] - Null when `contactShadows` was not set. `active`: enabled with an intensity above 0.
 * @property {{requested: unknown, active: boolean}|null} [motionBlur] - Null when `motionBlur` was not set (AAA-08). `active`: enabled with a shutter angle above 0.
 * @property {{requested: unknown, active: boolean}|null} [dof] - Null when `dof` was not set (AAA-08). `active`: enabled.
 * @property {{requested: unknown, active: boolean}|null} [lensFlare] - Null when `lensFlare` was not set (AAA-08). `active`: enabled.
 * @property {{requested: unknown, active: boolean}|null} [clusteredLighting] - Null when `clusteredLighting` was not set (#181). `active`: enabled.
 * @property {RenderSettingsIssue[]} warnings
 */

/**
 * One field of an engine schema (the `SceneComponents` field format): what an editor needs to
 * build an inspector row. `options` for `select`; `min`/`max`/`step` for `number` and `range`.
 * @typedef {Object} SchemaField
 * @property {string} key
 * @property {"number"|"range"|"boolean"|"string"|"select"|"color"|"vec2"|"vec3"|"json"|(string & {})} type
 * @property {unknown} default
 * @property {string} [description]
 * @property {number} [min]
 * @property {number} [max]
 * @property {number} [step]
 * @property {readonly string[]} [options]
 * @property {string} [unit] - `"rad"` for angles in radians.
 * @property {boolean} [alpha] - `false` for RGB colours (no alpha channel).
 * @property {string} [from] - `"transform"`: the value comes from the node's transform, not the component.
 * @property {readonly Readonly<SchemaField>[]} [fields] - For a `json` field whose object form has
 *   fields of its own (e.g. `bloom`, `post`): those fields.
 * @property {string} [resource] - For a `string` field naming a project resource: its resources.json
 *   kind (`"shader"`, `"vfx"`, `"data"`, `"atlasFrame"`).
 * @property {string} [domain] - For a `resource: "shader"` field: the shader domain it accepts
 *   (`"surface"`, `"unlit"` or `"post"`); a picker lists only those shaders.
 * @property {boolean} [required] - For a field of an object form: the object needs it (clearing it
 *   in an editor clears the whole value).
 * @property {string} [path] - Where the value sits in the scene document when it is not the
 *   schema's own object (e.g. `"settings.post"` for the Render node's `post`).
 */

/**
 * A scene's `settings.render` (SC1-02). Every field is optional; a field left out keeps the renderer as it is.
 * @typedef {Object} RenderSettings
 * @property {boolean} [hdr] - `WebGL3DRenderer({ hdr })`; a change recreates the renderer.
 * @property {number} [exposure] - Writable `renderer.exposure` (> 0; HDR resolve only).
 * @property {import("../Grading/OutputTransform.js").OutputTransform} [outputTransform] - Writable `renderer.outputTransform` (HDR resolve only).
 * @property {boolean|{layers?: string[], chunkSize?: number, instanceTints?: boolean}} [batch] - `SceneManifest3D.Create({ batch })`: instanced batching of static primitives.
 * @property {"msaa"|"none"|"fxaa"|"taa"} [aa] - Writable `renderer.aa` (H6, AAA-07 "taa"; no recreate).
 * @property {boolean|null|Partial<import("../Post/Bloom.js").BloomSettings>} [bloom] - Writable
 *   `renderer.bloom` (H5; no recreate): true, false / null, or an object over the defaults.
 * @property {boolean|null|Partial<import("../Post/Gtao.js").AoSettings>} [ao] - Writable
 *   `renderer.ao` (G7; no recreate): true, false / null, or an object over the defaults.
 * @property {boolean|null|Partial<import("../Post/Volumetric.js").VolumetricSettings>} [volumetric] - Writable
 *   `renderer.volumetric` (G15; no recreate): true, an object over the defaults, or false / null: the renderer
 *   has none (the scene's own, e.g. from its Environment, is drawn then).
 * @property {boolean|null|Partial<import("../Post/Ssr.js").SsrSettings>} [ssr] - Writable `renderer.ssr`
 *   (G14; no recreate): true, false / null, or an object over the defaults.
 * @property {boolean|null|Partial<import("../Post/Taa.js").TaaSettings>} [taa] - Writable `renderer.taa`
 *   (AAA-07; no recreate, used while `aa` is "taa"): true / null (the defaults) or an object over them.
 * @property {boolean|null|Partial<import("../Light/LocalShadows.js").LocalShadowSettings>} [localShadows] - Writable
 *   `renderer.localShadows` (AAA-09; no recreate): true (the defaults), false / null (none) or an object over the defaults.
 * @property {boolean|null|Partial<import("../Post/ContactShadows.js").ContactShadowSettings>} [contactShadows] - Writable
 *   `renderer.contactShadows` (AAA-09; no recreate): true, false / null, or an object over the defaults.
 * @property {boolean|null|Partial<import("../Post/MotionBlur.js").MotionBlurSettings>} [motionBlur] - Writable
 *   `renderer.motionBlur` (AAA-08; no recreate): true, false / null, or an object over the defaults.
 * @property {boolean|null|Partial<import("../Post/DepthOfField.js").DofSettings>} [dof] - Writable
 *   `renderer.dof` (AAA-08; no recreate): true, false / null, or an object over the defaults.
 * @property {boolean|null|Partial<import("../Post/LensFlare.js").LensFlareSettings>} [lensFlare] - Writable
 *   `renderer.lensFlare` (AAA-08; no recreate): true, false / null, or an object over the defaults.
 * @property {boolean|null|Partial<import("../Light/ClusteredLights.js").ClusteredLightingSettings>} [clusteredLighting] - Writable
 *   `renderer.clusteredLighting` (#181; no recreate): true, false / null, or an object over the defaults.
 */
