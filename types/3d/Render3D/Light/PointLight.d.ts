/**
 * Omnidirectional local light attenuated by range.
 *
 * @param {Object} [options] - Light values.
 * @param {number[]} [options.position] - World-space position.
 * @param {number} [options.range=8] - Illumination range.
 * @param {boolean} [options.followParent=false] - Opt-in: a scene light with a parent node follows
 *     it every frame (`position` is then in the parent's space; see `Light.Follow`).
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
}
import { Light } from "./Light.js";
