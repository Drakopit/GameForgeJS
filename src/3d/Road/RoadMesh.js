// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { StandardMaterial } from "../Render3D/Material/StandardMaterial.js";
/** @import { Path3D, PathFrame } from "../Path/Path3D.js" */

/** The component on a `Path3D` node that builds a road along it (`node.components.RoadMesh`). */
export const ROAD_COMPONENT = "RoadMesh";
/** The road's material slots, in draw order: the lanes, the shoulders, the curbs. */
export const ROAD_MATERIAL_SLOTS = Object.freeze(/** @type {const} */ (["lanes", "shoulder", "curb"]));

const field = spec => Object.freeze({ ...spec, ...(spec.default && typeof spec.default === "object" ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

/** Most rings one road builds (a guard against a tiny `step` on a long path). */
const MAX_RINGS = 1000000;

/**
 * The cross-section of a road, in the `RoadMesh` component's `profile`.
 * @typedef {Object} RoadProfile
 * @property {number} width - Paved width, shoulders included (world units); 0 follows the path's
 *   own per-point width.
 * @property {number} lanes - Lanes between the shoulders (their `u` runs 0..lanes across them).
 * @property {number} shoulder - Width of each shoulder.
 * @property {{ width: number, height: number }} curb - Each curb, outside the paved width (width 0: none).
 */

/**
 * The road's triangles as one static collision soup, in the node's space (what a
 * `Collider { shape: "mesh" }` / `MeshCollider3D` consumes): counter-clockwise from the front.
 * @typedef {Object} RoadColliderData
 * @property {Float32Array} positions - XYZ per vertex.
 * @property {Uint32Array} indices - Three per triangle.
 */

/**
 * The surface a road conforms to (`Terrain3D` gives it): world height and normal at world x, z.
 * @typedef {{ HeightAt(x: number, z: number): number, NormalAt(x: number, z: number): number[] }} RoadGround
 */

/**
 * A road mesh generated along a `Path3D` (the canonical `RoadMesh` component on a Path3D node,
 * SC2-03), deterministically at load: a cross-section `profile` of lanes, shoulders and curbs swept
 * along the path's frames, in three material slots (`lanes`, `shoulder`, `curb`: GGX materials in
 * the scene `Material` schema), cut into chunks of `chunkLength` world units that are drawn and
 * frustum-culled on their own.
 *
 * ```json
 * { "id": "road", "type": "Path3D", "components": {
 *     "Path": { "frame": "up", "width": 9, "points": [[0, 0, 0], [80, 2, -10], [160, 4, 30]] },
 *     "RoadMesh": { "profile": { "width": 0, "lanes": 2, "shoulder": 1, "curb": { "width": 0.3, "height": 0.15 } },
 *                   "materials": { "lanes": { "brdf": "ggx", "albedoMap": "asphalt_lanes" } } } } }
 * ```
 *
 * Geometry. A ring of the cross-section is placed every `step` world units or less along the arc
 * length (rings at every chunk boundary), across the frame's binormal and up its normal, so the
 * path's `tilt` banks the road; use the path's `frame: "up"` for a road (no roll on climbing
 * turns). Left to right: curb (outer face, top, inner face), shoulder, lanes, shoulder, curb. The
 * paved width is `profile.width`, or the path's width at each point when 0, the same band a
 * terrain's `flattenPath` modifier flattens by default. Strips are flat-shaded per face (vertices
 * are not shared between strips of different direction) and wound counter-clockwise from outside.
 *
 * Chunks and seams. A chunk boundary ring is computed once from its arc length and written into
 * both chunks, so adjacent chunks share their boundary vertices bit for bit (gap 0). `v` is the arc
 * length over `uvScale` everywhere, so it is continuous across chunks (a closed path's last ring
 * repeats the first with `v` = length / uvScale). Across, the lanes' `u` runs 0..lanes (one lane
 * per texture repeat: lane markings line up), the shoulders' and curbs' `u` is world units over
 * `uvScale`.
 *
 * Ground. `conform` names a `Terrain3D` node: every vertex is dropped onto it (`HeightAt` +
 * `conformOffset`, curb tops `curb.height` above), and the top normals are the terrain's.
 *
 * Collision. With `collider` (default), `collider` holds the road's triangles in the node's space
 * (`RoadColliderData`), and the road's chunk meshes are the node's meshes, which is what a
 * `Collider { shape: "mesh" }` on the node consumes.
 *
 * Space. Positions are in the path node's space (the path's points), drawn under the node
 * `transform`.
 *
 * @example
 * const road = new RoadMesh({ path, profile: { lanes: 2, shoulder: 1, curb: { width: 0.3, height: 0.15 } } });
 * for (const mesh of road.meshes) scene.Add(mesh);
 * world.AddBody({ object: { transform: road.transform }, collider: new MeshCollider3D(road.collider) });
 */
export class RoadMesh {
    /** The `RoadMesh` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Road Mesh",
        fields: Object.freeze([
            field({ key: "profile", type: "json", default: { width: 0, lanes: 2, shoulder: 1, curb: { width: 0.3, height: 0.15 } }, description: "Cross-section: `width` (paved, shoulders included; 0 follows the path's width), `lanes`, `shoulder` width, `curb` { width, height } outside the paved width." }),
            field({ key: "materials", type: "json", default: {
                lanes: { brdf: "ggx", albedoColor: [0.06, 0.06, 0.065, 1], roughness: 0.85 },
                shoulder: { brdf: "ggx", albedoColor: [0.11, 0.11, 0.11, 1], roughness: 0.9 },
                curb: { brdf: "ggx", albedoColor: [0.55, 0.55, 0.52, 1], roughness: 0.8 },
            }, description: "One scene `Material` (schema of SC1-05, `brdf: \"ggx\"` by default) per slot: `lanes`, `shoulder`, `curb`." }),
            field({ key: "uvScale", type: "number", min: 0.01, step: 0.5, default: 4, description: "World units per texture repeat along the road (`v` = arc length / uvScale) and across shoulders and curbs." }),
            field({ key: "step", type: "number", min: 0.05, max: 100, step: 0.25, default: 1, description: "Longest distance between rings of the cross-section (world units)." }),
            field({ key: "chunkLength", type: "number", min: 1, step: 5, default: 50, description: "Arc length of a chunk: each chunk is drawn and culled on its own." }),
            field({ key: "conform", type: "string", node: "Terrain3D", default: "", description: "Id of a Terrain3D node to drape the road onto; empty: the road follows the path." }),
            field({ key: "conformOffset", type: "number", step: 0.01, default: 0.02, description: "Height of a conformed road above the terrain." }),
            field({ key: "collider", type: "boolean", default: true, description: "Keep the road's triangles as a static mesh collider (`Collider { shape: \"mesh\" }`)." }),
            field({ key: "castShadow", type: "boolean", default: true, description: "The road casts shadows (its curbs)." }),
            field({ key: "receiveShadow", type: "boolean", default: true, description: "Shadows fall on the road." }),
        ]),
    });

    /** A `RoadMesh` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        const resolved = SceneComponents.ResolveFields(RoadMesh.schema.fields, values);
        resolved.profile = RoadMesh.Profile(resolved.profile);
        const defaults = RoadMesh.schema.fields.find(item => item.key === "materials").default;
        const given = resolved.materials && typeof resolved.materials === "object" ? resolved.materials : {};
        resolved.materials = Object.fromEntries(ROAD_MATERIAL_SLOTS.map(slot => [slot, given[slot] && typeof given[slot] === "object" ? { ...given[slot] } : structuredClone(defaults[slot])]));
        return resolved;
    }

    /**
     * A profile with every field present and clamped (`lanes` >= 1, widths >= 0).
     * @param {any} value
     * @returns {RoadProfile}
     */
    static Profile(value) {
        const v = value && typeof value === "object" ? value : {};
        const number = (x, fallback) => (typeof x === "number" && Number.isFinite(x) ? x : fallback);
        const curb = v.curb && typeof v.curb === "object" ? v.curb : {};
        return {
            width: Math.max(0, number(v.width, 0)),
            lanes: Math.max(1, Math.round(number(v.lanes, 2))),
            shoulder: Math.max(0, number(v.shoulder, 1)),
            curb: { width: Math.max(0, number(curb.width, 0.3)), height: Math.max(0, number(curb.height, 0.15)) },
        };
    }

    /**
     * @param {Record<string, any> & { path: Path3D, transform?: Transform3D, name?: string, ground?: RoadGround|null, materials?: any }} options
     *   - `RoadMesh` component values, the path, the node transform (default: the path's), a name,
     *   the ground to conform to (`conform` is the scene's id of it), and `materials`: per slot
     *   either a material instance or a definition (definitions here become `StandardMaterial`s;
     *   `SceneManifest3D` creates them with textures).
     */
    constructor({ path, transform, name = "Road", ground = null, ...values }) {
        if (!path || typeof path.FrameAtDistance !== "function") throw new TypeError("RoadMesh: `path` must be a Path3D.");
        const settings = RoadMesh.Resolve(values);
        const given = values.materials && typeof values.materials === "object" ? values.materials : {};
        this.name = name;
        this.path = path;
        /** @type {Transform3D} */
        this.transform = transform ?? path.transform ?? new Transform3D();
        this.profile = settings.profile;
        this.uvScale = settings.uvScale;
        this.step = settings.step;
        this.chunkLength = settings.chunkLength;
        this.conformOffset = settings.conformOffset;
        /** @type {Record<string, any>} One material per slot. */
        this.materials = Object.fromEntries(ROAD_MATERIAL_SLOTS.map(slot => {
            const value = given[slot];
            const material = value && typeof value === "object" && !RoadMesh.#IsDefinition(value) ? value
                : new StandardMaterial({ name: `${name} ${slot}`, brdf: "ggx", ...settings.materials[slot] });
            return [slot, material];
        }));
        this.#ground = ground;
        this.#Build(settings);
        /** @type {RoadColliderData|null} The static collision soup (null without `collider`). */
        this.collider = settings.collider ? this.ColliderData() : null;
    }

    /** Whether a `materials` slot value is a definition (plain JSON) rather than a material. */
    static #IsDefinition(value) {
        return Object.getPrototypeOf(value) === Object.prototype;
    }

    /** @type {RoadGround|null} */
    #ground = null;

    /** The ground the road is draped on, or null. */
    get ground() {
        return this.#ground;
    }

    /** Builds the chunks. */
    #Build(settings) {
        const length = this.path.Length();
        /** @type {{ start: number, end: number, meshes: Record<string, Mesh|null> }[]} */
        this.chunks = [];
        /** @type {Mesh[]} Every chunk's meshes, chunk by chunk in slot order. */
        this.meshes = [];
        if (!(length > 0)) return;
        const chunkCount = Math.max(1, Math.ceil(length / this.chunkLength - 1e-9));
        let rings = 0;
        for (let c = 0; c < chunkCount; c++) {
            const start = c * this.chunkLength, end = c === chunkCount - 1 ? length : (c + 1) * this.chunkLength;
            const count = Math.max(1, Math.ceil((end - start) / this.step - 1e-9));
            rings += count + 1;
            if (rings > MAX_RINGS) throw new RangeError(`RoadMesh: more than ${MAX_RINGS} rings; raise \`step\`.`);
            const geometries = this.#ChunkGeometries(start, end, count);
            /** @type {Record<string, Mesh|null>} */
            const meshes = {};
            for (const slot of ROAD_MATERIAL_SLOTS) {
                const geometry = geometries[slot];
                meshes[slot] = geometry ? new Mesh({ name: `${this.name} chunk ${c} ${slot}`, geometry, material: this.materials[slot],
                    transform: this.transform, castShadow: settings.castShadow, receiveShadow: settings.receiveShadow }) : null;
                if (meshes[slot]) this.meshes.push(meshes[slot]);
            }
            this.chunks.push({ start, end, meshes });
        }
    }

    /**
     * The strips of the cross-section at a paved half-width: per slot, a list of strips, each a
     * list of columns `{ s, h, u }` (lateral offset along the binormal, height along the normal,
     * texture u) and its face (`top`, or `left` / `right`: a vertical face whose normal is -/+ the binormal).
     */
    #Strips(half) {
        const { lanes, shoulder, curb } = this.profile;
        const sh = Math.min(shoulder, half), inner = half - sh, k = this.uvScale;
        const lanesColumns = [];
        for (let lane = 0; lane <= lanes; lane++) lanesColumns.push({ s: -inner + (2 * inner * lane) / lanes, h: 0, u: lane });
        const strips = { lanes: [{ face: "top", columns: lanesColumns }], shoulder: [], curb: [] };
        if (sh > 0) {
            strips.shoulder.push({ face: "top", columns: [{ s: -half, h: 0, u: 0 }, { s: -inner, h: 0, u: sh / k }] });
            strips.shoulder.push({ face: "top", columns: [{ s: inner, h: 0, u: 0 }, { s: half, h: 0, u: sh / k }] });
        }
        if (curb.width > 0) {
            const outer = half + curb.width, ch = curb.height, w = curb.width / k, hu = ch / k;
            // Left curb: outer face (normal -B), top, inner face (normal +B).
            if (ch > 0) strips.curb.push({ face: "left", columns: [{ s: -outer, h: 0, u: 0 }, { s: -outer, h: ch, u: hu }] });
            strips.curb.push({ face: "top", columns: [{ s: -outer, h: ch, u: hu }, { s: -half, h: ch, u: hu + w }] });
            if (ch > 0) strips.curb.push({ face: "right", columns: [{ s: -half, h: ch, u: hu + w }, { s: -half, h: 0, u: 2 * hu + w }] });
            // Right curb: inner face (normal -B), top, outer face (normal +B).
            if (ch > 0) strips.curb.push({ face: "left", columns: [{ s: half, h: 0, u: 0 }, { s: half, h: ch, u: hu }] });
            strips.curb.push({ face: "top", columns: [{ s: half, h: ch, u: hu }, { s: outer, h: ch, u: hu + w }] });
            if (ch > 0) strips.curb.push({ face: "right", columns: [{ s: outer, h: ch, u: hu + w }, { s: outer, h: 0, u: 2 * hu + w }] });
        }
        return strips;
    }

    /** Per slot, the geometry of the chunk from arc length `start` to `end` in `count` steps (null when the slot has no strips). */
    #ChunkGeometries(start, end, count) {
        // Rings: frame and strips per arc length; the last ring is exactly `end` (the next chunk's first).
        /** @type {{ frame: PathFrame, strips: any, v: number }[]} */
        const rings = [];
        for (let r = 0; r <= count; r++) {
            const distance = r === count ? end : start + ((end - start) * r) / count;
            const frame = this.path.FrameAtDistance(distance);
            const half = (this.profile.width > 0 ? this.profile.width : frame.width) / 2;
            rings.push({ frame, strips: this.#Strips(half), v: distance / this.uvScale });
        }
        /** @type {Record<string, Geometry3D|null>} */
        const result = {};
        for (const slot of ROAD_MATERIAL_SLOTS) {
            const strips = rings[0].strips[slot];
            if (!strips.length) { result[slot] = null; continue; }
            let vertices = 0, quads = 0;
            for (const strip of strips) { vertices += strip.columns.length * rings.length; quads += (strip.columns.length - 1) * count; }
            const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3);
            const uvs = new Float32Array(vertices * 2), tangents = new Float32Array(vertices * 4);
            const indices = vertices > 65535 ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6);
            let vertex = 0, index = 0;
            strips.forEach((strip, s) => {
                const columns = strip.columns.length, first = vertex;
                for (const ring of rings) {
                    const own = ring.strips[slot][s];
                    for (let c = 0; c < columns; c++, vertex++) this.#Vertex(ring, own, c, positions, normals, uvs, tangents, vertex);
                }
                for (let r = 0; r < count; r++) {
                    for (let c = 0; c < columns - 1; c++) {
                        const a = first + r * columns + c, b = a + 1, d = a + columns, e = d + 1;
                        // (b - a) runs along the strip, (d - a) along the road: a, b, d is counter-clockwise from outside.
                        indices[index++] = a; indices[index++] = b; indices[index++] = d;
                        indices[index++] = b; indices[index++] = e; indices[index++] = d;
                    }
                }
            });
            result[slot] = new Geometry3D(/** @type {any} */ ({ positions, normals, uvs, tangents, indices }));
        }
        return result;
    }

    #inverse = Mat4.create();

    /** Writes one vertex of a strip at a ring. */
    #Vertex(ring, strip, c, positions, normals, uvs, tangents, vertex) {
        const { position: P, normal: N, binormal: B, tangent: T } = ring.frame;
        const { s, h, u } = strip.columns[c];
        let x = P[0] + B[0] * s + N[0] * h, y = P[1] + B[1] * s + N[1] * h, z = P[2] + B[2] * s + N[2] * h;
        // Top strips face the frame normal; vertical faces -/+ the binormal.
        const sign = strip.face === "left" ? -1 : 1;
        let nx = strip.face === "top" ? N[0] : B[0] * sign, ny = strip.face === "top" ? N[1] : B[1] * sign, nz = strip.face === "top" ? N[2] : B[2] * sign;
        // Tangent: the direction u grows in (across the strip).
        let tx = strip.face === "top" ? B[0] : N[0] * (strip.face === "left" ? 1 : -1);
        let ty = strip.face === "top" ? B[1] : N[1] * (strip.face === "left" ? 1 : -1);
        let tz = strip.face === "top" ? B[2] : N[2] * (strip.face === "left" ? 1 : -1);
        if (this.#ground) {
            // Drop the base point (no height) onto the ground, in world space, then lift by h.
            const m = this.transform.GetMatrix(), inv = this.#inverse;
            if (!Mat4.invert(inv, m)) Mat4.identity(inv);
            const bx = P[0] + B[0] * s, by = P[1] + B[1] * s, bz = P[2] + B[2] * s;
            const wx = m[0] * bx + m[4] * by + m[8] * bz + m[12], wz = m[2] * bx + m[6] * by + m[10] * bz + m[14];
            const wy = this.#ground.HeightAt(wx, wz) + this.conformOffset + h;
            x = inv[0] * wx + inv[4] * wy + inv[8] * wz + inv[12];
            y = inv[1] * wx + inv[5] * wy + inv[9] * wz + inv[13];
            z = inv[2] * wx + inv[6] * wy + inv[10] * wz + inv[14];
            if (strip.face === "top") {
                // World normal to the node's space: the transpose of the matrix's linear part.
                const g = this.#ground.NormalAt(wx, wz);
                nx = m[0] * g[0] + m[1] * g[1] + m[2] * g[2];
                ny = m[4] * g[0] + m[5] * g[1] + m[6] * g[2];
                nz = m[8] * g[0] + m[9] * g[1] + m[10] * g[2];
                const length = Math.hypot(nx, ny, nz) || 1;
                nx /= length; ny /= length; nz /= length;
                // Keep the tangent across the road, orthogonal to the new normal.
                const dot = tx * nx + ty * ny + tz * nz;
                tx -= nx * dot; ty -= ny * dot; tz -= nz * dot;
                const tl = Math.hypot(tx, ty, tz) || 1;
                tx /= tl; ty /= tl; tz /= tl;
            }
        }
        positions[vertex * 3] = x; positions[vertex * 3 + 1] = y; positions[vertex * 3 + 2] = z;
        normals[vertex * 3] = nx; normals[vertex * 3 + 1] = ny; normals[vertex * 3 + 2] = nz;
        uvs[vertex * 2] = u; uvs[vertex * 2 + 1] = ring.v;
        // Handedness: cross(normal, tangent) is the road's direction of travel (v grows along it).
        const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
        tangents[vertex * 4] = tx; tangents[vertex * 4 + 1] = ty; tangents[vertex * 4 + 2] = tz;
        tangents[vertex * 4 + 3] = bx * T[0] + by * T[1] + bz * T[2] >= 0 ? 1 : -1;
    }

    /**
     * Drapes the road on a ground (a `Terrain3D`), or lifts it back onto the path with null, and
     * rebuilds the chunks' vertices in place (same topology; one buffer update per mesh).
     * @param {RoadGround|null} ground
     */
    Conform(ground) {
        this.#ground = ground ?? null;
        for (const chunk of this.chunks) {
            const count = Math.max(1, Math.ceil((chunk.end - chunk.start) / this.step - 1e-9));
            const geometries = this.#ChunkGeometries(chunk.start, chunk.end, count);
            for (const slot of ROAD_MATERIAL_SLOTS) {
                const mesh = chunk.meshes[slot], geometry = geometries[slot];
                if (!mesh || !geometry) continue;
                mesh.geometry.positions.set(geometry.positions);
                mesh.geometry.normals.set(geometry.normals);
                mesh.geometry.tangents.set(geometry.tangents);
                mesh.geometry.MarkUpdated();
            }
        }
        if (this.collider) this.collider = this.ColliderData();
    }

    /** Triangles drawn, all chunks and slots. */
    get triangleCount() {
        return this.meshes.reduce((sum, mesh) => sum + (mesh.geometry.indices?.length ?? 0) / 3, 0);
    }

    /**
     * Every triangle of the road as one soup in the node's space (`RoadColliderData`), chunk by
     * chunk in slot order: what a static `Collider { shape: "mesh" }` / `MeshCollider3D` takes.
     * @returns {RoadColliderData}
     */
    ColliderData() {
        let vertices = 0, count = 0;
        for (const mesh of this.meshes) { vertices += mesh.geometry.positions.length / 3; count += mesh.geometry.indices?.length ?? 0; }
        const positions = new Float32Array(vertices * 3), indices = new Uint32Array(count);
        let base = 0, offset = 0;
        for (const mesh of this.meshes) {
            positions.set(mesh.geometry.positions, base * 3);
            const source = mesh.geometry.indices ?? [];
            for (let i = 0; i < source.length; i++) indices[offset + i] = source[i] + base;
            offset += source.length;
            base += mesh.geometry.positions.length / 3;
        }
        return { positions, indices };
    }
}
