// @ts-check
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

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
export const CLUSTER_TEXTURE_WIDTH = 1024;
/** RGBA32UI texels of one light record. */
export const CLUSTER_LIGHT_TEXELS = 4;
/** The `falloff` values of point and spot lights. */
export const LIGHT_FALLOFFS = Object.freeze(/** @type {const} */ (["legacy", "physical"]));
/** Defaults of `clusteredLighting: true` (and of the keys an object leaves out). */
export const CLUSTERED_LIGHTING_DEFAULTS = Object.freeze({ enabled: true, gridX: 16, gridY: 9, gridZ: 24, near: 0.5, maxLights: 1024 });
/** The most lights a clustered frame takes (the light records' share of the texture). */
export const CLUSTERED_MAX_LIGHTS = 4096;
/** Smallest squared distance of the physical falloff (1 cm²): keeps a light inside a surface finite. */
export const PHYSICAL_FALLOFF_MIN_DISTANCE2 = 1e-4;

/**
 * The clustered-lighting settings in the `SceneComponents` field format (CAN-02): the sub-fields of
 * `settings.render.clusteredLighting` and of `WebGL3DRenderer({ clusteredLighting })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const CLUSTERED_LIGHTING_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Light every lit mesh with all the point and spot lights of its cluster (false: the 4 point + 2 spot lights per mesh; the values are kept)." },
    { key: "gridX", type: "number", min: 1, max: 64, step: 1, default: 16, description: "Screen tiles across." },
    { key: "gridY", type: "number", min: 1, max: 64, step: 1, default: 9, description: "Screen tiles down." },
    { key: "gridZ", type: "number", min: 1, max: 64, step: 1, default: 24, description: "Depth slices (logarithmic from near to the camera's far plane)." },
    { key: "near", type: "number", min: 0.01, step: 0.05, default: 0.5, description: "View depth where the second slice starts: the first slice holds everything closer." },
    { key: "maxLights", type: "number", min: 1, max: CLUSTERED_MAX_LIGHTS, step: 1, default: 1024, description: "Point and spot lights per frame at most (in scene order); the rest are not drawn." },
].map(field => Object.freeze(field)));

const KEYS = CLUSTERED_LIGHTING_FIELDS.map(field => field.key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isInteger = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

/**
 * Checks a `clusteredLighting` value: `undefined`, `null`, a boolean or an object of CLUSTERED_LIGHTING_FIELDS keys.
 * @param {unknown} value
 * @param {string} path - Prefix of the issue paths.
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function ValidateClusteredLighting(value, path) {
    const errors = [], warnings = [];
    if (value === undefined || value === null || typeof value === "boolean") return { errors, warnings };
    if (!isObject(value)) {
        errors.push({ path, message: "expected true, false or { enabled, gridX, gridY, gridZ, near, maxLights }" });
        return { errors, warnings };
    }
    const v = /** @type {Record<string, unknown>} */ (value);
    for (const key of Object.keys(v)) if (!KEYS.includes(key)) warnings.push({ path: `${path}.${key}`, message: "unknown key (kept, ignored)" });
    if ("enabled" in v && typeof v.enabled !== "boolean") errors.push({ path: `${path}.enabled`, message: "expected true or false" });
    for (const key of ["gridX", "gridY", "gridZ"]) if (key in v && !isInteger(v[key], 1, 64)) errors.push({ path: `${path}.${key}`, message: "expected an integer from 1 to 64" });
    if ("near" in v && !(typeof v.near === "number" && Number.isFinite(v.near) && v.near > 0)) errors.push({ path: `${path}.near`, message: "expected a number > 0" });
    if ("maxLights" in v && !isInteger(v.maxLights, 1, CLUSTERED_MAX_LIGHTS)) errors.push({ path: `${path}.maxLights`, message: `expected an integer from 1 to ${CLUSTERED_MAX_LIGHTS}` });
    return { errors, warnings };
}

