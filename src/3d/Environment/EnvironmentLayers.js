// @ts-check
import { BUILTIN_LAYER_FIELDS, BUILTIN_LAYER_CREATE } from "./BuiltinLayers.js";
/**
 * Layer types of environment profiles, by group. The four layers of an environment:
 *
 *   sky        sky & celestial bodies   profile `sky.bodies[]`        (the sky itself: `sky`)
 *   atmosphere atmospheric effects      profile `atmosphere.layers[]` (fog and wind: `atmosphere.fog` / `.wind`)
 *   distant    distant scenery          profile `distant.layers[]`    (parallax bands, backdrops)
 *   (world)    playable world geometry  never in a profile: nothing environmental enters the
 *                                       grid, pathfinding, collision or picking.
 *
 * Built-in types: `sun`, `moon`, `stars` (sky), `clouds` (atmosphere) and `parallax` (distant)
 * are drawn in the sky pass (BuiltinLayers.js); `aurora`, `weather` and `particles` are declared
 * so profiles written for later versions validate today, and do nothing yet (`implemented:
 * false`). Games register their own types with `RegisterEnvironmentLayer` without touching the
 * engine; a type's `fields` (EnvironmentSpec.js helpers) validate its keys and describe them to
 * editors (`EnvironmentProfile.LayerFields`).
 */

/** @typedef {"sky"|"atmosphere"|"distant"} LayerGroup */

/**
 * A live layer: `Update` runs every environment update (state is the evaluated
 * EnvironmentState), `Dispose` when the environment is detached.
 * @typedef {Object} EnvironmentLayer
 * @property {boolean} [implemented]
 * @property {(state: Object, dt: number, environment: Object) => void} [Update]
 * @property {() => void} [Dispose]
 * @property {import("../Render3D/Sky/SkyLayers.js").SkyLayer} [sky] - A sky layer to draw in the sky pass (in profile order).
 * @property {(state: Object, environment: Object) => void} [Evaluate] - Refreshes `sky` before the sky is drawn.
 */

/**
 * @typedef {Object} EnvironmentLayerType
 * @property {LayerGroup} group - The profile list its definitions belong to.
 * @property {string[]} [keys] - Its own keys (others are reported as warnings); defaults to the keys of `fields`.
 * @property {Record<string, import("./EnvironmentSpec.js").FieldSpec>} [fields] - Specs of its own keys: validated, and listed by `EnvironmentProfile.LayerFields`.
 * @property {(definition: Object) => string[]} [Validate] - Extra checks: error messages.
 * @property {(definition: Object, environment: Object) => EnvironmentLayer} [Create] - Builds the live layer.
 * @property {boolean} [animated] - Moves over time (skipped at quality 0).
 */

export const LAYER_GROUPS = Object.freeze(["sky", "atmosphere", "distant"]);
/** Keys every layer definition may have. */
export const COMMON_LAYER_KEYS = Object.freeze(["type", "id", "enabled", "minQuality", "seed", "name"]);

/** @typedef {EnvironmentLayerType & {builtin?: boolean, implemented?: boolean}} RegisteredLayerType */
/** @returns {RegisteredLayerType} */
const declared = (group, keys, animated = true) => Object.freeze({ group, keys, animated, builtin: true, Create: () => ({ implemented: false }) });
/** @returns {RegisteredLayerType} */
const builtin = (group, type, animated) => Object.freeze({
    group, fields: BUILTIN_LAYER_FIELDS[type], keys: Object.keys(BUILTIN_LAYER_FIELDS[type]), animated, builtin: true, implemented: true, Create: BUILTIN_LAYER_CREATE[type],
});

/** @type {Map<string, RegisteredLayerType>} */
const Types = new Map([
    // Sky & celestial bodies, drawn in the sky pass. The sun and moon follow the time of day.
    ["sun", builtin("sky", "sun", false)],
    ["moon", builtin("sky", "moon", true)],
    ["stars", builtin("sky", "stars", true)],
    ["aurora", declared("sky", ["colors", "intensity", "speed", "height", "visibility"])],
    // Atmospheric effects.
    ["clouds", builtin("atmosphere", "clouds", true)],
    ["weather", declared("atmosphere", ["kind", "intensity", "count", "speed", "color", "splashes", "lightning"])],
    ["particles", declared("atmosphere", ["kind", "count", "color", "size", "speed", "area", "visibility"])],
    // Distant scenery: silhouette bands around the horizon (procedural ridges or an image).
    ["parallax", builtin("distant", "parallax", false)],
]);

/**
 * Registers (or replaces) an environment layer type.
 * @param {string} type
 * @param {EnvironmentLayerType} definition
 * @returns {void}
 */
export function RegisterEnvironmentLayer(type, definition) {
    if (typeof type !== "string" || !type) throw new TypeError("A layer type needs a name.");
    if (!LAYER_GROUPS.includes(definition?.group)) throw new TypeError(`Layer type "${type}" needs a group: ${LAYER_GROUPS.join(", ")}.`);
    const keys = definition.keys ?? (definition.fields ? Object.keys(definition.fields) : undefined);
    Types.set(type, Object.freeze({ ...definition, ...(keys ? { keys } : {}), builtin: false }));
}

/**
 * The registered layer type, or null.
 * @param {string} type
 * @returns {(EnvironmentLayerType & {builtin?: boolean})|null}
 */
export function EnvironmentLayerType(type) {
    return Types.get(type) ?? null;
}

/** @returns {{type: string, group: LayerGroup, implemented: boolean}[]} Every registered type. */
export function EnvironmentLayerTypes() {
    return [...Types].map(([type, definition]) => ({ type, group: definition.group, implemented: !definition.builtin || definition.implemented === true }));
}
