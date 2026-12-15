import { StandardMaterial } from "./StandardMaterial.js";
import { ResolveTerrainRules } from "../../Terrain/TerrainLayers.js";

/** Layers a terrain blends: one per channel of its splat weights. */
const MAX_LAYERS = 4;
const DEFAULT_LAYER = Object.freeze({ color: Object.freeze([0.3, 0.42, 0.18]), roughness: 0.9, metallic: 0, tiling: 4 });
/** The anti-tiling modes of a layered terrain (AAA-05). */
export const TERRAIN_ANTI_TILING = Object.freeze(["none", "hex"]);
/** The map kinds of a layer besides its albedo `texture` (AAA-05; linear data). */
export const TERRAIN_LAYER_MAPS = Object.freeze(["normal", "packed", "roughness", "ao", "height"]);

const number = (value, fallback, min, max) => (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
const isMap = value => Boolean(value) && typeof value === "object";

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
    constructor({ layers = [DEFAULT_LAYER], textures = [], layerMaps = [], heightBlend = 0, antiTiling = "none", hexScale = 1,
        detailFade = [0, 0], triplanarSharpness = 4, anisotropy = 1, name = "TerrainMaterial", ...options } = {}) {
        super({ brdf: "ggx", roughness: 1, metallic: 1, ...options, name, vertexColors: true });
        this.isTerrainMaterial = true;
        /**
         * AAA-10: the wet band along the water (`{ width, height, darken, roughness, breakup }`, set by
         * `Terrain3D.SetWetBand` with the distances on the chunks' geometry); null: none.
         * @type {{ width: number, height: number, darken: number, roughness: number, breakup: number } | null}
         */
        this.wetBand = null;
        const list = (Array.isArray(layers) && layers.length ? layers : [DEFAULT_LAYER]).slice(0, MAX_LAYERS);
        /** The resolved layers (`map` is the layer's albedo texture or null; `maps` its other maps). */
        this.splatLayers = list.map((layer, index) => TerrainMaterial.Layer(layer, textures[index] ?? null, layerMaps?.[index] ?? null));
        /** Per-layer uniforms, packed: rgb + roughness, metallic, tiling (0 = no map). */
        this.splatColors = new Float32Array(16);
        this.splatMetallic = new Float32Array(4);
        this.splatTiling = new Float32Array(4);
        this.splatLayers.forEach((layer, index) => {
            this.splatColors.set([...layer.color, layer.roughness], index * 4);
            this.splatMetallic[index] = layer.metallic;
            this.splatTiling[index] = layer.map ? layer.tiling : 0;
        });
        /** AAA-05: height-blend sharpness (0: linear). */
        this.heightBlend = number(heightBlend, 0, 0, 256);
        /** AAA-05: "none" or "hex". */
        this.antiTiling = TERRAIN_ANTI_TILING.includes(antiTiling) ? antiTiling : "none";
        this.hexScale = number(hexScale, 1, 0.05, 16);
        const fade = Array.isArray(detailFade) ? detailFade : [];
        /** AAA-05: [start, end] camera distance of the detail fade; end 0: off. */
        this.detailFade = [number(fade[0], 0, 0, 1e6), number(fade[1], 0, 0, 1e6)];
        if (this.detailFade[1] > 0 && this.detailFade[1] <= this.detailFade[0]) this.detailFade[1] = this.detailFade[0] + 1e-3;
        this.triplanarSharpness = number(triplanarSharpness, 4, 1, 64);
        /** AAA-05: anisotropic filtering of the layer arrays (1: off; up to what the GPU allows). */
        this.layerAnisotropy = number(anisotropy, 1, 1, 16);
        /**
         * AAA-05: true when anything layered is set (rules, maps besides the albedo, triplanar,
         * height blend, anti-tiling, detail fade): the renderer draws GF_TERRAIN_LAYERS.
         */
        this.layered = this.heightBlend > 0 || this.antiTiling !== "none" || this.detailFade[1] > 0 || this.splatLayers.some(layer => layer.layered);
        /** AAA-05 uniforms (GF_TERRAIN_LAYERS), see TerrainLayerVariant.js; null when not layered. */
        this.layerUniforms = this.layered ? this.#LayerUniforms() : null;
    }

    /** The packed GF_TERRAIN_LAYERS uniforms (`frame.zw`, the terrain origin, is set per draw). */
    #LayerUniforms() {
        const u = {
            tiling: new Float32Array(4), maps: new Float32Array(16), slope: new Float32Array(16), height: new Float32Array(16),
            facing: new Float32Array(16), noise: new Float32Array(16),
            blend: new Float32Array([this.heightBlend, this.triplanarSharpness, this.antiTiling === "hex" ? this.hexScale : 0, 0]),
            frame: new Float32Array([this.detailFade[0], this.detailFade[1], 0, 1]),
        };
        this.splatLayers.forEach((layer, i) => {
            const m = layer.maps;
            u.tiling[i] = layer.tiling;
            u.maps.set([layer.map ? 1 : 0, m.normal ? layer.normalScale : 0, m.packed || m.roughness || m.ao || m.height ? 1 : 0, layer.triplanar ?? 1000], i * 4);
            const r = layer.rules;
            if (!r) return;
            u.slope.set([r.slope[0], r.slope[1], r.softness.slope, Math.max(r.strength, 1e-6)], i * 4);
            u.height.set([r.height[0], r.height[1], r.softness.height, r.softness.facing], i * 4);
            if (r.facing) u.facing.set([...r.facing.direction, r.facing.min], i * 4);
            if (r.noise) u.noise.set([r.noise.scale, r.noise.threshold, r.noise.softness, r.noise.seed], i * 4);
        });
        return u;
    }

    /** AAA-05: the rules of each of the four layers (null where none), for the CPU weights. */
    get layerRules() {
        return [0, 1, 2, 3].map(index => this.splatLayers[index]?.rules ?? null);
    }

    /** AAA-05: whether any layer has rules (the painted weights alone do not decide the layers). */
    get hasLayerRules() {
        return this.splatLayers.some(layer => layer.rules);
    }

    /** A layer's values over the defaults, checked. */
    static Layer(layer = {}, map = null, maps = null) {
        const color = Array.isArray(layer?.color) && layer.color.length >= 3 && layer.color.slice(0, 3).every(Number.isFinite)
            ? layer.color.slice(0, 3).map(Number) : [...DEFAULT_LAYER.color];
        const own = maps && typeof maps === "object" ? maps : {};
        /** @type {Record<string, any>} */
        const resolved = {};
        for (const kind of TERRAIN_LAYER_MAPS) {
            const value = own[kind] ?? layer?.[`${kind}Map`];
            resolved[kind] = isMap(value) ? value : null;
        }
        const rules = ResolveTerrainRules(layer?.rules);
        const triplanar = Number.isFinite(layer?.triplanar) ? Math.min(90, Math.max(0, layer.triplanar)) : null;
        return {
            name: typeof layer?.name === "string" ? layer.name : "",
            color,
            roughness: number(layer?.roughness, DEFAULT_LAYER.roughness, 0.02, 1),
            metallic: number(layer?.metallic, DEFAULT_LAYER.metallic, 0, 1),
            tiling: number(layer?.tiling, DEFAULT_LAYER.tiling, 0.001, 1e6),
            map,
            /** AAA-05: the layer's other maps (Textures or null). */
            maps: resolved,
            normalScale: number(layer?.normalScale, 1, 0, 8),
            /** AAA-05: slope (degrees) from which the layer is triplanar; null: planar. */
            triplanar,
            /** AAA-05: resolved rules or null. */
            rules,
            /** AAA-05: the layer asks for the layered variant. */
            layered: Boolean(rules) || triplanar !== null || TERRAIN_LAYER_MAPS.some(kind => resolved[kind]),
        };
    }
}
