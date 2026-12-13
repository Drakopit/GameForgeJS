// @ts-check
import { OUTPUT_TRANSFORMS } from "../Grading/OutputTransform.js";
import { WebGL3DRenderer } from "../Renderer/WebGL3DRenderer.js";

/**
 * A scene's render settings: `settings.render` of a `.gfscene` (SC1-02), read by
 * `Level3D.BuildFromScene`.
 *
 * ```json
 * "settings": { "render": { "hdr": true, "exposure": 1.2, "outputTransform": "aces-fit-srgb", "batch": true, "aa": "msaa" } }
 * ```
 *
 * | Field             | Values                                        | Today                                                                 |
 * | ----------------- | --------------------------------------------- | --------------------------------------------------------------------- |
 * | `hdr`             | boolean                                       | `WebGL3DRenderer({ hdr })`; a change recreates the renderer           |
 * | `exposure`        | number > 0                                    | writable `renderer.exposure` (HDR resolve only)                       |
 * | `outputTransform` | `"none"`, `"aces-fit-gamma22"`, `"aces-fit-srgb"` | writable `renderer.outputTransform` (HDR resolve only)            |
 * | `batch`           | boolean or `{ layers?: string[], chunkSize?: number }` | `SceneManifest3D.Create({ batch })` (instanced static primitives) |
 * | `aa`              | `"msaa"`, `"none"`, `"fxaa"`                  | `WebGL3DRenderer({ antialias })`; `"fxaa"` is reserved for H6         |
 *
 * A field left out keeps what the level's renderer already has; a scene without `render` changes
 * nothing at all. Unknown keys are kept and reported as warnings (forward compatible).
 */

/** The accepted `aa` values. `"fxaa"` is reserved for H6 (it draws as `"msaa"` until then). */
export const RENDER_AA_MODES = Object.freeze(["msaa", "none", "fxaa"]);
/** The keys of `settings.render`. */
export const RENDER_SETTINGS_KEYS = Object.freeze(["hdr", "exposure", "outputTransform", "batch", "aa"]);
/** Where `settings.render` sits in a scene document (the prefix of every issue path). */
export const RENDER_SETTINGS_PATH = "settings.render";

/**
 * The schema of `settings.render` (CAN-02), in the `SceneComponents` field format, for editors to
 * build the scene's Render section from. The defaults are what a `WebGL3DRenderer` draws with when
 * the key is left out (`hdr` off, exposure 1, no output transform, MSAA, no batching): writing a
 * default changes nothing. `Validate` stays the authority on what is accepted.
 */
export const RENDER_SETTINGS_FIELDS = Object.freeze([
    { key: "hdr", type: "boolean", default: false, description: "Render into a half-float HDR target (falls back to LDR when the GPU lacks it). A change recreates the renderer." },
    { key: "exposure", type: "number", min: 0.01, step: 0.05, default: 1, description: "Scene-linear multiplier applied before the output transform (> 0). HDR only." },
    { key: "outputTransform", type: "select", options: OUTPUT_TRANSFORMS, default: "none", description: "Tone curve and display encode of the HDR resolve. HDR only." },
    { key: "aa", type: "select", options: RENDER_AA_MODES, default: "msaa", description: "Anti-aliasing. \"fxaa\" is reserved and draws as \"msaa\" for now." },
    { key: "batch", type: "json", default: false, description: "Instance static primitives that share mesh and material: true, false or { layers, chunkSize }." },
].map(Object.freeze));

/** @typedef {{path: string, message: string}} RenderSettingsIssue */
/**
 * @typedef {Object} RenderSettings
 * @property {boolean} [hdr]
 * @property {number} [exposure]
 * @property {"none"|"aces-fit-gamma22"|"aces-fit-srgb"} [outputTransform]
 * @property {boolean|{layers?: string[], chunkSize?: number}} [batch]
 * @property {"msaa"|"none"|"fxaa"} [aa]
 */

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const quoted = names => names.map(name => `"${name}"`).join(", ");

