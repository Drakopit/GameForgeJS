/**
 * A box's influence at a point: 1 deeper than `blend` inside, falling linearly to 0 at the faces
 * (a hard edge with `blend` 0), 0 outside.
 * @param {ArrayLike<number>} min
 * @param {ArrayLike<number>} max
 * @param {number} blend
 * @param {ArrayLike<number>} p
 * @returns {number}
 */
export function ProbeBoxWeight(min: ArrayLike<number>, max: ArrayLike<number>, blend: number, p: ArrayLike<number>): number;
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
export function BoxProjectDirection(origin: ArrayLike<number>, R: ArrayLike<number>, min: ArrayLike<number>, max: ArrayLike<number>, capture: ArrayLike<number>): number[];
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
export function SelectProbes<T extends {
    probe: ReflectionProbe;
    weight: number;
    volume: number;
}>(probes: readonly ReflectionProbe[], sphere: ArrayLike<number>, usable?: (probe: ReflectionProbe) => boolean, out?: ReflectionProbe[]): ReflectionProbe[];
/**
 * The per-pixel blend of up to 2 probes over the environment (CPU twin of gfProbeBlend): weights of
 * probe 0, probe 1 and the environment, summing to 1.
 * @param {number} w0 - Probe 0's box weight at the point.
 * @param {number} w1 - Probe 1's.
 * @returns {[number, number, number]}
 */
export function ProbeBlendWeights(w0: number, w1: number): [number, number, number];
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
export const REFLECTION_PROBE_COMPONENT: "ReflectionProbe";
/** The accepted `mode` values. */
export const PROBE_UPDATE_MODES: readonly ["once", "onChange", "realtime"];
/** The accepted `resolution` values (cube face size). */
export const PROBE_RESOLUTIONS: readonly number[];
/**
 * The `ReflectionProbe` component's fields in the `SceneComponents` format (an editor's
 * inspector); the probe's position is its node's world position.
 */
export const REFLECTION_PROBE_FIELDS: readonly any[];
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
    static schema: Readonly<{
        label: "Reflection Probe";
        fields: readonly any[];
    }>;
    /**
     * A `ReflectionProbe` component's values over the schema defaults (numbers clamped).
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any>}
     */
    static Resolve(values?: Record<string, any>): Record<string, any>;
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
    constructor({ position, size, center, blendDistance, resolution, mode, boxProjection, intensity, irradiance, near, far, enabled, name }?: {
        position?: number[];
        size?: number[];
        center?: number[];
        blendDistance?: number;
        resolution?: number;
        mode?: ProbeUpdateMode;
        boxProjection?: boolean;
        intensity?: number;
        irradiance?: boolean;
        near?: number;
        far?: number;
        enabled?: boolean;
        name?: string;
    });
    /** @readonly @type {true} */
    readonly isReflectionProbe: true;
    name: string;
    enabled: boolean;
    position: number[];
    size: number[];
    center: number[];
    blendDistance: number;
    resolution: number;
    /** @type {ProbeUpdateMode} */
    mode: ProbeUpdateMode;
    boxProjection: boolean;
    intensity: number;
    irradiance: boolean;
    near: number;
    far: number;
    /** Bumped by Invalidate(): the renderer captures again when it changes. */
    version: number;
    /** @type {ReflectionProbeBake|null} The last capture (set by the renderer); null before the first. */
    bake: ReflectionProbeBake | null;
    /** Asks every renderer drawing this probe to capture it again (e.g. after the scene around it changed). */
    Invalidate(): void;
    /**
     * The influence box, world space.
     * @param {{min: number[], max: number[]}} [out]
     * @returns {{min: number[], max: number[]}}
     */
    Bounds(out?: {
        min: number[];
        max: number[];
    }): {
        min: number[];
        max: number[];
    };
    /** The capture's far plane: `far`, or 4 × the box diagonal (at least 100). */
    FarPlane(): number;
    /** Mip levels of the prefiltered cube: down to 4² (at least 2), at most 7. */
    Levels(): number;
    /**
     * The influence of this probe at a world point (CPU twin of gf_probes' weight).
     * @param {ArrayLike<number>} point
     * @returns {number} 0..1
     */
    WeightAt(point: ArrayLike<number>): number;
}
export type ProbeUpdateMode = "once" | "onChange" | "realtime";
/**
 * The last capture of a probe (`ReflectionProbe.bake`), set by the renderer.
 */
export type ReflectionProbeBake = {
    state: "ready" | "unavailable";
    /**
     * - Why it is unavailable ("no-extension", "program", "incomplete-framebuffer").
     */
    reason?: string;
    /**
     * - CPU time of the last complete capture (draws, prefilter and, with irradiance, the read-back).
     */
    ms?: number;
    /**
     * - GPU bytes the probe keeps (capture and prefiltered cubes).
     */
    bytes?: number;
    resolution?: number;
    levels?: number;
    /**
     * - Complete captures so far.
     */
    captures?: number;
    /**
     * - The 27 SH9 numbers (as EnvironmentBake's), or null without `irradiance`.
     */
    irradiance?: number[] | null;
};
