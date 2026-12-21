// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { MaterialSchema } from "../Render3D/Material/MaterialSchema.js";
import { WaterMaterial } from "../Render3D/Material/WaterMaterial.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { WaterLine } from "./WaterFlow.js";
/** @import { Path3D } from "../Path/Path3D.js" */

/** The component on a `Path3D` (or `River3D`) node that builds a river along it (`node.components.River`). */
export const RIVER_COMPONENT = "River";
/** The scene node type of a river: a Path3D node created with a `River` component. */
export const RIVER_NODE_TYPE = "River3D";

const field = spec => Object.freeze({ ...spec, ...(spec.default && typeof spec.default === "object" ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

/** Most rings one river builds (a guard against a tiny `step` on a long path). */
const MAX_RINGS = 200000;

/** The WaterMaterial fields a `River` carries (from the material schema), with a river's defaults. */
const MATERIAL_KEYS = Object.freeze([
    "scale", "ripple", "deepColor", "shoreColor", "shoreWidth", "foamColor", "foam", "absorption", "refraction", "ior", "reflection",
    "planarReflection", "ssr", "flowPhase", "flowEnergy", "foamAcceleration", "foamDepth", "foamSteep", "flowReactive", "albedoColor", "roughness", "metallic",
]);
const RIVER_DEFAULTS = Object.freeze({ absorption: 0.7, refraction: 0.25, foamDepth: 0.3, scale: 0.6, ripple: 0.4, foam: 0.6,
    albedoColor: [0.07, 0.17, 0.16, 1], deepColor: [0.03, 0.09, 0.09], shoreColor: [0.32, 0.42, 0.36] });

/**
 * A river along a spline (the `River` component on a `Path3D` node, or a `River3D` node; AAA-10,
 * ENG-02): a water strip swept along the path, with the flow following it.
 *
 * ```json
 * { "id": "river", "type": "River3D", "components": {
 *     "Path": { "width": 6, "points": [[0, 2, 0], { "position": [30, 1.5, 10], "width": 9 }, [60, 1, 0]] },
 *     "River": { "depth": 1.2, "depths": [1, 1.6, 1], "absorption": 0.9, "foamDepth": 0.3 } } }
 * ```
 *
 * Shape. The path's points are the centre line in the node's space; the path's `y` is the water
 * level and its per-point `width` the water's width between the banks (editable as the Path's
 * `points`: `[x, y, z]` or `{ position, width }`; an editor path gizmo is planned). `depth` (or the
 * per-point `depths`, interpolated like the widths) is the channel depth at the centre, which a
 * terrain's `carveRiver` modifier cuts. A ring of `across + 1` vertices is laid every `step` metres
 * of arc length or less (one at each chunk boundary, written into both chunks: the seams share
 * their vertices bit for bit), level across (the binormal's x-z direction) and `overlap` metres past
 * each bank, so the edge is where the water meets the ground (with `absorption` the shoreline is
 * drawn from the scene depth there: no UV step). A steep stretch (the path dropping) is a sheet of
 * falling water (the shader foams it by its slope).
 *
 * Flow (per vertex, `vertexFlow`, `flowSpace: "uv"`: u across, v = arc length in metres). Speed
 * along the river: `speed` at the first point's cross-section, scaled by continuity (width × depth
 * there over here, 0.3-4×), raised by the slope (`1 + slopeSpeed × drop per metre`) up to
 * `maxSpeed`, slower toward the banks (1 − 0.45 (2l / w)²). Foam where it speeds up or slows down:
 * |dv/ds| per ring, carried `foamLength` metres downstream (exp decay).
 *
 * Space. Positions are in the path node's space, drawn under the node `transform`.
 * `WaterDistance` answers in world space for a terrain's wet band (`Terrain3D.SetWetBand`).
 *
 * @example
 * const river = new River3D({ path, depth: 1.2, absorption: 0.9 });
 * for (const mesh of river.meshes) scene.Add(mesh);
 */
export class River3D {
    /** The `River` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "River",
        fields: Object.freeze([
            field({ key: "depth", type: "number", min: 0, max: 50, step: 0.1, default: 1.2, unit: "m", description: "Channel depth at the centre line (what a terrain's carveRiver modifier cuts)." }),
            field({ key: "depths", type: "json", default: [], description: "Depth per Path point (same order as the points; empty or a missing entry: `depth`)." }),
            field({ key: "overlap", type: "number", min: 0, max: 20, step: 0.1, default: 1.5, unit: "m", description: "How far the water surface runs past each bank into the ground (hides the edge; the shoreline is where it meets the terrain)." }),
            field({ key: "step", type: "number", min: 0.1, max: 20, step: 0.1, default: 1, unit: "m", description: "Longest distance between rings along the river." }),
            field({ key: "across", type: "number", min: 2, max: 64, step: 1, default: 8, description: "Cells across the river." }),
            field({ key: "chunkLength", type: "number", min: 4, step: 4, default: 64, unit: "m", description: "Arc length of a chunk: each chunk is drawn and culled on its own." }),
            field({ key: "speed", type: "number", min: 0, max: 20, step: 0.05, default: 1, unit: "m/s", description: "Flow speed at the first point's cross-section (continuity scales it by width x depth elsewhere)." }),
            field({ key: "slopeSpeed", type: "number", min: 0, max: 100, step: 0.5, default: 8, description: "Extra speed per metre of drop per metre along (rapids and falls run faster)." }),
            field({ key: "maxSpeed", type: "number", min: 0.1, max: 50, step: 0.5, default: 10, unit: "m/s", description: "Fastest flow (a vertical fall)." }),
            field({ key: "foamLength", type: "number", min: 0, max: 200, step: 0.5, default: 6, unit: "m", description: "How far foam from a speed change is carried downstream." }),
            ...MATERIAL_KEYS.map(key => {
                const source = MaterialSchema.Fields("water").find(item => item.key === key);
                if (!source) throw new Error(`River3D: the water material schema has no "${key}" field.`);
                return Object.hasOwn(RIVER_DEFAULTS, key) ? field({ ...source, default: RIVER_DEFAULTS[key] }) : source;
            }),
            field({ key: "receiveShadow", type: "boolean", default: true, description: "Shadows fall on the river." }),
        ]),
    });

    /** The `River` component's fields (an editor's inspector). */
    static Fields() {
        return River3D.schema.fields;
    }

    /** A `River` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(River3D.schema.fields, values);
    }

    /**
     * @param {Record<string, any> & { path: Path3D, transform?: Transform3D, name?: string }} options - `River`
     *   component values, the Path3D it follows, the node transform and a name.
     */
    constructor({ path, transform = null, name = "River", ...values }) {
        const settings = River3D.Resolve(values);
        this.name = name;
        this.path = path;
        this.transform = transform ?? path?.transform ?? new Transform3D();
        this.settings = settings;
        this.depth = settings.depth;
        this.depths = Array.isArray(settings.depths) ? settings.depths.map(Number) : [];
        const material = Object.fromEntries(MATERIAL_KEYS.map(key => [key, settings[key]]));
        this.material = new WaterMaterial(/** @type {any} */ ({ ...material, style: "river", banks: [1, 0], name: `${name} material`,
            vertexFlow: true, vertexColors: true, flowSpace: "uv", speed: settings.speed, receiveShadow: settings.receiveShadow }));
        /** The path's river (what a terrain's `carveRiver` modifier reads its depths from). */
        if (path) Object.defineProperty(path, "river", { value: this, writable: true, configurable: true, enumerable: false });
        this.#Build();
    }

    /** Channel depth at arc length `distance`. @param {number} distance */
    DepthAtDistance(distance) {
        return Math.max(0, this.path ? this.path.ValueAtDistance(distance, this.depths, this.depth) : this.depth);
    }

    /**
     * The rings along the river (arc length, centre, level right vector, half width, depth, speed and
     * speed change at each), in the node's space.
     * @type {{ distance: Float64Array, center: Float64Array, right: Float64Array, along: Float64Array, half: Float64Array, depth: Float64Array, speed: Float64Array, change: Float64Array }}
     */
    rings = /** @type {any} */ (null);

    #Build() {
        const s = this.settings, path = this.path;
        /** @type {{ start: number, end: number, mesh: Mesh }[]} */
        this.chunks = [];
        /** @type {Mesh[]} */
        this.meshes = [];
        const length = path ? path.Length() : 0;
        if (!(length > 0)) {
            this.rings = { distance: new Float64Array(0), center: new Float64Array(0), right: new Float64Array(0), along: new Float64Array(0),
                half: new Float64Array(0), depth: new Float64Array(0), speed: new Float64Array(0), change: new Float64Array(0) };
            return;
        }
        // Ring distances: every chunk boundary, `step` or less apart.
        const chunkCount = Math.max(1, Math.ceil(length / s.chunkLength - 1e-9));
        /** @type {number[]} */
        const distances = [0];
        /** @type {number[]} */
        const bounds = [0];
        for (let c = 0; c < chunkCount; c++) {
            const start = c * s.chunkLength, end = c === chunkCount - 1 ? length : (c + 1) * s.chunkLength;
            const count = Math.max(1, Math.ceil((end - start) / s.step - 1e-9));
            for (let k = 1; k <= count && distances.length < MAX_RINGS; k++) distances.push(k === count ? end : start + ((end - start) * k) / count);
            bounds.push(distances.length - 1);
        }
        const n = distances.length;
        const ring = {
            distance: Float64Array.from(distances), center: new Float64Array(n * 3), right: new Float64Array(n * 3), along: new Float64Array(n * 3),
            half: new Float64Array(n), depth: new Float64Array(n), speed: new Float64Array(n), change: new Float64Array(n),
        };
        let frame;
        for (let k = 0; k < n; k++) {
            frame = path.FrameAtDistance(distances[k], frame);
            const [px, py, pz] = frame.position, [tx, ty, tz] = frame.tangent, [bx, , bz] = frame.binormal;
            ring.center.set([px, py, pz], k * 3);
            let rx = bx, rz = bz, rl = Math.hypot(rx, rz);
            if (rl < 1e-6) { rx = -tz; rz = tx; rl = Math.hypot(rx, rz) || 1; }
            ring.right.set([rx / rl, 0, rz / rl], k * 3);
            ring.along.set([tx, ty, tz], k * 3);
            ring.half[k] = Math.max(0.05, frame.width / 2);
            ring.depth[k] = this.DepthAtDistance(distances[k]);
        }
        // Speed: continuity against the first cross-section, times the slope, clamped.
        const area0 = Math.max(1e-3, ring.half[0] * 2 * Math.max(ring.depth[0], 0.05));
        for (let k = 0; k < n; k++) {
            const tx = ring.along[k * 3], ty = ring.along[k * 3 + 1], tz = ring.along[k * 3 + 2];
            const drop = Math.min(20, Math.max(0, -ty) / Math.max(Math.hypot(tx, tz), 0.05));
            const area = Math.max(1e-3, ring.half[k] * 2 * Math.max(ring.depth[k], 0.05));
            const continuity = Math.min(4, Math.max(0.3, area0 / area));
            ring.speed[k] = Math.min(s.maxSpeed, s.speed * continuity * (1 + s.slopeSpeed * drop));
        }
        // Speed change along the river (central differences), carried downstream.
        for (let k = 0; k < n; k++) {
            const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
            const ds = distances[b] - distances[a];
            ring.change[k] = ds > 0 ? Math.abs(ring.speed[b] - ring.speed[a]) / ds : 0;
        }
        if (s.foamLength > 0) {
            for (let k = 1; k < n; k++) ring.change[k] = Math.max(ring.change[k], ring.change[k - 1] * Math.exp(-(distances[k] - distances[k - 1]) / s.foamLength));
        }
        this.rings = ring;
        for (let c = 0; c < chunkCount; c++) {
            const geometry = this.#ChunkGeometry(bounds[c], bounds[c + 1]);
            const mesh = new Mesh({ name: `${this.name} chunk ${c}`, geometry, material: this.material, transform: this.transform,
                castShadow: false, receiveShadow: s.receiveShadow });
            this.chunks.push({ start: distances[bounds[c]], end: distances[bounds[c + 1]], mesh });
            this.meshes.push(mesh);
        }
        this.#line = null;
    }

    /** Rings `k0..k1` as one strip. */
    #ChunkGeometry(k0, k1) {
        const r = this.rings, across = Math.round(this.settings.across), overlap = this.settings.overlap;
        const columns = across + 1, rows = k1 - k0 + 1, count = columns * rows;
        const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), uvs = new Float32Array(count * 2);
        const tangents = new Float32Array(count * 4), colors = new Float32Array(count * 4);
        let vertex = 0;
        for (let k = k0; k <= k1; k++) {
            const cx = r.center[k * 3], cy = r.center[k * 3 + 1], cz = r.center[k * 3 + 2];
            const rx = r.right[k * 3], rz = r.right[k * 3 + 2];
            const ax = r.along[k * 3], ay = r.along[k * 3 + 1], az = r.along[k * 3 + 2];
            // Up: right x along (level right, so the normal leans back on a slope).
            let nx = -rz * ay, ny = rz * ax - rx * az, nz = rx * ay;
            const nl = Math.hypot(nx, ny, nz) || 1;
            nx /= nl; ny /= nl; nz /= nl;
            if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
            const half = r.half[k], outer = half + overlap, width = 2 * outer;
            for (let j = 0; j <= across; j++, vertex++) {
                const lateral = -outer + (width * j) / across;
                positions[vertex * 3] = cx + rx * lateral;
                positions[vertex * 3 + 1] = cy;
                positions[vertex * 3 + 2] = cz + rz * lateral;
                normals[vertex * 3] = nx; normals[vertex * 3 + 1] = ny; normals[vertex * 3 + 2] = nz;
                uvs[vertex * 2] = j / across;
                uvs[vertex * 2 + 1] = r.distance[k];
                tangents[vertex * 4] = rx; tangents[vertex * 4 + 2] = rz; tangents[vertex * 4 + 3] = 1;
                const x = lateral / half, profile = Math.abs(x) <= 1 ? 1 - 0.45 * x * x : 0.55;
                colors[vertex * 4] = 0;
                colors[vertex * 4 + 1] = r.speed[k] * profile;
                colors[vertex * 4 + 2] = r.change[k];
                colors[vertex * 4 + 3] = width;
            }
        }
        const indices = count > 65535 ? new Uint32Array((rows - 1) * across * 6) : new Uint16Array((rows - 1) * across * 6);
        let index = 0;
        for (let z = 0; z < rows - 1; z++) {
            for (let x = 0; x < across; x++) {
                const a = z * columns + x, b = a + 1, c = a + columns + 1, d = a + columns;
                indices[index++] = a; indices[index++] = b; indices[index++] = c;
                indices[index++] = a; indices[index++] = c; indices[index++] = d;
            }
        }
        return new Geometry3D(/** @type {any} */ ({ positions, normals, uvs, tangents, colors, indices }));
    }

    /** @type {WaterLine|null} */
    #line = null;
    #lineReach = 0;

    /**
     * The water near a world point (a terrain sample of a wet band): the planar distance outside
     * the river's edge (negative inside) and the height above its level at the nearest point of
     * the centre line; null farther than `reach` from the edge.
     * @param {number} x @param {number} y @param {number} z
     * @param {number} [reach=8]
     * @returns {{ edge: number, above: number } | null}
     */
    WaterDistance(x, y, z, reach = 8) {
        const r = this.rings;
        if (!r || r.distance.length < 2) return null;
        if (!this.#line || this.#lineReach < reach) {
            const m = this.transform?.GetMatrix ? this.transform.GetMatrix() : Mat4.create();
            const n = r.distance.length, xs = new Float64Array(n), ys = new Float64Array(n), zs = new Float64Array(n), halves = new Float64Array(n);
            const scale = Math.hypot(m[0], m[1], m[2]);
            for (let k = 0; k < n; k++) {
                const px = r.center[k * 3], py = r.center[k * 3 + 1], pz = r.center[k * 3 + 2];
                xs[k] = m[0] * px + m[4] * py + m[8] * pz + m[12];
                ys[k] = m[1] * px + m[5] * py + m[9] * pz + m[13];
                zs[k] = m[2] * px + m[6] * py + m[10] * pz + m[14];
                halves[k] = r.half[k] * scale;
            }
            this.#line = new WaterLine(xs, zs, ys, halves, reach);
            this.#lineReach = reach;
        }
        return this.#line.Query(x, y, z);
    }

    /** Rebuilds the meshes (after the path or the settings changed); the old meshes are replaced. */
    Rebuild() {
        this.#Build();
        return this.meshes;
    }
}
