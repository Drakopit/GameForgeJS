// @ts-check
/**
 * Layer types of environment profiles, by group. The four layers of an environment:
 *
 *   sky        sky & celestial bodies   profile `sky.bodies[]`        (the sky itself: `sky`)
 *   atmosphere atmospheric effects      profile `atmosphere.layers[]` (fog and wind: `atmosphere.fog` / `.wind`)
 *   distant    distant scenery          profile `distant.layers[]`    (parallax bands, backdrops)
 *   (world)    playable world geometry  never in a profile: nothing environmental enters the
 *                                       grid, pathfinding, collision or picking.
 *
 * Built-in types are declared so profiles written for later versions validate today; in this
 * version they do nothing (`implemented: false`). Games register their own types with
 * `RegisterEnvironmentLayer` without touching the engine.
 */

/** @typedef {"sky"|"atmosphere"|"distant"} LayerGroup */

/**
 * A live layer: `Update` runs every environment update (state is the evaluated
 * EnvironmentState), `Dispose` when the environment is detached.
 * @typedef {Object} EnvironmentLayer
 * @property {boolean} [implemented]
 * @property {(state: Object, dt: number, environment: Object) => void} [Update]
 * @property {() => void} [Dispose]
 */

/**
 * @typedef {Object} EnvironmentLayerType
 * @property {LayerGroup} group - The profile list its definitions belong to.
 * @property {string[]} [keys] - Its own keys (others are reported as warnings).
 * @property {(definition: Object) => string[]} [Validate] - Extra checks: error messages.
 * @property {(definition: Object, environment: Object) => EnvironmentLayer} [Create] - Builds the live layer.
 * @property {boolean} [animated] - Moves over time (skipped at quality 0).
 */

export const LAYER_GROUPS = Object.freeze(["sky", "atmosphere", "distant"]);
/** Keys every layer definition may have. */
export const COMMON_LAYER_KEYS = Object.freeze(["type", "id", "enabled", "minQuality", "seed", "name"]);

const declared = (group, keys, animated = true) => Object.freeze({ group, keys, animated, builtin: true, Create: () => ({ implemented: false }) });

/** @type {Map<string, EnvironmentLayerType & {builtin?: boolean}>} */
const Types = new Map([
    // Sky & celestial bodies (drawn by the sky in a later version).
    ["sun", declared("sky", ["size", "color", "glow", "intensity"], false)],
    ["moon", declared("sky", ["size", "color", "glow", "phase", "image", "orbit"])],
    ["stars", declared("sky", ["density", "brightness", "twinkle", "color", "visibility"])],
    ["aurora", declared("sky", ["colors", "intensity", "speed", "height", "visibility"])],
    // Atmospheric effects.
    ["clouds", declared("atmosphere", ["image", "coverage", "scale", "speed", "height", "color", "shadow", "opacity"])],
    ["weather", declared("atmosphere", ["kind", "intensity", "count", "speed", "color", "splashes", "lightning"])],
    ["particles", declared("atmosphere", ["kind", "count", "color", "size", "speed", "area", "visibility"])],
    // Distant scenery.
    ["parallax", declared("distant", ["image", "model", "parallax", "height", "distance", "tint", "fog", "repeat"], false)],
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
    Types.set(type, Object.freeze({ ...definition, builtin: false }));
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
    return [...Types].map(([type, definition]) => ({ type, group: definition.group, implemented: !definition.builtin }));
}
