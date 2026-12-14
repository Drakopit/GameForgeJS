/**
 * SC2-09: per-object selection of the most relevant point and spot lights on WebGL2.
 *
 * gf_lights shades a surface with at most `MAX_POINT_LIGHTS` (4) point and `MAX_SPOT_LIGHTS` (2)
 * spot lights. A scene with more (a night road: 16 street lamps and 2 headlights) used to light
 * every mesh with the first 4 + 2 of the scene's list. With `lightSelection: "auto"` (the
 * renderer's default) each drawn mesh gets its own 4 + 2 instead, chosen on the CPU from its world
 * bounding sphere:
 *
 * - **Score** of a light for a mesh: `intensity × luminance(color) × attenuation × cone`, where the
 *   attenuation is gf_lights' `(1 − d / range)²` at the sphere's nearest point (so 0 when the light
 *   cannot reach the mesh at all) and, for a spot, `cone` is gf_lights' smoothstep between the
 *   outer and inner angles at the sphere's nearest direction (0 when the whole sphere is outside the
 *   cone). With equal lights the score orders them by distance: a mesh gets its nearest lights.
 * - **Hysteresis** (stable sets): a light keeps its slot until another one scores more than
 *   `(1 + hysteresis)` times the weakest light of the set; a light that stays keeps its slot index.
 *   The score does not depend on the camera, so moving the camera never changes a set.
 * - **Fade** (no pop): with more relevant lights than slots, a light is uploaded with its intensity
 *   × `weight = clamp((s − (1 + hysteresis) · T) / (fade · T), 0, 1)`, where T is the (N+1)-th best
 *   score. A light enters or leaves a set only while its weight is 0, so a set change does not
 *   change the image; weights move continuously with the meshes and lights. With N or fewer
 *   relevant lights (T = 0) every weight is 1: the mesh is lit exactly as by the full scene.
 *
 * Scenes with at most 4 point and 2 spot lights never use it (the renderer keeps its once-per-frame
 * upload, identical to before), and `lightSelection: "scene"` restores the old first-4 + 2 rule.
 * Big meshes (a whole road as one mesh) are lit by their own 4 + 2 lights only: split them.
 */
/** The renderer's `lightSelection` modes: "auto" (per object when the scene exceeds 4 + 2) and "scene" (the first 4 + 2, as before SC2-09). */
export const LIGHT_SELECTION_MODES: readonly ["auto", "scene"];
/**
 * @typedef {Object} LightAssignment
 * The lights of one mesh for one frame, packed in slot order for gf_lights' uniform arrays
 * (intensities already multiplied by the fade weight).
 * @property {number} pointCount
 * @property {(any|null)[]} points - The point lights by slot (`pointCount` used).
 * @property {Float32Array} pointWeights - Fade weight of each slot (0..1).
 * @property {Float32Array} pointPositions
 * @property {Float32Array} pointColors
 * @property {Float32Array} pointIntensities
 * @property {Float32Array} pointRanges
 * @property {number} spotCount
 * @property {(any|null)[]} spots
 * @property {Float32Array} spotWeights
 * @property {Float32Array} spotPositions
 * @property {Float32Array} spotDirections
 * @property {Float32Array} spotColors
 * @property {Float32Array} spotIntensities
 * @property {Float32Array} spotRanges
 * @property {Float32Array} spotInnerCos
 * @property {Float32Array} spotOuterCos
 * @property {number} frame - The assigner frame this was computed for.
 * @property {number} changes - How many times the light set (membership) changed so far.
 */
/**
 * Per-object light selection (see the module comment). The renderer owns one
 * (`WebGL3DRenderer.lightAssigner`); it can also be driven directly (tests, tools, benchmarks).
 *
 * @param {Object} [options]
 * @param {number} [options.points=4] - Point-light slots per object (gf_lights holds 4).
 * @param {number} [options.spots=2] - Spot-light slots per object (gf_lights holds 2).
 * @param {number} [options.hysteresis=0.1] - How much better (relative) a light must score to take a slot.
 * @param {number} [options.fade=0.5] - Width of the fade band, relative to the (N+1)-th best score.
 */
export class LightAssigner {
    constructor({ points, spots, hysteresis, fade }?: {
        points?: number;
        spots?: number;
        hysteresis?: number;
        fade?: number;
    });
    /** Point-light slots per object. */
    pointSlots: number;
    /** Spot-light slots per object. */
    spotSlots: number;
    /** Relative score margin a light needs to replace one already in a set. */
    hysteresis: number;
    /** Fade band (relative to the (N+1)-th best score) over which a light's weight goes 0 → 1. */
    fade: number;
    /**
     * Debug / measurement, like freezing culling. `true`: `Assign` returns each object's
     * previous assignment unchanged (only repacked with the lights' current values). `"sets"`:
     * the sets are kept but the weights follow the current scores, so a frame drawn frozen
     * and the same frame drawn normally differ only by the set changes (the pop of switching).
     * @type {boolean|"sets"}
     */
    frozen: boolean | "sets";
    /** Counters of the current frame: objects assigned, membership changes, the most lights a mesh received, CPU ms. */
    stats: {
        objects: number;
        changes: number;
        maxPoints: number;
        maxSpots: number;
        ms: number;
    };
    /**
     * Starts a frame with the scene's enabled point and spot lights (all of them, in scene order).
     * @param {readonly any[]} points - PointLight-like `{ position, color, intensity, range }`.
     * @param {readonly any[]} spots - SpotLight-like, plus `direction`, `innerAngle`, `outerAngle`.
     * @returns {void}
     */
    BeginFrame(points: readonly any[], spots: readonly any[]): void;
    /**
     * The lights of one object for this frame, from its world bounding sphere. Computed once per
     * object and frame (a second call, e.g. from the reflection pass, returns the same result).
     * @param {object} object - The mesh (the key of its hysteresis state).
     * @param {number} x - Sphere centre, world space.
     * @param {number} y
     * @param {number} z
     * @param {number} radius - Sphere radius (≥ 0).
     * @returns {LightAssignment}
     */
    Assign(object: object, x: number, y: number, z: number, radius: number): LightAssignment;
    /**
     * The object's assignment of the last frame it was drawn in, or null.
     * @param {object} object
     * @returns {LightAssignment|null}
     */
    Get(object: object): LightAssignment | null;
    /** Forgets every object's set (the next frame selects from scratch). */
    Reset(): void;
    #private;
}
/**
 * The lights of one mesh for one frame, packed in slot order for gf_lights' uniform arrays
 * (intensities already multiplied by the fade weight).
 */
export type LightAssignment = {
    pointCount: number;
    /**
     * - The point lights by slot (`pointCount` used).
     */
    points: (any | null)[];
    /**
     * - Fade weight of each slot (0..1).
     */
    pointWeights: Float32Array;
    pointPositions: Float32Array;
    pointColors: Float32Array;
    pointIntensities: Float32Array;
    pointRanges: Float32Array;
    spotCount: number;
    spots: (any | null)[];
    spotWeights: Float32Array;
    spotPositions: Float32Array;
    spotDirections: Float32Array;
    spotColors: Float32Array;
    spotIntensities: Float32Array;
    spotRanges: Float32Array;
    spotInnerCos: Float32Array;
    spotOuterCos: Float32Array;
    /**
     * - The assigner frame this was computed for.
     */
    frame: number;
    /**
     * - How many times the light set (membership) changed so far.
     */
    changes: number;
};
