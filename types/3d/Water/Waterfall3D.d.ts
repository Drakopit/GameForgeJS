/** The scene node type of a waterfall (`SceneNodeTypes`). */
export const WATERFALL_NODE_TYPE: "Waterfall3D";
/** The component on that node that holds its settings (`node.components.Waterfall`). */
export const WATERFALL_COMPONENT: "Waterfall";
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
    static schema: Readonly<{
        label: "Waterfall";
        fields: readonly any[];
    }>;
    /** The `Waterfall` component's fields (an editor's inspector). */
    static Fields(): readonly any[];
    /** A `Waterfall` component's values over the schema defaults (numbers clamped). @param {Record<string, any>} [values] */
    static Resolve(values?: Record<string, any>): any;
    /**
     * @param {Record<string, any> & { transform?: Transform3D, name?: string }} [options] - `Waterfall` component
     *   values plus the node transform and a name.
     */
    constructor({ transform, name, ...values }?: Record<string, any> & {
        transform?: Transform3D;
        name?: string;
    });
    name: string;
    transform: Transform3D;
    settings: any;
    sheetMaterial: WaterMaterial;
    poolMaterial: WaterMaterial;
    /** Seconds from the lip to the pool. */
    fallTime: number;
    /** How far out (node +z) the water lands. */
    throw: number;
    /** Speed of the water where it lands (m/s). */
    impactSpeed: number;
    sheet: Mesh;
    pool: Mesh;
    /** Everything the node draws: the sheet and the pool. */
    meshes: Mesh[];
    /**
     * `ParticleEmitter` values of the mist at the impact (`Level3D` emits them when `mist` > 0):
     * soft (G17) billboards rising slowly over the lip's width.
     */
    mistSettings: Readonly<{
        rate: number;
        maxParticles: 400;
        lifetime: number[];
        speed: number[];
        direction: number[];
        spread: 70;
        gravity: number[];
        shape: "box";
        shapeSize: number[];
        colorOverLife: (number | any[])[][];
        sizeOverLife: number[][];
        blend: "alpha";
        sprite: "soft";
        soft: 0.8;
        emissive: 1;
    }>;
    /** The spray hook: where the water lands (world), how fast, and the mist's rate at `mist` 1 (read each frame). */
    spray: Readonly<{
        readonly position: number[];
        readonly speed: number;
        readonly rate: number;
    }>;
    /** The impact point in world space (follows the node). @returns {number[]} */
    get impact(): number[];
    /**
     * The water near a world point for a terrain's wet band: the pool's disc (edge distance and
     * height above its level); null beyond `reach` or without a pool.
     * @param {number} x @param {number} y @param {number} z
     * @param {number} [reach=8]
     * @returns {{ edge: number, above: number } | null}
     */
    WaterDistance(x: number, y: number, z: number, reach?: number): {
        edge: number;
        above: number;
    } | null;
    #private;
}
import { Transform3D } from "../Render3D/Core/Transform3D.js";
import { WaterMaterial } from "../Render3D/Material/WaterMaterial.js";
import { Mesh } from "../Render3D/Mesh/Mesh.js";