/** Thrown by `SceneRenderSettings.Parse`; `errors` lists every problem with its path. */
export class SceneRenderSettingsError extends TypeError {
    /** @param {RenderSettingsIssue[]} errors */
    constructor(errors) {
        super(`Invalid ${RENDER_SETTINGS_PATH}: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
        this.name = "SceneRenderSettingsError";
        this.errors = errors;
    }
}

export class SceneRenderSettings {
    /** The `settings.render` fields (see RENDER_SETTINGS_FIELDS), in inspector order. */
    static Fields() {
        return RENDER_SETTINGS_FIELDS;
    }

    /** The values a renderer has when `settings.render` leaves a key out (fresh copies). */
    static Defaults() {
        return Object.fromEntries(RENDER_SETTINGS_FIELDS.map(field => [field.key, structuredClone(field.default)]));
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
        for (const key of Object.keys(render)) if (!RENDER_SETTINGS_KEYS.includes(key)) warnings.push({ path: at(key), message: "unknown key (kept, ignored)" });
        if ("hdr" in render && typeof render.hdr !== "boolean") errors.push({ path: at("hdr"), message: "expected true or false" });
        if ("exposure" in render && !(typeof render.exposure === "number" && Number.isFinite(render.exposure) && render.exposure > 0))
            errors.push({ path: at("exposure"), message: "expected a finite number > 0" });
        if ("outputTransform" in render && !OUTPUT_TRANSFORMS.includes(/** @type {string} */ (render.outputTransform)))
            errors.push({ path: at("outputTransform"), message: `expected one of ${quoted([...OUTPUT_TRANSFORMS])}, got ${JSON.stringify(render.outputTransform)}` });
        if ("aa" in render) {
            if (!RENDER_AA_MODES.includes(/** @type {string} */ (render.aa))) errors.push({ path: at("aa"), message: `expected one of ${quoted([...RENDER_AA_MODES])}, got ${JSON.stringify(render.aa)}` });
            else if (render.aa === "fxaa") warnings.push({ path: at("aa"), message: '"fxaa" is reserved for H6; it draws as "msaa" until then' });
        }
        if ("batch" in render) this.#checkBatch(render.batch, at("batch"), errors, warnings);
        return report();
    }

    static #checkBatch(batch, path, errors, warnings) {
        if (typeof batch === "boolean") return;
        if (!isObject(batch)) return errors.push({ path, message: "expected true, false or { layers, chunkSize }" });
        for (const key of Object.keys(batch)) if (key !== "layers" && key !== "chunkSize") warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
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
     * Applies parsed settings to a renderer: `exposure` and `outputTransform` are written in place;
     * a different `hdr`, or an `aa` the renderer can honour but does not have, needs a new renderer
     * on the same canvas (the old one is disposed; its clear colour, pixel ratio, resize mode, assets
     * and post process carry over). `batch` is not a renderer setting (see `Level3D.BuildFromScene`).
     * @param {WebGL3DRenderer} renderer
     * @param {RenderSettings} settings - From `Parse`.
     * @returns {{renderer: WebGL3DRenderer, recreated: boolean, status: RenderSettingsStatus}}
     */
    static Apply(renderer, settings) {
        /** @type {RenderSettingsIssue[]} */
        const warnings = [];
        const hadHdr = renderer.hdrStatus !== null;
        const wantAntialias = settings.aa === undefined ? undefined : settings.aa !== "none";
        // Queried only for `aa`: without it Apply makes no GL call of its own.
        const contextAntialias = wantAntialias !== undefined && Boolean(renderer.gl.getContextAttributes?.()?.antialias);
        const hdrChanged = settings.hdr !== undefined && settings.hdr !== hadHdr;
        // The canvas's antialias is fixed when its WebGL context is created: asking for MSAA on a
        // context without it cannot be honoured by a new renderer either.
        const aaChanged = wantAntialias !== undefined && wantAntialias !== renderer.antialias && !(wantAntialias && !contextAntialias);
        let next = renderer;
        if (hdrChanged || aaChanged) {
            next = new WebGL3DRenderer(renderer.canvas, {
                clearColor: renderer.clearColor,
                pixelRatio: renderer.pixelRatio,
                autoResize: renderer.autoResize,
                assets: renderer.assets,
                hdr: settings.hdr ?? hadHdr,
                antialias: wantAntialias ?? renderer.antialias,
                exposure: settings.exposure ?? renderer.exposure,
                outputTransform: settings.outputTransform ?? renderer.outputTransform,
            });
            if (renderer.postProcess) next.SetPostProcess(renderer.postProcess);
            renderer.Dispose();
        } else {
            if (settings.exposure !== undefined) renderer.exposure = settings.exposure;
            if (settings.outputTransform !== undefined) renderer.outputTransform = settings.outputTransform;
        }

        const hdr = next.hdrStatus;
        if (settings.hdr && !next.hdrActive) warnings.push({ path: `${RENDER_SETTINGS_PATH}.hdr`, message: `HDR is unavailable (${hdr?.reason ?? "unknown"}); drawing LDR` });
        if (!next.hdrActive) for (const key of ["exposure", "outputTransform"])
            if (settings[key] !== undefined) warnings.push({ path: `${RENDER_SETTINGS_PATH}.${key}`, message: "applies only while HDR is active (kept on the renderer)" });
        if (wantAntialias && !contextAntialias)
            warnings.push({ path: `${RENDER_SETTINGS_PATH}.aa`, message: "the canvas's WebGL context was created without antialias; MSAA is unavailable" });
        if (wantAntialias === false && contextAntialias)
            warnings.push({ path: `${RENDER_SETTINGS_PATH}.aa`, message: "the canvas's WebGL context was created with antialias (a context attribute); only the renderer's offscreen targets drop MSAA until H6" });
        return {
            renderer: next,
            recreated: next !== renderer,
            status: {
                hdr: settings.hdr === undefined ? null : { requested: settings.hdr, active: next.hdrActive, reason: hdr?.reason ?? null },
                exposure: next.exposure,
                outputTransform: next.outputTransform,
                aa: settings.aa === undefined ? null : { requested: settings.aa, renderer: next.antialias, canvas: contextAntialias },
                warnings,
            },
        };
    }
}

/**
 * @typedef {Object} RenderSettingsStatus
 * @property {{requested: boolean, active: boolean, reason: string|null}|null} hdr - Null when `hdr` was not set.
 *   `reason` names the LDR fallback ("no-extension"; later, on the first frame, "resolve-program"
 *   or "incomplete-framebuffer": read `renderer.hdrStatus` for the live state).
 * @property {number} exposure - The renderer's exposure after Apply.
 * @property {"none"|"aces-fit-gamma22"|"aces-fit-srgb"} outputTransform - The renderer's transform after Apply.
 * @property {{requested: string, renderer: boolean, canvas: boolean}|null} aa - Null when `aa` was not set.
 *   `renderer`: its offscreen targets are multisampled; `canvas`: the context attribute.
 * @property {RenderSettingsIssue[]} warnings
 */
