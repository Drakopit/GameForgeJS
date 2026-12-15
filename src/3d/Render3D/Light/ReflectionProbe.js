// @ts-check
import { SceneComponents } from "../../../core/Scene/SceneComponents.js";

/**
 * Local reflection probes (G12, AAA-02, opt-in): a cubemap of the scene captured at a point,
 * GGX-prefiltered like the environment (M4) and applied, box-projected, to the `brdf: "ggx"`
 * materials inside its box. Add one to a scene like a light (`scene.Add(probe)`, kept in
 * `scene.reflectionProbes`); a scene without probes draws exactly as before.
 *
 * - **Capture**: WebGL3DRenderer renders the scene 6× (90° faces, opaque and transparent meshes and
 *   the sky; no probes, no SSR, no AO) from `position` into an RGBA16F cube of `resolution`²,
 *   mipmaps it and GGX-prefilters it with the EnvironmentLight's prefilter program into a cube of
 *   `resolution`² × `levels` (roughness level / (levels − 1)). With `irradiance`, SH9 (L2)
 *   irradiance is projected from a 32² level of the capture (CPU read-back), as for the
 *   EnvironmentLight. Needs `EXT_color_buffer_float` (as the EnvironmentLight).
 * - **When**: `mode` `"once"` (the first frame it is drawn in, and after `Invalidate()`),
 *   `"onChange"` (also when `position`, `size` or `center` change) or `"realtime"` (continuously,
 *   within the renderer's `probeBudget`: update steps per frame shared by all realtime probes, a
 *   step being one cube face drawn or one face prefiltered, 12 per update; the new prefiltered
 *   cube replaces the drawn one only when it is complete).
 *   `WebGL3DRenderer.BakeReflectionProbes(scene)` captures every probe now (an editor's "Bake").
 * - **Influence**: the axis-aligned box `size` (full extents) around `position + center`. A point's
 *   weight is 1 deeper than `blendDistance` inside the box and falls linearly to 0 at its faces.
 * - **Application** (GF_PROBES, a variant of GF_IBL programs: the probes need an
 *   EnvironmentLight, which they blend over): each mesh gets the 2 probes that weigh most at its
 *   bounding sphere's centre (ties: the smaller box); per pixel the first (the more specific) covers
 *   `w0`, the second `w1 (1 − w0)` of what remains and the EnvironmentLight the rest, so crossing
 *   a box face blends over `blendDistance` (no pop). With `boxProjection` the reflected ray is
 *   intersected with the box (parallax correction: walls of a room line up with their
 *   reflections); otherwise the cube is sampled by direction like a distant environment.
 *
 * WebGL only (the WebGPU backend has no IBL yet).
 */

/** The node component a scene node declares a probe with (`node.components.ReflectionProbe`). */
export const REFLECTION_PROBE_COMPONENT = "ReflectionProbe";
/** The accepted `mode` values. */
export const PROBE_UPDATE_MODES = Object.freeze(/** @type {const} */ (["once", "onChange", "realtime"]));
/** The accepted `resolution` values (cube face size). */
export const PROBE_RESOLUTIONS = Object.freeze([16, 32, 64, 128, 256, 512]);

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

/**
 * The `ReflectionProbe` component's fields in the `SceneComponents` format (an editor's
 * inspector); the probe's position is its node's world position.
 */
