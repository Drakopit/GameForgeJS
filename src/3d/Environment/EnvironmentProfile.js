// @ts-check
import { ValidateCurve } from "./EnvironmentCurve.js";
import { EnvironmentLayerType, EnvironmentLayerTypes, COMMON_LAYER_KEYS, LAYER_GROUPS } from "./EnvironmentLayers.js";
import { SkyTypeNames } from "../Render3D/Sky/Sky.js";
import { num, curve, color, choice, text, flag, integer, object, COMMON_LAYER_FIELDS } from "./EnvironmentSpec.js";

/**
 * Environment profile contract, `schema: "gameforge.environment/1"`.
 *
 * A profile is plain JSON, reusable across scenes (a `*.gfenv.json` asset listed in
 * resources.json `jsons`, referenced by a scene's `settings.environment`) or written inline. It
 * describes the look of a place over a day in four layers, and never the playable world:
 *
 * ```json
 * {
 *   "schema": "gameforge.environment/1",
 *   "name": "hearthvale-day",
 *   "time": { "mode": "cycle", "phase": 0.42, "dayLength": 2880 },
 *   "sky": {
 *     "type": "procedural",
 *     "zenith": [[0, "#0b1230"], [0.5, "#3f78c8"]], "horizon": [[0, "#1d2440"], [0.5, "#b7d3e8"]],
 *     "sun": { "azimuth": 140, "maxElevation": 55, "color": "#ffe3b0", "intensity": [[0.2, 0], [0.5, 1.4], [0.8, 0]] },
 *     "bodies": [{ "type": "stars", "minQuality": 2 }]
 *   },
 *   "atmosphere": {
 *     "fog": { "mode": "exp", "color": "sky", "density": 0.02, "height": { "density": 0.08, "base": 0, "falloff": 0.6 } },
 *     "volumetric": { "density": 0.015, "anisotropy": 0.6, "lightScattering": [[0.25, 2], [0.4, 1]], "steps": 24, "maxDistance": 80 },
 *     "wind": { "direction": [1, 0.3], "strength": 0.4 },
 *     "layers": [{ "type": "clouds", "coverage": 0.4, "minQuality": 2 }]
 *   },
 *   "distant": { "layers": [{ "type": "parallax", "image": "hills", "parallax": 0.2 }] },
 *   "lighting": { "ambient": { "intensity": [[0, 0.08], [0.5, 0.25]] }, "hemisphere": { "sky": "#9ec3e6", "ground": "#4a5a3a" } }
 * }
 * ```
 *
 * Optional blocks added within version 1 (absent: nothing changes): sky bodies `sun`, `moon`,
 * `stars`; atmosphere layer `clouds`; distant layer `parallax` (silhouette bands); and a final
 * colour `grading` pass (`{ "tint": "#fff2e0", "contrast": 1.05, "saturation": 1.1, "lift": 0.02,
 * "gamma": 1, "gain": 1, "vignette": 0.15, "lut": "warm-lut" }`, quality 1+ by default); and image-based
 * lighting `lighting.ibl` (`{ "image": "sky" | "<resources.json image of a .hdr>", "intensity": 1,
 * "rotation": 0 }`, see Environment: an EnvironmentLight for `brdf: "ggx"` materials); and
 * `weather.wetness` (0..1, a curve: how wet the ground is; materials with `wetResponse` take it,
 * see Environment); and `atmosphere.volumetric` (G15 raymarched volumetric fog with light shafts:
 * `{ enabled, minQuality, density, heightDensity, height, heightFalloff, anisotropy, lightScattering,
 * color, noise, noiseScale, noiseSpeed, steps, maxDistance, localLights }`, quality 2+ by default; see
 * Environment and Render3D/Post/Volumetric.js).
 *
 * Values marked *curve* are constant or keyed over the day phase (see EnvironmentCurve.js).
 * Within version 1, unknown keys are kept and reported as warnings (forward compatibility);
 * a different major version is an error. `Serialize(Parse(json))` returns the same JSON.
 */