/**
 * The settings a renderer keeps: null for `false` / `null` / `undefined` (off), the defaults for
 * `true`, else the object over the defaults. Throws on an invalid value.
 * @param {unknown} value
 * @returns {ClusteredLightingSettings|null}
 */
export function ResolveClusteredLighting(value) {
    if (value === null || value === false || value === undefined) return null;
    if (value === true) return { ...CLUSTERED_LIGHTING_DEFAULTS };
    const { errors } = ValidateClusteredLighting(value, "clusteredLighting");
    if (errors.length) throw new TypeError(`Invalid clusteredLighting: ${errors.map(issue => `${issue.path}: ${issue.message}`).join("; ")}`);
    const settings = /** @type {ClusteredLightingSettings} */ ({ ...CLUSTERED_LIGHTING_DEFAULTS });
    for (const key of KEYS) if (key in /** @type {object} */ (value)) settings[key] = value[key];
    return settings;
}

/**
 * The `intensity` of a physical-falloff point or spot light that emits `lumens` in every direction
 * (an isotropic bulb: candela = lm / 4π). A spot keeps the bulb's intensity inside its cone (its
 * cone masks the bulb, as in Frostbite), so changing the cone does not change how bright it is.
 * @param {number} lumens
 * @returns {number}
 */
export function LumensToIntensity(lumens) {
    return Math.max(Number(lumens) || 0, 0) / (4 * Math.PI);
}

/**
 * CPU reference of a local light's distance attenuation (the GLSL in CLUSTERED_LIGHTING_CHUNK).
 * @param {number} distance - From the light, world units.
 * @param {number} range - Where it reaches 0.
 * @param {"legacy"|"physical"|string} [falloff="legacy"]
 * @returns {number} Multiplies `intensity`.
 */
export function LightAttenuation(distance, range, falloff = "legacy") {
    const r = Math.max(Number(range) || 0, 1e-6);
    if (falloff === "physical") {
        const d2 = distance * distance;
        const q = d2 / (r * r);
        const window = Math.min(Math.max(1 - q * q, 0), 1);
        return window * window / Math.max(d2, PHYSICAL_FALLOFF_MIN_DISTANCE2);
    }
    const a = Math.min(Math.max(1 - distance / r, 0), 1);
    return a * a;
}

/**
 * The bounding sphere of a light's lit volume (world space): a point light's range sphere; a spot
 * light's cone (apex, axis, range, outer half-angle θ): θ ≤ 45°, the sphere through the apex and
 * the cap rim (radius range / (2 cos θ)); wider, the cap's own sphere (radius range · sin θ), or
 * the range sphere when that is smaller.
 * @param {{type: string, position?: ArrayLike<number>, direction?: ArrayLike<number>, range?: number, outerAngle?: number}} light
 * @param {Float64Array|number[]} out - x, y, z, radius.
 * @returns {Float64Array|number[]}
 */
export function LightBoundingSphere(light, out) {
    const p = light.position ?? [0, 0, 0];
    const range = Math.max(Number(light.range) || 0, 0);
    out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; out[3] = range;
    if (light.type !== "spot") return out;
    const angle = Math.min(Math.max(Number(light.outerAngle) || 0, 0), Math.PI / 2);
    const d = light.direction ?? [0, -1, 0];
    const length = Math.hypot(d[0], d[1], d[2]) || 1;
    let offset, radius;
    if (angle <= Math.PI / 4) { radius = range / (2 * Math.cos(angle)); offset = radius; }
    else { radius = range * Math.sin(angle); offset = range * Math.cos(angle); }
    if (radius >= range) return out;
    out[0] = p[0] + d[0] / length * offset; out[1] = p[1] + d[1] / length * offset; out[2] = p[2] + d[2] / length * offset; out[3] = radius;
    return out;
}

/**
 * The cluster grid of one camera and its light lists, packed for the GPU (see the module comment).
 * `Build` fills `data` (`texels` RGBA32UI texels, `rows` rows of CLUSTER_TEXTURE_WIDTH) and the
 * uniforms the programs read; `stats` describes the last build.
 */
