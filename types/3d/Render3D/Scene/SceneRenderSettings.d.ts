/** The accepted `aa` values (H6, see `WebGL3DRenderer.aa`). */
export const RENDER_AA_MODES: readonly ["msaa", "none", "fxaa"];
/** The keys of `settings.render`. */
export const RENDER_SETTINGS_KEYS: readonly ["hdr", "exposure", "outputTransform", "batch", "aa", "bloom"];
/** Where `settings.render` sits in a scene document (the prefix of every issue path). */
export const RENDER_SETTINGS_PATH: "settings.render";

/**
 * One field of an engine schema (the `SceneComponents` field format): what an editor needs to
 * build an inspector row. `options` for `select`; `min`/`max`/`step` for `number` and `range`.
 */
export type SchemaField = {
    key: string;
    type: "number" | "range" | "boolean" | "string" | "select" | "color" | "vec2" | "vec3" | "json" | string;
    default: unknown;
    description?: string;
    min?: number;
    max?: number;
    step?: number;
    options?: readonly string[];
    /** `"rad"` for angles in radians. */
    unit?: string;
    /** `false` for RGB colours (no alpha channel). */
    alpha?: boolean;
    /** `"transform"`: the value comes from the node's transform, not the component. */
    from?: string;
    /** For a `json` field whose object form has fields of its own (e.g. `bloom`): those fields. */
    fields?: readonly Readonly<SchemaField>[];
};

/**
 * The schema of `settings.render` (CAN-02): hdr, exposure, outputTransform, aa, batch, bloom. The
 * defaults are what a `WebGL3DRenderer` draws with when the key is left out (except that an explicit
 * `aa: "msaa"` also multisamples HDR and post frames). `bloom` is a `json` field with sub-`fields`.
 * `Validate` stays the authority.
 */
export const RENDER_SETTINGS_FIELDS: readonly Readonly<SchemaField>[];

export type RenderSettingsIssue = { path: string; message: string };

/** A scene's `settings.render` (SC1-02). Every field is optional; a field left out keeps the renderer as it is. */
export type RenderSettings = {
    /** `WebGL3DRenderer({ hdr })`; a change recreates the renderer. */
    hdr?: boolean;
    /** Writable `renderer.exposure` (> 0; HDR resolve only). */
    exposure?: number;
    /** Writable `renderer.outputTransform` (HDR resolve only). */
    outputTransform?: "none" | "aces-fit-gamma22" | "aces-fit-srgb";
    /** `SceneManifest3D.Create({ batch })`: instanced batching of static primitives. */
    batch?: boolean | { layers?: string[]; chunkSize?: number };
    /** Writable `renderer.aa` (H6; no recreate). */
    aa?: "msaa" | "none" | "fxaa";
    /** Writable `renderer.bloom` (H5; no recreate): true, false / null, or an object over the defaults. */
    bloom?: boolean | null | Partial<import("../Post/Bloom.js").BloomSettings>;
};

export type RenderSettingsStatus = {
    /** Null when `hdr` was not set. `reason` names the LDR fallback. */
    hdr: { requested: boolean; active: boolean; reason: string | null } | null;
    exposure: number;
    outputTransform: "none" | "aces-fit-gamma22" | "aces-fit-srgb";
    /** Null when `aa` was not set. `mode`: the renderer's `aa` after Apply; `canvas`: the context's antialias attribute. */
    aa: { requested: string; mode: "msaa" | "none" | "fxaa" | null; canvas: boolean } | null;
    /** Null when `bloom` was not set. `hdr`: the bloom runs on the scene-linear HDR frame (false: on the LDR frame). */
    bloom: { requested: unknown; active: boolean; hdr: boolean } | null;
    warnings: RenderSettingsIssue[];
};

/** Thrown by `SceneRenderSettings.Parse`; `errors` lists every problem with its path. */
export class SceneRenderSettingsError extends TypeError {
    constructor(errors: RenderSettingsIssue[]);
    errors: RenderSettingsIssue[];
}

/**
 * A scene's render settings: `settings.render` of a `.gfscene`, read by `Level3D.BuildFromScene`.
 * A scene without `render` changes nothing at all; unknown keys are kept and reported as warnings.
 */
export class SceneRenderSettings {
    /** The `RenderSettings` node's schema (CAN-02), as the engine classes' `static schema`. */
    static schema: Readonly<{ label: "Render"; fields: readonly Readonly<SchemaField>[] }>;
    /** The `settings.render` fields (see RENDER_SETTINGS_FIELDS), in inspector order. */
    static Fields(): readonly Readonly<SchemaField>[];
    /** The values a renderer has when `settings.render` leaves a key out (fresh copies). */
    static Defaults(): Required<RenderSettings>;
    /** Checks `settings.render`. Never throws. `undefined` (no `render`) is valid. */
    static Validate(value: unknown, path?: string): { valid: boolean; errors: RenderSettingsIssue[]; warnings: RenderSettingsIssue[] };
    /** Validates and returns the known fields (a copy); throws a SceneRenderSettingsError naming each path. */
    static Parse(value: unknown, path?: string): { settings: RenderSettings; warnings: RenderSettingsIssue[] };
    /**
     * Applies parsed settings: `exposure`, `outputTransform`, `aa` and `bloom` in place; a different
     * `hdr` recreates the renderer on the same canvas (the old one is disposed; aa, bloom and the
     * post process carry over).
     */
    static Apply(renderer: import("../Renderer/WebGL3DRenderer.js").WebGL3DRenderer, settings: RenderSettings): {
        renderer: import("../Renderer/WebGL3DRenderer.js").WebGL3DRenderer;
        recreated: boolean;
        status: RenderSettingsStatus;
    };
}
