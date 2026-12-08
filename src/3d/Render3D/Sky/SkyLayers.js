// @ts-check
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
export const SKY_LAYER_COMMON = `
uniform vec3 uSkyCamera;
float gfSkyHash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
float gfSkyNoise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(gfSkyHash12(i), gfSkyHash12(i + vec2(1.0, 0.0)), u.x),
               mix(gfSkyHash12(i + vec2(0.0, 1.0)), gfSkyHash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
// Value noise repeating every 'period' cells (seamless around the horizon).
float gfSkyNoise1(float x, float period, float seed) {
    float i = floor(x), f = fract(x);
    float u = f * f * (3.0 - 2.0 * f);
    return mix(gfSkyHash12(vec2(mod(i, period), seed)), gfSkyHash12(vec2(mod(i + 1.0, period), seed)), u);
}
`;

/**
 * Sun or moon disc (`body`) at a direction set on the CPU (the time of day's path).
 * data[0] rgb colour x intensity, a angular radius (radians)
 * data[1] xyz unit direction to the body, w glow strength
 * data[2] x glow exponent, y edge softness (0..1), z lit phase angle (moon: radians; sun: -1), w earthshine
 * data[3] x visibility 0..1, y crater detail 0..1
 */
const BODY = (p, quality) => `
uniform vec4 ${p}Data[4];
void ${p}(vec3 d, inout vec3 color) {
    float visibility = ${p}Data[3].x;
    if (visibility <= 0.0) return;
    vec3 toBody = ${p}Data[1].xyz;
    float c = dot(d, toBody);
    float radius = ${p}Data[0].w;
    float above = smoothstep(-0.003, 0.004, d.y);
    float edge = max(fwidth(c) * 1.5, (1.0 - cos(radius)) * ${p}Data[2].y);
    float disc = smoothstep(cos(radius) - edge, cos(radius) + edge * 0.25, c) * above;
    vec3 body = ${p}Data[0].rgb;
    vec3 target = body;
    if (${p}Data[2].z >= 0.0 && disc > 0.0) {
        // Moon: a lit sphere seen at the given phase (0 new, pi full), dark side at earthshine.
        vec3 right = normalize(cross(toBody, abs(toBody.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
        vec3 up = cross(right, toBody);
        vec2 q = vec2(dot(d, right), dot(d, up)) / max(sin(radius), 1e-4);
        vec3 n = vec3(q, sqrt(max(1.0 - dot(q, q), 0.0)));
        float a = ${p}Data[2].z;
        float lit = smoothstep(-0.06, 0.06, dot(n, vec3(sin(a), 0.0, -cos(a))));
#if GF_SKY_QUALITY >= 2
        lit *= 1.0 - ${p}Data[3].y * 0.25 * smoothstep(0.35, 0.8, gfSkyNoise2(q * 2.3 + 7.0));
#endif
        // The dark side hides what is behind it and shows a little earthshine.
        target = mix(color * 0.8 + body * ${p}Data[2].w, body, lit);
    }
    color = mix(color, target, disc * visibility);
${quality >= 2 ? `    color += ${p}Data[0].rgb * ${p}Data[1].w * pow(max(c, 0.0), ${p}Data[2].x) * above * visibility;` : ""}
}
`;

/**
 * Star field on a cube-face grid (no seams), turning with the day.
 * data[0] x density 0..1, y brightness, z twinkle 0..1, w visibility (night x curve)
 * data[1] rgb colour, w cells per face
 * data[2..4] rows of the rotation (xyz)
 */
const STARS = (p, quality) => `
uniform vec4 ${p}Data[5];
void ${p}(vec3 d, inout vec3 color) {
    float visibility = ${p}Data[0].w;
    if (visibility <= 0.0 || d.y < -0.02) return;
    vec3 r = vec3(dot(${p}Data[2].xyz, d), dot(${p}Data[3].xyz, d), dot(${p}Data[4].xyz, d));
    vec3 a = abs(r);
    vec2 uv; float face;
    if (a.x >= a.y && a.x >= a.z) { uv = r.yz / a.x; face = r.x > 0.0 ? 0.0 : 1.0; }
    else if (a.y >= a.z) { uv = r.xz / a.y; face = r.y > 0.0 ? 2.0 : 3.0; }
    else { uv = r.xy / a.z; face = r.z > 0.0 ? 4.0 : 5.0; }
    vec2 g = uv * ${p}Data[1].w;
    vec2 cell = floor(g) + face * 157.0;
    float h = gfSkyHash12(cell);
    if (h > ${p}Data[0].x) return;
    vec2 star = floor(g) + 0.2 + 0.6 * vec2(gfSkyHash12(cell + 11.3), gfSkyHash12(cell + 27.9));
    float pixel = length(fwidth(g));
    float size = max(0.05 + 0.08 * gfSkyHash12(cell + 5.1), pixel * 0.75);
    float s = smoothstep(size, size * 0.25, length(g - star));
#if GF_SKY_QUALITY >= 2
    s *= 1.0 - ${p}Data[0].z * 0.5 * (1.0 + sin(uEnvTime * (1.5 + h * 9.0) + h * 61.0));
#endif
    float magnitude = fract(h * 13.7);
    float brightness = ${p}Data[0].y * (0.15 + 0.85 * magnitude * magnitude * magnitude);
    color += ${p}Data[1].rgb * brightness * s * visibility * smoothstep(-0.02, 0.1, d.y);
}
`;

