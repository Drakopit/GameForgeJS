import { Color } from "../Core/Color.js";
import { StandardMaterial } from "./StandardMaterial.js";

const STYLES = Object.freeze(["river", "lake", "waterfall"]);

/**
 * Animated water on the built-in lit program (its GF_WATER variant): ripples and foam scrolled
 * along a flow direction, a deeper colour away from the banks, a shoreline tint and, with
 * `style: "waterfall"`, falling streaks and a churn at the foot. It keeps the standard
 * lighting, shadows, fog and the analytic (or planar) reflection.
 *
 * Time comes from the scene's Environment clock (`uEnvTime`), so water stands still at
 * environment quality 0 and follows a frozen clock in captures; detail follows the quality level
 * (one ripple layer at 0, three and foam breakup at 2+). Without an Environment it uses
 * `material.time` when set, otherwise the renderer's clock.
 *
 * Flat water (`river`, `lake`) is patterned in world X/Z, so it tiles across several meshes; a
 * waterfall is patterned in its UV (V running down the fall). The shoreline uses the surface's
 * UV edges: `banks: [1, 0]` shades only the U edges (the two banks of a river strip).
 *
 * @example
 * const river = new WaterMaterial({ flow: [0, 1], speed: 0.6, banks: [1, 0] });
 * const fall = new WaterMaterial({ style: "waterfall", flow: [0, 1], speed: 1.4, foam: 0.8 });
 *
 * @param {Object} [options] - StandardMaterial options plus:
 * @param {"river"|"lake"|"waterfall"} [options.style="river"]
 * @param {number[]} [options.flow=[1, 0]] - Flow direction (world X/Z; UV for a waterfall).
 * @param {number} [options.speed=0.35] - Flow speed (pattern units per second).
 * @param {number} [options.scale=0.8] - Pattern repeats per world unit (per UV for a waterfall).
 * @param {number} [options.ripple=0.35] - Ripple normal strength.
 * @param {string|number[]} [options.deepColor="#1d5868"] - Colour away from the banks.
 * @param {string|number[]} [options.shoreColor="#8fc9c0"] - Shoreline tint.
 * @param {number} [options.shoreWidth=0.16] - Shoreline width, 0..0.5 of the UV.
 * @param {number[]} [options.banks=[1, 1]] - Weight of the U and V edges in the shoreline.
 * @param {string|number[]} [options.foamColor="#f2f7f4"]
 * @param {number} [options.foam=0.45] - Foam amount 0..1.
 * @param {boolean} [options.planarReflection=false] - Sample the scene's planar reflection
 *   (`settings.planarReflection`) in the reflection term, as SurfaceMaterial does.
 */
export class WaterMaterial extends StandardMaterial {
    constructor({
        style = "river",
        flow = [1, 0],
        speed = 0.35,
        scale = 0.8,
        ripple = 0.35,
        deepColor = "#1d5868",
        shoreColor = "#8fc9c0",
        shoreWidth = 0.16,
        banks = [1, 1],
        foamColor = "#f2f7f4",
        foam = 0.45,
        albedoColor = "#3f93a3",
        roughness = 0.12,
        metallic = 0.05,
        reflection = 0.55,
        planarReflection = false,
        ...options
    } = {}) {
        super({ name: "WaterMaterial", albedoColor, roughness, metallic, ...options });
        this.type = "water";
        this.isWaterMaterial = true;
        if (!STYLES.includes(style)) throw new RangeError(`WaterMaterial style must be one of ${STYLES.join(", ")}.`);
        this.style = style;
        this.flow = vector2(flow, "flow");
        if (this.flow[0] === 0 && this.flow[1] === 0) throw new RangeError("WaterMaterial flow must not be zero.");
        this.banks = vector2(banks, "banks");
        for (const [key, value, max] of [["speed", speed, 50], ["scale", scale, 100], ["ripple", ripple, 4], ["shoreWidth", shoreWidth, 0.5], ["foam", foam, 1], ["reflection", reflection, 1]]) {
            if (!Number.isFinite(value) || value < 0 || value > max) throw new RangeError(`WaterMaterial ${key} must be a number from 0 to ${max}.`);
            this[key] = value;
        }
        this.deepColor = Color.ToArray3(deepColor);
        this.shoreColor = Color.ToArray3(shoreColor);
        this.foamColor = Color.ToArray3(foamColor);
        this.planarReflection = Boolean(planarReflection);
        /** Clock used when the scene has no Environment (null: the renderer's clock). */
        this.time = null;
    }
}

function vector2(value, name) {
    if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite)) throw new RangeError(`WaterMaterial ${name} must be [x, y].`);
    return [value[0], value[1]];
}
