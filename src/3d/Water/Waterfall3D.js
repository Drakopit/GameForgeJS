// @ts-check
import { SceneComponents } from "../../core/Scene/SceneComponents.js";
import { Mat4 } from "../../core/Math/Mat4.js";
import { MaterialSchema } from "../Render3D/Material/MaterialSchema.js";
import { WaterMaterial } from "../Render3D/Material/WaterMaterial.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
import { Transform3D } from "../Render3D/Core/Transform3D.js";

/** The scene node type of a waterfall (`SceneNodeTypes`). */
export const WATERFALL_NODE_TYPE = "Waterfall3D";
/** The component on that node that holds its settings (`node.components.Waterfall`). */
export const WATERFALL_COMPONENT = "Waterfall";

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });
const GRAVITY = 9.81;

/** The WaterMaterial fields a `Waterfall` shares between its sheet and its pool (from the material schema). */
const MATERIAL_KEYS = Object.freeze(["scale", "ripple", "deepColor", "shoreColor", "foamColor", "foam", "reflection", "flowPhase", "flowEnergy",
    "foamAcceleration", "foamSteep", "flowReactive", "albedoColor", "roughness"]);
const WATERFALL_DEFAULTS = Object.freeze({ scale: 0.9, ripple: 0.5, foam: 0.85, foamSteep: 1, flowPhase: 0.8, flowReactive: 0.7, foamAcceleration: 1.2 });

/**
 * A waterfall (the canonical `Waterfall3D` node, AAA-10): a sheet of water falling from a lip along
 * its ballistic arc, a churning pool at its foot and a mist emitter where it lands.
 *
 * ```json
 * { "id": "falls", "type": "Waterfall3D", "transform": { "position": [0, 8, 0] },
 *   "components": { "Waterfall": { "width": 6, "height": 7, "lipSpeed": 1.5, "poolRadius": 5, "mist": 0.7 } } }
 * ```
 *
 * Shape (node space). The lip is the segment from (−width/2, 0, 0) to (width/2, 0, 0); the water
 * leaves it along +z at `lipSpeed` and falls `height` metres: z = v0 t, y = −g t² / 2, so it lands
 * `throw` = v0 √(2h / g) out, at the `impact` point (0, −height, throw). The sheet (`segments` rows,
 * `across` columns, both sides drawn) carries the flow down its arc (`flowSpace: "uv"`, v = arc
 * length): v = √(v0² + 2 g drop) × `speed`, so it runs fast and foams by its slope and its speed
 * change. The pool is a level rectangle reaching `poolRadius` past the impact line every way, at −height + `poolLevel`, whose
 * flow runs out from the impact line and dies off (`flowSpace: "world"`), foaming near it
 * (`poolFoam`). The pool reads the scene (absorption, refraction) when `poolAbsorption` > 0.
 *
 * Mist and spray. `mistSettings` are `ParticleEmitter` values (soft billboards, slow rise, spread
 * over the lip's width) that `Level3D` emits at `impact` (`mist` > 0), so they fade where they
 * meet the pool and the rocks (G17) and, in HDR with volumetric fog, read as spray in the light.
 * `spray` is the hook game code uses for its own effects: the impact point (world), the water's
 * speed there and a rate (particles per second at `mist` 1), read each frame.
 *
 * @example
 * const falls = new Waterfall3D({ width: 6, height: 7, transform: new Transform3D({ position: [0, 8, 0] }) });
 * for (const mesh of falls.meshes) scene.Add(mesh);
 * level.AddEntity(Particles3D(level.scene, falls.mistSettings, { target: () => falls.impact }));
 */
