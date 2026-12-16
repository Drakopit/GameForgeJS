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
export const RENDER_AA_MODES: readonly ["msaa", "none", "fxaa", "taa"];
/** The keys of `settings.render`. */
export const RENDER_SETTINGS_KEYS: readonly ["hdr", "exposure", "outputTransform", "batch", "aa", "bloom", "ao", "volumetric", "ssr", "taa", "localShadows", "contactShadows", "motionBlur", "dof", "lensFlare", "clusteredLighting"];
/** Where `settings.render` sits in a scene document (the prefix of every issue path). */
export const RENDER_SETTINGS_PATH: "settings.render";
/** Where the scene's post process sits in a scene document (SC1-23, see `ScenePostSettings`). */
export const POST_SETTINGS_PATH: "settings.post";
/**
 * The fields of `settings.post`'s object form (SC1-23): the `.gfshader` (a resources.json `shaders`
 * name whose domain is `post`) and values for its declared properties.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const POST_SETTINGS_FIELDS: readonly Readonly<SchemaField>[];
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
export const RENDER_SETTINGS_FIELDS: readonly Readonly<SchemaField>[];
/** Thrown by `SceneRenderSettings.Parse` and `ScenePostSettings.Parse` / `Create`; `errors` lists every problem with its path. */
export class SceneRenderSettingsError extends TypeError {
    /**
     * @param {RenderSettingsIssue[]} errors
     * @param {string} [path="settings.render"] - The settings the errors are about (`settings.post` for the post process).
     */
    constructor(errors: RenderSettingsIssue[], path?: string);
    errors: RenderSettingsIssue[];
}
/**
 * A scene's render settings: `settings.render` of a `.gfscene`, read by `Level3D.BuildFromScene`
 * (see the module comment above).
 */
export class SceneRenderSettings {
    /** The `RenderSettings` node's schema (CAN-02), as the engine classes' `static schema`: `settings.render`'s fields. */
    static schema: Readonly<{
        label: "Render";
        fields: readonly Readonly<SchemaField>[];
    }>;
    /**
     * The Render node's fields (see RENDER_SETTINGS_FIELDS), in inspector order: the `settings.render`
     * keys, then `post` (its `path` says it lives at `settings.post`).
     */
    static Fields(): readonly Readonly<SchemaField>[];
    /**
     * The values a renderer has when `settings.render` leaves a key out (fresh copies). Fields with
     * a `path` of their own (`post`) are not `settings.render` keys and are left out.
     * @returns {Required<RenderSettings>}
     */
    static Defaults(): Required<RenderSettings>;
    /**
     * Checks `settings.render`. Never throws. `undefined` (no `render`) is valid.
     * @param {unknown} value
     * @param {string} [path="settings.render"] - Prefix of the issue paths.
     * @returns {{valid: boolean, errors: RenderSettingsIssue[], warnings: RenderSettingsIssue[]}}
     */
    static Validate(value: unknown, path?: string): {
        valid: boolean;
        errors: RenderSettingsIssue[];
        warnings: RenderSettingsIssue[];
    };
    /**
     * Validates `settings.render` and returns its known fields (a copy), plus the warnings.
     * @param {unknown} value
     * @param {string} [path="settings.render"]
     * @returns {{settings: RenderSettings, warnings: RenderSettingsIssue[]}}
     * @throws {SceneRenderSettingsError} With every error and its path (e.g. `settings.render.outputTransform`).
     */
    static Parse(value: unknown, path?: string): {
        settings: RenderSettings;
        warnings: RenderSettingsIssue[];
    };
    /**
     * Applies parsed settings to a renderer: `exposure`, `outputTransform`, `aa`, `bloom`, `ao`,
     * `volumetric`, `ssr`, `taa`, `localShadows`, `contactShadows`, `motionBlur`, `dof` and `lensFlare` are written in place; a different `hdr` needs a new renderer on the same canvas (the old one is
     * disposed; its clear colour, pixel ratio, resize mode, assets, anti-aliasing, bloom, ambient
     * occlusion, volumetric fog, screen-space reflections, TAA settings, local and contact shadows, probe budget and post process carry over). `batch` is not a renderer setting (see `Level3D.BuildFromScene`).
     * @param {WebGL3DRenderer} renderer
     * @param {RenderSettings} settings - From `Parse`.
     * @returns {{renderer: WebGL3DRenderer, recreated: boolean, status: RenderSettingsStatus}}
     */
    static Apply(renderer: WebGL3DRenderer, settings: RenderSettings): {
        renderer: WebGL3DRenderer;
        recreated: boolean;
        status: RenderSettingsStatus;
    };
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
    static Validate(value: unknown, path?: string): {
        valid: boolean;
        errors: RenderSettingsIssue[];
        warnings: RenderSettingsIssue[];
    };
    /**
     * Validates `settings.post` and returns a copy of it (null for `null`), plus the warnings.
     * @param {unknown} value
     * @param {string} [path="settings.post"]
     * @returns {{settings: PostSettings|null|undefined, warnings: RenderSettingsIssue[]}} `settings` is undefined without `post`.
     * @throws {SceneRenderSettingsError} With every error and its path (e.g. `settings.post.shader`).
     */
    static Parse(value: unknown, path?: string): {
        settings: PostSettings | null | undefined;
        warnings: RenderSettingsIssue[];
    };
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
    static Create(settings: PostSettings | null, assets?: any, path?: string): {
        material: ShaderMaterial | null;
        warnings: RenderSettingsIssue[];
    };
}
export type RenderSettingsIssue = {
    path: string;
    message: string;
};
/**
 * A scene's `settings.post` (SC1-23).
 */