export class LightClusters {
    constructor() {
        /** Packed texture contents (`rows` × CLUSTER_TEXTURE_WIDTH × 4 uints are valid). */
        this.data = new Uint32Array(CLUSTER_TEXTURE_WIDTH * 4 * 8);
        /** The same buffer as floats (light records). */
        this.floats = new Float32Array(this.data.buffer);
        this.rows = 0;
        this.texels = 0;
        /** uClusterGrid: gridX, gridY, gridZ, light count. */
        this.grid = new Int32Array(4);
        /** uClusterStart: first grid texel, first index texel. */
        this.start = new Int32Array(2);
        /** uClusterSlice: log2 scale and bias of the slice index. */
        this.slice = new Float32Array(2);
        /** uClusterViewProjection (the camera's projection × view). */
        this.viewProjection = new Float32Array(16);
        /** uClusterDepth: the view depth of a world point is dot(depthRow, (p, 1)). */
        this.depthRow = new Float32Array(4);
        /** The lights of the last build, in record order. */
        this.lights = [];
        /** @type {ClusterBuildStats} */
        this.stats = { lights: 0, culled: 0, dropped: 0, clusters: 0, used: 0, indices: 0, maxPerCluster: 0, meanPerUsed: 0, rows: 0, ms: 0 };
        this.counts = new Uint32Array(0);
        this.pairs = new Uint32Array(4096);
        this.sphere = new Float64Array(4);
    }

