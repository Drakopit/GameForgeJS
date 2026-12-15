/** The component of a `Terrain3D` node that grows grass on it (`node.components.Grass`). */
export const GRASS_COMPONENT: "Grass";
/** Spheres the blades bend away from at most (the first ones of `interactors`). */
export const GRASS_MAX_INTERACTORS: 4;
/**
 * Mass grass over a `Terrain3D` (AAA-04): chunked instanced blades (the `Grass` component of a
 * Terrain3D node). Each chunk is one `InstancedMesh` of a `FoliageMaterial` drawn with the GF_GRASS
 * variant, so it is culled against every pass's frustum by its bounds (per-chunk culling), lit,
 * shadowed, fogged and occluded (G7) like any mesh, and moves in the scene's wind.
 *
 * ```json
 * { "id": "meadow", "type": "Terrain3D", "components": {
 *     "Terrain": { "size": [128, 128], "splat": "meadow_splat" },
 *     "Grass": { "density": 80, "layer": 0, "height": [0.3, 0.6], "interactors": [{ "node": "player", "radius": 0.6 }] } } }
 * ```
 *
 * - **Placement**: a jittered grid of `density` blades per square metre (terrain space), kept
 *   where the terrain's splat `layer` (−1: everywhere) times the optional `mask` (a grayscale
 *   `data` PNG over the terrain) allows, outside `exclude[]` (the Scatter3D areas: roads, paths).
 *   Each blade gets a random height, width, facing, lean and a rank; the colour of the terrain
 *   under it (its splat layers' colours; a textured layer's colour times its texture's average,
 *   re-read when the texture loads or changes) is blended in at the root.
 * - **Distance LOD**, CPU per chunk + GPU per blade: beyond `lodDistance` the kept density falls as
 *   (lodDistance / d)²; the blades of a chunk are sorted by rank, so a chunk draws only the first
 *   ones its nearest point can need, and in the vertex stage a blade past the density at its own
 *   distance shrinks away (no popping) while the kept ones widen to keep the coverage (up to
 *   `maxWiden`, and never thinner than a pixel). From `fadeStart` to `fadeEnd` the grass fades out
 *   as a dither over the blades: the kept density goes on down to 0 by rank (each blade's rank is
 *   its threshold), so there is no per-pixel pattern to crawl when the camera moves. Chunks beyond
 *   `detailDistance` draw a one-triangle blade.
 * - **Colour**: `color` at the root to `tipColor` at the tip, a per-blade `colorVariation`, the
 *   terrain colour over the bottom `rootBlend` of the blade; the shading normal leans to world up by
 *   `normalUp` (soft, ground-like light at a distance).
 * - **Interaction**: blades bend away from up to `GRASS_MAX_INTERACTORS` spheres (`interactors`).
 *
 * The renderer calls `Select` once per frame for the main camera (see `stats`).
 *
 * @example
 * const grass = new Grass3D({ terrain, density: 80, interactors: [{ transform: player.transform, radius: 0.6 }] });
 * for (const mesh of grass.meshes) scene.Add(mesh);
 */
