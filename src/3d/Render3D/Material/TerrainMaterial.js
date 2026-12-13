import { StandardMaterial } from "./StandardMaterial.js";

/** Layers a terrain blends: one per channel of its splat weights. */
const MAX_LAYERS = 4;
const DEFAULT_LAYER = Object.freeze({ color: Object.freeze([0.3, 0.42, 0.18]), roughness: 0.9, metallic: 0, tiling: 4 });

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
    constructor({ layers = [DEFAULT_LAYER], textures = [], name = "TerrainMaterial", ...options } = {}) {
        super({ brdf: "ggx", roughness: 1, metallic: 1, ...options, name, vertexColors: true });
        this.isTerrainMaterial = true;
        const list = (Array.isArray(layers) && layers.length ? layers : [DEFAULT_LAYER]).slice(0, MAX_LAYERS);
        /** The resolved layers (`map` is the layer's texture or null). */
        this.splatLayers = list.map((layer, index) => TerrainMaterial.Layer(layer, textures[index] ?? null));
        /** Per-layer uniforms, packed: rgb + roughness, metallic, tiling (0 = no map). */
        this.splatColors = new Float32Array(16);
        this.splatMetallic = new Float32Array(4);
        this.splatTiling = new Float32Array(4);
        this.splatLayers.forEach((layer, index) => {
            this.splatColors.set([...layer.color, layer.roughness], index * 4);
            this.splatMetallic[index] = layer.metallic;
            this.splatTiling[index] = layer.map ? layer.tiling : 0;
        });
    }

    /** A layer's values over the defaults, checked. */
    static Layer(layer = {}, map = null) {
        const color = Array.isArray(layer?.color) && layer.color.length >= 3 && layer.color.slice(0, 3).every(Number.isFinite)
            ? layer.color.slice(0, 3).map(Number) : [...DEFAULT_LAYER.color];
        const number = (value, fallback, min, max) => (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
        return {
            color,
            roughness: number(layer?.roughness, DEFAULT_LAYER.roughness, 0.02, 1),
            metallic: number(layer?.metallic, DEFAULT_LAYER.metallic, 0, 1),
            tiling: number(layer?.tiling, DEFAULT_LAYER.tiling, 0.001, 1e6),
            map,
        };
    }
}