/**
 * Procedural cloud layer on a virtual plane above the camera; drifts with the wind on the
 * environment clock (the offset is computed on the CPU).
 * data[0] rgb lit colour, a coverage 0..1
 * data[1] rgb shadow colour, a opacity 0..1
 * data[2] xy drift offset, z scale, w softness
 * data[3] xyz direction to the sun, w horizon fade (direction.y where clouds are fully shown)
 */
const CLOUDS = (p, quality) => {
    const octaves = quality >= 3 ? 5 : quality === 2 ? 4 : 3;
    return `
uniform vec4 ${p}Data[4];
float ${p}Fbm(vec2 q) {
    float value = 0.0, amplitude = 0.5;
    for (int i = 0; i < ${octaves}; i++) {
        value += amplitude * gfSkyNoise2(q);
        q = q * 2.03 + vec2(17.1, 9.2);
        amplitude *= 0.5;
    }
    return value / ${(1 - 0.5 ** octaves).toFixed(6)};
}
void ${p}(vec3 d, inout vec3 color) {
    if (d.y <= 0.0) return;
    vec2 uv = d.xz / (d.y + 0.12) * ${p}Data[2].z + ${p}Data[2].xy;
    // Value-noise fbm clusters around 0.5: stretch it so coverage reads as a fraction of the sky.
    float n = clamp((${p}Fbm(uv) - 0.5) * 2.0 + 0.5, 0.0, 1.0);
    float threshold = 1.0 - ${p}Data[0].a;
    float density = smoothstep(threshold, threshold + max(${p}Data[2].w, 0.001), n);
    if (density <= 0.0) return;
    float thick = smoothstep(threshold, 1.0, n);
#if GF_SKY_QUALITY >= 3
    // Denser towards the sun: the side facing away from it is in shadow.
    float towards = clamp((${p}Fbm(uv + ${p}Data[3].xz * 0.4) - 0.5) * 2.0 + 0.5, 0.0, 1.0);
    thick = clamp(thick * 0.6 + (towards - n) * 1.6 + 0.2, 0.0, 1.0);
#endif
    vec3 cloud = mix(${p}Data[0].rgb, ${p}Data[1].rgb, thick);
    color = mix(color, cloud, density * ${p}Data[1].a * smoothstep(0.0, ${p}Data[3].w, d.y));
}
`;
};

/**
 * A distant silhouette band (mountains, hills, a tree line) around the horizon: procedural ridges
 * or an image (alpha = silhouette). Shifts sideways with the camera (parallax), also orthographic.
 * data[0] rgb colour, a fog (blend towards the horizon colour)
 * data[1] rgb horizon colour, a rim light
 * data[2] x height, y offset (both tan of elevation), z ridges around the horizon, w seed
 * data[3] x azimuth shift per world unit of sideways camera motion, y sharpness 0..1, z uses image, w image repeats
 * data[4] xyz direction to the sun, w rotation (radians)
 */
const PARALLAX = (p, quality, layer) => {
    const octaves = quality >= 3 ? 4 : quality === 2 ? 3 : 2;
    const image = Boolean(layer?.image);
    return `
uniform vec4 ${p}Data[5];
${image ? `uniform sampler2D ${p}Map;` : ""}
float ${p}Ridge(float x, float period, float seed) {
    float value = 0.0, amplitude = 0.5, total = 0.0;
    for (int i = 0; i < ${octaves}; i++) {
        float n = gfSkyNoise1(x, period, seed + float(i) * 7.0);
        value += amplitude * mix(n, 1.0 - abs(2.0 * n - 1.0), ${p}Data[3].y);
        total += amplitude;
        x *= 2.0; period *= 2.0; amplitude *= 0.45;
    }
    return value / total;
}
void ${p}(vec3 d, inout vec3 color) {
    float horizontal = max(length(d.xz), 1e-4);
    float t = d.y / horizontal;
    float height = ${p}Data[2].x, offset = ${p}Data[2].y;
    if (t > offset + height + 0.02 || t < offset - 0.05) return;
    vec3 right = normalize(vec3(uSkyRay[0][0], 0.0, uSkyRay[0][2]) + vec3(1e-6, 0.0, 0.0));
    float azimuth = atan(d.z, d.x) + ${p}Data[4].w + dot(uSkyCamera, right) * ${p}Data[3].x;
    float u = azimuth * 0.15915494 + 0.5;
    float aa = max(fwidth(t), 1e-4);
    float mask;
    vec3 band = ${p}Data[0].rgb;
${image ? `    vec2 st = vec2(u * ${p}Data[3].w, 1.0 - (t - offset) / max(height, 1e-4));
    vec4 texel = texture(${p}Map, st);
    mask = (st.y >= 0.0 && st.y <= 1.0) ? texel.a : (st.y > 1.0 ? 1.0 : 0.0);
    band *= texel.rgb;
    float top = offset + height;` : `    float period = max(floor(${p}Data[2].z + 0.5), 1.0);
    float top = offset + height * smoothstep(0.2, 0.8, ${p}Ridge(u * period, period, ${p}Data[2].w));
    mask = 1.0 - smoothstep(top - aa, top + aa, t);`}
    // The base fades into the sky's horizon haze just below the band's offset.
    mask *= smoothstep(offset - 0.05, offset + height * 0.1, t);
    if (mask <= 0.0) return;
    // Rim light along the crest on the sun's side, aerial haze towards the base.
    vec2 sunSide = normalize(${p}Data[4].xz + vec2(1e-5));
    float rim = ${p}Data[1].a * (1.0 - smoothstep(0.0, aa * 5.0 + height * 0.06, top - t)) * (0.4 + 0.6 * max(dot(d.xz / horizontal, sunSide), 0.0));
    band += rim * ${p}Data[1].rgb;
    float haze = ${p}Data[0].a + (1.0 - ${p}Data[0].a) * 0.55 * (1.0 - smoothstep(offset - 0.04, offset + height * 0.6, t)) * ${p}Data[0].a;
    color = mix(color, mix(band, ${p}Data[1].rgb, clamp(haze, 0.0, 1.0)), mask);
}
`;
};

