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
     * The node transform this light follows (see `Follow`), or null: a light without one
     * keeps the position and direction it was given.
     * @type {{transform: {GetMatrix: (out?: Float32Array) => Float32Array}, matrix: Float32Array, seen: Float32Array, local: number[]|null, localDirection: number[]|null}|null}
     */
    follow: {
        transform: {
            GetMatrix: (out?: Float32Array) => Float32Array;
        };
        matrix: Float32Array;
        seen: Float32Array;
        local: number[] | null;
        localDirection: number[] | null;
    } | null;
    /**
     * Makes the light follow a node transform (a `Transform3D`, usually a scene node's, whose
     * parent chain moves it): its current `position` and `direction` (when it has them) are kept
     * as offsets in that transform's current frame, and `UpdateFollow` re-applies them whenever
     * the transform's world matrix changes. The renderer calls `UpdateFollow` at the start of
     * every frame. While the transform does not move, the light's values are never written, so a
     * static scene draws exactly as without it. `SceneManifest3D` makes `Light3D` scene nodes
     * follow their node (and so their parent: headlights under a vehicle).
     * @param {{GetMatrix: (out?: Float32Array) => Float32Array}|null} transform - Null stops following.
     * @returns {this}
     */
    Follow(transform: {
        GetMatrix: (out?: Float32Array) => Float32Array;
    } | null): this;
    /**
     * Places the light from the transform it follows (see `Follow`), when that transform's world
     * matrix changed since it was last seen. Without `follow` this does nothing.
     * @returns {boolean} True when the light was moved.
     */
    UpdateFollow(): boolean;
}
import { Color } from "../Core/Color.js";
