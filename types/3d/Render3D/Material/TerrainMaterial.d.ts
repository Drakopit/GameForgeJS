/** The anti-tiling modes of a layered terrain (AAA-05). */
export const TERRAIN_ANTI_TILING: readonly string[];
/** The map kinds of a layer besides its albedo `texture` (AAA-05; linear data). */
export const TERRAIN_LAYER_MAPS: readonly string[];
/**
 * The material of a `Terrain3D` (SC1-07): up to four splat layers blended by the weights the
 * terrain stores in its vertex colours (COLOR_0 RGBA = layers 0-3; normalised, layer 0 when they
 * are all zero). Each layer has a linear `color`, a `roughness`, a `metallic` and an optional
 * albedo `texture` (sRGB) repeated every `tiling` world units along x/z.
 *
 * It is a `brdf: "ggx"` StandardMaterial, so it lights like every PBR material (GGX, IBL when the
 * scene has an EnvironmentLight, shadows, fog); the renderer adds the GF_SPLAT program variant
 * (`SplatVariant.js`) to the base colour, roughness and metallic only.
 *
 * **Layered material (AAA-05, opt-in).** A layer may also carry a PBR set (`layerMaps[i]`: `normal`,
 * `packed` = R ambient occlusion, G roughness, B metallic, A height; or separate `roughness`, `ao`,
 * `height` maps packed by the renderer), `rules` (slope, height, facing and noise bands that
 * combine with the painted weights, see `TerrainLayers.js`), `triplanar` (slope in degrees from
 * which the layer is projected along the three world axes, so cliffs do not stretch) and
 * `normalScale` (of its normal map); the material may set `heightBlend` (the sharpness of the transition between
 * layers by their height maps, 0 = linear weights), `antiTiling: "hex"` (hex-tile stochastic
 * sampling, Mikkelsen 2022, blended by height) with `hexScale`, `detailFade` ([start, end] camera
 * distance over which the detail maps fade to their mean) and `triplanarSharpness`. Any of them
 * makes the material `layered`: the renderer then draws the GF_TERRAIN_LAYERS variant (layer maps
 * in three TEXTURE_2D_ARRAYs: albedo sRGB, normal, packed) instead of GF_SPLAT. Without them the
 * material is exactly the SC1-07 one.
 *
 * @param {Object} [options] - StandardMaterial options, plus:
 * @param {Object[]} [options.layers] - `{ name, color, roughness, metallic, tiling, rules, triplanar, normalScale }` (up to 4).
 * @param {(Object|null)[]} [options.textures] - An albedo Texture (or null) per layer.
 * @param {Object[]} [options.layerMaps] - Per layer `{ normal, packed, roughness, ao, height }` Textures (linear).
 * @param {number} [options.heightBlend=0] - Height-blend sharpness (0: linear weights; 8: a band of 1/8 of the height range).
 * @param {"none"|"hex"} [options.antiTiling="none"]
 * @param {number} [options.hexScale=1] - Hex tiles per map repeat (about).
 * @param {number[]} [options.detailFade=[0, 0]] - Camera distance where the detail starts and ends fading (end 0: off).
 * @param {number} [options.triplanarSharpness=4] - Exponent of the triplanar axis weights.
 * @param {number} [options.anisotropy=1] - Anisotropic filtering of the layer arrays (1: off).
 */
export class TerrainMaterial extends StandardMaterial {
    /** A layer's values over the defaults, checked. */
    static Layer(layer?: {}, map?: any, maps?: any): {
        name: any;
        color: any;
        roughness: any;
        metallic: any;
        tiling: any;
        map: any;
        /** AAA-05: the layer's other maps (Textures or null). */
        maps: Record<string, any>;
        normalScale: any;
        /** AAA-05: slope (degrees) from which the layer is triplanar; null: planar. */
        triplanar: number;
        /** AAA-05: resolved rules or null. */
        rules: import("../../Terrain/TerrainLayers.js").TerrainLayerRules;
        /** AAA-05: the layer asks for the layered variant. */
        layered: boolean;
    };
    constructor({ layers, textures, layerMaps, heightBlend, antiTiling, hexScale, detailFade, triplanarSharpness, anisotropy, name, ...options }?: {
        layers?: Readonly<{
            color: readonly number[];
            roughness: 0.9;
            metallic: 0;
            tiling: 4;
        }>[];
        textures?: any[];
        layerMaps?: any[];
        heightBlend?: number;
        antiTiling?: string;
        hexScale?: number;
        detailFade?: number[];
        triplanarSharpness?: number;
        anisotropy?: number;
        name?: string;
    });
    isTerrainMaterial: boolean;
    /**
     * AAA-10: the wet band along the water (`{ width, height, darken, roughness, breakup }`, set by
     * `Terrain3D.SetWetBand` with the distances on the chunks' geometry); null: none.
     * @type {{ width: number, height: number, darken: number, roughness: number, breakup: number } | null}
     */
    wetBand: {
        width: number;
        height: number;
        darken: number;
        roughness: number;
        breakup: number;
    } | null;
    /** The resolved layers (`map` is the layer's albedo texture or null; `maps` its other maps). */
    splatLayers: {
        name: any;
        color: any;
        roughness: any;
        metallic: any;
        tiling: any;
        map: any;
        /** AAA-05: the layer's other maps (Textures or null). */
        maps: Record<string, any>;
        normalScale: any;
        /** AAA-05: slope (degrees) from which the layer is triplanar; null: planar. */
        triplanar: number;
        /** AAA-05: resolved rules or null. */
        rules: import("../../Terrain/TerrainLayers.js").TerrainLayerRules;
        /** AAA-05: the layer asks for the layered variant. */
        layered: boolean;
    }[];
    /** Per-layer uniforms, packed: rgb + roughness, metallic, tiling (0 = no map). */
    splatColors: Float32Array<ArrayBuffer>;
    splatMetallic: Float32Array<ArrayBuffer>;
    splatTiling: Float32Array<ArrayBuffer>;
    /** AAA-05: height-blend sharpness (0: linear). */
    heightBlend: any;
    /** AAA-05: "none" or "hex". */
    antiTiling: string;
    hexScale: any;
    /** AAA-05: [start, end] camera distance of the detail fade; end 0: off. */
    detailFade: any[];
    triplanarSharpness: any;
    /** AAA-05: anisotropic filtering of the layer arrays (1: off; up to what the GPU allows). */
    layerAnisotropy: any;
    /**
     * AAA-05: true when anything layered is set (rules, maps besides the albedo, triplanar,
     * height blend, anti-tiling, detail fade): the renderer draws GF_TERRAIN_LAYERS.
     */
    layered: boolean;
    /** AAA-05 uniforms (GF_TERRAIN_LAYERS), see TerrainLayerVariant.js; null when not layered. */
    layerUniforms: {
        tiling: Float32Array<ArrayBuffer>;
        maps: Float32Array<ArrayBuffer>;
        slope: Float32Array<ArrayBuffer>;
        height: Float32Array<ArrayBuffer>;
        facing: Float32Array<ArrayBuffer>;
        noise: Float32Array<ArrayBuffer>;
        blend: Float32Array<ArrayBuffer>;
        frame: Float32Array<ArrayBuffer>;
    };
    /** AAA-05: the rules of each of the four layers (null where none), for the CPU weights. */
    get layerRules(): import("../../Terrain/TerrainLayers.js").TerrainLayerRules[];
    /** AAA-05: whether any layer has rules (the painted weights alone do not decide the layers). */
    get hasLayerRules(): boolean;
    #private;
}
import { StandardMaterial } from "./StandardMaterial.js";
