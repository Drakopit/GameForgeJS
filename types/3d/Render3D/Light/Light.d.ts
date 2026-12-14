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
     * Makes a point or spot light follow a parent transform (opt-in, `followParent`): its current
     * `position` becomes a position in the parent's space and its `direction` (spot) a direction in
     * the parent's space, so the light moves and turns with the parent. `SyncToParent` re-derives
     * the world values; the renderer calls it at the start of every frame. `Follow(null)` detaches
     * the light and keeps its current world values.
     * @param {{GetMatrix(out?: Float32Array): Float32Array}|null} parent - A Transform3D (or anything
     *   with a world `GetMatrix`).
     * @returns {this}
     */
    Follow(parent: {
        GetMatrix(out?: Float32Array): Float32Array;
    } | null): this;
    /** @type {{GetMatrix(out?: Float32Array): Float32Array}|null} The transform this light follows (see `Follow`). */
    parent: {
        GetMatrix(out?: Float32Array): Float32Array;
    } | null;
    /** @type {boolean} Whether the light follows `parent` every frame. */
    followParent: boolean;
    /** @type {number[]} `position` in the parent's space. */
    localPosition: number[];
    /** @type {number[]|null} A spot's `direction` in the parent's space (null for a point light). */
    localDirection: number[] | null;
    /**
     * Writes the world `position` (and spot `direction`, normalized) of a light that follows its
     * parent (see `Follow`) from the parent's current world matrix. Does nothing otherwise.
     * @returns {boolean} Whether the light was synced.
     */
    SyncToParent(): boolean;
    #private;
}
import { Color } from "../Core/Color.js";
