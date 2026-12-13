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
 * @param {Object} [options] - StandardMaterial options, plus:
 * @param {Object[]} [options.layers] - `{ color, roughness, metallic, tiling }` (up to 4).
 * @param {(Object|null)[]} [options.textures] - A Texture (or null) per layer.
 */
export class TerrainMaterial extends StandardMaterial {
    /** A layer's values over the defaults, checked. */
    static Layer(layer?: {}, map?: any): {
        color: any;
        roughness: any;
        metallic: any;
        tiling: any;
        map: any;
    };
    constructor({ layers, textures, name, ...options }?: {
        layers?: Readonly<{
            color: readonly number[];
            roughness: 0.9;
            metallic: 0;
            tiling: 4;
        }>[];
        textures?: any[];
        name?: string;
    });
    isTerrainMaterial: boolean;
    /** The resolved layers (`map` is the layer's texture or null). */
    splatLayers: {
        color: any;
        roughness: any;
        metallic: any;
        tiling: any;
        map: any;
    }[];
    /** Per-layer uniforms, packed: rgb + roughness, metallic, tiling (0 = no map). */
    splatColors: Float32Array<ArrayBuffer>;
    splatMetallic: Float32Array<ArrayBuffer>;
    splatTiling: Float32Array<ArrayBuffer>;
}
import { StandardMaterial } from "./StandardMaterial.js";
