/**
 * Cone-shaped local light defined by position, direction and angular falloff.
 *
 * @param {Object} [options] - Light values.
 * @param {number[]} [options.position] - World-space position.
 * @param {number[]} [options.direction] - World-space pointing direction.
 * @param {number} [options.innerAngle] - Fully lit cone angle in radians.
 * @param {number} [options.outerAngle] - Outer falloff cone angle in radians.
 * @param {boolean} [options.castShadow=false] - AAA-09: draw a shadow map for this light (see
 *   Light/LocalShadows.js; the renderer's `localShadows` budget decides which lights get one).
 * @param {number} [options.shadowMapSize=512] - Largest tile side in texels; distant lights get less.
 * @param {number} [options.shadowBias=0.5] - Depth bias, in texels of the map at the receiver (acne vs. peter-panning).
 * @param {number} [options.shadowNormalBias=0.5] - Receiver offset along its normal, in texels of the map.
 * @param {number} [options.shadowStrength=1] - Share of the light a shadow removes (0..1).
 * @param {number} [options.shadowNear=0.1] - Near plane of the shadow map (casters closer to the light are clipped).
 * @param {"pcf"|"pcss"} [options.shadowFilter="pcf"] - 3x3 bilinear PCF, or PCSS-lite (penumbra from `shadowLightSize`).
 * @param {number} [options.shadowLightSize=0.1] - PCSS: the emitter's world size (larger: softer away from contact).
 * @param {number} [options.shadowPriority=1] - Multiplies the light's screen-size priority for the shadow budget.
 * @param {"auto"|"always"} [options.shadowUpdate="auto"] - "auto" redraws the map only when the light
 *   or a caster in its range moves; "always" every frame.
 * @param {boolean} [options.contactShadows=false] - AAA-09: screen-space contact shadows for this
 *   light too, when the renderer's `contactShadows` are on (up to three local lights).
 * @param {number} [options.flare=0] - AAA-08: sprite lens flare strength (renderer `lensFlare.sprites`; 0: none).
 * @param {"legacy"|"physical"} [options.falloff="legacy"] - #181: distance attenuation. "legacy":
 *   `intensity × (1 − d / range)²`; "physical": the inverse-square law with a smooth window to 0 at
 *   `range` (`intensity` = illuminance at 1 m; needs the renderer's `clusteredLighting`, see
 *   Light/ClusteredLights.js).
 */
export class SpotLight extends Light {
    constructor({ position, direction, color, intensity, range, innerAngle, outerAngle, castShadow, shadowMapSize, shadowBias, shadowNormalBias, shadowStrength, shadowNear, shadowFilter, shadowLightSize, shadowPriority, shadowUpdate, contactShadows, flare, falloff, }?: {
        position?: number[];
        direction?: number[];
        color?: number[];
        intensity?: number;
        range?: number;
        innerAngle?: number;
        outerAngle?: number;
        castShadow?: boolean;
        shadowMapSize?: number;
        shadowBias?: number;
        shadowNormalBias?: number;
        shadowStrength?: number;
        shadowNear?: number;
        shadowFilter?: string;
        shadowLightSize?: number;
        shadowPriority?: number;
        shadowUpdate?: string;
        contactShadows?: boolean;
        flare?: number;
        falloff?: string;
    });
    position: number[];
    direction: number[];
    range: number;
    innerAngle: number;
    outerAngle: number;
    /** AAA-09: local shadow settings (see the constructor and Light/LocalShadows.js). */
    castShadow: boolean;
    shadowMapSize: number;
    shadowBias: number;
    shadowNormalBias: number;
    shadowStrength: number;
    shadowNear: number;
    /** @type {"pcf"|"pcss"} */
    shadowFilter: "pcf" | "pcss";
    shadowLightSize: number;
    shadowPriority: number;
    /** @type {"auto"|"always"} */
    shadowUpdate: "auto" | "always";
    contactShadows: boolean;
    /** AAA-08: strength of this light's sprite lens flare while the renderer's `lensFlare.sprites` is on (0: none). */
    flare: number;
    /**
     * #181: "legacy" (1 − d / range)² or "physical" inverse-square falloff (clustered lighting only).
     * @type {"legacy"|"physical"}
     */
    falloff: "legacy" | "physical";
}
import { Light } from "./Light.js";