export class Waterfall3D {
    /** The `Waterfall` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema = Object.freeze({
        label: "Waterfall",
        fields: Object.freeze([
            field({ key: "width", type: "number", min: 0.1, max: 200, step: 0.1, default: 6, unit: "m", description: "Width of the lip (along the node's x)." }),
            field({ key: "height", type: "number", min: 0.1, max: 500, step: 0.1, default: 7, unit: "m", description: "Drop from the lip to the pool." }),
            field({ key: "lipSpeed", type: "number", min: 0, max: 20, step: 0.1, default: 1.5, unit: "m/s", description: "Speed the water leaves the lip at, along the node's +z (sets how far it throws)." }),
            field({ key: "speed", type: "number", min: 0, max: 4, step: 0.05, default: 0.6, description: "Scale of the drawn flow speed against the physical fall speed (1: true speed)." }),
            field({ key: "segments", type: "number", min: 2, max: 256, step: 1, default: 24, description: "Rows down the sheet." }),
            field({ key: "across", type: "number", min: 1, max: 128, step: 1, default: 8, description: "Columns across the sheet." }),
            field({ key: "poolRadius", type: "number", min: 0, max: 200, step: 0.1, default: 5, unit: "m", description: "Radius of the pool around the impact (0: no pool)." }),
            field({ key: "poolLevel", type: "number", min: -10, max: 10, step: 0.05, default: 0, unit: "m", description: "Pool surface relative to the foot of the fall." }),
            field({ key: "poolFoam", type: "number", min: 0, max: 10, step: 0.1, default: 3, description: "Foam where the fall hits the pool (decays over a third of the radius)." }),
            field({ key: "poolAbsorption", type: "number", min: 0, max: 50, step: 0.05, default: 0.8, unit: "1/m", description: "The pool's absorption (it reads the scene: depth shoreline and foam). 0 = plain." }),
            field({ key: "poolRefraction", type: "range", min: 0, max: 1, step: 0.01, default: 0.25, description: "The pool's refraction (with absorption)." }),
            field({ key: "mist", type: "range", min: 0, max: 1, step: 0.01, default: 0.6, description: "Mist density at the impact (0: no emitter)." }),
            field({ key: "mistColor", type: "color", alpha: false, default: [0.9, 0.94, 0.96], description: "Mist colour (linear)." }),
            field({ key: "mistSize", type: "number", min: 0.05, max: 20, step: 0.05, default: 1.6, unit: "m", description: "Mist puff size." }),
            ...MATERIAL_KEYS.map(key => {
                const source = MaterialSchema.Fields("water").find(item => item.key === key);
                if (!source) throw new Error(`Waterfall3D: the water material schema has no "${key}" field.`);
                return Object.hasOwn(WATERFALL_DEFAULTS, key) ? field({ ...source, default: WATERFALL_DEFAULTS[key] }) : source;
            }),
            field({ key: "receiveShadow", type: "boolean", default: true, description: "Shadows fall on the water." }),
        ]),
    });

    /** The `Waterfall` component's fields (an editor's inspector). */
    static Fields() {
        return Waterfall3D.schema.fields;
    }

