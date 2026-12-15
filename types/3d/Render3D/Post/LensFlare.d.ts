/**
 * Checks a lens-flare value: `undefined`, `null`, `false`, `true` or an object of LENS_FLARE_FIELDS keys.
 * @param {unknown} value
 * @param {string} path
 */
export function ValidateLensFlare(value: unknown, path: string): {
    errors: {
        path: string;
        message: string;
    }[];
    warnings: {
        path: string;
        message: string;
    }[];
};
/**
 * A lens-flare value as the renderer keeps it: null when off, else the defaults overlaid with an object's keys.
 * @param {unknown} value
 * @returns {LensFlareSettings|null}
 */
export function ResolveLensFlare(value: unknown): LensFlareSettings | null;
/**
 * Where the screen-space ghosts of a bright point at `light` (UV, 0..1 each axis) appear (UV):
 * ghost `i` at `(1 − L − ½·s·i) / (1 − s·i)` per axis (none when `s·i` = 1). The halo is a ring
 * around the centre and is not listed.
 * @param {number[]} light
 * @param {number} ghosts
 * @param {number} spacing
 * @returns {number[][]}
 */
export function FlareGhostPositions(light: number[], ghosts: number, spacing: number): number[][];
/**
 * Where a light's sprite elements are drawn (UV): element `t` at `L + (C − L) · 2t`, C the centre
 * (t = 0 the light, t = 0.5 the centre, t = 1 the light mirrored through it).
 * @param {number[]} light
 * @returns {number[][]}
 */
export function FlareSpritePositions(light: number[]): number[][];
/**
 * A generated lens-dirt image (RGBA8, `size`²): soft smudges and small specks, deterministic.
 * @param {number} [size=256]
 * @param {number} [seed=7]
 * @returns {Uint8Array}
 */
export function LensDirtPixels(size?: number, seed?: number): Uint8Array;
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
export const LENS_FLARE_DEFAULTS: Readonly<{
    enabled: boolean;
    intensity: number;
    threshold: number;
    ghosts: number;
    ghostSpacing: number;
    halo: number;
    haloRadius: number;
    chromatic: number;
    starburst: number;
    dirt: number;
    dirtTexture: unknown;
    sprites: boolean;
}>;
/** Most ghosts. */
export const LENS_FLARE_MAX_GHOSTS: 8;
/** Sprite elements per light (index 0 is the glow at the light). */
export const FLARE_SPRITES: readonly Readonly<{
    t: number;
    size: number;
    color: number[];
    shape: number;
    alpha: number;
}>[];
/** Most lights drawing sprite flares in a frame. */
export const FLARE_MAX_LIGHTS: 8;
/**
 * The lens-flare settings in the `SceneComponents` field format: the sub-fields of
 * `settings.render.lensFlare` and of `WebGL3DRenderer({ lensFlare })`.
 * @type {readonly Readonly<SchemaField>[]}
 */
export const LENS_FLARE_FIELDS: readonly Readonly<SchemaField>[];
/**
 * The bright pass (half resolution): the 2×2 mean (one bilinear tap; no Karis weighting, which
 * would remove the small bright points a flare comes from), then the soft threshold of bloom
 * (`uThreshold`: threshold, threshold − knee, 2·knee, 1 / (4·knee)).
 */
