/** `true` / `{ ... }` / null as a frozen wind description (validated), or null. */
export function NormalizeWind(value: any): Readonly<{
    amplitude: 0.06;
    frequency: 1.6;
    height: 1;
    flutter: 0.01;
}>;
/**
 * Lit PBR-style material with color, texture maps and shadow support.
 *
 * @param {Object} [options] - Surface settings.
 * @param {number[]|Color|string} [options.albedoColor] - Base RGBA color.
 * @param {Texture|null} [options.albedoMap=null] - Base color texture.
 * @param {Texture|null} [options.normalMap=null] - Tangent-space normal map.
 * @param {Texture|null} [options.heightMap=null] - Parallax height map.
 * @param {number} [options.roughness=0.72] - Surface roughness.
 * @param {number} [options.metallic=0] - Metallic factor.
 * @param {boolean} [options.receiveShadow=true] - Whether shadows affect this surface.
 * @param {boolean} [options.vertexColors=false] - Multiply the geometry's vertex colours (COLOR_0) in.
 * @param {number} [options.alphaTest=0] - Cut out fragments whose alpha is below this (0 = off), e.g.
 *   0.5 for foliage cards and flowers. Opaque cut-outs need no sorting or blending.
 * @param {boolean|Object|null} [options.wind=null] - Vegetation sway driven by the scene Environment's
 *   wind and clock (`true` for the defaults, or `{ amplitude, frequency, height, flutter }`; see `wind`).
 * @param {"legacy"|"ggx"} [options.brdf="legacy"] - Lighting model. `"ggx"` selects the GF_PBR
 *   program variant: GGX / Smith height-correlated / Schlick microfacet specular, Lambert diffuse
 *   x (1 - metallic), ambient as diffuse irradiance, and glTF map semantics (metallic x ORM.b,
 *   emissiveColor x emissiveMap). See docs/pbr-materials.md.
 * @param {boolean} [options.ormOcclusion=true] - `brdf: "ggx"` only: whether the ORM map's red
 *   channel is ambient occlusion (false for a glTF metallic-roughness map without occlusion).
 * @param {number} [options.emissiveIntensity=1] - Multiplies `emissiveColor` (HDR emissive above 1).
 * @param {number} [options.wetness=0] - `brdf: "ggx"` only: 0..1 wet look, darker albedo and lower
 *   roughness (the GF_WET variant; SurfaceMaterial has its own). 0 draws exactly as before.
 * @param {number} [options.wetResponse=0] - 0..1: how much the scene Environment's `weather.wetness`
 *   wets this material (drawn wetness = max(wetness, wetResponse x weather), see WetSurface.js).
 *   0 ignores the weather.
 * @param {Texture|null} [options.puddleMask=null] - `brdf: "ggx"` only: where puddles form when wet
 *   (red channel, linear, 1 = deepest): the water level rises through the mask with wetness, and
 *   puddles are flat dielectric mirrors (roughness 0) reflecting the image-based light and the
 *   scene's planar reflection. See gf_wet.
 * @param {number[]} [options.puddleScale=[1, 1]] - Repeats of the puddle mask along U and V (its own,
 *   not `uvScale`).
 * @param {number} [options.puddleRipples=0] - DEM-02, `brdf: "ggx"` puddles only: rain falling on
 *   them, 0..1 (rings expanding from raindrops on the standing water; 0 = still water, drawn as before).
 * @param {number} [options.puddleRippleScale=3] - Raindrop cells per metre (smaller rings above).
 * @param {Object|null} [options.interior=null] - #181: rooms seen through the surface (a window pane),
 *   with parallax, from a room atlas: `{ map, cells, roomSize, depth, backWall, intensity,
 *   transmission, seed }` (see Material/Interior.js). The emissive colour × intensity (× an
 *   instance's colour) lights the rooms.
 *
 * These options are opt-in program variants: a material without them draws exactly as before.
 */
