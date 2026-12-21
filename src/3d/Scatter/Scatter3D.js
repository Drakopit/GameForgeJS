// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { InstancedMesh } from "../Render3D/Mesh/InstancedMesh.js";
import { GeometrySphere, InstanceLod, MaxScale } from "../Render3D/Mesh/InstanceCulling.js";

/** The scene node type of a scatter layer (`SceneNodeTypes`). */
export const SCATTER_NODE_TYPE = "Scatter3D";
/** The component on that node that holds the layer's settings (`node.components.Scatter`). */
export const SCATTER_COMPONENT = "Scatter";
/**
 * Float32 values per packed instance: `x, y, z, yaw, scale, upX, upZ, variant` (scatter-node
 * space; `up` is the unit up axis of the instance, its y = sqrt(1 - upX² - upZ²)).
 */
export const SCATTER_STRIDE = 8;
/**
 * Float32 values per packed instance of an `"extended"` layer (ED-06): the 8 of `SCATTER_STRIDE`,
 * then `scaleX, scaleY, scaleZ` (per-axis factors of `scale`, along the instance's own axes) and
 * `r, g, b` (a tint multiplied into its materials' albedo).
 */
export const SCATTER_EXTENDED_STRIDE = 14;
/** The packed-instance layouts a `Scatter` component's `layout` names. */
export const SCATTER_LAYOUTS = Object.freeze(["basic", "extended"]);

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

/**
 * @typedef {Object} ScatterPart
 * @property {any} geometry - The part's Geometry3D.
 * @property {any} material - Its material (shared by every instance of the part).
 * @property {ArrayLike<number>} [matrix] - Part matrix in the variant's own space (identity when left out).
 * @property {boolean} [castShadow=true]
 * @property {Promise<any>} [pending] - A level's geometry still being decimated (SceneManifest3D):
 *   `geometry` (the full part) draws until it arrives.
 */

/**
 * @typedef {Object} ScatterLevel
 * @property {ScatterPart[]} parts - What one instance draws at this level (none: not drawn).
 * @property {number} screenSize - Projected size (sphere diameter over viewport height) below
 *   which an instance uses this level instead of the one before.
 */

/**
 * @typedef {Object} ScatterVariant
 * @property {ScatterPart[]} parts - What one instance of the variant draws (level 0, full detail).
 * @property {ScatterLevel[]} [lods] - Coarser levels, by descending `screenSize`.
 */

