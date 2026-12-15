/**
 * Checks a `clusteredLighting` value: `undefined`, `null`, a boolean or an object of CLUSTERED_LIGHTING_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths.
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateClusteredLighting(value: unknown, path: string): {
    errors: {
        path: string;
        message: string;
    }[];
    warnings: {
        path: string;
        message: string;
    }[];
};
/**
 * The settings a renderer keeps: null for `false` / `null` / `undefined` (off), the defaults for
 * `true`, else the object over the defaults. Throws on an invalid value.
 * @param {unknown} value
 * @returns {ClusteredLightingSettings|null}
 */
export function ResolveClusteredLighting(value: unknown): ClusteredLightingSettings | null;
/**
 * The `intensity` of a physical-falloff point or spot light that emits `lumens` in every direction
 * (an isotropic bulb: candela = lm / 4π). A spot keeps the bulb's intensity inside its cone (its
 * cone masks the bulb, as in Frostbite), so changing the cone does not change how bright it is.
 * @param {number} lumens
 * @returns {number}
 */
export function LumensToIntensity(lumens: number): number;
/**
 * CPU reference of a local light's distance attenuation (the GLSL in CLUSTERED_LIGHTING_CHUNK).
 * @param {number} distance - From the light, world units.
 * @param {number} range - Where it reaches 0.
 * @param {"legacy"|"physical"|string} [falloff="legacy"]
 * @returns {number} Multiplies `intensity`.
 */
export function LightAttenuation(distance: number, range: number, falloff?: "legacy" | "physical" | string): number;
/**
 * The bounding sphere of a light's lit volume (world space): a point light's range sphere; a spot
 * light's cone (apex, axis, range, outer half-angle θ): θ ≤ 45°, the sphere through the apex and
 * the cap rim (radius range / (2 cos θ)); wider, the cap's own sphere (radius range · sin θ), or
 * the range sphere when that is smaller.
 * @param {{type: string, position?: ArrayLike<number>, direction?: ArrayLike<number>, range?: number, outerAngle?: number}} light
 * @param {Float64Array|number[]} out - x, y, z, radius.
 * @returns {Float64Array|number[]}
 */
export function LightBoundingSphere(light: {
    type: string;
    position?: ArrayLike<number>;
    direction?: ArrayLike<number>;
    range?: number;
    outerAngle?: number;
}, out: Float64Array | number[]): Float64Array | number[];
/**
 * The GF_CLUSTERED form of a lit fragment source (includes expanded): CLUSTERED_LIGHTING_CHUNK
 * before gf_lights' `gfLighting()`, and the point and spot loops of `gfLighting()` and
 * `gfLightingPbr()` replaced by one loop over the fragment's cluster. Null when the source does not
 * hold `gfLighting()` exactly once or its loops were edited (a project's own lighting): it then
 * draws with the 4 + 2 light uniforms.
 * @param {string} fragment
 * @returns {string|null}
 */
