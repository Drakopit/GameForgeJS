// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { NODE_COMPONENT_SCHEMAS } from "../NodeComponents.js";
import { LightSchema, LIGHT_COMPONENT } from "../Render3D/Light/LightSchema.js";
import { SceneRenderSettings } from "../Render3D/Scene/SceneRenderSettings.js";
import { MaterialSchema, MATERIAL_COMPONENT } from "../Render3D/Material/MaterialSchema.js";
import { WATER_REFLECTION_RESOLUTION } from "../Water/Water3D.js";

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
export const QUALITY_PROFILE_KEYS = Object.freeze(/** @type {const} */ (["renderer", "render", "post", "lights", "materials", "planarReflection", "components"]));
/** The keys of a profile's `renderer` section. */
export const QUALITY_RENDERER_KEYS = Object.freeze(/** @type {const} */ (["pixelRatio"]));
/**
 * The fields of the scene's `settings.planarReflection` a profile may set (the `SceneComponents`
 * field format): the mirror plane's `height` (m) and `resolution`, the reflection target's share of
 * the canvas (`WebGL3DRenderer` clamps it to 0.1..1).
 */
export const QUALITY_PLANAR_REFLECTION_FIELDS = Object.freeze([
    Object.freeze({ key: "height", type: "number", default: 0, description: "Height of the horizontal mirror plane (m)." }),
    Object.freeze({ key: "resolution", type: "range", min: 0.1, max: 1, default: WATER_REFLECTION_RESOLUTION, description: "The reflection's size as a share of the canvas." }),
]);
/** The keys of a number field's scale rule. */
export const QUALITY_SCALE_KEYS = Object.freeze(/** @type {const} */ (["scale", "min", "max", "decimals"]));
/** Where the profiles sit in a game's configuration (the prefix of every issue path). */
export const QUALITY_CONFIG_PATH = "quality";

/** @typedef {{path: string, message: string}} QualityIssue */

