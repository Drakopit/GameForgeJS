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
 * @param {number} [options.absorption=0] - G16: light absorbed per metre the view travels through
 *   the water (Beer-Lambert, per channel from `deepColor`: red goes first), read from the scene
 *   depth behind the surface. 0 = off.
 * @param {number} [options.refraction=0] - G16: how far the ripple normal bends what is seen
 *   through the water, 0..1. 0 = off.
 * @param {number} [options.ior=1.333] - Index of refraction: Fresnel F0 = ((ior - 1) / (ior + 1))²
 *   (0.0204 for water) while the water reads the scene.
 *
 * With `absorption` or `refraction` above 0 (`readsScene`) the water is drawn after the opaque
 * meshes over a copy of them (colour and depth, see WebGL3DRenderer): what lies under the surface
 * shows through, fading with the depth it is seen through, and the shoreline follows the scene
 * depth instead of the UV edges, so it is continuous where the water meets the ground. The
 * surface then writes its own colour (no blending) and depth. Without them nothing changes.
 * WebGL only for now (the WebGPU renderer draws the water without them).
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
        absorption = 0,
        refraction = 0,
        ior = 1.333,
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
        for (const [key, value, max] of [["speed", speed, 50], ["scale", scale, 100], ["ripple", ripple, 4], ["shoreWidth", shoreWidth, 0.5], ["foam", foam, 1], ["reflection", reflection, 1], ["absorption", absorption, 50], ["refraction", refraction, 1]]) {
            if (!Number.isFinite(value) || value < 0 || value > max) throw new RangeError(`WaterMaterial ${key} must be a number from 0 to ${max}.`);
            this[key] = value;
        }
        this.deepColor = Color.ToArray3(deepColor);
        this.shoreColor = Color.ToArray3(shoreColor);
        this.foamColor = Color.ToArray3(foamColor);
        this.planarReflection = Boolean(planarReflection);
        if (!Number.isFinite(ior) || ior < 1 || ior > 3) throw new RangeError("WaterMaterial ior must be a number from 1 to 3.");
        this.ior = ior;
        /** Clock used when the scene has no Environment (null: the renderer's clock). */
        this.time = null;
    }

    /** G16: whether the water reads the scene behind it (absorption or refraction above 0). */
    get readsScene() {
        return this.absorption > 0 || this.refraction > 0;
    }
}

function vector2(value, name) {
    if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite)) throw new RangeError(`WaterMaterial ${name} must be [x, y].`);
    return [value[0], value[1]];
}
