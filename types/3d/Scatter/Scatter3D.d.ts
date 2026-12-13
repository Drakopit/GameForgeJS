/** The scene node type of a scatter layer (`SceneNodeTypes`). */
export const SCATTER_NODE_TYPE: "Scatter3D";
/** The component on that node that holds the layer's settings (`node.components.Scatter`). */
export const SCATTER_COMPONENT: "Scatter";
/**
 * Float32 values per packed instance: `x, y, z, yaw, scale, upX, upZ, variant` (scatter-node
 * space; `up` is the unit up axis of the instance, its y = sqrt(1 - upX² - upZ²)).
 */
export const SCATTER_STRIDE: 8;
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
    static schema: Readonly<{
        label: "Scatter";
        fields: readonly any[];
    }>;
    /** A `Scatter` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * Packed instances from what `GetData` gives (an `ArrayBuffer` of Float32 little-endian
     * values), a base64 string of those bytes, a `Float32Array` or a plain array of numbers.
     * @param {ArrayBuffer|Float32Array|string|ArrayLike<number>|null} source
     * @returns {Float32Array} A copy, `count * SCATTER_STRIDE` values.
     */
    static Instances(source: ArrayBuffer | Float32Array | string | ArrayLike<number> | null): Float32Array;
    /**
     * The sidecar bytes of packed instances: Float32 little-endian on every platform (what a
     * brush writes; `Instances` reads it back).
     * @param {ArrayLike<number>} data
     * @returns {ArrayBuffer}
     */
    static Encode(data: ArrayLike<number>): ArrayBuffer;
    /** Base64 of the sidecar bytes (the `inline` form of a small layer). @param {ArrayLike<number>} data */
    static EncodeBase64(data: ArrayLike<number>): string;
    /**
     * A 32-bit FNV-1a hash of the sidecar bytes of packed instances, as 8 hex digits (the same
     * instances give the same hash on every platform).
     * @param {ArrayLike<number>} data
     */
    static Hash(data: ArrayLike<number>): string;
    /**
     * The matrix of packed instance `index` in the node's space (column-major): translate, then
     * the up axis tilt, then `yaw` about it, then the uniform scale.
     * @param {ArrayLike<number>} data
     * @param {number} index
     * @param {Float32Array} [out]
     */
    static InstanceMatrix(data: ArrayLike<number>, index: number, out?: Float32Array): Float32Array;
    /**
     * Whether node-space (x, z) falls in one of the `exclude[]` areas (malformed entries are ignored).
     * @param {number} x
     * @param {number} z
     * @param {ScatterExclusion[]} [exclude]
     */
    static Excluded(x: number, z: number, exclude?: ScatterExclusion[]): boolean;
    /** x and z of an exclusion point (`[x, z]` or `[x, y, z]`). */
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
    constructor({ instances, variants, transform, name, ...values }?: {
        instances?: any;
        variants?: (ScatterVariant | null)[];
        transform?: Transform3D;
        name?: string;
        wind?: boolean | any | null;
        alphaTest?: number;
        castShadow?: boolean;
        receiveShadow?: boolean;
        exclude?: ScatterExclusion[];
    });
    name: string;
    transform: Transform3D;
    exclude: any;
    /** @type {{ variant: number, part: number, mesh: InstancedMesh, matrix: Float32Array }[]} */
    parts: {
        variant: number;
        part: number;
        mesh: InstancedMesh;
        matrix: Float32Array;
    }[];
    /** One InstancedMesh per variant part, in variant order (a draw call each while it has instances). */
    meshes: InstancedMesh[];
    /** @type {Float32Array} The packed instances (the whole sidecar, excluded ones included). */
    data: Float32Array;
    /** Instances drawn (in range of a variant and outside `exclude[]`). */
    drawn: number;
    /** Packed instances in the layer (drawn or not). */
    get count(): number;
    /**
     * Replaces the instances (a brush stroke) and refills every mesh: matrices in place, one
     * upload per mesh on the next draw.
     * @param {any} instances - See `Instances`.
     * @returns {number} Instances drawn.
     */
    SetInstances(instances: any): number;
}
export type ScatterPart = {
    /**
     * - The part's Geometry3D.
     */
    geometry: any;
    /**
     * - Its material (shared by every instance of the part).
     */
    material: any;
    /**
     * - Part matrix in the variant's own space (identity when left out).
     */
    matrix?: ArrayLike<number>;
    castShadow?: boolean;
};
export type ScatterVariant = {
    /**
     * - What one instance of the variant draws.
     */
    parts: ScatterPart[];
};
/**
 * An area no instance is drawn in, in the scatter node's space (x, z; `[x, y, z]` points read
 * x and z): inside a polygon (even-odd), or closer than `width / 2` to a polyline.
 */
export type ScatterExclusion = {
    polygon: number[][];
} | {
    path: number[][];
    width: number;
};
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { InstancedMesh } from "../Render3D/Mesh/InstancedMesh.js";
