// @ts-check
import { ResolveFields, ValidateFields } from "./PostSettings.js";
/** @import { SchemaField } from "../Scene/SceneRenderSettings.js" */

/**
 * AAA-08 lens flare and lens dirt (opt-in, WebGL only), in the scene's colour space after bloom,
 * before the output transform.
 *
 * - **Screen-space flare** (Chapman, "Pseudo Lens Flare", 2013): the bright parts of the frame
 *   (a soft threshold at `threshold`, compared with exposed values like bloom's) are downsampled to
 *   a quarter resolution (a plain 2×2 mean: no Karis weighting, which would remove small bright points); each pixel then gathers `ghosts` ghosts (the image mirrored through the
 *   centre and scaled towards it: ghost `i` of a light at `L` (UV) lies at
 *   `(1 − L − ½·s·i) / (1 − s·i)` with `s = ghostSpacing`, see FlareGhostPositions), a halo (a
 *   ring of radius `haloRadius` around the centre) with chromatic aberration (`chromatic`: the red
 *   and blue channels read apart along the ray), blurred once (a tent) and added to the frame times
 *   `intensity`, modulated by a starburst (`starburst`: radial streaks around the centre, turning
 *   with the camera) and the lens dirt.
 * - **Lens dirt** (`dirt` > 0): a dirt texture (`dirtTexture`: an image, or a generated one of
 *   smudges and specks) brightens the bloom and the flare where it lies: `bloom · (1 + dirt · tex)`.
 *   The bloom composite gets the dirt program only while `dirt` > 0 (bloom unchanged otherwise).
 * - **Sprite flares** (`sprites: true`): lights with a `flare` value > 0 (directional: the sun's
 *   direction at infinity; point and spot lights at their position) draw a chain of sprites (a glow
 *   with rays at the light, discs, a hexagon and a ring along the line through the centre). Their
 *   visibility is a depth test in the vertex stage: 16 taps of the frame's depth around the light
 *   (the sun: where the sky shows), so occluders dim and hide them without a read-back, and they
 *   fade towards the screen edges.
 */

/** Defaults of `lensFlare: true` (and of the keys an object leaves out). */
export const LENS_FLARE_DEFAULTS = Object.freeze({
    enabled: true, intensity: 0.5, threshold: 1, ghosts: 4, ghostSpacing: 0.3, halo: 0.25, haloRadius: 0.45, chromatic: 0.006,
    starburst: 0.5, dirt: 0, dirtTexture: /** @type {unknown} */ (""), sprites: false,
});
/** Most ghosts. */
export const LENS_FLARE_MAX_GHOSTS = 8;
/** Sprite elements per light (index 0 is the glow at the light). */
export const FLARE_SPRITES = Object.freeze([
    { t: 0, size: 0.16, color: [1, 0.95, 0.85], shape: 0, alpha: 1 },
    { t: 0.35, size: 0.035, color: [0.4, 0.8, 1], shape: 1, alpha: 0.35 },
    { t: 0.6, size: 0.06, color: [1, 0.55, 0.25], shape: 2, alpha: 0.25 },
    { t: 0.85, size: 0.02, color: [0.6, 1, 0.5], shape: 1, alpha: 0.45 },
    { t: 1.25, size: 0.09, color: [0.45, 0.5, 1], shape: 2, alpha: 0.2 },
    { t: 1.6, size: 0.22, color: [0.9, 0.6, 1], shape: 3, alpha: 0.18 },
].map(sprite => Object.freeze(sprite)));
/** Most lights drawing sprite flares in a frame. */
export const FLARE_MAX_LIGHTS = 8;

const dirtCheck = value => value === null || typeof value === "string" || (typeof value === "object" && !Array.isArray(value)) ? null : "expected an image name, a Texture or \"\" (generated)";

