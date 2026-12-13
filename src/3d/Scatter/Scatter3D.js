// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { InstancedMesh } from "../Render3D/Mesh/InstancedMesh.js";

/** The scene node type of a scatter layer (`SceneNodeTypes`). */
export const SCATTER_NODE_TYPE = "Scatter3D";
/** The component on that node that holds the layer's settings (`node.components.Scatter`). */
export const SCATTER_COMPONENT = "Scatter";
/**
 * Float32 values per packed instance: `x, y, z, yaw, scale, upX, upZ, variant` (scatter-node
 * space; `up` is the unit up axis of the instance, its y = sqrt(1 - upX² - upZ²)).
 */
export const SCATTER_STRIDE = 8;

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

/**
 * @typedef {Object} ScatterPart
 * @property {any} geometry - The part's Geometry3D.
 * @property {any} material - Its material (shared by every instance of the part).
 * @property {ArrayLike<number>} [matrix] - Part matrix in the variant's own space (identity when left out).
 * @property {boolean} [castShadow=true]
 */

/**
 * @typedef {Object} ScatterVariant
 * @property {ScatterPart[]} parts - What one instance of the variant draws.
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
 * Instance i places its variant at (x, y, z) of the node's space, turned `yaw` radians about its
 * own up axis, whose tilt comes from (upX, upZ) (a brush that aligns to the terrain stores the
 * terrain normal there, plus any random tilt), and scaled uniformly by `scale`. `variant` is the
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
            field({ key: "variants", type: "json", default: [], description: "What the layer scatters: `{ model }` (a resources.json model), `{ prefab }` (a prefab file) or `{ primitive, material }`, each with a `weight` (how often a brush picks it) and an optional `material` (as on a mesh node)." }),
            field({ key: "instances", type: "string", resource: "data", default: "", description: "resources.json `data` name of the packed instances: Float32 little-endian, 8 values each (x, y, z, yaw, scale, upX, upZ, variant) in the node's space." }),
            field({ key: "inline", type: "string", default: "", description: "The same packed instances as base64, for small layers (used when `instances` is empty)." }),
            field({ key: "seed", type: "number", step: 1, default: 1, description: "Seed of the brush that places the instances (the same seed and stroke give the same instances)." }),
            field({ key: "wind", type: "json", default: false, description: "Wind sway of every part: `true` for the defaults or `{ amplitude, frequency, height, flutter }`; `false` keeps the variants' own materials." }),
            field({ key: "alphaTest", type: "number", min: 0, max: 1, step: 0.05, default: 0, description: "Cut out fragments below this alpha (leaves, grass cards); 0 keeps the variants' own materials." }),
            field({ key: "castShadow", type: "boolean", default: true, description: "The instances cast shadows." }),
            field({ key: "receiveShadow", type: "boolean", default: true, description: "Shadows fall on the instances." }),
            field({ key: "exclude", type: "json", default: [], description: "Areas with no instances, in the node's space: `{ polygon: [[x, z], ...] }` or `{ path: [[x, z], ...], width }` (a road or trail)." }),
        ]),
    });

    /** A `Scatter` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Scatter3D.schema.fields, values);
    }

    /* Packed instances --------------------------------------------------------------------------- */

    /**
     * Packed instances from what `GetData` gives (an `ArrayBuffer` of Float32 little-endian
     * values), a base64 string of those bytes, a `Float32Array` or a plain array of numbers.
     * @param {ArrayBuffer|Float32Array|string|ArrayLike<number>|null} source
     * @returns {Float32Array} A copy, `count * SCATTER_STRIDE` values.
     */
    static Instances(source) {
        if (source === null || source === undefined || source === "") return new Float32Array(0);
        if (typeof source === "string") return Scatter3D.Instances(Scatter3D.#FromBase64(source));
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
        if (data.length % SCATTER_STRIDE) throw new RangeError(`Scatter3D: ${data.length} values is not a whole number of ${SCATTER_STRIDE}-value instances.`);
        return data;
    }

    /**
     * The sidecar bytes of packed instances: Float32 little-endian on every platform (what a
     * brush writes; `Instances` reads it back).
     * @param {ArrayLike<number>} data
     * @returns {ArrayBuffer}
     */
    static Encode(data) {
        if (data.length % SCATTER_STRIDE) throw new RangeError(`Scatter3D.Encode: ${data.length} values is not a whole number of instances.`);
        const buffer = new ArrayBuffer(data.length * 4), view = new DataView(buffer);
        for (let index = 0; index < data.length; index++) view.setFloat32(index * 4, data[index], true);
        return buffer;
    }

    /** Base64 of the sidecar bytes (the `inline` form of a small layer). @param {ArrayLike<number>} data */
    static EncodeBase64(data) {
        const bytes = new Uint8Array(Scatter3D.Encode(data));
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
     */
    static Hash(data) {
        const bytes = new Uint8Array(Scatter3D.Encode(data));
        let hash = 0x811c9dc5;
        for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
        return (hash >>> 0).toString(16).padStart(8, "0");
    }

    /**
     * The matrix of packed instance `index` in the node's space (column-major): translate, then
     * the up axis tilt, then `yaw` about it, then the uniform scale.
     * @param {ArrayLike<number>} data
     * @param {number} index
     * @param {Float32Array} [out]
     */
    static InstanceMatrix(data, index, out = new Float32Array(16)) {
        const o = index * SCATTER_STRIDE;
        const x = data[o], y = data[o + 1], z = data[o + 2], yaw = data[o + 3], scale = data[o + 4];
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
        out[0] = (a00 * c - a02 * s) * scale; out[1] = (a10 * c - a12 * s) * scale; out[2] = (a20 * c - a22 * s) * scale; out[3] = 0;
        out[4] = a01 * scale; out[5] = a11 * scale; out[6] = a21 * scale; out[7] = 0;
        out[8] = (a00 * s + a02 * c) * scale; out[9] = (a10 * s + a12 * c) * scale; out[10] = (a20 * s + a22 * c) * scale; out[11] = 0;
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
     */
    constructor({ instances = null, variants = [], transform = new Transform3D(), name = "Scatter", ...values } = {}) {
        const settings = Scatter3D.Resolve(values);
        this.name = name;
        this.transform = transform;
        this.exclude = Array.isArray(settings.exclude) ? settings.exclude : [];
        /** @type {{ variant: number, part: number, mesh: InstancedMesh, matrix: Float32Array }[]} */
        this.parts = [];
        variants.forEach((variant, index) => {
            (variant?.parts ?? []).forEach((part, partIndex) => {
                const material = part.material;
                if (settings.wind && material && "wind" in material) material.wind = settings.wind;
                if (settings.alphaTest > 0 && material && "alphaTest" in material) material.alphaTest = settings.alphaTest;
                const mesh = new InstancedMesh({
                    name: `${name} ${index}.${partIndex}`, geometry: part.geometry, material, transform, capacity: 16,
                    castShadow: settings.castShadow && part.castShadow !== false, receiveShadow: settings.receiveShadow,
                });
                this.parts.push({ variant: index, part: partIndex, mesh, matrix: new Float32Array(part.matrix ?? Mat4.create()) });
            });
        });
        /** One InstancedMesh per variant part, in variant order (a draw call each while it has instances). */
        this.meshes = this.parts.map(part => part.mesh);
        /** @type {Float32Array} The packed instances (the whole sidecar, excluded ones included). */
        this.data = new Float32Array(0);
        /** Instances drawn (in range of a variant and outside `exclude[]`). */
        this.drawn = 0;
        this.SetInstances(instances);
    }

    /** Packed instances in the layer (drawn or not). */
    get count() {
        return this.data.length / SCATTER_STRIDE;
    }

    /**
     * Replaces the instances (a brush stroke) and refills every mesh: matrices in place, one
     * upload per mesh on the next draw.
     * @param {any} instances - See `Instances`.
     * @returns {number} Instances drawn.
     */
    SetInstances(instances) {
        this.data = Scatter3D.Instances(instances);
        const byVariant = new Map();
        for (const part of this.parts) {
            if (!byVariant.has(part.variant)) byVariant.set(part.variant, []);
            byVariant.get(part.variant).push(part);
        }
        // The instances each variant draws, then every part's storage at once.
        const kept = [];
        const perVariant = new Map();
        for (let index = 0; index < this.count; index++) {
            const o = index * SCATTER_STRIDE, variant = Math.round(this.data[o + 7]);
            if (!byVariant.has(variant) || Scatter3D.Excluded(this.data[o], this.data[o + 2], this.exclude)) continue;
            kept.push(index);
            perVariant.set(variant, (perVariant.get(variant) ?? 0) + 1);
        }
        for (const part of this.parts) {
            part.mesh.Reserve(perVariant.get(part.variant) ?? 0);
            part.mesh.count = 0;
        }
        const matrix = new Float32Array(16), placed = new Float32Array(16);
        for (const index of kept) {
            Scatter3D.InstanceMatrix(this.data, index, matrix);
            for (const part of byVariant.get(Math.round(this.data[index * SCATTER_STRIDE + 7]))) {
                const mesh = part.mesh;
                mesh.matrices.set(Mat4.multiply(placed, matrix, part.matrix), mesh.count * 16);
                mesh.count++;
            }
        }
        // Tints stay white (Reserve fills new storage with 1).
        for (const part of this.parts) part.mesh.MarkUpdated();
        this.drawn = kept.length;
        return this.drawn;
    }
}