export const REFLECTION_PROBE_FIELDS = Object.freeze([
    field({ key: "enabled", type: "boolean", default: true, description: "Capture and apply the probe (false keeps it for later)." }),
    field({ key: "size", type: "vec3", min: 0.01, step: 0.1, default: [10, 5, 10], unit: "m", description: "Influence box: width, height and depth (world units, axis-aligned)." }),
    field({ key: "center", type: "vec3", step: 0.05, default: [0, 0, 0], unit: "m", description: "Centre of the box from the capture point (the node's position)." }),
    field({ key: "blendDistance", type: "number", min: 0, step: 0.05, default: 1, unit: "m", description: "Distance inside the box over which the probe fades in (blends with its neighbours and the environment)." }),
    field({ key: "resolution", type: "select", options: PROBE_RESOLUTIONS, default: 128, description: "Face size of the captured cube (and of its prefiltered copy)." }),
    field({ key: "mode", type: "select", options: PROBE_UPDATE_MODES, default: "once", description: "When it is captured: \"once\" (first use and Bake), \"onChange\" (also when moved or resized) or \"realtime\" (continuously, within the renderer's probe budget)." }),
    field({ key: "boxProjection", type: "boolean", default: true, description: "Parallax-correct the reflections against the box (rooms, streets); off: an infinitely distant cube." }),
    field({ key: "intensity", type: "number", min: 0, max: 16, step: 0.05, default: 1, description: "Multiplier of the captured radiance." }),
    field({ key: "irradiance", type: "boolean", default: false, description: "Also light the diffuse term with SH L2 irradiance from the capture (otherwise the environment's)." }),
    field({ key: "near", type: "number", min: 0.001, step: 0.01, default: 0.1, unit: "m", description: "Near plane of the capture." }),
    field({ key: "far", type: "number", min: 0, step: 1, default: 0, unit: "m", description: "Far plane of the capture (0: 4 × the box diagonal, at least 100)." }),
]);

/** @typedef {"once"|"onChange"|"realtime"} ProbeUpdateMode */

/**
 * The last capture of a probe (`ReflectionProbe.bake`), set by the renderer.
 * @typedef {Object} ReflectionProbeBake
 * @property {"ready"|"unavailable"} state
 * @property {string} [reason] - Why it is unavailable ("no-extension", "program", "incomplete-framebuffer").
 * @property {number} [ms] - CPU time of the last complete capture (draws, prefilter and, with irradiance, the read-back).
 * @property {number} [bytes] - GPU bytes the probe keeps (capture and prefiltered cubes).
 * @property {number} [resolution]
 * @property {number} [levels]
 * @property {number} [captures] - Complete captures so far.
 * @property {number[]|null} [irradiance] - The 27 SH9 numbers (as EnvironmentBake's), or null without `irradiance`.
 */

/**
 * A local reflection probe (see the module comment).
 *
 * @example
 * const probe = scene.Add(new ReflectionProbe({ position: [0, 1.5, 0], size: [8, 3, 6], blendDistance: 0.5 }));
 * renderer.BakeReflectionProbes(scene); // or let mode "once" capture it on first use
 */
export class ReflectionProbe {
    /** The `ReflectionProbe` component's schema (CAN-02): REFLECTION_PROBE_FIELDS. */
    static schema = Object.freeze({ label: "Reflection Probe", fields: REFLECTION_PROBE_FIELDS });