export const FLARE_PREFILTER_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nout vec4 outColor;\nuniform sampler2D uSource;\nuniform vec4 uThreshold;\nvoid main() {\n    vec3 c = min(texture(uSource, vUv).rgb, vec3(65504.0));\n    float brightness = max(c.r, max(c.g, c.b));\n    float soft = clamp(brightness - uThreshold.y, 0.0, uThreshold.z);\n    soft = soft * soft * uThreshold.w;\n    outColor = vec4(c * (max(soft, brightness - uThreshold.x) / max(brightness, 1e-4)), 1.0);\n}";
/** The ghosts and halo, at a quarter resolution over the thresholded, downsampled frame. */
export const FLARE_FEATURES_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nout vec4 outColor;\nuniform sampler2D uFlareSource;\nuniform vec4 uFlareGhosts;     // x: ghosts, y: spacing, z: halo strength, w: halo radius\nuniform vec4 uFlareShape;      // x: chromatic offset, y: aspect (width / height)\nvec3 gfFlareTap(vec2 uv, vec2 direction) {\n    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(0.0);\n    vec2 offset = direction * uFlareShape.x;\n    return vec3(texture(uFlareSource, uv + offset).r, texture(uFlareSource, uv).g, texture(uFlareSource, uv - offset).b);\n}\nvoid main() {\n    vec2 flipped = vec2(1.0) - vUv;\n    vec2 toCenter = vec2(0.5) - flipped;\n    vec2 direction = length(toCenter) > 1e-5 ? normalize(toCenter) : vec2(0.0);\n    vec3 color = vec3(0.0);\n    int ghosts = int(uFlareGhosts.x);\n    for (int i = 0; i < 8; i++) {\n        if (i >= ghosts) break;\n        vec2 uv = flipped + toCenter * (uFlareGhosts.y * float(i));\n        // Ghosts fade away from the centre of the image they are read from.\n        float weight = pow(clamp(1.0 - length(vec2(0.5) - uv) / 0.70710678, 0.0, 1.0), 6.0);\n        color += gfFlareTap(uv, direction) * weight;\n    }\n    if (uFlareGhosts.z > 0.0) {\n        vec2 aspect = vec2(uFlareShape.y, 1.0);\n        vec2 ray = direction * aspect;\n        ray = length(ray) > 1e-5 ? normalize(ray) / aspect * uFlareGhosts.w : vec2(0.0);\n        vec2 uv = flipped + ray;\n        float weight = pow(clamp(1.0 - length((vec2(0.5) - uv) * aspect) / max(uFlareGhosts.w * 1.2, 1e-3), 0.0, 1.0), 4.0);\n        color += gfFlareTap(uv, direction) * weight * uFlareGhosts.z;\n    }\n    outColor = vec4(color, 1.0);\n}";
/** The flare composite (additive, full resolution): the blurred flare × starburst × dirt × intensity. */
export const FLARE_COMPOSITE_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nout vec4 outColor;\nuniform sampler2D uFlareSource;\nuniform sampler2D uFlareDirt;\nuniform vec4 uFlareComposite;  // x: intensity, y: starburst, z: dirt, w: starburst rotation (rad)\nuniform float uFlareAspect;\nfloat gfFlareHash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }\nfloat gfFlareStarburst(vec2 uv) {\n    vec2 d = (uv - 0.5) * vec2(uFlareAspect, 1.0);\n    float angle = atan(d.y, d.x) + uFlareComposite.w;\n    float bins = angle / 6.2831853 * 48.0;\n    float i = floor(bins), f = fract(bins);\n    float noise = mix(gfFlareHash(mod(i, 48.0)), gfFlareHash(mod(i + 1.0, 48.0)), smoothstep(0.0, 1.0, f));\n    float spikes = pow(abs(cos(angle * 3.0)), 24.0);\n    return 0.35 + 0.65 * max(noise * noise, spikes);\n}\nvoid main() {\n    vec3 flare = texture(uFlareSource, vUv).rgb;\n    float star = mix(1.0, gfFlareStarburst(vUv) * 2.0, clamp(uFlareComposite.y, 0.0, 2.0) * 0.5);\n    float dirt = 1.0 + uFlareComposite.z * texture(uFlareDirt, vUv).r;\n    outColor = vec4(flare * uFlareComposite.x * star * dirt, 0.0);\n}";
/** The bloom composite with lens dirt (additive): level 0 × uScale × (1 + dirt · texture). */
export const BLOOM_DIRT_COMPOSITE_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec2 vUv;\nuniform sampler2D uSource;\nuniform sampler2D uFlareDirt;\nuniform vec2 uTexel;\nuniform float uScale;\nuniform float uFlareDirtAmount;\nout vec4 outColor;\nvoid main() {\n    outColor = vec4(texture(uSource, vUv).rgb * uScale * (1.0 + uFlareDirtAmount * texture(uFlareDirt, vUv).r), 0.0);\n}";
/**
 * The sprite flare program's vertex stage: 6 vertices per element, one instance per element.
 * The light's visibility (16 depth taps around it) scales every element.
 */
export const FLARE_SPRITE_VERTEX: string;
/** The sprite flare fragment: shape 0 glow with rays, 1 disc, 2 hexagon, 3 ring (additive). */
export const FLARE_SPRITE_FRAGMENT: "#version 300 es\nprecision highp float;\nin vec2 vLocal;\nin vec3 vTint;\nin float vShape;\nout vec4 outColor;\nvoid main() {\n    float r = length(vLocal);\n    float value;\n    if (vShape < 0.5) {\n        float angle = atan(vLocal.y, vLocal.x);\n        float rays = pow(abs(cos(angle * 3.0)), 30.0) * 0.6 + pow(abs(cos(angle * 2.0 + 0.4)), 60.0) * 0.4;\n        value = exp(-r * r * 18.0) + rays * exp(-r * 3.5) * 0.6;\n    } else if (vShape < 1.5) {\n        value = 1.0 - smoothstep(0.75, 1.0, r);\n    } else if (vShape < 2.5) {\n        vec2 a = abs(vLocal);\n        float hex = max(a.x * 0.8660254 + a.y * 0.5, a.y);\n        value = (1.0 - smoothstep(0.75, 0.95, hex)) * (0.6 + 0.4 * hex);\n    } else {\n        value = exp(-pow((r - 0.8) * 9.0, 2.0));\n    }\n    if (value <= 0.0) discard;\n    outColor = vec4(vTint * value, 0.0);\n}";
/**
 * Lens-flare settings as the renderer keeps them (`ResolveLensFlare`, `renderer.lensFlare`).
 */
export type LensFlareSettings = {
    /**
     * - Draw the lens flare.
     */
    enabled: boolean;
    /**
     * - Screen-space flare strength.
     */
    intensity: number;
    /**
     * - Exposed brightness that flares.
     */
    threshold: number;
    /**
     * - Ghost count (0..8).
     */
    ghosts: number;
    /**
     * - Ghost spacing (0..1).
     */
    ghostSpacing: number;
    /**
     * - Halo strength.
     */
    halo: number;
    /**
     * - Halo radius (0..1).
     */
    haloRadius: number;
    /**
     * - Chromatic aberration (UV).
     */
    chromatic: number;
    /**
     * - Starburst strength.
     */
    starburst: number;
    /**
     * - Lens dirt strength over bloom and flare (0: none).
     */
    dirt: number;
    /**
     * - Dirt texture: an image name, a Texture, or "" (generated).
     */
    dirtTexture: unknown;
    /**
     * - Sprite flares on lights with a `flare` value.
     */
    sprites: boolean;
};
import type { SchemaField } from "../Scene/SceneRenderSettings.js";
