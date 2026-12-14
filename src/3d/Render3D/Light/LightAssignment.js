// @ts-check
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
export const LIGHT_SELECTION_MODES = Object.freeze(/** @type {const} */ (["auto", "scene"]));

/** Default point / spot slots per object (gf_lights MAX_POINT_LIGHTS / MAX_SPOT_LIGHTS). */
const POINT_SLOTS = 4;
const SPOT_SLOTS = 2;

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
    /** @type {WeakMap<object, LightAssignment>} */
    #states = new WeakMap();
    /** Light lists and per-light constants of the current frame. */
    #points = /** @type {any[]} */ ([]);
    #spots = /** @type {any[]} */ ([]);
    #pointPower = new Float64Array(0);
    #spotPower = new Float64Array(0);
    #spotCos = new Float64Array(0);
    /** Scratch: scores of the current object, and the indices of the best N + 1. */
    #scores = new Float64Array(0);
    #best = new Int32Array(0);
    #members = new Int32Array(0);
    #frame = 0;

    constructor({ points = POINT_SLOTS, spots = SPOT_SLOTS, hysteresis = 0.1, fade = 0.5 } = {}) {
        /** Point-light slots per object. */
        this.pointSlots = Math.max(0, Math.floor(points));
        /** Spot-light slots per object. */
        this.spotSlots = Math.max(0, Math.floor(spots));
        /** Relative score margin a light needs to replace one already in a set. */
        this.hysteresis = Math.max(0, hysteresis);
        /** Fade band (relative to the (N+1)-th best score) over which a light's weight goes 0 → 1. */
        this.fade = Math.max(1e-6, fade);
        /**
         * Debug / measurement, like freezing culling. `true`: `Assign` returns each object's
         * previous assignment unchanged (only repacked with the lights' current values). `"sets"`:
         * the sets are kept but the weights follow the current scores, so a frame drawn frozen
         * and the same frame drawn normally differ only by the set changes (the pop of switching).
         * @type {boolean|"sets"}
         */
        this.frozen = false;
        /** Counters of the current frame: objects assigned, membership changes, the most lights a mesh received, CPU ms. */
        this.stats = { objects: 0, changes: 0, maxPoints: 0, maxSpots: 0, ms: 0 };
    }

    /**
     * Starts a frame with the scene's enabled point and spot lights (all of them, in scene order).
     * @param {readonly any[]} points - PointLight-like `{ position, color, intensity, range }`.
     * @param {readonly any[]} spots - SpotLight-like, plus `direction`, `innerAngle`, `outerAngle`.
     * @returns {void}
     */
    BeginFrame(points, spots) {
        this.#frame++;
        this.#points = /** @type {any[]} */ (points);
        this.#spots = /** @type {any[]} */ (spots);
        if (this.#pointPower.length < points.length) this.#pointPower = new Float64Array(points.length * 2);
        if (this.#spotPower.length < spots.length) {
            this.#spotPower = new Float64Array(spots.length * 2);
            this.#spotCos = new Float64Array(spots.length * 4);
        }
        const count = Math.max(points.length, spots.length);
        if (this.#scores.length < count) this.#scores = new Float64Array(count * 2);
        const best = Math.max(this.pointSlots, this.spotSlots) + 1;
        if (this.#best.length < best) { this.#best = new Int32Array(best); this.#members = new Int32Array(best); }
        for (let index = 0; index < points.length; index++) this.#pointPower[index] = Power(points[index]);
        for (let index = 0; index < spots.length; index++) {
            const light = spots[index];
            this.#spotPower[index] = Power(light);
            this.#spotCos[index * 2] = Math.cos(light.innerAngle);
            this.#spotCos[index * 2 + 1] = Math.cos(light.outerAngle);
        }
        const stats = this.stats;
        stats.objects = stats.changes = stats.maxPoints = stats.maxSpots = 0;
        stats.ms = 0;
    }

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
    Assign(object, x, y, z, radius) {
        let state = this.#states.get(object);
        if (state?.frame === this.#frame) return state;
        const start = performance.now();
        // A mesh not drawn last frame starts over: its set does not depend on how it was seen before.
        const continuing = state?.frame === this.#frame - 1;
        if (!state) this.#states.set(object, state = CreateState(this.pointSlots, this.spotSlots));
        state.frame = this.#frame;
        let changed = false;
        if (this.frozen === true && continuing) {
            // Keep the sets and weights; only repack the lights' current values.
        } else {
            const keep = this.frozen === "sets" && continuing;
            const points = this.#select(state.points, state.pointWeights, false, continuing, keep, x, y, z, radius);
            const spots = this.#select(state.spots, state.spotWeights, true, continuing, keep, x, y, z, radius);
            changed = points || spots;
        }
        Pack(state);
        if (changed && continuing) state.changes++;
        const stats = this.stats;
        stats.objects++;
        if (changed && continuing) stats.changes++;
        stats.maxPoints = Math.max(stats.maxPoints, state.pointCount);
        stats.maxSpots = Math.max(stats.maxSpots, state.spotCount);
        stats.ms += performance.now() - start;
        return state;
    }

    /**
     * The object's assignment of the last frame it was drawn in, or null.
     * @param {object} object
     * @returns {LightAssignment|null}
     */
    Get(object) {
        return this.#states.get(object) ?? null;
    }

    /** Forgets every object's set (the next frame selects from scratch). */
    Reset() {
        this.#states = new WeakMap();
    }

    /**
     * Selects up to `slots` lights into `set` (slot order kept for lights that stay) and writes
     * their fade weights. Returns true when the membership changed.
     * @param {(any|null)[]} set
     * @param {Float32Array} weights
     * @param {boolean} spot - Spot lights (else point lights).
     * @param {boolean} continuing - The set is last frame's (hysteresis applies).
     * @param {boolean} keep - Keep the set as it is (`frozen: "sets"`): only the weights are computed.
     * @param {number} x
     * @param {number} y
     * @param {number} z
     * @param {number} radius
     */
    #select(set, weights, spot, continuing, keep, x, y, z, radius) {
        const slots = set.length;
        if (!slots) return false;
        const lights = spot ? this.#spots : this.#points, power = spot ? this.#spotPower : this.#pointPower;
        const cosines = this.#spotCos, scores = this.#scores, best = this.#best, members = this.#members;
        const count = lights.length, capacity = slots + 1;
        // Scores, and the best `slots + 1` light indices by insertion (ties: scene order).
        let found = 0;
        for (let index = 0; index < count; index++) {
            const s = scores[index] = spot
                ? SpotScore(lights[index], power[index], cosines[index * 2], cosines[index * 2 + 1], x, y, z, radius)
                : PointScore(lights[index], power[index], x, y, z, radius);
            if (!(s > 0)) continue;
            let at;
            if (found < capacity) at = found++;
            else if (s > scores[best[capacity - 1]]) at = capacity - 1;
            else continue;
            while (at > 0 && scores[best[at - 1]] < s) { best[at] = best[at - 1]; at--; }
            best[at] = index;
        }
        const top = Math.min(found, slots);
        const threshold = found > slots ? scores[best[slots]] : 0;
        let changed = false;
        // Keep last frame's members that still reach the mesh, in their slot order; drop the others.
        let used = 0;
        for (let slot = 0; slot < slots; slot++) {
            const light = set[slot];
            if (!light) continue;
            const index = continuing ? lights.indexOf(light) : -1;
            if (index >= 0 && (keep || scores[index] > 0)) { set[used] = light; members[used++] = index; }
            else changed = true;
        }
        for (let slot = used; slot < slots; slot++) set[slot] = null;
        // Fill free slots with the best lights not in the set; then a better light replaces the
        // weakest member only when it scores more than (1 + hysteresis) times as much.
        const margin = 1 + this.hysteresis;
        for (let rank = 0; rank < (keep ? 0 : top); rank++) {
            const index = best[rank];
            let member = false;
            for (let slot = 0; slot < used; slot++) if (members[slot] === index) { member = true; break; }
            if (member) continue;
            if (used < slots) { set[used] = lights[index]; members[used++] = index; changed = true; continue; }
            let weakest = 0;
            for (let slot = 1; slot < used; slot++) if (scores[members[slot]] < scores[members[weakest]]) weakest = slot;
            if (scores[index] > margin * scores[members[weakest]]) { set[weakest] = lights[index]; members[weakest] = index; changed = true; }
        }
        // Fade weights: 1 with N or fewer relevant lights; else 0 at (1 + h) T, rising to 1 at (1 + h + fade) T.
        for (let slot = 0; slot < slots; slot++) {
            weights[slot] = slot >= used ? 0
                : threshold > 0 ? Math.min(Math.max((scores[members[slot]] - margin * threshold) / (this.fade * threshold), 0), 1) : 1;
        }
        return changed;
    }
}

/** Rec. 709 luminance of a light's colour × its intensity (≤ 0: the light is ignored). */
function Power(light) {
    const c = light.color ?? [1, 1, 1];
    return Math.max(0, light.intensity ?? 0) * (0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0));
}

/** gf_lights' range attenuation (1 − d / range)² at the sphere's nearest point. */
function Attenuation(light, distance, radius) {
    const range = light.range ?? 0;
    if (!(range > 0)) return 0;
    const a = 1 - Math.max(distance - radius, 0) / range;
    return a > 0 ? a * a : 0;
}

function PointScore(light, power, x, y, z, radius) {
    if (!(power > 0)) return 0;
    const p = light.position;
    return power * Attenuation(light, Math.hypot(x - p[0], y - p[1], z - p[2]), radius);
}

function SpotScore(light, power, innerCos, outerCos, x, y, z, radius) {
    if (!(power > 0)) return 0;
    const p = light.position, dx = x - p[0], dy = y - p[1], dz = z - p[2];
    const distance = Math.hypot(dx, dy, dz);
    const attenuation = Attenuation(light, distance, radius);
    if (!(attenuation > 0) || distance <= radius) return power * attenuation;
    // Angle between the axis and the centre, less the sphere's angular radius: the sphere's nearest direction.
    const d = light.direction;
    const axis = Math.hypot(d[0], d[1], d[2]) || 1;
    const cos = Math.min(Math.max((d[0] * dx + d[1] * dy + d[2] * dz) / (axis * distance), -1), 1);
    const angle = Math.max(Math.acos(cos) - Math.asin(Math.min(radius / distance, 1)), 0);
    return power * attenuation * SmoothStep(outerCos, innerCos, Math.cos(angle));
}

function SmoothStep(edge0, edge1, value) {
    if (edge1 === edge0) return value < edge0 ? 0 : 1;
    const t = Math.min(Math.max((value - edge0) / (edge1 - edge0), 0), 1);
    return t * t * (3 - 2 * t);
}

/** @returns {LightAssignment} */
function CreateState(points, spots) {
    return {
        pointCount: 0, points: new Array(points).fill(null), pointWeights: new Float32Array(points),
        pointPositions: new Float32Array(points * 3), pointColors: new Float32Array(points * 3),
        pointIntensities: new Float32Array(points), pointRanges: new Float32Array(points),
        spotCount: 0, spots: new Array(spots).fill(null), spotWeights: new Float32Array(spots),
        spotPositions: new Float32Array(spots * 3), spotDirections: new Float32Array(spots * 3), spotColors: new Float32Array(spots * 3),
        spotIntensities: new Float32Array(spots), spotRanges: new Float32Array(spots),
        spotInnerCos: new Float32Array(spots), spotOuterCos: new Float32Array(spots),
        frame: 0, changes: 0,
    };
}

/** Packs the slots' current light values (lights may move every frame) into the upload arrays. */
function Pack(state) {
    let count = 0;
    for (let slot = 0; slot < state.points.length; slot++) {
        const light = state.points[slot];
        if (!light) break;
        Copy3(state.pointPositions, count, light.position);
        Copy3(state.pointColors, count, light.color);
        state.pointIntensities[count] = light.intensity * state.pointWeights[slot];
        state.pointRanges[count] = light.range;
        count++;
    }
    state.pointCount = count;
    for (let slot = count; slot < state.points.length; slot++) { state.pointIntensities[slot] = 0; state.pointRanges[slot] = 0; }
    count = 0;
    for (let slot = 0; slot < state.spots.length; slot++) {
        const light = state.spots[slot];
        if (!light) break;
        Copy3(state.spotPositions, count, light.position);
        Copy3(state.spotDirections, count, light.direction);
        Copy3(state.spotColors, count, light.color);
        state.spotIntensities[count] = light.intensity * state.spotWeights[slot];
        state.spotRanges[count] = light.range;
        state.spotInnerCos[count] = Math.cos(light.innerAngle);
        state.spotOuterCos[count] = Math.cos(light.outerAngle);
        count++;
    }
    state.spotCount = count;
    for (let slot = count; slot < state.spots.length; slot++) { state.spotIntensities[slot] = 0; state.spotRanges[slot] = 0; }
}

function Copy3(target, slot, value) {
    target[slot * 3] = value[0]; target[slot * 3 + 1] = value[1]; target[slot * 3 + 2] = value[2];
}
