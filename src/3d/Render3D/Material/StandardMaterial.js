import { Color } from "../Core/Color.js";
import { NormalizeInterior } from "./Interior.js";
import { Material } from "./Material.js";
import { BRDF_MODELS } from "../Shader/PbrVariant.js";
/** @import { BrdfModel } from "../Shader/PbrVariant.js" */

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
    constructor({
        name = "StandardMaterial",
        albedoColor = [1, 1, 1, 1],
        albedoMap = null,
        normalMap = null,
        roughnessMap = null,
        aoMap = null,
        ormMap = null,
        heightMap = null,
        emissiveMap = null,
        uvScale = [1, 1],
        normalScale = 1.0,
        heightScale = 0.0,
        roughness = 0.72,
        metallic = 0.0,
        emissiveColor = /** @type {number[]|undefined} */ (undefined),
        receiveShadow = true,
        transparent = false,
        vertexColors = false,
        alphaTest = 0,
        wind = null,
        brdf = /** @type {BrdfModel} */ ("legacy"),
        ormOcclusion = true,
        emissiveIntensity = 1,
        wetness = 0,
        wetResponse = 0,
        puddleMask = null,
        puddleScale = [1, 1],
        puddleRipples = 0,
        puddleRippleScale = 3,
        interior = null,
    } = {}) {
        super({ name, transparent });
        this.type = "standard";
        this.albedoColor = Color.ToArray4(albedoColor);
        this.albedoMap = albedoMap;
        this.normalMap = normalMap;
        this.roughnessMap = roughnessMap;
        this.aoMap = aoMap;
        this.ormMap = ormMap;
        this.heightMap = heightMap;
        this.emissiveMap = emissiveMap;
        this.uvScale = [...uvScale];
        this.normalScale = normalScale;
        this.heightScale = heightScale;
        this.roughness = roughness;
        this.metallic = metallic;
        this.brdf = brdf;
        /** `brdf: "ggx"` only: whether ORM.r is ambient occlusion. */
        this.ormOcclusion = Boolean(ormOcclusion);
        // The ggx model multiplies the emissive map by emissiveColor (glTF): white unless given.
        const emissiveDefault = this.brdf === "ggx" && emissiveMap ? [1, 1, 1] : [0, 0, 0];
        this.emissiveColor = Color.ToArray3(emissiveColor ?? emissiveDefault, emissiveDefault);
        this.receiveShadow = receiveShadow;
        this.vertexColors = Boolean(vertexColors);
        this.alphaTest = alphaTest;
        this.wind = wind;
        if (!Number.isFinite(emissiveIntensity) || emissiveIntensity < 0) throw new RangeError("StandardMaterial emissiveIntensity must be a non-negative number.");
        /** Multiplies `emissiveColor` when uploaded. */
        this.emissiveIntensity = emissiveIntensity;
        if (!Number.isFinite(wetness) || wetness < 0 || wetness > 1) throw new RangeError("StandardMaterial wetness must be a number from 0 to 1.");
        /** 0..1 wet look (`brdf: "ggx"`; SurfaceMaterial applies its own). */
        this.wetness = wetness;
        if (!Number.isFinite(wetResponse) || wetResponse < 0 || wetResponse > 1) throw new RangeError("StandardMaterial wetResponse must be a number from 0 to 1.");
        /** 0..1: how much the scene Environment's `weather.wetness` wets this material. */
        this.wetResponse = wetResponse;
        /** Where puddles form when wet (red channel; `brdf: "ggx"`). */
        this.puddleMask = puddleMask;
        /** Repeats of the puddle mask along U and V. */
        this.puddleScale = [...puddleScale];
        if (!Number.isFinite(puddleRipples) || puddleRipples < 0 || puddleRipples > 1) throw new RangeError("StandardMaterial puddleRipples must be a number from 0 to 1.");
        if (!Number.isFinite(puddleRippleScale) || puddleRippleScale <= 0) throw new RangeError("StandardMaterial puddleRippleScale must be a positive number.");
        /** DEM-02: rain ripples on the puddles, 0..1 (0 = still water). */
        this.puddleRipples = puddleRipples;
        /** DEM-02: raindrop cells per metre of the puddle ripples. */
        this.puddleRippleScale = puddleRippleScale;
        this.interior = interior;
    }

    /**
     * #181: interior mapping settings (null: none), normalized over the defaults; `map` is the room
     * atlas (a Texture, or an image name a scene resolves). See Material/Interior.js.
     * @type {import("./Interior.js").InteriorSettings|null}
     */
    get interior() {
        return this._interior;
    }

    set interior(value) {
        this._interior = NormalizeInterior(value);
    }

    /**
     * Lighting model: `"legacy"` (Lambert + Blinn-Phong, the default) or `"ggx"` (GF_PBR).
     * @type {BrdfModel}
     */
    get brdf() {
        return this._brdf;
    }

    /** @param {BrdfModel} value */
    set brdf(value) {
        const model = value ?? "legacy";
        if (!BRDF_MODELS.includes(model)) throw new RangeError(`StandardMaterial brdf must be one of ${BRDF_MODELS.map(m => `"${m}"`).join(", ")}, got ${JSON.stringify(value)}.`);
        this._brdf = model;
    }

    /** Alpha below which fragments are discarded, 0..1 (0 turns the cut-out off). */
    get alphaTest() {
        return this._alphaTest;
    }

    set alphaTest(value) {
        const number = Number(value ?? 0);
        if (!Number.isFinite(number) || number < 0 || number > 1) throw new RangeError("StandardMaterial alphaTest must be a number from 0 to 1.");
        this._alphaTest = number;
    }

    /**
     * Wind sway, or null for none. The vertex stage bends each vertex along the Environment's wind
     * (`uEnvWind`, on its clock) by `amplitude` world units, ramping in from the object's base (y = 0)
     * to `height` object units, with a `flutter` and a phase taken from the object's position (one
     * InstancedMesh's copies sway out of step). Shadows follow the sway. At environment quality 0 the
     * clock stands still, so the pose is static.
     * @type {{amplitude: number, frequency: number, height: number, flutter: number}|null}
     */
    get wind() {
        return this._wind;
    }

    set wind(value) {
        this._wind = NormalizeWind(value);
    }
}

const WIND_DEFAULTS = Object.freeze({ amplitude: 0.06, frequency: 1.6, height: 1, flutter: 0.01 });

/** `true` / `{ ... }` / null as a frozen wind description (validated), or null. */
export function NormalizeWind(value) {
    if (value === null || value === undefined || value === false) return null;
    if (value === true) return WIND_DEFAULTS;
    if (typeof value !== "object") throw new TypeError("StandardMaterial wind must be true, null or { amplitude, frequency, height, flutter }.");
    const wind = { ...WIND_DEFAULTS };
    for (const key of Object.keys(WIND_DEFAULTS)) {
        if (value[key] === undefined) continue;
        const number = Number(value[key]);
        if (!Number.isFinite(number) || number < 0 || (key === "height" && number === 0)) {
            throw new RangeError(`StandardMaterial wind.${key} must be a ${key === "height" ? "positive" : "non-negative"} number.`);
        }
        wind[key] = number;
    }
    return Object.freeze(wind);
}
