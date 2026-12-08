/**
 * Registers (or replaces) an environment layer type.
 * @param {string} type
 * @param {EnvironmentLayerType} definition
 * @returns {void}
 */
export function RegisterEnvironmentLayer(type: string, definition: EnvironmentLayerType): void;
/**
 * The registered layer type, or null.
 * @param {string} type
 * @returns {(EnvironmentLayerType & {builtin?: boolean})|null}
 */
export function EnvironmentLayerType(type: string): (EnvironmentLayerType & {
    builtin?: boolean;
}) | null;
export type EnvironmentLayerType = {
    /**
     * - The profile list its definitions belong to.
     */
    group: LayerGroup;
    /**
     * - Its own keys (others are reported as warnings); defaults to the keys of `fields`.
     */
    keys?: string[];
    /**
     * - Specs of its own keys: validated, and listed by `EnvironmentProfile.LayerFields`.
     */
    fields?: Record<string, import("./EnvironmentSpec.js").FieldSpec>;
    /**
     * - Extra checks: error messages.
     */
    Validate?: (definition: any) => string[];
    /**
     * - Builds the live layer.
     */
    Create?: (definition: any, environment: any) => EnvironmentLayer;
    /**
     * - Moves over time (skipped at quality 0).
     */
    animated?: boolean;
};
/** @returns {{type: string, group: LayerGroup, implemented: boolean}[]} Every registered type. */
export function EnvironmentLayerTypes(): {
    type: string;
    group: LayerGroup;
    implemented: boolean;
}[];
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
export const LAYER_GROUPS: readonly string[];
/** Keys every layer definition may have. */
export const COMMON_LAYER_KEYS: readonly string[];
export type LayerGroup = "sky" | "atmosphere" | "distant";
/**
 * A live layer: `Update` runs every environment update (state is the evaluated
 * EnvironmentState), `Dispose` when the environment is detached.
 */
export type EnvironmentLayer = {
    implemented?: boolean;
    Update?: (state: any, dt: number, environment: any) => void;
    Dispose?: () => void;
    /**
     * - A sky layer to draw in the sky pass (in profile order).
     */
    sky?: import("../Render3D/Sky/SkyLayers.js").SkyLayer;
    /**
     * - Refreshes `sky` before the sky is drawn.
     */
    Evaluate?: (state: any, environment: any) => void;
};
export type RegisteredLayerType = EnvironmentLayerType & {
    builtin?: boolean;
    implemented?: boolean;
};
