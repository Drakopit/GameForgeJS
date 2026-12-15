import { Color } from "../Core/Color.js";
import { StandardMaterial } from "./StandardMaterial.js";

/** Where a FoliageMaterial reads its wind weights (see `windMask`). */
export const FOLIAGE_WIND_MASKS = Object.freeze(/** @type {const} */ (["auto", "vertexColor", "height"]));

const number = (name, value, min, max = Infinity) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || n > max) throw new RangeError(`FoliageMaterial ${name} must be a number from ${min}${max < Infinity ? ` to ${max}` : " up"}, got ${JSON.stringify(value)}.`);
    return n;
};

/**
 * Lit material for trees, bushes and grass (AAA-04): a StandardMaterial with the GF_FOLIAGE program
 * variant (see `FoliageVariant.js`), opt-in like every variant (other materials draw exactly as before).
 *
 * - **Wind in the vertex stage**, driven by the scene's wind (the Environment's `atmosphere.wind`
 *   of a `.gfenv` profile, or `scene.wind` without an Environment): `trunkSway` bends the whole
 *   plant along the wind, growing with the square of the height over `height`; `branchBend` moves
 *   branches up and down along the wind; `leafFlutter` shakes leaves along their normal, fast.
 *   Gusts travel downwind as waves `gustScale` world units long at `gustSpeed`, so neighbouring
 *   plants move together and far ones do not. Amplitudes are world units at a wind strength of 1
 *   and scale with it: a calm scene (strength 0) does not move at all.
 * - **Masks** (`windMask`): `"vertexColor"` reads COLOR_0 as red = leaf flutter weight, green =
 *   branch phase (0..1), blue = branch bend weight (the usual foliage painting convention; the
 *   colour is then not a tint). `"height"` derives them from the vertex: flutter and branch bend
 *   grow with the distance from the trunk axis and the height, phase from the position. `"auto"`
 *   (default) uses the vertex colours when the geometry has them, the height otherwise.
 * - **Two-sided lighting** (`twoSided`): back faces are drawn with flipped normals.
 * - **Translucency**: light reaching a leaf from behind shines through it, tinted by the albedo and
 *   `translucencyColor`, strongest when looking towards the light.
 * - **Alpha**: with `alphaTest` the cut-out edge is anti-aliased instead of hard-tested: its
 *   coverage over about a pixel goes to alpha-to-coverage when the pass is multisampled, otherwise
 *   to hashed alpha testing (thresholds that stick to the surface when the camera moves); the alpha
 *   is also kept up through the texture's mips, so distant cards do not thin out.
 *
 * The wind also moves the shadow casters and the AO normal pre-pass (G7), so shadows and ambient
 * occlusion follow the leaves. `wind` (StandardMaterial's simple sway) is ignored.
 *
 * @param {Object} [options] - StandardMaterial options (`brdf: "ggx"` included), plus:
 * @param {number} [options.trunkSway=0.08] - World units at `height`, wind strength 1.
 * @param {number} [options.branchBend=0.05] - World units, wind strength 1.
 * @param {number} [options.leafFlutter=0.015] - World units, wind strength 1.
 * @param {number} [options.frequency=1.4] - Sway frequency (rad/s); branches and leaves are faster.
 * @param {number} [options.height=4] - Object units over which the trunk sway grows (from y = 0).
 * @param {"auto"|"vertexColor"|"height"} [options.windMask="auto"]
 * @param {number} [options.gustScale=16] - Length of the gust waves (world units).
 * @param {number} [options.gustSpeed=5] - Speed of the gust waves downwind (world units/s).
 * @param {number} [options.translucency=0.5] - 0..1 light transmitted through the leaves.
 * @param {number[]} [options.translucencyColor=[1, 1, 1]] - Tint of the transmitted light (times the albedo).
 * @param {boolean} [options.twoSided=true] - Draw back faces, lit with flipped normals.
 *
 * @example
 * const leaves = new FoliageMaterial({ albedoMap: leafCards, alphaTest: 0.5, height: 6, translucency: 0.6 });
 */
export class FoliageMaterial extends StandardMaterial {
    constructor({
        trunkSway = 0.08,
        branchBend = 0.05,
        leafFlutter = 0.015,
        frequency = 1.4,
        height = 4,
        windMask = /** @type {"auto"|"vertexColor"|"height"} */ ("auto"),
        gustScale = 16,
        gustSpeed = 5,
        translucency = 0.5,
        translucencyColor = [1, 1, 1],
        twoSided = true,
        name = "FoliageMaterial",
        ...options
    } = {}) {
        super({ name, ...options });
        this.type = "foliage";
        this.isFoliageMaterial = true;
        this.trunkSway = number("trunkSway", trunkSway, 0);
        this.branchBend = number("branchBend", branchBend, 0);
        this.leafFlutter = number("leafFlutter", leafFlutter, 0);
        this.frequency = number("frequency", frequency, 0);
        this.height = number("height", height, 1e-4);
        if (!FOLIAGE_WIND_MASKS.includes(windMask)) throw new RangeError(`FoliageMaterial windMask must be one of ${FOLIAGE_WIND_MASKS.join(", ")}, got ${JSON.stringify(windMask)}.`);
        this.windMask = windMask;
        this.gustScale = number("gustScale", gustScale, 0.01);
        this.gustSpeed = number("gustSpeed", gustSpeed, 0);
        this.translucency = number("translucency", translucency, 0, 1);
        this.translucencyColor = Color.ToArray3(translucencyColor, [1, 1, 1]);
        this.twoSided = Boolean(twoSided);
    }
}