/**
 * @typedef {Object} SkyLayerType
 * @property {number} vec4s - Size of the layer's `data` (vec4 count).
 * @property {(prefix: string, quality: number, layer: SkyLayer) => string} fragment - GLSL defining `void <prefix>(vec3 direction, inout vec3 color)`.
 * @property {boolean} [usesImage] - Binds `layer.image` as `<prefix>Map` (the program differs with and without an image).
 */

/**
 * @typedef {Object} SkyLayer
 * @property {string} type - Registered sky layer type.
 * @property {Float32Array} data - `vec4s * 4` numbers.
 * @property {any} [image] - Image (or resources.json name) for types that use one.
 */

/** @type {Map<string, SkyLayerType>} */
const LayerTypes = new Map([
    ["body", { vec4s: 4, fragment: BODY }],
    ["stars", { vec4s: 5, fragment: STARS }],
    ["clouds", { vec4s: 4, fragment: CLOUDS }],
    ["parallax", { vec4s: 5, fragment: PARALLAX, usesImage: true }],
]);

/**
 * Registers (or replaces) a sky layer type.
 * @param {string} name
 * @param {SkyLayerType} type
 * @returns {void}
 */
export function RegisterSkyLayerType(name, type) {
    if (typeof name !== "string" || !name) throw new TypeError("A sky layer type needs a name.");
    if (typeof type?.fragment !== "function" || !(Number.isInteger(type.vec4s) && type.vec4s > 0 && type.vec4s <= 32))
        throw new TypeError(`Sky layer type "${name}" needs fragment(prefix, quality, layer) and vec4s (1..32).`);
    LayerTypes.set(name, Object.freeze({ ...type }));
}

/**
 * @param {string} name
 * @returns {SkyLayerType|null}
 */
export function SkyLayerTypeOf(name) {
    return LayerTypes.get(name) ?? null;
}

/** @returns {string[]} */
export function SkyLayerTypeNames() {
    return [...LayerTypes.keys()];
}

/**
 * A new sky layer of a registered type with zeroed data.
 * @param {string} type
 * @returns {SkyLayer}
 */
export function CreateSkyLayer(type) {
    const definition = LayerTypes.get(type);
    if (!definition) throw new Error(`Unknown sky layer type "${type}".`);
    return { type, data: new Float32Array(definition.vec4s * 4), image: null };
}

/**
 * The program key of a layer list (type, image use) at a quality level: equal keys share a program.
 * @param {SkyLayer[]} layers
 * @param {number} quality
 * @returns {string}
 */
export function SkyLayersKey(layers, quality) {
    let key = `q${quality}`;
    for (const layer of layers) key += `|${layer.type}${layer.image && LayerTypes.get(layer.type)?.usesImage ? "+i" : ""}`;
    return key;
}

/**
 * GLSL for a layer list (common helpers, one function per layer) and the calls for main().
 * Unknown types are skipped.
 * @param {SkyLayer[]} layers
 * @param {number} quality
 * @returns {{declarations: string, calls: string}}
 */
export function ComposeSkyLayers(layers, quality) {
    let declarations = `\n#define GF_SKY_QUALITY ${quality}\n${SKY_LAYER_COMMON}`, calls = "";
    layers.forEach((layer, index) => {
        const type = LayerTypes.get(layer.type);
        if (!type) return;
        const prefix = `gfSkyLayer${index}`;
        declarations += type.fragment(prefix, quality, layer);
        calls += `    ${prefix}(direction, color);\n`;
    });
    return { declarations, calls };
}
