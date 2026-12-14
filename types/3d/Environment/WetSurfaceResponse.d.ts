/**
 * Gradual wetting and drying of materials: each update moves every material's `wetness` toward a
 * target at `wetting` (per second, when the target is higher) or `drying` (when lower), within 0..1.
 *
 * The source sets the target:
 * - a rain emitter (anything with `enabled`, e.g. RainEmitter): 1 while it rains, 0 otherwise;
 * - an Environment (`isEnvironment`): its profile's `weather.wetness` (`state.wetness`), times
 *   each material's `wetResponse` when it has one, so the ground follows the weather over time
 *   instead of at once (SC2-10; the renderer's `SurfaceWetness` is the immediate form).
 *
 * Works on any material with `wetness`: SurfaceMaterial's own wet look, or a `brdf: "ggx"`
 * StandardMaterial's GF_WET (darker, glossier, and puddles in its `puddleMask`).
 */
export class WetSurfaceResponse extends Component {
    /**
     * The wetness a material is drawn with under a weather wetness (see WetSurface.js).
     * @param {{wetness?: number, wetResponse?: number}} material
     * @param {number} [level=0]
     * @returns {number}
     */
    static Wetness(material: {
        wetness?: number;
        wetResponse?: number;
    }, level?: number): number;
    /**
     * @param {{enabled?: boolean, isEnvironment?: boolean, state?: {wetness?: number}}} rain - Rain emitter or Environment.
     * @param {Iterable<{wetness: number, wetResponse?: number}>} materials
     * @param {{wetting?: number, drying?: number}} [rates] - Wetness per second.
     */
    constructor(rain: {
        enabled?: boolean;
        isEnvironment?: boolean;
        state?: {
            wetness?: number;
        };
    }, materials: Iterable<{
        wetness: number;
        wetResponse?: number;
    }>, { wetting, drying }?: {
        wetting?: number;
        drying?: number;
    });
    rain: {
        enabled?: boolean;
        isEnvironment?: boolean;
        state?: {
            wetness?: number;
        };
    };
    materials: Set<{
        wetness: number;
        wetResponse?: number;
    }>;
    wetting: number;
    drying: number;
    /**
     * The wetness a material moves toward now.
     * @param {{wetResponse?: number}} material
     * @returns {number}
     */
    Target(material: {
        wetResponse?: number;
    }): number;
}
import { Component } from '../../core/Component.js';
