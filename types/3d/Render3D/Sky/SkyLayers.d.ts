/**
 * Registers (or replaces) a sky layer type.
 * @param {string} name
 * @param {SkyLayerType} type
 * @returns {void}
 */
export function RegisterSkyLayerType(name: string, type: SkyLayerType): void;
/**
 * @param {string} name
 * @returns {SkyLayerType|null}
 */
export function SkyLayerTypeOf(name: string): SkyLayerType | null;
/** @returns {string[]} */
export function SkyLayerTypeNames(): string[];
/**
 * A new sky layer of a registered type with zeroed data.
 * @param {string} type
 * @returns {SkyLayer}
 */
export function CreateSkyLayer(type: string): SkyLayer;
/**
 * The program key of a layer list (type, image use) at a quality level: equal keys share a program.
 * @param {SkyLayer[]} layers
 * @param {number} quality
 * @returns {string}
 */
export function SkyLayersKey(layers: SkyLayer[], quality: number): string;
/**
 * GLSL for a layer list (common helpers, one function per layer) and the calls for main().
 * Unknown types are skipped.
 * @param {SkyLayer[]} layers
 * @param {number} quality
 * @returns {{declarations: string, calls: string}}
 */
export function ComposeSkyLayers(layers: SkyLayer[], quality: number): {
    declarations: string;
    calls: string;
};
/**
 * Sky layers: celestial bodies, clouds and distant silhouettes composited inside the sky pass.
 *
 * A sky layer adds no draw call and no geometry: its GLSL runs in the sky's full-screen triangle,
 * after the sky type's `gfSky(direction)`, so it only shades pixels nothing covers and works with
 * orthographic cameras exactly like the sky (the virtual perspective of `Sky.orthographic`).
 * `scene.sky.layers` lists them, drawn in order (usually filled by an Environment from the
 * profile's `sky.bodies`, `atmosphere.layers` and `distant.layers`). A sky without layers uses
 * the plain sky program, unchanged.
 *
 * A layer is plain data: `{ type, data: Float32Array (vec4s), image? }`. Its type supplies GLSL
 * for a function `void <prefix>(vec3 direction, inout vec3 color)`, reading `uniform vec4
 * <prefix>Data[<vec4s>]` (and, when it uses an image, `uniform sampler2D <prefix>Map`). The
 * renderer uploads `data` in one call per layer, so evaluating a layer allocates nothing.
 * Shared helpers available to every layer: `uSkyCamera` (camera position), `uSkyRay` (the ray
 * matrix: column 0 points to the camera's right), the gf_env uniforms (`uEnvTime`, the
 * environment clock, `uEnvSunDirection`...), and `gfSkyHash12` / `gfSkyNoise2` / `gfSkyNoise1`.
 * `GF_SKY_QUALITY` (0..3) is defined so layers can scale their cost.
 */
/** GLSL shared by every layer (declared once per program that has layers). */
export const SKY_LAYER_COMMON: "\nuniform vec3 uSkyCamera;\nfloat gfSkyHash12(vec2 p) {\n    vec3 p3 = fract(vec3(p.xyx) * 0.1031);\n    p3 += dot(p3, p3.yzx + 33.33);\n    return fract((p3.x + p3.y) * p3.z);\n}\nfloat gfSkyNoise2(vec2 p) {\n    vec2 i = floor(p), f = fract(p);\n    vec2 u = f * f * (3.0 - 2.0 * f);\n    return mix(mix(gfSkyHash12(i), gfSkyHash12(i + vec2(1.0, 0.0)), u.x),\n               mix(gfSkyHash12(i + vec2(0.0, 1.0)), gfSkyHash12(i + vec2(1.0, 1.0)), u.x), u.y);\n}\n// Value noise repeating every 'period' cells (seamless around the horizon).\nfloat gfSkyNoise1(float x, float period, float seed) {\n    float i = floor(x), f = fract(x);\n    float u = f * f * (3.0 - 2.0 * f);\n    return mix(gfSkyHash12(vec2(mod(i, period), seed)), gfSkyHash12(vec2(mod(i + 1.0, period), seed)), u);\n}\n";
export type SkyLayerType = {
    /**
     * - Size of the layer's `data` (vec4 count).
     */
    vec4s: number;
    /**
     * - GLSL defining `void <prefix>(vec3 direction, inout vec3 color)`.
     */
    fragment: (prefix: string, quality: number, layer: SkyLayer) => string;
    /**
     * - Binds `layer.image` as `<prefix>Map` (the program differs with and without an image).
     */
    usesImage?: boolean;
};
export type SkyLayer = {
    /**
     * - Registered sky layer type.
     */
    type: string;
    /**
     * - `vec4s * 4` numbers.
     */
    data: Float32Array;
    /**
     * - Image (or resources.json name) for types that use one.
     */
    image?: any;
};
