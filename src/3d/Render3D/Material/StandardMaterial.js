import { Color } from "../Core/Color.js";
import { Material } from "./Material.js";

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
 *
 * The three options are opt-in program variants: a material without them draws exactly as before.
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
        emissiveColor = [0, 0, 0],
        receiveShadow = true,
        transparent = false,
        vertexColors = false,
        alphaTest = 0,
        wind = null,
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
        this.emissiveColor = Color.ToArray3(emissiveColor, [0, 0, 0]);
        this.receiveShadow = receiveShadow;
        this.vertexColors = Boolean(vertexColors);
        this.alphaTest = alphaTest;
        this.wind = wind;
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