export function ClusteredLightingFragment(fragment: string): string | null;
/**
 * #181 (G18 bridge on WebGL2): clustered forward lighting, and the physical falloff of local lights.
 *
 * - **Opt-in:** `WebGL3DRenderer({ clusteredLighting })`, the writable `renderer.clusteredLighting`
 *   or `settings.render.clusteredLighting` (`true` or `{ enabled, gridX, gridY, gridZ, near,
 *   maxLights }`). Off (the default), nothing changes: no texture, no pass, no program edit, the
 *   4 point + 2 spot uniforms of gf_lights (and SC2-09's per-object selection) as before.
 * - **Grid:** the view frustum of the pass camera split into `gridX` × `gridY` screen tiles and
 *   `gridZ` depth slices (16 × 9 × 24 by default), the slices logarithmic in view depth from
 *   `near` to the camera's far plane (slice 0 also holds everything closer than `near`). Built on
 *   the CPU for every pass that draws lit meshes with its own camera (main view, planar reflection,
 *   probe faces): each point light's range sphere, and each spot light's cone bounding sphere, is
 *   tested against the cluster boxes (view-space AABB of the tile between the slice's depths) in
 *   the range its projected box covers. Lights are not limited per mesh or per cluster.
 * - **Data:** one RGBA32UI texture (`CLUSTER_TEXTURE_WIDTH` texels wide, rows as needed), so the
 *   programs need a single extra sampler (WebGL2 guarantees 16 and the terrain programs use them
 *   all; the lit ones use far fewer): four texels per light (position / range, colour / intensity,
 *   spot direction / cos outer, cos inner / spot / falloff / shadow record, floats as bits), then
 *   one texel per cluster (first index, count), then the index list (four per texel).
 * - **Programs:** GF_CLUSTERED rewrites the point and spot loops of gf_lights' `gfLighting()` and
 *   gf_pbr's `gfLightingPbr()` (`ClusteredLightingFragment`) into one loop over the lights of the
 *   fragment's cluster (found from its world position with the pass camera's view-projection, not
 *   gl_FragCoord, so any viewport works). Toon bands, Blinn-Phong and GGX keep their own light
 *   functions; AAA-09 local shadows read the shadow record each light carries; the volumetric fog's
 *   march reads the cluster of each march point. `gfKeyLightDirection` / `gfKeyLightColor` (rim,
 *   clearcoat, subsurface) still read the first point / spot light of the frame (the frame-wide
 *   uniforms stay bound).
 * - **Falloff:** `falloff: "legacy"` (the default) is gf_lights' `intensity × (1 − d / range)²`.
 *   `falloff: "physical"` is the inverse-square law with a smooth window that reaches 0 at `range`
 *   (Karis 2013, Frostbite: `intensity / max(d², 1 cm²) × saturate(1 − (d / range)⁴)²`). Its
 *   `intensity` is the illuminance at 1 m in the engine's light unit (a white Lambert surface 1 m
 *   away, facing the light, shows `colour × intensity` before exposure, see gf_brdf): photometric
 *   candela with a physical camera exposure, or `LumensToIntensity(lumens)` for a bulb's lumens.
 *   Only clustered lighting draws it (the legacy uniforms have no slot for it): without it a
 *   physical light draws with the legacy falloff and the renderer warns once.
 */
/** Texels per row of the cluster data texture. */
export const CLUSTER_TEXTURE_WIDTH: 1024;
/** RGBA32UI texels of one light record. */
export const CLUSTER_LIGHT_TEXELS: 4;
/** The `falloff` values of point and spot lights. */
export const LIGHT_FALLOFFS: readonly ["legacy", "physical"];
/** Defaults of `clusteredLighting: true` (and of the keys an object leaves out). */
export const CLUSTERED_LIGHTING_DEFAULTS: Readonly<{
    enabled: true;
    gridX: 16;
    gridY: 9;
    gridZ: 24;
    near: 0.5;
    maxLights: 1024;
}>;
/** The most lights a clustered frame takes (the light records' share of the texture). */
export const CLUSTERED_MAX_LIGHTS: 4096;
/** Smallest squared distance of the physical falloff (1 cm²): keeps a light inside a surface finite. */
export const PHYSICAL_FALLOFF_MIN_DISTANCE2: 0.0001;
/**
 * The clustered-lighting settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.clusteredLighting` and of `WebGL3DRenderer({ clusteredLighting })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const CLUSTERED_LIGHTING_FIELDS: readonly Readonly<SchemaField>[];
/**
 * The cluster grid of one camera and its light lists, packed for the GPU (see the module comment).
 * `Build` fills `data` (`texels` RGBA32UI texels, `rows` rows of CLUSTER_TEXTURE_WIDTH) and the
 * uniforms the programs read; `stats` describes the last build.
 */
