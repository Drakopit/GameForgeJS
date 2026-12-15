import { Light, normalize3 } from "./Light.js";

/** @typedef {"pcf3x3"|"poisson"|"pcss"} ShadowFilter A `DirectionalLight.shadowFilter` value. */
/** The `shadowFilter` values; `"pcf3x3"` (the default) is the original 3x3 PCF. */
export const SHADOW_FILTERS = Object.freeze(/** @type {const} */ (["pcf3x3", "poisson", "pcss"]));
/** @typedef {"sphere"|"visible"} ShadowCascadeFit A `DirectionalLight.shadowCascadeFit` value. */
/**
 * The `shadowCascadeFit` values: `"sphere"` (the default) splits the view from the camera's near
 * plane and boxes each slice in its bounding sphere; `"visible"` fits the split range to the view
 * depth the visible meshes cover and each cascade to its slice's visible part.
 */
export const SHADOW_CASCADE_FITS = Object.freeze(/** @type {const} */ (["sphere", "visible"]));
/** The most cascades a directional shadow can have. */
export const MAX_SHADOW_CASCADES = 4;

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
    constructor({
        direction = [-0.4, -1.0, -0.35],
        color = [1, 0.96, 0.86],
        intensity = 1.8,
        castShadow = false,
        shadowMapSize = 1024,
        shadowBias = 0.0012,
        shadowStrength = 0.55,
        shadowDistance = 16,
        shadowFilter = "pcf3x3",
        shadowRadius = 1.5,
        shadowLightAngle = 0.02,
        shadowCascades = 1,
        shadowCascadeSplit = 0.75,
        shadowCascadeBlend = 0.1,
        shadowCascadeFit = "sphere",
        contactShadows = true,
        flare = 0,
    } = {}) {
        super({ type: "directional", color, intensity });
        this.direction = normalize3(direction);
        this.castShadow = castShadow;
        this.shadowMapSize = shadowMapSize;
        this.shadowBias = shadowBias;
        this.shadowStrength = shadowStrength;
        this.shadowDistance = shadowDistance;
        /** @type {ShadowFilter} */
        this.shadowFilter = shadowFilter;
        this.shadowRadius = shadowRadius;
        this.shadowLightAngle = shadowLightAngle;
        this.shadowCascades = shadowCascades;
        this.shadowCascadeSplit = shadowCascadeSplit;
        this.shadowCascadeBlend = shadowCascadeBlend;
        /** @type {ShadowCascadeFit} */
        this.shadowCascadeFit = shadowCascadeFit;
        /** AAA-09: contact shadows from this light while the renderer's `contactShadows` are on. */
        this.contactShadows = contactShadows;
        /** AAA-08: strength of this light's sprite lens flare while the renderer's `lensFlare.sprites` is on (0: none). */
        this.flare = flare;
    }

    /**
     * Updates the normalized light direction.
     * @param {number[]} direction - New world-space direction.
     * @returns {DirectionalLight} This light.
     */
    SetDirection(direction) {
        this.direction = normalize3(direction);
        return this;
    }
}
