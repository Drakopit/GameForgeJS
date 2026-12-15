// @ts-check
import { Mat4 } from "../../../core/Math/Mat4.js";
import { SceneComponents } from "../../../core/Scene/SceneComponents.js";
import { Transform3D } from "../Core/Transform3D.js";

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
export const DECAL_COMPONENT = "Decal";
/** The bits of `layerMask` / `Mesh.decalLayers` (8 layers). */
export const DECAL_LAYER_BITS = 8;
/** The emissive range stored in the decal buffer (an 8-bit channel: `emissive` / 16). */
export const DECAL_EMISSIVE_RANGE = 16;

const field = spec => Object.freeze({ ...spec, ...(Array.isArray(spec.default) ? { default: Object.freeze(structuredClone(spec.default)) } : {}) });

/**
 * The `Decal` component's fields in the `SceneComponents` format (an editor's inspector); the box's
 * position, rotation and scale are its node's world transform.
 */
export const DECAL_FIELDS = Object.freeze([
    field({ key: "enabled", type: "boolean", default: true, description: "Draw the decal (false keeps it for later)." }),
    field({ key: "size", type: "vec3", min: 0.001, step: 0.05, default: [1, 0.5, 1], unit: "m", description: "Projection box: width (X), projection depth (Y) and length (Z), times the node's scale. It projects along the node's −Y." }),
    field({ key: "albedoMap", type: "image", slot: true, colorSpace: "srgb", default: "", description: "Colour texture; its alpha is the decal's mask for every channel." }),
    field({ key: "normalMap", type: "image", slot: true, colorSpace: "linear", default: "", description: "Tangent-space normal map (linear; green = up the texture)." }),
    field({ key: "ormMap", type: "image", slot: true, colorSpace: "linear", default: "", description: "Packed map: roughness (G) and metallic (B), multiplying roughness and metallic (linear; R unused)." }),
    field({ key: "color", type: "color", alpha: true, default: [1, 1, 1, 1], description: "Tint (linear RGBA) multiplied with the albedo map; alpha scales the coverage." }),
    field({ key: "opacity", type: "range", min: 0, max: 1, step: 0.01, default: 1, description: "Overall coverage." }),
    field({ key: "albedoBlend", type: "range", min: 0, max: 1, step: 0.01, default: 1, description: "How much the decal replaces the surface colour (0: keeps it, e.g. a wet patch)." }),
    field({ key: "normalBlend", type: "range", min: 0, max: 1, step: 0.01, default: 1, description: "How much the decal's normal map replaces the surface normal." }),
    field({ key: "flatten", type: "range", min: 0, max: 1, step: 0.01, default: 0, description: "Without a normal map: pulls the surface's own normal (its normal map) towards its geometric normal (puddles, fresh paint)." }),
    field({ key: "surfaceBlend", type: "range", min: 0, max: 1, step: 0.01, default: 1, description: "How much the decal sets roughness, metallic and emissive." }),
    field({ key: "normalScale", type: "number", min: 0, max: 4, step: 0.05, default: 1, description: "Strength of the normal map." }),
    field({ key: "roughness", type: "range", min: 0, max: 1, step: 0.01, default: 0.6, description: "Roughness of the decal (times the ORM map's green)." }),
    field({ key: "metallic", type: "range", min: 0, max: 1, step: 0.01, default: 0, description: "Metallic of the decal (times the ORM map's blue)." }),
    field({ key: "emissive", type: "number", min: 0, max: DECAL_EMISSIVE_RANGE, step: 0.1, default: 0, description: "Glow: the decal's colour times this, added to the lit colour (above 1 is HDR and feeds bloom)." }),
    field({ key: "angleFade", type: "vec2", min: 0, max: 90, step: 1, default: [40, 60], unit: "°", description: "Surface angle to the projection axis: full coverage up to the first, none from the second (no stretching down the sides)." }),
    field({ key: "edgeFade", type: "range", min: 0, max: 1, step: 0.01, default: 0, description: "Share of the box's half-width / half-length over which the decal fades out at its side faces." }),
    field({ key: "depthFade", type: "range", min: 0, max: 1, step: 0.01, default: 0.25, description: "Share of the box's half-depth over which the decal fades out towards its top and bottom faces." }),
    field({ key: "order", type: "number", min: -1000, max: 1000, step: 1, default: 0, description: "Blend order: higher draws over lower (then the order they were added)." }),
    field({ key: "layerMask", type: "number", min: 0, max: 255, step: 1, default: 1, description: "Decal layers (bits) it projects onto: meshes whose decalLayers share a bit receive it (default 1: static lit meshes)." }),
    field({ key: "uvOffset", type: "vec2", step: 0.01, default: [0, 0], description: "Atlas tile: offset of the decal's UV in its maps." }),
    field({ key: "uvScale", type: "vec2", step: 0.01, default: [1, 1], description: "Atlas tile: size of the decal's UV in its maps." }),
]);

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
    static schema = Object.freeze({ label: "Decal", fields: DECAL_FIELDS });

    /** The `Decal` component's fields (an editor's inspector). */
    static Fields() {
        return DECAL_FIELDS;
    }

    /**
     * A `Decal` component's values over the schema defaults (numbers clamped).
     * @param {Record<string, any>} [values]
     * @returns {Record<string, any>}
     */
    static Resolve(values = {}) {
        const resolved = SceneComponents.ResolveFields(DECAL_FIELDS, values);
        resolved.order = Math.round(resolved.order);
        resolved.layerMask = Math.round(resolved.layerMask) & 255;
        return resolved;
    }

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
    constructor({ transform = undefined, position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1], matrix = null, size = [1, 0.5, 1],
        albedoMap = null, normalMap = null, ormMap = null, color = [1, 1, 1, 1], opacity = 1, albedoBlend = 1, normalBlend = 1, flatten = 0,
        surfaceBlend = 1, normalScale = 1, roughness = 0.6, metallic = 0, emissive = 0, angleFade = [40, 60], edgeFade = 0, depthFade = 0.25,
        order = 0, layerMask = 1, uvOffset = [0, 0], uvScale = [1, 1], enabled = true, name = "" } = {}) {
        if (!(Array.isArray(size) && size.length >= 3 && size.every(value => Number.isFinite(value) && value > 0)))
            throw new RangeError(`Decal3D size must be three positive numbers, got ${JSON.stringify(size)}.`);
        /** @readonly @type {true} */
        this.isDecal3D = true;
        this.name = name;
        this.enabled = enabled;
        this.transform = transform ?? new Transform3D({ position, rotation: { x: rotation[0] ?? 0, y: rotation[1] ?? 0, z: rotation[2] ?? 0 }, scale, matrix: matrix ? Float32Array.from(matrix) : null });
        this.size = [...size];
        /** @type {DecalTexture} */
        this.albedoMap = albedoMap;
        /** @type {DecalTexture} */
        this.normalMap = normalMap;
        /** @type {DecalTexture} */
        this.ormMap = ormMap;
        this.color = [color[0] ?? 1, color[1] ?? 1, color[2] ?? 1, color[3] ?? 1];
        this.opacity = opacity;
        this.albedoBlend = albedoBlend;
        this.normalBlend = normalBlend;
        this.flatten = flatten;
        this.surfaceBlend = surfaceBlend;
        this.normalScale = normalScale;
        this.roughness = roughness;
        this.metallic = metallic;
        this.emissive = emissive;
        this.angleFade = [angleFade[0] ?? 40, angleFade[1] ?? 60];
        this.edgeFade = edgeFade;
        this.depthFade = depthFade;
        this.order = order;
        this.layerMask = layerMask;
        this.uvOffset = [uvOffset[0] ?? 0, uvOffset[1] ?? 0];
        this.uvScale = [uvScale[0] ?? 1, uvScale[1] ?? 1];
    }

    /**
     * The box matrix: unit cube [−0.5, 0.5]³ → world (the transform times `size`).
     * @param {Float32Array} [out]
     * @returns {Float32Array}
     */
    BoxMatrix(out = Mat4.create()) {
        this.transform.GetMatrix(out);
        return Mat4.scale(out, out, this.size);
    }

    /**
     * The world bounding sphere of the box ([x, y, z, radius]).
     * @param {number[]} [out]
     * @returns {number[]}
     */
    Sphere(out = [0, 0, 0, 0]) {
        const m = this.BoxMatrix(scratchMatrix);
        out[0] = m[12]; out[1] = m[13]; out[2] = m[14];
        out[3] = 0.5 * Math.hypot(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10]));
        return out;
    }

    /**
     * The decal at a world point on a surface with normal `normal` (CPU twin of the decal pass):
     * the box coordinates, the atlas UV and the coverage from the fades (the maps' alpha, colour
     * alpha and opacity not included). Null outside the box.
     * @param {ArrayLike<number>} point
     * @param {ArrayLike<number>} normal - Unit surface normal (world).
     * @returns {{local: number[], uv: number[], fade: number}|null}
     */
    Sample(point, normal) {
        const box = this.BoxMatrix(scratchMatrix);
        const inverse = Mat4.invert(scratchInverse, box);
        if (!inverse) return null;
        const local = [0, 1, 2].map(i => inverse[i] * point[0] + inverse[4 + i] * point[1] + inverse[8 + i] * point[2] + inverse[12 + i]);
        if (local.some(value => Math.abs(value) > 0.5)) return null;
        const axis = [box[4], box[5], box[6]], length = Math.hypot(...axis) || 1;
        const facing = (normal[0] * axis[0] + normal[1] * axis[1] + normal[2] * axis[2]) / length;
        const uv = [(local[0] + 0.5) * this.uvScale[0] + this.uvOffset[0], (0.5 - local[2]) * this.uvScale[1] + this.uvOffset[1]];
        return { local, uv, fade: DecalFade(facing, local, this.angleFade, this.edgeFade, this.depthFade) };
    }
}