    /** A `Waterfall` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values = {}) {
        return SceneComponents.ResolveFields(Waterfall3D.schema.fields, values);
    }

    /**
     * @param {Record<string, any> & { transform?: Transform3D, name?: string }} [options] - `Waterfall` component
     *   values plus the node transform and a name.
     */
    constructor({ transform = new Transform3D(), name = "Waterfall", ...values } = {}) {
        const s = Waterfall3D.Resolve(values);
        this.name = name;
        this.transform = transform;
        this.settings = s;
        const shared = Object.fromEntries(MATERIAL_KEYS.map(key => [key, s[key]]));
        this.sheetMaterial = new WaterMaterial(/** @type {any} */ ({ ...shared, style: "waterfall", name: `${name} sheet`, vertexFlow: true, vertexColors: true,
            flowSpace: "uv", banks: [0, 0], twoSided: true, receiveShadow: s.receiveShadow }));
        this.poolMaterial = new WaterMaterial(/** @type {any} */ ({ ...shared, style: "lake", name: `${name} pool`, vertexFlow: true, vertexColors: true,
            flowSpace: "world", banks: [0, 0], absorption: s.poolAbsorption, refraction: s.poolAbsorption > 0 ? s.poolRefraction : 0,
            foamDepth: s.poolAbsorption > 0 ? 0.25 : 0, receiveShadow: s.receiveShadow }));
        const v0 = s.lipSpeed, h = s.height;
        /** Seconds from the lip to the pool. */
        this.fallTime = Math.sqrt((2 * h) / GRAVITY);
        /** How far out (node +z) the water lands. */
        this.throw = v0 * this.fallTime;
        /** Speed of the water where it lands (m/s). */
        this.impactSpeed = Math.sqrt(v0 * v0 + 2 * GRAVITY * h);
        this.sheet = new Mesh({ name: `${name} sheet`, geometry: this.#SheetGeometry(), material: this.sheetMaterial, transform, castShadow: false, receiveShadow: s.receiveShadow });
        this.pool = s.poolRadius > 0
            ? new Mesh({ name: `${name} pool`, geometry: this.#PoolGeometry(), material: this.poolMaterial, transform, castShadow: false, receiveShadow: s.receiveShadow })
            : null;
        /** Everything the node draws: the sheet and the pool. */
        this.meshes = this.pool ? [this.sheet, this.pool] : [this.sheet];
        /**
         * `ParticleEmitter` values of the mist at the impact (`Level3D` emits them when `mist` > 0):
         * soft (G17) billboards rising slowly over the lip's width.
         */
        this.mistSettings = Object.freeze({
            rate: Math.round(10 + 60 * s.mist * Math.min(4, s.width / 4)), maxParticles: 400, lifetime: [1.6, 3.2], speed: [0.4, 1.6],
            direction: [0, 1, 0.25], spread: 70, gravity: [0, 0.15, 0], shape: "box", shapeSize: [s.width * 0.55, 0.3, 0.8],
            colorOverLife: [[0, [...s.mistColor, 0]], [0.15, [...s.mistColor, 0.32 * s.mist]], [1, [...s.mistColor, 0]]],
            sizeOverLife: [[0, s.mistSize * 0.5], [1, s.mistSize * 1.8]], blend: "alpha", sprite: "soft", soft: 0.8, emissive: 1,
        });
        const falls = this;
        /** The spray hook: where the water lands (world), how fast, and the mist's rate at `mist` 1 (read each frame). */
        this.spray = Object.freeze({
            get position() { return falls.impact; },
            get speed() { return falls.impactSpeed; },
            get rate() { return falls.mistSettings.rate / Math.max(s.mist, 1e-3); },
        });
    }

    #matrix = new Float32Array(16);

    /** The impact point in world space (follows the node). @returns {number[]} */
    get impact() {
        const m = this.transform?.GetMatrix ? this.transform.GetMatrix(this.#matrix) : Mat4.create();
        const x = 0, y = -this.settings.height + this.settings.poolLevel, z = this.throw;
        return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    }

    /** The sheet along the ballistic arc: v = arc length, flow = the fall speed (scaled), foam = its change. */
    #SheetGeometry() {
        const s = this.settings, rows = Math.round(s.segments), across = Math.round(s.across), columns = across + 1;
        const count = (rows + 1) * columns, v0 = s.lipSpeed, T = this.fallTime;
        const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), uvs = new Float32Array(count * 2);
        const tangents = new Float32Array(count * 4), colors = new Float32Array(count * 4);
        // Rows evenly in drop (sqrt in time), so the curve near the lip is sampled as well as the fall.
        const arc = new Float64Array(rows + 1), speeds = new Float64Array(rows + 1), ys = new Float64Array(rows + 1), zs = new Float64Array(rows + 1);
        for (let k = 0; k <= rows; k++) {
            const t = T * Math.sqrt(k / rows);
            zs[k] = v0 * t; ys[k] = -0.5 * GRAVITY * t * t;
            speeds[k] = Math.hypot(v0, GRAVITY * t) * s.speed;
            if (k) arc[k] = arc[k - 1] + Math.hypot(zs[k] - zs[k - 1], ys[k] - ys[k - 1]);
        }
        let vertex = 0;
        for (let k = 0; k <= rows; k++) {
            const a = Math.max(0, k - 1), b = Math.min(rows, k + 1);
            let dz = zs[b] - zs[a], dy = ys[b] - ys[a];
            const dl = Math.hypot(dz, dy) || 1;
            dz /= dl; dy /= dl;
            // Front (+z side, toward the viewer): normal = along x tangent(+x) -> (0, dz, -dy) ... facing out of the cliff.
            const nx = 0, ny = dz, nz = -dy;
            const change = arc[b] > arc[a] ? Math.abs(speeds[b] - speeds[a]) / (arc[b] - arc[a]) : 0;
            for (let j = 0; j <= across; j++, vertex++) {
                const x = -s.width / 2 + (s.width * j) / across;
                positions.set([x, ys[k], zs[k]], vertex * 3);
                normals.set([nx, ny, nz], vertex * 3);
                uvs.set([j / across, arc[k]], vertex * 2);
                tangents.set([1, 0, 0, -1], vertex * 4);
                colors.set([0, speeds[k], change, s.width], vertex * 4);
            }
        }
        const indices = new Uint16Array(rows * across * 6);
        let index = 0;
        for (let k = 0; k < rows; k++) {
            for (let j = 0; j < across; j++) {
                const a = k * columns + j, b = a + 1, c = a + columns + 1, d = a + columns;
                indices.set([a, c, b, a, d, c], index);
                index += 6;
            }
        }
        return new Geometry3D(/** @type {any} */ ({ positions, normals, uvs, tangents, colors, indices }));
    }

    /** The pool: a level grid around the impact line (`poolRadius` beyond it every way), flow running out from it. */
    #PoolGeometry() {
        const s = this.settings, R = s.poolRadius, cells = 24, columns = cells + 1, count = columns * columns;
        const y = -s.height + s.poolLevel, cz = this.throw, half = s.width / 2;
        const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), uvs = new Float32Array(count * 2);
        const tangents = new Float32Array(count * 4), colors = new Float32Array(count * 4);
        const extentX = half + R, impact = this.impactSpeed * s.speed * 0.35;
        // The node's rotation takes the node-space flow to world x/z (the pattern space of the pool).
        const m = this.transform?.GetMatrix ? this.transform.GetMatrix(this.#matrix) : Mat4.create();
        let vertex = 0;
        for (let j = 0; j <= cells; j++) {
            for (let i = 0; i <= cells; i++, vertex++) {
                const x = -extentX + (2 * extentX * i) / cells, z = cz - R + (2 * R * j) / cells;
                positions.set([x, y, z], vertex * 3);
                normals.set([0, 1, 0], vertex * 3);
                uvs.set([i / cells, j / cells], vertex * 2);
                tangents.set([1, 0, 0, -1], vertex * 4);
                // Away from the nearest point of the impact line, dying off over the radius.
                const px = Math.min(half, Math.max(-half, x)), dx = x - px, dz = z - cz, d = Math.hypot(dx, dz);
                const out = impact * Math.exp(-d / (0.5 * R + 1e-3));
                const fx = d > 1e-4 ? (dx / d) * out : 0, fz = d > 1e-4 ? (dz / d) * out : out;
                const wx = m[0] * fx + m[8] * fz, wz = m[2] * fx + m[10] * fz;
                colors.set([wx, wz, s.poolFoam * Math.exp(-d / (R / 3 + 1e-3)), 1], vertex * 4);
            }
        }
        const indices = new Uint16Array(cells * cells * 6);
        let index = 0;
        for (let j = 0; j < cells; j++) {
            for (let i = 0; i < cells; i++) {
                const a = j * columns + i, b = a + 1, c = a + columns + 1, d = a + columns;
                indices.set([a, c, b, a, d, c], index);
                index += 6;
            }
        }
        return new Geometry3D(/** @type {any} */ ({ positions, normals, uvs, tangents, colors, indices }));
    }

    /**
     * The water near a world point for a terrain's wet band: the pool's disc (edge distance and
     * height above its level); null beyond `reach` or without a pool.
     * @param {number} x @param {number} y @param {number} z
     * @param {number} [reach=8]
     * @returns {{ edge: number, above: number } | null}
     */
    WaterDistance(x, y, z, reach = 8) {
        if (!this.pool) return null;
        const m = this.transform?.GetMatrix ? this.transform.GetMatrix(this.#matrix) : Mat4.create();
        const inverse = Mat4.invert(Mat4.create(), m);
        if (!inverse) return null;
        const lx = inverse[0] * x + inverse[4] * y + inverse[8] * z + inverse[12];
        const ly = inverse[1] * x + inverse[5] * y + inverse[9] * z + inverse[13];
        const lz = inverse[2] * x + inverse[6] * y + inverse[10] * z + inverse[14];
        const s = this.settings, ex = Math.abs(lx) - (s.width / 2 + s.poolRadius), ez = Math.abs(lz - this.throw) - s.poolRadius;
        const edge = ex > 0 && ez > 0 ? Math.hypot(ex, ez) : Math.max(ex, ez);
        return edge <= reach ? { edge, above: ly - (-s.height + s.poolLevel) } : null;
    }
}