    /**
     * Builds the grid for a camera.
     * @param {{viewMatrix: ArrayLike<number>, projectionMatrix: ArrayLike<number>, near?: number, far?: number}} camera
     * @param {readonly any[]} lights - Point and spot lights (enabled ones are taken, in order, up to `maxLights`).
     * @param {ClusteredLightingSettings} settings
     * @param {(light: any) => number} [shadowRecord] - The light's AAA-09 local shadow record (-1: none).
     * @returns {this}
     */
    Build(camera, lights, settings, shadowRecord = () => -1) {
        const start = performance.now();
        const gx = settings.gridX, gy = settings.gridY, gz = settings.gridZ, clusters = gx * gy * gz;
        const view = camera.viewMatrix, projection = camera.projectionMatrix;
        const perspective = projection[11] !== 0;
        // The camera's near / far from its projection (works for any camera object).
        let cameraNear, cameraFar;
        if (perspective) {
            cameraNear = projection[14] / (projection[10] - 1);
            cameraFar = projection[14] / (projection[10] + 1);
        } else {
            cameraNear = (projection[14] + 1) / projection[10];
            cameraFar = (projection[14] - 1) / projection[10];
        }
        if (!(cameraFar > cameraNear)) { cameraNear = Number(camera.near) || 0.1; cameraFar = Number(camera.far) || 1000; }
        const near = Math.min(Math.max(settings.near, cameraNear, 1e-4), cameraFar * 0.999);
        const logRange = Math.log2(Math.max(cameraFar / near, 1.000001));
        const scale = gz / logRange;
        this.slice[0] = scale; this.slice[1] = -Math.log2(near) * scale;
        // Slice depth bounds (slice 0 starts at the camera's near plane, the last ends at its far one).
        const bounds = this.bounds = this.bounds?.length === gz + 1 ? this.bounds : new Float64Array(gz + 1);
        bounds[0] = Math.min(cameraNear, near);
        for (let k = 1; k < gz; k++) bounds[k] = near * Math.pow(2, k / scale);
        bounds[gz] = cameraFar;
        // Tile edges in NDC and their view-space slopes: x = (ndc + m8) · depth / m0 (perspective) or (ndc − m12) / m0.
        const tilesX = this.tilesX = this.tilesX?.length === gx + 1 ? this.tilesX : new Float64Array(gx + 1);
        const tilesY = this.tilesY = this.tilesY?.length === gy + 1 ? this.tilesY : new Float64Array(gy + 1);
        for (let i = 0; i <= gx; i++) tilesX[i] = perspective ? (-1 + 2 * i / gx + projection[8]) / projection[0] : (-1 + 2 * i / gx - projection[12]) / projection[0];
        for (let j = 0; j <= gy; j++) tilesY[j] = perspective ? (-1 + 2 * j / gy + projection[9]) / projection[5] : (-1 + 2 * j / gy - projection[13]) / projection[5];

        for (let i = 0; i < 16; i++) {
            let sum = 0;
            const row = i & 3, column = i >> 2;
            for (let k = 0; k < 4; k++) sum += projection[row + k * 4] * view[k + column * 4];
            this.viewProjection[i] = sum;
        }
        // View depth = −(view · p).z: the negated third row of the view matrix.
        this.depthRow[0] = -view[2]; this.depthRow[1] = -view[6]; this.depthRow[2] = -view[10]; this.depthRow[3] = -view[14];

        // The lights taken (enabled, with a range), in order.
        const taken = this.lights;
        taken.length = 0;
        let dropped = 0;
        for (const light of lights) {
            if (!light || light.enabled === false || !(Number(light.range) > 0) || !(Number(light.intensity) > 0)) continue;
            if (taken.length >= settings.maxLights) { dropped++; continue; }
            taken.push(light);
        }
        const count = taken.length;
        if (this.counts.length < clusters) this.counts = new Uint32Array(clusters);
        const counts = this.counts;
        counts.fill(0, 0, clusters);
        let pairs = this.pairs, pairCount = 0, culled = 0;
        const sphere = this.sphere;
        for (let index = 0; index < count; index++) {
            const light = taken[index];
            LightBoundingSphere(light, sphere);
            const wx = sphere[0], wy = sphere[1], wz = sphere[2], radius = sphere[3];
            const cx = view[0] * wx + view[4] * wy + view[8] * wz + view[12];
            const cy = view[1] * wx + view[5] * wy + view[9] * wz + view[13];
            const depth = -(view[2] * wx + view[6] * wy + view[10] * wz + view[14]);
            const zMin = depth - radius, zMax = depth + radius;
            if (zMax < bounds[0] || zMin > bounds[gz]) { culled++; continue; }
            const s0 = SliceOf(zMin, bounds, gz), s1 = SliceOf(zMax, bounds, gz);
            let any = false;
            for (let s = s0; s <= s1; s++) {
                const za = Math.max(bounds[s], zMin), zb = Math.min(bounds[s + 1], zMax);
                // Tile range of the sphere's box between za and zb (x / depth is monotonic in depth).
                let i0, i1, j0, j1;
                if (perspective) {
                    const xa = (cx - radius) / za, xb = (cx - radius) / zb, xc = (cx + radius) / za, xd = (cx + radius) / zb;
                    const ya = (cy - radius) / za, yb = (cy - radius) / zb, yc = (cy + radius) / za, yd = (cy + radius) / zb;
                    i0 = TileBelow(Math.min(xa, xb), tilesX, gx); i1 = TileAbove(Math.max(xc, xd), tilesX, gx);
                    j0 = TileBelow(Math.min(ya, yb), tilesY, gy); j1 = TileAbove(Math.max(yc, yd), tilesY, gy);
                } else {
                    i0 = TileBelow(cx - radius, tilesX, gx); i1 = TileAbove(cx + radius, tilesX, gx);
                    j0 = TileBelow(cy - radius, tilesY, gy); j1 = TileAbove(cy + radius, tilesY, gy);
                }
                if (i0 > i1 || j0 > j1) continue;
                const sa = bounds[s], sb = bounds[s + 1];
                // The closest depth of the slice to the centre (the AABB test's z part).
                const dz = depth < sa ? sa - depth : depth > sb ? depth - sb : 0;
                const r2 = radius * radius - dz * dz;
                if (r2 < 0) continue;
                for (let j = j0; j <= j1; j++) {
                    let yMin, yMax;
                    if (perspective) {
                        const a = tilesY[j], b = tilesY[j + 1];
                        yMin = Math.min(a * sa, a * sb); yMax = Math.max(b * sa, b * sb);
                    } else { yMin = tilesY[j]; yMax = tilesY[j + 1]; }
                    const dy = cy < yMin ? yMin - cy : cy > yMax ? cy - yMax : 0;
                    const ry = r2 - dy * dy;
                    if (ry < 0) continue;
                    for (let i = i0; i <= i1; i++) {
                        let xMin, xMax;
                        if (perspective) {
                            const a = tilesX[i], b = tilesX[i + 1];
                            xMin = Math.min(a * sa, a * sb); xMax = Math.max(b * sa, b * sb);
                        } else { xMin = tilesX[i]; xMax = tilesX[i + 1]; }
                        const dx = cx < xMin ? xMin - cx : cx > xMax ? cx - xMax : 0;
                        if (dx * dx > ry) continue;
                        const cluster = i + gx * (j + gy * s);
                        if (pairCount * 2 + 2 > pairs.length) {
                            const grown = new Uint32Array(pairs.length * 2);
                            grown.set(pairs);
                            pairs = this.pairs = grown;
                        }
                        pairs[pairCount * 2] = cluster; pairs[pairCount * 2 + 1] = index;
                        pairCount++;
                        counts[cluster]++;
                        any = true;
                    }
                }
            }
            if (!any) culled++;
        }

        // Layout: light records, grid, index list (4 per texel).
        const gridStart = count * CLUSTER_LIGHT_TEXELS;
        const indexStart = gridStart + clusters;
        const texels = indexStart + Math.ceil(pairCount / 4);
        const rows = Math.max(Math.ceil(texels / CLUSTER_TEXTURE_WIDTH), 1);
        if (this.data.length < rows * CLUSTER_TEXTURE_WIDTH * 4) {
            this.data = new Uint32Array(NextPowerOfTwo(rows) * CLUSTER_TEXTURE_WIDTH * 4);
            this.floats = new Float32Array(this.data.buffer);
        }
        const data = this.data, floats = this.floats;
        for (let index = 0; index < count; index++) {
            const light = taken[index], b = index * CLUSTER_LIGHT_TEXELS * 4;
            const p = light.position ?? [0, 0, 0], c = light.color ?? [1, 1, 1];
            floats[b] = p[0]; floats[b + 1] = p[1]; floats[b + 2] = p[2]; floats[b + 3] = light.range;
            floats[b + 4] = c[0]; floats[b + 5] = c[1]; floats[b + 6] = c[2]; floats[b + 7] = light.intensity;
            const spot = light.type === "spot";
            const d = spot ? light.direction ?? [0, -1, 0] : [0, -1, 0];
            floats[b + 8] = d[0]; floats[b + 9] = d[1]; floats[b + 10] = d[2];
            floats[b + 11] = spot ? Math.cos(light.outerAngle) : -2;
            floats[b + 12] = spot ? Math.cos(light.innerAngle) : -1;
            floats[b + 13] = spot ? 1 : 0;
            floats[b + 14] = light.falloff === "physical" ? 1 : 0;
            floats[b + 15] = shadowRecord(light);
        }
        // Offsets (prefix sum), then the indices in cluster order.
        let offset = 0, used = 0, maxPerCluster = 0;
        for (let cluster = 0; cluster < clusters; cluster++) {
            const n = counts[cluster], t = (gridStart + cluster) * 4;
            data[t] = offset; data[t + 1] = n; data[t + 2] = 0; data[t + 3] = 0;
            if (n) { used++; if (n > maxPerCluster) maxPerCluster = n; }
            counts[cluster] = offset;
            offset += n;
        }
        const listBase = indexStart * 4;
        for (let k = 0; k < pairCount; k++) {
            const cluster = pairs[k * 2];
            data[listBase + counts[cluster]++] = pairs[k * 2 + 1];
        }
        for (let k = listBase + pairCount; k < texels * 4; k++) data[k] = 0;
        this.texels = texels;
        this.rows = rows;
        this.grid[0] = gx; this.grid[1] = gy; this.grid[2] = gz; this.grid[3] = count;
        this.start[0] = gridStart; this.start[1] = indexStart;
        const stats = this.stats;
        stats.lights = count; stats.culled = culled; stats.dropped = dropped; stats.clusters = clusters; stats.used = used;
        stats.indices = pairCount; stats.maxPerCluster = maxPerCluster; stats.meanPerUsed = used ? pairCount / used : 0; stats.rows = rows;
        stats.ms = performance.now() - start;
        return this;
    }