export const ENVIRONMENT_SCHEMA = "gameforge.environment/1";
export const ENVIRONMENT_SCHEMA_FAMILY = "gameforge.environment";
export const ENVIRONMENT_SCHEMA_VERSION = 1;

/** @typedef {{path: string, message: string}} ProfileIssue */
/** @typedef {{valid: boolean, errors: ProfileIssue[], warnings: ProfileIssue[]}} ProfileReport */

// Field specs: kind, constraints and the editor field type each one maps to (EnvironmentSpec.js).
/** The profile layout (also the source of `EnvironmentProfile.Fields()` for editors). */
const SPEC = object({
    schema: text(),
    name: text(),
    description: text(),
    time: object({
        mode: choice("fixed", "cycle", "shared"),
        phase: num(0, 1, "range"),
        dayLength: num(1, 1e7),
        speed: num(0, 1e4),
        epoch: num(),
        seed: integer(),
    }),
    sky: object({
        type: { kind: "sky-type", editor: "select" },
        zenith: color(), horizon: color(), ground: color(),
        exponent: num(0.01, 16),
        sunGlow: curve(0, 64),
        haze: curve(0, 8),
        exposure: curve(0, 64),
        rotation: num(-360, 360, "range"),
        orthographic: object({ fov: num(1, 170, "range"), pitch: { kind: "number-or-null", min: -89, max: 89, editor: "range" } }),
        cross: text("image"),
        image: text("image"),
        images: object({ px: text("image"), nx: text("image"), py: text("image"), ny: text("image"), pz: text("image"), nz: text("image") }),
        source: text("code"),
        uniforms: { kind: "uniforms", editor: "json" },
        sun: object({
            azimuth: num(-360, 360, "range"),
            maxElevation: num(0, 90, "range"),
            elevation: curve(-90, 90),
            color: color(),
            intensity: curve(0, 64),
        }),
        bodies: { kind: "layers", group: "sky", editor: "json" },
    }),
    atmosphere: object({
        fog: object({
            mode: choice("linear", "exp", "exp2", "none"),
            color: { kind: "color-curve-or-sky", editor: "gradient" },
            near: num(0), far: num(0),
            density: curve(0, 10),
            height: object({ density: curve(0, 10), base: num(), falloff: num(0.0001, 100) }),
        }),
        wind: object({ direction: { kind: "vec2", editor: "vec2" }, strength: curve(0, 100), gust: num(0, 100) }),
        // G15 (AAA-03): raymarched volumetric fog with light shafts (see Render3D/Post/Volumetric.js).
        volumetric: object({
            enabled: { ...flag(), default: true, description: "Draw the volumetric fog (false keeps the values for later)" },
            minQuality: { ...integer(0, 3), default: 2, description: "Lowest Environment quality that draws it" },
            density: { ...curve(0, 10), default: 0.02, description: "Constant extinction per unit (as an exp fog's density)" },
            heightDensity: { ...curve(0, 10), default: 0, description: "Extra extinction at `height`, thinning out above it" },
            height: { ...num(), default: 0, description: "World height where heightDensity applies in full" },
            heightFalloff: { ...num(0.0001, 100), default: 0.5, description: "How fast the height part thins out per unit" },
            anisotropy: { ...num(-0.95, 0.95, "range"), default: 0.6, description: "Henyey-Greenstein g: > 0 scatters forward (shafts towards the sun)" },
            lightScattering: { ...curve(0, 64), default: 1, description: "Multiplier of the sunlight (and local light) scattered in the fog" },
            color: { ...color(), description: "Ambient in-scattered colour; left out: the fog colour" },
            noise: { ...num(0, 1, "range"), default: 0, description: "Patchiness: how much 3D noise varies the density" },
            noiseScale: { ...num(0.0001, 100), default: 0.1, description: "Noise frequency per unit" },
            noiseSpeed: { ...num(0, 100), default: 1, description: "Multiplier of the wind that scrolls the noise" },
            steps: { ...integer(4, 128), default: 24, description: "March segments per half-resolution pixel" },
            maxDistance: { ...num(0.01, 1e6), default: 64, description: "Marched distance (shadowed shafts end there)" },
            localLights: { ...flag(), default: false, description: "Point and spot lights scatter in the fog too" },
        }),
        layers: { kind: "layers", group: "atmosphere", editor: "json" },
    }),
    distant: object({ layers: { kind: "layers", group: "distant", editor: "json" } }),
    lighting: object({
        sun: object({ drive: { kind: "boolean", editor: "boolean" }, minElevation: num(0, 90, "range") }),
        ambient: object({ color: color(), intensity: curve(0, 16) }),
        hemisphere: object({ sky: color(), ground: color(), intensity: curve(0, 16) }),
        background: { kind: "color-curve-or-sky", editor: "gradient" },
        ibl: object({
            image: {
                kind: "image-or-sky", editor: "image", accept: [".hdr"], default: "sky",
                description: "Image-based lighting source: \"sky\" (the profile's sky) or a resources.json image of an equirect .hdr panorama",
            },
            intensity: { ...curve(0, 16), default: 1, description: "Multiplier of the environment's radiance (brdf: \"ggx\" materials)" },
            rotation: { ...num(-360, 360, "range"), default: 0, unit: "deg", description: "Rotation of the environment about the world up axis" },
        }),
    }),
    weather: object({
        wetness: {
            ...curve(0, 1), default: 0,
            description: "How wet the ground is, 0..1 (a curve over the day): materials with wetResponse take it as their wetness (brdf: \"ggx\" puddles fill with it)",
        },
    }),
    grading: object({
        enabled: flag(),
        minQuality: integer(0, 3),
        exposure: curve(0, 16),
        tint: color(),
        contrast: curve(0, 4),
        saturation: curve(0, 4),
        lift: num(-1, 1, "range"),
        gamma: num(0.1, 10, "range"),
        gain: num(0, 4, "range"),
        vignette: num(0, 1, "range"),
        lut: text("image"),
        lutStrength: num(0, 1, "range"),
    }),
});

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const join = (path, key) => (path ? `${path}.${key}` : key);

