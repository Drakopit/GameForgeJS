import { Light } from "./Light.js";
import { IBL_SPECULAR_SIZE, IBL_SPECULAR_LEVELS } from "./IblReference.js";

/**
 * Image-based lighting (M4, opt-in): split-sum specular from a GGX-prefiltered cubemap and SH9
 * diffuse irradiance, for `brdf: "ggx"` materials (the GF_IBL variant of GF_PBR). Add it to a
 * scene like any light; materials without `brdf: "ggx"` ignore it, and a scene without one draws
 * exactly as before.
 *
 * The renderer precomputes on the GPU (WebGL2 with `EXT_color_buffer_float`) the first time it
 * draws the scene, or when `WebGL3DRenderer.BakeEnvironment` is called: the source is captured
 * into an RGBA16F cube, prefiltered into `size`² x `levels` mips (roughness `level / (levels -
 * 1)`), projected to SH9 (a small read-back, CPU), and the shared BRDF LUT (RG16F 128²) is
 * generated once. `Invalidate()` asks for a new bake (e.g. after the sky changed).
 *
 * @param {Object} [options]
 * @param {"sky"|import("../Sky/Sky.js").Sky|{width: number, height: number, data: Float32Array|Uint16Array}} [options.source="sky"] -
 *   `"sky"`: the scene's sky (`scene.sky`, or a legacy `skybox`) as drawn; a `Sky`; or an equirect
 *   HDR panorama as linear float data (RGBA or RGB, `Float32Array`, or half floats in a
 *   `Uint16Array`; row 0 at the zenith), e.g. from `DecodeRadiance`.
 * @param {number} [options.intensity=1] - Multiplier of the environment's radiance.
 * @param {number} [options.rotation=0] - Rotation about the world up axis, radians (like `Sky.rotation`).
 * @param {number} [options.size=128] - Face size of the prefiltered specular cube.
 * @param {number} [options.levels=6] - Its mip levels (at least 2; at most the full chain).
 * @param {number} [options.sourceSize] - Face size the source is captured at before filtering
 *   (default: `size` for a sky, the panorama's width / 4 for data, clamped to [size, 512]).
 */
export class EnvironmentLight extends Light {
    constructor({ source = "sky", intensity = 1, rotation = 0, size = IBL_SPECULAR_SIZE, levels = IBL_SPECULAR_LEVELS, sourceSize = undefined } = {}) {
        super({ type: "environment", intensity });
        if (!(Number.isInteger(size) && size >= 4 && (size & (size - 1)) === 0)) throw new RangeError(`EnvironmentLight size must be a power of two >= 4, got ${size}.`);
        if (!(Number.isInteger(levels) && levels >= 2)) throw new RangeError(`EnvironmentLight levels must be an integer >= 2, got ${levels}.`);
        this.isEnvironmentLight = true;
        this.source = source;
        this.rotation = rotation;
        this.size = size;
        this.levels = Math.min(levels, Math.log2(size) + 1);
        this.sourceSize = sourceSize;
        /** Bumped by Invalidate(): the renderer bakes again when it changes. */
        this.version = 0;
        /**
         * The last bake, set by the renderer: `{ state: "ready"|"unavailable", reason?, ms, bytes,
         * size, levels, sourceSize, lutSize, irradiance }` (irradiance: the 27 SH9 numbers gf_ibl
         * reads). Null before the first bake.
         */
        this.bake = null;
    }

    /** Asks every renderer drawing this light to precompute it again (e.g. after its sky changed). */
    Invalidate() {
        this.version++;
    }
}
