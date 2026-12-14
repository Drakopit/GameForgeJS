/**
 * Omnidirectional local light attenuated by range.
 *
 * @param {Object} [options] - Light values.
 * @param {number[]} [options.position] - World-space position.
 * @param {boolean} [options.followParent=false] - Follow the parent scene node every frame;
 *     position (and a spot's direction) are then parent-relative (`Light.FollowParent`).
 * @param {number} [options.range=8] - Illumination range.
 */
export class PointLight extends Light {
    constructor({ position, color, intensity, range, followParent, }?: {
        position?: number[];
        color?: number[];
        intensity?: number;
        range?: number;
        followParent?: boolean;
    });
    position: number[];
    range: number;
    /** Opt-in: follow the parent scene node every frame (see `Light.FollowParent`). */
    followParent: boolean;
}
import { Light } from "./Light.js";