function check(spec, value, path, report) {
    const error = message => report.errors.push({ path, message });
    switch (spec.kind) {
        case "object": {
            if (!isObject(value)) return error("expected an object");
            for (const [key, child] of Object.entries(value)) {
                const field = spec.fields[key];
                if (!field) { report.warnings.push({ path: join(path, key), message: "unknown key (kept, ignored)" }); continue; }
                check(field, child, join(path, key), report);
            }
            return;
        }
        case "string": if (typeof value !== "string") error("expected a string"); return;
        case "boolean": if (typeof value !== "boolean") error("expected true or false"); return;
        case "integer":
            if (!Number.isInteger(value)) return error("expected an integer");
            if (value < (spec.min ?? -Infinity) || value > (spec.max ?? Infinity)) error(`${value} is outside ${spec.min}..${spec.max}`);
            return;
        case "number":
        case "number-or-null":
            if (value === null && spec.kind === "number-or-null") return;
            if (typeof value !== "number" || !Number.isFinite(value)) return error("expected a number");
            if (value < spec.min || value > spec.max) error(`${value} is outside ${spec.min}..${spec.max}`);
            return;
        case "enum": if (!spec.options.includes(value)) error(`expected one of ${spec.options.join(", ")}`); return;
        case "vec2": if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite)) error("expected [x, z]"); return;
        case "curve": for (const message of ValidateCurve(value, "number", spec)) error(message); return;
        case "color-curve": for (const message of ValidateCurve(value, "color")) error(message); return;
        case "color-curve-or-sky": if (value !== "sky") for (const message of ValidateCurve(value, "color")) error(message); return;
        case "image-or-sky": if (typeof value !== "string" || !value) error('expected "sky" or an image name'); return;
        case "sky-type":
            if (typeof value !== "string") return error("expected a sky type name");
            if (!SkyTypeNames().includes(value)) report.warnings.push({ path, message: `sky type "${value}" is not registered here (it draws nothing until it is)` });
            return;
        case "uniforms":
            if (!isObject(value)) return error("expected { uniformName: number | number[] }");
            for (const [name, uniform] of Object.entries(value)) {
                const ok = (typeof uniform === "number" && Number.isFinite(uniform)) || (Array.isArray(uniform) && uniform.length <= 16 && uniform.every(Number.isFinite));
                if (!/^[A-Za-z_]\w*$/.test(name) || !ok) report.errors.push({ path: join(path, name), message: "expected a GLSL name with a number or number[]" });
            }
            return;
        case "layers": return checkLayers(spec.group, value, path, report);
    }
}

