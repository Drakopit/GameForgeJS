/**
 * Quality profiles (MF-16): named sets of overrides a game declares once, in its configuration
 * (`config/game.config.json` → `quality`), and the engine applies to every scene it builds
 * (`Level3D.BuildFromScene`), without copying the scene:
 *
 * ```json
 * "quality": {
 *   "default": "high",
 *   "profiles": {
 *     "high": { "renderer": { "pixelRatio": 1 } },
 *     "low": {
 *       "renderer": { "pixelRatio": 0.75 },
 *       "render": { "aa": "fxaa", "ssr": { "enabled": false }, "volumetric": { "steps": 14 } },
 *       "post": { "properties": { "grain": 0 } },
 *       "lights": { "directional": { "shadowMapSize": 1024, "shadowCascades": 1 } },
 *       "materials": { "standard": { "puddleRipples": 0 } },
 *       "planarReflection": null,
 *       "components": {
 *         "Grass": { "density": { "scale": 0.35, "decimals": 2 } },
 *         "ParticleEmitter": { "maxParticles": { "scale": 0.45, "min": 1, "decimals": 0 } },
 *         "Water": { "planarReflection": false }
 *       }
 *     }
 *   }
 * }
 * ```
 *
 * - `renderer`: the level renderer's own settings: `pixelRatio` (drawing-buffer pixels per CSS pixel).
 * - `render`: over the scene's `settings.render` (objects merge key by key, other values replace).
 * - `post`: over the scene's `settings.post` (`properties` merge; `null` removes the post process).
 * - `lights`: by light type, over the fields of every `Light` component of that type.
 * - `materials`: by material type (`MaterialSchema`: standard, toon, surface, water, foliage), over
 *   the fields of every `Material` component of that type (a `Material` without `type` is standard).
 * - `planarReflection`: over the scene's `settings.planarReflection` (`{ height, resolution }`,
 *   merged key by key); `null` leaves the scene's plane out (no mirror plane, as if the scene had
 *   none). It never adds a plane to a scene without one.
 * - `components`: by component name, over the fields of every node component of that name. A
 *   number field takes a value or a rule `{ scale, min?, max?, decimals? }`: the authored value
 *   (or the field's default) times `scale`, rounded to `decimals` places, then kept within `min` and `max`.
 *
 * Profiles never add a component, a light or a plane: they change the ones the scene has. Every key is
 * checked against the engine's schemas when the configuration is read (`Validate`, `Of`): an
 * unknown section, light type, component or field, a value of the wrong type, or a missing value
 * (`undefined`) is an error naming its path (`quality.profiles.low.lights.directional.shadowMapSize`),
 * never a silent change. A scene built without a profile (or with one that sets nothing) is exactly
 * the scene as authored.
 *
 * A game picks the profile with `QualityProfiles.Of(config).Use(name)` (a level's `qualityProfiles`)
 * before it builds the scene; `default` is the one used until then ("" : none). `Use(name,
 * overrides)` puts the game's own settings (an options menu, a debug switch) on top of the
 * profile, checked the same way (`QualityProfile.With`).
 *
 * @example
 * const quality = level.qualityProfiles;            // QualityProfiles.Of(context.config)
 * quality.Use(quality.Has(name) ? name : quality.default);
 * level.BuildFromScene("swamp_scene");              // built with that profile
 */
/** The sections of a profile. */
export const QUALITY_PROFILE_KEYS: readonly ["renderer", "render", "post", "lights", "materials", "planarReflection", "components"];
/** The keys of a profile's `renderer` section. */
export const QUALITY_RENDERER_KEYS: readonly ["pixelRatio"];
/**
 * The fields of the scene's `settings.planarReflection` a profile may set (the `SceneComponents`
 * field format): the mirror plane's `height` (m) and `resolution`, the reflection target's share of
 * the canvas (`WebGL3DRenderer` clamps it to 0.1..1).
 */