export type PostSettings = {
    /**
     * - resources.json `shaders` name of a `.gfshader` whose domain is `post`.
     */
    shader: string;
    /**
     * - Values for its declared properties, by name.
     */
    properties?: {
        [x: string]: unknown;
    };
};
/**
 * What `Level3D.BuildFromScene` applied from `settings.post` (`level.postStatus`).
 */
export type PostSettingsStatus = {
    /**
     * - The shader drawn, null for `post: null`.
     */
    shader: string | null;
    /**
     * - The properties set from the scene.
     */
    properties: string[];
    warnings: RenderSettingsIssue[];
};
export type RenderSettingsStatus = {
    /**
     * - Null when `hdr` was not set.
     * `reason` names the LDR fallback ("no-extension"; later, on the first frame, "resolve-program"
     * or "incomplete-framebuffer": read `renderer.hdrStatus` for the live state).
     */
    hdr: {
        requested: boolean;
        active: boolean;
        reason: string | null;
    } | null;
    /**
     * - The renderer's exposure after Apply.
     */
    exposure: number;
    /**
     * - The renderer's transform after Apply.
     */
    outputTransform: import("../Grading/OutputTransform.js").OutputTransform;
    /**
     * - Null when `aa` was not set.
     * `mode`: the renderer's `aa` after Apply; `canvas`: the context's antialias attribute (with "msaa"
     * on a context without it, the frame is multisampled offscreen; "fxaa" and "none" do not use it).
     */
    aa: {
        requested: string;
        mode: "msaa" | "none" | "fxaa" | "taa" | null;
        canvas: boolean;
    } | null;
    /**
     * - Null when `bloom` was not set.
     * `hdr`: the bloom runs on the scene-linear HDR frame (false: on the LDR frame, see Post/Bloom.js).
     */
    bloom: {
        requested: unknown;
        active: boolean;
        hdr: boolean;
    } | null;
    /**
     * - Null when `ao` was not set. `active`: enabled with an intensity above 0.
     */
    ao: {
        requested: unknown;
        active: boolean;
    } | null;
    /**
     * - Null when `volumetric` was not set. `active`: the
     * renderer's own fog is enabled with some density (false for `false` / null, which leave the scene's own to decide or turn it off).
     */
    volumetric?: {
        requested: unknown;
        active: boolean;
    } | null;
    /**
     * - Null when `ssr` was not set. `active`: enabled (it draws
     * only in scenes with environment lighting, on opaque `brdf: "ggx"` materials).
     */
    ssr?: {
        requested: unknown;
        active: boolean;
    } | null;
    /**
     * - Null when `taa` was not set. `active`: the renderer's `aa` is "taa"
     * (the settings are kept either way).
     */
    taa?: {
        requested: unknown;
        active: boolean;
    } | null;
    /**
     * - Null when `localShadows` was not set. `active`: enabled
     * (lights with `castShadow` cast).
     */
    localShadows?: {
        requested: unknown;
        active: boolean;
    } | null;
    /**
     * - Null when `contactShadows` was not set. `active`: enabled with an intensity above 0.
     */
    contactShadows?: {
        requested: unknown;
        active: boolean;
    } | null;
    /**
     * - Null when `motionBlur` was not set (AAA-08). `active`: enabled with a shutter angle above 0.
     */
    motionBlur?: {
        requested: unknown;
        active: boolean;
    } | null;
    /**
     * - Null when `dof` was not set (AAA-08). `active`: enabled.
     */
    dof?: {
        requested: unknown;
        active: boolean;
    } | null;
    /**
     * - Null when `lensFlare` was not set (AAA-08). `active`: enabled.
     */
    lensFlare?: {
        requested: unknown;
        active: boolean;
    } | null;
    /**
     * - Null when `clusteredLighting` was not set (#181). `active`: enabled.
     */
    clusteredLighting?: {
        requested: unknown;
        active: boolean;
    } | null;
    warnings: RenderSettingsIssue[];
};
/**
 * One field of an engine schema (the `SceneComponents` field format): what an editor needs to
 * build an inspector row. `options` for `select`; `min`/`max`/`step` for `number` and `range`.
 */