const scratchMatrix = Mat4.create();
const scratchInverse = Mat4.create();

const smoothstep = (edge0, edge1, x) => {
    if (edge0 === edge1) return x < edge0 ? 0 : 1;
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
};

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
export function DecalFade(facing, local, angleFade, edgeFade, depthFade) {
    const [start, end] = DecalAngleCosines(angleFade);
    let fade = smoothstep(end, start, facing);
    const edge = value => 0.5 - Math.abs(value);
    if (edgeFade > 0) fade *= smoothstep(0, edgeFade * 0.5, edge(local[0])) * smoothstep(0, edgeFade * 0.5, edge(local[2]));
    if (depthFade > 0) fade *= smoothstep(0, depthFade * 0.5, edge(local[1]));
    return fade;
}

/**
 * `angleFade` (degrees) as the cosines the shader compares with: [cos(start), cos(end)], start
 * kept below end (a hard cut 0.5° wide when they are equal).
 * @param {ArrayLike<number>} angleFade
 * @returns {[number, number]}
 */
export function DecalAngleCosines(angleFade) {
    const end = Math.min(90, Math.max(0.5, Number(angleFade[1]) || 0));
    const start = Math.min(end - 0.5, Math.max(0, Number(angleFade[0]) || 0));
    return [Math.cos(start * Math.PI / 180), Math.cos(end * Math.PI / 180)];
}

