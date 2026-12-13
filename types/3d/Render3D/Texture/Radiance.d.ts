import { HdrImageData } from "../Light/EnvironmentLight.js";
/** Decodes a Radiance RGBE (.hdr) file (32-bit_rle_rgbe, -Y h +X w; RLE or flat scanlines) to linear RGBA floats. */
export function DecodeRadiance(input: ArrayBuffer | Uint8Array): HdrImageData & { data: Float32Array };
/** Fetches and decodes a .hdr file. */
export function LoadRadiance(url: string): Promise<HdrImageData & { data: Float32Array }>;
