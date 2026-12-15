/** @typedef {"pcf3x3"|"poisson"|"pcss"} ShadowFilter A `DirectionalLight.shadowFilter` value. */
/** The `shadowFilter` values; `"pcf3x3"` (the default) is the original 3x3 PCF. */
export const SHADOW_FILTERS: readonly ["pcf3x3", "poisson", "pcss"];
/** @typedef {"sphere"|"visible"} ShadowCascadeFit A `DirectionalLight.shadowCascadeFit` value. */
/**
 * The `shadowCascadeFit` values: `"sphere"` (the default) splits the view from the camera's near
 * plane and boxes each slice in its bounding sphere; `"visible"` fits the split range to the view
 * depth the visible meshes cover and each cascade to its slice's visible part.
 */
export const SHADOW_CASCADE_FITS: readonly ["sphere", "visible"];
/** The most cascades a directional shadow can have. */
export const MAX_SHADOW_CASCADES: 4;
/**
 * Sun-like directional light that can cast one shadow map.
 *
 * @param {Object} [options] - Light and shadow settings.
 * @param {number[]} [options.direction] - Direction in world space.
 * @param {boolean} [options.castShadow=false] - Whether to render shadows.
 * @param {number} [options.shadowMapSize=1024] - Shadow texture resolution.
 * @param {number} [options.shadowDistance=16] - Shadow camera coverage. With cascades: the view
 *   depth the cascades cover (from the camera's near plane).
 * @param {number} [options.shadowBias=0.0012] - Depth offset against shadow acne.
 * @param {number} [options.shadowStrength=0.55] - How dark shadowed areas get (0..1).
 * @param {ShadowFilter} [options.shadowFilter="pcf3x3"] - G5: `"pcf3x3"` (the original 3x3 PCF),
 *   `"poisson"` (16 rotated Poisson taps of `shadowRadius`) or `"pcss"` (blocker search and a
 *   penumbra that grows with the blocker distance, from `shadowLightAngle`).
 * @param {number} [options.shadowRadius=1.5] - Poisson filter radius, in texels of the first cascade.
 * @param {number} [options.shadowLightAngle=0.02] - PCSS: the light's angular diameter in radians
 *   (the sun is about 0.0093; larger values give softer contact-hardening shadows).
 * @param {number} [options.shadowCascades=1] - G4: cascaded shadow maps (1..4). 1 keeps the single
 *   map fitted to the view; 2..4 split the view depth up to `shadowDistance` into cascades of
 *   `shadowMapSize`² each, in one depth texture array.
 * @param {number} [options.shadowCascadeSplit=0.75] - Split lambda: 0 = uniform, 1 = logarithmic.
 * @param {number} [options.shadowCascadeBlend=0.1] - Share of each cascade blended into the next.
 * @param {ShadowCascadeFit} [options.shadowCascadeFit="sphere"] - G4: `"sphere"` splits the view
 *   depth from the camera's near plane to `shadowDistance` and boxes each slice in its bounding
 *   sphere; `"visible"` splits only the view depth the visible meshes cover (their bounds clipped
 *   to the view, each frame, in steps of 1/8 octave) and fits each cascade to the visible part of
 *   its slice (in steps of 1/64 of the sphere, never larger), so near cascades keep more texels.
 * @param {boolean} [options.contactShadows=true] - AAA-09: screen-space contact shadows from this
 *   light while the renderer's `contactShadows` are on (the first directional light only).
 * @param {number} [options.flare=0] - AAA-08: sprite lens flare strength (renderer `lensFlare.sprites`; 0: none).
 */
export class DirectionalLight extends Light {
    constructor({ direction, color, intensity, castShadow, shadowMapSize, shadowBias, shadowStrength, shadowDistance, shadowFilter, shadowRadius, shadowLightAngle, shadowCascades, shadowCascadeSplit, shadowCascadeBlend, shadowCascadeFit, contactShadows, flare, }?: {
        direction?: number[];
        color?: number[];
        intensity?: number;
        castShadow?: boolean;
        shadowMapSize?: number;
        shadowBias?: number;
        shadowStrength?: number;
        shadowDistance?: number;
        shadowFilter?: string;
        shadowRadius?: number;
        shadowLightAngle?: number;
        shadowCascades?: number;
        shadowCascadeSplit?: number;
        shadowCascadeBlend?: number;
        shadowCascadeFit?: string;
        contactShadows?: boolean;
        flare?: number;
    });
    direction: number[];
    castShadow: boolean;
    shadowMapSize: number;
    shadowBias: number;
    shadowStrength: number;
    shadowDistance: number;
    /** @type {ShadowFilter} */
    shadowFilter: ShadowFilter;
    shadowRadius: number;
    shadowLightAngle: number;
    shadowCascades: number;
    shadowCascadeSplit: number;
    shadowCascadeBlend: number;
    /** @type {ShadowCascadeFit} */
    shadowCascadeFit: ShadowCascadeFit;
    /** AAA-09: contact shadows from this light while the renderer's `contactShadows` are on. */
    contactShadows: boolean;
    /** AAA-08: strength of this light's sprite lens flare while the renderer's `lensFlare.sprites` is on (0: none). */
    flare: number;
    /**
     * Updates the normalized light direction.
     * @param {number[]} direction - New world-space direction.
     * @returns {DirectionalLight} This light.
     */
    SetDirection(direction: number[]): DirectionalLight;
}
/**
 * A `DirectionalLight.shadowFilter` value.
 */
export type ShadowFilter = "pcf3x3" | "poisson" | "pcss";
/**
 * A `DirectionalLight.shadowCascadeFit` value.
 */
export type ShadowCascadeFit = "sphere" | "visible";
import { Light } from "./Light.js";
