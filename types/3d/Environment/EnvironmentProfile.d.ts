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
export const ENVIRONMENT_SCHEMA: "gameforge.environment/1";
export const ENVIRONMENT_SCHEMA_FAMILY: "gameforge.environment";
export const ENVIRONMENT_SCHEMA_VERSION: 1;
/** Thrown by `EnvironmentProfile.Parse` for an invalid profile; `errors` lists every problem. */
export class EnvironmentProfileError extends Error {
    /** @param {ProfileIssue[]} errors */
    constructor(errors: ProfileIssue[]);
    errors: ProfileIssue[];
}
/**
 * A validated environment profile. `document` is the JSON exactly as given (the editor's
 * source of truth); the runtime reads it through an Environment.
 */
export class EnvironmentProfile {
    /**
     * Checks a profile against the contract. Never throws.
     * @param {unknown} json
     * @returns {ProfileReport}
     */
    static Validate(json: unknown): ProfileReport;
    /**
     * Validates and wraps a profile.
     * @param {unknown} json
     * @returns {EnvironmentProfile}
     * @throws {EnvironmentProfileError}
     */
    static Parse(json: unknown): EnvironmentProfile;
    /**
     * The profile as JSON, exactly as it was given (unknown keys and value forms kept).
     * @param {EnvironmentProfile|Object} profile
     * @returns {Object}
     */
    static Serialize(profile: EnvironmentProfile | any): any;
    /**
     * Applies overrides to a profile document (objects merge key by key, other values and arrays
     * replace), e.g. a scene's `{ "profile": "hearthvale", "overrides": { "time": { "phase": 0.8 } } }`.
     * @param {Object} document
     * @param {Object} [overrides]
     * @returns {Object} A new document.
     */
    static Merge(document: any, overrides?: any): any;
    /**
     * A minimal valid profile: a fixed mid-morning gradient sky.
     * @returns {Object}
     */
    static Default(): any;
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
    static Fields(): {
        path: string;
        type: string;
        kind: "value" | "curve";
        constantType?: string;
        min?: number;
        max?: number;
        options?: string[];
        nullable?: boolean;
        allowsSky?: boolean;
        layers?: string;
        layerTypes?: string[];
        accept?: string[];
        default?: any;
        unit?: string;
        description?: string;
    }[];
    /**
     * Editable fields of one layer type (paths relative to the layer definition), in the same
     * format as `Fields()`: the common keys (`type`, `id`, `name`, `enabled`, `minQuality`,
     * `seed`) then the type's own `fields`. Types registered without `fields` list only the
     * common keys; unknown types give an empty list.
     * @param {string} type
     * @returns {ReturnType<typeof EnvironmentProfile.Fields>}
     */
    static LayerFields(type: string): ReturnType<typeof EnvironmentProfile.Fields>;
    /** The four layers of a profile, as named in the contract. */
    static get Layers(): string[];
    /** @param {Object} document - A profile that passed Validate. */
    constructor(document: any);
    /** @type {Record<string, any>} */
    document: Record<string, any>;
    name: any;
    /** @type {ProfileIssue[]} Validation warnings (unknown keys, unregistered types). */
    warnings: ProfileIssue[];
}
export type ProfileIssue = {
    path: string;
    message: string;
};
export type ProfileReport = {
    valid: boolean;
    errors: ProfileIssue[];
    warnings: ProfileIssue[];
};