function checkLayers(group, value, path, report) {
    if (!Array.isArray(value)) return report.errors.push({ path, message: "expected an array of layers" });
    const ids = new Set();
    value.forEach((layer, index) => {
        const at = `${path}[${index}]`;
        if (!isObject(layer)) return report.errors.push({ path: at, message: "expected a layer object" });
        if (typeof layer.type !== "string" || !layer.type) return report.errors.push({ path: `${at}.type`, message: "expected a layer type" });
        if (layer.id !== undefined) {
            if (typeof layer.id !== "string") report.errors.push({ path: `${at}.id`, message: "expected a string" });
            else if (ids.has(layer.id)) report.errors.push({ path: `${at}.id`, message: `duplicate layer id "${layer.id}"` });
            else ids.add(layer.id);
        }
        if (layer.enabled !== undefined && typeof layer.enabled !== "boolean") report.errors.push({ path: `${at}.enabled`, message: "expected true or false" });
        if (layer.minQuality !== undefined && !(Number.isInteger(layer.minQuality) && layer.minQuality >= 0 && layer.minQuality <= 3))
            report.errors.push({ path: `${at}.minQuality`, message: "expected a quality level 0..3" });
        const type = EnvironmentLayerType(layer.type);
        if (!type) return report.warnings.push({ path: `${at}.type`, message: `layer type "${layer.type}" is not registered here (it does nothing until it is)` });
        if (type.group !== group) return report.errors.push({ path: `${at}.type`, message: `"${layer.type}" is a ${type.group} layer, not a ${group} one` });
        if (type.keys) for (const key of Object.keys(layer)) {
            if (!COMMON_LAYER_KEYS.includes(key) && !type.keys.includes(key)) report.warnings.push({ path: `${at}.${key}`, message: "unknown key (kept, ignored)" });
        }
        if (type.fields) for (const [key, spec] of Object.entries(type.fields)) {
            if (layer[key] !== undefined) check(spec, layer[key], `${at}.${key}`, report);
        }
        for (const message of type.Validate?.(layer) ?? []) report.errors.push({ path: at, message });
    });
}

/** Field descriptors of a spec (see EnvironmentProfile.Fields). */
function walkFields(spec, path, fields) {
    if (spec.kind === "object") { for (const [key, child] of Object.entries(spec.fields)) walkFields(child, join(path, key), fields); return; }
    if (path === "schema") return;
    const curveField = spec.kind === "curve" || spec.kind.startsWith("color-curve");
    const options = spec.kind === "enum" ? spec.options : spec.kind === "sky-type" ? SkyTypeNames() : undefined;
    const layerTypes = spec.kind === "layers" ? EnvironmentLayerTypes().filter(entry => entry.group === spec.group).map(entry => entry.type) : undefined;
    fields.push({
        path, type: spec.editor, kind: curveField ? "curve" : "value",
        ...(curveField ? { constantType: spec.kind === "curve" ? "number" : "color" } : {}),
        ...(Number.isFinite(spec.min) ? { min: spec.min } : {}), ...(Number.isFinite(spec.max) ? { max: spec.max } : {}),
        ...(options ? { options } : {}), ...(spec.kind === "number-or-null" ? { nullable: true } : {}),
        ...(spec.kind === "color-curve-or-sky" || spec.kind === "image-or-sky" ? { allowsSky: true } : {}), ...(spec.group ? { layers: spec.group } : {}),
        ...(layerTypes ? { layerTypes } : {}), ...(spec.accept ? { accept: [...spec.accept] } : {}),
        ...(spec.default !== undefined ? { default: spec.default } : {}), ...(spec.unit ? { unit: spec.unit } : {}),
        ...(spec.description ? { description: spec.description } : {}),
    });
}

