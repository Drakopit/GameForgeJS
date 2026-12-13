/**
 * A scene's render settings: `settings.render` of a `.gfscene` (SC1-02), read by
 * `Level3D.BuildFromScene`.
 *
 * ```json
 * "settings": { "render": { "hdr": true, "exposure": 1.2, "outputTransform": "aces-fit-srgb", "batch": true, "aa": "fxaa", "bloom": { "intensity": 0.4 } } }
 * ```
 *
 * | Field             | Values                                        | Today                                                                 |
 * | ----------------- | --------------------------------------------- | --------------------------------------------------------------------- |
 * | `hdr`             | boolean                                       | `WebGL3DRenderer({ hdr })`; a change recreates the renderer           |
 * | `exposure`        | number > 0                                    | writable `renderer.exposure` (HDR resolve only)                       |
 * | `outputTransform` | `"none"`, `"aces-fit-gamma22"`, `"aces-fit-srgb"` | writable `renderer.outputTransform` (HDR resolve only)            |
 * | `batch`           | boolean or `{ layers?: string[], chunkSize?: number }` | `SceneManifest3D.Create({ batch })` (instanced static primitives) |
 * | `aa`              | `"msaa"`, `"none"`, `"fxaa"`                  | writable `renderer.aa` (H6; no recreate)                              |
 * | `bloom`           | boolean or `{ enabled?, threshold?, knee?, intensity?, radius?, levels? }` | writable `renderer.bloom` (H5; no recreate) |
 *
 * A field left out keeps what the level's renderer already has; a scene without `render` changes
 * nothing at all. Unknown keys are kept and reported as warnings (forward compatible).
 */
/** The accepted `aa` values (H6, see `WebGL3DRenderer.aa`). */
export const RENDER_AA_MODES: readonly ["msaa", "none", "fxaa"];
/** The keys of `settings.render`. */
export const RENDER_SETTINGS_KEYS: readonly ["hdr", "exposure", "outputTransform", "batch", "aa", "bloom"];
/** Where `settings.render` sits in a scene document (the prefix of every issue path). */
export const RENDER_SETTINGS_PATH: "settings.render";
/**
 * The schema of `settings.render` (CAN-02), in the `SceneComponents` field format, for editors to
 * build the scene's Render section from. The defaults are what a `WebGL3DRenderer` draws with when
 * the key is left out (`hdr` off, exposure 1, no output transform, MSAA, no batching, no bloom):
 * writing a default changes nothing, with one exception: an explicit `aa: "msaa"` also multisamples
 * the HDR and post targets, which a scene without `aa` leaves single-sampled (the pre-H6 frames).
 * `bloom` is a `json` field whose object form has its own fields (`fields`: BLOOM_FIELDS), for an
 * editor to show as a sub-group. `Validate` stays the authority on what is accepted.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const RENDER_SETTINGS_FIELDS: readonly Readonly<SchemaField>[];
/** Thrown by `SceneRenderSettings.Parse`; `errors` lists every problem with its path. */
export class SceneRenderSettingsError extends TypeError {
    /** @param {RenderSettingsIssue[]} errors */
    constructor(errors: RenderSettingsIssue[]);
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
    /** The `settings.render` fields (see RENDER_SETTINGS_FIELDS), in inspector order. */
    static Fields(): readonly Readonly<SchemaField>[];
    /**
     * The values a renderer has when `settings.render` leaves a key out (fresh copies).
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
     * Applies parsed settings to a renderer: `exposure`, `outputTransform`, `aa` and `bloom` are
     * written in place; a different `hdr` needs a new renderer on the same canvas (the old one is
     * disposed; its clear colour, pixel ratio, resize mode, assets, anti-aliasing, bloom and post
     * process carry over). `batch` is not a renderer setting (see `Level3D.BuildFromScene`).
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
export type RenderSettingsIssue = {
    path: string;
    message: string;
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
    outputTransform: "none" | "aces-fit-gamma22" | "aces-fit-srgb";
    /**
     * - Null when `aa` was not set.
     * `mode`: the renderer's `aa` after Apply; `canvas`: the context's antialias attribute (with "msaa"
     * on a context without it, the frame is multisampled offscreen; "fxaa" and "none" do not use it).
     */
    aa: {
        requested: string;
        mode: "msaa" | "none" | "fxaa" | null;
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
     * fields of its own (e.g. `bloom`): those fields.
     */
    fields?: readonly Readonly<SchemaField>[];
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
    outputTransform?: "none" | "aces-fit-gamma22" | "aces-fit-srgb";
    /**
     * - `SceneManifest3D.Create({ batch })`: instanced batching of static primitives.
     */
    batch?: boolean | {
        layers?: string[];
        chunkSize?: number;
    };
    /**
     * - Writable `renderer.aa` (H6; no recreate).
     */
    aa?: "msaa" | "none" | "fxaa";
    /**
     * - Writable
     * `renderer.bloom` (H5; no recreate): true, false / null, or an object over the defaults.
     */
    bloom?: boolean | null | Partial<import("../Post/Bloom.js").BloomSettings>;
};
import { WebGL3DRenderer } from "../Renderer/WebGL3DRenderer.js";