    /**
     * A `ReflectionProbe` component's values over the schema defaults (numbers clamped).
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any>}
     */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(REFLECTION_PROBE_FIELDS, values);
    }

    /**
     * @param {Object} [options]
     * @param {number[]} [options.position=[0, 0, 0]] - Capture point (world).
     * @param {number[]} [options.size=[10, 5, 10]] - Influence box extents (full width, height, depth).
     * @param {number[]} [options.center=[0, 0, 0]] - Box centre from `position`.
     * @param {number} [options.blendDistance=1]
     * @param {number} [options.resolution=128] - Cube face size (a power of two, 16..512).
     * @param {ProbeUpdateMode} [options.mode="once"]
     * @param {boolean} [options.boxProjection=true]
     * @param {number} [options.intensity=1]
     * @param {boolean} [options.irradiance=false]
     * @param {number} [options.near=0.1]
     * @param {number} [options.far=0] - 0: 4 × the box diagonal (at least 100).
     * @param {boolean} [options.enabled=true]
     * @param {string} [options.name]
     */
    constructor({ position = [0, 0, 0], size = [10, 5, 10], center = [0, 0, 0], blendDistance = 1, resolution = 128, mode = "once",
        boxProjection = true, intensity = 1, irradiance = false, near = 0.1, far = 0, enabled = true, name = "" } = {}) {
        if (!(Number.isInteger(resolution) && resolution >= 16 && resolution <= 512 && (resolution & (resolution - 1)) === 0))
            throw new RangeError(`ReflectionProbe resolution must be a power of two in [16, 512], got ${resolution}.`);
        if (!PROBE_UPDATE_MODES.includes(/** @type {any} */ (mode))) throw new RangeError(`ReflectionProbe mode must be one of ${PROBE_UPDATE_MODES.join(", ")}, got ${mode}.`);
        /** @readonly @type {true} */
        this.isReflectionProbe = true;
        this.name = name;
        this.enabled = enabled;
        this.position = [...position];
        this.size = [...size];
        this.center = [...center];
        this.blendDistance = blendDistance;
        this.resolution = resolution;
        /** @type {ProbeUpdateMode} */
        this.mode = mode;
        this.boxProjection = boxProjection;
        this.intensity = intensity;
        this.irradiance = irradiance;
        this.near = near;
        this.far = far;
        /** Bumped by Invalidate(): the renderer captures again when it changes. */
        this.version = 0;
        /** @type {ReflectionProbeBake|null} The last capture (set by the renderer); null before the first. */
        this.bake = null;
    }

    /** Asks every renderer drawing this probe to capture it again (e.g. after the scene around it changed). */
    Invalidate() {
        this.version++;
    }

    /**
     * The influence box, world space.
     * @param {{min: number[], max: number[]}} [out]
     * @returns {{min: number[], max: number[]}}
     */
    Bounds(out = { min: [0, 0, 0], max: [0, 0, 0] }) {
        for (let i = 0; i < 3; i++) {
            const middle = this.position[i] + (this.center[i] ?? 0), half = Math.abs(this.size[i]) / 2;
            out.min[i] = middle - half; out.max[i] = middle + half;
        }
        return out;
    }

    /** The capture's far plane: `far`, or 4 × the box diagonal (at least 100). */
    FarPlane() {
        return this.far > 0 ? this.far : Math.max(100, 4 * Math.hypot(this.size[0], this.size[1], this.size[2]));
    }

    /** Mip levels of the prefiltered cube: down to 4² (at least 2), at most 7. */
    Levels() {
        return Math.max(2, Math.min(7, Math.log2(this.resolution) - 1));
    }

    /**
     * The influence of this probe at a world point (CPU twin of gf_probes' weight).
     * @param {ArrayLike<number>} point
     * @returns {number} 0..1
     */
    WeightAt(point) {
        const { min, max } = this.Bounds(scratchBox);
        return ProbeBoxWeight(min, max, this.blendDistance, point);
    }
}

const scratchBox = { min: [0, 0, 0], max: [0, 0, 0] };

/**
 * A box's influence at a point: 1 deeper than `blend` inside, falling linearly to 0 at the faces
 * (a hard edge with `blend` 0), 0 outside.
 * @param {ArrayLike<number>} min
 * @param {ArrayLike<number>} max
 * @param {number} blend
 * @param {ArrayLike<number>} p
 * @returns {number}
 */
export function ProbeBoxWeight(min, max, blend, p) {
    let inside = Infinity;
    for (let i = 0; i < 3; i++) inside = Math.min(inside, p[i] - min[i], max[i] - p[i]);
    if (inside < 0) return 0;
    if (!(blend > 0)) return 1;
    return Math.min(1, inside / blend);
}

/**
 * Box projection (parallax correction, Lagarde 2012): the direction from the capture point to
 * where the ray `origin + t R` leaves the box. A point outside the box keeps `R`.
 * @param {ArrayLike<number>} origin - The shaded point.
 * @param {ArrayLike<number>} R - Reflected direction (unit).
 * @param {ArrayLike<number>} min
 * @param {ArrayLike<number>} max
 * @param {ArrayLike<number>} capture - The probe's capture point.
 * @returns {number[]} The (unnormalized) direction to sample the cube with.
 */