/**
 * @typedef {{ polygon: number[][] } | { path: number[][], width: number }} ScatterExclusion
 *   An area no instance is drawn in, in the scatter node's space (x, z; `[x, y, z]` points read
 *   x and z): inside a polygon (even-odd), or closer than `width / 2` to a polyline.
 */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Mass-instanced vegetation and rocks (the canonical `Scatter3D` node, SC1-11): a list of
 * variants (a resources.json model, a prefab file or a primitive, each with a `weight` a brush
 * draws by) and the packed instances, a Float32 little-endian sidecar in resources.json `data`
 * (`SCATTER_STRIDE` values each). Each variant part is one `InstancedMesh`, so a layer draws in
 * `variants x parts` calls whatever its instance count; wind sway, alpha test and shadows apply
 * to every part.
 *
 * ```json
 * { "id": "grass", "type": "Scatter3D", "components": { "Scatter": {
 *     "variants": [{ "model": "grass_tuft", "weight": 3 }, { "prefab": "flower", "weight": 1 }],
 *     "instances": "grass_instances", "seed": 7, "wind": true, "alphaTest": 0.5,
 *     "exclude": [{ "path": [[-40, 0], [0, 10], [40, 0]], "width": 6 }] } } }
 * ```
 *
 * Visibility (SC1-12, AAA-GAP I2/I3): `cull` (on by default) culls every instance against each
 * pass's frustum (colour, shadow, reflection) on the CPU, so the GPU only gets the instances a
 * pass can see (in their own order, so the frame is the same as without culling). A variant's optional `lods` (each a model, prefab or primitive with a `screenSize`, a
 * `ratio` with a `screenSize` for the variant itself decimated, or only a `screenSize` to stop
 * drawing there) switch by the projected size of the instance on the main camera, with `lodHysteresis`:
 *
 * ```json
 * { "model": "oak", "weight": 1, "lods": [{ "model": "oak_lod1", "screenSize": 0.12 },
 *     { "model": "oak_card", "screenSize": 0.04 }, { "screenSize": 0.008 }] }
 * ```
 *
 * Instance i places its variant at (x, y, z) of the node's space, turned `yaw` radians about its
 * own up axis, whose tilt comes from (upX, upZ) (a brush that aligns to the terrain stores the
 * terrain normal there, plus any random tilt), and scaled uniformly by `scale` (with `layout`
 * "extended", ED-06, times `scaleX, scaleY, scaleZ` along its own axes, and tinted by `r, g, b`,
 * which multiply its materials' albedo: a rock flattened, a shrub a little yellower). `variant` is the
 * index in `variants` (an index without a variant is not drawn). `exclude[]` hides the instances
 * that fall in its areas at load, without touching the sidecar.
 *
 * @example
 * const layer = new Scatter3D({ instances: assets.GetData("grass_instances"), variants: [{ parts: [{ geometry, material }] }] });
 * for (const mesh of layer.meshes) scene.Add(mesh);
 */
export class Scatter3D {
    /** The `Scatter` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Scatter",
        fields: Object.freeze([
            field({ key: "variants", type: "json", default: [], description: "What the layer scatters: `{ model }` (a resources.json model), `{ prefab }` (a prefab file) or `{ primitive, material }`, each with a `weight` (how often a brush picks it), an optional `material` (as on a mesh node) and optional `lods`: coarser levels `{ model | prefab | primitive, material, screenSize }` by descending `screenSize` (the projected size, sphere diameter over viewport height, below which the level is used; `{ ratio, screenSize }` draws the variant itself decimated to that fraction of its triangles, optional `maxError`; an entry with only `screenSize` stops drawing)." }),
            field({ key: "instances", type: "string", resource: "data", default: "", description: "resources.json `data` name of the packed instances: Float32 little-endian, 8 values each (x, y, z, yaw, scale, upX, upZ, variant) in the node's space, 14 with `layout` \"extended\"." }),
            field({ key: "inline", type: "string", default: "", description: "The same packed instances as base64, for small layers (used when `instances` is empty)." }),
            field({ key: "layout", type: "select", options: SCATTER_LAYOUTS, default: "basic", description: "Values per packed instance: \"basic\" (8: x, y, z, yaw, scale, upX, upZ, variant) or \"extended\" (14: those, then scaleX, scaleY, scaleZ, factors of `scale` along the instance's own axes, and r, g, b, a tint multiplied into its materials' albedo)." }),
            field({ key: "seed", type: "number", step: 1, default: 1, description: "Seed of the brush that places the instances (the same seed and stroke give the same instances)." }),
            field({ key: "rules", type: "json", default: [], description: "Authoring rules of an editor's rule-based fill (area, count or density, seed, slope / height / layer / mask conditions, keep-out distances, scale / yaw / tint ranges): the editor writes `instances` from them; drawing reads only the instances." }),
            field({ key: "wind", type: "json", default: false, description: "Wind sway of every part: `true` for the defaults or `{ amplitude, frequency, height, flutter }`; `false` keeps the variants' own materials. Variants with a `{ type: \"foliage\" }` material move in the scene's wind on their own (trunk, branches, leaves; AAA-04)." }),
            field({ key: "alphaTest", type: "number", min: 0, max: 1, step: 0.05, default: 0, description: "Cut out fragments below this alpha (leaves, grass cards); 0 keeps the variants' own materials." }),
            field({ key: "castShadow", type: "boolean", default: true, description: "The instances cast shadows." }),
            field({ key: "receiveShadow", type: "boolean", default: true, description: "Shadows fall on the instances." }),
            field({ key: "cull", type: "boolean", default: true, description: "Cull instances one by one against each pass's frustum (colour, shadows, reflection) on the CPU; off draws every instance." }),
            field({ key: "lodHysteresis", type: "number", min: 0, max: 0.9, step: 0.05, default: 0.1, description: "How far past a `screenSize` an instance must go to change level (a fraction of it), so a camera on a threshold does not flip it." }),
            field({ key: "exclude", type: "json", default: [], description: "Areas with no instances, in the node's space: `{ polygon: [[x, z], ...] }` or `{ path: [[x, z], ...], width }` (a road or trail)." }),
        ]),
    });

    /** A `Scatter` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Scatter3D.schema.fields, values);
    }

    /* Packed instances --------------------------------------------------------------------------- */

    /** Values per packed instance of a `layout` ("extended": 14, else 8). @param {string} [layout] */
    static Stride(layout) {
        return layout === "extended" ? SCATTER_EXTENDED_STRIDE : SCATTER_STRIDE;
    }

    /**
     * Packed instances from what `GetData` gives (an `ArrayBuffer` of Float32 little-endian
     * values), a base64 string of those bytes, a `Float32Array` or a plain array of numbers.
     * @param {ArrayBuffer|Float32Array|string|ArrayLike<number>|null} source
     * @param {number} [stride] - Values per instance (`Stride(layout)`).
     * @returns {Float32Array} A copy, `count * stride` values.
     */
    static Instances(source, stride = SCATTER_STRIDE) {
        if (source === null || source === undefined || source === "") return new Float32Array(0);
        if (typeof source === "string") return Scatter3D.Instances(Scatter3D.#FromBase64(source), stride);
        let data;
        const value = /** @type {any} */ (source);
        if (value instanceof ArrayBuffer || (ArrayBuffer.isView(value) && !(value instanceof Float32Array))) {
            const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
            if (bytes.byteLength % 4) throw new RangeError(`Scatter3D: packed instances are Float32 values; ${bytes.byteLength} bytes is not a whole number of them.`);
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            data = new Float32Array(bytes.byteLength / 4);
            for (let index = 0; index < data.length; index++) data[index] = view.getFloat32(index * 4, true);
        } else if (source instanceof Float32Array || Array.isArray(source)) {
            data = Float32Array.from(source);
        } else {
            throw new TypeError("Scatter3D: instances must be Float32 bytes, base64, a Float32Array or numbers.");
        }
        if (data.length % stride) throw new RangeError(`Scatter3D: ${data.length} values is not a whole number of ${stride}-value instances.`);
        return data;
    }

    /**
     * The sidecar bytes of packed instances: Float32 little-endian on every platform (what a
     * brush writes; `Instances` reads it back).
     * @param {ArrayLike<number>} data
     * @param {number} [stride] - Values per instance (`Stride(layout)`).
     * @returns {ArrayBuffer}
     */
    static Encode(data, stride = SCATTER_STRIDE) {
        if (data.length % stride) throw new RangeError(`Scatter3D.Encode: ${data.length} values is not a whole number of instances.`);
        const buffer = new ArrayBuffer(data.length * 4), view = new DataView(buffer);
        for (let index = 0; index < data.length; index++) view.setFloat32(index * 4, data[index], true);
        return buffer;
    }

    /** Base64 of the sidecar bytes (the `inline` form of a small layer). @param {ArrayLike<number>} data @param {number} [stride] */
    static EncodeBase64(data, stride = SCATTER_STRIDE) {
        const bytes = new Uint8Array(Scatter3D.Encode(data, stride));
        let out = "";
        for (let index = 0; index < bytes.length; index += 3) {
            const a = bytes[index], b = bytes[index + 1], c = bytes[index + 2];
            out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]
                + (b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]) + (c === undefined ? "=" : B64[c & 63]);
        }
        return out;
    }

    static #FromBase64(text) {
        const clean = text.replace(/[\s=]/g, "");
        const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
        let bits = 0, value = 0, out = 0;
        for (const character of clean) {
            const digit = B64.indexOf(character);
            if (digit < 0) throw new TypeError("Scatter3D: inline instances are not base64.");
            value = (value << 6) | digit; bits += 6;
            if (bits >= 8) { bits -= 8; bytes[out++] = (value >> bits) & 255; }
        }
        return bytes.buffer;
    }

    /**
     * A 32-bit FNV-1a hash of the sidecar bytes of packed instances, as 8 hex digits (the same
     * instances give the same hash on every platform).
     * @param {ArrayLike<number>} data
     * @param {number} [stride] - Values per instance (`Stride(layout)`).
     */
    static Hash(data, stride = SCATTER_STRIDE) {
        const bytes = new Uint8Array(Scatter3D.Encode(data, stride));
        let hash = 0x811c9dc5;
        for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
        return (hash >>> 0).toString(16).padStart(8, "0");
    }

    /**
     * The matrix of packed instance `index` in the node's space (column-major): translate, then
     * the up axis tilt, then `yaw` about it, then the scale (uniform; with the extended layout's
     * `scaleX, scaleY, scaleZ` times it along the instance's own axes).
     * @param {ArrayLike<number>} data
     * @param {number} index
     * @param {Float32Array} [out]
     * @param {number} [stride] - Values per instance (`Stride(layout)`).
     */
    static InstanceMatrix(data, index, out = new Float32Array(16), stride = SCATTER_STRIDE) {
        const o = index * stride;
        const x = data[o], y = data[o + 1], z = data[o + 2], yaw = data[o + 3], scale = data[o + 4];
        const extended = stride >= SCATTER_EXTENDED_STRIDE;
        const sx = extended ? scale * data[o + 8] : scale, sy = extended ? scale * data[o + 9] : scale, sz = extended ? scale * data[o + 10] : scale;
        let nx = data[o + 5], nz = data[o + 6];
        const horizontal = nx * nx + nz * nz;
        if (horizontal > 1) { const length = Math.sqrt(horizontal); nx /= length; nz /= length; }
        const ny = Math.sqrt(Math.max(0, 1 - nx * nx - nz * nz));
        // Rotation taking +y to n (Rodrigues about (nz, 0, -nx)), rows a0..a2.
        const k = 1 / (1 + ny);
        const a00 = 1 - k * nx * nx, a01 = nx, a02 = -k * nx * nz;
        const a10 = -nx, a11 = ny, a12 = -nz;
        const a20 = -k * nx * nz, a21 = nz, a22 = 1 - k * nz * nz;
        // Times the yaw about +y: columns (c, 0, -s), (0, 1, 0), (s, 0, c).
        const c = Math.cos(yaw), s = Math.sin(yaw);
        out[0] = (a00 * c - a02 * s) * sx; out[1] = (a10 * c - a12 * s) * sx; out[2] = (a20 * c - a22 * s) * sx; out[3] = 0;
        out[4] = a01 * sy; out[5] = a11 * sy; out[6] = a21 * sy; out[7] = 0;
        out[8] = (a00 * s + a02 * c) * sz; out[9] = (a10 * s + a12 * c) * sz; out[10] = (a20 * s + a22 * c) * sz; out[11] = 0;
        out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
        return out;
    }

    /* Exclusions --------------------------------------------------------------------------------- */

    /**
     * Whether node-space (x, z) falls in one of the `exclude[]` areas (malformed entries are ignored).
     * @param {number} x
     * @param {number} z
     * @param {ScatterExclusion[]} [exclude]
     */
    static Excluded(x, z, exclude = []) {
        if (!Array.isArray(exclude)) return false;
        for (const area of exclude) {
            if (!area || typeof area !== "object") continue;
            const polygon = /** @type {any} */ (area).polygon, path = /** @type {any} */ (area).path;
            if (Array.isArray(polygon) && polygon.length >= 3 && Scatter3D.#InPolygon(x, z, polygon)) return true;
            if (Array.isArray(path) && path.length >= 1) {
                const half = Math.max(0, Number(/** @type {any} */ (area).width) || 0) / 2;
                if (Scatter3D.#PathDistance(x, z, path) <= half) return true;
            }
        }
        return false;
    }

    /** x and z of an exclusion point (`[x, z]` or `[x, y, z]`). */
    static #XZ(point) {
        return point.length >= 3 ? [Number(point[0]), Number(point[2])] : [Number(point[0]), Number(point[1])];
    }

    static #InPolygon(x, z, polygon) {
        let inside = false;
        for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
            const [xi, zi] = Scatter3D.#XZ(polygon[i]), [xj, zj] = Scatter3D.#XZ(polygon[j]);
            if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
        }
        return inside;
    }

    static #PathDistance(x, z, path) {
        let best = Infinity;
        for (let index = 0; index < path.length; index++) {
            const [ax, az] = Scatter3D.#XZ(path[index]);
            const [bx, bz] = index + 1 < path.length ? Scatter3D.#XZ(path[index + 1]) : [ax, az];
            const dx = bx - ax, dz = bz - az, length = dx * dx + dz * dz;
            const t = length > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length)) : 0;
            best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
        }
        return best;
    }

    /* The layer ---------------------------------------------------------------------------------- */

    /**
     * @param {Object} [options]
     * @param {any} [options.instances] - Packed instances (see `Instances`).
     * @param {(ScatterVariant|null)[]} [options.variants] - The resolved variants, by index (null:
     *   not drawn, e.g. a model still loading).
     * @param {Transform3D} [options.transform] - The node's transform (shared by every mesh).
     * @param {string} [options.name]
     * @param {boolean|Object|null} [options.wind] - See the schema (applied to every part's material).
     * @param {number} [options.alphaTest]
     * @param {boolean} [options.castShadow]
     * @param {boolean} [options.receiveShadow]
     * @param {ScatterExclusion[]} [options.exclude]
     * @param {boolean} [options.cull]
     * @param {number} [options.lodHysteresis]
     */
    constructor({ instances = null, variants = [], transform = new Transform3D(), name = "Scatter", ...values } = {}) {
        const settings = Scatter3D.Resolve(values);
        this.name = name;
        this.transform = transform;
        /** Values per packed instance (`layout`: 8, or 14 extended with per-axis scale and a tint). */
        this.stride = Scatter3D.Stride(settings.layout);
        this.exclude = Array.isArray(settings.exclude) ? settings.exclude : [];
        /** @type {{ variant: number, level: number, part: number, mesh: InstancedMesh, matrix: Float32Array }[]} */
        this.parts = [];
        /**
         * Per variant index: its LOD group (null without `lods`) and the bounding sphere of its
         * full-detail parts in its own space (`[x, y, z, r]`, what the screen size measures).
         * @type {Map<number, { lod: InstanceLod|null, sphere: Float64Array }>}
         */
        this.variantLods = new Map();
        variants.forEach((variant, index) => {
            if (!variant) return;
            const levels = [{ parts: variant.parts ?? [], screenSize: Infinity }, ...(Array.isArray(variant.lods) ? variant.lods : [])];
            const lod = levels.length > 1
                ? new InstanceLod({ screenSizes: levels.slice(1).map(level => Number(level.screenSize)), hysteresis: settings.lodHysteresis })
                : null;
            this.variantLods.set(index, { lod, sphere: Scatter3D.#VariantSphere(levels[0].parts) });
            levels.forEach((level, levelIndex) => (level?.parts ?? []).forEach((part, partIndex) => {
                const material = part.material;
                if (settings.wind && material && "wind" in material) material.wind = settings.wind;
                if (settings.alphaTest > 0 && material && "alphaTest" in material) material.alphaTest = settings.alphaTest;
                const mesh = new InstancedMesh({
                    name: levelIndex ? `${name} ${index}.${partIndex} LOD${levelIndex}` : `${name} ${index}.${partIndex}`,
                    geometry: part.geometry, material, transform, capacity: 16,
                    castShadow: settings.castShadow && part.castShadow !== false, receiveShadow: settings.receiveShadow,
                    cullInstances: settings.cull, lod, lodLevel: levelIndex,
                });
                this.parts.push({ variant: index, level: levelIndex, part: partIndex, mesh, matrix: new Float32Array(part.matrix ?? Mat4.create()) });
            }));
        });
        /**
         * One InstancedMesh per variant part and level, in variant then level order (a draw call
         * each while a pass sees instances of it).
         */
        this.meshes = this.parts.map(part => part.mesh);
        /** @type {Float32Array} The packed instances (the whole sidecar, excluded ones included). */
        this.data = new Float32Array(0);
        /** Instances drawn (in range of a variant and outside `exclude[]`). */
        this.drawn = 0;
        this.SetInstances(instances);
    }

    /** Bounding sphere of parts in a variant's own space (`[x, y, z, r]`; r 0 without parts). */
    static #VariantSphere(parts) {
        const spheres = parts.map(part => {
            const g = GeometrySphere(part.geometry), m = part.matrix ?? Mat4.create();
            return [m[0] * g.x + m[4] * g.y + m[8] * g.z + m[12], m[1] * g.x + m[5] * g.y + m[9] * g.z + m[13],
                m[2] * g.x + m[6] * g.y + m[10] * g.z + m[14], g.r * MaxScale(m)];
        });
        const out = new Float64Array(4);
        if (!spheres.length) return out;
        const min = [0, 1, 2].map(k => Math.min(...spheres.map(s => s[k] - s[3])));
        const max = [0, 1, 2].map(k => Math.max(...spheres.map(s => s[k] + s[3])));
        for (let k = 0; k < 3; k++) out[k] = (min[k] + max[k]) / 2;
        out[3] = Math.max(...spheres.map(s => Math.hypot(s[0] - out[0], s[1] - out[1], s[2] - out[2]) + s[3]));
        return out;
    }

    /** Packed instances in the layer (drawn or not). */
    get count() {
        return this.data.length / this.stride;
    }

    /**
     * Replaces the instances (a brush stroke) and refills every mesh: matrices in place, one
     * upload per mesh on the next draw.
     * @param {any} instances - See `Instances`.
     * @returns {number} Instances drawn.
     */
    SetInstances(instances) {
        const stride = this.stride, tinted = stride >= SCATTER_EXTENDED_STRIDE;
        this.data = Scatter3D.Instances(instances, stride);
        const byVariant = new Map();
        for (const part of this.parts) {
            if (!byVariant.has(part.variant)) byVariant.set(part.variant, []);
            byVariant.get(part.variant).push(part);
        }
        // The instances each variant draws, then every part's storage at once.
        const kept = [];
        const perVariant = new Map();
        for (let index = 0; index < this.count; index++) {
            const o = index * stride, variant = Math.round(this.data[o + 7]);
            if (!byVariant.has(variant) || Scatter3D.Excluded(this.data[o], this.data[o + 2], this.exclude)) continue;
            kept.push(index);
            perVariant.set(variant, (perVariant.get(variant) ?? 0) + 1);
        }
        for (const part of this.parts) {
            part.mesh.Reserve(perVariant.get(part.variant) ?? 0);
            part.mesh.count = 0;
        }
        // LOD groups: one sphere per instance of the variant, in the node's space.
        const lodSpheres = new Map(), lodFill = new Map();
        for (const [variant, { lod }] of this.variantLods) {
            if (lod) { lodSpheres.set(variant, new Float32Array((perVariant.get(variant) ?? 0) * 4)); lodFill.set(variant, 0); }
        }
        const matrix = new Float32Array(16), placed = new Float32Array(16);
        for (const index of kept) {
            Scatter3D.InstanceMatrix(this.data, index, matrix, stride);
            const o = index * stride, variant = Math.round(this.data[o + 7]);
            for (const part of byVariant.get(variant)) {
                const mesh = part.mesh;
                mesh.matrices.set(Mat4.multiply(placed, matrix, part.matrix), mesh.count * 16);
                const c = mesh.count * 4;
                if (tinted) { mesh.colors[c] = this.data[o + 11]; mesh.colors[c + 1] = this.data[o + 12]; mesh.colors[c + 2] = this.data[o + 13]; } else mesh.colors[c] = mesh.colors[c + 1] = mesh.colors[c + 2] = 1;
                mesh.colors[c + 3] = 1;
                mesh.count++;
            }
            const spheres = lodSpheres.get(variant);
            if (spheres) {
                const c = this.variantLods.get(variant).sphere, s = lodFill.get(variant);
                spheres[s] = matrix[0] * c[0] + matrix[4] * c[1] + matrix[8] * c[2] + matrix[12];
                spheres[s + 1] = matrix[1] * c[0] + matrix[5] * c[1] + matrix[9] * c[2] + matrix[13];
                spheres[s + 2] = matrix[2] * c[0] + matrix[6] * c[1] + matrix[10] * c[2] + matrix[14];
                spheres[s + 3] = c[3] * MaxScale(matrix);
                lodFill.set(variant, s + 4);
            }
        }
        for (const [variant, spheres] of lodSpheres) this.variantLods.get(variant).lod.SetSpheres(spheres);
        // Tints: white for a basic layout, the instance's r, g, b for an extended one.
        for (const part of this.parts) part.mesh.MarkUpdated();
        this.drawn = kept.length;
        return this.drawn;
    }
}