    /**
     * The lights (indices into `lights`) the cluster holding a world point lists, as the GLSL finds
     * it (for tests and tools).
     * @param {ArrayLike<number>} p
     * @returns {number[]}
     */
    LightsAt(p) {
        const m = this.viewProjection;
        const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
        const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w;
        const y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
        const r = this.depthRow, depth = r[0] * p[0] + r[1] * p[1] + r[2] * p[2] + r[3];
        const [gx, gy, gz] = this.grid;
        const tx = Math.min(Math.max(Math.floor((x * 0.5 + 0.5) * gx), 0), gx - 1);
        const ty = Math.min(Math.max(Math.floor((y * 0.5 + 0.5) * gy), 0), gy - 1);
        const slice = Math.min(Math.max(Math.floor(Math.log2(Math.max(depth, 1e-6)) * this.slice[0] + this.slice[1]), 0), gz - 1);
        const t = (this.start[0] + tx + gx * (ty + gy * slice)) * 4;
        const first = this.data[t], n = this.data[t + 1], out = [];
        for (let k = 0; k < n; k++) out.push(this.data[this.start[1] * 4 + first + k]);
        return out;
    }
}

function SliceOf(depth, bounds, gz) {
    if (depth <= bounds[1]) return 0;
    for (let k = 1; k < gz; k++) if (depth <= bounds[k + 1]) return k;
    return gz - 1;
}
/** The first tile whose right edge (slope / position) is at or past `value`. */
function TileBelow(value, edges, n) {
    for (let i = 0; i < n; i++) if (edges[i + 1] >= value) return i;
    return n;
}
/** The last tile whose left edge is at or before `value`. */
function TileAbove(value, edges, n) {
    for (let i = n - 1; i >= 0; i--) if (edges[i] <= value) return i;
    return -1;
}
function NextPowerOfTwo(value) {
    let size = 1;
    while (size < value) size *= 2;
    return size;
}