/** Thrown by `EnvironmentProfile.Parse` for an invalid profile; `errors` lists every problem. */
export class EnvironmentProfileError extends Error {
    /** @param {ProfileIssue[]} errors */
    constructor(errors) {
        super(`Invalid environment profile: ${errors.map(issue => `${issue.path || "(root)"}: ${issue.message}`).join("; ")}`);
        this.name = "EnvironmentProfileError";
        this.errors = errors;
    }
}

/**
 * A validated environment profile. `document` is the JSON exactly as given (the editor's
 * source of truth); the runtime reads it through an Environment.
 */
export class EnvironmentProfile {
    /** @param {Object} document - A profile that passed Validate. */
    constructor(document) {
        /** @type {Record<string, any>} */
        this.document = structuredClone(document);
        this.name = this.document.name ?? "";
        /** @type {ProfileIssue[]} Validation warnings (unknown keys, unregistered types). */
        this.warnings = [];
    }

    /**
     * Checks a profile against the contract. Never throws.
     * @param {unknown} json
     * @returns {ProfileReport}
     */
    static Validate(json) {
        /** @type {ProfileReport} */
        const report = { valid: false, errors: [], warnings: [] };
        if (!isObject(json)) {
            report.errors.push({ path: "", message: "a profile is a JSON object" });
            return report;
        }
        const document = /** @type {Record<string, any>} */ (json);
        const schema = document.schema;
        const match = typeof schema === "string" ? /^gameforge\.environment\/(\d+)$/.exec(schema) : null;
        if (!match) {
            report.errors.push({ path: "schema", message: `expected "${ENVIRONMENT_SCHEMA}"` });
            return report;
        }
        if (Number(match[1]) !== ENVIRONMENT_SCHEMA_VERSION) {
            report.errors.push({ path: "schema", message: `version ${match[1]} is not supported (this engine reads version ${ENVIRONMENT_SCHEMA_VERSION})` });
            return report;
        }
        if ("world" in document) report.errors.push({ path: "world", message: "the playable world (grid, collision, picking) is never part of an environment profile" });
        check(SPEC, document, "", report);
        report.warnings = report.warnings.filter(issue => issue.path !== "world");
        const time = document.time;
        if (time?.mode === "shared" && time.dayLength === undefined) report.warnings.push({ path: "time.dayLength", message: "shared time without dayLength uses the default (1200 s)" });
        const sky = document.sky;
        if (sky?.type === "cubemap" && !sky.cross && !sky.images) report.errors.push({ path: "sky", message: "a cubemap sky needs `cross` or `images` (px, nx, py, ny, pz, nz)" });
        if (sky?.type === "cubemap" && sky.images && ["px", "nx", "py", "ny", "pz", "nz"].some(face => typeof sky.images[face] !== "string"))
            report.errors.push({ path: "sky.images", message: "needs all six faces: px, nx, py, ny, pz, nz" });
        if (sky?.type === "equirect" && typeof sky.image !== "string") report.errors.push({ path: "sky.image", message: "an equirect sky needs an image" });
        if (sky?.type === "shader" && !(typeof sky.source === "string" && /\bgfSky\s*\(/.test(sky.source)))
            report.errors.push({ path: "sky.source", message: "a shader sky needs GLSL defining vec3 gfSky(vec3 direction)" });
        const fog = document.atmosphere?.fog;
        if (fog && (fog.mode ?? "linear") === "linear" && Number.isFinite(fog.near) && Number.isFinite(fog.far) && fog.far <= fog.near)
            report.errors.push({ path: "atmosphere.fog.far", message: "linear fog needs far > near" });
        report.valid = report.errors.length === 0;
        return report;
    }

    /**
     * Validates and wraps a profile.
     * @param {unknown} json
     * @returns {EnvironmentProfile}
     * @throws {EnvironmentProfileError}
     */
    static Parse(json) {
        const report = this.Validate(json);
        if (!report.valid) throw new EnvironmentProfileError(report.errors);
        const profile = new EnvironmentProfile(/** @type {Object} */ (json));
        profile.warnings = report.warnings;
        return profile;
    }

    /**
     * The profile as JSON, exactly as it was given (unknown keys and value forms kept).
     * @param {EnvironmentProfile|Object} profile
     * @returns {Object}
     */
    static Serialize(profile) {
        return structuredClone(profile instanceof EnvironmentProfile ? profile.document : profile);
    }

    /**
     * Applies overrides to a profile document (objects merge key by key, other values and arrays
     * replace), e.g. a scene's `{ "profile": "hearthvale", "overrides": { "time": { "phase": 0.8 } } }`.
     * @param {Object} document
     * @param {Object} [overrides]
     * @returns {Object} A new document.
     */
    static Merge(document, overrides) {
        const merge = (base, patch) => {
            if (!isObject(base) || !isObject(patch)) return structuredClone(patch);
            const out = structuredClone(base);
            for (const [key, value] of Object.entries(patch)) out[key] = key in out ? merge(out[key], value) : structuredClone(value);
            return out;
        };
        return overrides ? merge(document, overrides) : structuredClone(document);
    }

    /**
     * A minimal valid profile: a fixed mid-morning gradient sky.
     * @returns {Object}
     */
    static Default() {
        return {
            schema: ENVIRONMENT_SCHEMA,
            name: "default",
            time: { mode: "fixed", phase: 0.4 },
            sky: { type: "gradient", zenith: "#3d6fb6", horizon: "#b9d1e4", ground: "#5b6152", sunGlow: 0.3 },
        };
    }

    /**
     * Editable fields for a generated inspector (the editor's "Environment & Sky" panel), one per
     * leaf, in the editor's inspector vocabulary (`component-form.js` / SceneComponents):
     * `type` is `string`, `number`, `range`, `select`, `boolean`, `vec2`, `color`, `curve`,
     * `gradient`, `image`, `json` or `code`.
     *
     * Time-of-day fields have `kind: "curve"`: their value is either a constant (edited with
     * `constantType`, `color` or `number`) or keyed over the day phase (edited with `type`,
     * `gradient` or `curve`, in the editor's `[[t, value], ...]` format), so the inspector can
     * offer a constant ↔ curve toggle. Other fields have `kind: "value"`. `allowsSky` marks
     * colours that also accept the literal "sky" (follow the sky's horizon), `nullable` fields
     * accept null, `layers` names the layer group of a layer list and `layerTypes` the types
     * registered for it (their fields: `LayerFields(type)`). Some fields also give `default` (the
     * value an editor writes when the author adds the field), `unit`, `description` and, for
     * images, `accept` (the file extensions they take, e.g. `[".hdr"]` for `lighting.ibl.image`,
     * which `allowsSky` too). EnvironmentProfile.Validate stays the source of truth for what is valid.
     * @returns {{path: string, type: string, kind: "value"|"curve", constantType?: string, min?: number, max?: number, options?: string[], nullable?: boolean, allowsSky?: boolean, layers?: string, layerTypes?: string[], accept?: string[], default?: any, unit?: string, description?: string}[]}
     */
    static Fields() {
        const fields = [];
        walkFields(SPEC, "", fields);
        return fields;
    }

    /**
     * Editable fields of one layer type (paths relative to the layer definition), in the same
     * format as `Fields()`: the common keys (`type`, `id`, `name`, `enabled`, `minQuality`,
     * `seed`) then the type's own `fields`. Types registered without `fields` list only the
     * common keys; unknown types give an empty list.
     * @param {string} type
     * @returns {ReturnType<typeof EnvironmentProfile.Fields>}
     */
    static LayerFields(type) {
        const definition = EnvironmentLayerType(type);
        if (!definition) return [];
        const fields = [];
        walkFields(object({ ...COMMON_LAYER_FIELDS, ...(definition.fields ?? {}) }), "", fields);
        return fields;
    }

    /** The four layers of a profile, as named in the contract. */
    static get Layers() {
        return [...LAYER_GROUPS, "world"];
    }
}
