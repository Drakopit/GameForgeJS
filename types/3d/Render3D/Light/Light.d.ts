/**
 * Normalizes a three-component direction vector.
 * @param {number[]} vector - Direction candidate.
 * @param {number[]} [fallback] - Value used when fields are missing.
 * @returns {number[]} Unit length direction.
 */
export function normalize3(vector: number[], fallback?: number[]): number[];
/**
 * Base class for lights stored by `Scene3D`.
 *
 * @param {Object} [options] - Light values.
 * @param {string} [options.type="light"] - Renderer light category.
 * @param {number[]|Color|string} [options.color] - RGB light color.
 * @param {number} [options.intensity=1] - Light energy.
 */
export class Light {
    constructor({ type, color, intensity }?: {
        type?: string;
        color?: Color;
        intensity?: number;
    });
    isLight3D: boolean;
    type: string;
    color: any[];
    intensity: number;
    enabled: boolean;
    /**
     * Makes this light follow a parent transform: from now on `position` (and `direction`, when
     * the light has one) are relative to `parent` and `SyncParent` places the light in world
     * space. `SceneManifest3D.Populate` binds point and spot lights with `followParent: true`;
     * the renderer syncs every enabled light that follows a parent once per frame.
     *
     * @param {{ GetMatrix(out?: Float32Array): Float32Array }|null} parent - The Transform3D to follow; null detaches (the light stays where it is).
     * @param {Object} [local] - Parent-relative values; default the light's current ones.
     * @param {number[]} [local.position]
     * @param {number[]} [local.direction]
     * @returns {this}
     */
    FollowParent(parent: {
        GetMatrix(out?: Float32Array): Float32Array;
    } | null, { position, direction }?: {
        position?: number[];
        direction?: number[];
    }): this;
    /**
     * The transform this light follows (see `FollowParent`), or null.
     * @returns {{ GetMatrix(out?: Float32Array): Float32Array }|null}
     */
    get followedParent(): {
        GetMatrix(out?: Float32Array): Float32Array;
    } | null;
    /**
     * Places a light that follows a parent (`FollowParent`) at its parent's current transform:
     * world position = parent matrix × local position; world direction = the parent's rotation
     * (and scale) applied to the local direction, normalized. Does nothing for other lights.
     * @returns {this}
     */
    SyncParent(): this;
    #private;
}
import { Color } from "../Core/Color.js";