/**
 * GF_CLUSTERED: the cluster data and the light loop's helpers (included before gf_lights'
 * `gfLighting()` by ClusteredLightingFragment; the volumetric march includes it too).
 */
export const CLUSTERED_LIGHTING_CHUNK = `// GF_CLUSTERED (#181): the point and spot lights of the fragment's cluster (Light/ClusteredLights.js).
uniform highp usampler2D uClusterData;     // RGBA32UI, ${CLUSTER_TEXTURE_WIDTH} texels wide: light records, grid, index list
uniform mat4 uClusterViewProjection;
uniform vec4 uClusterDepth;                // view depth = dot(uClusterDepth, (p, 1))
uniform ivec4 uClusterGrid;                // tiles x, tiles y, slices, lights
uniform ivec2 uClusterStart;               // first grid texel, first index texel
uniform vec2 uClusterSlice;                // slice = log2(depth) * x + y
struct GfClusterLight {
    vec3 position;
    float range;
    vec3 color;
    float intensity;
    vec3 direction;
    float outerCos;
    float innerCos;
    bool spot;
    bool physical;
    int shadow;
};
uvec4 gfClusterTexel(int i) {
    return texelFetch(uClusterData, ivec2(i % ${CLUSTER_TEXTURE_WIDTH}, i / ${CLUSTER_TEXTURE_WIDTH}), 0);
}
// (first list entry, count) of the cluster holding a world point.
ivec2 gfClusterRange(vec3 worldPosition) {
    vec4 clip = uClusterViewProjection * vec4(worldPosition, 1.0);
    vec2 ndc = clip.xy / max(abs(clip.w), 1e-6) * sign(clip.w);
    float depth = dot(uClusterDepth, vec4(worldPosition, 1.0));
    ivec2 tile = clamp(ivec2(floor((ndc * 0.5 + 0.5) * vec2(uClusterGrid.xy))), ivec2(0), uClusterGrid.xy - 1);
    int slice = clamp(int(floor(log2(max(depth, 1e-6)) * uClusterSlice.x + uClusterSlice.y)), 0, uClusterGrid.z - 1);
    uvec4 cell = gfClusterTexel(uClusterStart.x + tile.x + uClusterGrid.x * (tile.y + uClusterGrid.y * slice));
    return ivec2(cell.xy);
}
int gfClusterLightIndex(int entry) {
    uvec4 t = gfClusterTexel(uClusterStart.y + entry / 4);
    int c = entry % 4;
    return int(c == 0 ? t.x : c == 1 ? t.y : c == 2 ? t.z : t.w);
}
// A light's position and range (its first texel): enough to skip it where it does not reach.
vec4 gfClusterLightHead(int index) {
    return uintBitsToFloat(gfClusterTexel(index * ${CLUSTER_LIGHT_TEXELS}));
}
// The whole record, from its first texel.
GfClusterLight gfClusterLightRest(int index, vec4 a) {
    int b = index * ${CLUSTER_LIGHT_TEXELS};
    vec4 c = uintBitsToFloat(gfClusterTexel(b + 1));
    vec4 d = uintBitsToFloat(gfClusterTexel(b + 2));
    vec4 e = uintBitsToFloat(gfClusterTexel(b + 3));
    return GfClusterLight(a.xyz, a.w, c.rgb, c.w, d.xyz, d.w, e.x, e.y > 0.5, e.z > 0.5, int(e.w));
}
GfClusterLight gfClusterLight(int index) {
    return gfClusterLightRest(index, gfClusterLightHead(index));
}
// Distance (and cone) attenuation: legacy (1 − d / range)², or physical 1 / d² with a smooth window.
float gfClusterAttenuation(GfClusterLight light, float distanceToLight, vec3 lightDirection) {
    float attenuation;
    if (light.physical) {
        float d2 = distanceToLight * distanceToLight;
        float q = d2 / (light.range * light.range);
        float window = clamp(1.0 - q * q, 0.0, 1.0);
        attenuation = window * window / max(d2, ${PHYSICAL_FALLOFF_MIN_DISTANCE2.toExponential()});
    } else {
        attenuation = clamp(1.0 - distanceToLight / light.range, 0.0, 1.0);
        attenuation *= attenuation;
    }
    if (light.spot) {
        float cone = dot(normalize(-light.direction), lightDirection);
        attenuation *= smoothstep(light.outerCos, light.innerCos, cone);
    }
    return attenuation;
}
`;

