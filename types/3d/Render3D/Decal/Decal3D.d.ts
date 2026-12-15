/**
 * The fades of a decal at a point (CPU twin of the GLSL): angle (cosine of the surface normal to
 * the projection axis against `angleFade` in degrees), edges (X and Z) and depth (Y).
 * @param {number} facing - cos(angle between the surface normal and the box's +Y).
 * @param {ArrayLike<number>} local - Box coordinates (−0.5..0.5).
 * @param {ArrayLike<number>} angleFade - [start, end] degrees.
 * @param {number} edgeFade
 * @param {number} depthFade
 * @returns {number} 0..1
 */
export function DecalFade(facing: number, local: ArrayLike<number>, angleFade: ArrayLike<number>, edgeFade: number, depthFade: number): number;
/**
 * `angleFade` (degrees) as the cosines the shader compares with: [cos(start), cos(end)], start
 * kept below end (a hard cut 0.5° wide when they are equal).
 * @param {ArrayLike<number>} angleFade
 * @returns {[number, number]}
 */
export function DecalAngleCosines(angleFade: ArrayLike<number>): [number, number];
/**
 * The decal layers a mesh receives (bits; 0 = none): its `decalLayers` when it is an integer,
 * otherwise "auto": none for skinned meshes, FoliageMaterial, WaterMaterial, transparent, unlit,
 * celestial and ShaderMaterial surfaces, layer 1 for the other (opaque, lit) meshes.
 * @param {{decalLayers?: number|null, skin?: any, material?: any}} mesh
 * @returns {number}
 */
export function DecalLayersOf(mesh: {
    decalLayers?: number | null;
    skin?: any;
    material?: any;
}): number;
/**
 * The decals of a list that a frame draws: enabled, with some coverage and a layer, sorted by
 * `order` (stable: then the order they were added).
 * @param {readonly Decal3D[]} decals
 * @param {Decal3D[]} [out]
 * @returns {Decal3D[]}
 */
export function SortDecals(decals: readonly Decal3D[], out?: Decal3D[]): Decal3D[];
/**
 * Projected box decals (AAA-06, opt-in): puddles, wet patches, cracks, graffiti, road markings.
 * Add one to a scene like a light (`scene.Add(decal)`, kept in `scene.decals`); a scene without
 * decals draws exactly as before (no pass, program, target or GL call changes).
 *
 * - **Box**: the decal's `transform` (position, rotation, scale of its node) times `size` (width,
 *   projection depth, length). The decal projects along the box's local −Y (straight down when the
 *   node is not rotated): u runs along local +X, v along local −Z (the texture's top towards +Z
 *   seen from above is its bottom row, i.e. the image reads normally from above when the camera
 *   looks towards −Z).
 * - **How it is drawn** (WebGL3DRenderer, a "decal buffer" before the colour pass, as UE4's DBuffer
 *   decals): a full-resolution pre-pass draws the receiving opaque meshes' depth, geometric normal
 *   and decal layers; every visible decal box is then rasterized (back faces, no depth test), each
 *   pixel reconstructs its world position from that depth, keeps the points inside the box and
 *   blends albedo, normal and roughness / metallic / emissive into three RGBA8 layers. The opaque
 *   lit programs of the receiving meshes (GF_DECALS) read them at their pixel before lighting, so
 *   decals are lit, shadowed, reflected (IBL, probes, SSR) and tone mapped like the surface, in LDR
 *   and HDR, and follow the TAA jitter (the pre-pass draws with the jittered projection).
 * - **Masking**: a mesh receives the decals whose `layerMask` shares a bit with its `decalLayers`
 *   (Mesh option; default "auto": 1 for static lit meshes, 0, i.e. none, for skinned meshes,
 *   foliage, water and transparent materials). Put moving props on another bit, or 0.
 * - **Fades**: coverage = albedo alpha × colour alpha × `opacity` × angle fade (the surface normal
 *   against the projection axis: full up to `angleFade[0]` degrees, none from `angleFade[1]`, so a
 *   decal across an edge does not stretch down the side) × edge fade (`edgeFade`, the share of the
 *   box's half-width / half-length over which it fades at the side faces) × depth fade
 *   (`depthFade`, the same along the projection axis).
 * - **Channels**: `albedoBlend`, `normalBlend` and `surfaceBlend` scale the coverage of each.
 *   With a `normalMap` the decal's tangent-space normal (oriented on the box's axes, bent onto the
 *   surface) replaces the surface's; without one `flatten` pulls the surface's own normal (normal
 *   maps) towards its geometric normal (puddles, fresh paint). The surface channel sets roughness
 *   (`roughness` × ORM green), metallic (`metallic` × ORM blue) and an emissive glow (`emissive` ×
 *   the decal's albedo; HDR above 1).
 * - **Order**: decals blend in ascending `order`, then in the order they were added.
 * - **Atlases**: `uvOffset` / `uvScale` select a tile of the maps (several decals share one texture).
 *
 * WebGL only (the WebGPU backend has no decals yet).
 */
/** The node component a scene node declares a decal with (`node.components.Decal`). */
export const DECAL_COMPONENT: "Decal";
/** The bits of `layerMask` / `Mesh.decalLayers` (8 layers). */
export const DECAL_LAYER_BITS: 8;
/** The emissive range stored in the decal buffer (an 8-bit channel: `emissive` / 16). */
export const DECAL_EMISSIVE_RANGE: 16;
/**
 * The `Decal` component's fields in the `SceneComponents` format (an editor's inspector); the box's
 * position, rotation and scale are its node's world transform.
 */