export const QUALITY_PLANAR_REFLECTION_FIELDS: readonly (Readonly<{
    key: "height";
    type: "number";
    default: 0;
    description: "Height of the horizontal mirror plane (m).";
}> | Readonly<{
    key: "resolution";
    type: "range";
    min: 0.1;
    max: 1;
    default: 0.5;
    description: "The reflection's size as a share of the canvas.";
}>)[];
/** The keys of a number field's scale rule. */
export const QUALITY_SCALE_KEYS: readonly ["scale", "min", "max", "decimals"];
/** Where the profiles sit in a game's configuration (the prefix of every issue path). */
export const QUALITY_CONFIG_PATH: "quality";
/** @typedef {{path: string, message: string}} QualityIssue */
/** Thrown by `QualityProfiles.Of` / `FromConfig` and `Use`; `errors` lists every problem with its path. */
export class QualityProfileError extends TypeError {
    /** @param {QualityIssue[]} errors */
    constructor(errors: QualityIssue[]);
    /** @type {QualityIssue[]} */
    errors: QualityIssue[];
}
/** One validated quality profile (see `QualityProfiles`). Read-only. */
export class QualityProfile {
    /**
     * @param {string} name
     * @param {Record<string, any>} spec - A valid profile (`QualityProfiles.Validate`).
     */
    constructor(name: string, spec: Record<string, any>);
    /** @type {string} */
    name: string;
    /** @type {Readonly<Record<string, any>>} The profile as declared (a copy). */
    spec: Readonly<Record<string, any>>;
    /** @type {Readonly<{pixelRatio?: number}>} */
    renderer: Readonly<{
        pixelRatio?: number;
    }>;
    /** @type {Record<string, any>|undefined} */
    render: Record<string, any> | undefined;
    /** @type {Record<string, any>|null|undefined} */
    post: Record<string, any> | null | undefined;
    /** @type {Record<string, Record<string, any>>} */
    lights: Record<string, Record<string, any>>;
    /** @type {Record<string, Record<string, any>>} */
    materials: Record<string, Record<string, any>>;
    /** @type {Record<string, any>|null|undefined} */
    planarReflection: Record<string, any> | null | undefined;
    /** @type {Record<string, Record<string, any>>} */
    components: Record<string, Record<string, any>>;
    /** True when the profile changes no node component, light or material. */
    keepsNodes: boolean;
    /**
     * This profile with `overrides` (a profile spec, validated the same way) on top: a game's own
     * settings over a preset (an options menu, a debug switch). `render` and `post` merge as over
     * a scene, `renderer` keys, `planarReflection` keys and each light type's, material type's and
     * component's fields replace (`planarReflection: null` removes the plane).
     * @param {Record<string, any>} overrides
     * @param {string} [path="quality.overrides"] - Prefix of the issue paths.
     * @returns {QualityProfile}
     * @throws {QualityProfileError}
     */
    With(overrides: Record<string, any>, path?: string): QualityProfile;
    /**
     * A scene's `settings.render` under this profile (a new object; the scene's own when the
     * profile has no `render`).
     * @param {Record<string, any>|undefined} render
     */
    Render(render: Record<string, any> | undefined): any;
    /**
     * A scene's `settings.post` under this profile (`null` removes it; `properties` merge).
     * @param {Record<string, any>|null|undefined} post
     */
    Post(post: Record<string, any> | null | undefined): any;
    /**
     * A scene's `settings.planarReflection` under this profile (a new object): `null` leaves the
     * plane out; fields merge over the scene's. A scene without a plane keeps none (the profile
     * never adds one: a water's own plane, SC1-17, stays the fallback).
     * @param {Record<string, any>|null|undefined} plane
     * @returns {Record<string, any>|null|undefined}
     */
    PlanarReflection(plane: Record<string, any> | null | undefined): Record<string, any> | null | undefined;
    /**
     * Applies the profile's light, material and component overrides to a node's components, in place: pass
     * a fresh copy (`SceneDocument.Components` does), never the scene's own objects.
     * @param {Record<string, Record<string, any>>} components
     * @returns {Record<string, Record<string, any>>} `components`.
     */
    ApplyComponents(components: Record<string, Record<string, any>>): Record<string, Record<string, any>>;
}
/** A game's quality profiles (its configuration's `quality`) and the one in use. */
export class QualityProfiles {
    /**
     * Every problem of a configuration's `quality` (`{ default, profiles }`). Never throws.
     * @param {unknown} quality
     * @param {string} [path="quality"]
     * @returns {{valid: boolean, errors: QualityIssue[]}}
     */
    static Validate(quality: unknown, path?: string): {
        valid: boolean;
        errors: QualityIssue[];
    };
    /**
     * The profiles of a configuration's `quality`.
     * @param {unknown} quality
     * @throws {QualityProfileError}
     */
    static FromConfig(quality: unknown): QualityProfiles;
    /**
     * The profiles of a game's configuration (`context.config`), read once per configuration object:
     * every level of the game shares them and the profile in use.
     * @param {Record<string, any>|null|undefined} config
     * @throws {QualityProfileError}
     */
    static Of(config: Record<string, any> | null | undefined): QualityProfiles;
    /** @param {Record<string, any>} quality - A valid `quality` (see `FromConfig`). */
    constructor(quality: Record<string, any>);
    /** @type {Map<string, QualityProfile>} */
    profiles: Map<string, QualityProfile>;
    /** @type {string} The configuration's `default` ("" : none). */
    default: string;
    /** @type {string} The profile in use ("" : none). */
    active: string;
    /** @type {QualityProfile|null} The profile in use with the game's overrides (see `Use`). */
    current: QualityProfile | null;
    /** The profile names, in the configuration's order. */
    get names(): string[];
    /** @param {unknown} name */
    Has(name: unknown): boolean;
    /** A profile by name, or null. @param {string} name */
    Profile(name: string): QualityProfile;
    /**
     * Uses a profile for the scenes built from now on ("" : none), with the game's own `overrides`
     * on top (a profile spec: `QualityProfile.With`).
     * @param {string} name
     * @param {Record<string, any>|null} [overrides]
     * @throws {QualityProfileError} When there is no such profile, or an override is invalid.
     */
    Use(name: string, overrides?: Record<string, any> | null): this;
    /** The profile in use (with the game's overrides), or null. */
    Active(): QualityProfile;
}
export type QualityIssue = {
    path: string;
    message: string;
};