/** gf_lights' and gf_pbr's lighting functions (as LocalShadows.js finds them). */
const LIGHTING = "\nvec3 gfLighting(vec3 worldPosition, vec4 shadowCoord, vec3 normal, vec3 viewDirection, vec3 albedo, float roughness, float metallic, float ao) {";
const LIGHTING_PBR = "\nvec3 gfLightingPbr(vec3 worldPosition, vec4 shadowCoord, vec3 normal, vec3 viewDirection, vec3 albedo, float roughness, float metallic, float ao) {";
const POINT_LOOP = "\n    for (int i = 0; i < MAX_POINT_LIGHTS; i++) {";
const SPOT_LOOP = "\n    for (int i = 0; i < MAX_SPOT_LIGHTS; i++) {";
/** The line ClusteredLightingFragment's loops have where LocalShadowFragment adds the light's shadow. */
export const CLUSTER_SHADOW_LINE = "        // gfClusterShadow\n";
const loop = accumulate => `
    ivec2 gfCluster = gfClusterRange(worldPosition);
    for (int gfEntry = 0; gfEntry < gfCluster.y; gfEntry++) {
        int gfIndex = gfClusterLightIndex(gfCluster.x + gfEntry);
        vec4 gfHead = gfClusterLightHead(gfIndex);
        vec3 toLight = gfHead.xyz - worldPosition;
        float distanceToLight = length(toLight);
        // Out of range: both falloffs are exactly 0 there.
        if (distanceToLight >= gfHead.w) continue;
        GfClusterLight light = gfClusterLightRest(gfIndex, gfHead);
        vec3 lightDirection = toLight / max(distanceToLight, 0.0001);
        float attenuation = gfClusterAttenuation(light, distanceToLight, lightDirection);
${CLUSTER_SHADOW_LINE}${accumulate}
    }`;