/**
 * The decal layers a mesh receives (bits; 0 = none): its `decalLayers` when it is an integer,
 * otherwise "auto": none for skinned meshes, FoliageMaterial, WaterMaterial, transparent, unlit,
 * celestial and ShaderMaterial surfaces, layer 1 for the other (opaque, lit) meshes.
 * @param {{decalLayers?: number|null, skin?: any, material?: any}} mesh
 * @returns {number}
 */
export function DecalLayersOf(mesh) {
    const material = mesh?.material ?? {};
    if (material.transparent || material.type === "unlit" || material.type === "celestial" || material.type === "shader"
        || material.isWaterMaterial || material.isFoliageMaterial) return 0;
    if (Number.isInteger(mesh?.decalLayers)) return /** @type {number} */ (mesh.decalLayers) & 255;
    return mesh?.skin ? 0 : 1;
}

/**
 * The decals of a list that a frame draws: enabled, with some coverage and a layer, sorted by
 * `order` (stable: then the order they were added).
 * @param {readonly Decal3D[]} decals
 * @param {Decal3D[]} [out]
 * @returns {Decal3D[]}
 */
export function SortDecals(decals, out = []) {
    out.length = 0;
    for (const decal of decals) {
        if (!decal?.isDecal3D || decal.enabled === false || !(decal.opacity > 0) || !(decal.color[3] > 0) || !(decal.layerMask & 255)) continue;
        if (!(decal.albedoBlend > 0 || decal.surfaceBlend > 0 || (decal.normalMap ? decal.normalBlend > 0 : decal.flatten > 0))) continue;
        out.push(decal);
    }
    // Array.prototype.sort is stable: equal orders keep the order they were added.
    if (out.length > 1) out.sort((a, b) => (a.order || 0) - (b.order || 0));
    return out;
}