export class Grass3D {
    /** The `Grass` component's fields, in the `SceneComponents` format (an editor's inspector). */
    static schema: Readonly<{
        label: "Grass";
        fields: readonly any[];
    }>;
    /** A `Grass` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * The shared blade geometry with `segments` rows (1: a single triangle).
     * @param {number} segments
     * @returns {Geometry3D}
     */
    static Blade(segments: number): Geometry3D;
    /**
     * @param {Object} options - `Grass` component values, plus:
     * @param {Terrain3D} options.terrain - The terrain the grass grows on (its transform places the chunks).
     * @param {any} [options.maskData] - The decoded `mask` PNG (`GetData`), or null.
     * @param {GrassInteractor[]} [options.interactors]
     * @param {string} [options.name]
     */
    constructor({ terrain, maskData, name, ...values }: {
        terrain: Terrain3D;
        maskData?: any;
        interactors?: GrassInteractor[];
        name?: string;
    });
    name: string;
    terrain: Terrain3D;
    transform: Transform3D;
    settings: any;
    /** The blades' material (a FoliageMaterial, height 1: the blade geometry is 1 high). */
    material: FoliageMaterial;
    /** uGrassLod: thinning distance, fade start, fade end, widest blade. */
    lodUniform: Float32Array<ArrayBuffer>;
    /** uGrassStyle: colour variation, narrowest blade (pixels). */
    styleUniform: Float32Array<ArrayBuffer>;
    /** uGrassTip: tip colour, root blend. */
    tipUniform: Float32Array<ArrayBuffer>;
    normalUp: any;
    /** @type {GrassInteractor[]} */
    interactors: GrassInteractor[];
    /** The renderer frame that last selected (once per frame). */
    frame: number;
    /**
     * The last `Select`: chunks within the fade distance and their blade counts (before frustum
     * culling, which the renderer does per chunk, and before the per-blade thinning).
     */
    stats: {
        chunks: number;
        blades: number;
    };
    fine: Geometry3D;
    coarse: Geometry3D;
    /** @type {GrassChunk[]} One InstancedMesh per chunk with blades. */
    meshes: GrassChunk[];
    /** Blades placed. */
    count: number;
    /**
     * Replaces the interaction spheres (the first `GRASS_MAX_INTERACTORS` with a radius are used).
     * @param {GrassInteractor[]} list
     */
    SetInteractors(list: GrassInteractor[]): this;
    /**
     * The uGrassInteract uniform (world centre and radius per sphere; radius 0 = unused), filled
     * once per renderer frame.
     * @param {Float32Array} out
     * @param {number} [frame]
     */
    InteractUniforms(out: Float32Array, frame?: number): Float32Array<ArrayBufferLike>;
    /**
     * The colour of each splat layer as the terrain draws it, flat (rgb per layer): its `color`,
     * times the average of its albedo texture once that can be read (a textured layer's `color` is
     * only a tint). The texels are averaged as the terrain samples them: decoded from sRGB for an
     * sRGB texture or a layered material (GF_TERRAIN_LAYERS decodes every albedo), as stored
     * otherwise. Layers without a texture give their `color` as it is.
     * @returns {number[]}
     */
    LayerColors(): number[];
    /**
     * Re-tints the blades' roots when the terrain's layer colours changed (a layer texture loaded
     * or was replaced, another material): the renderer calls it with `Select`. Returns whether
     * anything changed (then every chunk re-uploads its colours once).
     * @returns {boolean}
     */
    RefreshRootColors(): boolean;
    /**
     * Picks each chunk's blade count and detail for a camera (the renderer calls it once per
     * frame, before culling): a chunk beyond `fadeEnd` draws nothing; otherwise the blades whose
     * rank is below the density at its nearest point; beyond `detailDistance` (± 10%) the
     * one-triangle blade.
     * @param {{ position: ArrayLike<number> }} camera
     */
    Select(camera: {
        position: ArrayLike<number>;
    }): this;
    #private;
}
/**
 * A sphere the blades bend away from: a fixed world `position`, or a `transform` (a Transform3D,
 * read every frame; the manifest resolves `node` ids to their node's transform), and a `radius`.
 */
export type GrassInteractor = {
    position?: number[];
    transform?: Transform3D | null;
    node?: string;
    radius?: number;
};
import type { Terrain3D } from "../Terrain/Terrain3D.js";
import type { Transform3D } from "../Render3D/Core/Transform3D.js";
import { FoliageMaterial } from "../Render3D/Material/FoliageMaterial.js";
import { Geometry3D } from "../Render3D/Mesh/Geometry3D.js";
/** One chunk of blades: an InstancedMesh drawn with the first `count` of its blades (sorted by rank). */
declare class GrassChunk extends InstancedMesh {
    /** @param {any} options */
    constructor(options: any);
    /** @type {Grass3D|null} The field that selects this chunk's count and detail each frame (the renderer calls it). */
    grass: Grass3D | null;
    /** The blades' ranks, ascending: blade i is drawn while the density at the chunk is above ranks[i]. */
    ranks: Float32Array<ArrayBuffer>;
    /** Mesh-space AABB of every blade, grown by how far wind, interaction and LOD can move them. */
    fixedBounds: {
        x: number;
        y: number;
        z: number;
        ex: number;
        ey: number;
        ez: number;
    };
    /** World bounding sphere of the chunk (x, y, z, r), refreshed by `Select`. */
    sphere: Float64Array<ArrayBuffer>;
    /** Whether the chunk draws the coarse blade (hysteresis state). */
    coarse: boolean;
    /** The bounds of all the blades, whatever `count` this frame draws (count changes do not re-upload). */
    GetLocalBounds(): {
        x: number;
        y: number;
        z: number;
        ex: number;
        ey: number;
        ez: number;
    };
}
import { InstancedMesh } from "../Render3D/Mesh/InstancedMesh.js";
export {};