const LIT_LOOP = loop("        litColor += applyLight(lightDirection, light.color, light.intensity * attenuation, normal, viewDirection, albedo, roughness, metallic);");
const PBR_LOOP = loop("        color += gfBrdfDirect(normal, viewDirection, lightDirection, light.color * light.intensity * attenuation, albedo, roughness, metallic);");

/**
 * The GF_CLUSTERED form of a lit fragment source (includes expanded): CLUSTERED_LIGHTING_CHUNK
 * before gf_lights' `gfLighting()`, and the point and spot loops of `gfLighting()` and
 * `gfLightingPbr()` replaced by one loop over the fragment's cluster. Null when the source does not
 * hold `gfLighting()` exactly once or its loops were edited (a project's own lighting): it then
 * draws with the 4 + 2 light uniforms.
 * @param {string} fragment
 * @returns {string|null}
 */
export function ClusteredLightingFragment(fragment) {
    const text = String(fragment ?? "");
    const at = text.indexOf(LIGHTING);
    if (at < 0 || text.indexOf(LIGHTING, at + 1) >= 0 || text.includes("gfClusterRange(")) return null;
    let out = text.slice(0, at) + "\n" + CLUSTERED_LIGHTING_CHUNK + text.slice(at);
    for (const [header, replacement] of [[LIGHTING, LIT_LOOP], [LIGHTING_PBR, PBR_LOOP]]) {
        const start = out.indexOf(header);
        if (start < 0) {
            if (header === LIGHTING) return null;
            continue;
        }
        const bodyStart = start + header.length;
        const end = out.indexOf("\n}", bodyStart);
        const body = out.slice(bodyStart, end);
        const point = body.indexOf(POINT_LOOP), spot = body.indexOf(SPOT_LOOP);
        if (point < 0 || spot < point || body.indexOf(POINT_LOOP, point + 1) >= 0 || body.indexOf(SPOT_LOOP, spot + 1) >= 0) return null;
        const spotEnd = body.indexOf("\n    }", spot + SPOT_LOOP.length);
        if (spotEnd < 0) return null;
        const edited = body.slice(0, point) + replacement + body.slice(spotEnd + "\n    }".length);
        out = out.slice(0, bodyStart) + edited + out.slice(end);
    }
    return out;
}

/**
 * The clustered-lighting settings as the renderer keeps them (`ResolveClusteredLighting`, `renderer.clusteredLighting`).
 * @typedef {Object} ClusteredLightingSettings
 * @property {boolean} enabled - Draw with clustered lighting (false keeps the values for later).
 * @property {number} gridX - Screen tiles across.
 * @property {number} gridY - Screen tiles down.
 * @property {number} gridZ - Depth slices.
 * @property {number} near - View depth where the second slice starts.
 * @property {number} maxLights - Point and spot lights per frame at most.
 */

/**
 * One cluster build (`WebGL3DRenderer.stats.clusteredLighting`, `LightClusters.stats`).
 * @typedef {Object} ClusterBuildStats
 * @property {number} lights - Lights with a record.
 * @property {number} culled - Of those, lights in no cluster (outside the view).
 * @property {number} dropped - Lights past `maxLights`.
 * @property {number} clusters - Clusters in the grid.
 * @property {number} used - Clusters with at least one light.
 * @property {number} indices - Entries of the index list (light × cluster pairs).
 * @property {number} maxPerCluster - Most lights in one cluster.
 * @property {number} meanPerUsed - Mean lights per non-empty cluster.
 * @property {number} rows - Texture rows uploaded.
 * @property {number} ms - CPU time of the build.
 */