export class LightClusters {
    /** Packed texture contents (`rows` × CLUSTER_TEXTURE_WIDTH × 4 uints are valid). */
    data: Uint32Array<ArrayBuffer>;
    /** The same buffer as floats (light records). */
    floats: Float32Array<ArrayBuffer>;
    rows: number;
    texels: number;
    /** uClusterGrid: gridX, gridY, gridZ, light count. */
    grid: Int32Array<ArrayBuffer>;
    /** uClusterStart: first grid texel, first index texel. */
    start: Int32Array<ArrayBuffer>;
    /** uClusterSlice: log2 scale and bias of the slice index. */
    slice: Float32Array<ArrayBuffer>;
    /** uClusterViewProjection (the camera's projection × view). */
    viewProjection: Float32Array<ArrayBuffer>;
    /** uClusterDepth: the view depth of a world point is dot(depthRow, (p, 1)). */
    depthRow: Float32Array<ArrayBuffer>;
    /** The lights of the last build, in record order. */
    lights: any[];
    /** @type {ClusterBuildStats} */
    stats: ClusterBuildStats;
    counts: Uint32Array<ArrayBuffer>;
    pairs: Uint32Array<ArrayBuffer>;
    sphere: Float64Array<ArrayBuffer>;
    /**
     * Builds the grid for a camera.
     * @param {{viewMatrix: ArrayLike<number>, projectionMatrix: ArrayLike<number>, near?: number, far?: number}} camera
     * @param {readonly any[]} lights - Point and spot lights (enabled ones are taken, in order, up to `maxLights`).
     * @param {ClusteredLightingSettings} settings
     * @param {(light: any) => number} [shadowRecord] - The light's AAA-09 local shadow record (-1: none).
     * @returns {this}
     */
    Build(camera: {
        viewMatrix: ArrayLike<number>;
        projectionMatrix: ArrayLike<number>;
        near?: number;
        far?: number;
    }, lights: readonly any[], settings: ClusteredLightingSettings, shadowRecord?: (light: any) => number): this;
    bounds: any;
    tilesX: any;
    tilesY: any;
    /**
     * The lights (indices into `lights`) the cluster holding a world point lists, as the GLSL finds
     * it (for tests and tools).
     * @param {ArrayLike<number>} p
     * @returns {number[]}
     */
    LightsAt(p: ArrayLike<number>): number[];
}
/**
 * GF_CLUSTERED: the cluster data and the light loop's helpers (included before gf_lights'
 * `gfLighting()` by ClusteredLightingFragment; the volumetric march includes it too).
 */
export const CLUSTERED_LIGHTING_CHUNK: string;
/** The line ClusteredLightingFragment's loops have where LocalShadowFragment adds the light's shadow. */
export const CLUSTER_SHADOW_LINE: "        // gfClusterShadow\n";
/**
 * The clustered-lighting settings as the renderer keeps them (`ResolveClusteredLighting`, `renderer.clusteredLighting`).
 */
export type ClusteredLightingSettings = {
    /**
     * - Draw with clustered lighting (false keeps the values for later).
     */
    enabled: boolean;
    /**
     * - Screen tiles across.
     */
    gridX: number;
    /**
     * - Screen tiles down.
     */
    gridY: number;
    /**
     * - Depth slices.
     */
    gridZ: number;
    /**
     * - View depth where the second slice starts.
     */
    near: number;
    /**
     * - Point and spot lights per frame at most.
     */
    maxLights: number;
};
/**
 * One cluster build (`WebGL3DRenderer.stats.clusteredLighting`, `LightClusters.stats`).
 */
export type ClusterBuildStats = {
    /**
     * - Lights with a record.
     */
    lights: number;
    /**
     * - Of those, lights in no cluster (outside the view).
     */
    culled: number;
    /**
     * - Lights past `maxLights`.
     */
    dropped: number;
    /**
     * - Clusters in the grid.
     */
    clusters: number;
    /**
     * - Clusters with at least one light.
     */
    used: number;
    /**
     * - Entries of the index list (light × cluster pairs).
     */
    indices: number;
    /**
     * - Most lights in one cluster.
     */
    maxPerCluster: number;
    /**
     * - Mean lights per non-empty cluster.
     */
    meanPerUsed: number;
    /**
     * - Texture rows uploaded.
     */
    rows: number;
    /**
     * - CPU time of the build.
     */
    ms: number;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