/** Thrown by `QualityProfiles.Of` / `FromConfig` and `Use`; `errors` lists every problem with its path. */
export class QualityProfileError extends TypeError {
    /** @param {QualityIssue[]} errors */
    constructor(errors) {
        super(`Invalid quality profiles: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
        this.name = "QualityProfileError";
        /** @type {QualityIssue[]} */
        this.errors = errors;
    }
}

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);
const NUMBER_TYPES = Object.freeze(["number", "range"]);

/** The fields of a component that profiles may change: the engine's node components and SceneComponents. @param {string} name */
function componentFields(name) {
    if (name === LIGHT_COMPONENT) return null;
    if (Object.hasOwn(NODE_COMPONENT_SCHEMAS, name)) return NODE_COMPONENT_SCHEMAS[name].fields;
    if (SceneComponents.Has(name)) return SceneComponents.Fields(name);
    return null;
}

/**
 * Why `value` does not fit `field` ("" when it does).
 * @param {Record<string, any>} field
 * @param {unknown} value
 */
function valueProblem(field, value) {
    if (value === undefined) return "no value (undefined)";
    const range = () => (finite(field.min) && /** @type {number} */ (value) < field.min) || (finite(field.max) && /** @type {number} */ (value) > field.max)
        ? `out of range [${field.min ?? "-∞"}, ${field.max ?? "∞"}]` : "";
    switch (field.type) {
        case "number": case "range": return finite(value) ? range() : "expected a finite number";
        case "boolean": return typeof value === "boolean" ? "" : "expected true or false";
        case "select": return field.options.includes(value) ? "" : `expected one of ${field.options.map(option => JSON.stringify(option)).join(", ")}`;
        case "color": return Array.isArray(value) && value.length >= 3 && value.every(finite) ? "" : "expected [r, g, b] (0..1)";
        case "vec2": case "vec3": {
            const size = field.type === "vec2" ? 2 : 3;
            return Array.isArray(value) && value.length === size && value.every(finite) ? "" : `expected ${size} finite numbers`;
        }
        case "json": return "";
        default: return typeof value === "string" ? "" : "expected a string";
    }
}

/**
 * Checks one field override (a value, or a scale rule for a number field).
 * @param {Record<string, any>} field
 * @param {unknown} value
 * @param {string} path
 * @param {QualityIssue[]} errors
 */
function checkOverride(field, value, path, errors) {
    if (NUMBER_TYPES.includes(field.type) && isObject(value)) {
        const rule = /** @type {Record<string, unknown>} */ (value);
        for (const key of Object.keys(rule)) if (!(/** @type {readonly string[]} */ (QUALITY_SCALE_KEYS)).includes(key)) errors.push({ path: `${path}.${key}`, message: `unknown key (a scale rule has ${QUALITY_SCALE_KEYS.join(", ")})` });
        if (!(finite(rule.scale) && /** @type {number} */ (rule.scale) >= 0)) errors.push({ path: `${path}.scale`, message: "expected a finite number >= 0" });
        for (const key of ["min", "max"]) if (key in rule && !finite(rule[key])) errors.push({ path: `${path}.${key}`, message: "expected a finite number" });
        if ("decimals" in rule && !(Number.isInteger(rule.decimals) && /** @type {number} */ (rule.decimals) >= 0 && /** @type {number} */ (rule.decimals) <= 10)) errors.push({ path: `${path}.decimals`, message: "expected an integer from 0 to 10" });
        return;
    }
    const problem = valueProblem(field, value);
    if (problem) errors.push({ path, message: problem });
}

/**
 * Checks a map of field overrides against a field list.
 * @param {unknown} overrides
 * @param {readonly any[]} fields
 * @param {string} path
 * @param {QualityIssue[]} errors
 * @param {(field: any) => boolean} [allowed]
 */
function checkFields(overrides, fields, path, errors, allowed = () => true) {
    if (!isObject(overrides)) return errors.push({ path, message: "expected an object of field overrides" });
    for (const [key, value] of Object.entries(/** @type {Record<string, unknown>} */ (overrides))) {
        const field = fields.find(candidate => candidate.key === key);
        if (!field || !allowed(field)) errors.push({ path: `${path}.${key}`, message: `unknown field (known: ${fields.filter(allowed).map(candidate => candidate.key).join(", ")})` });
        else checkOverride(field, value, `${path}.${key}`, errors);
    }
}

/**
 * Every problem of one profile.
 * @param {unknown} profile
 * @param {string} path
 * @returns {QualityIssue[]}
 */
function profileProblems(profile, path) {
    /** @type {QualityIssue[]} */
    const errors = [];
    if (!isObject(profile)) return [{ path, message: "expected an object" }];
    const spec = /** @type {Record<string, any>} */ (profile);
    for (const key of Object.keys(spec)) {
        if (!(/** @type {readonly string[]} */ (QUALITY_PROFILE_KEYS)).includes(key)) errors.push({ path: `${path}.${key}`, message: `unknown section (known: ${QUALITY_PROFILE_KEYS.join(", ")})` });
        else if (spec[key] === undefined) errors.push({ path: `${path}.${key}`, message: "no value (undefined)" });
    }
    if (spec.renderer !== undefined) {
        if (!isObject(spec.renderer)) errors.push({ path: `${path}.renderer`, message: "expected { pixelRatio }" });
        else for (const [key, value] of Object.entries(spec.renderer)) {
            if (!(/** @type {readonly string[]} */ (QUALITY_RENDERER_KEYS)).includes(key)) errors.push({ path: `${path}.renderer.${key}`, message: `unknown key (known: ${QUALITY_RENDERER_KEYS.join(", ")})` });
            else if (!(finite(value) && value > 0)) errors.push({ path: `${path}.renderer.${key}`, message: "expected a finite number > 0" });
        }
    }
    if (spec.render !== undefined) {
        const result = SceneRenderSettings.Validate(spec.render, `${path}.render`);
        // A profile's keys are strict: an unknown key is an error, not a warning.
        errors.push(...result.errors, ...result.warnings.map(issue => ({ path: issue.path, message: issue.message.replace(" (kept, ignored)", "") })));
        if (isObject(spec.render)) for (const [key, value] of Object.entries(spec.render)) if (value === undefined) errors.push({ path: `${path}.render.${key}`, message: "no value (undefined)" });
    }
    if (spec.post !== undefined && spec.post !== null) {
        if (!isObject(spec.post)) errors.push({ path: `${path}.post`, message: "expected null or { shader?, properties? }" });
        else for (const [key, value] of Object.entries(spec.post)) {
            if (key === "shader") { if (!(typeof value === "string" && value)) errors.push({ path: `${path}.post.shader`, message: "expected the name of a .gfshader of domain \"post\"" }); }
            else if (key === "properties") {
                if (!isObject(value)) errors.push({ path: `${path}.post.properties`, message: "expected an object of property values" });
                else for (const [name, property] of Object.entries(value)) if (property === undefined) errors.push({ path: `${path}.post.properties.${name}`, message: "no value (undefined)" });
            } else errors.push({ path: `${path}.post.${key}`, message: "unknown key (known: shader, properties)" });
        }
    }
    if (spec.lights !== undefined) {
        if (!isObject(spec.lights)) errors.push({ path: `${path}.lights`, message: "expected an object by light type" });
        else for (const [type, overrides] of Object.entries(spec.lights)) {
            if (!LightSchema.Has(type)) errors.push({ path: `${path}.lights.${type}`, message: `unknown light type (known: ${LightSchema.Types().join(", ")})` });
            else checkFields(overrides, LightSchema.Fields(type), `${path}.lights.${type}`, errors, field => field.key !== "type" && field.from !== "transform");
        }
    }
    if (spec.materials !== undefined) {
        if (!isObject(spec.materials)) errors.push({ path: `${path}.materials`, message: "expected an object by material type" });
        else for (const [type, overrides] of Object.entries(spec.materials)) {
            if (!MaterialSchema.Has(type)) errors.push({ path: `${path}.materials.${type}`, message: `unknown material type (known: ${MaterialSchema.Types().join(", ")})` });
            else checkFields(overrides, MaterialSchema.Fields(type), `${path}.materials.${type}`, errors, field => field.key !== "type");
        }
    }
    if (spec.planarReflection !== undefined && spec.planarReflection !== null) checkFields(spec.planarReflection, QUALITY_PLANAR_REFLECTION_FIELDS, `${path}.planarReflection`, errors);
    if (spec.components !== undefined) {
        if (!isObject(spec.components)) errors.push({ path: `${path}.components`, message: "expected an object by component name" });
        else for (const [name, overrides] of Object.entries(spec.components)) {
            const fields = componentFields(name);
            if (!fields) errors.push({ path: `${path}.components.${name}`, message: name === LIGHT_COMPONENT ? "lights are set in the profile's lights section, by type" : name === MATERIAL_COMPONENT ? "materials are set in the profile's materials section, by type" : "unknown component (a node component of the engine)" });
            else checkFields(overrides, fields, `${path}.components.${name}`, errors);
        }
    }
    return errors;
}

/**
 * Deep merge of plain objects (a copy of `base` with `over`'s keys: objects merge key by key, other values replace).
 * @param {unknown} base
 * @param {unknown} over
 * @returns {any}
 */
function merged(base, over) {
    if (!isObject(over)) return structuredClone(over);
    const result = isObject(base) ? structuredClone(/** @type {Record<string, any>} */ (base)) : {};
    for (const [key, value] of Object.entries(/** @type {Record<string, any>} */ (over))) result[key] = merged(result[key], value);
    return result;
}

/**
 * The value of one field override over `current` (a scale rule or a value).
 * @param {Record<string, any>} field
 * @param {unknown} current
 * @param {any} override
 */
function overridden(field, current, override) {
    if (!(NUMBER_TYPES.includes(field.type) && isObject(override))) return structuredClone(override);
    const base = finite(current) ? /** @type {number} */ (current) : field.default;
    let value = base * override.scale;
    if (override.decimals !== undefined) value = Number(value.toFixed(override.decimals));
    if (override.min !== undefined) value = Math.max(override.min, value);
    if (override.max !== undefined) value = Math.min(override.max, value);
    return value;
}

/** One validated quality profile (see `QualityProfiles`). Read-only. */
export class QualityProfile {
    /**
     * @param {string} name
     * @param {Record<string, any>} spec - A valid profile (`QualityProfiles.Validate`).
     */
    constructor(name, spec) {
        /** @type {string} */
        this.name = name;
        /** @type {Readonly<Record<string, any>>} The profile as declared (a copy). */
        this.spec = Object.freeze(structuredClone(spec));
        /** @type {Readonly<{pixelRatio?: number}>} */
        this.renderer = Object.freeze({ ...(spec.renderer ?? {}) });
        /** @type {Record<string, any>|undefined} */
        this.render = spec.render === undefined ? undefined : structuredClone(spec.render);
        /** @type {Record<string, any>|null|undefined} */
        this.post = spec.post === undefined ? undefined : structuredClone(spec.post);
        /** @type {Record<string, Record<string, any>>} */
        this.lights = structuredClone(spec.lights ?? {});
        /** @type {Record<string, Record<string, any>>} */
        this.materials = structuredClone(spec.materials ?? {});
        /** @type {Record<string, any>|null|undefined} */
        this.planarReflection = spec.planarReflection === undefined ? undefined : structuredClone(spec.planarReflection);
        /** @type {Record<string, Record<string, any>>} */
        this.components = structuredClone(spec.components ?? {});
        /** True when the profile changes no node component, light or material. */
        this.keepsNodes = Object.keys(this.lights).length === 0 && Object.keys(this.materials).length === 0 && Object.keys(this.components).length === 0;
        Object.freeze(this);
    }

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
    With(overrides, path = `${QUALITY_CONFIG_PATH}.overrides`) {
        const errors = profileProblems(overrides, path);
        if (errors.length) throw new QualityProfileError(errors);
        const base = this.spec, over = overrides;
        /** @type {Record<string, any>} */
        const spec = {};
        if (base.renderer || over.renderer) spec.renderer = { ...(base.renderer ?? {}), ...(over.renderer ?? {}) };
        if (base.render !== undefined || over.render !== undefined) spec.render = over.render === undefined ? base.render : merged(base.render, over.render);
        if (base.post !== undefined || over.post !== undefined) spec.post = over.post === undefined ? base.post : over.post === null || base.post === null || base.post === undefined ? over.post : merged(base.post, over.post);
        if (base.planarReflection !== undefined || over.planarReflection !== undefined) {
            spec.planarReflection = over.planarReflection === undefined ? base.planarReflection
                : over.planarReflection === null || !isObject(base.planarReflection) ? over.planarReflection : { ...base.planarReflection, ...over.planarReflection };
        }
        for (const section of ["lights", "materials", "components"]) {
            if (!base[section] && !over[section]) continue;
            spec[section] = {};
            for (const key of new Set([...Object.keys(base[section] ?? {}), ...Object.keys(over[section] ?? {})])) spec[section][key] = { ...(base[section]?.[key] ?? {}), ...(over[section]?.[key] ?? {}) };
        }
        return new QualityProfile(this.name, spec);
    }

    /**
     * A scene's `settings.render` under this profile (a new object; the scene's own when the
     * profile has no `render`).
     * @param {Record<string, any>|undefined} render
     */
    Render(render) {
        return this.render === undefined ? render : merged(render, this.render);
    }

    /**
     * A scene's `settings.post` under this profile (`null` removes it; `properties` merge).
     * @param {Record<string, any>|null|undefined} post
     */
    Post(post) {
        if (this.post === undefined) return post;
        if (this.post === null) return null;
        return merged(post ?? undefined, this.post);
    }

    /**
     * A scene's `settings.planarReflection` under this profile (a new object): `null` leaves the
     * plane out; fields merge over the scene's. A scene without a plane keeps none (the profile
     * never adds one: a water's own plane, SC1-17, stays the fallback).
     * @param {Record<string, any>|null|undefined} plane
     * @returns {Record<string, any>|null|undefined}
     */
    PlanarReflection(plane) {
        if (this.planarReflection === undefined) return plane;
        if (this.planarReflection === null || !isObject(plane)) return null;
        const result = structuredClone(/** @type {Record<string, any>} */ (plane));
        for (const [key, value] of Object.entries(this.planarReflection)) result[key] = overridden(/** @type {any} */ (QUALITY_PLANAR_REFLECTION_FIELDS.find(field => field.key === key)), result[key], value);
        return result;
    }

    /**
     * Applies the profile's light, material and component overrides to a node's components, in place: pass
     * a fresh copy (`SceneDocument.Components` does), never the scene's own objects.
     * @param {Record<string, Record<string, any>>} components
     * @returns {Record<string, Record<string, any>>} `components`.
     */
    ApplyComponents(components) {
        if (this.keepsNodes) return components;
        const light = components[LIGHT_COMPONENT];
        if (isObject(light)) {
            const type = LightSchema.TypeOf(light);
            const overrides = this.lights[type];
            if (overrides) {
                const fields = LightSchema.Fields(type);
                for (const [key, value] of Object.entries(overrides)) light[key] = overridden(/** @type {any} */ (fields.find(field => field.key === key)), light[key], value);
            }
        }
        const material = components[MATERIAL_COMPONENT];
        if (isObject(material)) {
            const type = MaterialSchema.TypeOf(material);
            const overrides = this.materials[type];
            if (overrides) {
                const fields = MaterialSchema.Fields(type);
                for (const [key, value] of Object.entries(overrides)) material[key] = overridden(/** @type {any} */ (fields.find(field => field.key === key)), material[key], value);
            }
        }
        for (const [name, overrides] of Object.entries(this.components)) {
            const values = components[name];
            if (!isObject(values)) continue;
            const fields = /** @type {readonly any[]} */ (componentFields(name));
            for (const [key, value] of Object.entries(overrides)) values[key] = overridden(fields.find(field => field.key === key), values[key], value);
        }
        return components;
    }
}

/** @type {WeakMap<object, QualityProfiles>} */
const BY_CONFIG = new WeakMap();

/** A game's quality profiles (its configuration's `quality`) and the one in use. */
export class QualityProfiles {
    /**
     * Every problem of a configuration's `quality` (`{ default, profiles }`). Never throws.
     * @param {unknown} quality
     * @param {string} [path="quality"]
     * @returns {{valid: boolean, errors: QualityIssue[]}}
     */
    static Validate(quality, path = QUALITY_CONFIG_PATH) {
        /** @type {QualityIssue[]} */
        const errors = [];
        if (quality === undefined || quality === null) return { valid: true, errors };
        if (!isObject(quality)) return { valid: false, errors: [{ path, message: "expected { default, profiles }" }] };
        const spec = /** @type {Record<string, any>} */ (quality);
        for (const key of Object.keys(spec)) if (key !== "default" && key !== "profiles") errors.push({ path: `${path}.${key}`, message: "unknown key (known: default, profiles)" });
        const profiles = spec.profiles ?? {};
        if (!isObject(profiles)) errors.push({ path: `${path}.profiles`, message: "expected an object of profiles by name" });
        else for (const [name, profile] of Object.entries(profiles)) {
            if (!name) errors.push({ path: `${path}.profiles`, message: "a profile needs a name" });
            errors.push(...profileProblems(profile, `${path}.profiles.${name}`));
        }
        const fallback = spec.default ?? "";
        if (typeof fallback !== "string") errors.push({ path: `${path}.default`, message: "expected a profile name" });
        else if (fallback && !(isObject(profiles) && Object.hasOwn(profiles, fallback))) errors.push({ path: `${path}.default`, message: `"${fallback}" is not a profile` });
        return { valid: errors.length === 0, errors };
    }

    /**
     * The profiles of a configuration's `quality`.
     * @param {unknown} quality
     * @throws {QualityProfileError}
     */
    static FromConfig(quality) {
        const { errors } = this.Validate(quality);
        if (errors.length) throw new QualityProfileError(errors);
        return new QualityProfiles(/** @type {Record<string, any>} */ (quality ?? {}));
    }

    /**
     * The profiles of a game's configuration (`context.config`), read once per configuration object:
     * every level of the game shares them and the profile in use.
     * @param {Record<string, any>|null|undefined} config
     * @throws {QualityProfileError}
     */
    static Of(config) {
        if (!isObject(config)) return QualityProfiles.FromConfig(undefined);
        const key = /** @type {object} */ (config);
        let profiles = BY_CONFIG.get(key);
        if (!profiles) BY_CONFIG.set(key, profiles = QualityProfiles.FromConfig(/** @type {Record<string, any>} */ (config).quality));
        return profiles;
    }

    /** @param {Record<string, any>} quality - A valid `quality` (see `FromConfig`). */
    constructor(quality) {
        /** @type {Map<string, QualityProfile>} */
        this.profiles = new Map(Object.entries(quality.profiles ?? {}).map(([name, spec]) => [name, new QualityProfile(name, spec)]));
        /** @type {string} The configuration's `default` ("" : none). */
        this.default = quality.default ?? "";
        /** @type {string} The profile in use ("" : none). */
        this.active = this.default;
        /** @type {QualityProfile|null} The profile in use with the game's overrides (see `Use`). */
        this.current = this.Profile(this.active);
    }

    /** The profile names, in the configuration's order. */
    get names() {
        return [...this.profiles.keys()];
    }

    /** @param {unknown} name */
    Has(name) {
        return typeof name === "string" && this.profiles.has(name);
    }

    /** A profile by name, or null. @param {string} name */
    Profile(name) {
        return this.profiles.get(name) ?? null;
    }

    /**
     * Uses a profile for the scenes built from now on ("" : none), with the game's own `overrides`
     * on top (a profile spec: `QualityProfile.With`).
     * @param {string} name
     * @param {Record<string, any>|null} [overrides]
     * @throws {QualityProfileError} When there is no such profile, or an override is invalid.
     */
    Use(name, overrides = null) {
        if (name !== "" && !this.Has(name)) throw new QualityProfileError([{ path: `${QUALITY_CONFIG_PATH}.profiles.${name}`, message: `no such profile (known: ${this.names.join(", ") || "none"})` }]);
        const profile = this.Profile(name);
        this.current = overrides ? (profile ?? new QualityProfile("", {})).With(overrides) : profile;
        this.active = name;
        return this;
    }

    /** The profile in use (with the game's overrides), or null. */
    Active() {
        return this.current;
    }
}
