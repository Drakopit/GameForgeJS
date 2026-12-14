import { Component } from '../../core/Component.js';
import { SurfaceWetness } from '../Render3D/Material/WetSurface.js';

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
    static Wetness(material, level = 0) {
        return SurfaceWetness(material, level);
    }

    /**
     * @param {{enabled?: boolean, isEnvironment?: boolean, state?: {wetness?: number}}} rain - Rain emitter or Environment.
     * @param {Iterable<{wetness: number, wetResponse?: number}>} materials
     * @param {{wetting?: number, drying?: number}} [rates] - Wetness per second.
     */
    constructor(rain, materials, { wetting = 0.18, drying = 0.025 } = {}) {
        super();
        if (![wetting, drying].every(v => Number.isFinite(v) && v >= 0))
            throw new RangeError('Wetness rates must be nonnegative.');
        this.rain = rain;
        this.materials = new Set(materials);
        this.wetting = wetting;
        this.drying = drying;
    }

    /**
     * The wetness a material moves toward now.
     * @param {{wetResponse?: number}} material
     * @returns {number}
     */
    Target(material) {
        const source = this.rain;
        if (!source?.isEnvironment) return source?.enabled ? 1 : 0;
        const level = Math.min(1, Math.max(0, source.state?.wetness ?? 0));
        return (material.wetResponse ?? 0) > 0 ? level * (material.wetResponse ?? 0) : level;
    }

    OnUpdate(dt) {
        for (const material of this.materials) {
            const target = this.Target(material), wetness = material.wetness;
            material.wetness = wetness < target ? Math.min(target, wetness + this.wetting * dt)
                : Math.max(target, wetness - this.drying * dt);
        }
    }

    OnDestroy() { this.materials.clear(); }
}
