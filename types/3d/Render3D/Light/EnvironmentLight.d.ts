import { Light } from "./Light.js";
import { Sky } from "../Sky/Sky.js";

/** Equirect HDR panorama data (linear RGBA or RGB floats, or half floats; row 0 at the zenith). */
export interface HdrImageData {
    width: number;
    height: number;
    data: Float32Array | Uint16Array;
}

/** The result of a bake (`EnvironmentLight.bake`). */
export interface EnvironmentBake {
    state: "ready" | "unavailable";
    /** Why the bake is unavailable ("no-extension", "program", "incomplete-framebuffer"). */
    reason?: string;
    /** Precompute time (ms), read-back included. */
    ms?: number;
    /** GPU bytes kept: the specular cube plus the shared BRDF LUT. */
    bytes?: number;
    size?: number;
    levels?: number;
    sourceSize?: number;
    lutSize?: number;
    /** The 27 SH9 numbers gf_ibl reads (irradiance / π, cosine-convolved). */
    irradiance?: number[];
}

/**
 * Image-based lighting (M4, opt-in): split-sum specular from a GGX-prefiltered cubemap and SH9
 * diffuse irradiance for `brdf: "ggx"` materials (the GF_IBL variant). Add it to a scene like any
 * light. Materials without `brdf: "ggx"` ignore it; a scene without one draws exactly as before.
 * WebGL2 with `EXT_color_buffer_float`; otherwise `bake.state` is "unavailable".
 */
export class EnvironmentLight extends Light {
    constructor(options?: {
        /** "sky" (the scene's sky as drawn), a Sky, or equirect HDR data (e.g. from DecodeRadiance). */
        source?: "sky" | Sky | HdrImageData;
        /** Multiplier of the environment radiance (default 1). */
        intensity?: number;
        /** Rotation about +Y, radians (like Sky.rotation). */
        rotation?: number;
        /** Face size of the prefiltered specular cube (power of two, default 128). */
        size?: number;
        /** Its mip levels (default 6: roughness 0, 0.2 … 1). */
        levels?: number;
        /** Face size of the captured source cube (default: size for a sky, width / 4 clamped to [size, 512] for data). */
        sourceSize?: number;
    });
    readonly isEnvironmentLight: true;
    source: "sky" | Sky | HdrImageData;
    rotation: number;
    size: number;
    levels: number;
    sourceSize: number | undefined;
    /** Bumped by Invalidate(). */
    version: number;
    /** The last bake (null before the first). */
    bake: EnvironmentBake | null;
    /** Asks renderers to precompute this light again (e.g. after its sky changed). */
    Invalidate(): void;
}