export class StandardMaterial extends Material {
    constructor({ name, albedoColor, albedoMap, normalMap, roughnessMap, aoMap, ormMap, heightMap, emissiveMap, uvScale, normalScale, heightScale, roughness, metallic, emissiveColor, receiveShadow, transparent, vertexColors, alphaTest, wind, brdf, ormOcclusion, emissiveIntensity, wetness, wetResponse, puddleMask, puddleScale, puddleRipples, puddleRippleScale, interior, }?: {
        name?: string;
        albedoColor?: number[];
        albedoMap?: any;
        normalMap?: any;
        roughnessMap?: any;
        aoMap?: any;
        ormMap?: any;
        heightMap?: any;
        emissiveMap?: any;
        uvScale?: number[];
        normalScale?: number;
        heightScale?: number;
        roughness?: number;
        metallic?: number;
        emissiveColor?: number[];
        receiveShadow?: boolean;
        transparent?: boolean;
        vertexColors?: boolean;
        alphaTest?: number;
        wind?: any;
        brdf?: BrdfModel;
        ormOcclusion?: boolean;
        emissiveIntensity?: number;
        wetness?: number;
        wetResponse?: number;
        puddleMask?: any;
        puddleScale?: number[];
        puddleRipples?: number;
        puddleRippleScale?: number;
        interior?: any;
    });
    type: string;
    albedoColor: any[];
    albedoMap: any;
    normalMap: any;
    roughnessMap: any;
    aoMap: any;
    ormMap: any;
    heightMap: any;
    emissiveMap: any;
    uvScale: number[];
    normalScale: number;
    heightScale: number;
    roughness: number;
    metallic: number;
    /** @param {BrdfModel} value */
    set brdf(value: BrdfModel);
    /**
     * Lighting model: `"legacy"` (Lambert + Blinn-Phong, the default) or `"ggx"` (GF_PBR).
     * @type {BrdfModel}
     */
    get brdf(): BrdfModel;
    /** `brdf: "ggx"` only: whether ORM.r is ambient occlusion. */
    ormOcclusion: boolean;
    emissiveColor: any[];
    receiveShadow: boolean;
    vertexColors: boolean;
    set alphaTest(value: number);
    /** Alpha below which fragments are discarded, 0..1 (0 turns the cut-out off). */
    get alphaTest(): number;
    set wind(value: {
        amplitude: number;
        frequency: number;
        height: number;
        flutter: number;
    } | null);
    /**
     * Wind sway, or null for none. The vertex stage bends each vertex along the Environment's wind
     * (`uEnvWind`, on its clock) by `amplitude` world units, ramping in from the object's base (y = 0)
     * to `height` object units, with a `flutter` and a phase taken from the object's position (one
     * InstancedMesh's copies sway out of step). Shadows follow the sway. At environment quality 0 the
     * clock stands still, so the pose is static.
     * @type {{amplitude: number, frequency: number, height: number, flutter: number}|null}
     */
    get wind(): {
        amplitude: number;
        frequency: number;
        height: number;
        flutter: number;
    } | null;
    /** Multiplies `emissiveColor` when uploaded. */
    emissiveIntensity: number;
    /** 0..1 wet look (`brdf: "ggx"`; SurfaceMaterial applies its own). */
    wetness: number;
    /** 0..1: how much the scene Environment's `weather.wetness` wets this material. */
    wetResponse: number;
    /** Where puddles form when wet (red channel; `brdf: "ggx"`). */
    puddleMask: any;
    /** Repeats of the puddle mask along U and V. */
    puddleScale: number[];
    /** DEM-02: rain ripples on the puddles, 0..1 (0 = still water). */
    puddleRipples: number;
    /** DEM-02: raindrop cells per metre of the puddle ripples. */
    puddleRippleScale: number;
    set interior(value: import("./Interior.js").InteriorSettings | null);
    /**
     * #181: interior mapping settings (null: none), normalized over the defaults; `map` is the room
     * atlas (a Texture, or an image name a scene resolves). See Material/Interior.js.
     * @type {import("./Interior.js").InteriorSettings|null}
     */
    get interior(): import("./Interior.js").InteriorSettings | null;
    _interior: import("./Interior.js").InteriorSettings;
    _brdf: BrdfModel;
    _alphaTest: any;
    _wind: Readonly<{
        amplitude: 0.06;
        frequency: 1.6;
        height: 1;
        flutter: 0.01;
    }>;
}
import { Material } from "./Material.js";
import type { BrdfModel } from "../Shader/PbrVariant.js";