/**
 * The lens-flare settings in the `SceneComponents` field format: the sub-fields of
 * `settings.render.lensFlare` and of `WebGL3DRenderer({ lensFlare })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const LENS_FLARE_FIELDS = Object.freeze([
    { key: "enabled", type: "boolean", default: true, description: "Draw the lens flare (false keeps the values for later)." },
    { key: "intensity", type: "number", min: 0, max: 4, step: 0.05, default: 0.5, description: "Strength of the screen-space flare (ghosts and halo)." },
    { key: "threshold", type: "number", min: 0, step: 0.05, default: 1, description: "Exposed scene-linear brightness that flares (1: display white; LDR frames need < 1)." },
    { key: "ghosts", type: "number", min: 0, max: LENS_FLARE_MAX_GHOSTS, step: 1, integer: true, default: 4, description: "Ghost images mirrored through the centre." },
    { key: "ghostSpacing", type: "number", min: 0, max: 1, step: 0.01, default: 0.3, description: "Spacing of the ghosts along the line through the centre." },
    { key: "halo", type: "number", min: 0, max: 4, step: 0.05, default: 0.25, description: "Strength of the halo ring." },
    { key: "haloRadius", type: "number", min: 0, max: 1, step: 0.01, default: 0.45, description: "Radius of the halo ring (share of the screen)." },
    { key: "chromatic", type: "number", min: 0, max: 0.05, step: 0.001, default: 0.006, description: "Chromatic aberration of ghosts and halo (UV offset of red and blue)." },
    { key: "starburst", type: "number", min: 0, max: 2, step: 0.05, default: 0.5, description: "Radial streaks over the flare, turning with the camera (0: none)." },
    { key: "dirt", type: "number", min: 0, max: 8, step: 0.1, default: 0, description: "Lens dirt over bloom and flare: brightening where the dirt texture lies (0: none)." },
    { key: "dirtTexture", type: "image", default: "", check: dirtCheck, description: "Dirt texture (an image name; \"\": a generated one)." },
    { key: "sprites", type: "boolean", default: false, description: "Sprite flares on lights with a flare value, hidden by what is in front of them (depth test)." },
].map(field => Object.freeze(field)));

const SHAPE = "{ enabled, intensity, threshold, ghosts, ghostSpacing, halo, chromatic, starburst, dirt, sprites, … }";

/**
 * Checks a lens-flare value: `undefined`, `null`, `false`, `true` or an object of LENS_FLARE_FIELDS keys.
 * @param {unknown} value
 * @param {string} path
 */
export function ValidateLensFlare(value, path) {
    return ValidateFields(LENS_FLARE_FIELDS, value, path, SHAPE);
}

/**
 * A lens-flare value as the renderer keeps it: null when off, else the defaults overlaid with an object's keys.
 * @param {unknown} value
 * @returns {LensFlareSettings|null}
 */
export function ResolveLensFlare(value) {
    return ResolveFields(LENS_FLARE_FIELDS, LENS_FLARE_DEFAULTS, value, "lensFlare", SHAPE);
}

/**
 * Where the screen-space ghosts of a bright point at `light` (UV, 0..1 each axis) appear (UV):
 * ghost `i` at `(1 − L − ½·s·i) / (1 − s·i)` per axis (none when `s·i` = 1). The halo is a ring
 * around the centre and is not listed.
 * @param {number[]} light
 * @param {number} ghosts
 * @param {number} spacing
 * @returns {number[][]}
 */
export function FlareGhostPositions(light, ghosts, spacing) {
    const out = [];
    for (let i = 0; i < ghosts; i++) {
        const k = spacing * i;
        if (Math.abs(1 - k) < 1e-6) continue;
        out.push(light.map(l => (1 - l - 0.5 * k) / (1 - k)));
    }
    return out;
}

/**
 * Where a light's sprite elements are drawn (UV): element `t` at `L + (C − L) · 2t`, C the centre
 * (t = 0 the light, t = 0.5 the centre, t = 1 the light mirrored through it).
 * @param {number[]} light
 * @returns {number[][]}
 */
export function FlareSpritePositions(light) {
    return FLARE_SPRITES.map(({ t }) => light.map(l => l + (0.5 - l) * 2 * t));
}

/**
 * A generated lens-dirt image (RGBA8, `size`²): soft smudges and small specks, deterministic.
 * @param {number} [size=256]
 * @param {number} [seed=7]
 * @returns {Uint8Array}
 */
export function LensDirtPixels(size = 256, seed = 7) {
    let a = seed >>> 0;
    const random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const field = new Float32Array(size * size);
    const blot = (cx, cy, radius, strength) => {
        const r = Math.ceil(radius * 2);
        for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(size, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(size, cx + r); x++) {
            const d = Math.hypot(x - cx, y - cy) / radius;
            field[y * size + x] += strength * Math.exp(-d * d);
        }
    };
    for (let k = 0; k < 24; k++) blot(random() * size, random() * size, size * (0.04 + random() * 0.1), 0.15 + random() * 0.25);
    for (let k = 0; k < 140; k++) blot(random() * size, random() * size, 0.6 + random() * 2.2, 0.4 + random() * 0.6);
    const pixels = new Uint8Array(size * size * 4);
    for (let i = 0; i < field.length; i++) {
        const v = Math.min(255, Math.round(Math.min(1, field[i]) * 255));
        pixels[i * 4] = v; pixels[i * 4 + 1] = v; pixels[i * 4 + 2] = v; pixels[i * 4 + 3] = 255;
    }
    return pixels;
}

const HEADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
`;

/**
 * The bright pass (half resolution): the 2×2 mean (one bilinear tap; no Karis weighting, which
 * would remove the small bright points a flare comes from), then the soft threshold of bloom
 * (`uThreshold`: threshold, threshold − knee, 2·knee, 1 / (4·knee)).
 */
export const FLARE_PREFILTER_FRAGMENT = `${HEADER}uniform sampler2D uSource;
uniform vec4 uThreshold;
void main() {
    vec3 c = min(texture(uSource, vUv).rgb, vec3(65504.0));
    float brightness = max(c.r, max(c.g, c.b));
    float soft = clamp(brightness - uThreshold.y, 0.0, uThreshold.z);
    soft = soft * soft * uThreshold.w;
    outColor = vec4(c * (max(soft, brightness - uThreshold.x) / max(brightness, 1e-4)), 1.0);
}`;

/** The ghosts and halo, at a quarter resolution over the thresholded, downsampled frame. */
export const FLARE_FEATURES_FRAGMENT = `${HEADER}uniform sampler2D uFlareSource;
uniform vec4 uFlareGhosts;     // x: ghosts, y: spacing, z: halo strength, w: halo radius
uniform vec4 uFlareShape;      // x: chromatic offset, y: aspect (width / height)
vec3 gfFlareTap(vec2 uv, vec2 direction) {
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(0.0);
    vec2 offset = direction * uFlareShape.x;
    return vec3(texture(uFlareSource, uv + offset).r, texture(uFlareSource, uv).g, texture(uFlareSource, uv - offset).b);
}
void main() {
    vec2 flipped = vec2(1.0) - vUv;
    vec2 toCenter = vec2(0.5) - flipped;
    vec2 direction = length(toCenter) > 1e-5 ? normalize(toCenter) : vec2(0.0);
    vec3 color = vec3(0.0);
    int ghosts = int(uFlareGhosts.x);
    for (int i = 0; i < ${LENS_FLARE_MAX_GHOSTS}; i++) {
        if (i >= ghosts) break;
        vec2 uv = flipped + toCenter * (uFlareGhosts.y * float(i));
        // Ghosts fade away from the centre of the image they are read from.
        float weight = pow(clamp(1.0 - length(vec2(0.5) - uv) / 0.70710678, 0.0, 1.0), 6.0);
        color += gfFlareTap(uv, direction) * weight;
    }
    if (uFlareGhosts.z > 0.0) {
        vec2 aspect = vec2(uFlareShape.y, 1.0);
        vec2 ray = direction * aspect;
        ray = length(ray) > 1e-5 ? normalize(ray) / aspect * uFlareGhosts.w : vec2(0.0);
        vec2 uv = flipped + ray;
        float weight = pow(clamp(1.0 - length((vec2(0.5) - uv) * aspect) / max(uFlareGhosts.w * 1.2, 1e-3), 0.0, 1.0), 4.0);
        color += gfFlareTap(uv, direction) * weight * uFlareGhosts.z;
    }
    outColor = vec4(color, 1.0);
}`;

/** The flare composite (additive, full resolution): the blurred flare × starburst × dirt × intensity. */
export const FLARE_COMPOSITE_FRAGMENT = `${HEADER}uniform sampler2D uFlareSource;
uniform sampler2D uFlareDirt;
uniform vec4 uFlareComposite;  // x: intensity, y: starburst, z: dirt, w: starburst rotation (rad)
uniform float uFlareAspect;
float gfFlareHash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float gfFlareStarburst(vec2 uv) {
    vec2 d = (uv - 0.5) * vec2(uFlareAspect, 1.0);
    float angle = atan(d.y, d.x) + uFlareComposite.w;
    float bins = angle / 6.2831853 * 48.0;
    float i = floor(bins), f = fract(bins);
    float noise = mix(gfFlareHash(mod(i, 48.0)), gfFlareHash(mod(i + 1.0, 48.0)), smoothstep(0.0, 1.0, f));
    float spikes = pow(abs(cos(angle * 3.0)), 24.0);
    return 0.35 + 0.65 * max(noise * noise, spikes);
}
void main() {
    vec3 flare = texture(uFlareSource, vUv).rgb;
    float star = mix(1.0, gfFlareStarburst(vUv) * 2.0, clamp(uFlareComposite.y, 0.0, 2.0) * 0.5);
    float dirt = 1.0 + uFlareComposite.z * texture(uFlareDirt, vUv).r;
    outColor = vec4(flare * uFlareComposite.x * star * dirt, 0.0);
}`;

/** The bloom composite with lens dirt (additive): level 0 × uScale × (1 + dirt · texture). */
export const BLOOM_DIRT_COMPOSITE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uFlareDirt;
uniform vec2 uTexel;
uniform float uScale;
uniform float uFlareDirtAmount;
out vec4 outColor;
void main() {
    outColor = vec4(texture(uSource, vUv).rgb * uScale * (1.0 + uFlareDirtAmount * texture(uFlareDirt, vUv).r), 0.0);
}`;

