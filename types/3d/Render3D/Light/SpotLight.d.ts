/**
 * Cone-shaped local light defined by position, direction and angular falloff.
 *
 * @param {Object} [options] - Light values.
 * @param {number[]} [options.position] - World-space position.
 * @param {number[]} [options.direction] - World-space pointing direction.
 * @param {number} [options.innerAngle] - Fully lit cone angle in radians.
 * @param {number} [options.outerAngle] - Outer falloff cone angle in radians.
 * @param {boolean} [options.followParent=false] - Follow the parent scene node every frame;
 *     position and direction are then parent-relative (`Light.FollowParent`).
 */
export class SpotLight extends Light {
    constructor({ position, direction, color, intensity, range, innerAngle, outerAngle, followParent, }?: {
        position?: number[];
        direction?: number[];
        color?: number[];
        intensity?: number;
        range?: number;
        innerAngle?: number;
        outerAngle?: number;
        followParent?: boolean;
    });
    position: number[];
    direction: number[];
    range: number;
    /** Opt-in: follow the parent scene node every frame (see `Light.FollowParent`). */
    followParent: boolean;
    innerAngle: number;
    outerAngle: number;
}
import { Light } from "./Light.js";