export type SchemaField = {
    key: string;
    type: "number" | "range" | "boolean" | "string" | "select" | "color" | "vec2" | "vec3" | "json" | (string & {});
    default: unknown;
    description?: string;
    min?: number;
    max?: number;
    step?: number;
    options?: readonly string[];
    /**
     * - `"rad"` for angles in radians.
     */
    unit?: string;
    /**
     * - `false` for RGB colours (no alpha channel).
     */
    alpha?: boolean;
    /**
     * - `"transform"`: the value comes from the node's transform, not the component.
     */
    from?: string;
    /**
     * - For a `json` field whose object form has
     * fields of its own (e.g. `bloom`, `post`): those fields.
     */
    fields?: readonly Readonly<SchemaField>[];
    /**
     * - For a `string` field naming a project resource: its resources.json
     * kind (`"shader"`, `"vfx"`, `"data"`, `"atlasFrame"`).
     */
    resource?: string;
    /**
     * - For a `resource: "shader"` field: the shader domain it accepts
     * (`"surface"`, `"unlit"` or `"post"`); a picker lists only those shaders.
     */
    domain?: string;
    /**
     * - For a field of an object form: the object needs it (clearing it
     * in an editor clears the whole value).
     */
    required?: boolean;
    /**
     * - Where the value sits in the scene document when it is not the
     * schema's own object (e.g. `"settings.post"` for the Render node's `post`).
     */
    path?: string;
};
/**
 * A scene's `settings.render` (SC1-02). Every field is optional; a field left out keeps the renderer as it is.
 */
export type RenderSettings = {
    /**
     * - `WebGL3DRenderer({ hdr })`; a change recreates the renderer.
     */
    hdr?: boolean;
    /**
     * - Writable `renderer.exposure` (> 0; HDR resolve only).
     */
    exposure?: number;
    /**
     * - Writable `renderer.outputTransform` (HDR resolve only).
     */
    outputTransform?: import("../Grading/OutputTransform.js").OutputTransform;
    /**
     * - `SceneManifest3D.Create({ batch })`: instanced batching of static primitives.
     */
    batch?: boolean | {
        layers?: string[];
        chunkSize?: number;
        instanceTints?: boolean;
    };
    /**
     * - Writable `renderer.aa` (H6, AAA-07 "taa"; no recreate).
     */
    aa?: "msaa" | "none" | "fxaa" | "taa";
    /**
     * - Writable
     * `renderer.bloom` (H5; no recreate): true, false / null, or an object over the defaults.
     */
    bloom?: boolean | null | Partial<import("../Post/Bloom.js").BloomSettings>;
    /**
     * - Writable
     * `renderer.ao` (G7; no recreate): true, false / null, or an object over the defaults.
     */
    ao?: boolean | null | Partial<import("../Post/Gtao.js").AoSettings>;
    /**
     * - Writable
     * `renderer.volumetric` (G15; no recreate): true, an object over the defaults, or false / null: the renderer
     * has none (the scene's own, e.g. from its Environment, is drawn then).
     */
    volumetric?: boolean | null | Partial<import("../Post/Volumetric.js").VolumetricSettings>;
    /**
     * - Writable `renderer.ssr`
     * (G14; no recreate): true, false / null, or an object over the defaults.
     */
    ssr?: boolean | null | Partial<import("../Post/Ssr.js").SsrSettings>;
    /**
     * - Writable `renderer.taa`
     * (AAA-07; no recreate, used while `aa` is "taa"): true / null (the defaults) or an object over them.
     */
    taa?: boolean | null | Partial<import("../Post/Taa.js").TaaSettings>;
    /**
     * - Writable
     * `renderer.localShadows` (AAA-09; no recreate): true (the defaults), false / null (none) or an object over the defaults.
     */
    localShadows?: boolean | null | Partial<import("../Light/LocalShadows.js").LocalShadowSettings>;
    /**
     * - Writable
     * `renderer.contactShadows` (AAA-09; no recreate): true, false / null, or an object over the defaults.
     */
    contactShadows?: boolean | null | Partial<import("../Post/ContactShadows.js").ContactShadowSettings>;
    /**
     * - Writable
     * `renderer.motionBlur` (AAA-08; no recreate): true, false / null, or an object over the defaults.
     */
    motionBlur?: boolean | null | Partial<import("../Post/MotionBlur.js").MotionBlurSettings>;
    /**
     * - Writable
     * `renderer.dof` (AAA-08; no recreate): true, false / null, or an object over the defaults.
     */
    dof?: boolean | null | Partial<import("../Post/DepthOfField.js").DofSettings>;
    /**
     * - Writable
     * `renderer.lensFlare` (AAA-08; no recreate): true, false / null, or an object over the defaults.
     */
    lensFlare?: boolean | null | Partial<import("../Post/LensFlare.js").LensFlareSettings>;
    /**
     * - Writable
     * `renderer.clusteredLighting` (#181; no recreate): true, false / null, or an object over the defaults.
     */
    clusteredLighting?: boolean | null | Partial<import("../Light/ClusteredLights.js").ClusteredLightingSettings>;
};
import { WebGL3DRenderer } from "../Renderer/WebGL3DRenderer.js";
import { ShaderMaterial } from "../Material/ShaderMaterial.js";