export const DECAL_FIELDS: readonly any[];
/** @typedef {import("../Texture/Texture.js").Texture|WebGLTexture|null} DecalTexture */
/**
 * A projected box decal (see the module comment).
 *
 * @example
 * const puddle = scene.Add(new Decal3D({ position: [2, 0, -3], size: [3, 0.6, 2], albedoMap: mask,
 *     color: [0.2, 0.22, 0.25, 1], albedoBlend: 0.6, flatten: 1, roughness: 0.04 }));
 */
export class Decal3D {
    /** The `Decal` component's schema (CAN-02): DECAL_FIELDS. */
    static schema: Readonly<{
        label: "Decal";
        fields: readonly any[];
    }>;
    /** The `Decal` component's fields (an editor's inspector). */
    static Fields(): readonly any[];
    /**
     * A `Decal` component's values over the schema defaults (numbers clamped).
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any>}
     */
    static Resolve(values?: Record<string, any>): Record<string, any>;
    /**
     * @param {Object} [options]
     * @param {Transform3D} [options.transform] - The box's transform (a node's, to follow it); else built from position / rotation / scale / matrix.
     * @param {number[]} [options.position=[0, 0, 0]]
     * @param {number[]} [options.rotation=[0, 0, 0]] - Euler radians (as Transform3D).
     * @param {number[]} [options.scale=[1, 1, 1]]
     * @param {ArrayLike<number>|null} [options.matrix=null] - World matrix (wins over position / rotation / scale).
     * @param {number[]} [options.size=[1, 0.5, 1]] - Box width (X), projection depth (Y), length (Z).
     * @param {DecalTexture} [options.albedoMap=null]
     * @param {DecalTexture} [options.normalMap=null]
     * @param {DecalTexture} [options.ormMap=null]
     * @param {number[]} [options.color=[1, 1, 1, 1]]
     * @param {number} [options.opacity=1]
     * @param {number} [options.albedoBlend=1]
     * @param {number} [options.normalBlend=1]
     * @param {number} [options.flatten=0]
     * @param {number} [options.surfaceBlend=1]
     * @param {number} [options.normalScale=1]
     * @param {number} [options.roughness=0.6]
     * @param {number} [options.metallic=0]
     * @param {number} [options.emissive=0]
     * @param {number[]} [options.angleFade=[40, 60]] - Degrees.
     * @param {number} [options.edgeFade=0]
     * @param {number} [options.depthFade=0.25]
     * @param {number} [options.order=0]
     * @param {number} [options.layerMask=1]
     * @param {number[]} [options.uvOffset=[0, 0]]
     * @param {number[]} [options.uvScale=[1, 1]]
     * @param {boolean} [options.enabled=true]
     * @param {string} [options.name]
     */
    constructor({ transform, position, rotation, scale, matrix, size, albedoMap, normalMap, ormMap, color, opacity, albedoBlend, normalBlend, flatten, surfaceBlend, normalScale, roughness, metallic, emissive, angleFade, edgeFade, depthFade, order, layerMask, uvOffset, uvScale, enabled, name }?: {
        transform?: Transform3D;
        position?: number[];
        rotation?: number[];
        scale?: number[];
        matrix?: ArrayLike<number> | null;
        size?: number[];
        albedoMap?: DecalTexture;
        normalMap?: DecalTexture;
        ormMap?: DecalTexture;
        color?: number[];
        opacity?: number;
        albedoBlend?: number;
        normalBlend?: number;
        flatten?: number;
        surfaceBlend?: number;
        normalScale?: number;
        roughness?: number;
        metallic?: number;
        emissive?: number;
        angleFade?: number[];
        edgeFade?: number;
        depthFade?: number;
        order?: number;
        layerMask?: number;
        uvOffset?: number[];
        uvScale?: number[];
        enabled?: boolean;
        name?: string;
    });
    /** @readonly @type {true} */
    readonly isDecal3D: true;
    name: string;
    enabled: boolean;
    transform: Transform3D;
    size: number[];
    /** @type {DecalTexture} */
    albedoMap: DecalTexture;
    /** @type {DecalTexture} */
    normalMap: DecalTexture;
    /** @type {DecalTexture} */
    ormMap: DecalTexture;
    color: number[];
    opacity: number;
    albedoBlend: number;
    normalBlend: number;
    flatten: number;
    surfaceBlend: number;
    normalScale: number;
    roughness: number;
    metallic: number;
    emissive: number;
    angleFade: number[];
    edgeFade: number;
    depthFade: number;
    order: number;
    layerMask: number;
    uvOffset: number[];
    uvScale: number[];
    /**
     * The box matrix: unit cube [−0.5, 0.5]³ → world (the transform times `size`).
     * @param {Float32Array} [out]
     * @returns {Float32Array}
     */
    BoxMatrix(out?: Float32Array): Float32Array;
    /**
     * The world bounding sphere of the box ([x, y, z, radius]).
     * @param {number[]} [out]
     * @returns {number[]}
     */
    Sphere(out?: number[]): number[];
    /**
     * The decal at a world point on a surface with normal `normal` (CPU twin of the decal pass):
     * the box coordinates, the atlas UV and the coverage from the fades (the maps' alpha, colour
     * alpha and opacity not included). Null outside the box.
     * @param {ArrayLike<number>} point
     * @param {ArrayLike<number>} normal - Unit surface normal (world).
     * @returns {{local: number[], uv: number[], fade: number}|null}
     */
    Sample(point: ArrayLike<number>, normal: ArrayLike<number>): {
        local: number[];
        uv: number[];
        fade: number;
    } | null;
}
export type DecalTexture = import("../Texture/Texture.js").Texture | WebGLTexture | null;
import { Transform3D } from "../Core/Transform3D.js";