export function BoxProjectDirection(origin, R, min, max, capture) {
    let t = Infinity;
    for (let i = 0; i < 3; i++) {
        if (origin[i] < min[i] || origin[i] > max[i]) return [R[0], R[1], R[2]];
        const d = R[i];
        if (Math.abs(d) < 1e-8) continue;
        t = Math.min(t, ((d > 0 ? max[i] : min[i]) - origin[i]) / d);
    }
    if (!Number.isFinite(t)) return [R[0], R[1], R[2]];
    return [0, 1, 2].map(i => origin[i] + R[i] * t - capture[i]);
}

/**
 * The (at most) 2 probes a mesh is drawn with: the enabled, ready ones weighing most at its
 * bounding sphere's centre, else (centre outside every box) those whose box the sphere touches,
 * closest first; ties go to the smaller box (the more specific). `out` is filled and returned.
 * @template {{probe: ReflectionProbe, weight: number, volume: number}} T
 * @param {readonly ReflectionProbe[]} probes
 * @param {ArrayLike<number>} sphere - [x, y, z, radius].
 * @param {(probe: ReflectionProbe) => boolean} [usable] - Whether a probe can be drawn (e.g. captured).
 * @param {ReflectionProbe[]} [out]
 * @returns {ReflectionProbe[]}
 */
export function SelectProbes(probes, sphere, usable = () => true, out = []) {
    out.length = 0;
    let best0 = null, best1 = null, score0 = -Infinity, score1 = -Infinity, volume0 = Infinity, volume1 = Infinity;
    for (const probe of probes) {
        if (!probe?.isReflectionProbe || probe.enabled === false || !usable(probe)) continue;
        const { min, max } = probe.Bounds(scratchBox);
        // Distance from the sphere's centre to the box (0 inside), against its radius.
        let gap = 0;
        for (let i = 0; i < 3; i++) { const d = Math.max(min[i] - sphere[i], 0, sphere[i] - max[i]); gap += d * d; }
        gap = Math.sqrt(gap);
        if (gap > sphere[3]) continue;
        const weight = ProbeBoxWeight(min, max, probe.blendDistance, sphere);
        // Inside: the weight (0..1] ranks; touching only: below every inside probe, closer first.
        const score = weight > 0 ? weight : -gap / Math.max(sphere[3], 1e-6) - 1;
        const volume = Math.abs(probe.size[0] * probe.size[1] * probe.size[2]);
        const better = (s, v, bs, bv) => s > bs + 1e-9 || (Math.abs(s - bs) <= 1e-9 && v < bv);
        if (better(score, volume, score0, volume0)) {
            best1 = best0; score1 = score0; volume1 = volume0;
            best0 = probe; score0 = score; volume0 = volume;
        } else if (better(score, volume, score1, volume1)) {
            best1 = probe; score1 = score; volume1 = volume;
        }
    }
    if (best0) out.push(best0);
    if (best1) out.push(best1);
    // Per pixel the first covers w0 and the second the rest: the smaller (more specific) box first.
    if (out.length === 2 && volume1 < volume0) out.reverse();
    return out;
}

/**
 * The per-pixel blend of up to 2 probes over the environment (CPU twin of gfProbeBlend): weights of
 * probe 0, probe 1 and the environment, summing to 1.
 * @param {number} w0 - Probe 0's box weight at the point.
 * @param {number} w1 - Probe 1's.
 * @returns {[number, number, number]}
 */
export function ProbeBlendWeights(w0, w1) {
    const a = Math.min(Math.max(w0, 0), 1), b = Math.min(Math.max(w1, 0), 1) * (1 - Math.min(Math.max(w0, 0), 1));
    return [a, b, 1 - a - b];
}