/**
 * The sprite flare program's vertex stage: 6 vertices per element, one instance per element.
 * The light's visibility (16 depth taps around it) scales every element.
 */
export const FLARE_SPRITE_VERTEX = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uFlareDepth;
uniform vec4 uFlareLight;       // xy: the light in UV, z: its window depth (1: at infinity), w: size scale
uniform vec4 uFlareElements[${FLARE_SPRITES.length}];   // x: t, y: size, z: shape, w: alpha
uniform vec3 uFlareTints[${FLARE_SPRITES.length}];
uniform vec4 uFlareView;        // x: aspect (width / height), y: depth tolerance, z: occlusion radius (UV)
out vec2 vLocal;
out vec3 vTint;
out float vShape;
void main() {
    int element = gl_InstanceID;
    vec4 e = uFlareElements[element];
    vec2 corner = vec2(float((gl_VertexID == 1 || gl_VertexID == 2 || gl_VertexID == 4) ? 1 : 0), float((gl_VertexID == 2 || gl_VertexID == 4 || gl_VertexID == 5) ? 1 : 0)) * 2.0 - 1.0;
    vec2 light = uFlareLight.xy;
    // Visibility: the share of 16 depth taps around the light that are not in front of it.
    ivec2 size = textureSize(uFlareDepth, 0);
    float visible = 0.0;
    for (int k = 0; k < 16; k++) {
        vec2 offset = (vec2(float(k & 3), float(k >> 2)) - 1.5) / 1.5 * uFlareView.z * vec2(1.0, uFlareView.x);
        vec2 uv = light + offset;
        if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
        float depth = texelFetch(uFlareDepth, ivec2(uv * vec2(size)), 0).r;
        visible += depth >= uFlareLight.z - uFlareView.y ? 1.0 : 0.0;
    }
    visible /= 16.0;
    float edge = clamp(1.0 - 2.0 * max(abs(light.x - 0.5), abs(light.y - 0.5)), 0.0, 1.0);
    vec2 center = light + (vec2(0.5) - light) * 2.0 * e.x;
    vLocal = corner;
    vTint = uFlareTints[element] * e.w * visible * smoothstep(0.0, 0.25, edge) * uFlareLight.w;
    vShape = e.z;
    vec2 position = center + corner * e.y * vec2(1.0 / uFlareView.x, 1.0);
    gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}`;

/** The sprite flare fragment: shape 0 glow with rays, 1 disc, 2 hexagon, 3 ring (additive). */
export const FLARE_SPRITE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec3 vTint;
in float vShape;
out vec4 outColor;
void main() {
    float r = length(vLocal);
    float value;
    if (vShape < 0.5) {
        float angle = atan(vLocal.y, vLocal.x);
        float rays = pow(abs(cos(angle * 3.0)), 30.0) * 0.6 + pow(abs(cos(angle * 2.0 + 0.4)), 60.0) * 0.4;
        value = exp(-r * r * 18.0) + rays * exp(-r * 3.5) * 0.6;
    } else if (vShape < 1.5) {
        value = 1.0 - smoothstep(0.75, 1.0, r);
    } else if (vShape < 2.5) {
        vec2 a = abs(vLocal);
        float hex = max(a.x * 0.8660254 + a.y * 0.5, a.y);
        value = (1.0 - smoothstep(0.75, 0.95, hex)) * (0.6 + 0.4 * hex);
    } else {
        value = exp(-pow((r - 0.8) * 9.0, 2.0));
    }
    if (value <= 0.0) discard;
    outColor = vec4(vTint * value, 0.0);
}`;

/**
 * Lens-flare settings as the renderer keeps them (`ResolveLensFlare`, `renderer.lensFlare`).
 * @typedef {Object} LensFlareSettings
 * @property {boolean} enabled - Draw the lens flare.
 * @property {number} intensity - Screen-space flare strength.
 * @property {number} threshold - Exposed brightness that flares.
 * @property {number} ghosts - Ghost count (0..8).
 * @property {number} ghostSpacing - Ghost spacing (0..1).
 * @property {number} halo - Halo strength.
 * @property {number} haloRadius - Halo radius (0..1).
 * @property {number} chromatic - Chromatic aberration (UV).
 * @property {number} starburst - Starburst strength.
 * @property {number} dirt - Lens dirt strength over bloom and flare (0: none).
 * @property {unknown} dirtTexture - Dirt texture: an image name, a Texture, or "" (generated).
 * @property {boolean} sprites - Sprite flares on lights with a `flare` value.
 */
